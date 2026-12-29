// Safir Taç ve Kızıl Hilal koleksiyonları, haftalık birincilerin yayın çerçeveleri (bkz. shot.dart).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/anim_asset.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/cosmetics.dart';
import 'package:tr_live/widgets/member_card.dart';
import 'package:tr_live/widgets/ornaments.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/style_collections.dart';
import 'shot.dart';

const _face = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF8E6BD8), Color(0xFF2C2350)]);

Widget _avatar(double r) => Container(width: r * 2, height: r * 2, decoration: const BoxDecoration(shape: BoxShape.circle, gradient: _face), child: Icon(Icons.person, size: r * 1.3, color: Colors.white70));

Widget _framed(String frame, double r) => SizedBox.square(dimension: r * 3, child: Stack(alignment: Alignment.center, children: [_avatar(r), FrameBox(url: frame, avatarRadius: r)]));

Widget _seat(String k) => SizedBox.square(dimension: 88, child: Stack(alignment: Alignment.center, children: [Positioned.fill(child: MicWave(url: 'style:wave_$k', level: 0.85)), _avatar(28)]));

Widget _live(String k, Size s) => SizedBox.fromSize(
      size: s,
      child: SquareProfile(
        user: {'displayName': 'Duru', 'liveFrameUrl': 'style:live_$k'},
        size: s,
        content: const DecoratedBox(decoration: BoxDecoration(gradient: _face), child: Center(child: Icon(Icons.person, size: 70, color: Colors.white70))),
      ),
    );

Widget _label(String t) => Padding(padding: const EdgeInsets.fromLTRB(2, 14, 2, 8), child: Text(t, style: const TextStyle(color: Color(0xFFF7C63E), fontSize: 13, fontWeight: FontWeight.w800)));

void main() {
  for (final (k, name) in const [('sapphire', 'Safir Taç'), ('crescent', 'Kızıl Hilal')]) {
    testWidgets(name, (tester) async {
      if (!shotsOn) return;
      await shot(
        tester,
        'set_$k',
        Scaffold(
          backgroundColor: Pal.bg,
          body: ListView(padding: const EdgeInsets.symmetric(horizontal: 12), children: [
            _label('$name · çerçeve, mikrofon dalgası, balon'),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              _framed('style:frame_$k', 40),
              _seat(k),
              StoreBubble(url: 'style:bubble_$k', child: const Text('Merhaba!', style: TextStyle(color: Colors.white, fontSize: 13))),
            ]),
            _label('Oda kartı ve yayın çerçevesi'),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              SizedBox(width: 176, height: 214, child: RoomCard(room: {'name': 'Gece Sohbeti', 'roomType': 'audio', 'memberCount': 128, 'tags': const ['Sohbet'], 'owner': {'roomCardUrl': 'style:room_$k'}}, onTap: () {})),
              _live(k, const Size(160, 214)),
            ]),
            _label('Oda içi profil kartı'),
            MemberCard(
              user: {'displayName': 'Duru', 'publicId': '100200', 'gender': 'female', 'age': 24, 'wipLevel': 5, 'coinLevel': 27, 'giftLevel': 14, 'profileCardUrl': 'style:card_$k', 'frameUrl': 'style:frame_$k'},
              medals: const [],
              seat: 1,
              actions: [
                (icon: Icons.alternate_email, label: 'Etiketle', onTap: () {}, color: Pal.amber),
                (icon: Icons.card_giftcard, label: 'Hediye Gönder', onTap: () {}, color: Pal.amber),
                (icon: Icons.add, label: 'Takip Et', onTap: () {}, color: Pal.amber),
              ],
              onUser: (_) {},
              onClose: () {},
            ),
            _label('Giriş efekti ve araç'),
            Row(children: [
              for (final c in ['entry', 'ride'])
                Expanded(child: Container(height: 190, margin: const EdgeInsets.all(4), clipBehavior: Clip.antiAlias, decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), color: const Color(0xFF1A1226)), child: StyleEntrance(url: 'style:${c}_$k', repeat: true))),
            ]),
          ]),
        ),
        size: const Size(390, 1010),
        dpr: 3,
        before: () async => tester.pump(const Duration(milliseconds: 2300)),
      );
    });
  }

  testWidgets('haftalık yayın çerçeveleri', (tester) async {
    if (!shotsOn) return;
    await shot(
      tester,
      'haftalik',
      Scaffold(
        backgroundColor: Pal.bg,
        body: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [for (final k in ['king', 'queen', 'star']) _live(k, const Size(150, 210))]),
      ),
      size: const Size(520, 260),
      dpr: 3,
    );
  });
}
