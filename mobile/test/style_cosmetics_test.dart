// Kodla çizilen kozmetikler ('style:' adresleri): indirme yok, doğru çizim seçilir, hareketi azalt'ta durur,
// oda kartında "Saatlik 1" yalnız sabitlenen odada görünür.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/fx_load.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/cosmetics.dart';
import 'package:tr_live/widgets/net_image.dart';
import 'package:tr_live/widgets/ornaments.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/style_cosmetics.dart';

Widget _app(Widget child, {bool still = false}) => MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(size: const Size(390, 844), disableAnimations: still),
        child: Scaffold(body: Center(child: child)),
      ),
    );

void main() {
  test('style: adresi tanınır, sunucu adresine çevrilmez, palet doğru', () {
    expect(isStyleUrl('style:wave_pink'), isTrue);
    expect(isStyleUrl('/media/x.png'), isFalse);
    expect(isStyleUrl(null), isFalse);
    expect(styleKeyOf('style:room_gold'), 'room_gold');
    expect(Api.absoluteUrl('style:wave_blue'), 'style:wave_blue');
    expect(stylePaletteOf('wave_pink'), kStylePink);
    expect(stylePaletteOf('frame_champ_blue'), kStyleBlue);
    expect(stylePaletteOf('room_gold'), kStyleGold);
    expect(stylePaletteOf('room_neon'), kStyleNeon);
  });

  testWidgets('MicWave / StoreBubble / CardBackdrop / NetImg / AnimAsset style: çizimini seçer', (tester) async {
    await tester.pumpWidget(_app(Column(mainAxisSize: MainAxisSize.min, children: [
      const SizedBox(width: 90, height: 90, child: MicWave(url: 'style:wave_pink', level: 0.9)),
      const StoreBubble(url: 'style:bubble_champ_blue', child: Text('merhaba')),
      const SizedBox(width: 120, height: 80, child: CardBackdrop(url: 'style:card_royal')),
      NetImg('style:badge_champ_pink', width: 40, height: 40),
      const SizedBox(width: 60, height: 60, child: AnimAsset(url: 'style:frame_champ_blue')),
      const SizedBox(width: 80, height: 80, child: FrameBox(url: 'style:frame_champ_pink', avatarRadius: 28)),
    ])));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(StyleMicWave), findsWidgets);
    expect(find.byType(StyleBubble), findsOneWidget);
    expect(find.text('merhaba'), findsOneWidget);
    expect(find.byType(StyleCardBackdrop), findsOneWidget);
    expect(find.byType(StylePreview), findsNWidgets(2));
    expect(find.byType(StyleFrame), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('hareketi azalt açıkken çizimler durur (sonsuz kare üretmez)', (tester) async {
    await tester.pumpWidget(_app(const SizedBox(width: 90, height: 90, child: StyleMicWave(url: 'style:wave_blue')), still: true));
    await tester.pumpAndSettle();
    expect(tester.hasRunningAnimations, isFalse);
  });

  testWidgets('zayıf telefon: çerçeve sabit kalır, konuşma dalgası oynar; seviye her karede okunur', (tester) async {
    FxLoad.debugSetTotalMb(3000); // tier 0
    addTearDown(() => FxLoad.debugSetTotalMb(0));
    await tester.pumpWidget(_app(const SizedBox(width: 80, height: 80, child: StyleFrame(url: 'style:frame_champ_blue', avatarRadius: 28))));
    await tester.pumpAndSettle();
    expect(tester.hasRunningAnimations, isFalse);
    var reads = 0;
    await tester.pumpWidget(_app(SizedBox(width: 90, height: 90, child: StyleMicWave(url: 'style:wave_pink', levelOf: () { reads++; return 0.8; }))));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.hasRunningAnimations, isTrue);
    expect(reads, greaterThan(1));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('bellek baskısında tüm döngüler durur, soğuma bitince geri gelir', (tester) async {
    await tester.pumpWidget(_app(const SizedBox(width: 90, height: 90, child: StyleMicWave(url: 'style:wave_blue'))));
    await tester.pump(const Duration(milliseconds: 50));
    expect(tester.hasRunningAnimations, isTrue);
    // Soğuma gerçek saatle ölçülür (FxLoad.cooling); test saati ayrı ilerler.
    FxLoad.memoryPressure(pause: const Duration(milliseconds: 400));
    await tester.pump();
    expect(tester.hasRunningAnimations, isFalse);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 500)));
    await tester.pump(const Duration(seconds: 14));
    expect(tester.hasRunningAnimations, isTrue);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('oda kartı çerçevesi: Saatlik 1 > Kral / Kraliçe / Haftalık Yıldız > sahibinin takılı kartı', (tester) async {
    Future<RoomOrnament?> frameOf(String? card, {bool top = false, String? title}) async {
      final room = {
        'name': 'Oda', 'roomType': 'audio', 'memberCount': 3, 'tags': <String>[],
        if (top) 'hourlyTopUntil': '2030-01-01T00:00:00Z',
        'ownerTitle': ?title,
        'owner': {'roomCardUrl': ?card},
      };
      await tester.pumpWidget(_app(SizedBox(width: 180, height: 220, child: RoomCard(room: room, onTap: () {}))));
      await tester.pump(const Duration(milliseconds: 100));
      expect(tester.takeException(), isNull);
      final f = find.byType(RoomOrnamentFrame);
      return f.evaluate().isEmpty ? null : tester.widget<RoomOrnamentFrame>(f).ornament;
    }

    expect(await frameOf('style:room_neon'), RoomOrnament.crystal);
    expect(find.text('Saatlik 1'), findsNothing);
    expect(await frameOf('style:room_gold'), RoomOrnament.gold);
    expect(await frameOf('style:room_neon', top: true, title: 'king'), RoomOrnament.hourly);
    expect(find.text('Saatlik 1'), findsOneWidget);
    expect(await frameOf('style:room_neon', title: 'king'), RoomOrnament.king);
    expect(await frameOf(null, title: 'queen'), RoomOrnament.queen);
    expect(await frameOf(null, title: 'star'), RoomOrnament.weekStar);
    expect(find.text('Haftalık Yıldız'), findsOneWidget);
    // Unvanı ve takılı kartı olmayan odada süs yok.
    expect(await frameOf(null), isNull);
    expect(find.text('Saatlik 1'), findsNothing);
    expect(find.text('Haftalık Yıldız'), findsNothing);
    // Kullanıcının yüklediği (style: olmayan) oda kartı adresi çerçeve sayılmaz.
    expect(await frameOf('/uploads/x.webp'), isNull);
  });
}
