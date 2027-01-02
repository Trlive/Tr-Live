import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../data/countries.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/device_info.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/app_webview_modal.dart';
import '../widgets/common.dart';
import '../widgets/country_sheet.dart';
import '../widgets/doc_text.dart';
import 'contract_screen.dart';
import 'verify_screens.dart';

/// Ajans Kur: tanıtım → sonuna kadar okunan sözleşme → form (telefonu doğrulanmamışsa telefon bağlama) → ajans açılır.
/// Panelde "yönetici onayı" seçiliyse ajans yerine başvuru oluşur ve durumu burada görünür.

/// Görselin kenarı [Pal.bg] rengindedir; sayfayla birleşir.
final _card = BoxDecoration(
  borderRadius: BorderRadius.circular(16),
  gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF2A2011), Pal.surface]),
  border: Border.all(color: Pal.outline),
);

class AgencyCreateScreen extends StatefulWidget {
  const AgencyCreateScreen({super.key});

  @override
  State<AgencyCreateScreen> createState() => _AgencyCreateScreenState();
}

class _AgencyCreateScreenState extends State<AgencyCreateScreen> {
  Map<String, dynamic>? _info;
  String? _error;
  String? _sha; // okunup kabul edilen sözleşme metninin özeti

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await Api.get('/api/agencies/create-info');
      if (!mounted) return;
      if (d['owned'] != null) {
        // Ajansı zaten var (ör. yönetici açtı): doğrudan Ajans Merkezi.
        Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => agencyCenterPage()));
        return;
      }
      setState(() => _info = d);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<bool> _read() async {
    final sha = await showContractSheet(context, 'agency');
    if (sha != null && mounted) setState(() => _sha = sha);
    return sha != null && mounted;
  }

  Future<void> _create() async {
    if (_sha == null && !await _read()) return;
    if (!mounted) return;
    final r = await Navigator.of(context).push<_Result>(MaterialPageRoute(builder: (_) => _AgencyForm(info: _info!, sha: _sha!)));
    if (!mounted || r == null) return;
    if (r.contractChanged) {
      setState(() => _sha = null);
      await _read();
    } else if (r.agency != null) {
      await Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => _AgencyReady(agency: r.agency!)));
    } else {
      await _load(); // başvuru alındı: durum görünür
    }
  }

  Widget _box(String title, String text) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 9),
        padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
        decoration: BoxDecoration(color: const Color(0xFF0F0C07), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x664D3C1C))),
        child: Text.rich(
          TextSpan(children: [TextSpan(text: '$title: ', style: const TextStyle(color: Pal.cyan, fontWeight: FontWeight.w800)), TextSpan(text: text)]),
          style: const TextStyle(color: Pal.text, fontSize: 14.5, height: 1.45, fontWeight: FontWeight.w500),
        ),
      );

  Widget _bottom() {
    final d = _info;
    if (d == null) {
      return _error == null
          ? const Padding(padding: EdgeInsets.all(18), child: Center(child: CircularProgressIndicator()))
          : Column(mainAxisSize: MainAxisSize.min, children: [
              Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.text)),
              const SizedBox(height: 10),
              GoldPill(label: tx('Tekrar dene'), onTap: _load),
            ]);
    }
    final app = mapOf(d['application']);
    if (app != null || d['canCreate'] != true) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline)),
        child: Text(
          app != null ? tx('"{a}" başvurun inceleniyor. Onaylanınca bildirim gelir.', {'a': app['name']}) : tx('Ajans kurma şu an kapalı.'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: Pal.text, fontSize: 15, fontWeight: FontWeight.w700, height: 1.4),
        ),
      );
    }
    final ok = _sha != null;
    return Column(mainAxisSize: MainAxisSize.min, children: [
      Semantics(
        checked: ok,
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: _read,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(ok ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded, size: 20, color: ok ? Pal.cyan : Pal.textDim),
              const SizedBox(width: 6),
              Flexible(child: Text(tx('TR Live Ajansı Kurulum Sözleşmesi'), style: const TextStyle(color: Pal.text, fontSize: 14, fontWeight: FontWeight.w600))),
            ]),
          ),
        ),
      ),
      GoldPill(label: tx('Ajans Oluştur'), onTap: _create),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final w = MediaQuery.sizeOf(context).width.clamp(0.0, 560.0);
    final packs = (_info?['welcomePacks'] as num?)?.toInt() ?? 20;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: Pal.bg,
        body: Column(children: [
          Expanded(
            child: Stack(children: [
              SingleChildScrollView(
                padding: const EdgeInsets.only(bottom: 16),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 560),
                    child: Stack(children: [
                      Padding(
                        padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top * 0.6),
                        child: Image.asset('assets/images/agency_hero.webp', width: w, height: w * 2 / 3, fit: BoxFit.cover, excludeFromSemantics: true),
                      ),
                      Container(
                        margin: EdgeInsets.fromLTRB(16, w * 2 / 3 + MediaQuery.paddingOf(context).top * 0.6 - 18, 16, 0),
                        padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
                        decoration: _card,
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(tx('TR Live\'da şimdi bir ajans oluşturun ve şu avantajlardan yararlanın:'),
                              style: const TextStyle(color: Pal.text, fontSize: 17, height: 1.35, fontWeight: FontWeight.w700)),
                          const SizedBox(height: 3),
                          if (packs > 0)
                            _box(tx('Başlangıç Kaynakları'), tx('Ajans yayıncılarını ve önemli müşterileri ödüllendirmek için hemen {n} adet Hoş Geldiniz Paketi alın!', {'n': packs})),
                          _box(tx('Özel Rehberlik'), tx('Ajans geliştirme sürecinde size rehberlik edecek kıdemli uzmanlardan 1\'e 1 hizmet')),
                          _box(tx('Politika Desteği'), tx('Verimli bir büyüme yoluna sahip yeni ajanslar için net destek politikaları')),
                          _box(tx('En yüksek kazançlar'), tx('Sektör lideri, son derece rekabetçi gelir paylaşım planları')),
                        ]),
                      ),
                    ]),
                  ),
                ),
              ),
              SafeArea(
                child: IconButton(
                  tooltip: tx('Geri'),
                  icon: const Icon(Icons.arrow_back_ios_new_rounded, color: Pal.text, size: 20),
                  onPressed: () => Navigator.of(context).maybePop(),
                ),
              ),
            ]),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
              child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 528), child: _bottom()),
            ),
          ),
        ]),
      ),
    );
  }
}

class _Result {
  final Map<String, dynamic>? agency;
  final bool contractChanged;
  const _Result({this.agency, this.contractChanged = false});
}

/// Form: ajans adı, e-posta, ülke/bölge, davet kodu; telefon doğrulanmamışsa telefon.
class _AgencyForm extends StatefulWidget {
  final Map<String, dynamic> info;
  final String sha;
  const _AgencyForm({required this.info, required this.sha});

  @override
  State<_AgencyForm> createState() => _AgencyFormState();
}

class _AgencyFormState extends State<_AgencyForm> {
  final _name = TextEditingController();
  late final _email = TextEditingController(text: '${widget.info['email'] ?? ''}');
  final _code = TextEditingController();
  late Country _country = countryByCode(widget.info['countryCode']?.toString()) ?? kCountries.first;
  late bool _phoneRequired = widget.info['phoneRequired'] == true;
  bool _busy = false;

  int get _max => (widget.info['nameMax'] as num?)?.toInt() ?? 10;
  int get _min => (widget.info['nameMin'] as num?)?.toInt() ?? 2;
  bool get _ready => _name.text.trim().length >= _min && RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$').hasMatch(_email.text.trim());

  @override
  void initState() {
    super.initState();
    for (final c in [_name, _email]) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    for (final c in [_name, _email, _code]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<bool> _phone() async {
    FocusScope.of(context).unfocus();
    if (!await linkPhone(context)) return false;
    if (mounted) setState(() => _phoneRequired = false);
    return mounted;
  }

  Future<void> _submit() async {
    if (_busy) return;
    if (_phoneRequired && !await _phone()) return;
    setState(() => _busy = true);
    try {
      final r = await Api.post('/api/agencies', {
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'countryCode': _country.code,
        'inviteCode': _code.text.trim(),
        'contractSha': widget.sha,
        'device': await DeviceInfo.collect(),
      });
      await Session.refresh().catchError((_) {});
      if (mounted) Navigator.of(context).pop(_Result(agency: mapOf(r['agency'])));
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.code == 'contract_changed') {
        Navigator.of(context).pop(const _Result(contractChanged: true));
        return;
      }
      setState(() {
        _busy = false;
        if (e.code == 'phone_required') _phoneRequired = true;
      });
      toast(context, e.message, error: true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      toast(context, errorText(e), error: true);
    }
  }

  static const _label = TextStyle(color: Pal.textDim, fontSize: 14.5, fontWeight: FontWeight.w700);
  static const _value = TextStyle(color: Pal.text, fontSize: 15.5);

  InputDecoration _field({String? hint, Widget? suffix}) => InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Color(0xFF857A62), fontSize: 15),
        counterText: '',
        suffixIcon: suffix,
        suffixIconConstraints: const BoxConstraints(minHeight: 0),
        filled: true,
        fillColor: Pal.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: Color(0x994D3C1C))),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: Pal.cyan, width: 1.4)),
      );

  Widget _row(String label, Widget child) => Padding(
        padding: const EdgeInsets.only(top: 18),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Text(label, style: _label), const SizedBox(height: 9), child]),
      );

  /// Dokununca başka pencere açan alan (ülke, telefon).
  Widget _pick(String text, IconData icon, VoidCallback onTap, {Color color = Pal.text}) => Material(
        color: Pal.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10), side: const BorderSide(color: Color(0x994D3C1C))),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: _busy ? null : onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
            child: Row(children: [Expanded(child: Text(text, style: _value.copyWith(color: color))), Icon(icon, color: Pal.textDim)]),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: Pal.bg,
        body: DecoratedBox(
          decoration: const BoxDecoration(
            gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF33250D), Color(0xFF17120A), Pal.bg], stops: [0, 0.16, 0.34]),
          ),
          child: SafeArea(
            child: Column(children: [
              Row(children: [
                IconButton(
                  tooltip: tx('Geri'),
                  icon: const Icon(Icons.arrow_back_ios_new_rounded, color: Pal.text, size: 20),
                  onPressed: () => Navigator.of(context).maybePop(),
                ),
                const SizedBox(width: 6),
                Expanded(child: Text(tx('Ajans Oluştur'), style: const TextStyle(color: Pal.text, fontSize: 20, fontWeight: FontWeight.w800))),
              ]),
              Expanded(
                child: ListView(padding: const EdgeInsets.fromLTRB(18, 6, 18, 24), children: [
                  Text(tx('Bir {c} ajansı oluşturuyorsunuz.', {'c': _country.label}), style: _label.copyWith(fontSize: 16)),
                  _row(
                    tx('Ajans Adı:'),
                    TextField(
                      controller: _name,
                      maxLength: _max,
                      style: _value,
                      textInputAction: TextInputAction.next,
                      decoration: _field(
                        suffix: Padding(
                          padding: const EdgeInsetsDirectional.only(end: 14),
                          child: Text('${_name.text.characters.length}/$_max', style: const TextStyle(color: Pal.textDim, fontSize: 13)),
                        ),
                      ),
                    ),
                  ),
                  _row(
                    tx('E-posta adresi:'),
                    TextField(
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      autocorrect: false,
                      autofillHints: const [AutofillHints.email],
                      style: _value,
                      textInputAction: TextInputAction.next,
                      decoration: _field(),
                    ),
                  ),
                  _row(
                    tx('Ülke/Bölge:'),
                    _pick(_country.label, Icons.arrow_drop_down_rounded, () async {
                      final c = await pickCountry(context);
                      if (c != null && mounted) setState(() => _country = c);
                    }),
                  ),
                  if (_phoneRequired)
                    _row(tx('Telefon numarası:'), _pick(tx('Telefon bağla'), Icons.chevron_right_rounded, _phone, color: Pal.cyan)),
                  _row(
                    tx('Davet kodu:'),
                    TextField(
                      controller: _code,
                      autocorrect: false,
                      textCapitalization: TextCapitalization.characters,
                      maxLength: 8,
                      style: _value,
                      decoration: _field(hint: tx('İsteğe bağlı')),
                    ),
                  ),
                  const SizedBox(height: 26),
                  GoldPill(label: tx('Onayla'), onTap: _ready ? _submit : null, busy: _busy),
                ]),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Ajans açıldı: kodlar ve Ajans Merkezi düğmesi.
class _AgencyReady extends StatelessWidget {
  final Map<String, dynamic> agency;
  const _AgencyReady({required this.agency});

  @override
  Widget build(BuildContext context) {
    Widget line(String label, String value) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(children: [
            Expanded(child: Text(label, style: const TextStyle(color: Pal.textDim, fontSize: 14.5))),
            SelectableText(value, style: const TextStyle(color: Pal.text, fontSize: 16, fontWeight: FontWeight.w800)),
          ]),
        );
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: Pal.bg,
        body: SafeArea(
          child: Column(children: [
            Expanded(
              child: Center(
                child: SingleChildScrollView(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 560),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Image.asset('assets/images/agency_hero.webp', excludeFromSemantics: true),
                      Container(
                        margin: const EdgeInsets.symmetric(horizontal: 16),
                        padding: const EdgeInsets.fromLTRB(18, 18, 18, 12),
                        decoration: _card,
                        child: Column(children: [
                          Text(tx('Ajansın kuruldu 🎉'), style: const TextStyle(color: DocText.gold, fontSize: 20, fontWeight: FontWeight.w900)),
                          const SizedBox(height: 10),
                          line(tx('Ajans adı'), '${agency['name']}'),
                          line(tx('Ajans ID\'si'), '${agency['agencyCode'] ?? '-'}'),
                          line(tx('Davet kodu'), '${agency['inviteCode'] ?? '-'}'),
                        ]),
                      ),
                    ]),
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 14),
              child: GoldPill(
                label: tx('Ajans Merkezi\'ne git'),
                onTap: () => Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => agencyCenterPage())),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}
