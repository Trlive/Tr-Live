import 'dart:async';
import '../l10n/l10n.dart';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';
import '../version.dart';
import 'device_info.dart';

class ApiException implements Exception {
  final String message;
  final int? statusCode;

  /// Sunucunun özel durum etiketi (`totp_required`, `update_required`, `db_unavailable`).
  /// Çağıran, metin karşılaştırmak yerine buna bakar: hata mesajı değişince kod kırılmasın.
  final String? code;
  ApiException(this.message, [this.statusCode, this.code]);
  @override
  String toString() => message;
}

List<Map<String, dynamic>> listOf(dynamic v) =>
    v is List ? v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() : <Map<String, dynamic>>[];

Map<String, dynamic>? mapOf(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : null;

class Api {
  static const baseUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:3000');

  /// Google Play hesabının ülkesi (ISO, ör. "TR"). Play sürümünde [PlayBilling] doldurur; sunucuya X-Play-Country ile gider.
  static String? playCountry;
  static const _timeout = Duration(seconds: 20);

  /// Tüm uygulamanın paylaştığı HTTP istemcisi. Bağlantı açık tutulur (keep-alive): her istekte yeniden TLS el sıkışması
  /// yapılmaz — daha az internet, daha az pil, daha hızlı yanıt. Boşta 25 sn kalan bağlantı kapanır (sunucu tarafı
  /// kapatmadan ve operatör NAT'ı sessizce düşürmeden önce). Yanıtlar sıkıştırılmış (gzip) gelir, otomatik açılır.
  static HttpClient _inner = _newInner();
  static http.Client client = IOClient(_inner);

  static HttpClient _newInner() => HttpClient()
    ..idleTimeout = const Duration(seconds: 25)
    ..connectionTimeout = const Duration(seconds: 15)
    ..autoUncompress = true;

  /// Ağ değişince (Wi-Fi ↔ mobil veri) açık tutulan bağlantılar ölüdür: havuz yenilenir, böylece ilk istek (ör. hediye)
  /// "Sunucuya ulaşılamadı" ile boşa düşmez. Süren istekler bitene kadar eski havuz açık kalır.
  static void resetConnections() {
    final old = _inner;
    _inner = _newInner();
    client = IOClient(_inner);
    try {
      old.close();
    } catch (_) {}
  }

  /// Kısa ömürlü erişim token'ı (1 saat). Eski sürümden kalma oturumlarda 30 günlük tek token olabilir.
  static String? token;

  /// Yenileme token'ı: erişim token'ı dolunca yenisini almak için. Her yenilemede değişir.
  static String? refreshToken;

  /// Erişim token'ının dolacağı an (cihaz saatinden bağımsız: yanıt anı + süre).
  static DateTime? tokenExpiresAt;

  /// Oturum gerçekten sona erdiğinde (yenileme de reddedildi) çağrılır; main.dart giriş ekranına yönlendirir.
  static void Function()? onUnauthorized;

  /// Token çifti yenilenince kalıcı olarak kaydetmek için (AuthService).
  static Future<void> Function()? onTokensChanged;

  /// Sunucu zorunlu güncelleme istediğinde (HTTP 426).
  static void Function(String message, String? url)? onUpdateRequired;

  /// Sunucu bir sözleşmenin onaylanmasını istediğinde (HTTP 428, code: contract_required): main.dart sözleşme ekranını açar.
  static void Function(String kind)? onContractRequired;

  static Future<bool>? _refreshing;

  static Map<String, String> _headers([String contentType = 'application/json']) => {
        'Content-Type': contentType,
        'X-App-Version': kAppVersion,
        // Sunucu hata mesajlarını uygulamanın dilinde döndürür (Türkçe dışındaki diller şimdilik İngilizce).
        'X-App-Lang': L10n.lang.value, 'X-App-Channel': kAppChannel, if (Api.playCountry != null) 'X-Play-Country': Api.playCountry!,
        if (token != null) 'Authorization': 'Bearer $token',
      };

  /// Giriş/yenileme yanıtındaki token alanlarını uygular. Yanıtta olmayan alan eski değerini korur.
  static void setTokens(Map<String, dynamic> r) {
    final t = r['token'];
    if (t is String && t.isNotEmpty) token = t;
    final rt = r['refreshToken'];
    if (rt is String && rt.isNotEmpty) refreshToken = rt;
    final exp = r['expiresIn'];
    tokenExpiresAt = exp is num ? DateTime.now().add(Duration(seconds: exp.toInt())) : null;
  }

  static void clearTokens() {
    token = null;
    refreshToken = null;
    tokenExpiresAt = null;
  }

  /// Erişim token'ını yeniler. true: yenilendi · false: oturum gerçekten bitti (çıkış gerekir).
  /// Ağ hatasında [ApiException] fırlatır; bu durumda oturum KAPATILMAZ (internet gelince tekrar denenir).
  /// Aynı anda gelen çağrılar tek bir yenileme isteğini paylaşır (yenileme token'ı tek kullanımlıktır).
  static Future<bool> refreshSession() {
    if (refreshToken == null) return Future.value(false);
    return _refreshing ??= _doRefresh();
  }

  static Future<bool> _doRefresh() async {
    await Future<void>.delayed(Duration.zero); // _refreshing atanmadan iş bitmesin
    try {
      final key = await DeviceInfo.appKey();
      final rt = refreshToken;
      if (rt == null) return false;
      http.Response r;
      try {
        r = await client
            .post(_uri('/api/auth/refresh'),
                headers: {'Content-Type': 'application/json', 'X-App-Version': kAppVersion, 'X-App-Lang': L10n.lang.value, 'X-App-Channel': kAppChannel, if (Api.playCountry != null) 'X-Play-Country': Api.playCountry!},
                body: jsonEncode({'refreshToken': rt, 'device': {'appVersion': kAppVersion, if (key != null) 'key': key}}))
            .timeout(_timeout);
      } on TimeoutException {
        throw ApiException(tx('Sunucu yanıt vermedi. Lütfen tekrar deneyin.'));
      } catch (_) {
        throw ApiException(tx('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
      }
      if (r.statusCode == 200) {
        dynamic data;
        try {
          data = jsonDecode(utf8.decode(r.bodyBytes));
        } catch (_) {
          data = null;
        }
        if (data is! Map || data['token'] is! String) throw ApiException(tx('Oturum yenilenemedi. Lütfen tekrar deneyin.'));
        // Başka bir istek bu arada çıkış yaptırdıysa yeni token'lar yazılmaz.
        if (refreshToken != rt) return false;
        setTokens(Map<String, dynamic>.from(data));
        try {
          await onTokensChanged?.call();
        } catch (_) {/* kayıt yazılamasa da bu oturum çalışır */}
        return true;
      }
      if (r.statusCode == 401 || r.statusCode == 403) return false;
      throw ApiException(tx('Oturum yenilenemedi ({v1}). Lütfen tekrar deneyin.', {'v1': r.statusCode}), r.statusCode);
    } finally {
      _refreshing = null;
    }
  }

  /// Erişim token'ının süresi 2 dakikadan az kaldıysa önceden yeniler (gereksiz 401 turu olmasın).
  static Future<void> ensureFreshToken() async {
    final exp = tokenExpiresAt;
    if (token == null || refreshToken == null || exp == null) return;
    if (DateTime.now().isBefore(exp.subtract(const Duration(minutes: 2)))) return;
    await refreshSession();
  }

  static Uri _uri(String path, [Map<String, String>? query]) {
    final u = Uri.parse('$baseUrl$path');
    return query == null || query.isEmpty ? u : u.replace(queryParameters: {...u.queryParameters, ...query});
  }

  /// Korumalı medya (hediye, çerçeve, giriş efekti) yalnız oturumla verilir (sunucu: media_access.service.js).
  /// Yalnız KENDİ sunucumuzun `/media/` adreslerine erişim token'ı eklenir; başka sunucuya (CDN, üçüncü taraf) token gitmez.
  /// Sunucu dosyayı depoya (R2) yönlendirirse Dart HttpClient başka kökene giden yönlendirmede bu başlığı zaten düşürür.
  static Map<String, String> mediaHeaders(String? url) {
    final t = token;
    if (t == null || url == null || !isOwnMedia(url)) return const {};
    return {'Authorization': 'Bearer $t'};
  }

  static final Uri _base = Uri.parse(baseUrl);

  static bool isOwnMedia(String url) {
    final u = Uri.tryParse(url);
    if (u == null) return false;
    final own = !u.hasScheme || (u.scheme == _base.scheme && u.host == _base.host && u.port == _base.port);
    return own && u.path.startsWith('/media/');
  }

  /// Token'ı gerekiyorsa tazeleyip başlığı verir (indirme öncesi).
  static Future<Map<String, String>> freshMediaHeaders(String? url) async {
    if (url == null || !isOwnMedia(url)) return const {};
    try {
      await ensureFreshToken();
    } catch (_) {}
    return mediaHeaders(url);
  }

  /// Sunucu "/uploads/xyz.png" gibi göreli adres döndürebilir.
  static String? absoluteUrl(String? url) {
    if (url == null || url.isEmpty) return null;
    // 'style:' = kodla çizilen eşya (dosya değil): olduğu gibi kalır.
    return url.startsWith('http') || url.startsWith('style:') ? url : '$baseUrl$url';
  }

  static Future<Map<String, dynamic>> _send(Future<http.Response> Function() request,
      {Duration? timeout, bool mutating = false, bool retried = false, bool netRetried = false}) async {
    if (!retried) {
      try {
        await ensureFreshToken();
      } catch (_) {/* ağ hatası: istek yine denenir, hata oradan gösterilir */}
    }
    final sentToken = token; // istek bu token ile gidiyor (yanıt gelene kadar değişebilir)
    http.Response r;
    try {
      r = await request().timeout(timeout ?? _timeout);
    } on TimeoutException {
      // Değişiklik yapan istekte (hediye, satın alma…) sunucu işlemi yapmış olabilir: körü körüne tekrar ettirme.
      throw ApiException(mutating
          ? tx('Sunucu zamanında yanıt vermedi; işlem gerçekleşmiş olabilir. Tekrar denemeden önce bakiyeni/sonucu kontrol et.')
          : tx('Sunucu yanıt vermedi. Lütfen tekrar deneyin.'));
    } catch (_) {
      // Okuma isteği: açık tutulan bağlantı bu arada kopmuş olabilir; yeni bağlantıyla bir kez daha dene.
      if (!mutating && !netRetried) {
        await Future<void>.delayed(const Duration(milliseconds: 300));
        return _send(request, timeout: timeout, mutating: mutating, retried: retried, netRetried: true);
      }
      throw ApiException(tx('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
    }
    dynamic data;
    try {
      data = jsonDecode(utf8.decode(r.bodyBytes));
    } catch (_) {
      data = null;
    }
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
    }
    if (r.statusCode == 401 && token != null) {
      // Başka bir istek bu arada token'ı yeniledi: yeni token'la bir kez daha dene.
      if (!retried && token != sentToken) return _send(request, timeout: timeout, mutating: mutating, retried: true, netRetried: netRetried);
      // Erişim token'ının süresi dolmuş olabilir: bir kez yenileyip isteği tekrarla. 401'de sunucu isteği işlemez,
      // bu yüzden hediye gibi değişiklik yapan istekleri tekrarlamak güvenlidir.
      if (!retried && refreshToken != null) {
        if (await refreshSession()) return _send(request, timeout: timeout, mutating: mutating, retried: true, netRetried: netRetried);
      }
      // Yalnızca reddedilen token hâlâ geçerli oturumsa çıkış yapılır (bu arada çıkış/yeniden giriş olduysa dokunulmaz).
      if (token != null && token == sentToken) onUnauthorized?.call();
    }
    final message = data is Map && data['message'] is String ? data['message'] as String : tx('İstek başarısız ({v1}).', {'v1': r.statusCode});
    final errCode = data is Map && data['code'] is String ? data['code'] as String : null;
    if (r.statusCode == 426) {
      final url = data is Map && data['updateUrl'] is String ? data['updateUrl'] as String : null;
      onUpdateRequired?.call(message, url);
    }
    if (r.statusCode == 428 && errCode == 'contract_required' && data is Map && data['kind'] is String) {
      onContractRequired?.call(data['kind'] as String);
    }
    throw ApiException(message, r.statusCode, errCode);
  }

  static Future<Map<String, dynamic>> get(String path, {Map<String, String>? query}) =>
      _send(() => client.get(_uri(path, query), headers: _headers()));

  static Future<Map<String, dynamic>> post(String path, [Map<String, dynamic>? body]) =>
      _send(() => client.post(_uri(path), headers: _headers(), body: jsonEncode(body ?? {})), mutating: true);

  /// Para işlemleri için tek seferlik anahtar (Idempotency-Key).
  static String newIdempotencyKey() {
    final rnd = Random.secure();
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return List.generate(32, (_) => chars[rnd.nextInt(chars.length)]).join();
  }

  /// Sonucu öğrenilemeyen para istekleri (yanıt hiç gelmedi ya da sunucu o sırada yeniden başlıyordu). Kullanıcı aynı
  /// işleme tekrar dokununca YENİ değil AYNI anahtar gider: ilk istek sunucuda işlenmişse ikinci kez ödenmez, kayıtlı
  /// sonucu döner; işlenmemişse şimdi bir kez işlenir.
  static final Map<String, ({String key, DateTime at})> _unsettled = {};
  static const _unsettledFor = Duration(minutes: 10);

  /// İlk istek sunucuda hâlâ sürüyor. Kod, mesajın dilinden bağımsızdır; eski sunucu kod göndermez, metne bakılır.
  static bool _stillRunning(ApiException e) =>
      e.statusCode == 409 && (e.code == 'idempotency_running' || (e.code == null && e.message.contains('sürüyor')));

  /// İsteği işleme hiç ulaştırmadan geri çeviren yanıtlar: oturum, yetki, sürüm, sözleşme, çok istek.
  static const _gate = {401, 403, 426, 428, 429};

  /// Sunucu kesin sonuç bildirdi mi? Değilse (ağ hatası, 5xx, "sürüyor", sonucu bilinmeyen kayıt) işlem yapılmış olabilir.
  /// Kapıdan dönen yanıt ([_gate]) da kesin sayılmaz: yanıtı kaybolan ÖNCEKİ istek hakkında bir şey söylemez. Anahtarı
  /// tutmanın zararı yoktur; sunucu reddettiği isteğin anahtarını kendisi siler.
  static bool _isFinal(ApiException e) {
    final s = e.statusCode;
    return s != null && s < 500 && !_gate.contains(s) && !_stillRunning(e) && e.code != 'idempotency_unknown';
  }

  /// Para harcayan istek (hediye, satın alma, bozdurma ...). Sunucu aynı anahtarla gelen isteği bir kez işler;
  /// bu yüzden ağ hatası / zaman aşımında aynı anahtarla bir kez kendiliğinden tekrar denenir — iki kez ödenmez.
  /// [key] verilirse o kullanılır (anahtarı işleme göre kendi saklayan ekranlar: hediye, özel mesaj); verilmezse sonucu belirsiz kalan
  /// son aynı isteğin anahtarı ([_unsettled]), o da yoksa yeni anahtar.
  static Future<Map<String, dynamic>> postOnce(String path, Map<String, dynamic> body, {String? key}) async {
    final sig = '$path ${jsonEncode(body)}';
    final now = DateTime.now();
    _unsettled.removeWhere((_, v) => now.difference(v.at) > _unsettledFor);
    final k = key ?? _unsettled[sig]?.key ?? newIdempotencyKey();
    if (key == null) _unsettled[sig] = (key: k, at: now);
    try {
      final r = await _postOnce(path, body, k);
      _unsettled.remove(sig);
      return r;
    } on ApiException catch (e) {
      if (_isFinal(e)) _unsettled.remove(sig);
      rethrow;
    }
  }

  static Future<Map<String, dynamic>> _postOnce(String path, Map<String, dynamic> body, String k) async {
    Future<http.Response> req() => client.post(_uri(path), headers: {..._headers(), 'Idempotency-Key': k}, body: jsonEncode(body));
    try {
      return await _send(req, mutating: true);
    } on ApiException catch (e) {
      // Sunucu yanıt verdi: sonuç kesin. 502 / 503 / 504 uygulama sunucusunun yanıtı sayılmaz (yeniden başlıyor ya da
      // yetişemedi; istek işlenmiş olabilir): ağ hatası gibi aynı anahtarla bir kez daha sorulur.
      if (e.statusCode != null && !const {502, 503, 504}.contains(e.statusCode)) rethrow;
    }
    // Yanıt gelmedi (yavaş bağlantı): aynı anahtarla tekrar sorulur. İlk istek sunucuda hâlâ sürüyorsa (409)
    // birkaç kez beklenip sonucu alınır; böylece işlem yapıldığı halde hata gösterilmez.
    for (var i = 0; ; i++) {
      await Future<void>.delayed(Duration(seconds: i == 0 ? 1 : 2));
      try {
        return await _send(req, mutating: true);
      } on ApiException catch (e) {
        if (!_stillRunning(e) || i >= 5) rethrow;
      }
    }
  }

  static Future<Map<String, dynamic>> patch(String path, [Map<String, dynamic>? body]) =>
      _send(() => client.patch(_uri(path), headers: _headers(), body: jsonEncode(body ?? {})), mutating: true);

  static Future<Map<String, dynamic>> put(String path, [Map<String, dynamic>? body]) =>
      _send(() => client.put(_uri(path), headers: _headers(), body: jsonEncode(body ?? {})), mutating: true);

  static Future<Map<String, dynamic>> delete(String path, [Map<String, dynamic>? body]) =>
      _send(() => client.delete(_uri(path), headers: _headers(), body: body == null ? null : jsonEncode(body)), mutating: true);

  /// Ham görsel yükleme (png / jpeg / webp).
  static Future<Map<String, dynamic>> putBytes(String path, Uint8List bytes, String contentType) =>
      _send(() => client.put(_uri(path), headers: _headers(contentType), body: bytes), timeout: const Duration(minutes: 2), mutating: true);

  /// Ham dosya gönderimi (POST) — büyük dosyalar için uzun zaman aşımı.
  /// [bytesPerSec] verilirse gövde o hızla yollanır; her parçada yeniden sorulur, null dönerse kalanı tam hızla gider.
  static Future<Map<String, dynamic>> postBytes(String path, Uint8List bytes, String contentType,
          {Map<String, String>? query, int? Function()? bytesPerSec}) =>
      _send(
          () => bytesPerSec == null
              ? client.post(_uri(path, query), headers: _headers(contentType), body: bytes)
              : _postPaced(_uri(path, query), _headers(contentType), bytes, bytesPerSec),
          timeout: const Duration(minutes: 6),
          mutating: true);

  static Future<http.Response> _postPaced(Uri uri, Map<String, String> headers, Uint8List bytes, int? Function() rate) async {
    final rq = http.StreamedRequest('POST', uri)
      ..headers.addAll(headers)
      ..contentLength = bytes.length;
    var open = true;
    unawaited(() async {
      const step = 16 * 1024;
      for (var i = 0; i < bytes.length && open; i += step) {
        final end = min(i + step, bytes.length);
        rq.sink.add(Uint8List.sublistView(bytes, i, end));
        final r = rate();
        if (r != null) await Future<void>.delayed(Duration(microseconds: (end - i) * 1000000 ~/ r));
      }
      unawaited(rq.sink.close());
    }());
    try {
      return await http.Response.fromStream(await client.send(rq));
    } finally {
      open = false; // yanıt geldi ya da bağlantı koptu: gövde yollanmaya devam etmesin
    }
  }
}
