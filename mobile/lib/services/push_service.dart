import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter/widgets.dart';
import '../version.dart';
import 'api.dart';
import 'error_log.dart';
import 'phone_verify.dart';
import 'socket_service.dart';
import '../l10n/l10n.dart';

/// Yönetim panelinden "herkese telefon bildirimi". Uygulama açıkken ya da arka planda çalışırken soketten anında
/// telefon bildirimi olarak düşer (odada değilken arka planda 10 dk'dan sonra soket kapanır — pil); uygulama kapalıyken
/// ya da soket kapalıyken Firebase (FCM) ile gelir ve Android gösterir. Sunucuda Firebase ayarlı değilse ya da telefonda
/// Google hizmetleri yoksa eski yol sürer: kaçırılanlar uygulama açılınca / öne gelince gösterilir.
class PushService with WidgetsBindingObserver {
  PushService._();
  static final PushService _observer = PushService._();

  static final FlutterLocalNotificationsPlugin _plugin = FlutterLocalNotificationsPlugin();
  static bool _ready = false;
  static StreamSubscription? _sub;
  static const _lastKey = 'push_last_id';
  static const _personalKey = 'notify_last_id';

  /// Kişiye özel bildirime dokunulunca (ana sayfa ayarlar): oda açıldı → odaya gir, istek/takip → profili aç.
  static void Function(String kind, Map<String, dynamic> data)? get onOpen => _onOpen;
  static set onOpen(void Function(String kind, Map<String, dynamic> data)? f) {
    _onOpen = f;
    final w = _waiting;
    if (f == null || w == null) return;
    _waiting = null;
    // Uygulama bildirimle açıldı, ana sayfa şimdi hazır oldu. Çok eski dokunuş (giriş ekranında beklemiş) işlenmez.
    if (DateTime.now().difference(w.at) > const Duration(minutes: 2)) return;
    WidgetsBinding.instance
      ..addPostFrameCallback((_) => _onOpen?.call(w.kind, w.data))
      ..ensureVisualUpdate();
  }

  static void Function(String kind, Map<String, dynamic> data)? _onOpen;
  static ({String kind, Map<String, dynamic> data, DateTime at})? _waiting;

  static const _fcmKey = 'push_fcm_on';
  static const _topicAll = 'duyuru'; // sunucuyla aynı (fcm.service.js TOPIC_ALL)

  /// Bu telefona FCM ile bildirim geliyor: arka planda / kapalıyken Android gösterir, burada ikinci kez gösterilmez.
  static bool _fcm = false;
  static bool _syncLogged = false; // aynı hata her denemede yazılmasın
  static Future<void>? _syncing;
  static StreamSubscription? _tokenSub;
  static StreamSubscription? _openSub;
  static bool _initialRead = false;

  /// Yerel bildirim gösterilsin mi (saf kural). [missed]: uygulama kapalıyken / arka plandayken kaçırılanlar sorgulanıyor.
  static bool showLocally({required bool fcm, required bool background, bool missed = false}) => !fcm || !(background || missed);

  static bool get _background {
    final s = WidgetsBinding.instance.lifecycleState;
    return s == AppLifecycleState.paused || s == AppLifecycleState.hidden || s == AppLifecycleState.detached;
  }

  /// Telefonu FCM'e kaydeder ve jetonu bu oturuma bağlar. Açılışta ve girişten sonra çağrılır; hata uygulamayı etkilemez.
  static Future<void> syncToken() => _syncing ??= _sync().whenComplete(() => _syncing = null);

  static Future<void> _sync() async {
    if (!Platform.isAndroid || Api.token == null) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      _fcm = prefs.getBool(_fcmKey) ?? false;
      final cfg = await Verify.pushConfig();
      if (cfg == null) {
        _fcm = false;
        await prefs.setBool(_fcmKey, false);
        return;
      }
      await Verify.ensureFirebase(cfg);
      final fm = FirebaseMessaging.instance;
      // Dokunulan bildirim, jeton alınmasını beklemeden okunur: jeton isteği başarısız olunca (ağ, Google hizmetleri)
      // ya da uygulama kapalıyken bildirime dokunulunca oda / sohbet hiç açılmıyordu.
      _openSub ??= FirebaseMessaging.onMessageOpenedApp.listen(_openRemote);
      if (!_initialRead) {
        _initialRead = true;
        unawaited(fm.getInitialMessage().then((m) {
          if (m != null) _openRemote(m);
        }, onError: (_) {}));
      }
      await _createChannels();
      final token = await fm.getToken().timeout(const Duration(seconds: 20));
      if (token == null) return;
      final r = await Api.post('/api/me/push-token', {'token': token});
      _fcm = r['ok'] == true;
      await prefs.setBool(_fcmKey, _fcm);
      _tokenSub ??= fm.onTokenRefresh.listen((t) {
        if (Api.token != null) unawaited(Api.post('/api/me/push-token', {'token': t}).then((_) {}, onError: (_) {}));
      });
      await fm.subscribeToTopic(_topicAll).timeout(const Duration(seconds: 20));
    } catch (e, s) {
      // Google hizmetleri olmayan telefon ya da ağ hatası: eski yol (açılınca göster) sürer.
      if (!_syncLogged) ErrorLog.add('Telefon bildirimi kaydı', e, s);
      _syncLogged = true;
    }
  }

  /// FCM bildirimi, kanalı telefonda yoksa sessiz "Diğer" kanalına düşer: kanallar önceden açılır.
  static Future<void> _createChannels() async {
    await _init();
    final a = _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    for (final d in [_socialDetails.android!, _details.android!, _messageChannel]) {
      await a?.createNotificationChannel(
          AndroidNotificationChannel(d.channelId, d.channelName, description: d.channelDescription, importance: Importance.high));
    }
  }

  static void _openRemote(RemoteMessage m) => _handleTap(remotePayload(m.data));

  /// FCM veri alanı → yerel bildirimle aynı biçim ({kind, data}). Bozuk veri boş kabul edilir.
  static String remotePayload(Map<String, dynamic> d) {
    dynamic data;
    try {
      data = jsonDecode('${d['data'] ?? '{}'}');
    } catch (_) {}
    return jsonEncode({'kind': '${d['kind'] ?? ''}', 'data': data is Map ? data : {}});
  }

  /// Sohbet açılınca o kişinin telefondaki mesaj bildirimi silinir (FCM bildiriminin numarası 0, etiketi "dm-<kişi>").
  static Future<void> clearDm(String peerId) async {
    if (!_fcm) return;
    try {
      await _plugin.cancel(0, tag: 'dm-$peerId');
    } catch (_) {}
  }

  static AndroidNotificationDetails get _messageChannel => AndroidNotificationDetails(
    'trlive_messages',
    tx('Mesajlar'),
    channelDescription: tx('Özel mesajlar'),
  );

  static NotificationDetails get _socialDetails => NotificationDetails(
    android: AndroidNotificationDetails(
      'trlive_social',
      tx('Arkadaşlar ve odalar'),
      channelDescription: tx('Arkadaşlık isteği, yeni takipçi, arkadaşın oda açması'),
      importance: Importance.high,
      priority: Priority.high,
    ),
  );

  static NotificationDetails get _details => NotificationDetails(
    android: AndroidNotificationDetails(
      'trlive_announce',
      tx('TR Live duyuruları'),
      channelDescription: tx('Yönetimden gelen duyurular'),
      importance: Importance.high,
      priority: Priority.high,
    ),
  );

  static Future<void> _init() async {
    if (_ready) return;
    await _plugin.initialize(
      const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
      onDidReceiveNotificationResponse: (r) => _handleTap(r.payload),
    );
    _ready = true;
  }

  static void _handleTap(String? payload) {
    if (payload == null || payload.isEmpty) return;
    try {
      final j = jsonDecode(payload);
      if (j is! Map) return;
      final data = j['data'] is Map ? Map<String, dynamic>.from(j['data'] as Map) : <String, dynamic>{};
      openTapped('${j['kind'] ?? ''}', data);
    } catch (_) {}
  }

  /// Bildirime dokunuldu. Ana sayfa henüz yoksa (uygulama yeni açılıyor, giriş yapılmamış) hazır olunca işlenir.
  @visibleForTesting
  static void openTapped(String kind, Map<String, dynamic> data) {
    final f = _onOpen;
    if (f != null) {
      f(kind, data);
    } else {
      _waiting = (kind: kind, data: data, at: DateTime.now());
    }
  }

  /// Kişiye özel bildirim (yerel bildirim numarası, yönetim duyurularıyla çakışmasın diye ayrı aralıkta).
  static Future<void> _showPersonal(Map<dynamic, dynamic> m) async {
    final id = int.tryParse('${m['id']}') ?? 0;
    await _init();
    await _plugin.show(
      1000000000 + (id % 900000000),
      '${m['title'] ?? 'TR Live'}',
      '${m['body'] ?? ''}',
      _socialDetails,
      payload: jsonEncode({'kind': m['kind'], 'data': m['data']}),
    );
  }

  /// Bildirimler sayfası açılınca telefondaki bildirim çubuğunda kalan kişiye özel bildirimler silinir
  /// (diğer uygulamalardaki gibi: uygulamada okunan bildirim telefonda da kaybolur).
  static Future<void> clearSocial() async {
    try {
      await _init();
      final android = _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      if (android == null) return;
      final active = await android.getActiveNotifications();
      for (final n in active) {
        if (n.channelId == 'trlive_social' && n.id != null) await _plugin.cancel(n.id!, tag: n.tag);
      }
    } catch (_) {/* eski Android: yoksay */}
  }

  /// Uygulama kapalıyken gelen kişiye özel bildirimler (açılınca / öne gelince). İlk çalışmada yalnızca son numara
  /// kaydedilir (eski bildirimler yığılmasın).
  static Future<void> pollPersonal() async {
    if (Api.token == null) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    final last = prefs.getString(_personalKey);
    final j = await Api.get('/api/me/notifications/pending', query: {'after': last ?? '0'});
    if (last == null) {
      await prefs.setString(_personalKey, '${j['lastId'] ?? '0'}');
      return;
    }
    var maxId = int.tryParse(last) ?? 0;
    final serverLast = int.tryParse('${j['lastId'] ?? '0'}') ?? 0;
    if (maxId > serverLast) maxId = 0; // veritabanı sıfırlandı
    for (final m in (j['notifications'] is List ? j['notifications'] as List : const [])) {
      if (m is! Map) continue;
      final id = int.tryParse('${m['id']}') ?? 0;
      if (id <= maxId) continue;
      if (showLocally(fcm: _fcm, background: false, missed: true)) await _showPersonal(m);
      maxId = id;
    }
    await prefs.setString(_personalKey, '$maxId');
  }

  static Future<void> _show(int id, String title, String body) async {
    await _init();
    await _plugin.show(id, title, body, _details);
  }

  /// Sunucuya yeni bildirim var mı diye sorar. İlk çalışmada yalnızca son numarayı kaydeder (eski bildirimler
  /// yeni kurulan telefona yığılmasın).
  static Future<void> poll() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    var last = prefs.getString(_lastKey);
    final r = await Api.client
        .get(Uri.parse('${Api.baseUrl}/api/push/latest?after=${last ?? '0'}'), headers: {'X-App-Version': kAppVersion})
        .timeout(const Duration(seconds: 20));
    if (r.statusCode != 200) return;
    final j = jsonDecode(r.body);
    if (j is! Map) return;
    if (last == null) {
      await prefs.setString(_lastKey, '${j['lastId'] ?? '0'}');
      return;
    }
    // Sunucudaki son numara telefondakinden küçükse (veritabanı sıfırlandı) baştan say.
    final serverLast = int.tryParse('${j['lastId'] ?? '0'}') ?? 0;
    if ((int.tryParse(last) ?? 0) > serverLast) last = '0';
    var maxId = int.tryParse(last) ?? 0;
    final list = j['messages'] is List ? j['messages'] as List : const [];
    for (final m in list) {
      if (m is! Map) continue;
      final id = int.tryParse('${m['id']}') ?? 0;
      if (id <= maxId) continue;
      if (showLocally(fcm: _fcm, background: false, missed: true)) {
        await _show(id, '${m['title'] ?? 'TR Live'}', '${m['body'] ?? ''}');
      }
      maxId = id;
    }
    await prefs.setString(_lastKey, '$maxId');
  }

  /// Uygulama açılışında: bildirim izni, anlık (soket) bildirimler ve kaçırılanların kontrolü.
  static Future<void> start() async {
    _sub ??= SocketService.instance.events.listen((e) async {
      if (e['type'] == 'notify') {
        // Kişiye özel bildirim (soketten anında). Aynı numara iki kez gösterilmez.
        final id = int.tryParse('${e['id']}') ?? 0;
        try {
          final prefs = await SharedPreferences.getInstance();
          await prefs.reload();
          final last = int.tryParse(prefs.getString(_personalKey) ?? '0') ?? 0;
          if (id <= last) return;
          await prefs.setString(_personalKey, '$id');
          if (showLocally(fcm: _fcm, background: _background)) await _showPersonal(e);
        } catch (err, st) {
          // Numara "görüldü" yazıldıktan sonra gösterim başarısız olursa bildirim kaybolur: en azından kayda düşsün.
          ErrorLog.add('Bildirim gösterilemedi (kişisel)', err, st);
        }
        return;
      }
      if (e['type'] != 'push') return;
      final id = int.tryParse('${e['id']}') ?? 0;
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.reload();
        final last = int.tryParse(prefs.getString(_lastKey) ?? '0') ?? 0;
        if (id <= last) return;
        await prefs.setString(_lastKey, '$id');
        if (showLocally(fcm: _fcm, background: _background)) {
          await _show(id, '${e['title'] ?? 'TR Live'}', '${e['body'] ?? ''}');
        }
      } catch (err, st) {
        ErrorLog.add('Bildirim gösterilemedi (duyuru)', err, st);
      }
    });
    try {
      // İzin burada istenmez (açılışta / giriş ekranında değil): Micolive gibi girişten sonra ana sayfada bir kez sorulur.
      await _init();
      // Uygulama (yerel) bildirime dokunularak açıldıysa ilgili yere gidilir.
      final launch = await _plugin.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp == true) _handleTap(launch?.notificationResponse?.payload);
    } catch (_) {/* izin verilmezse bildirim gösterilmez, uygulama çalışır */}
    // Uygulama öne gelince kaçırılan bildirimler sorulur.
    WidgetsBinding.instance.removeObserver(_observer);
    WidgetsBinding.instance.addObserver(_observer);
    // Önce FCM: kapalıyken Android'in zaten gösterdiği bildirimler aşağıdaki sorguda yeniden gösterilmesin.
    await syncToken();
    try {
      await poll();
    } catch (_) {}
    try {
      await pollPersonal();
    } catch (_) {}
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(poll().catchError((_) {}));
      unawaited(pollPersonal().catchError((_) {}));
    }
  }
}
