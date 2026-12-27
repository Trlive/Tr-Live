import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:trlive_asset_cipher/asset_cipher.dart';
import 'package:trlive_asset_cipher/media_seal.dart';

Uint8List hex(String s) => Uint8List.fromList([for (var i = 0; i < s.length; i += 2) int.parse(s.substring(i, i + 2), radix: 16)]);
void check(bool ok, String what) {
  if (!ok) { stderr.writeln('KALDI: $what'); exitCode = 1; } else { stdout.writeln('GEÇTİ: $what'); }
}

void main() {
  // RFC 8439 §2.4.2 test vektörü
  final key = Uint8List.fromList(List.generate(32, (i) => i));
  final nonce = hex('000000000000004a00000000');
  final text = Uint8List.fromList("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.".codeUnits);
  chacha20Xor(key, nonce, 1, text, 0);
  final got = text.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  check(got == '6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0bf91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d807ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab77937365af90bbf74a35be6b40b8eedf2785e42874d', 'RFC 8439 §2.4.2 vektörü (114 baytın tamamı)');

  final plain = Uint8List.fromList(List.generate(100000, (i) => (i * 31) & 0xff));
  final sealed = sealAsset(plain, assetKey(), Uint8List(12)..[0] = 7);
  check(isEncryptedAsset(sealed) && !isEncryptedAsset(plain), 'başlık tanınır, düz dosya tanınmaz');
  final opened = openAsset(sealed)!;
  check(opened.length == plain.length && List.generate(plain.length, (i) => opened[i] == plain[i]).every((x) => x), 'gidiş-dönüş aynı');
  check(openAsset(plain) == null, 'düz dosya olduğu gibi bırakılır');
  final wrong = openAsset(sealed, Uint8List(32))!;
  check(List.generate(64, (i) => wrong[i] == plain[i]).where((x) => x).length < 8, 'yanlış anahtar anlamlı veri vermez');

  // Sunucunun ürettiği şifreli örnekler (hediye / çerçeve dosyaları): bütünü ve rastgele yerinden okuma.
  final v = jsonDecode(File('../../test/fixtures/media_seal.json').readAsStringSync()) as Map;
  final root = base64Decode(v['key'] as String);
  check(mediaKeyId(root) == v['keyId'], 'anahtar kimliği sunucuyla aynı');
  final rnd = Random(7);
  for (final f in v['files'] as List) {
    final sealed = base64Decode(f['sealed'] as String);
    final plain = base64Decode(f['plain'] as String);
    final key = mediaFileKey(root, sealed);
    check(isSealedMedia(sealed) && !isSealedMedia(plain) && mediaSealId(sealed) == v['keyId'] && key != null, "${f['ad']}: dosya tanınır, anahtarı bulunur");
    final body = Uint8List.fromList(sealed.sublist(mediaSealHeader));
    openMedia(key!, body);
    final got = isPackedMedia(sealed) ? gzip.decode(body) : body;
    check(base64Encode(got) == f['plain'], "${f['ad']}: içerik aynı");
    var ok = true;
    for (var t = 0; t < 400; t++) {
      final at = rnd.nextInt(body.length), n = 1 + rnd.nextInt(body.length - at), pad = rnd.nextInt(5);
      final part = Uint8List(pad + n)..setRange(pad, pad + n, sealed, mediaSealHeader + at);
      openMedia(key, part, from: pad, position: at);
      for (var i = 0; i < n; i++) {
        ok = ok && part[pad + i] == body[at + i];
      }
    }
    check(ok, "${f['ad']}: ortasından okunan bölüm bütünüyle okunanla aynı");
    check(mediaFileKey(Uint8List.fromList([...root]..[3] ^= 1), sealed) == null, "${f['ad']}: başka anahtar kabul edilmez");
    check(mediaFileKey(root, Uint8List.fromList(sealed)..[15] ^= 1) == null, "${f['ad']}: bozuk başlık kabul edilmez");
  }
}
