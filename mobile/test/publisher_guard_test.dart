// Yayıncı güvenliği penceresi: sunucunun kararı açık anlatılır, yeni telefon doğrulanır, itiraz gider; başka hata eskisi gibi görünür.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/publisher_guard.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/device_info.dart';
import 'package:tr_live/services/session.dart';
import 'package:tr_live/widgets/common.dart';

const _taken = 'Bu cihaz daha önce bir yayıncı hesabıyla eşleştirilmiştir. Farklı bir hesapla yeni yayıncı başvurusu yapılamaz.';
const _newPhone = 'Yeni cihazınızı yayıncı hesabınıza güvenli biçimde bağlamak için doğrulama işlemini tamamlayın.';
final _key = 'a1' * 32;

void main() {
  final sent = <String, Map<String, dynamic>>{};
  final asked = <Map>[];
  var status = <String, dynamic>{};
  Object? tokenError;

  setUp(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({});
    sent.clear();
    asked.clear();
    tokenError = null;
    status = {'methods': ['totp', 'email', 'phone'], 'pending': [], 'canAppeal': true};
    Api.token = 'jeton';
    Session.me.value = {'id': 'u-1', 'email': 'ayse@ornek.com'};
    Api.client = MockClient((r) async {
      final path = r.url.path;
      sent[path] = r.body.isEmpty ? {} : jsonDecode(r.body) as Map<String, dynamic>;
      final (code, body) = switch (path) {
        '/api/publisher/status' => (200, status),
        '/api/publisher/challenge' => (200, {'challenge': 'tek-sefer', 'project': '123456'}),
        '/api/publisher/device/verify' => (200, {'status': 'approved'}),
        '/api/deneme' => (403, {'code': 'publisher_device_taken', 'message': _taken}),
        '/api/baska' => (400, {'message': 'Olağan hata'}),
        _ => (200, <String, dynamic>{}),
      };
      return http.Response(jsonEncode(body), code, headers: {'content-type': 'application/json; charset=utf-8'});
    });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async {
      if (c.method == 'appDeviceKey') return _key;
      if (c.method == 'integrityToken') {
        asked.add(c.arguments as Map);
        if (tokenError != null) throw tokenError!;
        return 'google-belgesi';
      }
      return null;
    });
  });
  tearDown(() {
    Session.clear();
    Api.token = null;
  });

  Future<void> open(WidgetTester t, Future<void> Function(BuildContext) go) async {
    t.view.physicalSize = const Size(360, 740);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (c) => TextButton(onPressed: () => go(c), child: const Text('aç'))))));
    await t.tap(find.text('aç'));
    await t.pumpAndSettle();
  }

  Future<void> verifySheet(BuildContext c) => PublisherGuard.show(c, ApiException(_newPhone, 403, 'publisher_device_verify'));

  test('telefon kimliği yalnız girişte ve yayıncı isteğinde, 64 haneli özet olarak gider; genel bilgide yoktur', () async {
    expect((await DeviceInfo.withKey())['key'], _key);
    expect((await DeviceInfo.collect()).containsKey('key'), isFalse);
  });

  test('belge bu isteğe, bu hesaba ve bu telefona bağlı istenir; Google yoksa istek belgesiz gider', () async {
    final e = await PublisherGuard.evidence('application');
    expect(e['proof'], {'challenge': 'tek-sefer', 'token': 'google-belgesi'});
    expect(sent['/api/publisher/challenge'], {'purpose': 'application'});
    expect((e['device'] as Map)['key'], _key);
    expect(asked.single, {'project': 123456, 'bind': 'trlive-publisher:u-1:tek-sefer:$_key'});
    tokenError = PlatformException(code: '-2');
    expect((await PublisherGuard.evidence('application')).containsKey('proof'), isFalse);
  });

  testWidgets('ikinci yayıncı hesabı: neden yazar, itiraz gider', (t) async {
    await open(t, (c) => guard(c, () => Api.post('/api/deneme')));
    expect(find.text(_taken), findsOneWidget);
    expect(find.text('E-posta kodu'), findsNothing);
    await t.tap(find.text('İtiraz et'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'kısa');
    await t.tap(find.text('Gönder'));
    await t.pumpAndSettle();
    expect(find.text('En az 10 karakter yaz.'), findsOneWidget);
    expect(sent.containsKey('/api/publisher/appeal'), isFalse);
    await t.enterText(find.byType(TextField), 'Bu telefonu ikinci el aldım.');
    await t.tap(find.text('Gönder'));
    await t.pumpAndSettle();
    expect(sent['/api/publisher/appeal']!['message'], 'Bu telefonu ikinci el aldım.');
    expect(find.byType(PublisherGuardSheet), findsNothing);
    await t.pump(const Duration(seconds: 6));
  });

  testWidgets('yeni telefon: e-posta koduyla bağlanır', (t) async {
    await open(t, verifySheet);
    expect(find.text(_newPhone), findsOneWidget);
    await t.tap(find.text('E-posta kodu'));
    await t.pumpAndSettle();
    expect(sent.containsKey('/api/publisher/device/email'), isTrue);
    await t.enterText(find.byType(TextField), '123456');
    await t.pumpAndSettle();
    final v = sent['/api/publisher/device/verify']!;
    expect([v['method'], v['code'], v['proof']], ['email', '123456', {'challenge': 'tek-sefer', 'token': 'google-belgesi'}]);
    expect(sent['/api/publisher/challenge'], {'purpose': 'device'});
    expect(find.byType(PublisherGuardSheet), findsNothing);
    await t.pump(const Duration(seconds: 6));
  });

  testWidgets('hesapta olmayan yöntem gösterilmez; bekleyen istek varken ikincisi açılmaz', (t) async {
    status = {'methods': ['totp'], 'pending': [{'kind': 'device_transfer'}], 'canAppeal': false};
    await open(t, verifySheet);
    expect(find.text('Doğrulama uygulaması'), findsOneWidget);
    expect(find.text('E-posta kodu'), findsNothing);
    expect(find.text('Bunlara erişemiyorum'), findsNothing);
    expect(find.text('Cihaz isteğin inceleniyor. Sonuçlanınca bildirim gelir.'), findsOneWidget);
  });

  testWidgets('başka hatalar eskisi gibi kısa bildirimle görünür', (t) async {
    await open(t, (c) => guard(c, () => Api.post('/api/baska')));
    expect(find.byType(PublisherGuardSheet), findsNothing);
    expect(find.text('Olağan hata'), findsOneWidget);
    await t.pump(const Duration(seconds: 6));
  });
}
