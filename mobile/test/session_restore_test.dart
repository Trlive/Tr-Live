import 'dart:async';

import 'package:flutter_secure_storage/test/test_flutter_secure_storage_platform.dart';
import 'package:flutter_secure_storage_platform_interface/flutter_secure_storage_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/auth_service.dart';

/// Yavaş telefon: güvenli depo, [gate] açılana dek yanıt vermez.
class _SlowSecure extends TestFlutterSecureStoragePlatform {
  _SlowSecure(super.data);
  final gate = Completer<void>();

  @override
  Future<String?> read({required String key, required Map<String, String> options}) async {
    await gate.future;
    return super.read(key: key, options: options);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late _SlowSecure store;
  setUp(() {
    SharedPreferences.setMockInitialValues({'token_store_v1': true});
    store = _SlowSecure({'token': 't1', 'refresh_token': 'r1'});
    FlutterSecureStoragePlatform.instance = store;
    Api.token = null;
    Api.refreshToken = null;
  });

  test('açılış süresi dolsa da oturum okunması beklenir: kullanıcı giriş ekranına düşmez', () async {
    await expectLater(AuthService.restore().timeout(const Duration(milliseconds: 20)), throwsA(isA<TimeoutException>()));
    expect(Api.token, isNull, reason: 'eskiden giriş ekranı tam burada açılıyordu');
    var settled = false;
    final s = AuthService.settle().then((_) => settled = true);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(settled, isFalse);
    store.gate.complete();
    await s;
    expect(Api.token, 't1');
    expect(Api.refreshToken, 'r1');
  });

  test('depo hiç yanıt vermezse sonsuza dek beklenmez; okuma yoksa hiç beklenmez', () async {
    unawaited(AuthService.restore());
    await AuthService.settle(limit: const Duration(milliseconds: 30));
    expect(Api.token, isNull);
    store.gate.complete();
    await AuthService.restore(); // süren okumaya katılır
    Api.token = null;
    await AuthService.settle().timeout(const Duration(milliseconds: 200));
    expect(Api.token, isNull);
  });
}
