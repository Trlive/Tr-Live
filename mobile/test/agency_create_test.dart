// Ajans Kur: sözleşme sonuna kadar okunmadan form açılmaz; form doğru bilgiyle gönderilir; metin değiştiyse yeniden okutulur.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/agency_create_screen.dart';
import 'package:tr_live/screens/contract_screen.dart';
import 'package:tr_live/screens/verify_screens.dart';
import 'package:tr_live/services/api.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

final _sha1 = 'a' * 64;
final _sha2 = 'b' * 64;
final _long = List.filled(80, 'Uzun sözleşme satırı.').join('\n\n');

Map<String, dynamic> _info({bool phone = false, String? mode, Map? application}) => {
      'mode': mode ?? 'auto',
      'canCreate': mode != 'off' && application == null,
      'phoneRequired': phone,
      'owned': null,
      'application': application,
      'welcomePacks': 20,
      'nameMin': 2,
      'nameMax': 10,
      'countryCode': 'TR',
      'email': 'ben@example.com',
    };

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  Future<void> open(WidgetTester t) async {
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: Builder(builder: (c) => TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute<void>(builder: (_) => const AgencyCreateScreen())), child: const Text('aç')))));
    await t.tap(find.text('aç'));
    await t.pumpAndSettle();
  }

  GoldPill pill(WidgetTester t, String label) => t.widget<GoldPill>(find.widgetWithText(GoldPill, label));

  Future<void> read(WidgetTester t) async {
    expect(pill(t, 'Şartları kabul edin').onTap, isNull, reason: 'metin sonuna kadar okunmadı');
    await t.drag(find.textContaining('Uzun sözleşme', findRichText: true).first, const Offset(0, -20000));
    await t.pumpAndSettle();
    expect(pill(t, 'Şartları kabul edin').onTap, isNotNull);
    await t.tap(find.text('Şartları kabul edin'));
    await t.pumpAndSettle();
  }

  /// Gönderim cihaz bilgisini toplar (telefon kanalları): gerçek zaman + test saati sırayla ilerletilir.
  Future<void> until(WidgetTester t, bool Function() done) async {
    for (var i = 0; i < 60 && !done(); i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('okunup kabul edilen sözleşmenin özetiyle ajans kurulur', (t) async {
    final sent = <Map<String, dynamic>>[];
    Api.client = MockClient((r) async {
      if (r.url.path == '/api/agencies/create-info') return _json(_info());
      if (r.url.path == '/api/contracts/agency') return _json({'kind': 'agency', 'title': 'Sözleşme', 'version': '27.1', 'text': _long, 'sha256': _sha1});
      if (r.method == 'POST' && r.url.path == '/api/agencies') {
        sent.add(jsonDecode(r.body) as Map<String, dynamic>);
        return _json({'ok': true, 'agency': {'id': 'x', 'name': 'Yıldız', 'agencyCode': '12345678', 'inviteCode': 'ABC234'}}, 201);
      }
      return _json({'user': {'id': 'u1'}});
    });
    await open(t);
    expect(find.textContaining('20 adet Hoş Geldiniz Paketi', findRichText: true), findsOneWidget);
    await t.tap(find.text('Ajans Oluştur')); // kutu işaretli değil: önce sözleşme açılır
    await t.pumpAndSettle();
    await read(t);
    expect(find.text('Bir Türkiye ajansı oluşturuyorsunuz.'), findsOneWidget);
    expect(pill(t, 'Onayla').onTap, isNull, reason: 'ad yazılmadı');
    expect(find.text('ben@example.com'), findsOneWidget);
    await t.enterText(find.byType(TextField).at(0), 'Yıldız');
    await t.pump();
    expect(find.text('6/10'), findsOneWidget);
    await t.enterText(find.byType(TextField).at(2), 'abc234');
    await t.pump();
    await t.ensureVisible(find.text('Onayla'));
    await t.pumpAndSettle();
    await t.tap(find.text('Onayla'));
    await until(t, () => find.textContaining('Ajansın kuruldu').evaluate().isNotEmpty);
    expect(sent.single, containsPair('contractSha', _sha1));
    expect(sent.single, containsPair('name', 'Yıldız'));
    expect(sent.single, containsPair('email', 'ben@example.com'));
    expect(sent.single, containsPair('countryCode', 'TR'));
    expect(sent.single, containsPair('inviteCode', 'abc234'));
    expect(find.text('12345678'), findsOneWidget);
    expect(find.text('ABC234'), findsOneWidget);
  });

  testWidgets('sözleşme arada değiştiyse yeni metin yeniden okutulur', (t) async {
    var version = 1;
    Api.client = MockClient((r) async {
      if (r.url.path == '/api/agencies/create-info') return _json(_info());
      if (r.url.path == '/api/contracts/agency') return _json({'kind': 'agency', 'title': 'Sözleşme $version', 'version': '$version', 'text': _long, 'sha256': version == 1 ? _sha1 : _sha2});
      if (r.method == 'POST' && r.url.path == '/api/agencies') return _json({'message': 'Sözleşme metni güncellendi.', 'code': 'contract_changed'}, 409);
      return _json({'user': {'id': 'u1'}});
    });
    await open(t);
    await t.tap(find.text('Ajans Oluştur'));
    await t.pumpAndSettle();
    await read(t);
    await t.enterText(find.byType(TextField).at(0), 'Yıldız');
    await t.pump();
    version = 2;
    await t.ensureVisible(find.text('Onayla'));
    await t.pumpAndSettle();
    await t.tap(find.text('Onayla'));
    await until(t, () => find.text('Sözleşme 2').evaluate().isNotEmpty);
    await t.pumpAndSettle();
    expect(find.text('Sözleşme 2'), findsOneWidget);
    expect(pill(t, 'Şartları kabul edin').onTap, isNull);
  });

  testWidgets('telefonu doğrulanmamışsa önce telefon bağlama sayfası açılır, ajans isteği gitmez', (t) async {
    var posts = 0;
    Api.client = MockClient((r) async {
      if (r.url.path == '/api/agencies/create-info') return _json(_info(phone: true));
      if (r.url.path == '/api/contracts/agency') return _json({'kind': 'agency', 'title': 'Sözleşme', 'version': '1', 'text': _long, 'sha256': _sha1});
      if (r.method == 'POST') posts++;
      return _json({});
    });
    await open(t);
    await t.tap(find.text('Ajans Oluştur'));
    await t.pumpAndSettle();
    await read(t);
    await t.enterText(find.byType(TextField).at(0), 'Yıldız');
    await t.pump();
    await t.ensureVisible(find.text('Onayla'));
    await t.pumpAndSettle();
    await t.tap(find.text('Onayla'));
    await t.pumpAndSettle();
    expect(find.byType(PhoneEntryScreen), findsOneWidget);
    expect(posts, 0);
    // Hatalı numarayla ilerlemez.
    await t.enterText(find.byType(TextField), '123');
    await t.tap(find.byIcon(Icons.arrow_forward_rounded));
    await t.pumpAndSettle();
    expect(find.text('Telefon numarası geçersiz.'), findsOneWidget);
  });

  testWidgets('ajans kurma kapalıyken ve başvuru beklerken düğme yerine durum görünür', (t) async {
    var body = _info(mode: 'off');
    Api.client = MockClient((r) async => _json(r.url.path == '/api/agencies/create-info' ? body : {}));
    await open(t);
    expect(find.text('Ajans kurma şu an kapalı.'), findsOneWidget);
    expect(find.byType(GoldPill), findsNothing);
    await t.tap(find.byTooltip('Geri'));
    await t.pumpAndSettle();
    body = _info(application: {'id': 'b1', 'name': 'Yıldız', 'status': 'pending'});
    await t.tap(find.text('aç'));
    await t.pumpAndSettle();
    expect(find.textContaining('"Yıldız" başvurun inceleniyor'), findsOneWidget);
  });
}
