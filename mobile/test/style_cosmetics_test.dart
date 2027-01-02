// Kodla çizilen kozmetikler ('style:' adresleri): indirme yok, doğru çizim seçilir, hareketi azalt'ta durur,
// oda kartında "Saatlik 1" yalnız sabitlenen odada görünür.
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/fx_load.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/cosmetics.dart';
import 'package:tr_live/widgets/net_image.dart';
import 'package:tr_live/widgets/ornaments.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/style_collections.dart';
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

  testWidgets('yan yana çerçeveli ve çerçevesiz oda kartında oda adı aynı satırdadır, çerçeveye değmez', (tester) async {
    for (final w in const [320.0, 393.0, 430.0]) {
      final cw = (w - 40) / 2;
      Widget card(String name, String? url) => SizedBox(
          width: cw,
          height: cw + RoomCard.titleAreaFor(w),
          child: RoomCard(room: {'name': name, 'roomType': 'audio', 'memberCount': 1, 'tags': <String>[], 'owner': {'roomCardUrl': ?url}}, onTap: () {}));
      await tester.pumpWidget(_app(Row(mainAxisSize: MainAxisSize.min, children: [card('Düz', null), card('Süslü', 'style:room_king'), card('Saat', 'style:room_hourly')])));
      await tester.pump(const Duration(milliseconds: 100));
      tester.takeException(); // dar deneme yüzeyinde üç kart yan yana sığmayabilir
      final y = tester.getTopLeft(find.text('Düz')).dy;
      expect(tester.getTopLeft(find.text('Süslü')).dy, y, reason: '$w');
      expect(tester.getTopLeft(find.text('Saat')).dy, y, reason: '$w');
      expect(y, greaterThan(tester.getBottomLeft(find.byType(RoomOrnamentFrame).first).dy), reason: '$w: ad çerçevenin alt süsüne değmez');
    }
  });

  testWidgets('saatin 2. ve 3. yayıncısının odasında yalnız etiket görünür', (tester) async {
    Future<void> card(Map<String, dynamic> extra) async {
      final room = {'name': 'Oda', 'roomType': 'video', 'memberCount': 3, 'tags': <String>[], 'owner': <String, dynamic>{}, ...extra};
      for (final w in [120.0, 180.0, 260.0]) {
        await tester.pumpWidget(_app(SizedBox(width: w, height: w * 1.3, child: RoomCard(room: room, onTap: () {}))));
        await tester.pump(const Duration(milliseconds: 100));
        expect(tester.takeException(), isNull);
      }
    }

    for (final r in [2, 3]) {
      await card({'hourlyRank': r, 'hot': true, 'inPk': true});
      expect(find.text('Saatlik $r'), findsOneWidget);
      expect(find.text('Saatlik 1'), findsNothing);
      expect(find.byType(RoomOrnamentFrame), findsNothing, reason: 'yalnız 1. çerçeve alır');
      expect(find.byIcon(Icons.local_fire_department_rounded), findsNothing, reason: 'etiketler üst üste binmez');
    }
    await card({'hourlyRank': 2, 'owner': {'roomCardUrl': 'style:room_gold'}});
    expect(find.text('Saatlik 2'), findsOneWidget);
    for (final r in [null, 1, 4, '2']) {
      await card({'hourlyRank': ?r});
      expect(find.textContaining('Saatlik'), findsNothing, reason: '$r');
    }
  });

  testWidgets('ana sayfadaki oda kartı yalnız sahibinin seçtiği oda kartıdır (unvan, sıra, profil / yayın çerçevesi ezmez)', (tester) async {
    Future<RoomOrnament?> frameOf(String? card, {bool top = false, String? title}) async {
      final room = {
        'name': 'Oda', 'roomType': 'audio', 'memberCount': 3, 'tags': <String>[],
        if (top) 'hourlyTopUntil': '2030-01-01T00:00:00Z',
        'ownerTitle': ?title,
        'owner': {'roomCardUrl': ?card, 'frameUrl': 'style:frame_champ_pink', 'liveFrameUrl': 'style:live_gold', 'wipLevel': 9},
      };
      await tester.pumpWidget(_app(SizedBox(width: 180, height: 220, child: RoomCard(room: room, onTap: () {}))));
      await tester.pump(const Duration(milliseconds: 100));
      expect(tester.takeException(), isNull);
      final f = find.byType(RoomOrnamentFrame);
      return f.evaluate().isEmpty ? null : tester.widget<RoomOrnamentFrame>(f).ornament;
    }

    expect(await frameOf('style:room_neon'), RoomOrnament.crystal);
    expect(await frameOf('style:room_gold'), RoomOrnament.gold);
    // Saatin 1.si listenin üstündeyken de kendi seçtiği kart durur; yalnız küçük etiket eklenir.
    expect(await frameOf('style:room_gold', top: true, title: 'king'), RoomOrnament.gold);
    expect(find.text('Saatlik 1'), findsOneWidget);
    expect(await frameOf(null, top: true), isNull);
    expect(find.text('Saatlik 1'), findsOneWidget);
    // Unvan tek başına kartı değiştirmez; ödül kartı takılıysa görünür.
    expect(await frameOf('style:room_neon', title: 'king'), RoomOrnament.crystal);
    expect(await frameOf(null, title: 'queen'), isNull);
    expect(await frameOf('style:room_king'), RoomOrnament.king);
    expect(await frameOf('style:room_queen'), RoomOrnament.queen);
    expect(await frameOf('style:room_star'), RoomOrnament.weekStar);
    expect(find.text('Haftalık Yıldız'), findsOneWidget);
    expect(await frameOf('style:room_staff'), RoomOrnament.staff);
    expect(find.text('Yönetim'), findsOneWidget);
    expect(await frameOf('style:room_hourly'), RoomOrnament.hourly);
    expect(find.text('Saatlik Yıldız'), findsOneWidget);
    // Saatlik kart takılı ve oda en üstte: levhada "Saatlik 1" yazar, ikinci etiket konmaz.
    expect(await frameOf('style:room_hourly', top: true), RoomOrnament.hourlyNow);
    expect(find.text('Saatlik 1'), findsOneWidget);
    // Oda kartı olmayan odada profil çerçevesi, yayın çerçevesi ve WIP üyeliği karta yansımaz.
    expect(await frameOf(null), isNull);
    expect(await frameOf('style:bilinmeyen'), isNull);
    // Panelden yüklenmiş görsel ortası saydam olduğu anlaşılana kadar fotoğrafı örtmez.
    expect(await frameOf('/uploads/x.webp'), isNull);
  });

  test('görüntülü karedeki çerçeve yalnız yayın çerçevesidir', () {
    LiveFrame? of(Map<String, dynamic> u) => LiveFrame.of(u);
    // Profil çerçevesi ve oda kartı kareye geçmez.
    expect(of({'frameUrl': 'style:frame_champ_pink', 'roomCardUrl': 'style:room_gold'}), isNull);
    expect(of({'wipFrame': 9}), isNull);
    expect(of({'liveFrameUrl': 'style:live_gold'}), const LiveFrame(SquareTone.gold));
    expect(of({'liveFrameUrl': 'style:live_blue', 'wipLevel': 10}), const LiveFrame(SquareTone.blue));
    expect(of({'liveFrameUrl': 'style:live_pink'}), const LiveFrame(SquareTone.pink));
    expect(of({'liveFrameUrl': 'style:live_violet'}), const LiveFrame(SquareTone.violet));
    // WIP üyeliğinin kendi yayın çerçevesi: kapatılırsa (0) görünmez.
    expect(of({'wipLevel': 3}), const LiveFrame(SquareTone.violet));
    expect(of({'wipLevel': 8}), const LiveFrame(SquareTone.gold));
    expect(of({'wipLevel': 8, 'wipLiveFrame': 0}), isNull);
    // Gizli kullanıcıda hiçbiri; bilinmeyen anahtarda da yok.
    expect(of({'liveFrameUrl': 'style:live_gold', 'isHidden': true}), isNull);
    expect(of({'liveFrameUrl': 'style:yeni_bir_sey'}), isNull);
    expect(of({'liveFrameUrl': '/uploads/cerceve.png'})?.url, endsWith('/uploads/cerceve.png'));
  });

  testWidgets('migration 174ün eklediği her eşyayı uygulama tanır ve çizer (çizim dosyaları pakette)', (tester) async {
    final sql = File('../backend/src/migrations/174_store_collections.sql').readAsStringSync();
    final urls = RegExp(r"'(style:[a-z_]+_(?:sapphire|crescent|king|queen|star))'").allMatches(sql).map((m) => m[1]!).toSet().where((u) => !u.contains('badge')).toList();
    expect(urls, hasLength(19)); // 2 koleksiyon × 8 dal + 3 haftalık yayın çerçevesi
    for (final n in ['kral', 'kralice', 'yildiz', 'safir', 'hilal']) {
      expect(File('assets/figma/kare_$n.webp').existsSync() && File('assets/figma/kareust_$n.webp').existsSync(), isTrue, reason: n);
    }
    for (final n in ['cerceve', 'oda', 'amblem', 'arac']) {
      for (final k in ['safir', 'hilal']) {
        expect(File('assets/figma/${n}_$k.webp').existsSync(), isTrue, reason: '${n}_$k');
      }
    }
    for (final url in urls) {
      final kind = url.substring(6).split('_').first;
      await tester.pumpWidget(_app(SizedBox(width: 180, height: 180, child: StylePreview(url: url))));
      await tester.pump(const Duration(milliseconds: 900));
      expect(tester.takeException(), isNull, reason: url);
      switch (kind) {
        case 'live':
          expect(LiveFrame.ofItem(url), isNotNull, reason: url);
        case 'entry' || 'ride':
          expect(isStyleEntrance(url), isTrue, reason: url);
          await tester.pumpWidget(_app(SizedBox(width: 300, height: 300, child: StyleEntrance(url: url, repeat: true))));
          for (var i = 0; i < 6; i++) {
            await tester.pump(const Duration(milliseconds: 900));
          }
          expect(tester.takeException(), isNull, reason: url);
        case 'room':
          expect(RoomOrnament.of(url), isNotNull, reason: url);
        default:
          expect(StyleSet.of(url.substring(6)), isNotNull, reason: url);
      }
    }
    // Haftalık çerçeveler birbirinden ayrı çizilir.
    expect({for (final k in ['king', 'queen', 'star']) LiveFrame.ofItem('style:live_$k')!.tone}, hasLength(3));
  });
}
