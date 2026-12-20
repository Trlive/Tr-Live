import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/widgets/brand_intro.dart';

void main() {
  final now = DateTime(2026, 12, 19, 10);
  final todayMs = DateTime(2026, 12, 19, 8).millisecondsSinceEpoch;
  final yesterdayMs = DateTime(2026, 12, 18, 23).millisecondsSinceEpoch;

  test('sıklık kuralı', () {
    expect(BrandIntro.due('first', null, now), isTrue);
    expect(BrandIntro.due('first', todayMs, now), isFalse);
    expect(BrandIntro.due('daily', todayMs, now), isFalse);
    expect(BrandIntro.due('daily', yesterdayMs, now), isTrue);
    expect(BrandIntro.due('always', todayMs, now), isTrue);
    expect(BrandIntro.due('off', null, now), isFalse);
    expect(BrandIntro.due('bilinmeyen', null, now), isTrue); // ilk kurulum varsayılanı
    expect(BrandIntro.clampSeconds(9), 5);
    expect(BrandIntro.clampSeconds(0), 2);
    expect(BrandIntro.clampSeconds('x'), 5);
  });

  Future<OverlayState> pumpHome(WidgetTester tester, {bool reduceMotion = false}) async {
    final key = GlobalKey<NavigatorState>();
    await tester.pumpWidget(MediaQuery(
      data: MediaQueryData(disableAnimations: reduceMotion),
      child: MaterialApp(navigatorKey: key, home: const Scaffold(body: Center(child: Text('ANA SAYFA')))),
    ));
    return key.currentState!.overlay!;
  }

  testWidgets('ilk kurulumda gösterilir; ana sayfa altta hazırdır; süre dolunca kendiliğinden kapanır; ikinci açılışta gösterilmez', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final ov = await pumpHome(tester);
    final shown = await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now));
    expect(shown, isTrue);
    await tester.pump();
    expect(find.byType(BrandIntroView), findsOneWidget);
    expect(find.text('ANA SAYFA', skipOffstage: false), findsOneWidget);
    expect(find.text('TR Live'), findsOneWidget);
    expect(find.text('Geç 5'), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.byType(BrandIntroView), findsNothing);
    final again = await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now.add(const Duration(days: 3))));
    expect(again, isFalse);
  });

  testWidgets('"Geç" hemen kapatır', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final ov = await pumpHome(tester);
    await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('brand_intro_skip')));
    await tester.pumpAndSettle();
    expect(find.byType(BrandIntroView), findsNothing);
  });

  testWidgets('panelden gelen ayar saklanır: off → gösterilmez, günde bir → ertesi gün gösterilir, süre 2-5 sn', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final ov = await pumpHome(tester);
    await tester.runAsync(() => BrandIntro.remember({'brandIntro': {'mode': 'off', 'seconds': 3}}));
    expect(await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now)), isFalse);
    await tester.runAsync(() => BrandIntro.remember({'brandIntro': {'mode': 'daily', 'seconds': 99}}));
    expect(await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now)), isTrue);
    await tester.pump();
    expect(find.text('Geç 5'), findsOneWidget);
    await tester.pump(const Duration(seconds: 6));
    expect(await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now.add(const Duration(hours: 1)))), isFalse);
    expect(await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now.add(const Duration(days: 1)))), isTrue);
    await tester.pump(const Duration(seconds: 6));
    // Bozuk/eksik yanıt mevcut ayarı silmez.
    await tester.runAsync(() => BrandIntro.remember({'brandIntro': 'bozuk'}));
    await tester.runAsync(() => BrandIntro.remember(null));
  });

  testWidgets('animasyonları azalt açıksa gösterilmez', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final ov = await pumpHome(tester, reduceMotion: true);
    expect(await tester.runAsync(() => BrandIntro.maybeShow(ov, now: () => now)), isFalse);
  });
}
