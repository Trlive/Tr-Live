// Sunucudan şifreli gelen hediye / çerçeve / efekt dosyalarının biçimi (backend/src/modules/media/media_seal.service.js).
//
// 32 bayt başlık + gövde: 'TRLB' | sürüm=1 | bayrak (1: gövde gzip) | 0 0 | anahtar kimliği (4) | tuz (16) | denetim (4)
//   dosya anahtarı = HMAC-SHA256(sunucunun verdiği anahtar, uygulama parçası || tuz)
//   gövde = ChaCha20 (nonce 0, sayaç 1'den): istenen yerinden okunabilir, video bütünüyle çözülmeden oynar.
//
// Sınır (dürüst): dosya telefonda oynadığı için anahtar da telefondadır. Uygulamayı tersine mühendislikle inceleyen kararlı
// biri çözebilir; bu katman dosya yöneticisiyle ya da hazır programla kopyalamayı bitirir.
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import 'asset_cipher.dart' show chacha20Xor;

const int mediaSealHeader = 32;

// Uygulamadaki parça iki dizinin XOR'udur: ikili dosyada tek parça 32 bayt olarak aranamaz.
const _p1 = [
  210, 45, 233, 228, 37, 40, 213, 192, 152, 4, 95, 245, 3, 134, 82, 238,
  93, 100, 153, 111, 206, 184, 226, 206, 137, 109, 152, 97, 231, 221, 25, 164,
];
const _p2 = [
  37, 77, 141, 4, 248, 141, 55, 165, 198, 170, 3, 150, 83, 160, 209, 197,
  197, 33, 155, 58, 164, 236, 126, 214, 251, 172, 36, 161, 92, 116, 45, 217,
];

/// Dosyanın ilk 32 baytı bu biçimde mi?
bool isSealedMedia(List<int> head) =>
    head.length >= mediaSealHeader && head[0] == 0x54 && head[1] == 0x52 && head[2] == 0x4c && head[3] == 0x42 && head[4] == 1;

/// Gövde şifrelenmeden önce sıkıştırılmış mı (metin dosyaları).
bool isPackedMedia(List<int> head) => head[5] & 1 != 0;

/// Dosyanın hangi anahtarla şifrelendiği ("a1b2c3d4").
String mediaSealId(List<int> head) => _hex(head.sublist(8, 12));

/// Sunucunun verdiği anahtarın kimliği.
String mediaKeyId(List<int> root) => _hex(sha256.convert(root).bytes.sublist(0, 4));

String _hex(List<int> b) => [for (final x in b) x.toRadixString(16).padLeft(2, '0')].join();

/// [salt] tuzlu dosyanın anahtarı ve denetim baytları.
(Uint8List, List<int>) mediaKeyOf(List<int> root, List<int> salt) {
  final key = Hmac(sha256, root).convert([for (var i = 0; i < 32; i++) _p1[i] ^ _p2[i], ...salt]).bytes;
  return (Uint8List.fromList(key), Hmac(sha256, key).convert('check'.codeUnits).bytes.sublist(0, 4));
}

/// Dosyanın kendi anahtarı; [root] bu dosyayı açmıyorsa (ya da başlık bozuksa) null.
Uint8List? mediaFileKey(List<int> root, List<int> head) {
  final (key, check) = mediaKeyOf(root, head.sublist(12, 28));
  for (var i = 0; i < 4; i++) {
    if (check[i] != head[28 + i]) return null;
  }
  return key;
}

final _nonce = Uint8List(12);

/// [buf] içindeki [from]'dan sonraki baytları çözer (yerinde); ilk bayt dosyanın [position] konumundandır (başlık sayılmaz).
void openMedia(Uint8List key, Uint8List buf, {int from = 0, int position = 0}) =>
    chacha20Xor(key, _nonce, 1 + (position >> 6), buf, from, skip: position & 63);
