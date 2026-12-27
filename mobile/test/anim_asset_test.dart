import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:trlive_asset_cipher/media_seal.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/effect_prefs.dart';
import 'package:tr_live/services/fx_load.dart';
import 'package:tr_live/services/fx_place.dart';
import 'package:tr_live/services/media_vault.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/gift_fusion.dart';
import 'package:tr_live/widgets/svga_lite.dart';

import 'support/fake_fx.dart';
import 'support/fx_files.dart';
import 'support/sealed.dart';

const _place = {'b': [87, 265, 978, 765], 'm': [207, 345, 815, 685], 'e': '', 'c': 13};
FxStage _live(Size s) => FxStage(keepTop: s.height * 0.36, keepBottom: 46);

void main() {
  setUp(() {
    FxLoad.debugReset();
    EffectPrefs.giftSound = true;
    VapFusionReader.clear();
  });

  Widget host(Widget child, {double height = 800}) =>
      MaterialApp(home: Align(alignment: Alignment.topCenter, child: SizedBox(width: 360, height: height, child: child)));

  testWidgets('sessiz hediye: ses oynatıcısı ve ilk kare resmi için ayrı çözücü açılmaz', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/sessiz.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: _place)));
    var done = 0;
    await t.pumpWidget(host(AnimAsset(url: url, sound: true, stage: _live, onDone: () => done++)));
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.video('onStart');
    expect(fx.log, ['video:play']);
    expect(fx.plays.single['fit'], 'fill');
    // Çizim yüzün altında başlar, en boy oranı bozulmaz.
    final r = t.getRect(find.byType(VapPlayer));
    expect(r.top + .265 * r.height, closeTo(288, 0.5));
    expect(r.height / r.width, closeTo(1624 / 750, 0.01));
    await fx.video('onComplete');
    await fx.video('onComplete');
    expect(done, 1, reason: 'bitiş bir kez bildirilir');
    await fx.close();
  });

  testWidgets('sesli hediye: ses videodan ayrılmış dosyadan yüklenir ve ilk kareyle birlikte başlar', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/sesli.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: _place), audio: aacTrack));
    final shown = <bool>[];
    await t.pumpWidget(host(AnimAsset(url: url, sound: true, stage: _live, onShow: shown.add)));
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.quiet();
    expect(fx.log.where((x) => x.startsWith('ses:load')).single, endsWith('sesli.mp4.aac'));
    expect(fx.log, isNot(contains('ses:play')), reason: 'görüntü başlamadan ses çalmaz');
    expect(shown, isEmpty);
    await fx.video('onStart');
    await fx.until(() => fx.log.contains('ses:play'));
    expect(shown, [false]);
    await fx.close();
  });

  testWidgets('ses ayarı kapalıyken ses oynatıcısı hiç açılmaz', (t) async {
    phoneScreen(t);
    EffectPrefs.giftSound = false;
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/kapali.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(), audio: aacTrack));
    await t.pumpWidget(host(AnimAsset(url: url, sound: true, stage: _live)));
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.video('onStart');
    expect(fx.log, ['video:play']);
    await fx.close();
  });

  testWidgets('ekran ölçüsü oynarken değişirse (sistem çubuğu, klavye) hediye baştan başlamaz', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/olcu.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: _place)));
    Widget at(double h) => host(AnimAsset(url: url, stage: _live), height: h);
    await t.pumpWidget(at(800));
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.video('onStart');
    final before = t.getRect(find.byType(VapPlayer));
    await t.pumpWidget(at(752));
    await fx.quiet(60);
    expect(fx.plays.length, 1);
    expect(t.getRect(find.byType(VapPlayer)), before);
    await fx.close();
  });

  testWidgets('girenin adı animasyonun içindeyse bildirilir ve dosyaya gönderilir', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/ad.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(w: 750, h: 200, place: {'b': [5, 132, 995, 849], 'e': 'l'}, slots: [
      {'srcId': '1', 'srcType': 'txt', 'srcTag': '01', 'w': 208, 'h': 29},
      {'srcId': '2', 'srcType': 'txt', 'srcTag': '02', 'w': 208, 'h': 28},
    ])));
    final shown = <bool>[];
    await t.pumpWidget(host(AnimAsset(
      url: url,
      stage: (s) => _live(s).forEntrance(),
      onShow: shown.add,
      fusion: GiftFusionInfo.fromEntrance({'displayName': 'Ayşe'}, (u) => u, action: 'odaya girdi', sentence: (n) => '$n odaya girdi'),
    )));
    await fx.until(() => fx.plays.isNotEmpty);
    expect((fx.plays.single['fusion'] as Map)['texts'], {'01': 'Ayşe', '02': 'odaya girdi'});
    expect(t.getRect(find.byType(VapPlayer)), const Rect.fromLTWH(0, 400, 360, 96));
    await fx.video('onStart');
    expect(shown, [true]);
    await fx.close();
  });

  testWidgets('açılamayan hediye: küçük simge iki saniye görünür, sonra sıra ilerler', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/bozuk.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: _place), audio: aacTrack));
    final fails = <String>[];
    var done = 0;
    await t.pumpWidget(host(AnimAsset(url: url, sound: true, stage: _live, fallbackUrl: 'https://cdn.test/i.png', onFail: fails.add, onDone: () => done++)));
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.video('onError', {'code': '10003', 'message': 'çözücü açılamadı'});
    await t.pump();
    expect(fails, hasLength(1));
    expect(find.byType(VapPlayer), findsNothing);
    final icon = t.getRect(find.byWidgetPredicate((w) => w.runtimeType.toString() == 'NetImg'));
    expect(icon.width, closeTo(360 * 0.42, 0.01));
    expect(icon.top, greaterThan(288), reason: 'yüzün üstünde değil');
    await t.pump(const Duration(milliseconds: 1900));
    expect(done, 0);
    await t.pump(const Duration(milliseconds: 200));
    expect(done, 1);
    expect(fx.log, isNot(contains('ses:play')));
    await fx.close();
  });

  testWidgets('simgesi olmayan bozuk dosya sırayı bekletmez', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/bozuk.svga';
    fx.file(url, [1, 2, 3, 4]);
    var done = 0;
    await t.pumpWidget(host(AnimAsset(url: url, stage: _live, onDone: () => done++)));
    await fx.until(() => done == 1);
    await fx.close();
  });

  testWidgets('koltukta kare pencere: yalnız çizim pencereye sığar', (t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    const url = 'https://cdn.test/g/koltuk.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: _place)));
    await t.pumpWidget(MaterialApp(home: Center(child: SizedBox.square(dimension: 120, child: AnimAsset(url: url, seat: true, fit: BoxFit.contain)))));
    await fx.until(() => fx.plays.isNotEmpty);
    final r = t.getRect(find.byType(VapPlayer));
    expect(.5 * r.height, closeTo(120, 0.7), reason: 'çizimin yüksekliği pencereye eşit');
    expect(r.top + .515 * r.height, closeTo(400, 0.7));
    await fx.close();
  });

  // Sunucudan şifreli gelip telefonda şifreli duran dosya (media_vault.dart).
  group('şifreli dosya', () {
    setUp(() {
      FlutterSecureStorage.setMockInitialValues({'media_key_v1': base64Encode(mediaRoot)});
      MediaVault.reset();
      Api.token = 't';
      Api.client = MockClient((_) async => http.Response('yok', 404));
    });
    tearDown(() => Api.token = null);

    testWidgets('video oynatıcıya anahtarıyla verilir; ses geçici dosyadan çalar ve kapanınca silinir', (t) async {
      phoneScreen(t);
      final fx = FakeFx(t);
      const url = 'https://cdn.test/g/kilitli.mp4';
      final movie = mp4Movie(vapc: vapcOf(place: _place), audio: aacTrack), sealed = sealMedia(movie);
      fx.file(url, sealed);
      await t.pumpWidget(host(AnimAsset(url: url, sound: true, stage: _live)));
      await fx.until(() => fx.plays.isNotEmpty && fx.sounds.isNotEmpty);
      final path = fx.plays.single['path'] as String;
      expect(await t.runAsync(() => File(path).readAsBytes()), sealed, reason: 'oynatıcıya giden dosya şifreli');
      expect(fx.plays.single['key'], mediaFileKey(mediaRoot, sealed));
      // Çizimin yeri şifreli dosyadan da okunur.
      final r = t.getRect(find.byType(VapPlayer));
      expect(r.top + .265 * r.height, closeTo(288, 0.5));
      expect(fx.sounds.single, allOf(startsWith(PlainCopy.folder), endsWith('kilitli.mp4.aac')));
      expect(File(fx.sounds.single).existsSync(), isTrue);
      await fx.video('onStart');
      await fx.until(() => fx.log.contains('ses:play'));
      await fx.close();
      await fx.until(() => !File(fx.sounds.single).existsSync(), reason: 'geçici ses silinmeli');
    });

    testWidgets('sıkıştırılmış Lottie ve SVGA bellekte açılır', (t) async {
      phoneScreen(t);
      final fx = FakeFx(t);
      const lottie = 'https://cdn.test/g/kilitli.json', svga = 'https://cdn.test/g/kilitli.svga';
      fx.file(lottie, sealMedia(utf8.encode('{"v":"5.7.4","fr":30,"ip":0,"op":60,"w":100,"h":50,"nm":"x","ddd":0,"assets":[],"layers":[]}'), pack: true));
      // SVGA 2: sürüm, 100×50 tuval, saniyede 20 kare, 2 kare; çizim yok.
      final movie = [10, 3, 50, 46, 48, 18, 14, 13, 0, 0, 200, 66, 21, 0, 0, 72, 66, 24, 20, 32, 2];
      fx.file(svga, sealMedia(ZLibCodec().encode(movie)));
      var started = 0;
      final fails = <String>[];
      await t.pumpWidget(host(Column(children: [
        for (final u in [lottie, svga]) SizedBox(height: 200, child: AnimAsset(url: u, repeat: true, onShow: (_) => started++, onFail: fails.add)),
      ])));
      await fx.until(() => started == 2, reason: 'ikisi de başlamalı: $started $fails');
      expect(fails, isEmpty);
      expect(find.byType(SvgaLite), findsOneWidget);
      await fx.close();
      SvgaMovie.purgeIdle();
      await t.pump(const Duration(seconds: 15)); // bekletilen animasyonların zamanlayıcısı durur
    });

    testWidgets('yanlış anahtarla gelen dosya hediyeyi durdurmaz: simge görünür, sıra ilerler', (t) async {
      phoneScreen(t);
      final fx = FakeFx(t);
      const url = 'https://cdn.test/g/yabanci.mp4';
      fx.file(url, sealMedia(mp4Movie(vapc: vapcOf()), root: Uint8List(32)));
      final fails = <String>[];
      var done = 0;
      await t.pumpWidget(host(AnimAsset(url: url, stage: _live, onFail: fails.add, onDone: () => done++)));
      await fx.until(() => done == 1);
      expect(fails, hasLength(1));
      expect(fx.plays, isEmpty);
      await fx.close();
    });

    testWidgets('telefonun çözücüsü şifreli videoyu açamazsa geçici kopyayla oynar, sonrakiler beklemez', (t) async {
      phoneScreen(t);
      final fx = FakeFx(t);
      const url = 'https://cdn.test/g/inatci.mp4', next = 'https://cdn.test/g/sonraki.mp4';
      final movie = mp4Movie(vapc: vapcOf(place: _place));
      fx.file(url, sealMedia(movie));
      fx.file(next, sealMedia(movie));
      final fails = <String>[];
      var done = 0;
      await t.pumpWidget(host(AnimAsset(url: url, stage: _live, onFail: fails.add, onDone: () => done++)));
      await fx.until(() => fx.plays.isNotEmpty);
      await fx.video('onError', {'code': '10001', 'message': 'dosya açılamadı'});
      await fx.until(() => fx.plays.length == 2);
      final copy = fx.plays[1]['path'] as String;
      expect(copy, startsWith(PlainCopy.folder));
      expect(fx.plays[1]['key'], isNull);
      expect(await t.runAsync(() => File(copy).readAsBytes()), movie);
      await fx.video('onStart');
      expect(fails, isEmpty);
      expect(done, 0);
      await fx.video('onComplete');
      expect(done, 1);
      await t.pumpWidget(host(AnimAsset(key: const Key('2'), url: next, stage: _live)));
      await fx.until(() => fx.plays.length == 3);
      expect(fx.plays[2]['path'], allOf(startsWith(PlainCopy.folder), endsWith('sonraki.mp4')));
      await fx.close();
      await fx.until(() => !File(copy).existsSync() && !File(fx.plays[2]['path'] as String).existsSync(), reason: 'kopyalar silinmeli');
      await t.pump(const Duration(seconds: 20)); // hata kaydının gönderim zamanlayıcısı
    });
  });

  test('taklit dosya adı gerçek önbellek adıyla aynı kuralı kullanır', () {
    // Kural değişirse yukarıdaki testler ağa çıkmaya çalışır; burada açıkça görülsün.
    expect(File('lib/services/media_cache.dart').readAsStringSync(), contains(r"return '${h}_$safe';"));
  });
}
