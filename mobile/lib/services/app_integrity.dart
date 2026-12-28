import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../version.dart';
import 'api.dart';
import 'error_log.dart';
import 'session.dart';

/// Değiştirilmiş (yeniden imzalanmış) uygulama tespiti.
///
/// Android'de içi değiştirilen uygulama yeniden imzalanmak ZORUNDADIR ve imzalayan anahtar değişir. İki katman var:
///  1. Telefonda: imza beklenenden farklıysa uygulama açılmaz. GitHub APK'sına kendi imzamızın parmak izi derlemede gömülür
///     (`TRLIVE_CERT_SHA256`). Google Play uygulamayı kendi anahtarıyla yeniden imzaladığı için Play sürümüne gömülemez;
///     gerçek Play imzasını sunucu bildirir (`/api/app/config` → `appCheck`).
///  2. Sunucuda: Google'ın imzaladığı belge (Play Integrity) sunucuya gönderilir, kararı sunucu verir. Kopyanın kodu
///     değiştirilse de bu belge taklit edilemez (backend: modules/system/app_check.rules.js).
///
/// Kesin değilse kimse kilitlenmez: imza okunamıyorsa, gerçek imza henüz bilinmiyorsa ya da uygulamayı Google Play
/// kurduysa devam edilir. Dürüst sınır: kodu kırıp bu denetimi söken usta bir saldırgan tamamen durdurulamaz; hediye ve
/// çerçeve dosyalarının asıl koruması sunucudadır (yalnız oturumla, süreli adresle, hız sınırıyla verilir).
class AppIntegrity {
  AppIntegrity._();

  static const String expected = String.fromEnvironment('TRLIVE_CERT_SHA256');
  static const String package = 'com.trlive.tr_live';
  static const String _store = 'com.android.vending';
  static const MethodChannel _device = MethodChannel('trlive/device');
  static const String _signersKey = 'app_signers';
  static const String _nextKey = 'app_check_next';

  /// Yalnız yayın sürümünde (Android). Testler açabilir.
  static bool active = kReleaseMode && defaultTargetPlatform == TargetPlatform.android;

  /// Kopya olduğu anlaşılınca bir kez çağrılır (main.dart: kilit ekranı, sonra çıkış).
  static void Function()? onModified;
  static bool get locked => _locked;
  static bool _locked = false;

  /// Resmî uygulamanın indirme adresi (panelde yazan; boşsa Play sürümünde mağaza sayfası).
  static String? get officialUrl => _url ?? (kAppChannel == 'play' ? 'https://play.google.com/store/apps/details?id=$package' : null);
  static String? _url;

  static List<String> _known = const [];
  static bool _configured = false; // sunucu ayarı geldi mi
  static int? _project; // Google proje numarası (null: sunucuda Google bağlantısı yok)

  static String norm(String s) => s.replaceAll(':', '').replaceAll(' ', '').toUpperCase();

  /// [certs]: cihazın bildirdiği imza sertifikası özetleri. Biri beklenenle aynıysa uygulama resmîdir.
  static bool matches(String want, List<String> certs) {
    final w = norm(want);
    return w.length == 64 && certs.any((c) => norm(c) == w);
  }

  /// Uygulama yeniden imzalanmış bir kopya mı (saf kural). [want]: derlemeye gömülü parmak izi (GitHub APK'sı; Play'de boş),
  /// [known]: sunucunun bildirdiği gerçek imzalar. Uygulamayı Play kurduysa özgündür: Play bu adla başka imza kurmaz.
  static bool isCopy({required String want, required List<String> certs, List<String> known = const [], String? pkg, String? installer}) {
    if (certs.isEmpty) return false; // cihaz bilgiyi veremedi: gerçek kullanıcıyı kilitleme
    if (want.isNotEmpty) return !matches(want, certs);
    if (known.isEmpty || (installer == _store && pkg == package)) return false;
    return !certs.any((c) => known.contains(norm(c)));
  }

  static ({List<String> certs, String? pkg, String? installer})? _me;
  static Future<({List<String> certs, String? pkg, String? installer})> _facts() async {
    final had = _me;
    if (had != null) return had;
    var certs = const <String>[];
    Map<String, String?>? src;
    try {
      certs = await _device.invokeListMethod<String>('signingCertSha256') ?? const [];
      src = await _device.invokeMapMethod<String, String?>('appSource');
    } catch (_) {/* okunamadı: karar verilmez */}
    final f = (certs: certs, pkg: src?['pkg'], installer: src?['installer']);
    if (certs.isNotEmpty) _me = f;
    return f;
  }

  static Future<void> _checkLocal() async {
    final f = await _facts();
    if (isCopy(want: expected, certs: f.certs, known: _known, pkg: f.pkg, installer: f.installer)) _lock();
  }

  static void _lock() {
    if (_locked) return;
    _locked = true;
    onModified?.call();
  }

  /// Uygulama açılırken: son bilinen gerçek imzalarla (internet beklemeden) denetler.
  static Future<void> start() async {
    if (!active) return;
    try {
      _known = (await SharedPreferences.getInstance()).getStringList(_signersKey) ?? const [];
    } catch (_) {/* kayıt okunamadı: ayar gelince denetlenir */}
    await _checkLocal();
  }

  /// Uygulama ayarı her geldiğinde: gerçek imzalar saklanır, telefon denetlenir, zamanı geldiyse Google belgesi gönderilir.
  static Future<void> onConfig(Map<String, dynamic>? c) async {
    final a = c?['appCheck'];
    if (!active || a is! Map) return;
    final url = c?['updateUrl'];
    if (url is String && url.isNotEmpty) _url = url;
    _configured = true;
    _project = int.tryParse('${a['project']}');
    final list = [for (final s in (a['signers'] is List ? a['signers'] as List : const [])) norm('$s')];
    if (!listEquals(list, _known)) {
      _known = list;
      try {
        await (await SharedPreferences.getInstance()).setStringList(_signersKey, list);
      } catch (_) {/* bir sonraki ayarda yeniden yazılır */}
    }
    await _checkLocal();
    await report();
  }

  static bool _busy = false;
  static (String, DateTime) _next = ('', DateTime(2000)); // hangi hesap için, ne zamana kadar sorulmaz

  /// Google'ın belgesini sunucuya gönderir. Sıklığı sunucu söyler (özgün bulunduysa haftada, değilse günde bir). Ağ hatası
  /// kimseyi etkilemez, 10 dakika sonra yeniden denenir.
  static Future<void> report() async {
    final uid = Session.id;
    if (!active || _busy || _locked || !_configured || uid.isEmpty || Api.token == null) return;
    final who = '$uid|$kAppVersion|';
    final now = DateTime.now();
    if (_next.$1 == who && now.isBefore(_next.$2)) return;
    _busy = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString(_nextKey) ?? '';
      final at = saved.startsWith(who) ? DateTime.fromMillisecondsSinceEpoch(int.tryParse(saved.substring(who.length)) ?? 0) : now;
      // Telefonun saati ileri alınıp düzeltildiyse kayıt aylar sonrasını gösterebilir: o zaman geçersiz sayılır.
      if (now.isBefore(at) && at.difference(now) < const Duration(days: 8)) {
        _next = (who, at);
        return;
      }
      _next = (who, now.add(const Duration(minutes: 10)));
      final (token, note) = await _token(uid);
      final r = await _send(token, note);
      final next = now.add(Duration(days: (r['days'] is int ? r['days'] as int : 1).clamp(1, 7)));
      _next = (who, next);
      await prefs.setString(_nextKey, '$who${next.millisecondsSinceEpoch}');
    } on ApiException catch (e) {
      if (e.code != 'app_modified') return;
      _told = true;
      _lock();
    } catch (_) {
      // ağ yok: 10 dakika sonra yeniden
    } finally {
      _busy = false;
    }
  }

  static Future<(String?, String)> _token(String uid) async {
    if (_project == null) return (null, 'proje yok');
    try {
      final t = await _device
          .invokeMethod<String>('integrityToken', {'project': _project, 'bind': 'trlive-app-check:$uid'})
          .timeout(const Duration(seconds: 60));
      return (t, '');
    } on PlatformException catch (e) {
      return (null, 'google ${e.code}');
    } catch (e) {
      return (null, e is TimeoutException ? 'zaman aşımı' : 'yerel kod yok');
    }
  }

  /// Tek bir istek için Google belgesi ([bind] belgeyi o isteğe bağlar). Alınamazsa null.
  static Future<String?> tokenFor(int project, String bind) async {
    if (defaultTargetPlatform != TargetPlatform.android) return null;
    try {
      return await _device.invokeMethod<String>('integrityToken', {'project': project, 'bind': bind}).timeout(const Duration(seconds: 20));
    } catch (_) {
      return null; // Google Play yok, ağ yok ya da süre doldu
    }
  }

  static Future<Map<String, dynamic>> _send(String? token, String note) async {
    final f = await _facts();
    return Api.post('/api/me/app-check', {'token': token, 'note': note, 'signers': f.certs, 'pkg': f.pkg, 'installer': f.installer});
  }

  static bool _told = false; // kopya olduğunu sunucu söyledi: oturum zaten kapalı

  /// Telefonda kopya olduğu anlaşıldı: sunucu bu oturumu kapatıp kaydetsin (çıkıştan hemen önce).
  static Future<void> tell() async {
    if (_told || Api.token == null) return;
    try {
      await _send(null, 'telefon').timeout(const Duration(seconds: 6));
    } catch (_) {/* 403: sunucu oturumu kapattı; ağ yoksa telefondaki oturum yine silinir */}
  }

  /// Çıkışta: sıradaki oturum yeniden denetlensin.
  static Future<void> forget() async {
    _next = ('', DateTime(2000));
    try {
      await (await SharedPreferences.getInstance()).remove(_nextKey);
    } catch (_) {/* en geç bir hafta sonra yeniden sorulur */}
  }

  static bool _watched = false;
  static bool _logged = false;
  static DateTime _lookAt = DateTime(2000);
  static Future<bool>? _looking;

  /// Uygulamanın içini okuyan bir araç (Frida, Xposed türü) bağlı mı. O sürede hediye ve çerçeve dosyaları açılmaz
  /// (media_vault.dart). Dakikada bir bakılır; bakılamazsa yok sayılır.
  static Future<bool> watched() async {
    if (!active || DateTime.now().isBefore(_lookAt)) return _watched;
    return _looking ??= _look().whenComplete(() => _looking = null);
  }

  static Future<bool> _look() async {
    try {
      _watched = await _device.invokeMethod<bool>('watched').timeout(const Duration(seconds: 2)) ?? false;
    } catch (_) {/* son bilinen geçerli */}
    _lookAt = DateTime.now().add(const Duration(minutes: 1));
    if (_watched && !_logged) {
      _logged = true;
      ErrorLog.add('Güvenlik', 'Uygulamanın içini okuyan bir araç bağlı (Frida / Xposed türü); hediye dosyaları açılmadı');
    }
    return _watched;
  }

  @visibleForTesting
  static void resetForTest() {
    _watched = false;
    _logged = false;
    _lookAt = DateTime(2000);
    _locked = false;
    _busy = false;
    _told = false;
    _known = const [];
    _configured = false;
    _project = null;
    _me = null;
    _url = null;
    _next = ('', DateTime(2000));
    onModified = null;
  }
}
