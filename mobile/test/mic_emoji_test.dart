// Koltuk emojisi penceresi (bölümler, son kullanılanlar, panelden eklenen emojiler, WIP kilidi) ve yazı emojisi penceresi.
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'package:tr_live/widgets/mic_emoji.dart';
import 'package:tr_live/widgets/text_emoji_sheet.dart';
import 'support/secure_root.dart';

const _custom = {
  'custom': [
    {'id': 1001, 'name': 'Alkış', 'url': '/uploads/a.webp', 'minWip': 0},
    {'id': 1002, 'name': 'Ejderha', 'url': '/uploads/b.gif', 'minWip': 8},
    {'id': 1003, 'name': 'Taç', 'url': '/uploads/c.webp', 'minWip': 11},
  ],
  'wipLevel': 5,
};

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    MicEmojis.instance.debugReset();
  });

  Future<List<int>> open(WidgetTester t, Future<http.Response> Function(http.Request) answer, {VoidCallback? onText}) async {
    Api.client = MockClient(answer);
    final picked = <int>[];
    await t.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      builder: secureAssetsBuilder,
      home: Scaffold(body: Builder(builder: (c) => TextButton(onPressed: () => showMicEmojiSheet(c, onPick: picked.add, onText: onText), child: const Text('aç')))),
    ));
    await t.tap(find.text('aç'));
    await t.pump();
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await t.pump(const Duration(milliseconds: 400));
    return picked;
  }

  Finder cell(int id) => find.byWidgetPredicate((w) => w is MicEmojiImage && w.id == id);
  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

  testWidgets('panelden eklenen emojiler ayrı bölümde; WIP yetmeyene kilitli, seçilince odaya gider', (t) async {
    final picked = await open(t, (rq) async => rq.url.path == '/api/emoji/mic' ? json(_custom) : http.Response('', 404));
    expect(find.text('Özel emojiler'), findsOneWidget);
    expect(find.text('Yüzler'), findsOneWidget);
    expect(find.text('Son kullandıkların'), findsNothing);
    await t.tap(cell(1002));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Bu emoji WIP 8 ve üstü üyelere açık.'), findsOneWidget);
    expect(picked, isEmpty);
    await t.tap(cell(1001));
    await t.pump(const Duration(milliseconds: 300));
    await t.pump(const Duration(milliseconds: 300));
    expect(picked, [1001]);
    expect(find.byType(MicEmojiPicker), findsNothing);
    // Bir sonraki açılışta en başta "Son kullandıkların".
    expect(MicEmojis.instance.recent, [1001]);
    await t.pump(const Duration(seconds: 7));
  });

  testWidgets('sunucu listeyi veremezse uygulamayla gelen 48 emoji yine seçilir', (t) async {
    final picked = await open(t, (_) async => http.Response('{"error":"yok"}', 404));
    expect(find.text('Özel emojiler'), findsNothing);
    await t.tap(cell(1));
    await t.pump(const Duration(milliseconds: 600));
    expect(picked, [1]);
  });

  test('bölümler 48 emojinin hepsini bir kez gösterir; bilinmeyen numara oynatılmaz, olaydaki adres yeter', () {
    final m = MicEmojis.instance;
    expect(kMicEmojiCount, 48);
    expect(m.isPlayable(48), isTrue);
    expect(m.isPlayable(49), isFalse);
    expect(m.isPlayable(1005), isFalse);
    m.remember(1005, '/uploads/x.webp');
    expect(m.isPlayable(1005), isTrue);
    m.remember(7, '/uploads/x.webp'); // uygulamayla gelen emojinin görseli dışarıdan değiştirilemez
    expect(m.urlOf(7), isNull);
  });

  testWidgets('her emoji pencerede bir kez durur', (t) async {
    t.view.physicalSize = const Size(400, 4000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await open(t, (_) async => http.Response('', 404));
    final ids = [for (final w in t.widgetList<MicEmojiImage>(find.byType(MicEmojiImage))) w.id]..sort();
    expect(ids, [for (var i = 1; i <= 48; i++) i]);
  });

  testWidgets('koltukta oynayan emoji dairenin içinde açılır ve süresi bitmeden küçülür', (t) async {
    await t.pumpWidget(MaterialApp(builder: secureAssetsBuilder, home: const Center(child: SeatMicEmoji(id: 1, radius: 30, duration: Duration(seconds: 3)))));
    await t.pump(const Duration(milliseconds: 500));
    double scale() => t.widget<ScaleTransition>(find.descendant(of: find.byType(SeatMicEmoji), matching: find.byType(ScaleTransition))).scale.value;
    expect(scale(), closeTo(1, 0.01));
    await t.pump(const Duration(milliseconds: 2290));
    await t.pump(const Duration(milliseconds: 190));
    expect(scale(), lessThan(0.3));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('yazı emojisi: arka arkaya eklenir, silme tuşu bütün emojiyi siler, sınırı aşmaz', (t) async {
    final c = TextEditingController(text: 'Selam ');
    addTearDown(c.dispose);
    await t.pumpWidget(MaterialApp(theme: buildAppTheme(), home: Scaffold(body: TextEmojiPicker(text: c, maxLength: 14))));
    await t.tap(find.text('😀').first); // sonuncusu sekme düğmesi
    await t.tap(find.text('😃'));
    await t.pump();
    expect(c.text, 'Selam 😀😃');
    await t.tap(find.text('👍').last); // el bölümü
    await t.pump();
    await t.tap(find.text('✌️'));
    await t.pump();
    expect(c.text, 'Selam 😀😃✌️');
    await t.tap(find.byIcon(Icons.backspace_outlined));
    await t.pump();
    expect(c.text, 'Selam 😀😃');
    for (var i = 0; i < 5; i++) {
      await t.tap(find.text('👏'));
    }
    expect(c.text.length, lessThanOrEqualTo(14));
  });
}
