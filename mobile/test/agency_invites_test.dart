// Ajans Mesajı: davet mesaj listesine sohbet olarak düşer; davet kartlarının durumları; Kabul Et sözleşme onayıyla gider; telefonu
// doğrulanmamış kişi önce telefonunu bağlar.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/agency_invites_screen.dart';
import 'package:tr_live/screens/inbox_screens.dart';
import 'package:tr_live/services/api.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

Map<String, dynamic> _invite(String id, String state, String at) => {
      'id': id,
      'state': state,
      'createdAt': at,
      'transfer': false,
      'inviter': {'id': 'k', 'displayName': 'Davet Eden', 'publicId': '10000001'},
      'agency': {'id': 'a', 'name': 'Ajans $id', 'logoUrl': null, 'agencyCode': '12345678', 'hosts': 12},
    };

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  final posts = <(String, Map<String, dynamic>)>[];

  void server({required bool phone, List<Map<String, dynamic>>? invites}) {
    posts.clear();
    Api.client = MockClient((r) async {
      if (r.method == 'POST') {
        if (!r.url.path.endsWith('/respond')) return _json({}); // cihaz kanıtı hazırlığı
        posts.add((r.url.path, jsonDecode(r.body) as Map<String, dynamic>));
        return _json({'ok': true});
      }
      if (r.url.path == '/api/broadcaster/invites') {
        return _json({
          'phoneRequired': phone,
          'inviteDays': 7,
          'invites': invites ?? [_invite('yeni', 'pending', '2027-01-02T10:00:00Z'), _invite('eski', 'expired', '2026-12-20T10:00:00Z'), _invite('red', 'rejected', '2026-12-10T10:00:00Z')],
        });
      }
      return _json({'invites': []});
    });
  }

  Future<void> open(WidgetTester t) async {
    t.view.physicalSize = const Size(390, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: AgencyInvitesScreen()));
    await t.pumpAndSettle();
  }

  Future<void> until(WidgetTester t, bool Function() done) async {
    for (var i = 0; i < 60 && !done(); i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  group('mesaj listesi', () {
    Map<String, dynamic> conv(String id, String at) => {'peer': {'id': id, 'displayName': 'Kişi $id'}, 'lastMessage': 'merhaba $id', 'lastMessageAt': at, 'unread': 0};

    /// Mesajlar sayfasını açar: [chat] sunucunun "Ajans Mesajı" özeti, [convs] kişi sohbetleri (yeniden eskiye).
    Future<void> inbox(WidgetTester t, Map<String, dynamic>? chat, List<Map<String, dynamic>> convs, {int unread = 0}) async {
      server(phone: false);
      final base = Api.client;
      Api.client = MockClient((r) async => switch (r.url.path) {
            '/api/inbox-summary' => _json({'agency': unread, 'agencyChat': chat}),
            '/api/messages/conversations' => _json({'conversations': convs}),
            '/api/broadcaster/invites' => http.Response.fromStream(await base.send(http.Request(r.method, r.url))),
            _ => _json({}),
          });
      t.view.physicalSize = const Size(390, 1000);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      await t.pumpWidget(MaterialApp(key: UniqueKey(), home: const Scaffold(body: MessagesHome())));
      await t.pumpAndSettle();
    }

    double y(WidgetTester t, String s) => t.getTopLeft(find.text(s)).dy;

    testWidgets('bekleyen davet listenin başında, okunmamış sayısıyla; dokununca davet kartları açılır', (t) async {
      await inbox(t, {'role': 'host', 'state': 'pending', 'at': '2026-12-30T10:00:00Z', 'agency': 'Yıldız'}, [conv('a', '2027-01-02T10:00:00Z')], unread: 1);
      expect(find.text('Yıldız: Ajansa katılmaya davetlisiniz.'), findsOneWidget);
      expect(y(t, 'Ajans Mesajı'), lessThan(y(t, 'Kişi a')));
      expect(find.descendant(of: find.byType(Badge), matching: find.text('1')), findsOneWidget);
      await t.tap(find.text('Ajans Mesajı'));
      await t.pumpAndSettle();
      expect(find.byType(AgencyInvitesScreen), findsOneWidget);
      expect(find.text('Kabul Et'), findsOneWidget);
    });

    testWidgets('sonuçlanan davet kendi saatine göre durur; hiç sohbeti olmayan kişi de daveti görür; davet yoksa satır yok', (t) async {
      await inbox(t, {'role': 'host', 'state': 'expired', 'at': '2026-12-30T10:00:00Z', 'agency': 'Yıldız'}, [conv('a', '2027-01-02T10:00:00Z'), conv('b', '2026-12-28T10:00:00Z')]);
      expect(find.text('Yıldız · Süresi doldu'), findsOneWidget);
      expect(y(t, 'Kişi a') < y(t, 'Ajans Mesajı') && y(t, 'Ajans Mesajı') < y(t, 'Kişi b'), isTrue);
      await inbox(t, {'role': 'assistant', 'state': 'pending', 'at': '2026-12-30T10:00:00Z', 'agency': 'Yıldız'}, [], unread: 1);
      expect(find.text('Yıldız: Ajans asistanı olmaya davetlisiniz.'), findsOneWidget);
      expect(find.textContaining('Henüz mesajın yok'), findsNothing);
      await inbox(t, null, []);
      expect(find.text('Ajans Mesajı'), findsNothing);
      expect(find.textContaining('Henüz mesajın yok'), findsOneWidget);
    });
  });

  testWidgets('kartlar: bekleyen davette düğmeler, diğerlerinde durum; en yenisi en altta', (t) async {
    server(phone: false);
    await open(t);
    expect(find.text('Ajans Mesajı'), findsOneWidget);
    expect(find.text('Kabul Et'), findsOneWidget);
    expect(find.text('Süresi doldu'), findsOneWidget);
    expect(find.text('Reddedildi'), findsOneWidget);
    expect(find.text('《Yayıncı Kayıt Anlaşması》'), findsNWidgets(3));
    expect(t.getTopLeft(find.text('Ajans yeni')).dy, greaterThan(t.getTopLeft(find.text('Ajans eski')).dy));
  });

  testWidgets('bağlantı yayıncı sözleşmesini açar, ajansınkini değil', (t) async {
    server(phone: false);
    final base = Api.client;
    final asked = <String>[];
    Api.client = MockClient((r) async {
      if (!r.url.path.startsWith('/api/contracts/')) return http.Response.fromStream(await base.send(http.Request(r.method, r.url)));
      asked.add(r.url.path);
      return _json({'kind': 'broadcaster', 'title': 'Canlı Yayıncı Katılım Hizmet Sözleşmesi', 'version': '1', 'text': 'Metin', 'sha256': 'b' * 64});
    });
    await open(t);
    await t.tap(find.text('《Yayıncı Kayıt Anlaşması》').last);
    await t.pumpAndSettle();
    expect(asked, ['/api/contracts/broadcaster']);
    expect(find.text('Canlı Yayıncı Katılım Hizmet Sözleşmesi'), findsOneWidget);
    expect(find.text('Şartları kabul edin'), findsNothing, reason: 'kabul, davetteki Kabul Et iledir');
  });

  testWidgets('Kabul Et sözleşme onayıyla gönderilir', (t) async {
    server(phone: false);
    await open(t);
    await t.tap(find.text('Kabul Et'));
    await until(t, () => posts.isNotEmpty);
    expect(posts.single.$1, '/api/agency-requests/yeni/respond');
    expect(posts.single.$2, allOf(containsPair('accept', true), containsPair('contract', true)));
    await t.pump(const Duration(seconds: 8));
  });

  testWidgets('telefonu doğrulanmamışsa İpuçları penceresi çıkar, davet yanıtı gitmez', (t) async {
    server(phone: true);
    await open(t);
    await t.tap(find.text('Kabul Et'));
    await t.pumpAndSettle();
    expect(find.text('İpuçları'), findsOneWidget);
    await t.tap(find.text('İPTAL ET'));
    await t.pumpAndSettle();
    expect(posts, isEmpty);
    // Reddetmek için telefon gerekmez.
    await t.tap(find.text('Reddet'));
    await until(t, () => posts.isNotEmpty);
    expect(posts.single.$2, {'accept': false});
    await t.pump(const Duration(seconds: 8));
  });
}
