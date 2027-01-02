import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'income_screens.dart' show WithdrawScreen;
import 'support_screens.dart' show CustomerServiceScreen;

/// Sent tutarını "12.50 $" biçiminde yazar (tutarlar sunucudan metin olarak gelir).
String usdText(dynamic cents) {
  final v = BigInt.tryParse('${cents ?? 0}') ?? BigInt.zero;
  final a = v.abs();
  final whole = a ~/ BigInt.from(100);
  final frac = (a % BigInt.from(100)).toInt().toString().padLeft(2, '0');
  return '${v < BigInt.zero ? '-' : ''}$whole.$frac \$';
}

/// Sent tutarını Fasulye olarak yazar: 1250 → "12,5", 1000 → "10" (1 Fasulye = 1 dolar = 100 sent).
String beanText(dynamic cents) {
  final v = BigInt.tryParse('${cents ?? 0}') ?? BigInt.zero;
  final a = v.abs();
  final whole = a ~/ BigInt.from(100);
  final frac = (a % BigInt.from(100)).toInt().toString().padLeft(2, '0').replaceAll(RegExp(r'0+$'), '');
  return '${v < BigInt.zero ? '-' : ''}$whole${frac.isEmpty ? '' : ',$frac'}';
}

/// Fasulye simgesi (uygulama renklerinde altın fasulye).
class BeanIcon extends StatelessWidget {
  final double size;
  const BeanIcon({super.key, this.size = 20});

  @override
  Widget build(BuildContext context) => Image.asset('assets/images/bean.webp', width: size, height: size);
}

/// "12", "12.5", "12,50" → sent (1250). Geçersizse null.
int? parseUsdCents(String input) {
  final s = input.trim().replaceAll(',', '.');
  final m = RegExp(r'^(\d{1,9})(?:\.(\d{1,2}))?$').firstMatch(s);
  if (m == null) return null;
  final whole = int.parse(m.group(1)!);
  final f = m.group(2) ?? '';
  final frac = f.isEmpty ? 0 : int.parse(f.padRight(2, '0'));
  return whole * 100 + frac;
}

String _typeLabel(String type) {
  switch (type) {
    case 'salary':
      return tx('Maaş');
    case 'agency_bonus':
      return tx('Ajans primi');
    case 'assistant_share':
      return tx('Asistan payı');
    case 'referral_bonus':
      return tx('Davet primi');
    case 'withdraw_request':
      return tx('Admine gönderim');
    case 'withdraw_refund':
      return tx('İade');
    case 'dealer_transfer':
      return tx('Bayiye gönderim');
    case 'coin_exchange':
      return tx('Coin\'e çevrildi');
    case 'coin_send':
      return tx('Coin gönderildi');
    default:
      return tx('Yönetici düzeltmesi');
  }
}

String _statusLabel(String status) {
  switch (status) {
    case 'paid':
      return tx('Ödendi');
    case 'rejected':
      return tx('Reddedildi');
    case 'cancelled':
      return tx('Vazgeçildi');
    default:
      return tx('Bekliyor');
  }
}

String _dateText(dynamic iso) {
  final d = DateTime.tryParse('${iso ?? ''}')?.toLocal();
  if (d == null) return '';
  String two(int n) => n.toString().padLeft(2, '0');
  return '${two(d.day)}.${two(d.month)}.${d.year} ${two(d.hour)}:${two(d.minute)}';
}

/// Fasulye cüzdanı: yayıncı ve ajans sahiplerinin maaş / prim bakiyesi (1 Fasulye = 1 dolar).
/// Fasulye Coin'e çevrilir (kendine ya da başka bir kullanıcıya Coin olarak gönderilir) ya da dolar olarak
/// bir bayiye (anında, geri alınamaz) veya admin'e (çekim talebi) gönderilir.
/// "Dolar olarak gönder": bakiyeni bayiye ya da admine gönder. Para çekme sayfasında gösterilir.
class UsdSendCard extends StatefulWidget {
  const UsdSendCard({super.key});

  @override
  State<UsdSendCard> createState() => _UsdSendCardState();
}

class _UsdSendCardState extends State<UsdSendCard> {
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/usd/me');
      if (mounted) setState(() => _data = r);
    } catch (_) {/* kart gizli kalır */}
  }

  int _cents(String key) => int.tryParse('${mapOf(_data?['settings'])?[key] ?? 0}') ?? 0;

  Future<void> _openForm(Widget form) async {
    final done = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => form));
    if (done == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) return const SizedBox.shrink();
    final balance = int.tryParse('${d['balanceCents'] ?? 0}') ?? 0;
    final enabled = mapOf(d['settings'])?['enabled'] != false;
    final minW = _cents('withdrawMinCents');
    final minD = _cents('dealerMinCents');
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF2A2010), Pal.bg]),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Pal.gold),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const BeanIcon(size: 26),
          const SizedBox(width: 8),
          Expanded(child: FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: Text(beanText(balance), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, color: Pal.gold)))),
        ]),
        const SizedBox(height: 10),
        Text(tx('Dolar olarak gönder'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
        const SizedBox(height: 6),
        Row(children: [
          Expanded(
            child: OutlinedButton.icon(
              onPressed: enabled && balance >= minD ? () => _openForm(_UsdDealerForm(balance: balance, min: minD, coinsPerUsd: _cents('coinsPerUsd'))) : null,
              icon: const Icon(Icons.storefront_outlined, size: 18),
              label: Text(tx('Bayiye gönder')),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: OutlinedButton.icon(
              onPressed: enabled && balance >= minW ? () => _openForm(_UsdAdminForm(balance: balance, min: minW)) : null,
              icon: const Icon(Icons.account_balance_outlined, size: 18),
              label: Text(tx('Admine gönder')),
            ),
          ),
        ]),
        const SizedBox(height: 6),
        Text(tx('En az: bayiye {b}, admine {a}. Kesinti yok.', {'a': usdText(minW), 'b': usdText(minD)}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
      ]),
    );
  }
}

class UsdWalletScreen extends StatefulWidget {
  const UsdWalletScreen({super.key});

  @override
  State<UsdWalletScreen> createState() => _UsdWalletScreenState();
}

class _UsdWalletScreenState extends State<UsdWalletScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/usd/me');
      if (!mounted) return;
      setState(() {
        _data = r;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = errorText(e));
    }
  }

  int _cents(String key) => int.tryParse('${mapOf(_data?['settings'])?[key] ?? 0}') ?? 0;
  int get _balance => int.tryParse('${_data?['balanceCents'] ?? 0}') ?? 0;
  // Telefon doğrulanmadığı (ya da yayıncı sözleşmesi kabul edilmediği) için cüzdana yatmayı bekleyen maaş.
  int get _held => int.tryParse('${_data?['heldSalaryCents'] ?? 0}') ?? 0;
  bool get _enabled => mapOf(_data?['settings'])?['enabled'] != false;

  Future<void> _openForm(Widget form) async {
    final done = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => form));
    if (done == true) await _load();
  }

  Future<void> _cancel(String id) async {
    if (_busy) return;
    if (!await confirm(context, tx('Bu talepten vazgeçilsin mi? Tutar cüzdanına geri döner.'), action: tx('Vazgeç'))) return;
    if (!mounted) return;
    setState(() => _busy = true);
    final r = await guard(context, () => Api.post('/api/usd/withdrawals/$id/cancel'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Scaffold(
      appBar: AppBar(title: Text(tx('Fasulye cüzdanı'))),
      body: d == null
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Column(mainAxisSize: MainAxisSize.min, children: [
                      Text(_error ?? '', textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                      const SizedBox(height: 10),
                      FilledButton(onPressed: _load, child: Text(tx('Tekrar dene'))),
                    ]),
            )
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.all(14), children: [
                _balanceCard(),
                if (_held > 0) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.gold)),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Icon(Icons.description_outlined, color: Pal.gold, size: 20),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          tx('{a} maaşın bekliyor. Yayıncı sözleşmeni kabul edince cüzdanına yatar (Ayarlar → Sözleşmelerim).', {'a': usdText(_held)}),
                          style: const TextStyle(fontSize: 12.5),
                        ),
                      ),
                    ]),
                  ),
                ],
                const SizedBox(height: 14),
                ..._pendingSection(d),
                Text(tx('Hareketler'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 6),
                if (listOf(d['transactions']).isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24),
                    child: Center(child: Text(tx('Henüz hareket yok.'), style: const TextStyle(color: Pal.textDim))),
                  ),
                for (final t in listOf(d['transactions'])) _txRow(t),
              ]),
            ),
    );
  }

  Widget _balanceCard() {
    final minW = _cents('withdrawMinCents');
    final minD = _cents('dealerMinCents');
    final minX = _cents('exchangeMinCents');
    final rate = _cents('exchangeCoinsPerUsd');
    final canExchange = _enabled && _balance > 0 && _balance >= minX;
    final sendRate = _cents('sendCoinsPerUsd');
    Widget topUp(bool toOther) => BeanTopUpScreen(balance: _balance, min: minX, selfRate: rate, otherRate: sendRate > 0 ? sendRate : rate, toOther: toOther);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF2A2010), Pal.bg]),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Pal.gold),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tx('Fasulye bakiyesi'), style: const TextStyle(color: Pal.textDim, fontSize: 13)),
        const SizedBox(height: 4),
        Row(children: [
          const BeanIcon(size: 34),
          const SizedBox(width: 8),
          Expanded(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: AlignmentDirectional.centerStart,
              child: Text(beanText(_balance), style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900, color: Pal.gold)),
            ),
          ),
        ]),
        const SizedBox(height: 2),
        Text(tx('1 Fasulye = 1 dolar = {c} Coin', {'c': fmtNumber(rate)}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
        const SizedBox(height: 12),
        if (!_enabled)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(tx('Fasulye işlemleri şu an kapalı.'), style: const TextStyle(color: Pal.textDim)),
          ),
        // 1) Fasulyeyi Coin'e çevir: kendine ya da başka bir kullanıcıya.
        Row(children: [
          Expanded(
            child: FilledButton.icon(
              onPressed: canExchange ? () => _openForm(topUp(false)) : null,
              icon: const Icon(Icons.currency_exchange, size: 18),
              label: Text(tx('Coin\'e çevir')),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: FilledButton.icon(
              onPressed: canExchange ? () => _openForm(topUp(true)) : null,
              icon: const Icon(Icons.card_giftcard, size: 18),
              label: Text(tx('Coin gönder')),
            ),
          ),
        ]),
        const SizedBox(height: 14),
        // Dolar olarak gönderme artık "Para çekme" sayfasında.
        OutlinedButton.icon(
          onPressed: _enabled ? () async { await Navigator.push(context, MaterialPageRoute(builder: (_) => const WithdrawScreen())); if (mounted) _load(); } : null,
          icon: const Icon(Icons.payments_outlined, size: 18),
          label: Text(tx('Para çek / Dolar gönder')),
        ),
        const SizedBox(height: 8),
        Text(
          tx('En az: Coin\'e çevirme {x} Fasulye, bayiye {b}, admine {a}. Kesinti yok.', {'x': beanText(minX), 'a': usdText(minW), 'b': usdText(minD)}),
          style: const TextStyle(color: Pal.textDim, fontSize: 12),
        ),
      ]),
    );
  }

  List<Widget> _pendingSection(Map<String, dynamic> d) {
    final all = listOf(d['withdrawals']);
    if (all.isEmpty) return const [];
    return [
      Text(tx('Admine gönderimlerim'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
      const SizedBox(height: 6),
      for (final w in all.take(10))
        Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.outline)),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${usdText(w['amountCents'])} · ${w['method'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text('${_statusLabel('${w['status']}')} · ${_dateText(w['createdAt'])}', style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                if ('${w['adminNote'] ?? ''}'.isNotEmpty) Text('${w['adminNote']}', style: const TextStyle(color: Pal.textDim, fontSize: 12)),
              ]),
            ),
            if (w['status'] == 'pending') TextButton(onPressed: _busy ? null : () => _cancel('${w['id']}'), child: Text(tx('Vazgeç'))),
          ]),
        ),
      const SizedBox(height: 8),
    ];
  }
}

/// Bir cüzdan hareketi (cüzdan sayfası ve Hareketler).
Widget _txRow(Map<String, dynamic> t) {
  final amount = BigInt.tryParse('${t['amountCents'] ?? 0}') ?? BigInt.zero;
  final plus = amount > BigInt.zero;
  final note = '${t['note'] ?? ''}';
  return Container(
    margin: const EdgeInsets.only(bottom: 6),
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
    decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(12)),
    child: Row(children: [
      Icon(plus ? Icons.south_west : Icons.north_east, size: 18, color: plus ? Pal.gold : Pal.textDim),
      const SizedBox(width: 10),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_typeLabel('${t['type']}'), style: const TextStyle(fontWeight: FontWeight.w700)),
          Text(note.isEmpty ? _dateText(t['createdAt']) : '${_dateText(t['createdAt'])} · $note',
              maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.textDim, fontSize: 12)),
        ]),
      ),
      Text('${plus ? '+' : ''}${beanText(amount.toString())}', style: TextStyle(fontWeight: FontWeight.w800, color: plus ? Pal.gold : Pal.text)),
      const SizedBox(width: 4),
      const BeanIcon(size: 16),
    ]),
  );
}

/// "Yükleme" sayfası: Fasulye Coin'e çevrilir. "Kendim için" Coin kendi hesabına, "Diğerleri için" seçilen kullanıcının
/// hesabına yüklenir. Anında işlenir ve geri alınamaz.
class BeanTopUpScreen extends StatefulWidget {
  final int balance;
  final int min;

  /// 1 Fasulyenin Coin karşılığı: kendine ve başkasına ayrı belirlenebilir.
  final int selfRate;
  final int otherRate;
  final bool toOther;
  const BeanTopUpScreen({super.key, required this.balance, required this.min, required this.selfRate, required this.otherRate, this.toOther = false});

  @override
  State<BeanTopUpScreen> createState() => _BeanTopUpScreenState();
}

class _BeanTopUpScreenState extends State<BeanTopUpScreen> {
  final _amount = TextEditingController();
  late bool _toOther = widget.toOther;
  Map<String, dynamic>? _target;
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  int get _rate => _toOther ? widget.otherRate : widget.selfRate;
  int _coinsFor(int cents) => (cents * _rate) ~/ 100;
  int get _cents => parseUsdCents(_amount.text) ?? 0;

  /// Yazılan tutar neden kabul edilmiyor (sorun yoksa null).
  String? get _problem {
    if (_cents <= 0) return null;
    if (_cents < widget.min) return tx('En az {a} Fasulye çevirebilirsin.', {'a': beanText(widget.min)});
    return _cents > widget.balance ? tx('Bakiyen yetersiz.') : null;
  }

  bool get _ready => !_busy && _cents > 0 && _problem == null && (!_toOther || _target != null);

  Future<void> _pickTarget() async {
    final u = await pickUser(context);
    if (u != null && mounted) setState(() => _target = u);
  }

  Future<void> _send() async {
    final target = _toOther ? _target : null;
    final cents = _cents;
    if (!_ready) return;
    final coins = fmtNumber(_coinsFor(cents));
    // Görünen ad benzersiz değildir: onayda kişinin ID'si (yoksa kullanıcı adı) da yazar.
    final id = target?['specialId'] ?? target?['publicId'];
    final name = target == null ? '' : '${target['displayName'] ?? target['username'] ?? ''} (${id != null ? 'ID: $id' : '@${target['username'] ?? ''}'})';
    final ok = await confirm(
      context,
      target != null
          ? tx('{a} Fasulye karşılığı {c} Coin, {n} adlı kullanıcıya gönderilsin mi? Bu işlem ANINDA yapılır ve GERİ ALINAMAZ.', {'a': beanText(cents), 'c': coins, 'n': name})
          : tx('{a} Fasulye, {c} Coin\'e çevrilsin mi? Coin hesabına hemen yüklenir; bu işlem geri alınamaz.', {'a': beanText(cents), 'c': coins}),
      action: target != null ? tx('Gönder') : tx('Çevir'),
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    final r = await guard(
      context,
      () => Api.postOnce('/api/usd/coin-exchanges', {'amountCents': cents, if (target != null) 'targetUserId': target['id']}),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) {
      toast(context, target != null ? tx('{c} Coin gönderildi.', {'c': coins}) : tx('{c} Coin hesabına yüklendi.', {'c': coins}));
      Navigator.pop(context, true);
    }
  }

  void _help() => showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(tx('Fasulye')),
          content: Text('${tx('1 Fasulye = {c} Coin', {'c': fmtNumber(_rate)})}\n${tx('En az {a} Fasulye çevirebilirsin.', {'a': beanText(widget.min)})}'),
          actions: [TextButton(onPressed: () => Navigator.pop(c), child: Text(tx('Tamam')))],
        ),
      );

  Widget _card({required Widget child, EdgeInsets padding = const EdgeInsets.all(16)}) => Container(
        padding: padding,
        decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline.withValues(alpha: 0.6))),
        child: child,
      );

  Widget _half(String label, bool other) {
    final on = _toOther == other;
    return Expanded(
      child: Semantics(
        button: true,
        selected: on,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _busy ? null : () => setState(() => _toOther = other),
          child: Container(
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(color: on ? Pal.cyan : Colors.transparent, borderRadius: BorderRadius.circular(22)),
            child: FittedBox(fit: BoxFit.scaleDown, child: Text(label, style: TextStyle(color: on ? Pal.onBright : Pal.textDim, fontSize: 15, fontWeight: FontWeight.w700))),
          ),
        ),
      ),
    );
  }

  Widget _person() {
    final u = _toOther ? _target : Session.me.value;
    final id = u?['specialId'] ?? u?['publicId'];
    return _card(
      padding: EdgeInsets.zero,
      child: Material(
        type: MaterialType.transparency, // dokunma dalgası renkli kutunun altında kalmasın
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: _toOther && !_busy ? _pickTarget : null,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              u == null
                  ? const CircleAvatar(radius: 24, backgroundColor: Pal.surfaceHi, child: Icon(Icons.person_search_outlined, color: Pal.cyan))
                  : UserAvatar(user: u, radius: 24),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Flexible(
                      child: Text(u == null ? tx('Alıcıyı seç') : '${u['displayName'] ?? u['username'] ?? ''}',
                          maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                    ),
                    if (!_toOther) ...[
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                        decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(9)),
                        child: Text(tx('Hesabım'), style: const TextStyle(color: Pal.textDim, fontSize: 11, fontWeight: FontWeight.w600)),
                      ),
                    ],
                  ]),
                  const SizedBox(height: 3),
                  Text(u == null ? tx('ID ya da kullanıcı adıyla ara') : (id != null ? 'ID: $id' : '@${u['username'] ?? ''}'), style: const TextStyle(color: Pal.textDim, fontSize: 13)),
                ]),
              ),
              if (_toOther) const Icon(Icons.chevron_right, color: Pal.textDim),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _amountCard() {
    const line = UnderlineInputBorder(borderSide: BorderSide(color: Pal.outline));
    final problem = _problem;
    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tx('Fasulye'), style: const TextStyle(fontWeight: FontWeight.w600)),
        TextField(
          controller: _amount,
          enabled: !_busy,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]'))],
          onChanged: (_) => setState(() {}),
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
          decoration: InputDecoration(
            filled: false,
            hintText: tx('Kullanılacak tutarı gir'),
            hintStyle: const TextStyle(color: Pal.textDim, fontSize: 17, fontWeight: FontWeight.w400),
            contentPadding: const EdgeInsets.symmetric(vertical: 14),
            prefixIcon: const Padding(padding: EdgeInsetsDirectional.only(end: 8), child: BeanIcon(size: 24)),
            prefixIconConstraints: const BoxConstraints(minWidth: 32, minHeight: 24),
            border: line,
            enabledBorder: line,
            disabledBorder: line,
            focusedBorder: const UnderlineInputBorder(borderSide: BorderSide(color: Pal.cyan)),
            suffixIcon: TextButton(
              onPressed: _busy ? null : () => setState(() => _amount.text = beanText(widget.balance)),
              child: Text(tx('Tümü')),
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (problem != null)
          Text(problem, style: const TextStyle(color: Pal.red, fontSize: 13, fontWeight: FontWeight.w600))
        else
          Text.rich(
            TextSpan(children: [
              TextSpan(text: '${tx('Tahmini Coin miktarı')} ', style: const TextStyle(color: Pal.textDim)),
              TextSpan(text: '${_cents > 0 ? fmtNumber(_coinsFor(_cents)) : '-'} Coin', style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w800)),
            ]),
            style: const TextStyle(fontSize: 13),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(centerTitle: true, title: Text(tx('Yükleme'))),
      body: SafeArea(
        top: false,
        child: Column(children: [
          Expanded(
            child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 16), children: [
              _card(
                padding: const EdgeInsets.fromLTRB(16, 4, 4, 14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Text(tx('Fasulye'), style: const TextStyle(fontWeight: FontWeight.w600)),
                    IconButton(tooltip: tx('Yardım'), onPressed: _help, icon: const Icon(Icons.help_outline, size: 18, color: Pal.textDim)),
                    const Spacer(),
                    IconButton(
                      tooltip: tx('Hareketler'),
                      onPressed: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const BeanHistoryScreen())),
                      icon: const Icon(Icons.receipt_long_outlined, size: 22, color: Pal.textDim),
                    ),
                  ]),
                  Row(children: [
                    const BeanIcon(size: 28),
                    const SizedBox(width: 8),
                    Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: Text(beanText(widget.balance), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900)))),
                  ]),
                ]),
              ),
              const SizedBox(height: 16),
              Container(
                height: 44,
                decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(22)),
                child: Row(children: [_half(tx('Kendim için'), false), _half(tx('Diğerleri için'), true)]),
              ),
              const SizedBox(height: 16),
              _person(),
              const SizedBox(height: 8),
              Text(
                _toOther
                    ? tx('Coin, seçtiğin kullanıcının hesabına anında yüklenir. İşlem geri alınamaz.')
                    : tx('Coin kendi hesabına anında yüklenir. İşlem geri alınamaz.'),
                style: const TextStyle(color: Pal.textDim, fontSize: 12.5),
              ),
              const SizedBox(height: 16),
              _amountCard(),
            ]),
          ),
          TextButton(
            style: TextButton.styleFrom(foregroundColor: Pal.textDim),
            onPressed: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const CustomerServiceScreen())),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              const Icon(Icons.headset_mic_outlined, size: 18),
              const SizedBox(width: 6),
              Flexible(child: Text(tx('Soruların için müşteri hizmetlerine yazabilirsin'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5))),
              const Icon(Icons.chevron_right, size: 16),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
            child: FilledButton(
              style: FilledButton.styleFrom(shape: const StadiumBorder(), minimumSize: const Size.fromHeight(52)),
              onPressed: _ready ? _send : null,
              child: _busy
                  ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.2))
                  : Text(tx('Sonraki'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Fasulye hareketleri (Yükleme sayfasındaki geçmiş simgesi).
class BeanHistoryScreen extends StatelessWidget {
  const BeanHistoryScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(centerTitle: true, title: Text(tx('Hareketler'))),
        body: AsyncBody<List<Map<String, dynamic>>>(
          load: () async => listOf((await Api.get('/api/usd/me'))['transactions']),
          builder: (_, list, reload) => list.isEmpty
              ? Center(child: Text(tx('Henüz hareket yok.'), style: const TextStyle(color: Pal.textDim)))
              : ListView.builder(padding: const EdgeInsets.all(14), itemCount: list.length, itemBuilder: (_, i) => _txRow(list[i])),
        ),
      );
}

/// Admin'e gönderim formu: tutar, ödeme yöntemi ve ödeme bilgisi.
class _UsdAdminForm extends StatefulWidget {
  final int balance;
  final int min;
  const _UsdAdminForm({required this.balance, required this.min});

  @override
  State<_UsdAdminForm> createState() => _UsdAdminFormState();
}

class _UsdAdminFormState extends State<_UsdAdminForm> {
  final _amount = TextEditingController();
  final _account = TextEditingController();
  String _method = 'Banka (IBAN)';
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    _account.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final cents = parseUsdCents(_amount.text);
    if (cents == null || cents < widget.min) {
      toast(context, tx('En az {a} gönderebilirsin.', {'a': usdText(widget.min)}), error: true);
      return;
    }
    if (cents > widget.balance) {
      toast(context, tx('Bakiyen yetersiz.'), error: true);
      return;
    }
    if (_account.text.trim().length < 4) {
      toast(context, tx('Ödeme bilgisini yaz.'), error: true);
      return;
    }
    if (!await confirm(context, tx('{a} admine gönderilsin mi? Tutar bakiyenden hemen düşer; ödeme yapılınca "Ödendi" olur.', {'a': usdText(cents)}), action: tx('Gönder'))) return;
    if (!mounted) return;
    setState(() => _busy = true);
    final r = await guard(
      context,
      () => Api.postOnce('/api/usd/withdrawals', {'amountCents': cents, 'method': _method, 'account': _account.text.trim()}),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) {
      toast(context, tx('Talebin alındı.'));
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tx('Admine gönder'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(tx('Bakiye: {a}', {'a': usdText(widget.balance)}), style: const TextStyle(color: Pal.textDim)),
        const SizedBox(height: 12),
        TextField(
          controller: _amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]'))],
          decoration: InputDecoration(labelText: tx('Tutar (dolar)'), border: const OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        DropdownButtonFormField<String>(
          initialValue: _method,
          decoration: InputDecoration(labelText: tx('Ödeme yöntemi'), border: const OutlineInputBorder()),
          items: [
            for (final m in const ['Banka (IBAN)', 'Papara', 'USDT (TRC20)', 'Western Union'])
              DropdownMenuItem(value: m, child: Text(tx(m))),
            DropdownMenuItem(value: 'Diğer', child: Text(tx('Diğer'))),
          ],
          onChanged: (v) => setState(() => _method = v ?? _method),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _account,
          maxLength: 300,
          maxLines: 3,
          decoration: InputDecoration(
            labelText: tx('Ödeme bilgisi'),
            hintText: tx('Ad soyad ve IBAN ya da cüzdan adresi'),
            border: const OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 8),
        Text(tx('Ödeme bilgin yalnızca yönetime görünür. Talep sonuçlanana kadar vazgeçebilirsin.'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
        const SizedBox(height: 16),
        FilledButton(onPressed: _busy ? null : _send, child: Text(tx('Gönder'))),
      ]),
    );
  }
}

/// Bayiye gönderim formu: bayi seçilir, tutar girilir. Anında işlenir ve geri alınamaz.
class _UsdDealerForm extends StatefulWidget {
  final int balance;
  final int min;
  final int coinsPerUsd;
  const _UsdDealerForm({required this.balance, required this.min, required this.coinsPerUsd});

  @override
  State<_UsdDealerForm> createState() => _UsdDealerFormState();
}

class _UsdDealerFormState extends State<_UsdDealerForm> {
  final _amount = TextEditingController();
  final _search = TextEditingController();
  List<Map<String, dynamic>> _dealers = const [];
  Map<String, dynamic>? _picked;
  bool _loading = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _loadDealers();
  }

  @override
  void dispose() {
    _amount.dispose();
    _search.dispose();
    super.dispose();
  }

  Future<void> _loadDealers() async {
    try {
      final r = await Api.get('/api/usd/dealers');
      if (!mounted) return;
      setState(() {
        _dealers = listOf(r['dealers']);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      toast(context, errorText(e), error: true);
    }
  }

  Future<void> _send() async {
    final dealer = _picked;
    if (dealer == null) {
      toast(context, tx('Önce bir bayi seç.'), error: true);
      return;
    }
    final cents = parseUsdCents(_amount.text);
    if (cents == null || cents < widget.min) {
      toast(context, tx('En az {a} gönderebilirsin.', {'a': usdText(widget.min)}), error: true);
      return;
    }
    if (cents > widget.balance) {
      toast(context, tx('Bakiyen yetersiz.'), error: true);
      return;
    }
    final ok = await confirm(
      context,
      tx('{a}, {n} adlı bayiye gönderilsin mi? Bu işlem ANINDA yapılır ve GERİ ALINAMAZ. Paranı bayiden kendin alırsın.', {'a': usdText(cents), 'n': '${dealer['name']}'}),
      action: tx('Gönder'),
      destructive: true,
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    final r = await guard(context, () => Api.postOnce('/api/usd/dealer-transfers', {'dealerId': dealer['id'], 'amountCents': cents}));
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) {
      toast(context, tx('Gönderildi.'));
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.text.trim().toLowerCase();
    final shown = [
      for (final d in _dealers)
        if (q.isEmpty || '${d['name']}'.toLowerCase().contains(q) || '${d['username']}'.toLowerCase().contains(q)) d,
    ];
    final cents = parseUsdCents(_amount.text) ?? 0;
    return Scaffold(
      appBar: AppBar(title: Text(tx('Bayiye gönder'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(tx('Bakiye: {a}', {'a': usdText(widget.balance)}), style: const TextStyle(color: Pal.textDim)),
        const SizedBox(height: 12),
        TextField(
          controller: _amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]'))],
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(labelText: tx('Tutar (dolar)'), border: const OutlineInputBorder()),
        ),
        if (cents > 0)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              tx('Bayinin stokuna geçecek: {c} Coin', {'c': '${(cents * widget.coinsPerUsd) ~/ 100}'}),
              style: const TextStyle(color: Pal.textDim, fontSize: 12),
            ),
          ),
        const SizedBox(height: 14),
        TextField(
          controller: _search,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: tx('Bayi ara'), border: const OutlineInputBorder()),
        ),
        const SizedBox(height: 8),
        if (_loading) const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
        if (!_loading && shown.isEmpty) Padding(padding: const EdgeInsets.all(20), child: Center(child: Text(tx('Bayi bulunamadı.'), style: const TextStyle(color: Pal.textDim)))),
        for (final d in shown)
          Container(
            margin: const EdgeInsets.only(bottom: 6),
            decoration: BoxDecoration(
              color: Pal.surface,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: _picked?['id'] == d['id'] ? Pal.gold : Pal.outline, width: _picked?['id'] == d['id'] ? 2 : 1),
            ),
            child: Material(
              type: MaterialType.transparency,
              child: ListTile(
                onTap: () => setState(() => _picked = d),
                leading: const Icon(Icons.storefront_outlined, color: Pal.gold),
                title: Text('${d['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text('@${d['username']}', style: const TextStyle(color: Pal.textDim)),
                trailing: _picked?['id'] == d['id'] ? const Icon(Icons.check_circle, color: Pal.gold) : null,
              ),
            ),
          ),
        const SizedBox(height: 8),
        Text(tx('Gönderim anında yapılır ve geri alınamaz. Bayiyle önceden anlaş.'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
        const SizedBox(height: 14),
        FilledButton(onPressed: _busy ? null : _send, child: Text(tx('Gönder'))),
      ]),
    );
  }
}
