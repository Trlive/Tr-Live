import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/hourly_rank.dart';

Widget _wrap(Widget w) => MaterialApp(home: Scaffold(backgroundColor: Colors.black, body: Center(child: w)));

Map<String, dynamic> _data({required bool rewards, int secondsLeft = 90}) {
  final now = DateTime.now().toUtc();
  return {
    'kind': 'receivers',
    'hourStart': now.subtract(const Duration(minutes: 30)).toIso8601String(),
    'endsAt': now.add(Duration(seconds: secondsLeft)).toIso8601String(),
    'serverTime': now.toIso8601String(),
    'rewardsEnabled': rewards,
    'tiers': [
      {'from': 1, 'to': 1, 'badgeHours': 0, 'items': [{'name': 'Şampiyon seti', 'hours': 1}]},
      {'from': 2, 'to': 3, 'badgeHours': 0, 'items': [{'name': 'Altın Çerçeve', 'hours': 6}]},
    ],
  };
}

void main() {
  test('sıra stili ve etiketi: ilk 3 ayrı renk, 4–10 ortak', () {
    expect(hourlyBadgeStyle(1).colors, isNot(hourlyBadgeStyle(2).colors));
    expect(hourlyBadgeStyle(4).colors, hourlyBadgeStyle(10).colors);
    expect(hourlyBadgeLabel(1, 'receivers'), 'Saatin 1. Yayıncı');
    expect(hourlyBadgeLabel(2, 'senders'), 'Saatin 2. Destekçi');
    expect(hourlyBadgeLabel(7, 'receivers'), 'Saatlik İlk 10 Yayıncı');
  });

  test('saat etiketi ve ödül metni', () {
    expect(hourLabel(null), '');
    expect(hourLabel('bozuk'), '');
    expect(hourLabel(DateTime(2026, 12, 19, 14).toUtc().toIso8601String()), '19.12 14:00–15:00');
    expect(tierRewardText({'badgeHours': 24, 'items': []}), 'Sıralamada yer', reason: 'rozet ödülü kalktı; eski sunucu gönderse de yazılmaz');
    expect(tierRewardText({'badgeHours': 0, 'items': [{'name': 'Altın Çerçeve', 'hours': 6}]}), 'Altın Çerçeve · 6 sa');
    expect(tierRewardText({'badgeHours': 0, 'items': []}), 'Sıralamada yer');
  });

  testWidgets('geri sayım: telefon saati kayıksa sunucu saatiyle düzeltilir', (tester) async {
    final now = DateTime.now().toUtc();
    // Telefon saati sunucudan 10 dk ileride; sunucuya göre saatin bitişine 5 dk var.
    await tester.pumpWidget(_wrap(HourlyCountdown(
      endsAt: now.subtract(const Duration(minutes: 5)).toIso8601String(),
      serverTime: now.subtract(const Duration(minutes: 10)).toIso8601String(),
    )));
    expect(find.textContaining(RegExp(r'^0[45]:[0-5][0-9]$')), findsOneWidget);
  });

  testWidgets('geri sayım: süre dolunca onDone yalnız bir kez çağrılır', (tester) async {
    var done = 0;
    final now = DateTime.now().toUtc();
    await tester.pumpWidget(_wrap(HourlyCountdown(
      endsAt: now.subtract(const Duration(seconds: 1)).toIso8601String(),
      serverTime: now.toIso8601String(),
      onDone: () => done++,
    )));
    expect(find.text('00:00'), findsOneWidget);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(seconds: 1));
    }
    expect(done, 1);
  });

  testWidgets('yalnız görüntü (varsayılan): geri sayım + Geçen saat var, Ödüllerim ve kademeler yok', (tester) async {
    await tester.pumpWidget(_wrap(HourlyHeader(data: _data(rewards: false), accent: Colors.amber, onHourEnd: () {})));
    expect(find.text('Kalan süre'), findsOneWidget);
    expect(find.text('Geçen saat'), findsOneWidget);
    expect(find.text('Ödüllerim'), findsNothing);
    expect(find.textContaining('Şampiyon seti'), findsNothing);
  });

  testWidgets('ödül panelden açılınca Ödüllerim ve kademeler görünür', (tester) async {
    await tester.pumpWidget(_wrap(HourlyHeader(data: _data(rewards: true), accent: Colors.amber, onHourEnd: () {})));
    expect(find.text('Ödüllerim'), findsOneWidget);
    expect(find.text('1. Şampiyon seti · 1 sa'), findsOneWidget);
    expect(find.text('2–3. Altın Çerçeve · 6 sa'), findsOneWidget);
  });

  testWidgets('dar telefonda (320 dp) ödül açıkken başlık taşmaz', (tester) async {
    tester.view.physicalSize = const Size(320, 600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: HourlyHeader(data: _data(rewards: true), accent: Colors.amber, onHourEnd: () {}))));
    expect(tester.takeException(), isNull);
    expect(find.text('Ödüllerim'), findsOneWidget);
  });
}
