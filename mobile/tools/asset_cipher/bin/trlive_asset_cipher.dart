// Flutter asset transformer: `flutter build` her görsel için `--input=<dosya> --output=<dosya>` ile çağırır (pubspec.yaml).
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:trlive_asset_cipher/asset_cipher.dart';

void main(List<String> args) {
  String? input;
  String? output;
  for (final a in args) {
    if (a.startsWith('--input=')) input = a.substring(8);
    if (a.startsWith('--output=')) output = a.substring(9);
  }
  if (input == null || output == null) {
    stderr.writeln('kullanım: --input=<dosya> --output=<dosya>');
    exit(64);
  }
  final plain = File(input).readAsBytesSync();
  if (isEncryptedAsset(plain)) {
    File(output).writeAsBytesSync(plain); // zaten şifreli: iki kez şifrelenmez
    return;
  }
  final key = assetKey();
  // İçerikten türetilen nonce: tekrar üretilebilir derleme; anahtarsız tahmin edilemez.
  final nonce = Uint8List.fromList(Hmac(sha256, key).convert(plain).bytes.sublist(0, 12));
  File(output).writeAsBytesSync(sealAsset(plain, key, nonce));
}
