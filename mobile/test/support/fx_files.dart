// Efekt testleri için küçük, geçerli dosyalar (gerçek hediye dosyası depoya konmaz).
import 'dart:convert';
import 'dart:typed_data';

List<int> u32(int v) => [(v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
List<int> u16(int v) => [(v >> 8) & 255, v & 255];
List<int> mp4Box(String type, List<int> body) => [...u32(body.length + 8), ...type.codeUnits, ...body];
List<int> mp4Full(String type, List<int> body) => mp4Box(type, [0, 0, 0, 0, ...body]);
List<int> _tag(int id, List<int> body) => [id, body.length, ...body];

/// AudioSpecificConfig: AAC-LC, 44,1 kHz, iki kanal.
const aacLc = [0x12, 0x10];

List<int> esds(int oti, List<int> asc) =>
    mp4Full('esds', _tag(3, [0, 1, 0, ..._tag(4, [oti, 0x15, 0, 0, 0, ...u32(0), ...u32(0), if (asc.isNotEmpty) ..._tag(5, asc)])]));
List<int> mp4a(List<int> child) => mp4Box('mp4a', [...List.filled(6, 0), ...u16(1), ...List.filled(8, 0), ...u16(2), ...u16(16), 0, 0, 0, 0, ...u32(44100 << 16), ...child]);

List<int> mp4Track(String handler, List<int> entry, {List<int> sizes = const [], List<int> chunks = const [], List<(int, int)> runs = const [], List<int> edits = const []}) => mp4Box('trak', [
      ...edits,
      ...mp4Box('mdia', [
        ...mp4Full('hdlr', [0, 0, 0, 0, ...handler.codeUnits, ...List.filled(12, 0)]),
        ...mp4Box('minf', mp4Box('stbl', [
          ...mp4Full('stsd', [...u32(1), ...entry]),
          ...mp4Full('stsz', [...u32(0), ...u32(sizes.length), for (final s in sizes) ...u32(s)]),
          ...mp4Full('stsc', [...u32(runs.length), for (final (first, n) in runs) ...[...u32(first), ...u32(n), ...u32(1)]]),
          ...mp4Full('stco', [...u32(chunks.length), for (final c in chunks) ...u32(c)]),
        ])),
      ]),
    ]);

/// Ses örneklerinin boyları: 1. örnek "1" baytlarıyla, 2. örnek "2" baytlarıyla… dolu.
const sampleSizes = [10, 20, 30, 40];

/// AAC ses izi (parça düzeni 2-1-1).
List<int> aacTrack(List<int> chunks, {List<int> edits = const [], List<int>? entry}) =>
    mp4Track('soun', entry ?? mp4a(esds(0x40, aacLc)), sizes: sampleSizes, chunks: chunks, runs: const [(1, 2), (2, 1)], edits: edits);

/// Küçük MP4: önce (varsa) [vapc], sonra mdat, sonda moov. Ses parçalarının arasında "video" baytları (0xEE) var.
Uint8List mp4Movie({List<int> Function(List<int> chunks)? audio, Map<String, Object?>? vapc}) {
  final head = vapc == null ? const <int>[] : mp4Box('vapc', utf8.encode(jsonEncode(vapc)));
  final data = <int>[];
  final chunks = <int>[];
  void chunk(List<int> samples) {
    data.addAll(List.filled(7, 0xEE));
    chunks.add(head.length + 8 + data.length);
    for (final s in samples) {
      data.addAll(List.filled(sampleSizes[s], s + 1));
    }
  }

  chunk([0, 1]);
  chunk([2]);
  chunk([3]);
  return Uint8List.fromList([
    ...head,
    ...mp4Box('mdat', data),
    ...mp4Box('moov', [
      ...mp4Full('mvhd', [...u32(0), ...u32(0), ...u32(1000), ...u32(5000), ...List.filled(80, 0)]),
      ...mp4Track('vide', mp4Box('avc1', List.filled(78, 0))),
      ...?audio?.call(chunks),
    ]),
  ]);
}

/// Şeffaf video ayarı: 750×1624 tuval, isteğe bağlı yer bilgisi ve ad / avatar alanları.
Map<String, Object?> vapcOf({Map<String, Object?>? place, List<Map<String, Object?>> slots = const [], int w = 750, int h = 1624}) => {
      'info': {'v': 2, 'f': 60, 'w': w, 'h': h, 'videoW': w * 2, 'videoH': h, 'fps': 30, 'isVapx': slots.isEmpty ? 0 : 1, 'aFrame': [w, 0, w, h], 'rgbFrame': [0, 0, w, h]},
      if (place != null) 'tr': place,
      if (slots.isNotEmpty) 'src': slots,
      if (slots.isNotEmpty) 'frame': const <Object>[],
    };
