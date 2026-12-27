import 'dart:io';
import 'dart:typed_data';

import 'media_vault.dart';

/// Bir efektin çalınacak sesi: [path] dosyası, efekt başladıktan [delay] sonra, dosyanın [from] anından başlar.
class FxSound {
  const FxSound(this.path, {this.delay = Duration.zero, this.from = Duration.zero, this.temp = false});
  final String path;

  /// Şifreli dosyadan çıkarılmış geçici ses: çalma bitince silinir ([PlainCopy.drop]).
  final bool temp;
  final Duration delay;
  final Duration from;
}

/// MP4 içindeki ses izini, yeniden kodlamadan ayrı bir dosyaya çıkarır.
///
/// Neden gerekli: ses oynatıcısı (Android'de ExoPlayer) bir MP4 açınca içindeki VİDEOYU da çözer, görüntü hiçbir yerde
/// gösterilmese bile (görünmeyen bir yüzeye). Şeffaf hediye zaten kendi oynatıcısında bir kez çözülüyor; ses için dosya
/// yeniden açılınca her hediye İKİ video çözücüsü harcıyordu (sessiz hediyeler de, çünkü ses izi olup olmadığına
/// bakılmıyordu). Çözücü sayısı telefonda sınırlıdır: fazlası takılmaya, siyah kalmaya ve uygulamanın kapanmasına yol açar.
///
/// AAC → `.aac` (ADTS), MP3 → `.mp3`. Çıkarılan dosya videonun yanında, aynı önbellek klasöründe durur ve onunla birlikte
/// temizlenir; video şifreliyse ses geçici klasöre çıkarılır ve çalınca silinir.
abstract final class Mp4Audio {
  static const int _maxMoov = 8 * 1024 * 1024;
  static const int _maxAudio = 6 * 1024 * 1024;

  /// Ses izi yoksa null (ses oynatıcısı hiç açılmaz). Ses var ama bilinen türde değilse / dosya alışılmadıksa dosyanın
  /// kendisi döner: ses yine çalar.
  static Future<FxSound?> of(MediaFile clip) async {
    Future<FxSound> whole() async => clip.sealed ? FxSound(await clip.plainCopy(), temp: true) : FxSound(clip.path);
    try {
      return await clip.reading((r) async {
        final moov = await _moov(r);
        if (moov == null) return null;
        final t = _Track.audio(moov);
        if (t == null) return null;
        final ext = t.ext;
        if (ext == null || t.sizes.isEmpty) return whole();
        final out = File(clip.sealed ? await PlainCopy.path('${clip.path.split('/').last}$ext') : '${clip.path}$ext');
        if (!(await out.exists() && await out.length() > 0)) {
          final bytes = await t.collect(r);
          if (bytes == null) return whole();
          final tmp = File('${out.path}.part');
          await tmp.writeAsBytes(bytes, flush: true);
          await tmp.rename(out.path);
        }
        return FxSound(out.path, delay: t.delay, temp: clip.sealed);
      });
    } catch (_) {
      return clip.sealed ? null : FxSound(clip.path); // okunamadı: eskisi gibi dosyanın kendisinden denenir
    }
  }

  static Future<Uint8List?> _moov(MediaReader r) async {
    final length = r.length;
    var pos = 0;
    while (pos + 8 <= length) {
      final head = await r.read(pos, 16);
      if (head.length < 8) return null;
      final b = ByteData.sublistView(head);
      var size = b.getUint32(0);
      var skip = 8;
      if (size == 1) {
        if (head.length < 16) return null;
        size = b.getUint64(8);
        skip = 16;
      } else if (size == 0) {
        size = length - pos;
      }
      if (size < skip) return null;
      if (String.fromCharCodes(head, 4, 8) == 'moov') {
        if (size > _maxMoov || pos + size > length) return null;
        return r.read(pos + skip, size - skip);
      }
      pos += size;
    }
    return null;
  }
}

/// `moov` içindeki kutuları gezer. [v] bütün gövdeyi gösterir; konumlar [at]..[end] aralığındadır.
class _Box {
  _Box(this.d, this.at, this.end) : v = ByteData.sublistView(d);
  final Uint8List d;
  final ByteData v;
  final int at;
  final int end;

  Iterable<(String, _Box)> children([int skip = 0]) sync* {
    var p = at + skip;
    while (p + 8 <= end) {
      var size = v.getUint32(p);
      final type = String.fromCharCodes(d, p + 4, p + 8);
      var head = 8;
      if (size == 1 && p + 16 <= end) {
        size = v.getUint64(p + 8);
        head = 16;
      } else if (size == 0) {
        size = end - p;
      }
      if (size < head || p + size > end) return;
      yield (type, _Box(d, p + head, p + size));
      p += size;
    }
  }

  _Box? child(String type, [int skip = 0]) {
    for (final (t, b) in children(skip)) {
      if (t == type) return b;
    }
    return null;
  }

  _Box? path(List<String> types) {
    _Box? b = this;
    for (final t in types) {
      b = b?.child(t);
    }
    return b;
  }
}

class _Track {
  _Track(this.ext, this.head, this.sizes, this.chunks, this.runs, this.delay);

  /// '.aac', '.mp3' ya da null (bilinmeyen tür).
  final String? ext;

  /// AAC: (profil, örnekleme sırası, kanal). MP3'te null.
  final (int, int, int)? head;
  final List<int> sizes;
  final List<int> chunks;

  /// stsc: (ilk parça [1'den], parçadaki örnek sayısı).
  final List<(int, int)> runs;
  final Duration delay;

  static _Track? audio(Uint8List moov) {
    final root = _Box(moov, 0, moov.length);
    for (final (type, trak) in root.children()) {
      if (type != 'trak') continue;
      final hdlr = trak.path(['mdia', 'hdlr']);
      if (hdlr == null || hdlr.at + 12 > hdlr.end) continue;
      if (String.fromCharCodes(moov, hdlr.at + 8, hdlr.at + 12) != 'soun') continue;
      final stbl = trak.path(['mdia', 'minf', 'stbl']);
      if (stbl == null) return null;
      final (ext, head) = _codec(stbl.child('stsd'));
      return _Track(ext, head, _sizes(stbl.child('stsz')), _offsets(stbl), _runs(stbl.child('stsc')), _delay(root, trak));
    }
    return null;
  }

  static (String?, (int, int, int)?) _codec(_Box? stsd) {
    if (stsd == null) return (null, null);
    for (final (type, e) in stsd.children(8)) {
      if (type == '.mp3') return ('.mp3', null);
      if (type != 'mp4a' || e.at + 28 > e.end) return (null, null);
      final version = e.v.getUint16(e.at + 8); // QuickTime sürüm 1 / 2 ek alan taşır
      final skip = 28 + (version == 1 ? 16 : (version == 2 ? 36 : 0));
      final esds = e.child('esds', skip) ?? e.child('wave', skip)?.child('esds');
      return esds == null ? (null, null) : _esds(esds);
    }
    return (null, null);
  }

  static (String?, (int, int, int)?) _esds(_Box b) {
    var p = b.at + 4;
    int u8() => p < b.end ? b.d[p++] : throw const FormatException('esds');
    int len() {
      var n = 0;
      for (var i = 0; i < 4; i++) {
        final x = u8();
        n = (n << 7) | (x & 0x7f);
        if (x & 0x80 == 0) break;
      }
      return n;
    }

    if (u8() != 0x03) return (null, null);
    len();
    p += 2;
    final flags = u8();
    if (flags & 0x80 != 0) p += 2;
    if (flags & 0x40 != 0) p += u8();
    if (flags & 0x20 != 0) p += 2;
    if (u8() != 0x04) return (null, null);
    len();
    final oti = u8();
    if (oti == 0x6B || oti == 0x69) return ('.mp3', null);
    if (oti != 0x40 && oti != 0x67) return (null, null);
    p += 12;
    if (u8() != 0x05) return (null, null);
    final n = len();
    if (n < 2 || p + n > b.end) return (null, null);
    final bits = _Bits(b.d, p, p + n);
    var aot = bits.take(5);
    final rate = bits.take(4);
    final ch = bits.take(4);
    if (aot == 5 || aot == 29) {
      bits.take(4); // HE-AAC: ADTS başlığı çekirdek (LC) katmanı anlatır, çözücü SBR'yi akıştan bulur
      aot = bits.take(5);
    }
    if (aot < 1 || aot > 4 || rate > 12 || ch < 1 || ch > 7) return (null, null);
    return ('.aac', (aot - 1, rate, ch));
  }

  static List<int> _sizes(_Box? b) {
    if (b == null || b.at + 12 > b.end) return const [];
    final fixed = b.v.getUint32(b.at + 4);
    final n = b.v.getUint32(b.at + 8);
    if (n > 200000 || (fixed == 0 && b.at + 12 + n * 4 > b.end)) return const [];
    return [for (var i = 0; i < n; i++) fixed != 0 ? fixed : b.v.getUint32(b.at + 12 + i * 4)];
  }

  static List<int> _offsets(_Box stbl) {
    final wide = stbl.child('co64');
    final b = wide ?? stbl.child('stco');
    if (b == null || b.at + 8 > b.end) return const [];
    final n = b.v.getUint32(b.at + 4);
    final step = wide != null ? 8 : 4;
    if (b.at + 8 + n * step > b.end) return const [];
    return [for (var i = 0; i < n; i++) wide != null ? b.v.getUint64(b.at + 8 + i * 8) : b.v.getUint32(b.at + 8 + i * 4)];
  }

  static List<(int, int)> _runs(_Box? b) {
    if (b == null || b.at + 8 > b.end) return const [];
    final n = b.v.getUint32(b.at + 4);
    if (b.at + 8 + n * 12 > b.end) return const [];
    return [for (var i = 0; i < n; i++) (b.v.getUint32(b.at + 8 + i * 12), b.v.getUint32(b.at + 12 + i * 12))];
  }

  /// Ses izi videodan sonra başlıyorsa (düzenleme listesindeki boş giriş) gecikmesi.
  static Duration _delay(_Box root, _Box trak) {
    final elst = trak.path(['edts', 'elst']);
    final mvhd = root.child('mvhd');
    if (elst == null || mvhd == null || elst.at + 8 > elst.end || mvhd.at + 24 > mvhd.end) return Duration.zero;
    final v1 = elst.d[elst.at] == 1;
    if (elst.v.getUint32(elst.at + 4) < 1 || elst.at + 8 + (v1 ? 16 : 8) > elst.end) return Duration.zero;
    final length = v1 ? elst.v.getUint64(elst.at + 8) : elst.v.getUint32(elst.at + 8);
    final from = v1 ? elst.v.getInt64(elst.at + 16) : elst.v.getInt32(elst.at + 12);
    final scale = mvhd.v.getUint32(mvhd.at + (mvhd.d[mvhd.at] == 1 ? 20 : 12));
    if (from != -1 || scale == 0) return Duration.zero;
    final ms = length * 1000 ~/ scale;
    return Duration(milliseconds: ms.clamp(0, 60000));
  }

  /// Örnekleri dosyadan toplar; AAC'de her birinin önüne ADTS başlığı koyar. Tablo tutarsızsa null.
  Future<Uint8List?> collect(MediaReader r) async {
    if (chunks.isEmpty || runs.isEmpty) return null;
    var total = 0;
    for (final s in sizes) {
      total += s;
    }
    if (total <= 0 || total > Mp4Audio._maxAudio) return null;
    final out = BytesBuilder(copy: false);
    var sample = 0;
    var run = 0;
    for (var c = 0; c < chunks.length && sample < sizes.length; c++) {
      while (run + 1 < runs.length && runs[run + 1].$1 <= c + 1) {
        run++;
      }
      final last = sample + runs[run].$2 > sizes.length ? sizes.length : sample + runs[run].$2;
      var bytes = 0;
      for (var i = sample; i < last; i++) {
        bytes += sizes[i];
      }
      final data = await r.read(chunks[c], bytes);
      if (data.length != bytes) return null;
      var p = 0;
      for (; sample < last; sample++) {
        final n = sizes[sample];
        if (head != null) out.add(_adts(head!, n));
        out.add(Uint8List.sublistView(data, p, p + n));
        p += n;
      }
    }
    return sample == sizes.length ? out.takeBytes() : null;
  }

  static Uint8List _adts((int, int, int) h, int size) {
    final (profile, rate, ch) = h;
    final n = size + 7;
    if (n > 0x1fff) throw const FormatException('adts');
    return Uint8List.fromList([
      0xff,
      0xf1,
      (profile << 6) | (rate << 2) | (ch >> 2),
      ((ch & 3) << 6) | (n >> 11),
      (n >> 3) & 0xff,
      ((n & 7) << 5) | 0x1f,
      0xfc,
    ]);
  }
}

class _Bits {
  _Bits(this.d, int from, this.end) : pos = from * 8;
  final Uint8List d;
  final int end;
  int pos;

  int take(int n) {
    var v = 0;
    for (var i = 0; i < n; i++, pos++) {
      if (pos >> 3 >= end) throw const FormatException('asc');
      v = (v << 1) | ((d[pos >> 3] >> (7 - (pos & 7))) & 1);
    }
    return v;
  }
}
