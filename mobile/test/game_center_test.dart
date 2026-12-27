import 'dart:math';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/game_center/gc_api.dart';
import 'package:tr_live/game_center/gc_models.dart';
import 'package:tr_live/services/api.dart' show ApiException;

void main() {
  group('GcOriginPolicy: oyun penceresi yalnız izinli kökenlere gider', () {
    const allowed = ['https://games.example.com', 'https://cdn.example.com:8443/'];

    test('izinli köken (yol ve parça serbest)', () {
      expect(GcOriginPolicy.allows('https://games.example.com/ludo/index.html#c=abc', allowed), isTrue);
      expect(GcOriginPolicy.allows('https://GAMES.example.com/x', allowed), isTrue, reason: 'ana makine büyük/küçük harf duyarsız');
      expect(GcOriginPolicy.allows('https://cdn.example.com:8443/a.js', allowed), isTrue, reason: 'sondaki / izin listesinde yok sayılır');
    });

    test('başka şema, başka ana makine, başka port, alt alan ve benzer ad reddedilir', () {
      expect(GcOriginPolicy.allows('http://games.example.com/', allowed), isFalse);
      expect(GcOriginPolicy.allows('https://evil.example.com/', allowed), isFalse);
      expect(GcOriginPolicy.allows('https://games.example.com:444/', allowed), isFalse);
      expect(GcOriginPolicy.allows('https://a.games.example.com/', allowed), isFalse);
      expect(GcOriginPolicy.allows('https://games.example.com.evil.io/', allowed), isFalse);
      expect(GcOriginPolicy.allows('https://cdn.example.com/', allowed), isFalse, reason: 'port farklı (443 ≠ 8443)');
      expect(GcOriginPolicy.allows('javascript:alert(1)', allowed), isFalse);
      expect(GcOriginPolicy.allows('file:///etc/passwd', allowed), isFalse);
      expect(GcOriginPolicy.allows('intent://scan#Intent;end', allowed), isFalse);
      expect(GcOriginPolicy.allows('data:text/html,<b>x</b>', allowed), isFalse);
    });

    test('boş izin listesi hiçbir adresi açmaz; about:blank çerçeve için serbest', () {
      expect(GcOriginPolicy.allows('https://games.example.com/', const []), isFalse);
      expect(GcOriginPolicy.allows('about:blank', const []), isTrue);
      expect(GcOriginPolicy.allows('about:srcdoc', allowed), isFalse);
    });

    test('originOf', () {
      expect(GcOriginPolicy.originOf('https://A.b.com:8080/x?y#z'), 'https://a.b.com:8080');
      expect(GcOriginPolicy.originOf('https://a.b.com/x'), 'https://a.b.com');
      expect(GcOriginPolicy.originOf('not a url'), isNull);
    });
  });

  group('GcBridge: köprü yalnız izinli mesajları ve doğru nonce\'u kabul eder', () {
    test('nonce 24 karakter, harf/rakam, her açılışta farklı', () {
      final a = GcBridge.newNonce();
      final b = GcBridge.newNonce();
      expect(a, hasLength(24));
      expect(RegExp(r'^[A-Za-z0-9]{24}$').hasMatch(a), isTrue);
      expect(a, isNot(b));
      expect(GcBridge.newNonce(Random(1)), GcBridge.newNonce(Random(1)), reason: 'aynı tohum aynı sonuç (test edilebilir)');
    });

    test('nonce adresin # parçasına eklenir (sunucuya gitmez)', () {
      expect(GcBridge.withNonce('https://g.example.com/p#c=CODE', 'N1'), 'https://g.example.com/p#c=CODE&n=N1');
      expect(GcBridge.withNonce('https://g.example.com/p', 'N1'), 'https://g.example.com/p#n=N1');
      final u = Uri.parse(GcBridge.withNonce('https://g.example.com/p?x=1#c=CODE', 'N1'));
      expect(u.query, 'x=1', reason: 'sorgu dizesine kod/nonce yazılmaz');
    });

    test('accept: tür izinli ve nonce eşleşiyorsa türü döner', () {
      for (final t in GcBridge.allowed) {
        expect(GcBridge.accept({'type': t, 'nonce': 'N'}, 'N'), t);
      }
    });

    test('accept: yanlış/eksik nonce, bilinmeyen tür, Coin/oturum isteği, boş mesaj reddedilir', () {
      expect(GcBridge.accept({'type': 'ready', 'nonce': 'X'}, 'N'), isNull);
      expect(GcBridge.accept({'type': 'ready'}, 'N'), isNull);
      for (final t in ['spend', 'coins', 'token', 'getSession', 'navigate', 'eval', 'mic', 'camera']) {
        expect(GcBridge.accept({'type': t, 'nonce': 'N'}, 'N'), isNull, reason: t);
      }
      expect(GcBridge.accept(null, 'N'), isNull);
      expect(GcBridge.accept({}, 'N'), isNull);
    });
  });

  group('Coin gösterimi ve ödül tahmini', () {
    test('gcCoins binlik ayırıcı', () {
      expect(gcCoins('0'), '0');
      expect(gcCoins('999'), '999');
      expect(gcCoins('1000'), '1.000');
      expect(gcCoins('1500000'), '1.500.000');
      expect(gcCoins('-25000'), '-25.000');
    });

    test('gcTopPrize: havuz − platform payı, birincinin payı', () {
      const g = GcGame(id: 'g', slug: 's', title: 't', maxPlayers: 4, economy: 'pool', houseFeeBps: 1000, payoutBps: [7000, 3000]);
      // 4 × 100 = 400; %10 pay → 360; birinci %70 → 252
      expect(gcTopPrize(g, '100'), '252');
      expect(gcTopPrize(g, '100', 2), '126');
      expect(gcTopPrize(g, 'x'), '0');
      const free = GcGame(id: 'g', slug: 's', title: 't', maxPlayers: 2, payoutBps: []);
      expect(gcTopPrize(free, '50'), '100');
    });
  });

  group('model ayrıştırma', () {
    test('GcGame: sunucu kataloğundan, eksik alanlara güvenli varsayılan', () {
      final g = GcGame.fromJson({
        'id': 'a1', 'slug': 'ludo', 'title': 'Ludo', 'providerKind': 'internal_room', 'playModes': ['room'],
        'minPlayers': 2, 'maxPlayers': '4', 'economy': 'pool', 'entryOptions': [100, '500'], 'payoutBps': [10000], 'favorite': true,
      });
      expect(g.isRoomEngine, isTrue);
      expect(g.canRoom && !g.canLobby && !g.canSolo, isTrue);
      expect(g.startableOutsideRoom, isFalse);
      expect(g.maxPlayers, 4);
      expect(g.entryOptions, ['100', '500']);
      expect(g.paid, isTrue);
      expect(g.favorite, isTrue);
      final m = GcGame.fromJson({'id': 'b', 'title': 'X'});
      expect(m.economy, 'free');
      expect(m.paid, isFalse);
      expect(m.providerKind, 'internal_html5');
      expect(m.playModes, isEmpty);
    });

    test('GcSession: oyuncular, durum, doğrulanmış ödüller', () {
      final s = GcSession.fromJson({
        'id': 's1', 'mode': 'lobby', 'hostId': 'u1', 'status': 'finished', 'economy': 'pool', 'entryCoins': '100', 'pool': '200',
        'minPlayers': 2, 'maxPlayers': 2,
        'game': {'id': 'g1', 'title': 'Domino', 'providerKind': 'external'},
        'players': [
          {'user': {'id': 'u1', 'displayName': 'Ali'}, 'seat': 0, 'rank': 1, 'payout': '180'},
          {'user': {'id': 'u2', 'displayName': 'Ayşe'}, 'seat': 1, 'rank': 2, 'payout': '0'},
          'bozuk',
        ],
        'result': {
          'payouts': [
            {'userId': 'u1', 'rank': 1, 'amount': '180', 'user': {'displayName': 'Ali'}},
          ],
        },
        'me': {'joined': true},
      });
      expect(s.players, hasLength(2), reason: 'bozuk oyuncu satırı atlanır');
      expect(s.gameTitle, 'Domino');
      expect(s.open, isFalse);
      expect(s.joined, isTrue);
      expect(s.isHost('u1'), isTrue);
      expect(s.isHost(null), isFalse);
      expect(s.full, isTrue);
      expect(s.canStart, isFalse);
      expect(s.payouts.single.amount, '180');
      expect(s.payouts.single.name, 'Ali');
    });

    test('GcSession: bekleyen lobi başlatılabilir; sonuçsuz oturumda ödül yok', () {
      final s = GcSession.fromJson({'id': 's', 'status': 'waiting', 'minPlayers': 2, 'maxPlayers': 4, 'players': [
        {'user': {'id': 'a'}}, {'user': {'id': 'b'}},
      ]});
      expect(s.open, isTrue);
      expect(s.canStart, isTrue);
      expect(s.full, isFalse);
      expect(s.payouts, isEmpty);
      expect(s.joined, isFalse);
    });

    test('GcLaunch: oda oyunu motor bilgisi, HTML5 adres ve izinli kökenler', () {
      final r = GcLaunch.fromJson({'kind': 'room', 'engine': 'ludo', 'engineRef': 'e1'});
      expect(r.kind, 'room');
      expect(r.engine, 'ludo');
      final w = GcLaunch.fromJson({'url': 'https://g.example.com/#c=1', 'allowedOrigins': ['https://g.example.com'], 'orientation': 'landscape'});
      expect(w.kind, 'webview');
      expect(GcOriginPolicy.allows(w.url, w.allowedOrigins), isTrue);
      expect(w.orientation, 'landscape');
    });
  });

  group('ana ekran: canlı oyun odaları', () {
    test('ayrıştırma, oynayan sayısı (oda oyunu motor türüne, diğerleri oyuna göre), kapak', () {
      final l = GcLive.fromJson({
        'rooms': [
          {'id': 'r1', 'name': 'Oda', 'locked': true, 'owner': {'displayName': 'A'}, 'memberCount': 7, 'game': {'engine': 'tek', 'status': 'waiting', 'players': 3, 'maxPlayers': 9}},
          {'id': 'r2', 'name': 'Dolu', 'game': {'engine': 'ludo', 'status': 'waiting', 'players': 4, 'maxPlayers': 4}},
          'bozuk',
        ],
        'playing': {'byEngine': {'ludo': 5, 'tek': '2'}, 'byGame': {'g3': 4}},
      });
      expect(l.rooms.length, 2);
      final r = l.rooms.first;
      expect([r.id, r.locked, r.memberCount, r.engine, r.players, r.maxPlayers, r.waiting, r.hasSeat], ['r1', true, 7, 'tek', 3, 9, true, true]);
      expect(l.rooms[1].hasSeat, isFalse, reason: 'dolu masa: izle');
      const ludo = GcGame(id: 'g1', slug: 'ludo', title: 'Ludo', engine: 'ludo', providerKind: 'internal_room');
      const html = GcGame(id: 'g3', slug: 'panel-oyunu', title: 'Panel Oyunu', engine: 'panel-oyunu', providerKind: 'external');
      const tek = GcGame(id: 'g2', slug: 'tek', title: 'TEK', engine: 'tek', providerKind: 'internal_room');
      expect([l.playing(ludo), l.playing(tek), l.playing(html)], [5, 2, 4]);
      expect(const GcLive().playing(ludo), 0);
      expect(gcCoverAsset('ludo'), 'assets/images/gc_cover_ludo.webp');
      expect(gcCoverAsset('panel-oyunu'), isNull);
    });
  });

  group('GcApi.accessLost: erişim kararı sunucuda; uygulama yalnız liste önbelleğini boşaltır', () {
    test('erişim reddi (game_access) ve bulunamadı (404) erişim kaybıdır', () {
      expect(GcApi.accessLost(ApiException('Bu oyun sana açık değil.', 403, 'game_access')), isTrue);
      expect(GcApi.accessLost(ApiException('Oyun bulunamadı ya da şu an açık değil.', 404)), isTrue);
    });
    test('diğer hatalar (bakiye, bakım, ağ) erişim kaybı sayılmaz', () {
      expect(GcApi.accessLost(ApiException('Yetersiz bakiye.', 402)), isFalse);
      expect(GcApi.accessLost(ApiException('Bakımda.', 409, 'maintenance')), isFalse);
      expect(GcApi.accessLost(ApiException('Sunucuya ulaşılamadı.')), isFalse);
      expect(GcApi.accessLost(StateError('x')), isFalse);
    });
  });
}
