import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/game_center/gc_detail.dart';
import 'package:tr_live/game_center/gc_home.dart';
import 'package:tr_live/game_center/gc_lobby.dart';
import 'package:tr_live/game_center/gc_models.dart';
import 'support/secure_root.dart';

// Sunucunun 2.175 oturum görünümüne benzer ham JSON (alan adları sessionView ile aynı).
Map<String, dynamic> _json({
  String status = 'waiting',
  String economy = 'free',
  String? startsAt,
  bool meJoined = true,
  bool meReady = false,
  bool meKicked = false,
  int rev = 3,
  bool guestReady = false,
}) =>
    {
      'id': 's1', 'mode': 'room', 'roomId': 'r1', 'hostId': 'u1', 'status': status, 'economy': economy, 'entryCoins': '100', 'pool': '200',
      'minPlayers': 2, 'maxPlayers': 4, 'rev': rev, 'startsAt': startsAt, 'serverTime': '2026-01-01T10:00:00.000Z',
      'readyCount': guestReady ? 2 : 1, 'allReady': guestReady, 'pendingInvites': 1,
      'game': {'id': 'g1', 'title': 'Ludo', 'engine': 'ludo', 'providerKind': 'internal_room'},
      'capabilities': {'adapter': 'internal_room', 'table': true, 'ready': true, 'countdown': true, 'invite': true, 'kick': true, 'spectate': true},
      'players': [
        {'user': {'id': 'u1', 'displayName': 'Aziz'}, 'seat': 0, 'ready': true, 'host': true},
        {'user': {'id': 'u2', 'displayName': 'Velat'}, 'seat': 1, 'ready': guestReady, 'host': false},
      ],
      'me': {'joined': meJoined, 'ready': meReady, 'kicked': meKicked},
    };

GcSession _s({String status = 'waiting', String? startsAt, bool meJoined = true, bool meReady = false, bool meKicked = false, int rev = 3, bool guestReady = false, String economy = 'free'}) =>
    GcSession.fromJson(_json(status: status, startsAt: startsAt, meJoined: meJoined, meReady: meReady, meKicked: meKicked, rev: rev, guestReady: guestReady, economy: economy));

Future<void> _pump(WidgetTester tester, Widget w) async {
  tester.view.physicalSize = const Size(390, 1600) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: Scaffold(body: SingleChildScrollView(child: w))));
  await tester.pump();
}

void main() {
  group('model: yeni alanlar ve eski sunucu uyumu', () {
    test('2.175 oturum görünümü ayrıştırılır', () {
      final s = _s(startsAt: '2026-01-01T10:00:03.000Z');
      expect(s.rev, 3);
      expect(s.caps.ready && s.caps.kick && s.caps.invite && s.caps.countdown, isTrue);
      expect(s.countingDown, isTrue);
      expect(s.players.first.host, isTrue);
      expect(s.players.first.ready, isTrue);
      expect(s.pendingInvites, 1);
      expect(s.readyCount, 1);
    });

    test('eski sunucu (rev/capabilities/startsAt yok): eski davranış, düğmeler kapalı', () {
      final s = GcSession.fromJson({'id': 's1', 'mode': 'room', 'hostId': 'u1', 'status': 'waiting', 'minPlayers': 2, 'maxPlayers': 4, 'me': {'joined': true}});
      expect(s.rev, 0);
      expect(s.caps.ready, isFalse);
      expect(s.countingDown, isFalse);
      final a = GcLobbyActions.of(s, 'u2');
      expect(a.ready || a.kick || a.invite, isFalse);
      expect(a.leave, isTrue);
    });

    test('oyun kartı bakım alanları', () {
      final g = GcGame.fromJson({'id': 'g1', 'slug': 'ludo', 'title': 'Ludo', 'playModes': ['room'], 'maintenance': true, 'maintenanceNote': 'Yarın açılır'});
      expect(g.maintenance, isTrue);
      expect(g.maintenanceNote, 'Yarın açılır');
      final old = GcGame.fromJson({'id': 'g1', 'slug': 'ludo', 'title': 'Ludo', 'playModes': ['room']});
      expect(old.maintenance, isFalse);
    });
  });

  group('sürüm sırası ve geri sayım', () {
    test('eski sürüm yeni durumu ezmez; başka oturum ya da sürümsüz yanıt kabul edilir', () {
      final cur = _s(rev: 5);
      expect(gcIsNewer(cur, _s(rev: 4)), isFalse);
      expect(gcIsNewer(cur, _s(rev: 5)), isTrue);
      expect(gcIsNewer(cur, _s(rev: 6)), isTrue);
      expect(gcIsNewer(cur, _s(rev: 0)), isTrue);
      expect(gcIsNewer(null, _s(rev: 1)), isTrue);
    });

    test('kalan süre sunucu saatine göre (cihaz saati 1 dk ileri olsa da)', () {
      final s = _s(startsAt: '2026-01-01T10:00:03.000Z');
      final deviceNow = DateTime.utc(2026, 1, 1, 10, 1, 0); // cihaz 60 sn ileri
      final off = gcClockOffset(s, deviceNow);
      expect(off, const Duration(seconds: -60));
      expect(gcCountdownLeft(s, deviceNow, off), 3);
      expect(gcCountdownLeft(s, deviceNow.add(const Duration(milliseconds: 2100)), off), 1);
      expect(gcCountdownLeft(s, deviceNow.add(const Duration(seconds: 5)), off), 0);
      expect(gcCountdownLeft(_s(), deviceNow, off), isNull);
    });
  });

  group('kime hangi düğme (GcLobbyActions)', () {
    test('masa sahibi: başlat (hazır olmayan var → onaylı), davet, çıkar; hazır düğmesi yok', () {
      final a = GcLobbyActions.of(_s(), 'u1');
      expect(a.start, isTrue);
      expect(a.startNeedsConfirm, isTrue);
      expect(a.invite && a.kick && a.leave, isTrue);
      expect(a.ready || a.unready || a.join, isFalse);
      expect(GcLobbyActions.of(_s(guestReady: true), 'u1').startNeedsConfirm, isFalse);
    });

    test('misafir: hazırım / hazır değilim; başlatamaz, çıkaramaz', () {
      final a = GcLobbyActions.of(_s(), 'u2');
      expect(a.ready, isTrue);
      expect(a.unready || a.start || a.kick, isFalse);
      final b = GcLobbyActions.of(_s(meReady: true), 'u2');
      expect(b.unready, isTrue);
      expect(b.ready, isFalse);
    });

    test('geri sayımda: yalnız masa sahibi durdurur; kimse katılamaz, hazır değiştiremez, davet edemez', () {
      final s = _s(startsAt: '2026-01-01T10:00:03.000Z');
      final host = GcLobbyActions.of(s, 'u1');
      expect(host.cancelCountdown, isTrue);
      expect(host.start || host.invite || host.kick, isFalse);
      final guest = GcLobbyActions.of(s, 'u2');
      expect(guest.cancelCountdown || guest.ready || guest.unready, isFalse);
      expect(GcLobbyActions.of(_s(startsAt: '2026-01-01T10:00:03.000Z', meJoined: false), 'u3').join, isFalse);
    });

    test('çıkarılan kullanıcı yeniden katılamaz', () {
      expect(GcLobbyActions.of(_s(meJoined: false, meKicked: true), 'u3').join, isFalse);
      expect(GcLobbyActions.of(_s(meJoined: false), 'u3').join, isTrue);
    });

    test('oyun sürerken: oyuncu açar, oda oyununda izleyici izler', () {
      expect(GcLobbyActions.of(_s(status: 'playing'), 'u2').openGame, isTrue);
      expect(GcLobbyActions.of(_s(status: 'playing', meJoined: false), 'u3').openGame, isTrue);
      expect(GcLobbyActions.of(_s(status: 'playing'), 'u2').leave, isFalse);
    });
  });

  group('lobi ekranı', () {
    testWidgets('masa sahibi görünümü: taç, hazır rozetleri, başlat (onaylı), çıkar düğmesi yalnız misafirde', (tester) async {
      var started = 0;
      GcPlayer? kicked;
      await _pump(tester, GcLobbyView(session: _s(), meId: 'u1', onStart: () => started++, onKick: (p) => kicked = p, onInvite: () {}, onLeave: () {}));
      expect(find.text('Ludo'), findsOneWidget);
      expect(find.text('Oyuncular bekleniyor (2/4) · Hazır 1/2'), findsOneWidget);
      expect(find.text('Sen'), findsOneWidget);
      expect(find.text('Velat'), findsOneWidget);
      expect(find.text('Masa sahibi'), findsOneWidget);
      expect(find.text('Bekliyor'), findsOneWidget);
      expect(find.byTooltip('Masadan çıkar'), findsOneWidget, reason: 'yalnız misafirin koltuğunda; kendi koltuğunda yok');
      expect(find.text('Hazırım'), findsNothing);
      await tester.tap(find.text('Başlat (1/2 hazır)'));
      expect(started, 1);
      await tester.tap(find.byTooltip('Masadan çıkar'));
      expect(kicked?.userId, 'u2');
      expect(find.text('Masayı kapat'), findsOneWidget);
      expect(find.text('Davet et'), findsWidgets);
    });

    testWidgets('misafir görünümü: hazırım; başlat ve çıkar yok', (tester) async {
      bool? ready;
      await _pump(tester, GcLobbyView(session: _s(), meId: 'u2', onReady: (v) => ready = v, onKick: (_) {}, onStart: () {}));
      expect(find.byTooltip('Masadan çıkar'), findsNothing);
      expect(find.textContaining('Başlat'), findsNothing);
      await tester.tap(find.text('Hazırım'));
      expect(ready, isTrue);
      expect(find.text('Masadan çık'), findsOneWidget);
    });

    testWidgets('geri sayım rozeti: sayı ve masa sahibine durdur düğmesi', (tester) async {
      var cancelled = 0;
      await _pump(
        tester,
        GcLobbyView(session: _s(startsAt: '2026-01-01T10:00:03.000Z'), meId: 'u1', countdownLeft: 3, onCancelCountdown: () => cancelled++),
      );
      expect(find.text('3'), findsOneWidget);
      await tester.tap(find.text('Geri sayımı durdur'));
      expect(cancelled, 1);
      expect(find.textContaining('Başlat'), findsNothing);
    });

    testWidgets('animasyon azaltılmışsa geri sayım animasyonsuz çizilir', (tester) async {
      await tester.pumpWidget(const MediaQuery(data: MediaQueryData(disableAnimations: true), child: MaterialApp(builder: secureAssetsBuilder, home: Scaffold(body: GcCountdown(seconds: 2)))));
      expect(find.text('2'), findsOneWidget);
      expect(find.byType(AnimatedSwitcher), findsNothing);
    });

    testWidgets('çıkarılan kullanıcıya bilgi; katıl düğmesi yok', (tester) async {
      await _pump(tester, GcLobbyView(session: _s(meJoined: false, meKicked: true), meId: 'u3', onJoin: () {}));
      expect(find.text('Masa sahibi seni bu masadan çıkardı.'), findsOneWidget);
      expect(find.text('Katıl'), findsNothing);
    });

    testWidgets('sonuç: sunucunun sıralaması ve ödülleri', (tester) async {
      final j = _json(status: 'finished', economy: 'pool');
      (j['players'] as List)[0]['rank'] = 2;
      (j['players'] as List)[1]['rank'] = 1;
      j['result'] = {
        'payouts': [
          {'userId': 'u2', 'rank': 1, 'amount': '180'},
        ],
      };
      await _pump(tester, GcLobbyView(session: GcSession.fromJson(j), meId: 'u1'));
      expect(find.text('Velat'), findsOneWidget);
      expect(find.text('Aziz (Sen)'), findsOneWidget);
      expect(find.text('+180 Coin'), findsOneWidget);
      expect(find.text('#2'), findsOneWidget);
    });
  });

  group('davet', () {
    test('gerçek zamanlı olay: yeni sunucu davet kimliği verir, eski sunucu vermez', () {
      final e = {
        'type': 'gc_invite',
        'from': {'displayName': 'Aziz'},
        'session': _json(),
        'invite': {'id': 'i1', 'expiresAt': '2026-01-01T10:05:00.000Z'},
      };
      final inv = GcInvite.fromEvent(e)!;
      expect(inv.id, 'i1');
      expect(inv.fromName, 'Aziz');
      expect(inv.session.gameTitle, 'Ludo');
      expect(inv.expired(DateTime.utc(2026, 1, 1, 10, 4)), isFalse);
      expect(inv.expired(DateTime.utc(2026, 1, 1, 10, 5)), isTrue);
      expect(GcInvite.fromEvent({'type': 'gc_invite', 'from': {'displayName': 'Aziz'}, 'session': _json()}), isNull);
    });

    testWidgets('davet kartı: metin, giriş ücreti, Katıl / Reddet', (tester) async {
      var acc = 0, dec = 0;
      final inv = GcInvite(id: 'i1', fromName: 'Aziz', session: _s(economy: 'pool'));
      await _pump(tester, GcInviteCard(invite: inv, onAccept: () => acc++, onDecline: () => dec++));
      expect(find.text('Aziz seni Ludo masasına davet etti'), findsOneWidget);
      expect(find.text('2/4 oyuncu · giriş 100 Coin'), findsOneWidget);
      await tester.tap(find.text('Katıl'));
      await tester.tap(find.text('Reddet'));
      expect((acc, dec), (1, 1));
    });
  });

  group('bakım modu', () {
    const g = GcGame(id: 'g1', slug: 'ludo', title: 'Ludo', engine: 'ludo', providerKind: 'internal_room', playModes: ['room'], minPlayers: 2, maxPlayers: 4, maintenance: true);

    testWidgets('kartta "Bakımda", "Oyna" yok', (tester) async {
      await tester.pumpWidget(const MaterialApp(builder: secureAssetsBuilder, home: Scaffold(body: SizedBox(width: 180, height: 240, child: GcCoverCard(game: g)))));
      expect(find.text('Bakımda'), findsOneWidget);
      expect(find.text('Oyna'), findsNothing);
    });

    testWidgets('ayrıntıda not ve oynanamaz düğme', (tester) async {
      var played = 0;
      tester.view.physicalSize = const Size(390, 2000) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: Scaffold(body: GcDetailView(game: g, mode: 'room', onPlay: () => played++))));
      expect(find.textContaining('kısa bir bakımda'), findsOneWidget);
      await tester.tap(find.text('Bakımda'));
      expect(played, 0);
    });
  });
}
