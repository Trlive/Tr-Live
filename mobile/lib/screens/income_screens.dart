import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import 'usd_wallet_screen.dart' show UsdSendCard;
import '../services/api.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/app_webview_modal.dart';
import 'misc_screens.dart';
import '../hybrid/sdui/v2/sdui_screen_view.dart';

String _two(int n) => n.toString().padLeft(2, '0');

String _dm(dynamic iso) {
  final d = DateTime.tryParse((iso ?? '').toString())?.toLocal();
  if (d == null) return '-';
  return '${_two(d.day)} - ${_two(d.hour)}:${_two(d.minute)}';
}

String _span(num seconds) {
  final s = seconds.toInt();
  final h = s ~/ 3600;
  final m = (s % 3600) ~/ 60;
  if (h > 0) return m > 0 ? tx('{v1} Sa {v2} Dk', {'v1': h, 'v2': m}) : tx('{v1} Sa', {'v1': h});
  if (m > 0) return tx('{v1} Dk', {'v1': m});
  return tx('{v1} Sn', {'v1': s});
}

/// Gelir Merkezi: mevcut elmas, son kazançlar, Elmas Bozdurma ve Para Çekme.
class IncomeCenterScreen extends StatefulWidget {
  const IncomeCenterScreen({super.key});

  @override
  State<IncomeCenterScreen> createState() => _IncomeCenterScreenState();
}

class _IncomeCenterScreenState extends State<IncomeCenterScreen> {
  int _version = 0;
  // Canlı Kayıt ve Para Çekme yalnızca onaylı yayıncılara görünür.
  final _host = ValueNotifier<bool>(false);

  @override
  void dispose() {
    _host.dispose();
    super.dispose();
  }

  Future<Map<String, dynamic>> _load() async {
    // İstekler aynı anda gönderilir (sırayla beklenmez).
    final hostF = Api.get('/api/broadcaster/me').then((b) => mapOf(b['broadcaster'])).catchError((_) => null);
    final res = await Future.wait([Api.get('/api/me'), Api.get('/api/me/wallet', query: {'limit': '60'})]);
    final me = mapOf(res[0]['user']) ?? {};
    Session.me.value = me;
    final w = res[1];
    final recent = listOf(w['transactions']).where((t) => t['type'] == 'gift_received').take(8).toList();
    final b = await hostF;
    final host = b?['status'] == 'approved';
    if (mounted) _host.value = host;
    return {'me': me, 'recent': recent, 'host': host, 'withdraw': host && withdrawEligible(b!)};
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(tx('Gelir Merkezi')),
        actions: [
          ValueListenableBuilder<bool>(
            valueListenable: _host,
            builder: (context, host, _) => !host
                ? const SizedBox.shrink()
                : Padding(
                    padding: const EdgeInsets.only(right: 10),
                    child: FilledButton(
                      style: FilledButton.styleFrom(backgroundColor: Pal.cyan, foregroundColor: Pal.onBright, shape: const StadiumBorder()),
                      onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const BroadcastSummaryScreen())),
                      child: Text(tx('Canlı Kayıt')),
                    ),
                  ),
          ),
        ],
      ),
      body: AsyncBody<Map<String, dynamic>>(
        version: _version,
        load: _load,
        builder: (context, data, reload) {
          final me = mapOf(data['me']) ?? {};
          final recent = listOf(data['recent']);
          final diamonds = (me['diamonds'] ?? 0).toString();
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), gradient: const LinearGradient(colors: [Color(0xFF0B5FFF), Color(0xFF22D3EE)], begin: Alignment.topLeft, end: Alignment.bottomRight)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(tx('Mevcut Elmas'), style: TextStyle(color: Colors.white70, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 8),
                  Row(children: [
                    const Icon(Icons.diamond, color: Colors.white, size: 38),
                    const SizedBox(width: 10),
                    Expanded(child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(fmtNumber(diamonds), style: const TextStyle(color: Colors.white, fontSize: 36, fontWeight: FontWeight.w900)))),
                  ]),
                  const SizedBox(height: 6),
                  Text(tx('Aldığın her hediyenin değerinde elmas kazanırsın. 5 Elmas = 1 Coin.'), style: TextStyle(color: Colors.white70, fontSize: 12)),
                ]),
              ),
              SduiScreenView.slot('agency'), // panelden duyuru / yardım bağlantısı (yayın yoksa görünmez)
              const SizedBox(height: 16),
              Row(children: [
                Expanded(
                  child: _bigBtn(tx('Elmas Bozdurma'), kGoldDeep, () async {
                    await WalletScreen.exchange(context, diamonds, () async => setState(() => _version++));
                  }),
                ),
                // Para Çekme: maaş bilgileri + dolar gönderme (bayi / admin) burada.
                const SizedBox(width: 12),
                Expanded(child: _bigBtn(tx('Para Çekme'), const [Color(0xFF05C150), Color(0xFF22E85F)], () => Navigator.push(context, MaterialPageRoute(builder: (_) => const WithdrawScreen())))),
              ]),
              const SizedBox(height: 20),
              Row(children: [
                Expanded(child: Text(tx('Son kazançlar'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const WalletScreen())), child: Text(tx('Tüm hareketler'))),
              ]),
              if (recent.isEmpty)
                Padding(padding: EdgeInsets.all(12), child: Text(tx('Henüz hediye almadın.'), style: TextStyle(color: Pal.textDim)))
              else
                for (final t in recent)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const CircleAvatar(backgroundColor: Color(0x3322D3EE), child: Icon(Icons.card_giftcard, color: Pal.cyan)),
                    title: Text((t['description'] ?? tx('Hediye')).toString(), maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text(_dm(t['createdAt']), style: const TextStyle(fontSize: 12)),
                    trailing: Text('+${fmtNumber(t['diamondAmount'])} 💎', style: const TextStyle(color: Colors.lightBlueAccent, fontWeight: FontWeight.w800)),
                  ),
            ]),
          );
        },
      ),
    );
  }

  Widget _bigBtn(String label, List<Color> colors, VoidCallback onTap) => InkWell(
        borderRadius: BorderRadius.circular(30),
        onTap: onTap,
        child: Container(
          height: 54,
          alignment: Alignment.center,
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(30), gradient: LinearGradient(colors: colors)),
          child: Text(label, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16)),
        ),
      );
}

/// Yayın Özeti: aylık (ay seçilebilir) ve günlük kazanç / yayın süresi.
class BroadcastSummaryScreen extends StatefulWidget {
  const BroadcastSummaryScreen({super.key});

  @override
  State<BroadcastSummaryScreen> createState() => _BroadcastSummaryScreenState();
}

class _BroadcastSummaryScreenState extends State<BroadcastSummaryScreen> {
  String? _month; // YYYY-MM

  List<String> get _months {
    final now = DateTime.now();
    return [for (var i = 0; i < 12; i++) () {
      final d = DateTime(now.year, now.month - i, 1);
      return '${d.year}-${_two(d.month)}';
    }()];
  }

  Widget _block(String title, String right, Map<String, dynamic> b, {Widget? trailing}) {
    Widget line(String l, dynamic v, {bool dia = true, double size = 14, FontWeight w = FontWeight.w500}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [Expanded(child: Text(l, style: TextStyle(fontSize: size, fontWeight: w))), Text('${fmtNumber(v)}${dia ? ' 💎' : ''}', style: TextStyle(fontSize: size, fontWeight: w))]),
        );
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
          const Spacer(),
          if (trailing != null) trailing else Text(right, style: const TextStyle(color: Pal.textDim, fontWeight: FontWeight.w600)),
        ]),
        const SizedBox(height: 10),
        Text(tx('Toplam Elmas: {v1} 💎', {'v1': fmtNumber(b['totalDiamonds'])}), style: const TextStyle(color: Colors.lightBlueAccent, fontSize: 18, fontWeight: FontWeight.w900)),
        const SizedBox(height: 8),
        Text(tx('Canlı Yayın Gelirleri'), style: TextStyle(fontWeight: FontWeight.w700)),
        line(tx('Video yayın'), b['videoDiamonds']),
        line(tx('Sesli yayın'), b['audioDiamonds']),
        const Divider(height: 22),
        line(tx('Geçerli Aktif Gün'), tx('{v1} Gün', {'v1': b['activeDays']}), dia: false, size: 15, w: FontWeight.w800),
        line(tx('Geçerli Aktif Süre'), tx('{v1} Dakika', {'v1': b['activeMinutes']}), dia: false, size: 15, w: FontWeight.w800),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tx('Yayın Özeti'))),
      body: AsyncBody<Map<String, dynamic>>(
        key: ValueKey(_month),
        load: () async => await Api.get('/api/me/earnings/summary', query: {if (_month != null) 'month': _month!}),
        builder: (context, d, reload) {
          final month = (d['month'] ?? '').toString();
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              _block(
                tx('Aylık'),
                month,
                mapOf(d['monthly']) ?? {},
                trailing: DropdownButton<String>(
                  value: _months.contains(month) ? month : null,
                  underline: const SizedBox.shrink(),
                  items: [for (final m in _months) DropdownMenuItem(value: m, child: Text('${m.substring(5)}/${m.substring(0, 4)}'))],
                  onChanged: (v) => setState(() => _month = v),
                ),
              ),
              _block(tx('Günlük'), (d['today'] ?? '').toString().split('-').reversed.join('.'), mapOf(d['daily']) ?? {}),
              InkWell(
                borderRadius: BorderRadius.circular(16),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const BroadcastHistoryScreen())),
                child: Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline)),
                  child: Row(children: [Expanded(child: Text(tx('Canlı yayın geçmişi'), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800))), Icon(Icons.chevron_right)]),
                ),
              ),
            ]),
          );
        },
      ),
    );
  }
}

/// Canlı yayın geçmişi: Video ve Sesli sekmeleri, özet kutuları ve sayfalı tablo.
class BroadcastHistoryScreen extends StatefulWidget {
  const BroadcastHistoryScreen({super.key});

  @override
  State<BroadcastHistoryScreen> createState() => _BroadcastHistoryScreenState();
}

class _BroadcastHistoryScreenState extends State<BroadcastHistoryScreen> {
  String _type = 'video';
  int _offset = 0;

  @override
  Widget build(BuildContext context) {
    Widget tab(String t, String label) => Expanded(
          child: InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: () => setState(() {
              _type = t;
              _offset = 0;
            }),
            child: Container(
              height: 38,
              alignment: Alignment.center,
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(8), color: _type == t ? const Color(0xFF0B5FFF) : Colors.white12),
              child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
            ),
          ),
        );
    return Scaffold(
      appBar: AppBar(title: Text(tx('Canlı Yayın Geçmişi'))),
      body: AsyncBody<Map<String, dynamic>>(
        key: ValueKey('$_type-$_offset'),
        load: () async => await Api.get('/api/me/earnings/history', query: {'type': _type, 'offset': '$_offset'}),
        builder: (context, d, reload) {
          final totals = mapOf(d['totals']) ?? {};
          final sessions = listOf(d['sessions']);
          Widget stat(String l, String v) => Expanded(
                child: Container(
                  margin: const EdgeInsets.symmetric(horizontal: 3),
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  decoration: BoxDecoration(color: const Color(0x3322D3EE), borderRadius: BorderRadius.circular(6)),
                  child: Column(children: [Text(l, style: const TextStyle(fontSize: 11, color: Pal.textDim)), const SizedBox(height: 2), FittedBox(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w800)))]),
                ),
              );
          return ListView(padding: const EdgeInsets.all(14), children: [
            Row(children: [tab('video', tx('Video Yayın')), const SizedBox(width: 8), tab('audio', tx('Sesli Yayın'))]),
            const SizedBox(height: 14),
            Text(_type == 'video' ? tx('VİDEO CANLI YAYIN') : tx('SESLİ CANLI YAYIN'), style: const TextStyle(fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            Row(children: [
              stat(tx('Aktif Gün'), '${totals['activeDays'] ?? 0}'),
              stat(tx('Yayın Süresi'), tx('{n} dk', {'n': totals['minutes'] ?? 0})),
              stat(tx('Toplam Elmas'), fmtNumber(totals['diamonds'])),
            ]),
            const SizedBox(height: 16),
            Container(
              decoration: BoxDecoration(border: Border.all(color: Pal.outline), borderRadius: BorderRadius.circular(8)),
              child: Column(children: [
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 8),
                  decoration: const BoxDecoration(color: Color(0xFF0B5FFF), borderRadius: BorderRadius.vertical(top: Radius.circular(8))),
                  child: Row(children: [
                    Expanded(child: Text(tx('Başlama'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12))),
                    Expanded(child: Text(tx('Bitirme'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12))),
                    Expanded(child: Text(tx('Süre'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12))),
                    Expanded(child: Text(tx('Elmas'), textAlign: TextAlign.end, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12))),
                  ]),
                ),
                if (sessions.isEmpty) Padding(padding: EdgeInsets.all(20), child: Text(tx('Kayıt yok.'), style: TextStyle(color: Pal.textDim))),
                for (final s in sessions)
                  Container(
                    padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 8),
                    decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Pal.outline, width: 0.6))),
                    child: Row(children: [
                      Expanded(child: Text(_dm(s['startedAt']), style: const TextStyle(fontSize: 12))),
                      Expanded(child: Text(s['endedAt'] == null ? tx('Sürüyor') : _dm(s['endedAt']), style: const TextStyle(fontSize: 12))),
                      Expanded(child: Text(_span((s['seconds'] as num?) ?? 0), style: const TextStyle(fontSize: 12))),
                      Expanded(child: Text('${fmtNumber(s['diamonds'])} 💎', textAlign: TextAlign.end, style: const TextStyle(fontSize: 12))),
                    ]),
                  ),
              ]),
            ),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              IconButton(onPressed: _offset == 0 ? null : () => setState(() => _offset = (_offset - 10).clamp(0, 1 << 30)), icon: const Icon(Icons.chevron_left)),
              IconButton(onPressed: d['hasMore'] == true ? () => setState(() => _offset += 10) : null, icon: const Icon(Icons.chevron_right)),
            ]),
          ]);
        },
      ),
    );
  }
}

/// Para çekme hakkı: onaylı yayıncı bu dönemde kotayı doldurup maaş hak etti (tahmini maaş > 0) ya da kapanmış dönemden
/// ödenmemiş maaşı var. Sunucu "withdrawEligible" gönderir; eski sunucuda tahmini maaşa bakılır.
bool withdrawEligible(Map<String, dynamic> b) {
  if (b['status'] != 'approved') return false;
  final e = b['withdrawEligible'];
  if (e is bool) return e;
  final cents = BigInt.tryParse('${mapOf(b['progress'])?['estimatedCents'] ?? 0}') ?? BigInt.zero;
  return cents > BigInt.zero;
}

/// Para Çekme: yayıncı maaşı (tahmini) ve ödeme koşulları. Ödeme, kimlik doğrulaması sonrası yönetim/ajans tarafından yapılır.
class WithdrawScreen extends StatelessWidget {
  const WithdrawScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tx('Para Çekme'))),
      body: AsyncBody<Map<String, dynamic>>(
        load: () async => await Api.get('/api/broadcaster/me'),
        builder: (context, d, reload) {
          final b = mapOf(d['broadcaster']);
          // Dolar gönderme (bayi / admin) herkese açık; yayıncı maaşı bilgileri yalnızca hak eden yayıncıya.
          Widget withSend(Widget w) => ListView(padding: const EdgeInsets.all(16), children: [const UsdSendCard(), w]);
          if (b == null || b['status'] != 'approved') {
            return withSend(Center(child: Padding(padding: EdgeInsets.all(24), child: Text(tx('Para çekme yalnızca onaylı yayıncılar içindir. Yayıncı olmak için bir ajansın seni davet etmesi gerekir.\n\nElmaslarını Gelir Merkezi\'ndeki "Elmas Bozdurma" ile coin\'e çevirebilirsin.'), textAlign: TextAlign.center, style: TextStyle(color: Pal.textDim, height: 1.4)))));
          }
          if (!withdrawEligible(b)) {
            return withSend(Center(child: Padding(padding: EdgeInsets.all(24), child: Text(tx('Para çekme, maaş kotasını doldurup maaş hak ettiğinde açılır.\n\nKotanı ve kalan elmasını Yayıncı Merkezi\'nden görebilirsin.'), textAlign: TextAlign.center, style: TextStyle(color: Pal.textDim, height: 1.4)))));
          }
          final p = mapOf(b['progress']) ?? {};
          final cur = (p['currency'] ?? 'USD').toString();
          final kyc = (b['kycStatus'] ?? 'none').toString();
          const kycText = {'none': 'Doğrulanmadı', 'pending': 'İnceleniyor', 'approved': 'Onaylı', 'rejected': 'Reddedildi'};
          final unpaid = BigInt.tryParse('${b['unpaidSalaryCents'] ?? 0}') ?? BigInt.zero;
          return ListView(padding: const EdgeInsets.all(16), children: [
            const UsdSendCard(),
            Row(children: [
              Expanded(child: _card(tx('Bu dönem tahmini maaş'), fmtMoney(p['estimatedCents'] ?? 0, cur), kGoldDeep)),
              const SizedBox(width: 12),
              Expanded(child: _card(tx('Toplam elmas'), fmtNumber(b['totalDiamonds']), const [Color(0xFF3A2E14), Color(0xFF6B5320)])),
            ]),
            // Kapanmış dönemlerden hak edilip henüz ödenmemiş maaş.
            if (unpaid > BigInt.zero) ...[
              const SizedBox(height: 12),
              _card(tx('Ödenmeyi bekleyen maaş'), fmtMoney(b['unpaidSalaryCents'], cur), const [Color(0xFF05833A), Color(0xFF16B95A)]),
            ],
            const SizedBox(height: 16),
            if (mapOf(b['salaryStatus']) != null) ...[SalaryStatusCard(status: mapOf(b['salaryStatus'])!, currency: cur), const SizedBox(height: 10)],
            ListTile(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Pal.outline)),
              leading: Icon(Icons.verified_user_outlined, color: kyc == 'approved' ? Colors.greenAccent : Colors.amber),
              title: Text(tx('Kimlik doğrulama')),
              subtitle: Text(tx(kycText[kyc] ?? kyc)),
              trailing: kyc == 'none' || kyc == 'rejected'
                  ? TextButton(
                      onPressed: () async {
                        final r = await guard(context, () => Api.post('/api/me/kyc/request'));
                        if (r != null && context.mounted) {
                          toast(context, tx('Başvurunuz alındı.'));
                          await reload();
                        }
                      },
                      child: Text(tx('Başvur')))
                  : null,
            ),
            const SizedBox(height: 10),
            ListTile(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Pal.outline)),
              leading: const Icon(Icons.receipt_long, color: Pal.cyan),
              title: Text(tx('Maaş özetlerim')),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => hostCenterPage(tab: 'history'))),
            ),
            const SizedBox(height: 16),
            Text(tx('Kota dolunca maaşın ay içinde birkaç dakikada bir Fasulye olarak yatar. Ay sonunda kota kadar elmas maaşa çevrilir, kalan elmasın otomatik Coin olur (5 Elmas = 1 Coin). Kota dolmazsa maaş yatmaz, elmasın tamamı Coin\'e çevrilir. Fasulyeni Coin\'e çevirebilirsin; para çekmek için telefonunu doğrulaman gerekir.'), style: TextStyle(color: Pal.textDim, fontSize: 12, height: 1.4)),
          ]);
        },
      ),
    );
  }

  Widget _card(String label, String value, List<Color> colors) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), gradient: LinearGradient(colors: colors)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(color: Colors.white70, fontSize: 12)),
          const SizedBox(height: 6),
          FittedBox(fit: BoxFit.scaleDown, child: Text(value, style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w900))),
        ]),
      );
}

/// "Maaşım neden yatmadı?" — sunucunun teşhisi (/api/broadcaster/me → salaryStatus). Engel yoksa yatan avansı gösterir.
class SalaryStatusCard extends StatelessWidget {
  final Map<String, dynamic> status;
  final String currency;
  const SalaryStatusCard({super.key, required this.status, required this.currency});

  @override
  Widget build(BuildContext context) {
    final reasons = listOf(status['reasons']);
    final ok = status['ok'] == true;
    final paid = status['paidCents'] ?? 0;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Pal.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: ok ? Colors.greenAccent : (reasons.isEmpty ? Pal.outline : Colors.amber)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(ok ? Icons.check_circle_outline : Icons.info_outline, color: ok ? Colors.greenAccent : Colors.amber, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text(ok ? tx('Maaşın otomatik yatıyor') : tx('Maaş durumu'), style: const TextStyle(fontWeight: FontWeight.w800))),
          Text(tx('Bu ay yatan: {v1}', {'v1': fmtMoney(paid, currency)}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
        ]),
        for (final r in reasons)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Padding(padding: EdgeInsets.only(top: 2), child: Icon(Icons.warning_amber_rounded, size: 16, color: Colors.amber)),
              const SizedBox(width: 6),
              Expanded(child: Text('${mapOf(r)?['text'] ?? ''}', style: const TextStyle(fontSize: 12.5, height: 1.35))),
            ]),
          ),
        if (ok)
          Padding(
            padding: EdgeInsets.only(top: 6),
            child: Text(tx('Kota doldukça maaşın birkaç dakika içinde Fasulye cüzdanına eklenir.'), style: TextStyle(color: Pal.textDim, fontSize: 12)),
          ),
      ]),
    );
  }
}
