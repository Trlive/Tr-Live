import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:tr_live/widgets/gift_fusion.dart';

/// VAP dosyası taklidi: üst düzey MP4 kutuları (ftyp, vapc, mdat). Gerçek oynatıcı vapc kutusunu aynı biçimde arar
/// (Tencent VAP 2.0.28 AnimConfigManager.parse: 4 bayt boy + 4 bayt tür, gövde UTF-8 JSON).
Uint8List _box(String type, List<int> body, {bool large = false}) {
  final b = BytesBuilder();
  if (large) {
    b.add([0, 0, 0, 1]);
    b.add(ascii.encode(type));
    final size = body.length + 16;
    b.add([for (var i = 7; i >= 0; i--) (size >> (8 * i)) & 0xff]);
  } else {
    final size = body.length + 8;
    b.add([(size >> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff]);
    b.add(ascii.encode(type));
  }
  b.add(body);
  return b.toBytes();
}

Future<String> _clip(Directory dir, String name, List<Uint8List> boxes) async {
  final f = File('${dir.path}/$name');
  await f.writeAsBytes([for (final x in boxes) ...x]);
  return f.path;
}

const _vapc = {
  'info': {'v': 2, 'f': 60, 'w': 750, 'h': 1334, 'isVapx': 1},
  'src': [
    {'srcId': '1', 'srcType': 'img', 'srcTag': '[sImg1]', 'loadType': 'net', 'w': 120, 'h': 120},
    {'srcId': '2', 'srcType': 'txt', 'srcTag': '[textUser]', 'loadType': 'local', 'w': 300, 'h': 40, 'color': '#ffffff'},
    {'srcId': '3', 'srcType': 'txt', 'srcTag': 'receiver_name', 'loadType': 'local', 'w': 300, 'h': 40},
    {'srcId': '4', 'srcType': 'video', 'srcTag': 'x'},
  ],
  'frame': [],
};

void main() {
  late Directory dir;
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('vapfusion');
    VapFusionReader.clear();
  });
  tearDown(() => dir.delete(recursive: true));

  group('VapFusionReader (dosyadaki avatar / ad alanları)', () {
    test('vapc kutusundaki src listesini okur, bilinmeyen türü atlar', () async {
      final path = await _clip(dir, 'a.mp4', [
        _box('ftyp', ascii.encode('isom0000')),
        _box('vapc', utf8.encode(jsonEncode(_vapc))),
        _box('mdat', List.filled(64, 0)),
      ]);
      final slots = await VapFusionReader.slotsOf(path);
      expect(slots, const [
        VapFusionSlot('[sImg1]', VapFusionKind.image),
        VapFusionSlot('[textUser]', VapFusionKind.text),
        VapFusionSlot('receiver_name', VapFusionKind.text),
      ]);
    });

    test('64 bit boyutlu kutuyu atlayıp vapc kutusunu bulur', () async {
      final path = await _clip(dir, 'b.mp4', [
        _box('ftyp', ascii.encode('isom0000')),
        _box('free', List.filled(40, 0), large: true),
        _box('vapc', utf8.encode(jsonEncode(_vapc))),
      ]);
      expect((await VapFusionReader.slotsOf(path)).length, 3);
    });

    test('vapc yoksa, bozuk JSON ya da bozuk kutu boyu varsa boş döner (oynatma etkilenmez)', () async {
      final none = await _clip(dir, 'c.mp4', [_box('ftyp', ascii.encode('isom0000')), _box('mdat', List.filled(8, 0))]);
      final badJson = await _clip(dir, 'd.mp4', [_box('vapc', utf8.encode('{"src": [ oops'))]);
      final badSize = await _clip(dir, 'e.mp4', [
        Uint8List.fromList([0, 0, 0, 3, ...ascii.encode('ftyp')])
      ]);
      expect(await VapFusionReader.slotsOf(none), isEmpty);
      expect(await VapFusionReader.slotsOf(badJson), isEmpty);
      expect(await VapFusionReader.slotsOf(badSize), isEmpty);
      expect(await VapFusionReader.slotsOf('${dir.path}/yok.mp4'), isEmpty);
    });

    test('aşırı büyük vapc kutusu okunmaz (bellek sınırı)', () async {
      final big = {'src': [for (var i = 0; i < 9000; i++) {'srcId': '$i', 'srcType': 'txt', 'srcTag': 'tag$i', 'pad': 'x' * 20}]};
      final path = await _clip(dir, 'f.mp4', [_box('vapc', utf8.encode(jsonEncode(big)))]);
      expect(await VapFusionReader.slotsOf(path), isEmpty);
    });
  });

  group('VapFusion (yerel oynatıcıya giden veri)', () {
    test('etiketler aynı kuralla eşlenir', () {
      expect(VapFusion.normalizeTag('[sImg1]'), 'simg1');
      expect(VapFusion.normalizeTag('Sender-Avatar'), 'senderavatar');
      expect(VapFusion.normalizeTag(' receiver_name '), 'receivername');
    });

    test('sınırlar: büyük resim düşer, en çok 8 alan, metin kırpılır ve yön karakterleri silinir', () {
      final ok = Uint8List(100);
      final huge = Uint8List(VapFusion.maxImageBytes + 1);
      final f = VapFusion(
        images: {'[sImg1]': ok, 'rImg1': huge, for (var i = 0; i < 12; i++) 'x$i': ok},
        texts: {'[textUser]': 'A\u202Eli\u0007', 'n': 'y' * 100, 'boş': '  '},
      );
      final ch = f.toChannel();
      final images = ch['images'] as Map<String, Uint8List>;
      final texts = ch['texts'] as Map<String, String>;
      expect(images.containsKey('simg1'), isTrue);
      expect(images.containsKey('rimg1'), isFalse);
      expect(images.length, lessThanOrEqualTo(VapFusion.maxEntries));
      expect(texts['textuser'], 'Ali');
      expect(texts['n']!.length, VapFusion.maxTextUnits);
      expect(texts.containsKey('boş'), isFalse);
      expect(ch['round'], isTrue);
    });

    test('kırpma vekil çifti (emoji) ortasından bölmez', () {
      final s = '${'a' * 63}😀';
      expect(VapFusion.clipText(s, 64), 'a' * 63);
    });
  });

  group('GiftFusion (hediye olayından avatar ve ad)', () {
    const slots = [
      VapFusionSlot('[sImg1]', VapFusionKind.image),
      VapFusionSlot('[textUser]', VapFusionKind.text),
      VapFusionSlot('[imgAnchor]', VapFusionKind.image),
      VapFusionSlot('[textAnchor]', VapFusionKind.text),
      VapFusionSlot('[textUser2]', VapFusionKind.text),
      VapFusionSlot('name', VapFusionKind.image), // yanlış tür: ad alanı resim olarak işaretlenmiş
    ];
    String? abs(String? u) => u == null ? null : 'https://cdn.test$u';

    Map<String, dynamic> event({int receivers = 1, bool hidden = false}) => {
          'type': 'room_gift',
          'sender': hidden
              ? {'id': 'u1', 'displayName': 'Gizli Kullanıcı', 'avatarUrl': null, 'isHidden': true}
              : {'id': 'u1', 'displayName': 'Ayşe', 'avatarUrl': '/a/u1.png'},
          'receivers': [
            for (var i = 0; i < receivers; i++) {'user': {'id': 'r$i', 'displayName': 'Mert$i', 'avatarUrl': '/a/r$i.png'}}
          ],
        };

    test('etiket tablosu: tür uyuşmazsa alan boş kalır, bilinmeyen etiket yok sayılır', () {
      expect(GiftFusionTags.roleOf(slots[0]), GiftFusionRole.senderAvatar);
      expect(GiftFusionTags.roleOf(slots[1]), GiftFusionRole.senderName);
      expect(GiftFusionTags.roleOf(slots[2]), GiftFusionRole.receiverAvatar);
      expect(GiftFusionTags.roleOf(slots[3]), GiftFusionRole.receiverName);
      expect(GiftFusionTags.roleOf(slots[4]), isNull);
      expect(GiftFusionTags.roleOf(slots[5]), isNull);
    });

    test('tek alıcıda gönderen ve alıcı yerleşir; avatarlar indirilen baytlardır', () async {
      final loaded = <String>[];
      final fusion = await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(), abs), loadImage: (u) async {
        loaded.add(u);
        return Uint8List.fromList(utf8.encode(u));
      });
      expect(fusion, isNotNull);
      expect(fusion!.texts, {'[textUser]': 'Ayşe', '[textAnchor]': 'Mert0'});
      expect(utf8.decode(fusion.images['[sImg1]']!), 'https://cdn.test/a/u1.png');
      expect(utf8.decode(fusion.images['[imgAnchor]']!), 'https://cdn.test/a/r0.png');
      expect(loaded.length, 2);
    });

    test('birden çok alıcıda alıcı alanları boş kalır', () async {
      final fusion = await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(receivers: 3), abs),
          loadImage: (u) async => Uint8List(4));
      expect(fusion!.texts.keys, ['[textUser]']);
      expect(fusion.images.keys, ['[sImg1]']);
    });

    test('gizli kullanıcı: avatar istenmez, ad "Gizli Kullanıcı" olarak kalır', () async {
      var calls = 0;
      final fusion = await GiftFusionBuilder.build(
          slots.sublist(0, 2), GiftFusionInfo.fromEvent(event(hidden: true, receivers: 0), abs), loadImage: (u) async {
        calls++;
        return Uint8List(4);
      });
      expect(calls, 0);
      expect(fusion!.images, isEmpty);
      expect(fusion.texts['[textUser]'], 'Gizli Kullanıcı');
    });

    test('avatar yetişmezse ya da indirme hata verirse ad yine yerleşir, avatar alanı boş kalır', () async {
      final slow = Completer<Uint8List?>();
      final fusion = await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(), abs),
          wait: const Duration(milliseconds: 30), loadImage: (u) {
        if (u.endsWith('u1.png')) return slow.future; // hiç bitmez
        throw const SocketException('ağ yok');
      });
      expect(fusion!.images, isEmpty);
      expect(fusion.texts, {'[textUser]': 'Ayşe', '[textAnchor]': 'Mert0'});
    });

    test('alan yoksa ya da bilgi boşsa füzyon üretilmez (avatar indirilmez)', () async {
      var calls = 0;
      Future<Uint8List?> load(String u) async {
        calls++;
        return Uint8List(4);
      }

      expect(await GiftFusionBuilder.build(const [], GiftFusionInfo.fromEvent(event(), abs), loadImage: load), isNull);
      expect(await GiftFusionBuilder.build(slots, const GiftFusionInfo(), loadImage: load), isNull);
      expect(calls, 0);
    });

    test('fotoğrafı olmayan ya da yetişmeyen kişiye baş harfi, gizli kullanıcıya maske çizilir', () async {
      final drawn = <String>[];
      Future<Uint8List?> draw(String name, bool hidden) async {
        drawn.add('$name|$hidden');
        return Uint8List.fromList([9]);
      }

      final a = await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(), abs), loadImage: (u) async => throw const SocketException('ağ yok'), drawImage: draw);
      expect(a!.images, {'[sImg1]': [9], '[imgAnchor]': [9]});
      final b = await GiftFusionBuilder.build(slots.sublist(0, 2), GiftFusionInfo.fromEvent(event(hidden: true, receivers: 0), abs), loadImage: (u) async => null, drawImage: draw);
      expect(b!.images.keys, ['[sImg1]']);
      expect(drawn, ['Ayşe|false', 'Mert0|false', 'Gizli Kullanıcı|true']);
      // Alıcı yokken alıcı alanına kimse çizilmez.
      final c = await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(receivers: 2), abs), loadImage: (u) async => Uint8List(4), drawImage: draw);
      expect(c!.images.keys, ['[sImg1]']);
    });

    // Satıcının giriş şeridindeki alanlar (ölçüleriyle): ad, "odaya girdi", avatar, rozet.
    const numbered = [
      VapFusionSlot('01', VapFusionKind.text, width: 208, height: 29),
      VapFusionSlot('02', VapFusionKind.text, width: 208, height: 28),
      VapFusionSlot('04', VapFusionKind.image, width: 56, height: 26),
      VapFusionSlot('03', VapFusionKind.image, width: 61, height: 61),
    ];
    GiftFusionInfo enter([Map<String, dynamic>? user]) => GiftFusionInfo.fromEntrance(user ?? {'displayName': 'Ayşe', 'avatarUrl': '/a/u1.png'}, abs, action: 'odaya girdi', sentence: (n) => '$n odaya girdi');

    test('numaralı etiketler sıraya göre dolar: girişte ad ve söz, hediyede gönderen ve alıcı', () async {
      Future<Uint8List?> load(String u) async => Uint8List.fromList(utf8.encode(u));
      final e = await GiftFusionBuilder.build(numbered, enter(), loadImage: load);
      expect(e!.texts, {'01': 'Ayşe', '02': 'odaya girdi'});
      expect(e.images.keys, ['03'], reason: 'kare olmayan alan rozettir, avatar konmaz');
      final g = await GiftFusionBuilder.build(numbered, GiftFusionInfo.fromEvent(event(), abs), loadImage: load);
      expect(g!.texts, {'01': 'Ayşe', '02': 'Mert0'});
      expect(utf8.decode(g.images['03']!), 'https://cdn.test/a/u1.png');
    });

    test('tek ve uzun yazı alanı girişte cümleyle, hediyede adla dolar', () async {
      const slots = [VapFusionSlot('name', VapFusionKind.text, width: 470, height: 40), VapFusionSlot('avator', VapFusionKind.image, width: 85, height: 85)];
      Future<Uint8List?> load(String u) async => Uint8List(4);
      final e = await GiftFusionBuilder.build(slots, enter(), loadImage: load);
      expect(e!.texts, {'name': 'Ayşe odaya girdi'});
      expect(e.images.keys, ['avator']);
      expect((await GiftFusionBuilder.build(slots, GiftFusionInfo.fromEvent(event(), abs), loadImage: load))!.texts, {'name': 'Ayşe'});
      const narrow = [VapFusionSlot('name', VapFusionKind.text, width: 120, height: 40)];
      expect((await GiftFusionBuilder.build(narrow, enter(), loadImage: load))!.texts, {'name': 'Ayşe'});
      expect(await GiftFusionBuilder.build(slots, enter(const {}), loadImage: load), isNull, reason: 'kişi bilinmiyorsa boş cümle yazılmaz');
    });

    test('uzun ad harf (emoji dahil) sayısına göre kısaltılır', () {
      expect(GiftFusionBuilder.shortName('Kısa'), 'Kısa');
      final long = GiftFusionBuilder.shortName('👑👑👑 Çok uzun kullanıcı adı');
      expect(long.endsWith('…'), isTrue);
      expect(long.runes.where((r) => r == 0x1F451).length, 3);
    });
  });
}
