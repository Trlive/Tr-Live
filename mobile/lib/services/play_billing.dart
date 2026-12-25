import 'dart:async';
import '../l10n/l10n.dart';
import 'package:flutter/foundation.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'api.dart';
import '../version.dart';
import 'error_log.dart';
import 'session.dart';

/// Uygulamanın dağıtım kanalı (derlemede verilir): `--dart-define=CHANNEL=play` Google Play sürümüdür.
/// Play sürümünde Coin yalnızca Google Play ödemesiyle satılır; uygulama içinde başka ödeme yoluna (web, PayTR, bayiden
/// stok alma) bağlantı gösterilmez (Google Play ödeme politikası). Varsayılan "direct": yan yüklenen APK.
const String kChannel = kAppChannel;
bool get isPlayBuild => kChannel == 'play';

/// Google Play ile Coin satışı. Satın alma akışı uygulama boyunca dinlenir. Yarım kalan satın almayı (ağ koptu, uygulama
/// kapandı, bekleyen ödeme sonradan tamamlandı) Android kendiliğinden yeniden bildirmez: açılışta, öne gelişte ve Coin
/// ekranı açılınca Google'a sorulur ([resume]) ve sunucuya gönderilir. Coin'i sunucu yükler (jeton bir kez işlenir) ve
/// satın almayı Google'da "tüketildi" işaretler.
///
/// Sunucu Coin'i yüklemediyse satın alma ONAYLANMAZ (acknowledge): Google, onaylanmayan ödemeyi 3 gün içinde kendiliğinden
/// iade eder. Onaylansaydı kullanıcının parası Coin verilmeden alınmış olarak kalırdı.
class PlayBilling {
  PlayBilling._();
  static final PlayBilling instance = PlayBilling._();

  StreamSubscription<List<PurchaseDetails>>? _sub;

  /// Son olay (ekran gösterir): ok / pending / error / canceled + mesaj (boş mesaj gösterilmez). Yeni satın alma başlarken null.
  final ValueNotifier<({String kind, String message})?> event = ValueNotifier(null);

  String? _askedFor; // yarım kalan satın almalar hangi hesap için soruldu
  DateTime? _askedAt;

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

  /// Oturum açılınca çağrılır (tekrar çağrılması zararsızdır); hesap değişince yarım kalan satın almalar yeniden sorulur.
  void start() {
    if (!supported) return;
    if (_sub == null) {
      country();
      try {
        _sub = InAppPurchase.instance.purchaseStream.listen(_onPurchases, onError: (Object e) => ErrorLog.add('Google Play', e));
      } catch (e, s) {
        ErrorLog.add('Google Play başlatılamadı', e, s);
      }
    }
    if (_askedFor != Session.me.value?['id']?.toString()) resume();
  }

  /// Google'da bekleyen (Coin'i henüz verilmemiş) satın almaları ister; [purchaseStream]'den "restored" olarak gelirler.
  /// Uygulama öne geldiğinde ve Coin ekranı açılınca çağrılır, dakikada en çok bir kez sorar.
  Future<void> resume() async {
    final me = Session.me.value?['id']?.toString();
    if (_sub == null || me == null) return;
    final now = DateTime.now();
    if (_askedFor == me && _askedAt != null && now.difference(_askedAt!) < const Duration(minutes: 1)) return;
    _askedFor = me;
    _askedAt = now;
    try {
      await InAppPurchase.instance.restorePurchases();
    } catch (e) {
      ErrorLog.add('Google Play bekleyen satın almalar', e);
    }
  }

  Future<void> _onPurchases(List<PurchaseDetails> list) async {
    for (final p in list) {
      switch (p.status) {
        case PurchaseStatus.pending:
          event.value = (kind: 'pending', message: tx('Ödeme bekleniyor. Tamamlanınca Coin otomatik yüklenir.'));
        case PurchaseStatus.purchased:
          await _deliver(p, byUser: true);
        case PurchaseStatus.restored:
          await _deliver(p, byUser: false);
        case PurchaseStatus.error:
          event.value = (kind: 'error', message: p.error?.message ?? tx('Satın alma tamamlanamadı.'));
        case PurchaseStatus.canceled:
          event.value = (kind: 'canceled', message: '');
      }
    }
  }

  /// Satın almayı sunucuya bildirir. [byUser] false ise ([resume] ile gelen) yalnız başarı gösterilir: kullanıcının o an
  /// başlatmadığı bir işlemin hatası her açılışta karşısına çıkmasın.
  Future<void> _deliver(PurchaseDetails p, {required bool byUser}) async {
    void show(String kind, String message) {
      if (byUser || kind == 'ok') event.value = (kind: kind, message: message);
    }

    try {
      final r = await Api.post('/api/billing/play/verify', {'productId': p.productID, 'purchaseToken': p.verificationData.serverVerificationData});
      if (r['pending'] == true) {
        show('pending', (r['message'] ?? tx('Ödeme bekleniyor.')).toString());
        return; // tamamlanınca Google bildirir ya da resume() ile gelir
      }
      show('ok', r['already'] == true ? '' : tx('{v1} Coin hesabına yüklendi.', {'v1': r['coins']}));
      await _finish(p);
    } on ApiException catch (e) {
      // Coin yüklenmedi: satın alma onaylanmaz. Geçici hatada (ağ, 5xx, oturum) sonraki resume() yeniden dener; kalıcı
      // rette (iptal, başka hesap, satış kapalı) Google parayı iade eder.
      show('error', e.message);
    } catch (e) {
      show('error', tx('Bağlantı hatası. Coin, uygulama yeniden açıldığında yüklenir.'));
    }
  }

  /// Yalnız sunucu Coin'i yükledikten sonra (sınıf açıklamasına bakın).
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
