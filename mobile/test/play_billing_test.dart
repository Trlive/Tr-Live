// Google Play satın alması: gerçek PlayBilling ve eklentinin gerçek Dart kodu; yalnız telefon tarafı (pigeon kanalları) sahte.
// Çalıştırma: flutter test --no-pub --dart-define=CHANNEL=play test/play_billing_test.dart (kanal verilmezse atlanır).
// ignore_for_file: implementation_imports
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:in_app_purchase_android/src/messages.g.dart' as pg;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/coin_shop_screen.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/play_billing.dart';
import 'package:tr_live/services/session.dart';

const _api = 'dev.flutter.pigeon.in_app_purchase_android.InAppPurchaseApi.';
const _updates = 'dev.flutter.pigeon.in_app_purchase_android.InAppPurchaseCallbackApi.onPurchasesUpdated';
final _codec = pg.InAppPurchaseApi.pigeonChannelCodec;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final native = <String>[]; // telefona giden çağrılar
  final verified = <String>[]; // sunucuya doğrulatılan jetonlar
  var left = <pg.PlatformPurchase>[]; // Google'da bekleyen satın almalar
  late http.Response Function() verifyAnswer;
  var user = 0;

  pg.PlatformBillingResult ok() => pg.PlatformBillingResult(responseCode: pg.PlatformBillingResponse.ok, debugMessage: '');
  pg.PlatformPurchase purchase(String token) => pg.PlatformPurchase(
      orderId: 'GPA.1', packageName: 'com.trlive.tr_live', purchaseTime: 1, purchaseToken: token, signature: 's', products: ['coin_7000'],
      isAutoRenewing: false, originalJson: '{}', developerPayload: '', isAcknowledged: false, quantity: 1, purchaseState: pg.PlatformPurchaseState.purchased);
  Future<void> fromGoogle(pg.PlatformBillingResponse code, List<pg.PlatformPurchase> list) => messenger.handlePlatformMessage(
      _updates,
      _codec.encodeMessage(<Object?>[pg.PlatformPurchasesResponse(billingResult: pg.PlatformBillingResult(responseCode: code, debugMessage: ''), purchases: list)]),
      (_) {});
  http.Response json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    native.clear();
    verified.clear();
    left = [];
    void onArgs(String name, Object? Function(List<Object?> args) f) => messenger.setMockMessageHandler('$_api$name', (data) async {
          native.add(name);
          return _codec.encodeMessage(<Object?>[f((_codec.decodeMessage(data) as List<Object?>?) ?? const [])]);
        });
    void on(String name, Object? Function() f) => onArgs(name, (_) => f());
    on('startConnection', ok);
    on('isReady', () => true);
    on('getBillingConfigAsync', () => pg.PlatformBillingConfigResponse(billingResult: ok(), countryCode: 'TR'));
    on('launchBillingFlow', ok);
    on('acknowledgePurchase', ok);
    // Tek seferlik ürünler ve abonelikler ayrı sorulur; TR Live'da abonelik yok.
    onArgs('queryPurchasesAsync', (a) => pg.PlatformPurchasesResponse(billingResult: ok(), purchases: a.contains(pg.PlatformProductType.inapp) ? left : []));
    on('queryProductDetailsAsync', () => pg.PlatformProductDetailsResponse(billingResult: ok(), unfetchedProductList: [], productDetails: [
          pg.PlatformProductDetails(description: 'd', name: 'n', productId: 'coin_7000', productType: pg.PlatformProductType.inapp, title: 't',
              oneTimePurchaseOfferDetails: pg.PlatformOneTimePurchaseOfferDetails(priceAmountMicros: 1, formattedPrice: '₺42,99', priceCurrencyCode: 'TRY')),
        ]));
    verifyAnswer = () => json({'already': false, 'coins': '7000'});
    Api.client = MockClient((rq) async {
      if (rq.url.path == '/api/billing/play/verify') {
        verified.add((jsonDecode(rq.body) as Map)['purchaseToken'].toString());
        return verifyAnswer();
      }
      if (rq.url.path == '/api/billing/play/products') {
        return json({'enabled': true, 'accountTag': 'a' * 64, 'products': [{'productId': 'coin_7000', 'coins': '7000', 'bonusCoins': '0'}]});
      }
      return json({'user': {'id': 'u$user', 'coins': '5'}});
    });
    user++; // her test ayrı hesap: bekleyen satın almalar hesap başına yeniden sorulur
    Session.me.value = {'id': 'u$user', 'coins': '5'};
    PlayBilling.instance.event.value = null;
  });

  // Eklentinin satın alma akışı süreç boyunca tektir ve ilk testte kurulur: gerçek zamanla ilerletilir (sahte saat değil).
  Future<void> settle([WidgetTester? t]) async {
    for (var i = 0; i < 6; i++) {
      if (t == null) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      } else {
        await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
        await t.pump(const Duration(milliseconds: 10));
      }
    }
  }

  final skip = isPlayBuild ? null : 'CHANNEL=play verilmedi';

  test('yarım kalan satın alma açılışta Google\'dan sorulur, Coin yüklenince onaylanır', skip: skip, () async {
    left = [purchase('yarim-kalan')];
    PlayBilling.instance.start();
    await settle();
    expect(native, contains('queryPurchasesAsync'));
    expect(verified, ['yarim-kalan']);
    expect(PlayBilling.instance.event.value?.kind, 'ok');
    expect(native, contains('acknowledgePurchase'));
  });

  for (final code in [400, 401, 409, 423, 429, 502]) {
    test('sunucu $code döndü: Coin verilmedi, satın alma ONAYLANMAZ (Google iade edebilsin)', skip: skip, () async {
      PlayBilling.instance.start();
      await settle();
      verifyAnswer = () => json({'message': 'olmadı'}, code);
      await fromGoogle(pg.PlatformBillingResponse.ok, [purchase('ret-$code')]);
      await settle();
      expect(verified, contains('ret-$code'));
      expect(native, isNot(contains('acknowledgePurchase')));
      expect(PlayBilling.instance.event.value?.kind, 'error');
    });
  }

  test('açılışta gelen eski satın almanın hatası ekrana basılmaz ve onaylanmaz', skip: skip, () async {
    left = [purchase('baska-hesap')];
    verifyAnswer = () => json({'message': 'Bu satın alma başka bir hesaba ait.'}, 409);
    PlayBilling.instance.start();
    await settle();
    expect(verified, ['baska-hesap']);
    expect(PlayBilling.instance.event.value, isNull);
    expect(native, isNot(contains('acknowledgePurchase')));
  });

  test('bekleyen satın almalar dakikada en çok bir kez sorulur', skip: skip, () async {
    PlayBilling.instance.start();
    await settle();
    final asked = native.where((x) => x == 'queryPurchasesAsync').length;
    for (var i = 0; i < 5; i++) {
      PlayBilling.instance.start();
      await PlayBilling.instance.resume();
    }
    await settle();
    expect(native.where((x) => x == 'queryPurchasesAsync').length, asked);
  });

  testWidgets('Google ödeme penceresi kapatılınca satın alma düğmeleri yeniden açılır', skip: !isPlayBuild, (t) async {
    await t.pumpWidget(const MaterialApp(home: CoinShopScreen()));
    await settle(t);
    final button = find.widgetWithText(FilledButton, '₺42,99').first;
    bool enabled() => t.widget<FilledButton>(button).onPressed != null;
    expect(enabled(), isTrue);
    for (var i = 0; i < 2; i++) {
      await t.tap(button);
      await settle(t);
      expect(enabled(), isFalse, reason: 'ödeme penceresi açıkken ikinci satın alma başlatılamaz');
      await fromGoogle(pg.PlatformBillingResponse.userCanceled, []);
      await settle(t);
      expect(enabled(), isTrue, reason: '${i + 1}. vazgeçişten sonra');
    }
  });
}
