import 'dart:async';
import '../l10n/l10n.dart';
import 'package:flutter/foundation.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'api.dart';
import '../version.dart';
import 'error_log.dart';

/// Uygulamanın dağıtım kanalı (derlemede verilir): `--dart-define=CHANNEL=play` Google Play sürümüdür.
/// Play sürümünde Coin yalnızca Google Play ödemesiyle satılır; uygulama içinde başka ödeme yoluna (web, PayTR, bayiden
/// stok alma) bağlantı gösterilmez (Google Play ödeme politikası). Varsayılan "direct": yan yüklenen APK.
const String kChannel = kAppChannel;
bool get isPlayBuild => kChannel == 'play';

/// Google Play ile Coin satışı. Satın alma akışı uygulama boyunca dinlenir: ekran kapansa, uygulama kapanıp açılsa bile
/// yarım kalan satın alma (ör. ağ koptu) açılışta Google'dan yeniden gelir ve sunucuya gönderilir. Coin'i sunucu yükler
/// (jeton bir kez işlenir) ve satın almayı Google'da "tüketildi" işaretler.
class PlayBilling {
  PlayBilling._();
  static final PlayBilling instance = PlayBilling._();

  StreamSubscription<List<PurchaseDetails>>? _sub;

  /// Son olay (ekran gösterir): ok / pending / error + mesaj.
  final ValueNotifier<({String kind, String message})?> event = ValueNotifier(null);

  bool get supported => isPlayBuild && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Google Play hesabının ülkesi (bir kez sorulur, [Api.playCountry]'ye yazılır). Alınamazsa null.
  Future<String?> country() async {
    if (!supported) return null;
    if (Api.playCountry != null) return Api.playCountry;
    try {
      final c = await InAppPurchase.instance.getPlatformAddition<InAppPurchaseAndroidPlatformAddition>().getCountryCode();
      if (RegExp(r'^[A-Za-z]{2}$').hasMatch(c)) Api.playCountry = c.toUpperCase();
    } catch (e) {
      ErrorLog.add('Google Play ülkesi alınamadı', e);
    }
    return Api.playCountry;
  }

  /// Oturum açıldıktan sonra bir kez çağrılır.
  void start() {
    if (!supported || _sub != null) return;
    country();
    try {
      _sub = InAppPurchase.instance.purchaseStream.listen(_onPurchases, onError: (Object e) => ErrorLog.add('Google Play', e));
    } catch (e, s) {
      ErrorLog.add('Google Play başlatılamadı', e, s);
    }
  }

  Future<void> _onPurchases(List<PurchaseDetails> list) async {
    for (final p in list) {
      switch (p.status) {
        case PurchaseStatus.pending:
          event.value = (kind: 'pending', message: tx('Ödeme bekleniyor. Tamamlanınca Coin otomatik yüklenir.'));
        case PurchaseStatus.purchased:
        case PurchaseStatus.restored:
          await _deliver(p);
        case PurchaseStatus.error:
          event.value = (kind: 'error', message: p.error?.message ?? tx('Satın alma tamamlanamadı.'));
          await _finish(p);
        case PurchaseStatus.canceled:
          event.value = null;
          await _finish(p);
      }
    }
  }

  Future<void> _deliver(PurchaseDetails p) async {
    final token = p.verificationData.serverVerificationData;
    try {
      final r = await Api.post('/api/billing/play/verify', {'productId': p.productID, 'purchaseToken': token});
      if (r['pending'] == true) {
        event.value = (kind: 'pending', message: (r['message'] ?? tx('Ödeme bekleniyor.')).toString());
        return; // tamamlanınca Google yeniden bildirir
      }
      event.value = r['already'] == true ? null : (kind: 'ok', message: tx('{v1} Coin hesabına yüklendi.', {'v1': r['coins']}));
      await _finish(p);
    } on ApiException catch (e) {
      // 4xx: bu satın alma geçersiz (iptal / başka hesap) → kapatılır. 5xx / ağ: kapatılmaz; uygulama tekrar açılınca
      // Google aynı satın almayı yeniden verir ve yeniden denenir (Coin kaybolmaz).
      final code = e.statusCode ?? 0;
      event.value = (kind: 'error', message: e.message);
      if (code >= 400 && code < 500) await _finish(p);
    } catch (e) {
      event.value = (kind: 'error', message: tx('Bağlantı hatası. Coin, uygulama yeniden açıldığında yüklenir.'));
    }
  }

  Future<void> _finish(PurchaseDetails p) async {
    if (!p.pendingCompletePurchase) return;
    try {
      await InAppPurchase.instance.completePurchase(p);
    } catch (_) {/* sunucu zaten tüketti */}
  }

  /// Satıştaki paketler: sunucudaki liste + Google'dan yerel fiyat. Hata olursa açıklayıcı istisna.
  Future<({String accountTag, List<({ProductDetails details, String coins, String bonus})> items})> load() async {
    if (!supported) throw ApiException(tx('Coin satın alma bu sürümde yok.'));
    final r = await Api.get('/api/billing/play/products');
    if (r['enabled'] != true) throw ApiException(tx('Coin satışı şu an kapalı. Lütfen daha sonra deneyin.'));
    final server = <String, Map<String, dynamic>>{
      for (final x in (r['products'] as List? ?? const [])) if (x is Map) x['productId'].toString(): Map<String, dynamic>.from(x),
    };
    if (!await InAppPurchase.instance.isAvailable()) throw ApiException(tx('Google Play şu an kullanılamıyor.'));
    final q = await InAppPurchase.instance.queryProductDetails(server.keys.toSet());
    final items = [
      for (final d in q.productDetails)
        (details: d, coins: server[d.id]?['coins']?.toString() ?? '0', bonus: server[d.id]?['bonusCoins']?.toString() ?? '0'),
    ]..sort((a, b) => (BigInt.tryParse(a.coins) ?? BigInt.zero).compareTo(BigInt.tryParse(b.coins) ?? BigInt.zero));
    return (accountTag: r['accountTag'].toString(), items: items);
  }

  /// Satın almayı başlatır (sonuç [event] ile gelir). autoConsume kapalı: tüketmeyi sunucu, Coin'i yükledikten sonra yapar.
  Future<void> buy(ProductDetails d, String accountTag) async {
    start();
    event.value = null;
    await InAppPurchase.instance.buyConsumable(
      purchaseParam: PurchaseParam(productDetails: d, applicationUserName: accountTag),
      autoConsume: false,
    );
  }
}
