// Paketli arayüz görsellerinin (rozet, seviye, roket, etkinlik) APK içinde düz dosya olarak durmaması için şifreleme.
//
// AMAÇ VE SINIR (dürüst): APK'yı zip gibi açan ya da dosya yöneticisiyle bakan biri görselleri doğrudan açamaz. Anahtar
// uygulamanın içindedir; uygulamayı tersine mühendislikle inceleyen kararlı biri anahtarı bulup çözebilir. Bu katman toplu ve
// kolay kopyalamayı zorlaştırır, imkânsız kılmaz. Asıl değerli varlıklar (hediye, çerçeve, giriş efekti animasyonları) APK'da
// değildir; sunucuda oturum ve hesap başı sınırla korunur (backend/src/modules/media/media_access.service.js).
//
// Biçim: 'TRLA' + sürüm(1) + nonce(12) + ChaCha20(RFC 8439) şifreli gövde. Nonce, içerikten türetilir (derleme tekrar
// üretilebilir kalır; aynı içerik aynı çıktıyı verir, farklı içerik farklı nonce alır).
import 'dart:typed_data';

const _magic = [0x54, 0x52, 0x4c, 0x41]; // TRLA
const int assetCipherVersion = 1;
const int assetHeaderLength = 17;

// Anahtar iki parçanın XOR'u olarak durur: ikili dosyada tek parça 32 bayt olarak aranamaz.
const _k1 = [
  0xb2, 0xbb, 0x80, 0xce, 0xfa, 0xf1, 0x45, 0xd6, 0x6e, 0xd0, 0x2f, 0x29, 0xff, 0x92, 0x97, 0xa9,
  0xf4, 0xbe, 0xc4, 0x0c, 0x38, 0xe9, 0xf9, 0x7e, 0x42, 0x04, 0x7d, 0x89, 0xc4, 0xc3, 0x00, 0x9f,
];
const _k2 = [
  0x0d, 0xda, 0x70, 0x45, 0x07, 0x2e, 0x74, 0xe3, 0xf3, 0x7e, 0x80, 0x7a, 0x41, 0x94, 0x04, 0x59,
  0xad, 0xc0, 0xe8, 0x3d, 0x82, 0x08, 0x17, 0x8b, 0x05, 0xc5, 0x3f, 0xb9, 0x5a, 0xdb, 0xcb, 0xa5,
];

Uint8List assetKey() => Uint8List.fromList(List<int>.generate(32, (i) => _k1[i] ^ _k2[i]));

/// Veri bu biçimde şifrelenmiş mi?
bool isEncryptedAsset(List<int> data) =>
    data.length >= assetHeaderLength &&
    data[0] == _magic[0] && data[1] == _magic[1] && data[2] == _magic[2] && data[3] == _magic[3] &&
    data[4] == assetCipherVersion;

/// Başlığı yazar ve gövdeyi şifreler. [nonce] 12 bayt olmalı.
Uint8List sealAsset(Uint8List plain, Uint8List key, Uint8List nonce) {
  if (nonce.length != 12) throw ArgumentError('nonce 12 bayt olmalı');
  final out = Uint8List(assetHeaderLength + plain.length)
    ..setRange(0, 4, _magic)
    ..[4] = assetCipherVersion
    ..setRange(5, 17, nonce)
    ..setRange(17, 17 + plain.length, plain);
  chacha20Xor(key, nonce, 1, out, assetHeaderLength);
  return out;
}

/// Şifreliyse çözülmüş baytları, değilse null döndürür (düz dosya olduğu gibi kullanılır).
Uint8List? openAsset(Uint8List data, [Uint8List? key]) {
  if (!isEncryptedAsset(data)) return null;
  final nonce = Uint8List.sublistView(data, 5, 17);
  final body = Uint8List.fromList(Uint8List.sublistView(data, assetHeaderLength));
  chacha20Xor(key ?? assetKey(), nonce, 1, body, 0);
  return body;
}

int _rotl(int v, int c) => ((v << c) | (v >> (32 - c))) & 0xffffffff;

/// RFC 8439 ChaCha20: [buf] içinde [offset]'ten sonuna kadar anahtar akışıyla XOR (yerinde).
void chacha20Xor(Uint8List key, Uint8List nonce, int counter, Uint8List buf, int offset) {
  if (key.length != 32) throw ArgumentError('anahtar 32 bayt olmalı');
  final kd = ByteData.sublistView(key);
  final nd = ByteData.sublistView(nonce);
  final init = Uint32List(16)
    ..[0] = 0x61707865
    ..[1] = 0x3320646e
    ..[2] = 0x79622d32
    ..[3] = 0x6b206574;
  for (var i = 0; i < 8; i++) {
    init[4 + i] = kd.getUint32(i * 4, Endian.little);
  }
  init[12] = counter;
  for (var i = 0; i < 3; i++) {
    init[13 + i] = nd.getUint32(i * 4, Endian.little);
  }
  final x = Uint32List(16);
  final block = Uint8List(64);
  final bd = ByteData.sublistView(block);
  var pos = offset;
  while (pos < buf.length) {
    x.setAll(0, init);
    for (var r = 0; r < 10; r++) {
      _qr(x, 0, 4, 8, 12); _qr(x, 1, 5, 9, 13); _qr(x, 2, 6, 10, 14); _qr(x, 3, 7, 11, 15);
      _qr(x, 0, 5, 10, 15); _qr(x, 1, 6, 11, 12); _qr(x, 2, 7, 8, 13); _qr(x, 3, 4, 9, 14);
    }
    for (var i = 0; i < 16; i++) {
      bd.setUint32(i * 4, (x[i] + init[i]) & 0xffffffff, Endian.little);
    }
    final n = buf.length - pos < 64 ? buf.length - pos : 64;
    for (var i = 0; i < n; i++) {
      buf[pos + i] ^= block[i];
    }
    pos += n;
    init[12] = (init[12] + 1) & 0xffffffff;
  }
}

void _qr(Uint32List x, int a, int b, int c, int d) {
  x[a] = (x[a] + x[b]) & 0xffffffff; x[d] = _rotl(x[d] ^ x[a], 16);
  x[c] = (x[c] + x[d]) & 0xffffffff; x[b] = _rotl(x[b] ^ x[c], 12);
  x[a] = (x[a] + x[b]) & 0xffffffff; x[d] = _rotl(x[d] ^ x[a], 8);
  x[c] = (x[c] + x[d]) & 0xffffffff; x[b] = _rotl(x[b] ^ x[c], 7);
}
