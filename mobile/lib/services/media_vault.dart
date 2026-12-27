import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:trlive_asset_cipher/media_seal.dart';

import 'api.dart';
import 'app_integrity.dart';
import 'error_log.dart';

/// Hediye, çerçeve ve efekt dosyalarının anahtarı.
///
/// Sunucu (2.195.0+) korumalı dosyayı, isteğinde `X-Media-Seal` olan uygulamaya şifreli verir (media_seal.service.js). Dosya
/// telefonda da şifreli durur; baytlar yalnız oynatılırken bellekte açılır ([MediaFile]). Anahtar bir kez alınır ve telefonun
/// güvenli deposunda saklanır. Alınamazsa (eski sunucu, ağ hatası) başlık gönderilmez: dosya düz gelir, hediye yine oynar.
class MediaVault {
  MediaVault._();

  static const _storeKey = 'media_key_v1';
  static const _secure = FlutterSecureStorage(
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
  );

  static Uint8List? _root;
  static String? _id;
  static bool _stored = false; // güvenli depoya bir kez bakılır
  static Future<void>? _busy;
  static Future<void>? _asking;
  static DateTime _askAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Dosya isteğinin başlıkları: oturum ve (anahtar elimizdeyse) şifreli teslim isteği. Kendi sunucumuz dışına boş döner.
  static Future<Map<String, String>> headers(String url) async {
    if (!Api.isOwnMedia(url)) return const {};
    final watched = await AppIntegrity.watched(); // o sırada dosya düz istenmez ([keyFor])
    if (!watched) await _ready();
    final h = await Api.freshMediaHeaders(url);
    return h.isEmpty || (_root == null && !watched) ? h : {...h, 'X-Media-Seal': '1'};
  }

  /// [head] ile başlayan dosyanın anahtarı. Bu dosya elimizdeki anahtarla açılmıyorsa null; anahtar hiç yoksa ya da
  /// uygulamanın içini okuyan bir araç bağlıysa hata (dosya silinmez, sonra açılır).
  static Future<Uint8List?> keyFor(List<int> head) async {
    if (await AppIntegrity.watched()) throw StateError('izleyen araç açık');
    await _ready();
    // Sunucunun anahtarı değişmiş olabilir.
    if (_root != null && _id != mediaSealId(head)) await _ask();
    final root = _root;
    if (root == null) throw StateError('anahtar yok');
    return _id == mediaSealId(head) ? mediaFileKey(root, head) : null;
  }

  static Future<void> _ready() => _root != null || Api.token == null ? Future.value() : _busy ??= _load().whenComplete(() => _busy = null);

  static Future<void> _load() async {
    if (!_stored) {
      _stored = true;
      try {
        _use(await _secure.read(key: _storeKey).timeout(const Duration(seconds: 3)));
      } catch (e, st) {
        ErrorLog.add('Medya · anahtar', e, st);
      }
    }
    if (_root == null) await _ask();
  }

  /// Anahtarı sunucudan alır (dakikada en çok bir kez denenir). Dosyalar en çok 6 sn bekler; geç gelen anahtar yine kullanılır.
  static Future<void> _ask() =>
      (_asking ??= _fetch().whenComplete(() => _asking = null)).timeout(const Duration(seconds: 6), onTimeout: () {});

  static Future<void> _fetch() async {
    if (Api.token == null || DateTime.now().isBefore(_askAt)) return;
    _askAt = DateTime.now().add(const Duration(minutes: 1));
    try {
      final r = await Api.get('/api/media/key');
      if (r['v'] != 1) return;
      final text = '${r['key']}';
      _use(text);
      await _secure.write(key: _storeKey, value: text);
    } catch (e, st) {
      if (e is! ApiException) ErrorLog.add('Medya · anahtar', e, st); // ağ hatası ve eski sunucu (404) olağandır
    }
  }

  static void _use(String? text) {
    if (text == null) return;
    final root = base64Decode(text);
    if (root.length != 32) return;
    _root = root;
    _id = mediaKeyId(root);
  }

  /// Uygulama yeni açılmış gibi.
  @visibleForTesting
  static void reset() {
    _root = null;
    _id = null;
    _stored = false;
    allowAsk();
  }

  /// Bir dakikalık beklemeyi atlar.
  @visibleForTesting
  static void allowAsk() => _askAt = DateTime.fromMillisecondsSinceEpoch(0);
}

/// Telefonda duran bir medya dosyası. Şifreliyse içeriği yalnız okunurken, bellekte açılır; diske düz yazılmaz.
@immutable
class MediaFile {
  const MediaFile(this.file, {this.key, this.packed = false});
  final File file;

  /// Dosyanın kendi anahtarı; düz dosyada null.
  final Uint8List? key;

  /// Şifrelenmeden önce sıkıştırılmış (metin dosyası): yalnız bütünüyle okunur.
  final bool packed;

  String get path => file.path;
  bool get sealed => key != null;

  /// Dosyayı tanır, şifreliyse anahtarını bulur. Anahtarı tutmayan ya da başlığı bozuk dosyada null.
  static Future<MediaFile?> open(File f) async {
    final raf = await f.open();
    final Uint8List head;
    try {
      head = await raf.read(mediaSealHeader);
    } finally {
      await raf.close();
    }
    if (!isSealedMedia(head)) return MediaFile(f);
    final key = await MediaVault.keyFor(head);
    return key == null ? null : MediaFile(f, key: key, packed: isPackedMedia(head));
  }

  /// İçeriğin boyutu ([packed] dosyada telefonda kapladığı yer).
  Future<int> length() async => await file.length() - (sealed ? mediaSealHeader : 0);

  /// İçeriğin tamamı. Büyük dosya arka iş parçacığında açılır: ekran takılmasın.
  Future<Uint8List> read() async {
    if (!sealed) return file.readAsBytes();
    return await file.length() > _inline ? compute(readMediaSync, (path, key, packed)) : _openAll((await file.readAsBytes(), key!, packed));
  }

  /// Belirli yerlerinden okumak için ([packed] dosyada kullanılmaz). İş bitince kapatılır.
  Future<T> reading<T>(Future<T> Function(MediaReader r) use) async {
    final raf = await file.open();
    try {
      return await use(MediaReader._(raf, key, await length()));
    } finally {
      await raf.close();
    }
  }

  /// Oynatıcının mutlaka düz dosya istediği yerde (iOS'ta video) geçici kopya; bitince [PlainCopy.drop].
  Future<String> plainCopy() async {
    final to = await PlainCopy.path(path.split('/').last);
    await compute(_copyPlain, (path, key, packed, to));
    return to;
  }

  /// İnen baytlar şifreliyse açılmış hâli, değilse kendisi. Anahtarı tutmuyorsa null.
  static Future<Uint8List?> unseal(Uint8List raw) async {
    if (!isSealedMedia(raw)) return raw;
    final key = await MediaVault.keyFor(raw);
    if (key == null) return null;
    final a = (raw, key, isPackedMedia(raw));
    return raw.length > _inline ? compute(_openAll, a) : _openAll(a);
  }

  static const _inline = 128 * 1024;
}

class MediaReader {
  MediaReader._(this._raf, this._key, this.length);
  final RandomAccessFile _raf;
  final Uint8List? _key;
  final int length;

  Future<Uint8List> read(int position, int count) async {
    final key = _key;
    await _raf.setPosition(position + (key == null ? 0 : mediaSealHeader));
    final b = await _raf.read(count);
    if (key != null) openMedia(key, b, position: position);
    return b;
  }
}

Uint8List _openAll((Uint8List, Uint8List, bool) a) {
  final (raw, key, packed) = a;
  final body = Uint8List.fromList(Uint8List.sublistView(raw, mediaSealHeader));
  openMedia(key, body);
  return packed ? Uint8List.fromList(gzip.decode(body)) : body;
}

/// Dosyayı bulunduğu iş parçacığında okur ve açar ([compute] içinde): (yol, anahtar, sıkıştırılmış).
Uint8List readMediaSync((String, Uint8List?, bool) a) {
  final (path, key, packed) = a;
  final raw = File(path).readAsBytesSync();
  return key == null ? raw : _openAll((raw, key, packed));
}

void _copyPlain((String, Uint8List?, bool, String) a) {
  final (path, key, packed, to) = a;
  File(to).writeAsBytesSync(readMediaSync((path, key, packed)));
}

/// Şifreli dosyadan çıkarılan geçici düz dosyalar (ses izi; yedek yolda video). Yalnız oynatma sürerken durur; uygulama
/// yarıda kapanırsa kalan sonraki açılışta silinir ([sweep]).
abstract final class PlainCopy {
  static int _n = 0;

  @visibleForTesting
  static final String folder = '${Directory.systemTemp.path}/trlive_play';

  /// Yazılacak yeni dosyanın yolu (her çağrıda ayrı: aynı hediyeyi oynatan iki yer birbirinin dosyasını silmez).
  static Future<String> path(String name) async => '${(await Directory(folder).create(recursive: true)).path}/${pid}_${_n++}_$name';

  static void drop(String path) => File(path).delete().ignore();

  /// Önceki açılıştan kalanları siler.
  static Future<void> sweep() async {
    final old = DateTime.now().subtract(const Duration(minutes: 10));
    try {
      await for (final e in Directory(folder).list()) {
        if (e is File && (await e.stat()).modified.isBefore(old)) await e.delete();
      }
    } catch (_) {/* klasör henüz yok */}
  }
}
