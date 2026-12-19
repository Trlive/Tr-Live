// Kodla çizilen kozmetikler ('style:' adresleri): indirme yok, doğru çizim seçilir, hareketi azalt'ta durur,
// oda kartında "Saatlik 1" yalnız sabitlenen odada görünür.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/cosmetics.dart';
import 'package:tr_live/widgets/net_image.dart';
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

  testWidgets('oda kartı: Neon/Altın çerçeve sahibinin takılı kartıyla; Saatlik 1 yalnız sabitlenen odada', (tester) async {
    Map<String, dynamic> room(String? card, {bool top = false}) => {
          'name': 'Oda', 'roomType': 'audio', 'memberCount': 3, 'tags': <String>[],
          if (top) 'hourlyTopUntil': '2030-01-01T00:00:00Z',
          'owner': {if (card != null) 'roomCardUrl': card},
        };
    await tester.pumpWidget(_app(SizedBox(width: 180, height: 220, child: RoomCard(room: room('style:room_neon', top: true), onTap: () {}))));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(StyleRoomFrame), findsOneWidget);
    expect(find.text('Saatlik 1'), findsOneWidget);
    await tester.pumpWidget(_app(SizedBox(width: 180, height: 220, child: RoomCard(room: room(null), onTap: () {}))));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(StyleRoomFrame), findsNothing);
    expect(find.text('Saatlik 1'), findsNothing);
  });
}
