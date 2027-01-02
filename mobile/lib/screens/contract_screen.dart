import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/device_info.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/doc_text.dart';

/// Sözleşme (yayıncı, ajans sahibi, Coin bayisi, Davet Merkezi): siyah-altın sayfa, ortada sözleşmenin adı.
///
/// Ajans sözleşmesi Ajans Kur sayfasında [showContractSheet] ile okunur; yayıncı anlaşması ajans davetini kabul ederken kabul
/// edilir (davet kartındaki bağlantı bu ekranı salt okunur açar). Kabul düğmesi metin sonuna kadar okununca açılır. Sunucu,
/// gösterilen metnin özetini (sha256) kendi metniyle karşılaştırır ve kim / hangi sürüm / ne zaman kaydını değiştirilemez tutar.
Future<bool> openContract(BuildContext context, String kind, {bool readOnly = false}) async {
  final r = await Navigator.of(context).push<bool>(MaterialPageRoute(fullscreenDialog: !readOnly, builder: (_) => ContractScreen(kind: kind, readOnly: readOnly)));
  return r == true;
}

class ContractScreen extends StatefulWidget {
  final String kind;
  final bool readOnly;
  const ContractScreen({super.key, required this.kind, this.readOnly = false});

  @override
  State<ContractScreen> createState() => _ContractScreenState();
}

class _ContractScreenState extends State<ContractScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await Api.get('/api/contracts/${widget.kind}');
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  Future<void> _accept() async {
    final d = _data;
    if (d == null || _busy) return;
    setState(() => _busy = true);
    try {
      final r = await Api.post('/api/contracts/${widget.kind}/accept', {'sha256': d['sha256'], 'device': await DeviceInfo.collect()});
      if (!mounted) return;
      toast(context, tx('Sözleşme kabul edildi · {no}', {'no': '${r['contractNo'] ?? ''}'}));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      // Metin bu arada güncellendiyse yenisi yüklenir.
      if (e is ApiException && e.statusCode == 409) {
        setState(() => _data = null);
        _load();
      }
      toast(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(
        backgroundColor: Pal.bg,
        surfaceTintColor: Colors.transparent,
        centerTitle: true,
        titleSpacing: 0,
        leadingWidth: 44,
        title: Text(
          d == null ? tx('Sözleşme') : '${d['title']}',
          maxLines: 2,
          textAlign: TextAlign.center,
          style: const TextStyle(color: Pal.text, fontSize: 15, height: 1.25, fontWeight: FontWeight.w800),
        ),
        actions: const [SizedBox(width: 44)], // başlık, geri okuna rağmen ortada dursun
      ),
      body: _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                  const SizedBox(height: 14),
                  GoldPill(label: tx('Tekrar dene'), onTap: _load),
                ]),
              ),
            )
          : d == null
              ? const Center(child: CircularProgressIndicator())
              : ReadToEnd(
                  key: ValueKey(d['sha256']),
                  padding: const EdgeInsets.fromLTRB(18, 4, 18, 28),
                  child: SelectionArea(child: DocText('${d['text']}', justify: true)),
                  footer: (_, done) => widget.readOnly
                      ? const SizedBox.shrink()
                      : SafeArea(
                          top: false,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(18, 10, 18, 14),
                            child: Column(mainAxisSize: MainAxisSize.min, children: [
                              if (!done) const ReadHint(),
                              GoldPill(label: tx('Şartları kabul edin'), busy: _busy, onTap: done ? _accept : null),
                            ]),
                          ),
                        ),
                ),
    );
  }
}

/// "Okumayı bitirmek için sonuna kadar kaydırın." (metin bitince kaybolur).
class ReadHint extends StatelessWidget {
  const ReadHint({super.key});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Icon(Icons.vertical_align_bottom_rounded, size: 16, color: Pal.cyan),
          const SizedBox(width: 6),
          Flexible(child: Text(tx('Okumayı bitirmek için sonuna kadar kaydırın.'), style: const TextStyle(color: Pal.cyan, fontSize: 13))),
        ]),
      );
}

/// Altın hap düğme (Ajans Kur ve sözleşme penceresi). [onTap] null ise soluk görünür.
class GoldPill extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  final bool busy;
  const GoldPill({super.key, required this.label, required this.onTap, this.busy = false});

  @override
  Widget build(BuildContext context) {
    final off = onTap == null && !busy;
    return Semantics(
      button: true,
      enabled: !off && !busy,
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(28),
          color: off ? Pal.surfaceHi : null,
          gradient: off ? null : const LinearGradient(colors: [Color(0xFFFFE08A), Pal.cyan, Color(0xFFD9971A)]),
          border: Border.all(color: off ? Pal.outline : const Color(0x80FFF1C2)),
          boxShadow: off ? null : const [BoxShadow(color: Color(0x4DF2B92A), blurRadius: 16, offset: Offset(0, 5))],
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            borderRadius: BorderRadius.circular(28),
            onTap: busy ? null : onTap,
            child: SizedBox(
              height: 52,
              width: double.infinity,
              child: Center(
                child: busy
                    ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Pal.onBright))
                    : Text(label, style: TextStyle(color: off ? Pal.textDim : Pal.onBright, fontSize: 17, fontWeight: FontWeight.w800)),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Alttan açılan sözleşme (Ajans Kur). Metin sonuna kadar kaydırılınca "Şartları kabul edin" açılır.
/// Dönüş: okunup kabul edilen metnin özeti (sha256), vazgeçilirse null. Kabul kaydı, bu özetle yapılan işlemde sunucuda yazılır.
Future<String?> showContractSheet(BuildContext context, String kind) => showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      enableDrag: false, // kaydırma metne gider; pencere dışına dokununca ya da geri tuşuyla kapanır
      backgroundColor: Colors.transparent,
      builder: (_) => _ContractSheet(kind: kind),
    );

class _ContractSheet extends StatefulWidget {
  final String kind;
  const _ContractSheet({required this.kind});

  @override
  State<_ContractSheet> createState() => _ContractSheetState();
}

class _ContractSheetState extends State<_ContractSheet> {
  Map<String, dynamic>? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await Api.get('/api/contracts/${widget.kind}');
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Container(
      height: MediaQuery.sizeOf(context).height * 0.72,
      clipBehavior: Clip.antiAlias,
      decoration: const BoxDecoration(
        color: Color(0xFF110E08),
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        border: Border(top: BorderSide(color: Pal.outline), left: BorderSide(color: Pal.outline), right: BorderSide(color: Pal.outline)),
      ),
      child: SafeArea(
        top: false,
        child: d == null
            ? Center(
                child: _error == null
                    ? const CircularProgressIndicator()
                    : Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(mainAxisSize: MainAxisSize.min, children: [
                          Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                          const SizedBox(height: 14),
                          GoldPill(label: tx('Tekrar dene'), onTap: _load),
                        ]),
                      ),
              )
            : ReadToEnd(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(0, 14, 0, 16),
                    child: Text('${d['title']}', textAlign: TextAlign.center, style: const TextStyle(color: DocText.gold, fontSize: 18, fontWeight: FontWeight.w900)),
                  ),
                  DocText('${d['text']}', justify: true),
                ]),
                footer: (_, done) => Padding(
                  padding: const EdgeInsets.fromLTRB(18, 10, 18, 14),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    const ReadHint(),
                    GoldPill(label: tx('Şartları kabul edin'), onTap: done ? () => Navigator.of(context).pop('${d['sha256']}') : null),
                  ]),
                ),
              ),
      ),
    );
  }
}

/// Sözleşmelerim: durum (kabul edildi / güncel sürüm bekliyor) ve kabul edilen sözleşmeler (metin uygulamada okunur).
class MyContractsScreen extends StatefulWidget {
  const MyContractsScreen({super.key});

  @override
  State<MyContractsScreen> createState() => _MyContractsScreenState();
}

class _MyContractsScreenState extends State<MyContractsScreen> {
  List<Map<String, dynamic>> _status = [];
  List<Map<String, dynamic>> _acc = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await guard(context, () async => (await Api.get('/api/contracts'), await Api.get('/api/contracts/acceptances')));
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (r != null) {
        _status = listOf(r.$1['contracts']);
        _acc = listOf(r.$2['acceptances']);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tx('Sözleşmelerim'))),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(children: [
                for (final s in _status)
                  ListTile(
                    title: Text('${s['title']}'),
                    subtitle: Text(s['published'] != true
                        ? tx('Henüz yayımlanmadı')
                        : s['upToDate'] == true
                            ? tx('Güncel sürüm kabul edildi ({v})', {'v': '${s['version']}'})
                            : s['accepted'] == null
                                ? tx('Kabulünüzü bekliyor')
                                : tx('Yeni sürüm ({v}) kabulünüzü bekliyor', {'v': '${s['version']}'})),
                    trailing: s['published'] == true && s['upToDate'] != true ? FilledButton(onPressed: () async {
                      if (await openContract(context, '${s['kind']}')) _load();
                    }, child: Text(tx('Oku ve kabul et'))) : null,
                  ),
                if (_acc.isNotEmpty) Padding(padding: const EdgeInsets.fromLTRB(16, 16, 16, 4), child: Text(tx('Kabul ettiğiniz sözleşmeler'), style: const TextStyle(fontWeight: FontWeight.w700))),
                for (final a in _acc)
                  ListTile(
                    leading: const Icon(Icons.verified_outlined),
                    title: Text('${a['contractNo']} · ${tx('Sürüm')} ${a['version']}'),
                    subtitle: Text('${a['acceptedAt']}'.replaceFirst('T', ' ').split('.').first),
                    onTap: () => openContract(context, '${a['kind']}', readOnly: true),
                  ),
                if (_status.isEmpty && _acc.isEmpty) Padding(padding: const EdgeInsets.all(24), child: Text(tx('Size ait bir sözleşme yok.'))),
              ]),
            ),
    );
  }
}

/// Sözleşmeler artık açılışta peş peşe GÖSTERİLMEZ. Yayıncılık/ajans/bayilik gibi işlemlere girildiğinde sunucu kabulü
/// OTOMATİK kaydeder (contracts.service.js → ensureAutoAccept); kullanıcı metni yalnızca isterse (Sözleşmelerim) görür.
/// `required` yalnızca eski sunucuyla geriye dönük uyum için durur: sunucu bir istekte 428 contract_required dönerse
/// main.dart buradan ekranı açar. Güncel sunucu 428 döndürmez.
class ContractGate {
  static bool _open = false;

  static Future<void> required(BuildContext context, String kind) async {
    if (_open) return;
    _open = true;
    try {
      await openContract(context, kind);
    } finally {
      _open = false;
    }
  }
}
