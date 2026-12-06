import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/game_center/gc_detail.dart';
import 'package:tr_live/game_center/gc_home.dart';
import 'package:tr_live/game_center/gc_models.dart';
import 'shot.dart';

const ludo = GcGame(
  id: 'g1', slug: 'ludo', title: 'Ludo', engine: 'ludo', providerKind: 'internal_room', playModes: ['room'], minPlayers: 2, maxPlayers: 4, tags: ['popular'],
);
const tek = GcGame(
  id: 'g2', slug: 'tek', title: 'TEK', engine: 'tek', providerKind: 'internal_room', playModes: ['room'], minPlayers: 2, maxPlayers: 9, tags: ['new'],
);
const html = GcGame(id: 'g3', slug: 'kedi', title: 'Kedi', engine: 'kedi', providerKind: 'external', playModes: ['lobby'], minPlayers: 2, maxPlayers: 4, economy: 'fee');

GcLive fakeLive({bool empty = false}) => GcLive(
      byEngine: const {'ludo': 14, 'tek': 6},
      rooms: empty
          ? const []
          : const [
              GcLiveRoom(id: 'r1', name: 'Gece Ludo Kulübü', owner: {'displayName': 'Merdo21'}, memberCount: 23, engine: 'ludo', status: 'waiting', players: 2, maxPlayers: 4),
              GcLiveRoom(id: 'r2', name: 'TEK Turnuvası', owner: {'displayName': 'Velat'}, memberCount: 41, engine: 'tek', status: 'playing', players: 5, maxPlayers: 9, locked: true),
              GcLiveRoom(id: 'r3', name: 'Sohbet & Oyun', owner: {'displayName': 'AmeD21'}, memberCount: 8, engine: 'ludo', status: 'playing', players: 4, maxPlayers: 4),
            ],
    );

void main() {
  detailShots();
  testWidgets('Game Center ana ekranı', (tester) async {
    if (!shotsOn) return;
    const user = {'displayName': 'Aziz', 'publicId': '1002345'};
    await shot(tester, 'gc_home', const Scaffold(body: _Home(empty: false)), size: const Size(390, 1500));
    await shot(tester, 'gc_home_top', const Scaffold(body: _Home(empty: false)));
    await shot(tester, 'gc_home_empty', Scaffold(body: GcHomeView(user: user, coins: '0', games: const [ludo, tek], live: fakeLive(empty: true))), size: const Size(390, 1300));
  });
}

class _Home extends StatelessWidget {
  final bool empty;
  const _Home({required this.empty});
  @override
  Widget build(BuildContext context) => GcHomeView(
        user: const {'displayName': 'Aziz', 'publicId': '1002345'},
        coins: '125400',
        games: const [ludo, tek, html],
        live: fakeLive(empty: empty),
      );
}

void detailShots() {
  testWidgets('oyun ayrıntı sayfası', (tester) async {
    if (!shotsOn) return;
    await shot(tester, 'gc_detail_ludo', Scaffold(body: GcDetailView(game: ludo, mode: 'room', coins: '125400', playing: 14, rooms: fakeLive().rooms.where((r) => r.engine == 'ludo').toList())), size: const Size(390, 1000));
    const kedi = GcGame(
      id: 'g3', slug: 'kedi', title: 'Kedi', subtitle: 'Hızlı kart düellosu', engine: 'kedi', providerKind: 'external', playModes: ['lobby', 'solo'],
      minPlayers: 2, maxPlayers: 4, economy: 'pool', entryOptions: ['100', '500', '1000', '5000'], houseFeeBps: 1000, payoutBps: [7000, 3000],
      description: 'Elindeki kartları rakiplerinden önce bitir. Sonuç oyun sunucusunda belirlenir ve imzalı olarak bildirilir.',
    );
    await shot(tester, 'gc_detail_kedi', const Scaffold(body: GcDetailView(game: kedi, mode: 'lobby', entry: '500', coins: '125400', playing: 6)), size: const Size(390, 1000));
  });
}
