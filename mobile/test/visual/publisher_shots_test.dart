// Yayıncı güvenliği penceresinin ekran görüntüleri (yalnız SHOTS verilince).
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/publisher_guard.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/widgets/app_theme.dart';
import 'shot.dart';

void main() {
  for (final (name, code, message) in const [
    ('yayinci_yeni_telefon', 'publisher_device_verify', 'Yeni cihazınızı yayıncı hesabınıza güvenli biçimde bağlamak için doğrulama işlemini tamamlayın.'),
    ('yayinci_ret', 'publisher_device_taken', 'Bu cihaz daha önce bir yayıncı hesabıyla eşleştirilmiştir. Farklı bir hesapla yeni yayıncı başvurusu yapılamaz.'),
  ]) {
    testWidgets(name, (t) async {
      SharedPreferences.setMockInitialValues({});
      Api.client = MockClient((r) async => http.Response(jsonEncode({'methods': ['email', 'phone', 'totp'], 'pending': [], 'canAppeal': true}), 200));
      await shot(t, name, ColoredBox(color: Pal.bg, child: Align(alignment: Alignment.bottomCenter, child: Material(color: Colors.transparent, child: PublisherGuardSheet(code: code, message: message)))));
    }, skip: !shotsOn);
  }
}
