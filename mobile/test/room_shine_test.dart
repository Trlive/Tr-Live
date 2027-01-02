// Oda kartlarının ışıltısı: telefonu yormadan parlar. Aynı anda tek kart, arada hiç yeni kare yok; liste kayarken, kart
// ekranda değilken, sayfa kapalıyken, bellek azaldığında ve "hareketi azalt" açıkken durur.
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/fx_load.dart';
import 'package:tr_live/widgets/ornaments.dart';
import 'package:tr_live/widgets/room_card.dart';

const _keys = ['room_gold', 'room_neon', 'room_sapphire', 'room_crescent', 'room_king', 'room_queen', 'room_star', 'room_hourly', 'room_staff'];
Map<String, dynamic> _room(int i) => {'name': 'Oda $i', 'roomType': 'audio', 'memberCount': 3, 'tags': <String>[], 'owner': {'roomCardUrl': 'style:${_keys[i % _keys.length]}'}};

Widget _list({int n = 24, bool still = false, bool open = true, ScrollController? c}) => MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(size: const Size(400, 800), disableAnimations: still),
        child: TickerMode(
          enabled: open,
          child: Scaffold(
            body: GridView.builder(
              controller: c,
              itemCount: n,
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 2, childAspectRatio: 0.8),
              itemBuilder: (_, i) => Padding(padding: const EdgeInsets.all(8), child: RoomCard(room: _room(i), onTap: () {})),
            ),
          ),
        ),
      ),
    );

/// [d] süresince 50 ms'de bir bakar: en çok kaç kart aynı anda parladı, kaç kez hiç kare beklenmedi.
Future<({int most, int idle, int busy})> _watch(WidgetTester t, Duration d) async {
  var most = 0, idle = 0, busy = 0;
  for (var ms = 0; ms < d.inMilliseconds; ms += 50) {
    await t.pump(const Duration(milliseconds: 50));
    if (ShineTurns.playing > most) most = ShineTurns.playing;
    t.binding.hasScheduledFrame ? busy++ : idle++;
  }
  return (most: most, idle: idle, busy: busy);
}

void main() {
  void phone(WidgetTester t, int mb) {
    FxLoad.debugSetTotalMb(mb);
    addTearDown(() => FxLoad.debugSetTotalMb(0));
    t.view.physicalSize = const Size(400, 800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
  }

  testWidgets('24 kartlı listede aynı anda tek kart parlar; aralarda uygulama hiç yeni kare çizmez', (t) async {
    for (final (mb, limit, rest) in [(3000, 1, 0.5), (6000, 1, 0.15), (12000, 2, 0.0)]) {
      phone(t, mb);
      await t.pumpWidget(_list());
      final w = await _watch(t, const Duration(seconds: 20));
      expect(w.most, inInclusiveRange(1, limit), reason: '$mb MB');
      expect(w.idle / (w.idle + w.busy), greaterThanOrEqualTo(rest), reason: '$mb MB: boşta geçen süre');
      await t.pumpWidget(const SizedBox());
      expect(ShineTurns.playing, 0);
    }
  });

  testWidgets('liste kaydırılınca ışık hemen söner, durunca geri gelir', (t) async {
    phone(t, 6000);
    final c = ScrollController();
    addTearDown(c.dispose);
    await t.pumpWidget(_list(c: c));
    while (ShineTurns.playing == 0) {
      await t.pump(const Duration(milliseconds: 50));
    }
    final g = await t.startGesture(const Offset(200, 600));
    for (var i = 0; i < 60; i++) {
      await g.moveBy(Offset(0, i.isEven ? -24 : 20));
      await t.pump(const Duration(milliseconds: 100));
      if (i > 1) expect(ShineTurns.playing, 0, reason: 'kaydırırken');
    }
    await g.up();
    expect((await _watch(t, const Duration(seconds: 6))).most, 1);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('hareketi azalt, kapalı sayfa, arkadaki uygulama ve bellek baskısında parlamaz', (t) async {
    phone(t, 6000);
    Future<int> most() async => (await _watch(t, const Duration(seconds: 6))).most;
    await t.pumpWidget(_list(still: true));
    expect(await most(), 0, reason: 'hareketi azalt');
    await t.pumpWidget(_list(open: false));
    expect(await most(), 0, reason: 'sayfa kapalı');
    await t.pumpWidget(_list());
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    expect(await most(), 0, reason: 'uygulama arkada');
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    expect(await most(), 1);
    // Soğuma gerçek saatle ölçülür; test saati ayrı ilerler.
    FxLoad.memoryPressure(pause: const Duration(milliseconds: 1500));
    await t.pump();
    expect(await most(), 0, reason: 'bellek baskısı');
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 1600)));
    expect(FxLoad.cooling, isFalse);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('ekranda olmayan kart sıra almaz', (t) async {
    phone(t, 6000);
    await t.pumpWidget(MaterialApp(
      home: Scaffold(body: Stack(children: [
        for (final y in [20.0, 900.0]) Positioned(left: 20, top: y, width: 180, height: 220, child: RoomCard(room: _room(0), onTap: () {})),
      ])),
    ));
    final w = await _watch(t, const Duration(seconds: 20));
    expect(w.most, 1);
    // Tek kart 4,5 saniyede bir parlar: sürenin çoğunda kare beklenmez.
    expect(w.idle, greaterThan(w.busy));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('bir karenin çizimi ucuzdur', (t) async {
    phone(t, 6000);
    await t.pumpWidget(Center(child: Directionality(textDirection: TextDirection.ltr, child: SizedBox.square(dimension: 200, child: RoomOrnamentFrame(ornament: RoomOrnament.king)))));
    final p = t.widget<CustomPaint>(find.descendant(of: find.byType(RoomOrnamentFrame), matching: find.byType(CustomPaint)).last).painter!;
    // Parlama yokken hiçbir şey çizilmez.
    final quiet = ui.PictureRecorder();
    p.paint(Canvas(quiet), const Size(200, 200));
    final small = quiet.endRecording().approximateBytesUsed;
    while (ShineTurns.playing == 0) {
      await t.pump(const Duration(milliseconds: 50));
    }
    await t.pump(const Duration(milliseconds: 600));
    final sw = Stopwatch()..start();
    late int bytes;
    for (var i = 0; i < 2000; i++) {
      final rec = ui.PictureRecorder();
      p.paint(Canvas(rec), const Size(200, 200));
      bytes = rec.endRecording().approximateBytesUsed;
    }
    sw.stop();
    final us = sw.elapsedMicroseconds / 2000;
    debugPrint('ışıltı: kare başına ${us.toStringAsFixed(0)} µs, $bytes bayt (boşta $small bayt)');
    expect(bytes, greaterThan(small));
    expect(us, lessThan(1500), reason: '60 kare/sn bütçesi 16.667 µs');
    await t.pumpWidget(const SizedBox());
  });
}
