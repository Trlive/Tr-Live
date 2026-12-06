import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/widgets/room_rocket.dart';
import 'shot.dart';

Map<String, dynamic> rocket({int level = 1, String fuel = '0', String target = '1000000', int? buffUntil, List<Map<String, dynamic>> top = const []}) {
  const targets = ['1000000', '1500000', '4000000', '9000000', '10000000'];
  return {
    'enabled': true,
    'level': level,
    'fuel': fuel,
    'target': target,
    'myFuel': '12500',
    'buffUntil': buffUntil,
    'top': top,
    'levels': [
      for (var i = 1; i <= 5; i++)
        {
          'level': i,
          'state': i < level ? 'done' : (i == level ? 'active' : 'locked'),
          'fuel': i < level ? targets[i - 1] : (i == level ? fuel : '0'),
          'target': targets[i - 1],
          'rewards': {'mvp': <Map<String, dynamic>>[], 'pool': <Map<String, dynamic>>[]},
        },
    ],
  };
}

Widget fakeRoom(Widget overlay) => Scaffold(
      body: Container(
        decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1B1030), Color(0xFF07050C)])),
        child: Stack(children: [
          Positioned(
            top: 140,
            left: 16,
            right: 16,
            child: Wrap(spacing: 22, runSpacing: 22, alignment: WrapAlignment.center, children: [
              for (var i = 0; i < 8; i++)
                Container(width: 64, height: 64, decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.06)), child: const Icon(Icons.add, color: Colors.white38)),
            ]),
          ),
          overlay,
        ]),
      ),
    );

void main() {
  testWidgets('roket görselleri', (tester) async {
    if (!shotsOn) return;
    await shot(tester, 'rocket_dock', fakeRoom(Positioned(right: 8, bottom: 90, child: RocketDockView(rocket: rocket(level: 3, fuel: '1250000', target: '4000000', buffUntil: DateTime.now().millisecondsSinceEpoch + 120000)))));
    await shot(tester, 'rocket_dock_lv1', fakeRoom(Positioned(right: 8, bottom: 90, child: RocketDockView(rocket: rocket(), boom: 'LV1 roketi patladı! MVP: Velat'))));
    await shot(
      tester,
      'rocket_all',
      Scaffold(
        backgroundColor: const Color(0xFF1A0E2E),
        body: Center(child: Wrap(spacing: 8, runSpacing: 24, alignment: WrapAlignment.center, children: [for (var i = 1; i <= 5; i++) RocketArt(level: i, size: 120, glow: true)])),
      ),
    );
    for (final lv in [1, 3, 5]) {
      await shot(
        tester,
        'rocket_panel_lv$lv',
        fakeRoom(Container(
          color: Colors.black54,
          child: RocketPanel(
            rocket: rocket(
              level: lv,
              fuel: lv == 1 ? '0' : '2600000',
              target: ['1000000', '1500000', '4000000', '9000000', '10000000'][lv - 1],
              buffUntil: lv == 3 ? DateTime.now().millisecondsSinceEpoch + 200000 : null,
              top: lv == 1
                  ? const []
                  : [
                      {'rank': 1, 'fuel': '1200000', 'user': {'displayName': 'Merdo21'}},
                      {'rank': 2, 'fuel': '800000', 'user': {'displayName': 'Velat'}},
                      {'rank': 3, 'fuel': '600000', 'user': {'displayName': 'AmeD21'}},
                    ],
            ),
            rules: const ['Kural'],
            onClose: () {},
          ),
        )),
      );
    }
  });
}
