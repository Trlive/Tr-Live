import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/update_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/app_integrity.dart';
import 'package:tr_live/services/session.dart';

void main() {
  const direct = 'A40D2677D311E6F98015629AC1652FDA95295C72797F7B4DA455BE09C8C6EB49'; // GitHub APK'sının imzası
  final play = 'B' * 64, fake = 'C' * 64; // gerçek Play imzası, kopyacının imzası
  const store = 'com.android.vending', pkg = 'com.trlive.tr_live';

  group('kural', () {
    test('resmî sertifika eşleşir (büyük/küçük harf ve iki nokta farkı önemsiz)', () {
      expect(AppIntegrity.matches(direct, [direct]), isTrue);
      expect(AppIntegrity.matches(direct.toLowerCase(), [direct]), isTrue);
      final colons = RegExp('..').allMatches(direct).map((m) => m.group(0)).join(':');
      expect(AppIntegrity.matches(direct, [colons]), isTrue);
      expect(AppIntegrity.matches(direct, [fake]), isFalse);
      expect(AppIntegrity.matches(direct, const []), isFalse);
      expect(AppIntegrity.matches('ABC', ['ABC']), isFalse);
    });

    test('GitHub APK\'sı: gömülü parmak izi tutmuyorsa kopyadır', () {
      expect(AppIntegrity.isCopy(want: direct, certs: [direct]), isFalse);
      expect(AppIntegrity.isCopy(want: direct, certs: [fake], installer: store, pkg: pkg), isTrue);
      expect(AppIntegrity.isCopy(want: direct, certs: const []), isFalse, reason: 'imza okunamadıysa kilitlenmez');
    });

    test('Play sürümü: gerçek imza biliniyorsa yeniden imzalanmış kopya yakalanır, gerçek kullanıcı kilitlenmez', () {
      bool copy({List<String>? certs, List<String>? known, String? by, String? name}) =>
          AppIntegrity.isCopy(want: '', certs: certs ?? [fake], known: known ?? [direct, play], installer: by, pkg: name ?? pkg);
      expect(copy(), isTrue, reason: 'elle kurulmuş kopya');
      expect(copy(by: 'com.android.chrome'), isTrue);
      expect(copy(by: store, name: 'com.baska.ad'), isTrue, reason: 'adı değiştirilmiş kopya');
      expect(copy(by: store), isFalse, reason: 'Play kurdu');
      expect(copy(certs: [play]), isFalse, reason: 'Play sürümü başka yoldan kurulmuş ama imza gerçek');
      expect(copy(certs: [direct]), isFalse);
      expect(copy(certs: [fake, play]), isFalse, reason: 'imza geçmişinde gerçek anahtar var');
      expect(copy(known: const []), isFalse, reason: 'gerçek imza henüz bilinmiyor');
      expect(copy(certs: const []), isFalse);
    });
  });

  group('akış (Play sürümü)', () {
    final sent = <Map<String, dynamic>>[];
    final asked = <Map>[];
    late http.Response Function() answer;
    late List<String> certs;
    String? installer;
    Object? tokenError;
    var locks = 0;

    setUp(() {
      TestWidgetsFlutterBinding.ensureInitialized();
      SharedPreferences.setMockInitialValues({});
      AppIntegrity.resetForTest();
      AppIntegrity.active = true;
      AppIntegrity.onModified = () => locks += 1;
      sent.clear();
      asked.clear();
      locks = 0;
      certs = [play];
      installer = store;
      tokenError = null;
      answer = () => http.Response(jsonEncode({'ok': true, 'days': 7}), 200);
      Api.token = 'jeton';
      Session.me.value = {'id': 'u-1'};
      Api.client = MockClient((r) async {
        expect(r.url.path, '/api/me/app-check');
        sent.add(jsonDecode(r.body) as Map<String, dynamic>);
        return answer();
      });
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async {
        if (c.method == 'signingCertSha256') return certs;
        if (c.method == 'appSource') return {'pkg': pkg, 'installer': installer};
        if (c.method == 'integrityToken') {
          asked.add(c.arguments as Map);
          if (tokenError != null) throw tokenError!;
          return 'google-belgesi';
        }
        return null;
      });
    });
    tearDown(() {
      AppIntegrity.resetForTest();
      AppIntegrity.active = false;
      Session.clear();
      Api.token = null;
    });

    Map<String, dynamic> config({List<String>? signers, String? project = '123456', String url = ''}) =>
        {'updateUrl': url, 'appCheck': {'project': project, 'signers': signers ?? [direct, play]}};

    test('gerçek uygulama: belge hesaba bağlı istenir, sunucuya gider, haftada bir yeter', () async {
      await AppIntegrity.start();
      await AppIntegrity.onConfig(config());
      expect(asked.single, {'project': 123456, 'bind': 'trlive-app-check:u-1'});
      expect(sent.single, {'token': 'google-belgesi', 'note': '', 'signers': [play], 'pkg': pkg, 'installer': store});
      await AppIntegrity.onConfig(config());
      await AppIntegrity.report();
      expect(sent.length, 1);
      // Uygulama kapanıp açılsa da aynı hafta yeniden sorulmaz; çıkıştan sonraki oturum yeniden denetlenir.
      AppIntegrity.resetForTest();
      await AppIntegrity.onConfig(config());
      expect(sent.length, 1);
      await AppIntegrity.forget();
      await AppIntegrity.report();
      expect(sent.length, 2);
      expect(locks, 0);
    });

    test('kopya: imzalar sunucudan gelince kilitlenir; sonraki açılışta internetsiz de açılmaz', () async {
      certs = [fake];
      installer = null;
      await AppIntegrity.start();
      expect(locks, 0, reason: 'gerçek imza daha bilinmiyor');
      await AppIntegrity.onConfig(config(url: 'https://ornek.com/indir'));
      expect(locks, 1);
      expect(AppIntegrity.locked, isTrue);
      expect(AppIntegrity.officialUrl, 'https://ornek.com/indir');
      expect(sent, isEmpty);
      await AppIntegrity.tell();
      expect(sent.single['signers'], [fake]);
      expect(sent.single['token'], isNull);

      AppIntegrity.resetForTest();
      AppIntegrity.onModified = () => locks += 1;
      await AppIntegrity.start(); // sunucuya hiç sorulmadan
      expect(locks, 2);
    });

    test('kodu kırılmış kopya gerçek imzayı söylese de Google\'ın cevabıyla kilitlenir', () async {
      answer = () => http.Response(jsonEncode({'code': 'app_modified', 'message': 'x'}), 403);
      await AppIntegrity.onConfig(config());
      expect(locks, 1);
      await AppIntegrity.tell(); // sunucu zaten biliyor: ikinci istek gitmez
      expect(sent.length, 1);
      await AppIntegrity.onConfig(config());
      expect(locks, 1, reason: 'kilit ekranı bir kez açılır');
    });

    test('Google cevap vermezse, ağ yoksa ya da sunucu hata verirse uygulama çalışmaya devam eder', () async {
      tokenError = PlatformException(code: '-2');
      answer = () => http.Response(jsonEncode({'ok': true, 'days': 1}), 200);
      await AppIntegrity.onConfig(config());
      expect(sent.single['token'], isNull);
      expect(sent.single['note'], 'google -2');

      await AppIntegrity.forget();
      answer = () => http.Response('bozuk', 500);
      await AppIntegrity.report();
      await AppIntegrity.report(); // hemen yeniden denenmez: sunucu ve Google yorulmaz
      expect(sent.length, 2);

      await AppIntegrity.forget();
      answer = () => throw http.ClientException('ağ yok');
      await AppIntegrity.report();
      expect(locks, 0);
      expect(AppIntegrity.locked, isFalse);
    });

    test('sunucuda Google bağlantısı yoksa belge istenmez; eski sunucuda hiçbir şey yapılmaz', () async {
      await AppIntegrity.onConfig(config(project: null));
      expect(asked, isEmpty);
      expect(sent.single['note'], 'proje yok');
      AppIntegrity.resetForTest();
      sent.clear();
      await AppIntegrity.forget();
      await AppIntegrity.onConfig({'flags': {}});
      await AppIntegrity.onConfig(null);
      await AppIntegrity.report();
      expect(sent, isEmpty);
    });

    test('telefonun saati bozulduysa denetim aylarca susmaz', () async {
      final far = DateTime.now().add(const Duration(days: 400)).millisecondsSinceEpoch;
      final prefs = await SharedPreferences.getInstance();
      await AppIntegrity.onConfig(config());
      final saved = prefs.getString('app_check_next')!;
      await prefs.setString('app_check_next', '${saved.substring(0, saved.lastIndexOf('|') + 1)}$far');
      AppIntegrity.resetForTest();
      await AppIntegrity.onConfig(config());
      expect(sent.length, 2);
    });

    test('hata ayıklama derlemesinde ve giriş yapılmamışken belge gönderilmez', () async {
      Session.clear();
      Api.token = null;
      await AppIntegrity.onConfig(config());
      expect(sent, isEmpty);
      AppIntegrity.active = false;
      certs = [fake];
      installer = null;
      await AppIntegrity.start();
      await AppIntegrity.onConfig(config());
      expect(locks, 0);
    });
  });

  testWidgets('kilit ekranı: ne yapılacağını söyler, "Tekrar dene" yoktur', (t) async {
    await t.pumpWidget(const MaterialApp(home: ModifiedAppScreen(url: 'https://ornek.com/indir')));
    expect(find.text('Bu uygulama resmî değil'), findsOneWidget);
    expect(find.textContaining('telefondan silip'), findsOneWidget);
    expect(find.text('Resmî uygulamayı indir'), findsOneWidget);
    expect(find.text('Tekrar dene'), findsNothing);
    await t.pumpWidget(const MaterialApp(home: ModifiedAppScreen()));
    expect(find.text('Resmî uygulamayı indir'), findsNothing);
  });

  testWidgets('güncelleme ekranı eskisi gibi: bağlantı, kopyala ve "Tekrar dene"', (t) async {
    var again = 0;
    await t.pumpWidget(MaterialApp(home: UpdateRequiredScreen(message: 'Eski sürüm', url: 'https://ornek.com/indir', onRetry: () => again += 1)));
    expect(find.text('Güncelleme gerekli'), findsOneWidget);
    expect(find.text('İndirme bağlantısını kopyala'), findsOneWidget);
    await t.tap(find.text('Tekrar dene'));
    expect(again, 1);
  });
}
