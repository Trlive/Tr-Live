// Giriş: Hizmet Şartları, Gizlilik Politikası ve Çocuk Güvenliği kutusu işaretlenmeden hiçbir giriş isteği gitmez; adlara
// dokununca metin uygulama içinde açılır.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/legal_screens.dart';
import 'package:tr_live/screens/login_screen.dart';
import 'package:tr_live/services/api.dart';
import 'support/secure_root.dart';

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  final posts = <String>[];
  final asked = <String>[];

  Future<void> open(WidgetTester t) async {
    posts.clear();
    asked.clear();
    Api.client = MockClient((r) async {
      if (r.method == 'POST') {
        posts.add(r.url.path);
        return _json({'message': 'Kullanıcı adı veya şifre hatalı.'}, 401);
      }
      if (r.url.path.startsWith('/api/legal/')) {
        asked.add(r.url.path);
        return _json({
          'title': 'Metin ${r.url.pathSegments.last}',
          'updatedLabel': 'Güncelleme',
          'updated': '2026-11-14',
          'sections': [
            {'title': '1. Başlık', 'blocks': [{'p': 'Gövde.'}, {'list': ['Birinci', 'İkinci']}]},
          ],
        });
      }
      return _json({});
    });
    t.view.physicalSize = const Size(390, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(builder: secureAssetsBuilder, home: LoginScreen()));
    await t.pump(const Duration(seconds: 2));
  }

  Future<void> settle(WidgetTester t) async {
    for (var i = 0; i < 12; i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 15)));
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('kutu işaretlenmeden giriş yok; işaretlenince istek gider', (t) async {
    await open(t);
    await t.tap(find.text('Kullanıcı adı ile'));
    await t.pump(const Duration(seconds: 1));
    await t.enterText(find.byType(TextField).at(0), 'deneme');
    await t.enterText(find.byType(TextField).at(1), 'sifre123');
    await t.tap(find.text('Giriş yap').last);
    await settle(t);
    expect(posts, isEmpty);
    expect(t.widget<LegalConsent>(find.byType(LegalConsent)).value, isFalse);
    await t.pump(const Duration(seconds: 6)); // uyarı kapansın
    await t.tap(find.descendant(of: find.byType(LegalConsent), matching: find.byType(Icon)).first);
    await t.pump();
    expect(t.widget<LegalConsent>(find.byType(LegalConsent)).value, isTrue);
    await t.tap(find.text('Giriş yap').last);
    await settle(t);
    expect(posts, ['/api/auth/login']);
    await t.pump(const Duration(seconds: 6));
  });

  testWidgets('üç metnin adına dokununca kendi sayfası uygulama içinde açılır', (t) async {
    for (final (name, doc) in [('Hizmet Şartları', 'terms'), ('Gizlilik Politikası', 'privacy'), ('Çocuk Güvenliği Standartları', 'child-safety')]) {
      await open(t);
      await t.tap(find.text(name));
      await settle(t);
      expect(find.byType(LegalTextScreen), findsOneWidget, reason: name);
      expect(asked, contains('/api/legal/$doc.json'));
      expect(find.textContaining('Birinci', findRichText: true), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    }
  });
}
