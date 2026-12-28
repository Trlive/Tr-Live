import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_vap_kit/flutter_vap_kit.dart';
import 'package:tr_live/services/effect_prefs.dart';
import 'package:tr_live/services/fx_load.dart';
import 'package:tr_live/services/fx_place.dart';
import 'package:tr_live/services/socket_service.dart';
import 'package:tr_live/widgets/gift_ribbon.dart';

import 'support/fake_fx.dart';
import 'support/fx_files.dart';

/// Odadaki hediye ve giriş efektlerinin sırası ve süresi (gerçek katman; yalnız video görünümü ve ses taklit).
void main() {
  setUp(() {
    FxLoad.debugReset();
    VapFusionReader.clear();
    EffectPrefs.giftAnim = EffectPrefs.entranceFx = EffectPrefs.giftSound = true;
    EffectPrefs.giftRibbon = false; // şerit bu testlerin konusu değil
  });
  tearDown(() => EffectPrefs.giftRibbon = true);

  const video = {'b': [87, 265, 978, 765], 'm': [207, 345, 815, 685], 'e': '', 'c': 13};
  Future<FakeFx> room(WidgetTester t) async {
    phoneScreen(t);
    final fx = FakeFx(t);
    await t.pumpWidget(MaterialApp(
      home: GiftRibbonOverlay(roomId: 'r1', stage: (s) => FxStage(keepTop: s.height * 0.36, keepBottom: 46), child: const SizedBox.expand()),
    ));
    return fx;
  }

  void enter(String url, {int ms = 1000}) => SocketService.instance.emitLocal({
        'type': 'room_member_joined',
        'roomId': 'r1',
        'user': {'id': 'u1', 'displayName': 'Ayşe'},
        'entranceEffect': {'kind': 'entrance', 'animationUrl': url, 'durationMs': ms},
      });
  void gift(String url, {int quantity = 1, String id = 'g1', String sender = 'u1', int combo = 1, List<String> to = const []}) => SocketService.instance.emitLocal({
        'type': 'room_gift',
        'roomId': 'r1',
        'quantity': quantity,
        'combo': combo,
        'gift': {'id': id, 'name': 'Gül', 'animationUrl': url, 'animationFormat': 'mp4'},
        'sender': {'id': sender, 'displayName': 'Ayşe'},
        'receivers': [for (final u in to) {'user': {'id': u, 'displayName': u}, 'quantity': quantity}],
      });
  double label(WidgetTester t) => t.widget<AnimatedOpacity>(find.byType(AnimatedOpacity)).opacity;

  testWidgets('giriş efekti: süre ilk kareden sayılır, dosya bitmeden kesilmez', (t) async {
    final fx = await room(t);
    const url = 'https://cdn.test/e/uzun.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: video)));
    enter(url);
    await fx.until(() => fx.plays.isNotEmpty);
    expect(label(t), 0, reason: 'dosya hemen açılırsa yazı animasyonla birlikte gelir');
    // Telefon yavaş: ilk kare 3 saniye sonra geldi. Bu arada kimin girdiği yazar, efekt kapanmaz.
    await t.pump(const Duration(seconds: 1));
    expect(label(t), 1);
    await t.pump(const Duration(seconds: 2));
    await fx.video('onStart');
    // Efektin süresi panelde 1 sn yazıyor ama dosya 8 sn: sonuna kadar oynar.
    await t.pump(const Duration(seconds: 8));
    expect(find.byType(VapPlayer), findsOneWidget);
    expect(label(t), 1);
    await fx.video('onComplete');
    await t.pump(const Duration(milliseconds: 2600)); // yazı en az 2,5 sn okunur
    expect(find.byType(VapPlayer), findsNothing);
    await fx.close();
  });

  testWidgets('giriş şeridinde ad animasyonun içindeyse alttaki yazı gösterilmez', (t) async {
    final fx = await room(t);
    const url = 'https://cdn.test/e/adli.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(w: 750, h: 200, place: {'b': [5, 132, 995, 849], 'e': 'l'}, slots: [
      {'srcId': '1', 'srcType': 'txt', 'srcTag': '01', 'w': 208, 'h': 29},
      {'srcId': '2', 'srcType': 'txt', 'srcTag': '02', 'w': 208, 'h': 28},
    ])));
    enter(url);
    await fx.until(() => fx.plays.isNotEmpty);
    expect((fx.plays.last['fusion'] as Map)['texts'], {'01': 'Ayşe', '02': 'odaya girdi'});
    await fx.video('onStart');
    await t.pump(const Duration(seconds: 2));
    expect(label(t), 0);
    await fx.video('onComplete');
    expect(find.byType(AnimatedOpacity), findsNothing);
    await fx.close();
  });

  testWidgets('kısa efektte yazı okunacak kadar kalır; yeni giriş öncekini kapatmaz', (t) async {
    final fx = await room(t);
    const a = 'https://cdn.test/e/kisa.mp4', b = 'https://cdn.test/e/ikinci.mp4';
    fx
      ..file(a, mp4Movie(vapc: vapcOf(place: video)))
      ..file(b, mp4Movie(vapc: vapcOf(place: video)));
    enter(a);
    await fx.until(() => fx.plays.isNotEmpty);
    await fx.video('onStart');
    await fx.video('onComplete');
    expect(label(t), 1);
    enter(b);
    await fx.until(() => fx.plays.length == 2);
    await fx.video('onStart');
    await t.pump(const Duration(seconds: 3)); // ilk girişin yazı süresi doldu
    expect(find.byType(VapPlayer), findsOneWidget);
    await fx.close();
  });

  testWidgets('çoklu ve toplu hediye TEK kez oynar; süre sınırı ilk kareden sayılır', (t) async {
    final fx = await room(t);
    const url = 'https://cdn.test/g/gul.mp4';
    fx.file(url, mp4Movie(vapc: vapcOf(place: video)));
    gift(url, quantity: 1000, to: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']); // 8 kişiye 1000'er
    await t.pump(const Duration(milliseconds: 1300));
    await fx.until(() => fx.plays.isNotEmpty);
    await t.pump(const Duration(seconds: 1)); // ilk kare gecikti
    await fx.video('onStart');
    await t.pump(const Duration(milliseconds: 19500));
    expect(find.byType(VapPlayer), findsOneWidget, reason: 'süre ilk kareden sayılır: uzun hediye yarıda kesilmez');
    await fx.video('onComplete');
    await t.pump(const Duration(seconds: 5));
    expect(fx.plays.length, 1, reason: 'adet ve alıcı sayısı görseli çoğaltmaz');
    expect(find.byType(VapPlayer), findsNothing);
    // Bitince yeniden atılan hediye yine oynar; oynatıcı bitiş bildirmezse katman kendiliğinden kalkar.
    gift(url);
    await t.pump(const Duration(milliseconds: 1300));
    await fx.until(() => fx.plays.length == 2);
    await fx.video('onStart');
    await t.pump(const Duration(seconds: 21));
    await t.pump();
    expect(find.byType(VapPlayer), findsNothing);
    await fx.close();
  });

  testWidgets('seri atış (combo) tek görsel: oynarken, biterken ve bittikten sonra gelen dokunuş yeniden başlatmaz', (t) async {
    final fx = await room(t);
    const gul = 'https://cdn.test/g/gul2.mp4', araba = 'https://cdn.test/g/araba.mp4';
    for (final u in [gul, araba]) {
      fx.file(u, mp4Movie(vapc: vapcOf(place: video)));
    }
    gift(gul, quantity: 10, to: ['a']);
    await t.pump(const Duration(milliseconds: 1300));
    await fx.until(() => fx.plays.length == 1);
    await fx.video('onStart');
    for (var i = 2; i <= 12; i++) {
      gift(gul, quantity: 10, combo: i, to: ['a']);
      await t.pump(const Duration(milliseconds: 100));
    }
    await fx.video('onComplete');
    gift(gul, quantity: 10, combo: 13, to: ['a']);
    await t.pump(const Duration(milliseconds: 1400));
    await fx.quiet();
    expect(fx.plays.length, 1);
    expect(find.byType(VapPlayer), findsNothing);
    // Başka hediye ve başka gönderen kendi sırasını alır.
    gift(araba, id: 'g2', to: ['a']);
    gift(gul, sender: 'u2', to: ['a']);
    await t.pump(const Duration(milliseconds: 1300));
    for (var n = 2; n <= 3; n++) {
      await fx.until(() => fx.plays.length == n);
      await fx.video('onStart');
      await fx.video('onComplete');
    }
    // Seri bitti (sayaç 1'den başladı): yeni atış yeniden oynar.
    gift(gul, to: ['a']);
    await t.pump(const Duration(milliseconds: 1300));
    await fx.until(() => fx.plays.length == 4);
    await fx.video('onStart');
    await fx.video('onComplete');
    await fx.close();
  });
}
