import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/game_center/gc_detail.dart';
import 'package:tr_live/game_center/gc_home.dart';
import 'package:tr_live/game_center/gc_launcher.dart';
import 'package:tr_live/game_center/gc_models.dart';
import 'support/secure_root.dart';

const ludo = GcGame(id: 'g1', slug: 'ludo', title: 'Ludo', engine: 'ludo', providerKind: 'internal_room', playModes: ['room'], minPlayers: 2, maxPlayers: 4);
// Masasız sağlayıcı oyunları: ad dışında içerik (açıklama, kapak) panelden gelir; burada uydurma metin yok.
const panel1 = GcGame(id: 'g2', slug: 'panel-oyunu-1', title: 'Panel Oyunu 1', engine: 'panel-oyunu-1', providerKind: 'external', playModes: ['direct'], minPlayers: 2, maxPlayers: 4, economy: 'pool');
const panel2 = GcGame(id: 'g3', slug: 'panel-oyunu-2', title: 'Panel Oyunu 2', engine: 'panel-oyunu-2', providerKind: 'external', playModes: ['direct'], minPlayers: 2, maxPlayers: 4, economy: 'pool');
// Ayrıntı sayfasının giriş/havuz hesabını sınamak için genel bir lobi oyunu (gerçek bir oyunu temsil etmez).
const sample = GcGame(
  id: 'g9', slug: 'ornek', title: 'Örnek Oyun', engine: 'html5', providerKind: 'external', playModes: ['lobby', 'solo'], minPlayers: 2, maxPlayers: 4,
  economy: 'pool', entryOptions: ['100', '500'], houseFeeBps: 1000, payoutBps: [7000, 3000],
);
const room = GcLiveRoom(id: 'r1', name: 'Gece Ludo', owner: {'displayName': 'Velat'}, memberCount: 9, engine: 'ludo', players: 2, maxPlayers: 4);

Future<void> _pump(WidgetTester tester, Widget w) async {
  tester.view.physicalSize = const Size(390, 2000) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: Scaffold(body: w)));
  await tester.pump();
}

void main() {
  testWidgets('ana ekran: başlık, kapak kartları, canlı oda; dokunuşlar çağırana gider', (tester) async {
    GcGame? opened;
    GcLiveRoom? joined;
    var friends = 0;
    await _pump(
      tester,
      GcHomeView(
        user: const {'displayName': 'Aziz', 'publicId': '42'},
        coins: '1500',
        games: const [ludo, panel1, panel2],
        live: const GcLive(rooms: [room], byEngine: {'ludo': 3}),
        onGame: (g) => opened = g,
        onRoom: (r) => joined = r,
        onFriends: () => friends++,
      ),
    );
    expect(find.text('Aziz'), findsOneWidget);
    expect(find.text('1.500'), findsOneWidget);
    expect(find.text('Arkadaşlarınla oyna'), findsOneWidget);
    expect(find.text('3 oynuyor'), findsOneWidget);
    expect(find.text('Gece Ludo'), findsOneWidget);
    expect(find.text('Oyuncu bekleniyor 2/4'), findsOneWidget);
    expect(find.text('2–4 oyuncu'), findsOneWidget, reason: 'yalnız Ludo kartında; masasız oyun kartında oyuncu sayısı yok');
    await tester.tap(find.text('Panel Oyunu 2'));
    expect(opened?.id, 'g3');
    await tester.tap(find.text('Panel Oyunu 1'));
    expect(opened?.id, 'g2');
    await tester.tap(find.text('Gece Ludo'));
    expect(joined?.id, 'r1');
    await tester.tap(find.text('Oda aç'));
    expect(friends, 1);
  });

  testWidgets('canlı oda yokken ilk masayı kurma çağrısı', (tester) async {
    await _pump(tester, const GcHomeView(user: null, coins: '0', games: [ludo]));
    expect(find.text('Şu an oyun oynanan oda yok'), findsOneWidget);
    expect(find.text('Masa kur'), findsOneWidget);
  });

  testWidgets('ayrıntı: mod kartları, giriş seçimi, havuz satırı ve düğme metni', (tester) async {
    String? mode;
    String? entry;
    var played = 0;
    await _pump(
      tester,
      GcDetailView(game: sample, mode: 'lobby', entry: '500', coins: '9000', onMode: (m) => mode = m, onEntry: (e) => entry = e, onPlay: () => played++),
    );
    expect(find.text('Eşleşme'), findsOneWidget);
    expect(find.text('Tek kişi'), findsOneWidget);
    expect(find.textContaining('1.260'), findsOneWidget, reason: '500×4, %10 pay, birinciye %70');
    expect(find.text('500 Coin ile oyna'), findsOneWidget);
    await tester.tap(find.text('Tek kişi'));
    expect(mode, 'solo');
    await tester.tap(find.text('100'));
    expect(entry, '100');
    await tester.tap(find.text('500 Coin ile oyna'));
    expect(played, 1);
  });

  test('oyna düğmesi metni', () {
    expect(GcDetailView.modesOf(ludo), ['room']);
    expect(GcDetailView.modesOf(sample), ['lobby', 'solo']);
    expect(GcDetailView.playLabel(ludo, 'room', null), 'Odanda masa kur');
    expect(GcDetailView.playLabel(sample, 'solo', null), 'Tek kişi oyna');
  });

  test('masasız oyun: masa ve mod seçimi yok, ana ekrandan doğrudan açılır', () {
    for (final g in [panel1, panel2]) {
      expect(g.canDirect, isTrue);
      expect(g.canRoom || g.canLobby || g.canSolo, isFalse);
      expect(g.startableOutsideRoom, isTrue);
    }
    expect(ludo.canDirect, isFalse);
    final s = GcSession.fromJson({'id': 's1', 'mode': 'solo', 'status': 'playing', 'economy': 'pool', 'direct': true});
    expect(s.direct, isTrue);
  });

  test('sağlayıcı sonuçlu oyun: harcama aralığı katalogdan okunur; ücretli sayılır', () {
    final w = GcGame.fromJson({
      'id': 'w1', 'slug': 'w', 'title': 'W', 'providerKind': 'external', 'playModes': ['direct'], 'economy': 'outcome',
      'spendRange': {'min': '10', 'max': '500'},
    });
    expect(w.outcome, isTrue);
    expect(w.paid, isTrue);
    expect(w.spendMin, '10');
    expect(w.spendMax, '500');
    expect(panel1.outcome, isFalse);
    expect(GcGame.fromJson({'id': 'x', 'slug': 'x', 'title': 'X'}).spendMin, '');
  });

  testWidgets('sağlayıcı sonuçlu oyun: açılıştan önce açık onay; vazgeçince hiçbir istek gitmez', (tester) async {
    const w = GcGame(id: 'w1', slug: 'w', title: 'W', providerKind: 'external', playModes: ['direct'], economy: 'outcome', spendMin: '10', spendMax: '500');
    await _pump(tester, Builder(builder: (c) => TextButton(onPressed: () => openGcDirect(c, w, inRoom: false), child: const Text('aç'))));
    await tester.tap(find.text('aç'));
    await tester.pumpAndSettle();
    expect(find.textContaining('her tur Coin bakiyenden harcanır'), findsOneWidget);
    expect(find.textContaining('10–500'), findsOneWidget);
    await tester.tap(find.text('Vazgeç'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
  });
}
