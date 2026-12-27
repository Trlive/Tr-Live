// Sunucunun şifrelediği gibi dosya hazırlar. Sunucunun gerçek çıktısıyla aynı olduğunu media_vault_test.dart denetler.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:trlive_asset_cipher/media_seal.dart';

/// Testlerdeki sunucu anahtarı.
final Uint8List mediaRoot = Uint8List.fromList(List.generate(32, (i) => i * 7 & 255));

/// `GET /api/media/key` yanıtı.
Map<String, Object?> keyReply([Uint8List? root]) => {'v': 1, 'id': mediaKeyId(root ?? mediaRoot), 'key': base64Encode(root ?? mediaRoot)};

Uint8List sealMedia(List<int> plain, {Uint8List? root, bool pack = false, List<int>? salt}) {
  final r = root ?? mediaRoot, s = salt ?? List.filled(16, plain.length & 255);
  final (key, check) = mediaKeyOf(r, s);
  final body = Uint8List.fromList(pack ? gzip.encode(plain) : plain);
  openMedia(key, body); // aynı işlem hem şifreler hem açar
  final id = mediaKeyId(r);
  return Uint8List.fromList([
    ...'TRLB'.codeUnits, 1, pack ? 1 : 0, 0, 0,
    for (var i = 0; i < 8; i += 2) int.parse(id.substring(i, i + 2), radix: 16),
    ...s, ...check, ...body,
  ]);
}

/// [needle] baytları [hay] içinde geçiyor mu (diskte açık içerik aranır).
bool hasBytes(List<int> hay, List<int> needle) {
  for (var i = 0; i + needle.length <= hay.length; i++) {
    var j = 0;
    while (j < needle.length && hay[i + j] == needle[j]) {
      j++;
    }
    if (j == needle.length) return true;
  }
  return false;
}
