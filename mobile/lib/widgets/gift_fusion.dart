import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/widgets.dart' show StringCharacters;
import 'package:flutter_vap_kit/flutter_vap_kit.dart';

/// Hediye animasyonuna (VAP füzyon) yerleştirilecek kişi bilgileri: gönderen ve — tek alıcı varsa — alıcı.
///
/// Bilgiler sunucunun oda olayından (`room_gift`) gelir; gizli kullanıcıda sunucu zaten adı "Gizli Kullanıcı"
/// ve avatarı boş gönderir, burada ayrıca bir şey açığa çıkmaz.
class GiftFusionInfo {
  const GiftFusionInfo({
    this.senderName,
    this.senderAvatarUrl,
    this.receiverName,
    this.receiverAvatarUrl,
    this.senderHidden = false,
    this.receiverHidden = false,
    this.action,
    this.sentence,
  });

  final String? senderName;
  final String? senderAvatarUrl;
  final String? receiverName;
  final String? receiverAvatarUrl;
  final bool senderHidden;
  final bool receiverHidden;

  /// Oda girişinde addan sonra gelen söz ("odaya girdi") ve ikisi bir arada ("Ayşe odaya girdi"). Hediyede boştur.
  final String? action;
  final String? sentence;

  bool get entrance => action != null;

  bool get isEmpty =>
      (senderName ?? '').isEmpty && (senderAvatarUrl ?? '').isEmpty && (receiverName ?? '').isEmpty && (receiverAvatarUrl ?? '').isEmpty;

  /// `room_gift` olayından; [absolute] göreli avatar adresini tam adrese çevirir.
  static GiftFusionInfo fromEvent(Map<String, dynamic> e, String? Function(String?) absolute) {
    final sender = e['sender'] is Map ? Map<String, dynamic>.from(e['sender'] as Map) : const <String, dynamic>{};
    final receivers = e['receivers'] is List ? (e['receivers'] as List) : const [];
    // Birden çok alıcıda (tüm oda / mikrofondakiler) alıcı alanı boş kalır: tek bir kişinin adını yazmak yanıltır.
    Map<String, dynamic>? receiver;
    if (receivers.length == 1 && receivers.first is Map && (receivers.first as Map)['user'] is Map) {
      receiver = Map<String, dynamic>.from((receivers.first as Map)['user'] as Map);
    }
    return GiftFusionInfo(
      senderName: sender['displayName']?.toString(),
      senderAvatarUrl: absolute(sender['avatarUrl'] as String?),
      receiverName: receiver?['displayName']?.toString(),
      receiverAvatarUrl: absolute(receiver?['avatarUrl'] as String?),
      senderHidden: sender['isHidden'] == true,
      receiverHidden: receiver?['isHidden'] == true,
    );
  }

  /// Oda girişinden: giren kişi "gönderen" yerine geçer.
  static GiftFusionInfo fromEntrance(Map<String, dynamic>? user, String? Function(String?) absolute, {required String action, required String Function(String name) sentence}) {
    final name = (user?['displayName'] ?? '').toString();
    return GiftFusionInfo(
      senderName: name,
      senderAvatarUrl: absolute(user?['avatarUrl'] as String?),
      senderHidden: user?['isHidden'] == true,
      action: action,
      sentence: name.isEmpty ? null : sentence(GiftFusionBuilder.shortName(name)),
    );
  }
}

/// Animasyon dosyasındaki etiketin (srcTag) anlamı.
enum GiftFusionRole { senderAvatar, senderName, receiverAvatar, receiverName, action }

/// Etiket → rol tablosu. Tasarımcı dosyada bu etiketlerden birini kullanır (büyük/küçük harf, köşeli parantez, alt çizgi
/// ve tire önemsizdir); SVGA'da etiket, katmanın görsel anahtarıdır. Tencent VAP örnek dosyalarının etiketleri
/// (`[sImg1]`, `[textUser]`, `[imgAnchor]`, `[textAnchor]`) ve satıcı dosyalarında sık görülenler (`avatar_left`,
/// `avatar_right`, `avator`) de tanınır. Tanınmayan etiket boş çizilir; animasyon yine oynar.
abstract final class GiftFusionTags {
  static const Map<String, GiftFusionRole> roles = {
    // Gönderenin avatarı
    'simg1': GiftFusionRole.senderAvatar,
    'imguser': GiftFusionRole.senderAvatar,
    'useravatar': GiftFusionRole.senderAvatar,
    'senderavatar': GiftFusionRole.senderAvatar,
    'avatar': GiftFusionRole.senderAvatar,
    'avator': GiftFusionRole.senderAvatar,
    'avatar1': GiftFusionRole.senderAvatar,
    'avatarleft': GiftFusionRole.senderAvatar,
    'fromavatar': GiftFusionRole.senderAvatar,
    'userhead': GiftFusionRole.senderAvatar,
    '头像': GiftFusionRole.senderAvatar,
    // Gönderenin adı
    'stxt1': GiftFusionRole.senderName,
    'textuser': GiftFusionRole.senderName,
    'username': GiftFusionRole.senderName,
    'sendername': GiftFusionRole.senderName,
    'nickname': GiftFusionRole.senderName,
    'name': GiftFusionRole.senderName,
    'name1': GiftFusionRole.senderName,
    'nameleft': GiftFusionRole.senderName,
    'fromname': GiftFusionRole.senderName,
    '昵称': GiftFusionRole.senderName,
    // Alıcının avatarı
    'rimg1': GiftFusionRole.receiverAvatar,
    'imganchor': GiftFusionRole.receiverAvatar,
    'anchoravatar': GiftFusionRole.receiverAvatar,
    'receiveravatar': GiftFusionRole.receiverAvatar,
    'avatar2': GiftFusionRole.receiverAvatar,
    'avatarright': GiftFusionRole.receiverAvatar,
    'toavatar': GiftFusionRole.receiverAvatar,
    // Alıcının adı
    'rtxt1': GiftFusionRole.receiverName,
    'textanchor': GiftFusionRole.receiverName,
    'anchorname': GiftFusionRole.receiverName,
    'receivername': GiftFusionRole.receiverName,
    'name2': GiftFusionRole.receiverName,
    'nameright': GiftFusionRole.receiverName,
    'toname': GiftFusionRole.receiverName,
  };

  static GiftFusionRole? roleOf(VapFusionSlot slot) {
    final role = roles[slot.key];
    if (role == null) return null;
    // Resim alanına ad, yazı alanına avatar konmaz (dosya yanlış etiketlenmişse alan boş kalır).
    final wantsImage = role == GiftFusionRole.senderAvatar || role == GiftFusionRole.receiverAvatar;
    return (slot.kind == VapFusionKind.image) == wantsImage ? role : null;
  }

  /// Dosyadaki bütün alanların rolleri. Etiketlerin hiçbiri tanınmıyorsa (satıcı dosyalarında "01", "02" gibi) sıraya
  /// bakılır: ilk yazı ad, ikinci yazı girişte "odaya girdi", hediyede alıcının adı; ilk kare resim gönderenin, ikinci
  /// kare resim alıcının avatarı. Kare olmayan resim alanı (rozet, simge) avatar değildir, boş kalır.
  static Map<VapFusionSlot, GiftFusionRole> assign(List<VapFusionSlot> slots, {bool entrance = false}) {
    if (slots.any((s) => roles.containsKey(s.key))) {
      return {
        for (final s in slots)
          if (roleOf(s) case final role?) s: role,
      };
    }
    final out = <VapFusionSlot, GiftFusionRole>{};
    final texts = [for (final s in slots) if (s.kind == VapFusionKind.text) s];
    final images = [
      for (final s in slots)
        if (s.kind == VapFusionKind.image && (s.height <= 0 || (s.width / s.height > 0.7 && s.width / s.height < 1.43))) s,
    ];
    if (texts.isNotEmpty) out[texts[0]] = GiftFusionRole.senderName;
    if (texts.length > 1) out[texts[1]] = entrance ? GiftFusionRole.action : GiftFusionRole.receiverName;
    if (images.isNotEmpty) out[images[0]] = GiftFusionRole.senderAvatar;
    if (images.length > 1 && !entrance) out[images[1]] = GiftFusionRole.receiverAvatar;
    return out;
  }
}

/// Füzyon içeriğini hazırlar. Avatarlar [loadImage] ile en çok [timeout] beklenerek alınır; yetişmeyen ya da
/// açılamayan avatar atlanır (alan boş çizilir). Animasyon hiçbir durumda avatar yüzünden oynamamazlık etmez.
abstract final class GiftFusionBuilder {
  /// Ad, alanına sığsın diye en çok bu kadar harf (emoji tek harf sayılır), fazlası "…" ile kısaltılır.
  static const int maxNameChars = 16;
  static const Duration timeout = Duration(milliseconds: 1500);

  static String shortName(String name) {
    final clean = VapFusion.clipText(name, 256);
    final chars = clean.characters;
    if (chars.length <= maxNameChars) return clean;
    return '${chars.take(maxNameChars - 1)}…';
  }

  /// Girişte tek yazı alanı bu kadar uzunsa (genişlik / yükseklik) ada değil cümleye ayrılmıştır.
  static const double _sentenceRatio = 8;

  /// [drawImage]: fotoğrafı olmayan (ya da yetişmeyen) kişi için baş harfli avatar üretir; verilmezse alan boş kalır.
  static Future<VapFusion?> build(
    List<VapFusionSlot> slots,
    GiftFusionInfo info, {
    required Future<Uint8List?> Function(String url) loadImage,
    Future<Uint8List?> Function(String name, bool hidden)? drawImage,
    Duration wait = timeout,
  }) async {
    if (slots.isEmpty || info.isEmpty) return null;
    final roles = GiftFusionTags.assign(slots, entrance: info.entrance);
    final texts = <String, String>{};
    final pending = <String, Future<Uint8List?>>{};
    Future<Uint8List?> avatar(String? url, String? name, bool hidden) async {
      final got = (url ?? '').isEmpty ? null : await _guard(loadImage, url!, wait);
      if (got != null && got.isNotEmpty) return got;
      if (drawImage == null || (name ?? '').isEmpty) return null;
      return drawImage(name!, hidden).catchError((_) => null);
    }

    for (final MapEntry(key: slot, value: role) in roles.entries) {
      switch (role) {
        case GiftFusionRole.senderName:
          final wide = slot.height > 0 && slot.width / slot.height >= _sentenceRatio;
          final alone = !roles.containsValue(GiftFusionRole.action);
          final n = wide && alone && info.sentence != null ? info.sentence! : shortName(info.senderName ?? '');
          if (n.isNotEmpty) texts[slot.tag] = n;
        case GiftFusionRole.receiverName:
          final n = shortName(info.receiverName ?? '');
          if (n.isNotEmpty) texts[slot.tag] = n;
        case GiftFusionRole.action:
          final n = info.action ?? '';
          if (n.isNotEmpty) texts[slot.tag] = n;
        case GiftFusionRole.senderAvatar:
          pending[slot.tag] = avatar(info.senderAvatarUrl, info.senderName, info.senderHidden);
        case GiftFusionRole.receiverAvatar:
          pending[slot.tag] = avatar(info.receiverAvatarUrl, info.receiverName, info.receiverHidden);
      }
    }
    final images = <String, Uint8List>{};
    for (final e in pending.entries) {
      final bytes = await e.value;
      if (bytes != null && bytes.isNotEmpty && bytes.length <= VapFusion.maxImageBytes) images[e.key] = bytes;
    }
    final fusion = VapFusion(images: images, texts: texts);
    return fusion.isEmpty ? null : fusion;
  }

  static Future<Uint8List?> _guard(Future<Uint8List?> Function(String) load, String url, Duration wait) async {
    try {
      return await load(url).timeout(wait);
    } catch (_) {
      return null;
    }
  }
}
