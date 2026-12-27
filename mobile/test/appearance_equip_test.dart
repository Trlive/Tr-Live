import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tr_live/screens/store_screens.dart';
import 'package:tr_live/services/api.dart';

void main() {
  testWidgets('Görünüm: oda kartı seçilince eskisi kalkar, sunucu reddederse geri döner; her tür kendi sekmesinde', (tester) async {
    tester.view.physicalSize = const Size(2600, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    var worn = 'altin';
    var ok = true;
    final sent = <String>[];
    Map<String, dynamic> it(String id, String type, String name, String url) =>
        {'id': id, 'itemType': type, 'itemName': name, 'assetUrl': url, 'equipped': worn == id, 'itemKey': id, 'expiresAt': null};
    final old = Api.client;
    addTearDown(() => Api.client = old);
    Api.client = MockClient((r) async {
      const h = {'content-type': 'application/json; charset=utf-8'};
      if (r.url.path.endsWith('/api/inventory')) {
        return http.Response(jsonEncode({'items': [
          it('altin', 'room_card', 'Altın Oda Kartı', 'style:room_gold'),
          it('neon', 'room_card', 'Neon Oda Kartı', 'style:room_neon'),
          it('yayin', 'live_frame', 'Mavi Yayın Çerçevesi', 'style:live_blue'),
        ]}), 200, headers: h);
      }
      if (r.method == 'POST') {
        sent.add('${r.url.path} ${jsonDecode(r.body)['itemId']}');
        if (!ok) return http.Response(jsonEncode({'error': 'Olmadı'}), 400, headers: h);
        worn = r.url.path.endsWith('unequip') ? '' : jsonDecode(r.body)['itemId'] as String;
      }
      return http.Response('{"ok":true}', 200, headers: h);
    });
    Future<void> settle() async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 60));
      }
    }

    await tester.pumpWidget(const MaterialApp(home: AppearanceScreen()));
    await settle();
    expect(find.text('Profil fotoğrafının çevresinde görünür.'), findsOneWidget);
    expect(find.text('Neon Oda Kartı'), findsNothing); // oda kartı, profil çerçevesi sekmesinde değil
    await tester.tap(find.text('Oda Kartı'));
    await settle();
    expect(find.text('Ana sayfada odanın kartında görünür.'), findsOneWidget);
    expect(find.text('Mavi Yayın Çerçevesi'), findsNothing);
    expect(find.text('Kaldır'), findsOneWidget);

    // Neon seçilir: dokunulduğu anda yalnız o takılı görünür.
    await tester.tap(find.text('Etkinleştir'));
    await tester.pump();
    expect(find.text('Kaldır'), findsOneWidget);
    expect(find.text('Etkinleştir'), findsOneWidget);
    await settle();
    expect(sent, ['/api/inventory/equip neon']);
    expect(worn, 'neon');
    Finder button(String card, String label) => find.descendant(of: find.ancestor(of: find.text(card), matching: find.byType(Column)).first, matching: find.text(label));
    expect(button('Neon Oda Kartı', 'Kaldır'), findsOneWidget);
    expect(button('Altın Oda Kartı', 'Etkinleştir'), findsOneWidget);

    // Sunucu reddederse eski hâline döner.
    ok = false;
    await tester.tap(button('Altın Oda Kartı', 'Etkinleştir'));
    await settle();
    expect(button('Neon Oda Kartı', 'Kaldır'), findsOneWidget);
    expect(button('Altın Oda Kartı', 'Etkinleştir'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 5));
  });
}
