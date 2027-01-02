import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/app_webview_modal.dart';

/// Merkez sayfalarının üst çubuğu: ana sayfada ✕, alt sayfada geri oku.
void main() {
  Future<List<String>> pump(WidgetTester t, {required bool sub, String title = 'Ajans Merkezi'}) async {
    final calls = <String>[];
    await t.pumpWidget(MaterialApp(
      home: Scaffold(body: WebPageBar(title: title, sub: sub, onLeading: () => calls.add('sol'), onRefresh: () => calls.add('yenile'))),
    ));
    return calls;
  }

  testWidgets('ana sayfa: ✕, ad ve yenile', (t) async {
    final calls = await pump(t, sub: false);
    expect(find.text('Ajans Merkezi'), findsOneWidget);
    expect(find.byIcon(Icons.close), findsOneWidget);
    expect(find.byIcon(Icons.arrow_back), findsNothing);
    await t.tap(find.byIcon(Icons.close));
    await t.tap(find.byIcon(Icons.refresh));
    expect(calls, ['sol', 'yenile']);
  });

  testWidgets('alt sayfa: geri oku ve alt sayfanın adı; uzun ad taşmaz', (t) async {
    t.view.physicalSize = const Size(320, 640);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final calls = await pump(t, sub: true, title: 'Kazanç Dökümü ve çok uzun bir sayfa adı daha');
    expect(find.byIcon(Icons.arrow_back), findsOneWidget);
    expect(find.byIcon(Icons.close), findsNothing);
    await t.tap(find.byIcon(Icons.arrow_back));
    expect(calls, ['sol']);
    expect(t.takeException(), isNull);
  });
}
