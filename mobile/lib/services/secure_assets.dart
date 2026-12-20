// Paketli arayüz görselleri (assets/images, assets/figma) APK'ya derleme sırasında şifreli konur
// (tools/asset_cipher, pubspec.yaml "transformers"). Bu paket uygulama kökünde DefaultAssetBundle olarak durur:
// Image.asset / AssetImage görselleri buradan okur ve bellekte çözer. Şifresiz dosya (manifest, yazı tipi, ses modeli)
// olduğu gibi geçer. Çözülmüş bayt diske yazılmaz.
//
// Sınır: anahtar uygulamanın içindedir. APK'yı zip gibi açan ya da dosya yöneticisiyle bakan biri görselleri açamaz;
// uygulamayı tersine mühendislikle inceleyen kararlı biri çözebilir (bkz. docs/security/VARLIK_KORUMA.md).
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:trlive_asset_cipher/asset_cipher.dart';
import 'dart:ui' as ui;

Uint8List _open(Uint8List data) => openAsset(data) ?? data;

class SecureAssetBundle extends CachingAssetBundle {
  SecureAssetBundle([AssetBundle? parent]) : _parent = parent ?? rootBundle;
  static final SecureAssetBundle instance = SecureAssetBundle();

  final AssetBundle _parent;
  // Büyük görseller (≥512 KB) arka iş parçacığında çözülür: kaydırırken takılma olmasın.
  static const _isolateAbove = 512 * 1024;

  Future<Uint8List> _bytes(String key) async {
    final raw = await _parent.load(key);
    final data = Uint8List.sublistView(raw);
    if (!isEncryptedAsset(data)) return data;
    return data.length >= _isolateAbove ? compute(_open, Uint8List.fromList(data)) : _open(data);
  }

  @override
  Future<ByteData> load(String key) async => ByteData.sublistView(await _bytes(key));

  @override
  Future<ui.ImmutableBuffer> loadBuffer(String key) async => ui.ImmutableBuffer.fromUint8List(await _bytes(key));

  @override
  void evict(String key) {
    super.evict(key);
    _parent.evict(key);
  }

  @override
  void clear() {
    super.clear();
    _parent.clear();
  }
}
