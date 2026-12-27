import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart' show defaultTargetPlatform, TargetPlatform, visibleForTesting;
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'api.dart';
import 'media_vault.dart';
import 'room_audio.dart';

/// Önceden indirme sırasındaki dosya.
typedef PrefetchItem = ({String url, int? bytes, void Function()? onFail});

/// Hediye/çerçeve dosyalarını kullanıcının telefonuna (uygulama önbelleği) bir kez indirir; sonra internetsiz oynatır.
/// Dosya adı sunucudaki benzersiz adrese bağlıdır, aynı dosya ikinci kez indirilmez. Korumalı dosya geldiği gibi (şifreli)
/// saklanır, yalnız oynatılırken açılır ([MediaFile]).
class MediaCache {
  static final Map<String, Future<MediaFile>> _inflight = {};
  static Directory? _dir;
  static const int maxBytes = 400 * 1024 * 1024;

  @visibleForTesting
  static final String folder = '${Directory.systemTemp.path}/trlive_media2';

  static Future<Directory> _root() async {
    final d = _dir ?? Directory(folder);
    if (!await d.exists()) await d.create(recursive: true);
    if (_dir == null) _dropOld();
    return _dir = d;
  }

  /// 2.195.0 öncesinden kalan düz (şifresiz) kopyalar silinir; gereken dosya şifreli olarak yeniden iner.
  static void _dropOld() {
    for (final name in const ['trlive_media', 'trlive_img', 'flutter_vap_kit']) {
      Directory('${Directory.systemTemp.path}/$name').delete(recursive: true).ignore();
    }
    PlainCopy.sweep();
  }

  static String _name(String url) {
    final path = url.split('?').first;
    final last = path.split('/').last;
    final safe = last.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    final h = path.hashCode.toUnsigned(32).toRadixString(16);
    return '${h}_$safe';
  }

  /// Dosya telefonda varsa onu, yoksa indirip kaydederek döndürür.
  /// [expectedBytes]: varlık listesinden (manifest) bilinen boyut. Sunucu `content-length`
  /// göndermezse bu kullanılır; ikisi de yoksa boyut denetimi atlanır.
  static Future<MediaFile> get(String url, {int? expectedBytes}) {
    _slow.remove(url); // dosya şimdi gerekiyor: arka planda yavaş iniyorsa kalanı tam hızla iner
    return _fetch(url, expectedBytes);
  }

  static Future<MediaFile> _fetch(String url, int? expectedBytes) {
    return _inflight.putIfAbsent(url, () async {
      try {
        final dir = await _root();
        final f = File('${dir.path}/${_name(url)}');
        if (await f.exists()) {
          final m = await MediaFile.open(f);
          final len = await m?.length() ?? 0;
          // Beklenen boyut biliniyorsa uyuşmayan dosya (eski sürümden kalan yarım indirme) ve anahtarı
          // artık tutmayan şifreli dosya silinip yeniden indirilir.
          if (m != null && len > 0 && (expectedBytes == null || m.packed || len == expectedBytes)) {
            f.setLastModified(DateTime.now()).catchError((_) => null);
            return m;
          }
          await f.delete().catchError((_) => f);
        }
        // Dosya belleğe toplanmadan doğrudan diske akıtılır: hediye yağmurunda aynı anda inen büyük videolar
        // (her biri 5–20 MB) belleği doldurup uygulamayı kapatmasın.
        final tmp = File('${f.path}.part');
        Future<http.StreamedResponse> fetch() async => Api.client
            .send(http.Request('GET', Uri.parse(url))..headers.addAll(await MediaVault.headers(url)))
            .timeout(const Duration(seconds: 30));
        var r = await fetch();
        // Erişim token'ı tam o anda dolmuşsa bir kez yenilenip tekrar denenir (korumalı medya oturum ister).
        if (r.statusCode == 401 && Api.isOwnMedia(url) && await Api.refreshSession()) {
          r.stream.listen((_) {}).cancel();
          r = await fetch();
        }
        if (r.statusCode != 200) {
          r.stream.listen((_) {}).cancel();
          throw Exception('indirilemedi (${r.statusCode})');
        }
        // Sunucunun söylediği boyut: inen baytlarla karşılaştırılacak.
        // CDN yönlendirmesi devreye girdiğinden beri bu daha da önemli — araya giren bir vekil
        // sunucu gövdeyi erken kesip 200 döndürebiliyor.
        final declared = int.tryParse(r.headers['content-length'] ?? '') ?? (r.headers.containsKey('x-media-seal') ? null : expectedBytes) ?? -1;
        final sink = tmp.openWrite();
        var written = 0;
        final spent = Stopwatch()..start();
        try {
          // `await for`: gövde beklerken bağlantı da durur (sunucu daha hızlı yollayamaz), hata çıkınca indirme kesilir.
          await for (final chunk in r.stream.timeout(const Duration(seconds: 45))) {
            written += chunk.length;
            sink.add(chunk);
            if (_slow.contains(url)) {
              await _pace(url, chunk.length);
              spent.reset(); // süre sınırı yalnız dosyayı bekleyen biri varken işler
            } else if (spent.elapsed > const Duration(minutes: 3)) {
              throw TimeoutException('indirme çok uzun sürdü');
            }
          }
          await sink.flush();
        } finally {
          await sink.close();
        }
        // Eksik inen dosya ATILIR. Eskiden yalnızca "sıfır bayt" durumu yakalanıyordu: bağlantı
        // yarıda kesilip gövde düzgün kapanırsa yarım dosya kalıcı önbelleğe giriyor ve o hediye
        // o telefonda bir daha ASLA düzgün oynamıyordu (dosya var sayıldığı için yeniden inmiyor).
        if (written == 0 || (declared > 0 && written != declared)) {
          await tmp.delete().catchError((_) => tmp);
          throw Exception('indirilemedi (eksik dosya: $written/$declared)');
        }
        final m = await MediaFile.open(tmp);
        if (m == null) {
          await tmp.delete().catchError((_) => tmp);
          throw Exception('indirilemedi (açılamayan dosya)');
        }
        await tmp.rename(f.path);
        _trim(dir);
        return MediaFile(f, key: m.key, packed: m.packed);
      } finally {
        _inflight.remove(url);
      }
    });
  }

  static final List<PrefetchItem> _queue = [];
  static final Set<String> _queued = {};
  static int _running = 0;
  static const int _parallel = 3;

  // ---------- Odadayken yavaş indirme ----------
  // Ölçüm (20 Mbit hat, yönlendiricide 100 paketlik kuyruk; 64 kbit ses akışı): aynı anda 120 dosya inerken ses
  // paketlerinin %10,9'u kayboluyordu (en kötü saniyede %26), 3 dosyada %1,3; tek dosya 2 Mbit/sn ile inerken kayıp yok.

  /// Odadayken arka plan indirmelerinin TOPLAM hızı (bayt/sn): 2 Mbit/sn.
  static const int roomBytesPerSec = 250 * 1000;

  /// Odada mıyız (testte değiştirilir).
  @visibleForTesting
  static bool Function() roomActive = () => RoomAudio.inRoom;

  /// Ses şu an zayıf mı: true iken odadaki arka plan indirmesi tamamen bekler (oda ekranı yazar).
  static bool hold = false;

  /// Arka planda inen (hızı sınırlanabilir) dosyalar.
  static final Set<String> _slow = {};
  static DateTime _paceUntil = DateTime.fromMillisecondsSinceEpoch(0);

  /// Arka plan indirmesini odadayken [roomBytesPerSec] hızında tutar. Bütçe, o an inen bütün arka plan dosyalarının
  /// ortağıdır (odaya girildiğinde önceden başlamış birkaç indirme sürüyor olabilir).
  static Future<void> _pace(String url, int bytes) async {
    if (!roomActive()) return;
    final now = DateTime.now();
    final from = _paceUntil.isAfter(now) ? _paceUntil : now;
    _paceUntil = from.add(Duration(microseconds: bytes * 1000000 ~/ roomBytesPerSec));
    await Future<void>.delayed(_paceUntil.difference(now));
    while (hold && roomActive() && _slow.contains(url)) {
      await Future<void>.delayed(const Duration(seconds: 1));
    }
  }

  /// Arka planda önceden indirir (hediye paneli açılınca); hatalar yutulur.
  /// Aynı anda en fazla 3 dosya, odadayken TEK dosya ve sınırlı hızla iner: indirme konuşmayı kesmesin.
  /// [first] true: sıranın başına eklenir (hediye paneli açıkken o hediyeler önce insin).
  static void prefetch(Iterable<String?> urls, {bool first = false}) {
    final list = [for (final u in urls) if (u != null && u.isNotEmpty) (url: u, bytes: null, onFail: null)];
    // Mobil veride (kotalı bağlantı) önceden indirme yapılmaz: hediye gönderilince / gelince o an iner.
    unmetered().then((ok) {
      if (ok) enqueue(list, first: first);
    });
  }

  static DateTime _meterAt = DateTime.fromMillisecondsSinceEpoch(0);
  static bool _unmetered = true;

  /// Bağlantı kotasız mı (Wi-Fi). Mobil veride false. Sonuç 1 dk saklanır (her çağrıda Android'e sorulmaz).
  static Future<bool> unmetered() async {
    if (defaultTargetPlatform != TargetPlatform.android) return true;
    if (DateTime.now().difference(_meterAt) < const Duration(minutes: 1)) return _unmetered;
    try {
      _unmetered = !(await const MethodChannel('trlive/device').invokeMethod<bool>('isMetered') ?? false);
    } catch (_) {
      _unmetered = true; // eski derleme: eskisi gibi indir
    }
    _meterAt = DateTime.now();
    return _unmetered;
  }

  /// Ağ değişti (Wi-Fi ↔ mobil veri): bağlantının kotalı olup olmadığı hemen yeniden sorulur.
  static void networkChanged() => _meterAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Sıraya ekler. Kotasız bağlantıda çağrılır ([prefetch] ve varlık listesi).
  static void enqueue(Iterable<PrefetchItem> items, {bool first = false}) {
    final add = <PrefetchItem>[];
    for (final it in items) {
      if (_queued.contains(it.url)) {
        if (!first) continue;
        final i = _queue.indexWhere((q) => q.url == it.url);
        if (i >= 0) add.add(_queue.removeAt(i)); // sırada bekliyor: başa alınır
        continue;
      }
      _queued.add(it.url);
      add.add(it);
    }
    if (first) {
      _queue.insertAll(0, add);
    } else {
      _queue.addAll(add);
    }
    _pump();
  }

  static bool _dropped = false;

  /// Mobil veriye geçildiği için sıra yarım kaldı mı (bir kez okunur).
  static bool takeDropped() {
    final d = _dropped;
    _dropped = false;
    return d;
  }

  static void _pump() {
    while (_queue.isNotEmpty && _running < (roomActive() ? 1 : _parallel)) {
      final it = _queue.removeAt(0);
      _running++;
      _run(it).whenComplete(() {
        _running--;
        _queued.remove(it.url);
        _pump();
      });
    }
  }

  static Future<void> _run(PrefetchItem it) async {
    // Sıra dakikalarca sürebilir: bu arada mobil veriye geçildiyse kota harcanmaz, kalanlar bırakılır.
    if (!await unmetered()) {
      _dropped = true;
      _queued.removeAll([for (final q in _queue) q.url]);
      _queue.clear();
      return;
    }
    if (!_inflight.containsKey(it.url)) _slow.add(it.url); // zaten (tam hızla) iniyorsa yavaşlatılmaz
    try {
      await _fetch(it.url, it.bytes);
    } catch (_) {
      it.onFail?.call();
    } finally {
      _slow.remove(it.url);
    }
  }

  static bool _giftsWarmed = false;

  /// En ucuz (en sık gönderilen) 24 hediyenin animasyonunu (bir kez) telefona indirir; hediye gelince anında oynar.
  /// Hepsi indirilmez: yüksek kaliteli hediyeler büyüktür, diğerleri gelince / panelde görününce iner.
  static Future<void> warmGifts({bool force = false}) async {
    if (_giftsWarmed && !force) return;
    if (!await unmetered()) return; // mobil veride toplu indirme yok; Wi-Fi'de bir sonraki oda girişinde iner
    try {
      final r = await Api.get('/api/gifts');
      final list = r['gifts'];
      if (list is! List) return;
      _giftsWarmed = true;
      final gifts = [for (final g in list) if (g is Map) g]
        ..sort((a, b) => (num.tryParse('${a['coinPrice']}') ?? 0).compareTo(num.tryParse('${b['coinPrice']}') ?? 0));
      prefetch([for (final g in gifts.take(24)) Api.absoluteUrl(g['animationUrl'] as String?)]);
    } catch (_) {/* internet yoksa sonra denenir */}
  }

  static DateTime _trimAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Önbellek sınırı aşıldıysa en eski dosyaları siler. Klasörü taramak pahalı: en fazla 2 dk'da bir.
  static Future<void> _trim(Directory dir) async {
    if (DateTime.now().difference(_trimAt) < const Duration(minutes: 2)) return;
    _trimAt = DateTime.now();
    try {
      final files = <File>[];
      var total = 0;
      await for (final e in dir.list()) {
        if (e is File && !e.path.endsWith('.part')) {
          files.add(e);
          total += await e.length();
        }
      }
      if (total <= maxBytes) return;
      files.sort((a, b) => a.lastModifiedSync().compareTo(b.lastModifiedSync()));
      for (final f in files) {
        if (total <= maxBytes * 0.8) break;
        total -= await f.length();
        await f.delete();
      }
    } catch (_) {/* temizlik başarısızsa yoksay */}
  }
}
