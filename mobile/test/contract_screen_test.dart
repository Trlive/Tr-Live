import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/contract_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/widgets/doc_text.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  final view = {'kind': 'dealer', 'title': 'Coin Bayilik Sözleşmesi', 'version': '1.0', 'text': '## MADDE 1\n**Kalın** metin; ğüşıöç.\n\n${List.filled(60, 'Uzun sözleşme satırı.').join('\n\n')}\n\nSON SATIR', 'sha256': 'a' * 64, 'method': 'clickwrap'};

  testWidgets('metin sonuna kadar okunmadan kabul edilemez; gösterilen metnin özeti gönderilir, ekran kapanır', (tester) async {
    Map<String, dynamic>? sent;
    Api.client = MockClient((req) async {
      if (req.method == 'POST') {
        sent = jsonDecode(req.body) as Map<String, dynamic>;
        expect(req.url.path, '/api/contracts/dealer/accept');
        return _json({'ok': true, 'contractNo': 'BAY-000001', 'already': false}, 201);
      }
      return _json(view);
    });
    bool? result;
    await tester.pumpWidget(MaterialApp(home: Builder(builder: (c) => TextButton(onPressed: () async => result = await openContract(c, 'dealer'), child: const Text('aç')))));
    await tester.tap(find.text('aç'));
    await tester.pumpAndSettle();
    expect(find.textContaining('MADDE 1', findRichText: true), findsOneWidget, reason: 'markdown başlığı düz metin');
    expect(find.textContaining('**', findRichText: true), findsNothing);
    final button = find.widgetWithText(GoldPill, 'Şartları kabul edin');
    expect(tester.widget<GoldPill>(button).onTap, isNull, reason: 'sonuna kadar okunmadı');
    expect(find.text('Okumayı bitirmek için sonuna kadar kaydırın.'), findsOneWidget);
    await tester.drag(find.byType(SingleChildScrollView).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Okumayı bitirmek için sonuna kadar kaydırın.'), findsNothing);
    await tester.tap(button);
    // Kabul, cihaz bilgisini (yerel depo, telefon kanalları) toplar: gerçek zamanlı çalışsın diye runAsync. Bildirim kendi
    // zamanlayıcısıyla canlandığı için pumpAndSettle bitmez: sabit adımlarla ilerletilir.
    for (var i = 0; i < 40 && result == null; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(sent?['sha256'], 'a' * 64);
    expect(result, isTrue);
    await tester.pump(const Duration(seconds: 6)); // bildirimin kapanma zamanlayıcısı bitsin
  });

  testWidgets('davet kartındaki bağlantı: beyaz sayfada yalnız sözleşmenin adı ve metni, kabul düğmesi yok', (tester) async {
    Api.client = MockClient((req) async => _json({...view, 'kind': 'broadcaster', 'title': 'Canlı Yayıncı Katılım Hizmet Sözleşmesi'}));
    await tester.pumpWidget(const MaterialApp(home: ContractScreen(kind: 'broadcaster', readOnly: true)));
    await tester.pumpAndSettle();
    expect(find.text('Canlı Yayıncı Katılım Hizmet Sözleşmesi'), findsOneWidget);
    expect(find.textContaining('SON SATIR', findRichText: true), findsOneWidget);
    expect(find.text('Şartları kabul edin'), findsNothing);
  });

  testWidgets('sözleşme metni kendi yönünde okunur: Arapça arayüzde Türkçe/İngilizce soldan sağa, Arapça metin sağdan sola', (tester) async {
    Future<TextDirection> shown(String text) async {
      await tester.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: DocText(text))));
      return Directionality.of(tester.element(find.textContaining('1.1', findRichText: true)));
    }

    expect(await shown('## 1. Definitions\n1.1 Platform: the TR Live application.'), TextDirection.ltr);
    expect(await shown('1.1 Şirket: uygulamayı işleten kuruluş.'), TextDirection.ltr);
    expect(await shown('1.1 المنصة: تطبيق TR Live.'), TextDirection.rtl);
  });
}
