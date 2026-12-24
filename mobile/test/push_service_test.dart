import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/push_service.dart';

void main() {
  test('FCM açıkken arka planda ve kaçırılanlarda yerel bildirim gösterilmez, ön planda gösterilir', () {
    expect(PushService.showLocally(fcm: true, background: true), isFalse);
    expect(PushService.showLocally(fcm: true, background: false, missed: true), isFalse);
    expect(PushService.showLocally(fcm: true, background: false), isTrue);
  });

  test('FCM kapalıyken eski davranış: her durumda gösterilir', () {
    expect(PushService.showLocally(fcm: false, background: true), isTrue);
    expect(PushService.showLocally(fcm: false, background: false, missed: true), isTrue);
  });

  test('FCM verisi yerel bildirimle aynı biçime çevrilir; bozuk veri boş sayılır', () {
    expect(jsonDecode(PushService.remotePayload({'kind': 'room_open', 'data': '{"roomId":"r1"}'})), {
      'kind': 'room_open',
      'data': {'roomId': 'r1'},
    });
    expect(jsonDecode(PushService.remotePayload({'kind': 'dm', 'data': 'bozuk'})), {'kind': 'dm', 'data': {}});
  });
}
