import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/widgets.dart' show StringCharacters;
import 'package:flutter_vap_kit/flutter_vap_kit.dart';

/// Hediye animasyonuna (VAP füzyon) yerleştirilecek kişi bilgileri: gönderen ve — tek alıcı varsa — alıcı.
///
/// Bilgiler sunucunun oda olayından (`room_gift`) gelir; gizli kullanıcıda sunucu zaten adı "Gizli Kullanıcı"
/// ve avatarı boş gönderir, burada ayrıca bir şey açığa çıkmaz.
class GiftFusionInfo {
  const GiftFusionInfo({this.senderName, this.senderAvatarUrl, this.receiverName, this.receiverAvatarUrl});

  final String? senderName;
  final String? senderAvatarUrl;
  final String? receiverName;
  final String? receiverAvatarUrl;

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
    );
  }
}

/// Animasyon dosyasındaki etiketin (srcTag) anlamı.
enum GiftFusionRole { senderAvatar, senderName, receiverAvatar, receiverName }

/// Etiket → rol tablosu. Tasarımcı VAP dosyasında bu etiketlerden birini kullanır (büyük/küçük harf, köşeli
/// parantez, alt çizgi ve tire önemsizdir). Tencent VAP örnek dosyalarının etiketleri (`[sImg1]`, `[textUser]`,
/// `[imgAnchor]`, `[textAnchor]`) de tanınır. Tanınmayan etiket boş çizilir; animasyon yine oynar.
abstract final class GiftFusionTags {
  static const Map<String, GiftFusionRole> roles = {
    // Gönderenin avatarı
    'simg1': GiftFusionRole.senderAvatar,
    'imguser': GiftFusionRole.senderAvatar,
    'useravatar': GiftFusionRole.senderAvatar,
    'senderavatar': GiftFusionRole.senderAvatar,
    'avatar': GiftFusionRole.senderAvatar,
    // Gönderenin adı
    'stxt1': GiftFusionRole.senderName,
    'textuser': GiftFusionRole.senderName,
    'username': GiftFusionRole.senderName,
    'sendername': GiftFusionRole.senderName,
    'nickname': GiftFusionRole.senderName,
    'name': GiftFusionRole.senderName,
    // Alıcının avatarı
    'rimg1': GiftFusionRole.receiverAvatar,
    'imganchor': GiftFusionRole.receiverAvatar,
    'anchoravatar': GiftFusionRole.receiverAvatar,
    'receiveravatar': GiftFusionRole.receiverAvatar,
    // Alıcının adı
    'rtxt1': GiftFusionRole.receiverName,
    'textanchor': GiftFusionRole.receiverName,
    'anchorname': GiftFusionRole.receiverName,
    'receivername': GiftFusionRole.receiverName,
  };

  static GiftFusionRole? roleOf(VapFusionSlot slot) {
    final role = roles[slot.key];
    if (role == null) return null;
    // Resim alanına ad, yazı alanına avatar konmaz (dosya yanlış etiketlenmişse alan boş kalır).
    final wantsImage = role == GiftFusionRole.senderAvatar || role == GiftFusionRole.receiverAvatar;
    return (slot.kind == VapFusionKind.image) == wantsImage ? role : null;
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

  static Future<VapFusion?> build(
    List<VapFusionSlot> slots,
    GiftFusionInfo info, {
    required Future<Uint8List?> Function(String url) loadImage,
    Duration wait = timeout,
  }) async {
    if (slots.isEmpty || info.isEmpty) return null;
    final texts = <String, String>{};
    final pending = <String, Future<Uint8List?>>{};
    for (final slot in slots) {
      final role = GiftFusionTags.roleOf(slot);
      switch (role) {
        case GiftFusionRole.senderName:
          final n = shortName(info.senderName ?? '');
          if (n.isNotEmpty) texts[slot.tag] = n;
        case GiftFusionRole.receiverName:
          final n = shortName(info.receiverName ?? '');
          if (n.isNotEmpty) texts[slot.tag] = n;
        case GiftFusionRole.senderAvatar:
          final u = info.senderAvatarUrl ?? '';
          if (u.isNotEmpty) pending[slot.tag] = _guard(loadImage, u, wait);
        case GiftFusionRole.receiverAvatar:
          final u = info.receiverAvatarUrl ?? '';
          if (u.isNotEmpty) pending[slot.tag] = _guard(loadImage, u, wait);
        case null:
          break;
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
