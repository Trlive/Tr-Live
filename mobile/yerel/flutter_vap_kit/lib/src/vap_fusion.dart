import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

/// What a fusion slot in a VAP clip expects: a picture or a line of text.
enum VapFusionKind { image, text }

/// One place in a VAP clip where the app can put its own picture or text
/// ("fusion", Tencent VAP's `vapc.src` entry), e.g. the sender's avatar.
@immutable
class VapFusionSlot {
  const VapFusionSlot(this.tag, this.kind);

  /// The tag the designer gave the slot (`srcTag`), as written in the clip,
  /// e.g. `[sImg1]` or `sender_avatar`.
  final String tag;
  final VapFusionKind kind;

  /// [tag] in the form used for matching: see [VapFusion.normalizeTag].
  String get key => VapFusion.normalizeTag(tag);

  @override
  bool operator ==(Object other) =>
      other is VapFusionSlot && other.tag == tag && other.kind == kind;

  @override
  int get hashCode => Object.hash(tag, kind);

  @override
  String toString() => 'VapFusionSlot($tag, ${kind.name})';
}

/// Pictures and text to draw into a clip's fusion slots.
///
/// Keys are slot tags; they are matched after [normalizeTag], so `[sImg1]`,
/// `sImg1` and `simg1` are the same slot. A slot with nothing given here is
/// drawn empty and the clip plays as usual — a missing avatar never stops an
/// animation.
///
/// Images are encoded bytes (PNG, JPEG or WebP). They are decoded on the
/// device at most [maxImageSide] pixels on their longest side.
@immutable
class VapFusion {
  const VapFusion({
    this.images = const {},
    this.texts = const {},
    this.roundImages = true,
  });

  /// Slot tag → encoded picture.
  final Map<String, Uint8List> images;

  /// Slot tag → text.
  final Map<String, String> texts;

  /// Cut pictures to a circle before drawing (avatars).
  final bool roundImages;

  /// Limits applied before anything crosses to the native player.
  static const int maxEntries = 8;
  static const int maxImageBytes = 512 * 1024;
  static const int maxTextUnits = 64;
  static const int maxImageSide = 256;

  bool get isEmpty => images.isEmpty && texts.isEmpty;

  /// `[sImg1]` → `simg1`; `Sender-Avatar` → `senderavatar`.
  static String normalizeTag(String tag) =>
      tag.toLowerCase().replaceAll(RegExp(r'[\[\]\s_\-]'), '');

  /// What is sent to the native player: normalised keys, size limits applied,
  /// oversized pictures and empty values dropped. Used by [VapPlayer]; public so the limits can be tested.
  Map<String, Object> toChannel() {
    final img = <String, Uint8List>{};
    for (final e in images.entries) {
      if (img.length >= maxEntries) break;
      final key = normalizeTag(e.key);
      if (key.isEmpty || e.value.isEmpty || e.value.length > maxImageBytes) {
        continue;
      }
      img[key] = e.value;
    }
    final txt = <String, String>{};
    for (final e in texts.entries) {
      if (txt.length >= maxEntries) break;
      final key = normalizeTag(e.key);
      final value = clipText(e.value, maxTextUnits);
      if (key.isEmpty || value.isEmpty) continue;
      txt[key] = value;
    }
    return {'images': img, 'texts': txt, 'round': roundImages};
  }

  /// Removes control and direction-override characters and cuts [text] to
  /// [max] UTF-16 units without splitting a surrogate pair.
  static String clipText(String text, int max) {
    final clean = text
        .replaceAll(RegExp(r'[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]'), '')
        .trim();
    if (clean.length <= max) return clean;
    var end = max;
    final unit = clean.codeUnitAt(end - 1);
    if (unit >= 0xD800 && unit <= 0xDBFF) end--;
    return clean.substring(0, end);
  }
}

/// Reads the fusion slots a VAP clip declares, without starting a player.
///
/// The layout is a top-level MP4 box of type `vapc` holding UTF-8 JSON
/// (Tencent VAP `AnimConfigManager`); its `src` list names the slots.
abstract final class VapFusionReader {
  /// Only the boxes before the media data are looked at; a clip whose `vapc`
  /// box is further than this into the file is treated as having no slots.
  static const int _scanLimit = 4 * 1024 * 1024;
  static const int _maxConfigBytes = 256 * 1024;

  static final Map<String, Future<List<VapFusionSlot>>> _cache = {};

  /// Slots in the clip at [path]; empty when it declares none or cannot be
  /// read. Results are remembered per path.
  static Future<List<VapFusionSlot>> slotsOf(String path) =>
      _cache.putIfAbsent(path, () => _read(path));

  @visibleForTesting
  static void clear() => _cache.clear();

  static Future<List<VapFusionSlot>> _read(String path) async {
    RandomAccessFile? raf;
    try {
      raf = await File(path).open();
      final length = await raf.length();
      var pos = 0;
      while (pos + 8 <= length && pos < _scanLimit) {
        await raf.setPosition(pos);
        final head = await raf.read(8);
        if (head.length < 8) break;
        var size = (head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3];
        final type = String.fromCharCodes(head.sublist(4, 8));
        var headerSize = 8;
        if (size == 1) {
          // 64-bit size follows the type.
          final big = await raf.read(8);
          if (big.length < 8) break;
          size = 0;
          for (final b in big) {
            size = (size << 8) | b;
          }
          headerSize = 16;
        } else if (size == 0) {
          size = length - pos; // box runs to the end of the file
        }
        if (size < headerSize) break;
        if (type == 'vapc') {
          final bodySize = size - headerSize;
          if (bodySize <= 0 || bodySize > _maxConfigBytes) return const [];
          final body = await raf.read(bodySize);
          return parseConfig(utf8.decode(body, allowMalformed: true));
        }
        pos += size;
      }
      return const [];
    } catch (_) {
      return const [];
    } finally {
      await raf?.close();
    }
  }

  /// Slots listed in a `vapc` JSON document.
  @visibleForTesting
  static List<VapFusionSlot> parseConfig(String json) {
    try {
      final doc = jsonDecode(json);
      if (doc is! Map) return const [];
      final src = doc['src'];
      if (src is! List) return const [];
      final out = <VapFusionSlot>[];
      for (final s in src) {
        if (s is! Map) continue;
        final tag = s['srcTag'];
        final type = s['srcType'];
        if (tag is! String || tag.isEmpty) continue;
        final kind = switch (type) {
          'img' => VapFusionKind.image,
          'txt' => VapFusionKind.text,
          _ => null,
        };
        if (kind == null) continue;
        final slot = VapFusionSlot(tag, kind);
        if (!out.contains(slot)) out.add(slot);
      }
      return out;
    } catch (_) {
      return const [];
    }
  }
}
