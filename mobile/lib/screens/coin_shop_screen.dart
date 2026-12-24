import 'package:flutter/material.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import '../l10n/l10n.dart';
import '../services/play_billing.dart';
import '../services/session.dart';
import '../widgets/common.dart';

/// Coin Yükle (Google Play). Fiyatlar Google'dan, kullanıcının para birimiyle gelir; Coin'i sunucu doğrulayıp yükler.
class CoinShopScreen extends StatefulWidget {
  const CoinShopScreen({super.key});

  @override
  State<CoinShopScreen> createState() => _CoinShopScreenState();
}

class _CoinShopScreenState extends State<CoinShopScreen> {
  ({String accountTag, List<({ProductDetails details, String coins, String bonus})> items})? _data;
  String? _error;
  bool _buying = false;

  @override
  void initState() {
    super.initState();
    PlayBilling.instance.start();
    PlayBilling.instance.resume();
    PlayBilling.instance.event.addListener(_onEvent);
    _load();
  }

  @override
  void dispose() {
    PlayBilling.instance.event.removeListener(_onEvent);
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await PlayBilling.instance.load();
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  void _onEvent() {
    final e = PlayBilling.instance.event.value;
    if (!mounted || e == null) return; // null: yeni satın alma başlıyor, düğmeler kapalı kalır
    setState(() => _buying = false);
    if (e.message.isNotEmpty) toast(context, e.message, error: e.kind == 'error');
    if (e.kind == 'ok') Session.refresh().catchError((_) {});
  }

  Future<void> _buy(ProductDetails d) async {
    final tag = _data?.accountTag;
    if (tag == null || _buying) return;
    setState(() => _buying = true);
    try {
      await PlayBilling.instance.buy(d, tag);
    } catch (e) {
      if (mounted) {
        setState(() => _buying = false);
        toast(context, errorText(e), error: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Scaffold(
      appBar: AppBar(title: Text(tx('Coin Yükle'))),
      body: _error != null
          ? LoadError(message: _error!, onRetry: _load)
          : d == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(12), children: [
                    ValueListenableBuilder(
                      valueListenable: Session.me,
                      builder: (_, me, __) => Card(
                        child: ListTile(
                          leading: const Icon(Icons.monetization_on, color: Colors.amber),
                          title: Text(tx('Coin bakiyen')),
                          trailing: Text(fmtNumber(me?['coins'] ?? '0'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Colors.amber)),
                        ),
                      ),
                    ),
                    if (d.items.isEmpty)
                      Padding(padding: const EdgeInsets.all(24), child: Center(child: Text(tx('Şu an satışta paket yok.')))),
                    for (final it in d.items)
                      Card(
                        child: ListTile(
                          leading: const Text('🪙', style: TextStyle(fontSize: 28)),
                          title: Text('${fmtNumber(it.coins)} Coin', style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: (BigInt.tryParse(it.bonus) ?? BigInt.zero) > BigInt.zero ? Text('+ ${fmtNumber(it.bonus)} ${tx('ek Coin')}', style: const TextStyle(color: Colors.greenAccent)) : null,
                          trailing: FilledButton(onPressed: _buying ? null : () => _buy(it.details), child: Text(it.details.price)),
                        ),
                      ),
                    const SizedBox(height: 12),
                    Text(
                      tx('Ödeme Google Play hesabınızdan alınır. Coin, ödeme onaylanınca hesabınıza yüklenir. Coin yalnızca uygulama içinde kullanılır, nakde çevrilemez.'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white54, fontSize: 12),
                    ),
                  ]),
                ),
    );
  }
}
