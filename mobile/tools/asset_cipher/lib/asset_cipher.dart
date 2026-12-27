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

const _m = 0xffffffff;

/// RFC 8439 ChaCha20: [buf] içinde [offset]'ten sonuna kadar anahtar akışıyla XOR (yerinde). [skip]: ilk bloğun atlanacak
/// baytı (akışın ortasından başlamak için). Durum dizide değil yerel değişkenlerde tutulur: telefonda birkaç kat hızlı.
void chacha20Xor(Uint8List key, Uint8List nonce, int counter, Uint8List buf, int offset, {int skip = 0}) {
  if (key.length != 32) throw ArgumentError('anahtar 32 bayt olmalı');
  final kd = ByteData.sublistView(key);
  final nd = ByteData.sublistView(nonce);
  int k(int i) => kd.getUint32(i * 4, Endian.little);
  final k0 = k(0), k1 = k(1), k2 = k(2), k3 = k(3), k4 = k(4), k5 = k(5), k6 = k(6), k7 = k(7);
  final n0 = nd.getUint32(0, Endian.little), n1 = nd.getUint32(4, Endian.little), n2 = nd.getUint32(8, Endian.little);
  final words = Uint32List(16);
  final block = Uint8List.sublistView(words);
  // Dört baytlık hizalı bölümde sözcük sözcük XOR (Flutter'ın çalıştığı bütün işlemciler küçük uçludur).
  final whole = (buf.offsetInBytes + offset) & 3 == 0 && skip == 0 && Endian.host == Endian.little;
  final out = whole ? Uint32List.sublistView(buf, offset, offset + ((buf.length - offset) & ~3)) : null;
  var pos = offset;
  var w = 0;
  while (pos < buf.length) {
    var x0 = 0x61707865, x1 = 0x3320646e, x2 = 0x79622d32, x3 = 0x6b206574;
    var x4 = k0, x5 = k1, x6 = k2, x7 = k3, x8 = k4, x9 = k5, x10 = k6, x11 = k7;
    var x12 = counter, x13 = n0, x14 = n1, x15 = n2;
    for (var r = 0; r < 10; r++) {
      x0 = (x0 + x4) & _m; x12 ^= x0; x12 = ((x12 << 16) | (x12 >>> 16)) & _m;
      x8 = (x8 + x12) & _m; x4 ^= x8; x4 = ((x4 << 12) | (x4 >>> 20)) & _m;
      x0 = (x0 + x4) & _m; x12 ^= x0; x12 = ((x12 << 8) | (x12 >>> 24)) & _m;
      x8 = (x8 + x12) & _m; x4 ^= x8; x4 = ((x4 << 7) | (x4 >>> 25)) & _m;
      x1 = (x1 + x5) & _m; x13 ^= x1; x13 = ((x13 << 16) | (x13 >>> 16)) & _m;
      x9 = (x9 + x13) & _m; x5 ^= x9; x5 = ((x5 << 12) | (x5 >>> 20)) & _m;
      x1 = (x1 + x5) & _m; x13 ^= x1; x13 = ((x13 << 8) | (x13 >>> 24)) & _m;
      x9 = (x9 + x13) & _m; x5 ^= x9; x5 = ((x5 << 7) | (x5 >>> 25)) & _m;
      x2 = (x2 + x6) & _m; x14 ^= x2; x14 = ((x14 << 16) | (x14 >>> 16)) & _m;
      x10 = (x10 + x14) & _m; x6 ^= x10; x6 = ((x6 << 12) | (x6 >>> 20)) & _m;
      x2 = (x2 + x6) & _m; x14 ^= x2; x14 = ((x14 << 8) | (x14 >>> 24)) & _m;
      x10 = (x10 + x14) & _m; x6 ^= x10; x6 = ((x6 << 7) | (x6 >>> 25)) & _m;
      x3 = (x3 + x7) & _m; x15 ^= x3; x15 = ((x15 << 16) | (x15 >>> 16)) & _m;
      x11 = (x11 + x15) & _m; x7 ^= x11; x7 = ((x7 << 12) | (x7 >>> 20)) & _m;
      x3 = (x3 + x7) & _m; x15 ^= x3; x15 = ((x15 << 8) | (x15 >>> 24)) & _m;
      x11 = (x11 + x15) & _m; x7 ^= x11; x7 = ((x7 << 7) | (x7 >>> 25)) & _m;
      x0 = (x0 + x5) & _m; x15 ^= x0; x15 = ((x15 << 16) | (x15 >>> 16)) & _m;
      x10 = (x10 + x15) & _m; x5 ^= x10; x5 = ((x5 << 12) | (x5 >>> 20)) & _m;
      x0 = (x0 + x5) & _m; x15 ^= x0; x15 = ((x15 << 8) | (x15 >>> 24)) & _m;
      x10 = (x10 + x15) & _m; x5 ^= x10; x5 = ((x5 << 7) | (x5 >>> 25)) & _m;
      x1 = (x1 + x6) & _m; x12 ^= x1; x12 = ((x12 << 16) | (x12 >>> 16)) & _m;
      x11 = (x11 + x12) & _m; x6 ^= x11; x6 = ((x6 << 12) | (x6 >>> 20)) & _m;
      x1 = (x1 + x6) & _m; x12 ^= x1; x12 = ((x12 << 8) | (x12 >>> 24)) & _m;
      x11 = (x11 + x12) & _m; x6 ^= x11; x6 = ((x6 << 7) | (x6 >>> 25)) & _m;
      x2 = (x2 + x7) & _m; x13 ^= x2; x13 = ((x13 << 16) | (x13 >>> 16)) & _m;
      x8 = (x8 + x13) & _m; x7 ^= x8; x7 = ((x7 << 12) | (x7 >>> 20)) & _m;
      x2 = (x2 + x7) & _m; x13 ^= x2; x13 = ((x13 << 8) | (x13 >>> 24)) & _m;
      x8 = (x8 + x13) & _m; x7 ^= x8; x7 = ((x7 << 7) | (x7 >>> 25)) & _m;
      x3 = (x3 + x4) & _m; x14 ^= x3; x14 = ((x14 << 16) | (x14 >>> 16)) & _m;
      x9 = (x9 + x14) & _m; x4 ^= x9; x4 = ((x4 << 12) | (x4 >>> 20)) & _m;
      x3 = (x3 + x4) & _m; x14 ^= x3; x14 = ((x14 << 8) | (x14 >>> 24)) & _m;
      x9 = (x9 + x14) & _m; x4 ^= x9; x4 = ((x4 << 7) | (x4 >>> 25)) & _m;
    }
    words
      ..[0] = x0 + 0x61707865
      ..[1] = x1 + 0x3320646e
      ..[2] = x2 + 0x79622d32
      ..[3] = x3 + 0x6b206574
      ..[4] = x4 + k0
      ..[5] = x5 + k1
      ..[6] = x6 + k2
      ..[7] = x7 + k3
      ..[8] = x8 + k4
      ..[9] = x9 + k5
      ..[10] = x10 + k6
      ..[11] = x11 + k7
      ..[12] = x12 + counter
      ..[13] = x13 + n0
      ..[14] = x14 + n1
      ..[15] = x15 + n2;
    final left = buf.length - pos;
    if (out != null && left >= 64) {
      for (var i = 0; i < 16; i++) {
        out[w + i] ^= words[i];
      }
      w += 16;
      pos += 64;
    } else {
      final n = left < 64 - skip ? left : 64 - skip;
      for (var i = 0; i < n; i++) {
        buf[pos + i] ^= block[skip + i];
      }
      pos += n;
      skip = 0;
    }
    counter = (counter + 1) & _m;
  }
}
