import 'dart:io';
import 'dart:typed_data';
import '../l10n/l10n.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:image_picker/image_picker.dart';
import '../services/session.dart';
import 'app_theme.dart';
import 'common.dart';
import 'image_crop.dart';

export 'image_crop.dart' show CropSpec;

class PickedImage {
  final Uint8List bytes;
  final String mime;
  const PickedImage(this.bytes, this.mime);
}

bool _picking = false;

String? sniffImageMime(Uint8List b) {
  if (b.length > 12 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return 'image/png';
  if (b.length > 3 && b[0] == 0xFF && b[1] == 0xD8) return 'image/jpeg';
  if (b.length > 12 && b[0] == 0x52 && b[1] == 0x49 && b[8] == 0x57 && b[9] == 0x45) return 'image/webp';
  if (b.length > 6 && b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x38) return 'image/gif';
  return null;
}

/// Galeriden görsel seçer; biçim ve boyut denetimini yapar. İptal veya hata durumunda null döner.
/// [crop] verilirse seçimden sonra kırpma ekranı açılır (kullanıcı kaydırıp büyüterek kadrajı ayarlar);
/// sonuç o oranda, en fazla [CropSpec.outWidth] genişliğinde JPEG olur.
Future<PickedImage?> pickImage(BuildContext context, {double maxWidth = 1280, CropSpec? crop}) async {
  // Galeri açıkken düğmeye ikinci kez dokunulursa Android "Image picker is already active" hatası verir (hata
  // kayıtlarında görülüyordu): seçim bitene kadar ikinci istek yok sayılır.
  if (_picking) return null;
  _picking = true;
  XFile? picked;
  try {
    // Gönderi / mesaj görselleri 1280 px ve %80 kalite: telefonda net görünür, dosya ~yarı (gönderen de görenler de
    // daha az internet harcar).
    picked = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: crop == null ? maxWidth : 2048, imageQuality: crop == null ? 80 : 95);
  } on PlatformException {
    // Seçici zaten açık / izin verilmedi: sessizce vazgeçilir (picked null kalır).
  } finally {
    _picking = false;
  }
  if (picked == null) return null;
  var bytes = await picked.readAsBytes();
  var mime = sniffImageMime(bytes);
  if (!context.mounted) return null;
  if (mime == null || mime == 'image/gif') {
    toast(context, tx('Yalnızca png, jpeg veya webp yüklenebilir.'), error: true);
    return null;
  }
  if (crop != null) {
    final cut = await cropImage(context, bytes, crop);
    if (cut == null || !context.mounted) return null;
    bytes = cut;
    mime = 'image/jpeg';
  }
  if (bytes.length > 3 * 1024 * 1024) {
    toast(context, tx('Görsel 3 MB’tan küçük olmalı.'), error: true);
    return null;
  }
  return PickedImage(bytes, mime);
}

/// Hareketli fotoğraf (gif / animasyonlu webp) seçer. Dosya olduğu gibi gider: kırpılır ya da yeniden sıkıştırılırsa hareket kaybolur.
Future<PickedImage?> pickAnimated(BuildContext context) async {
  final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: const ['gif', 'webp']);
  final path = r?.files.first.path;
  if (path == null) return null;
  final file = File(path);
  final tooBig = await file.length() > 5 * 1024 * 1024; // büyük dosya belleğe hiç alınmaz
  final bytes = tooBig ? Uint8List(0) : await file.readAsBytes();
  if (!context.mounted) return null;
  if (tooBig) {
    toast(context, tx('Hareketli fotoğraf 5 MB’tan küçük olmalı.'), error: true);
    return null;
  }
  final mime = sniffImageMime(bytes);
  if (mime != 'image/gif' && mime != 'image/webp') {
    toast(context, tx('Hareketli fotoğraf için gif veya animasyonlu webp seçin.'), error: true);
    return null;
  }
  return PickedImage(bytes, mime!);
}

/// Oda kapağına kendi GIF'ini koyma hakkı (WIP 10, SWIP ya da ödül). Hakkı olmayana seçenek hiç gösterilmez; sunucu da denetler.
bool get canRoomGif => Session.me.value?['roomGif'] != null;

/// Oda fotoğrafı. Hakkı olan oda sahibine "Fotoğraf seç / GIF seç" sorulur.
Future<PickedImage?> pickRoomCover(BuildContext context, {required bool isOwner}) async {
  if (!isOwner || !canRoomGif) return pickImage(context, crop: CropSpec.roomCover);
  final gif = await showModalBottomSheet<bool>(
    context: context,
    backgroundColor: Pal.surface,
    builder: (c) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(leading: const Icon(Icons.photo_outlined, color: Pal.cyan), title: Text(tx('Fotoğraf seç')), onTap: () => Navigator.pop(c, false)),
        ListTile(
          leading: const Icon(Icons.gif_box_outlined, color: Pal.cyan),
          title: Text(tx('GIF seç')),
          subtitle: Text(tx('GIF ya da hareketli WebP, en fazla 5 MB'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          onTap: () => Navigator.pop(c, true),
        ),
      ]),
    ),
  );
  if (gif == null || !context.mounted) return null;
  return gif ? pickAnimated(context) : pickImage(context, crop: CropSpec.roomCover);
}
