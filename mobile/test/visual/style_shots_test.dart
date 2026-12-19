// Kodla çizilen kozmetik önizlemeleri: `flutter test test/visual/style_shots_test.dart --dart-define=SHOTS=<klasör> ...`
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/cosmetics.dart';
import 'package:tr_live/widgets/room_card.dart';
import 'package:tr_live/widgets/style_cosmetics.dart';
import 'shot.dart';

const _bg = Color(0xFF120A24);

Widget _title(String t) => Padding(
      padding: const EdgeInsets.fromLTRB(4, 14, 4, 8),
      child: Text(t, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w800)),
    );

Widget _avatar(double r, Color c) => CircleAvatar(radius: r, backgroundColor: c, child: Icon(Icons.person_rounded, size: r * 1.1, color: Colors.white70));

Widget _seat(String wave, String label) => Column(children: [
      SizedBox(
        width: 120,
        height: 120,
        child: Stack(alignment: Alignment.center, children: [
          Positioned.fill(child: MicWave(url: wave, level: 0.85)),
          _avatar(40, const Color(0xFF3A2F5C)),
        ]),
      ),
      Text(label, style: const TextStyle(color: Colors.white70, fontSize: 12)),
    ]);

/// Oda içi açılır profil kartının sade kopyası (room_members.dart ile aynı katmanlar: arka plan + avatar + bilgiler).
Widget _miniCard(String card, String frame, String name) => SizedBox(
      width: 172,
      height: 232,
      child: Stack(clipBehavior: Clip.none, alignment: Alignment.topCenter, children: [
        Positioned.fill(
          top: 30,
          child: ClipRRect(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
            child: Stack(children: [
              Positioned.fill(child: CardBackdrop(url: card)),
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 44, 10, 8),
                child: Column(children: [
                  Text(name, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w800)),
                  const Text('ID: 00842615', style: TextStyle(color: Colors.white60, fontSize: 10)),
                  const SizedBox(height: 6),
                  const SizedBox(width: 26, height: 26, child: StylePreview(url: 'style:badge_champ_pink')),
                  const Spacer(),
                  const Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
                    Column(children: [Text('12.5K', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800)), Text('Takipçi', style: TextStyle(color: Colors.white60, fontSize: 10))]),
                    Column(children: [Text('3.2K', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800)), Text('Takip', style: TextStyle(color: Colors.white60, fontSize: 10))]),
                  ]),
                  const SizedBox(height: 8),
                  Container(
                    height: 28,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(14)),
                    child: const Text('Takip Et', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
                  ),
                ]),
              ),
            ]),
          ),
        ),
        SizedBox(
          width: 80,
          height: 80,
          child: Stack(alignment: Alignment.center, clipBehavior: Clip.none, children: [
            _avatar(30, const Color(0xFF5B3D8F)),
            SizedBox(width: 30 * 2 * 1.4, height: 30 * 2 * 1.4, child: StyleFrame(url: frame, avatarRadius: 30)),
          ]),
        ),
      ]),
    );

Map<String, dynamic> _room(String name, String card, {bool top = false}) => {
      'name': name,
      'roomType': 'audio',
      'memberCount': 128,
      'tags': ['Sohbet'],
      if (top) 'hourlyTopUntil': '2030-01-01T00:00:00Z',
      'owner': {'roomCardUrl': card},
    };

void main() {
  testWidgets('kodla çizilen kozmetikler', (tester) async {
    if (!shotsOn) return;
    await shot(
      tester,
      'style_cosmetics',
      Scaffold(
        backgroundColor: _bg,
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.symmetric(horizontal: 12), children: [
            _title('Mikrofon dalgası (konuşurken, sese göre)'),
            Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [_seat('style:wave_blue', 'Mavi Dalga'), _seat('style:wave_pink', 'Pembe Dalga')]),
            _title('Oda içi profil kartı'),
            Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
              _miniCard('style:card_aurora', 'style:frame_champ_pink', 'Duru_06'),
              _miniCard('style:card_royal', 'style:frame_champ_blue', 'Emre_06'),
            ]),
            _title('Oda kartı (oda listesi)'),
            Row(children: [
              Expanded(child: SizedBox(height: 210, child: RoomCard(room: _room('TR Live Müzik', 'style:room_neon', top: true), onTap: () {}))),
              const SizedBox(width: 12),
              Expanded(child: SizedBox(height: 210, child: RoomCard(room: _room('Altın Sohbet', 'style:room_gold'), onTap: () {}))),
            ]),
            _title('Saatlik şampiyon seti (1 gün)'),
            Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
              for (final c in ['blue', 'pink'])
                Column(children: [
                  SizedBox(
                    width: 84,
                    height: 84,
                    child: Stack(alignment: Alignment.center, clipBehavior: Clip.none, children: [
                      _avatar(28, const Color(0xFF3A2F5C)),
                      SizedBox(width: 28 * 2 * 1.4, height: 28 * 2 * 1.4, child: StyleFrame(url: 'style:frame_champ_$c', avatarRadius: 28)),
                    ]),
                  ),
                  const SizedBox(height: 6),
                  StoreBubble(url: 'style:bubble_champ_$c', child: const Text('Saatin yıldızı!', style: TextStyle(color: Colors.white, fontSize: 12))),
                  const SizedBox(height: 6),
                  SizedBox(width: 40, height: 40, child: StylePreview(url: 'style:badge_champ_$c')),
                ]),
            ]),
            const SizedBox(height: 20),
          ]),
        ),
      ),
      size: const Size(390, 1060),
    );
  });
}
