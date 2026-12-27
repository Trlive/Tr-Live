import 'dart:convert';
import 'dart:io';
import 'dart:ui' show Rect;

import 'package:flutter/foundation.dart';

/// What a fusion slot in a VAP clip expects: a picture or a line of text.
enum VapFusionKind { image, text }

/// One place in a VAP clip where the app can put its own picture or text
/// ("fusion", Tencent VAP's `vapc.src` entry), e.g. the sender's avatar.
@immutable
class VapFusionSlot {
  const VapFusionSlot(this.tag, this.kind, {this.width = 0, this.height = 0});

  /// The tag the designer gave the slot (`srcTag`), as written in the clip,
  /// e.g. `[sImg1]` or `sender_avatar`.
  final String tag;
  final VapFusionKind kind;

  /// Size of the slot in the clip's own pixels; 0 when the clip does not say.
  /// Not part of equality: a slot is identified by its tag and kind.
  final double width;
  final double height;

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

/// Where the artwork sits inside a clip's canvas, as fractions (0..1) of its
/// width and height, and which canvas edges it runs off.
///
/// Gift clips use a tall canvas with a lot of empty space around the object.
/// An app that only knows the canvas cannot place the object: it does not know
/// whether the visible part is in the middle or at the bottom, or whether a
/// scene reaches the edge and would show a hard cut when it is not lined up
/// with the edge of the screen. The TR Live converter measures this and stores
/// it in the clip's `vapc` box (`info.tr`); other players ignore the key.
@immutable
class VapPlacement {
  const VapPlacement({
    required this.box,
    required this.body,
    this.bleedLeft = false,
    this.bleedTop = false,
    this.bleedRight = false,
    this.bleedBottom = false,
  });

  /// Box around everything that is ever visible in the clip.
  final Rect box;

  /// Box around the main object: where most of the light stays for most of the
  /// time, without sparkles and faint decoration.
  final Rect body;

  /// The artwork touches this edge of the canvas and is cut off there.
  final bool bleedLeft, bleedTop, bleedRight, bleedBottom;

  /// Reads `info.tr` (`{b: box, m: body, e: 'ltrb'}`, boxes are
  /// `[x0, y0, x1, y1]` in thousandths); null when it is missing or makes no
  /// sense.
  static VapPlacement? parse(Object? raw) {
    if (raw is! Map) return null;
    final box = _rect(raw['b']);
    if (box == null) return null;
    final e = raw['e'] is String ? raw['e'] as String : '';
    return VapPlacement(
      box: box,
      body: _rect(raw['m']) ?? box,
      bleedLeft: e.contains('l'),
      bleedTop: e.contains('t'),
      bleedRight: e.contains('r'),
      bleedBottom: e.contains('b'),
    );
  }

  static Rect? _rect(Object? raw) {
    if (raw is! List || raw.length != 4 || raw.any((v) => v is! num)) return null;
    final v = [
      for (final x in raw) ((x as num).toDouble() / 1000).clamp(0.0, 1.0),
    ];
    if (v[2] - v[0] < 0.01 || v[3] - v[1] < 0.01) return null;
    return Rect.fromLTRB(v[0], v[1], v[2], v[3]);
  }
}

/// What a VAP clip says about itself.
@immutable
class VapClip {
  const VapClip({
    this.width = 0,
    this.height = 0,
    this.slots = const [],
    this.placement,
  });

  static const VapClip none = VapClip();

  /// Canvas the clip is drawn on, in pixels; 0 when it could not be read.
  final double width;
  final double height;
  final List<VapFusionSlot> slots;
  final VapPlacement? placement;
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

/// Reads up to [count] bytes at [position] of a clip.
typedef VapReadAt = Future<Uint8List> Function(int position, int count);

/// Reads what a VAP clip declares about itself (canvas size, fusion slots,
/// placement), without starting a player.
///
/// The layout is a top-level MP4 box of type `vapc` holding UTF-8 JSON
/// (Tencent VAP `AnimConfigManager`); its `src` list names the slots.
abstract final class VapFusionReader {
  /// Only the boxes before the media data are looked at; a clip whose `vapc`
  /// box is further than this into the file is treated as having no slots.
  static const int _scanLimit = 4 * 1024 * 1024;
  static const int _maxConfigBytes = 256 * 1024;

  static final Map<String, Future<VapClip>> _cache = {};

  /// Slots in the clip at [path]; empty when it declares none or cannot be
  /// read. Results are remembered per path.
  static Future<List<VapFusionSlot>> slotsOf(String path) async =>
      (await clipOf(path)).slots;

  /// Everything the clip at [path] declares; [VapClip.none] when it has no
  /// readable `vapc` box. Results are remembered per path. TR Live: for a clip
  /// that is sealed on disk the app passes its own [readAt].
  static Future<VapClip> clipOf(String path, {VapReadAt? readAt}) =>
      _cache.putIfAbsent(path, () async {
        if (readAt != null) return _read(readAt);
        RandomAccessFile? raf;
        try {
          final file = raf = await File(path).open();
          return await _read((position, count) async {
            await file.setPosition(position);
            return file.read(count);
          });
        } catch (_) {
          return VapClip.none;
        } finally {
          await raf?.close();
        }
      });

  @visibleForTesting
  static void clear() => _cache.clear();

  static Future<VapClip> _read(VapReadAt readAt) async {
    try {
      var pos = 0;
      while (pos < _scanLimit) {
        final head = await readAt(pos, 16);
        if (head.length < 8) break;
        var size = (head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3];
        final type = String.fromCharCodes(head.sublist(4, 8));
        var headerSize = 8;
        final toEnd = size == 0; // box runs to the end of the file
        if (size == 1) {
          // 64-bit size follows the type.
          if (head.length < 16) break;
          size = 0;
          for (final b in head.sublist(8)) {
            size = (size << 8) | b;
          }
          headerSize = 16;
        }
        if (type == 'vapc') {
          final bodySize = toEnd ? _maxConfigBytes : size - headerSize;
          if (bodySize <= 0 || bodySize > _maxConfigBytes) return VapClip.none;
          final body = await readAt(pos + headerSize, bodySize);
          return parseConfig(utf8.decode(body, allowMalformed: true));
        }
        if (toEnd || size < headerSize) break;
        pos += size;
      }
      return VapClip.none;
    } catch (_) {
      return VapClip.none;
    }
  }

  /// Contents of a `vapc` JSON document.
  @visibleForTesting
  static VapClip parseConfig(String json) {
    try {
      final doc = jsonDecode(json);
      if (doc is! Map) return VapClip.none;
      final info = doc['info'];
      double size(Object? v) => v is num && v.isFinite && v > 0 ? v.toDouble() : 0;
      final slots = <VapFusionSlot>[];
      final src = doc['src'];
      for (final s in src is List ? src : const []) {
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
        final slot = VapFusionSlot(tag, kind, width: size(s['w']), height: size(s['h']));
        if (!slots.contains(slot)) slots.add(slot);
      }
      return VapClip(
        width: info is Map ? size(info['w']) : 0,
        height: info is Map ? size(info['h']) : 0,
        slots: slots,
        placement: VapPlacement.parse(doc['tr']),
      );
    } catch (_) {
      return VapClip.none;
    }
  }
}
