import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api.dart';
import '../services/auth_service.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/doc_text.dart';
import 'login_screen.dart';

/// Yasal metinlerin sürümü. Sunucudaki TERMS_VERSION ile aynı olmalı (backend/src/legal.js).
/// Metinler değişince ikisi birlikte artırılır: eski sürümü onaylamış kullanıcıdan yeniden onay istenir.
const String kTermsVersion = '2026-11-14';

/// Yasal metinlerin yayımlandığı site.
const String kLegalSite = 'https://trlive.github.io';

/// Destek ekibinin e-posta adresi.
const String kSupportEmail = 'trlivedestek@proton.me';

/// Yasal sayfalar: (sitedeki dosya, simge, renk). Adları [legalTitle].
const List<(String, IconData, Color)> kLegalPages = [
  ('terms.html', Icons.description_outlined, Color(0xFF2E9BFF)),
  ('privacy.html', Icons.privacy_tip_outlined, Color(0xFFFFA726)),
  ('child-safety.html', Icons.child_care_outlined, Color(0xFF29B6F6)),
  ('community.html', Icons.groups_outlined, Color(0xFFFF5C8A)),
  ('kvkk.html', Icons.policy_outlined, Color(0xFF22C55E)),
];

/// Yasal sayfanın uygulama dilindeki adı.
String legalTitle(String page) => switch (page) {
      'terms.html' => tx('Hizmet Şartları'),
      'privacy.html' => tx('Gizlilik Politikası'),
      'child-safety.html' => tx('Çocuk Güvenliği Standartları'),
      'community.html' => tx('Topluluk Kuralları'),
      _ => tx('KVKK Aydınlatma Metni'),
    };

/// Uygulamanın içinde, uygulamanın dilinde açılan metinler (metin sunucudan gelir); diğerleri sitede açılır.
const Map<String, String> _inAppDocs = {'terms.html': 'terms', 'privacy.html': 'privacy', 'child-safety.html': 'child-safety'};

/// Yasal sayfayı açar: Hizmet Şartları, Gizlilik Politikası ve Çocuk Güvenliği uygulama içinde, diğerleri tarayıcıda.
Future<void> openLegal(BuildContext context, String page) async {
  if (_inAppDocs.containsKey(page)) {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LegalTextScreen(page: page)));
    return;
  }
  return _openLegalSite(context, page);
}

Future<void> _openLegalSite(BuildContext context, String page) async {
  final uri = Uri.parse('$kLegalSite/$page');
  var ok = false;
  try {
    ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    ok = false;
  }
  if (!ok && context.mounted) toast(context, tx('Sayfa açılamadı: {v1}', {'v1': uri}), error: true);
}

/// Sunucuya onay kaydı (sürüm + zaman). Başarılıysa oturumdaki profil de güncellenir.
Future<void> recordTermsAcceptance() async {
  await Api.post('/api/me/accept-terms', {'version': kTermsVersion, 'adult': true});
  final me = Session.me.value;
  if (me != null) Session.me.value = {...me, 'termsVersion': kTermsVersion};
}

/// Giriş ekranının altındaki yuvarlak onay kutusu: işaretlenmeden hiçbir yöntemle giriş yapılamaz. Hizmet Şartları, Gizlilik
/// Politikası ve Çocuk Güvenliği Standartları adlarına dokununca metnin kendisi açılır.
class LegalConsent extends StatelessWidget {
  final bool value;
  final ValueChanged<bool> onChanged;
  final bool highlight;
  const LegalConsent({super.key, required this.value, required this.onChanged, this.highlight = false});

  static const _accent = Color(0xFFE6B13A);

  @override
  Widget build(BuildContext context) {
    const style = TextStyle(color: Color(0xFFD9CCAE), fontSize: 13, height: 1.45);
    final links = {
      'terms': (tx('Hizmet Şartları'), 'terms.html'),
      'privacy': (tx('Gizlilik Politikası'), 'privacy.html'),
      'child': (tx('Çocuk Güvenliği Standartları'), 'child-safety.html'),
    };
    final text = tx('Oturum açarak 18 yaşından büyük olduğunu ve {terms} & {privacy} & {child} metinlerini kabul ettiğini onaylarsın.');
    final spans = <InlineSpan>[];
    text.splitMapJoin(
      RegExp(r'\{(terms|privacy|child)\}'),
      onMatch: (m) {
        final (label, page) = links[m[1]]!;
        spans.add(WidgetSpan(
          alignment: PlaceholderAlignment.baseline,
          baseline: TextBaseline.alphabetic,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => openLegal(context, page),
            child: Text(label, style: style.copyWith(color: _accent, fontWeight: FontWeight.w800)),
          ),
        ));
        return '';
      },
      onNonMatch: (t) {
        if (t.isNotEmpty) spans.add(TextSpan(text: t));
        return '';
      },
    );
    return AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      padding: const EdgeInsetsDirectional.fromSTEB(2, 2, 12, 2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: highlight ? const Color(0xFFFF5A5A) : Colors.transparent, width: 1.4),
        color: highlight ? const Color(0x22FF5A5A) : Colors.transparent,
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Semantics(
          checked: value,
          label: tx('Şartları kabul ediyorum'),
          onTap: () => onChanged(!value),
          child: ExcludeSemantics(
            child: InkResponse(
              radius: 24,
              onTap: () => onChanged(!value),
              child: SizedBox(
                width: 48,
                height: 48,
                child: Icon(
                  value ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
                  size: 24,
                  color: value ? _accent : (highlight ? const Color(0xFFFF5A5A) : const Color(0xFFB9A57A)),
                ),
              ),
            ),
          ),
        ),
        Flexible(
          child: GestureDetector(
            onTap: () => onChanged(!value),
            child: Text.rich(TextSpan(children: spans), textAlign: TextAlign.center, style: style),
          ),
        ),
      ]),
    );
  }
}

/// Hizmet Şartları, Gizlilik Politikası ve Çocuk Güvenliği Standartları: tam ekran, uygulamanın dilinde.
/// Metin sunucudaki tek kaynaktan okunur (/api/legal/{metin}.json); okunamazsa sitedeki sayfa açılabilir.
class LegalTextScreen extends StatefulWidget {
  final String page; // kLegalPages dosya adı
  const LegalTextScreen({super.key, required this.page});

  @override
  State<LegalTextScreen> createState() => _LegalTextScreenState();
}

class _LegalTextScreenState extends State<LegalTextScreen> {
  Map<String, dynamic>? _doc;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await Api.get('/api/legal/${_inAppDocs[widget.page]}.json?lang=${L10n.lang.value}');
      if (mounted) setState(() => _doc = d);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final doc = _doc;
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(backgroundColor: Pal.bg, title: Text(legalTitle(widget.page))),
      body: doc == null
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                        Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                        const SizedBox(height: 12),
                        OutlinedButton(onPressed: _load, child: Text(tx('Tekrar dene'))),
                        TextButton(onPressed: () => _openLegalSite(context, widget.page), child: Text(tx('Web sitesinde aç'))),
                      ]),
                    ),
            )
          : Scrollbar(
              child: ListView(primary: true, padding: const EdgeInsets.fromLTRB(18, 4, 18, 32), children: [
                ..._legalBody(doc),
                // Şartların ekleri de giriş yapmadan okunabilir.
                if (widget.page == 'terms.html') ...[
                  const SizedBox(height: 20),
                  const Divider(height: 1, color: Pal.outline),
                  for (final (label, open) in [
                    (tx('Coin, Hediye ve Elmas Koşulları'), () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const CoinTermsScreen()))),
                    (legalTitle('community.html'), () => openLegal(context, 'community.html')),
                    (legalTitle('kvkk.html'), () => openLegal(context, 'kvkk.html')),
                  ])
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(label, style: const TextStyle(color: Pal.cyan, fontSize: 14.5, fontWeight: FontWeight.w700)),
                      trailing: const Icon(Icons.chevron_right, color: Pal.textDim),
                      onTap: open,
                    ),
                ],
              ]),
            ),
    );
  }
}

/// Metnin ekranda görünen içeriği. Metin kendi yönünde okunur: Arapça arayüzde Türkçe ve İngilizce metin soldan sağa.
List<Widget> _legalBody(Map<String, dynamic> doc) {
  final dir = textDirectionOf('${doc['updatedLabel'] ?? 'Last updated'}') ?? TextDirection.ltr;
  return [for (final w in _legalParts(doc)) Directionality(textDirection: dir, child: w)];
}

/// Güncelleme tarihi, bölümler, başlık/paragraf/liste parçaları.
List<Widget> _legalParts(Map<String, dynamic> doc) => [
      Align(
        alignment: AlignmentDirectional.centerEnd,
        child: Text('${doc['updatedLabel'] ?? 'Last updated'}: ${doc['updated'] ?? ''}', style: const TextStyle(color: Pal.textDim, fontSize: 12.5)),
      ),
      for (final sec in listOf(doc['sections'])) ...[
        if (mapOf(sec)?['title'] != null)
          Padding(
            padding: const EdgeInsets.only(top: 22),
            child: Text(mapOf(sec)!['title'].toString(), style: const TextStyle(color: Pal.cyan, fontSize: 17, fontWeight: FontWeight.w900)),
          ),
        for (final b in listOf(mapOf(sec)?['blocks'])) _legalBlock(mapOf(b) ?? const {}),
      ],
    ];

Widget _legalBlock(Map<String, dynamic> b) {
  if (b['h'] != null) {
    return Padding(
      padding: const EdgeInsets.only(top: 14, bottom: 4),
      child: Text(b['h'].toString(), style: const TextStyle(color: Pal.text, fontSize: 15.5, fontWeight: FontWeight.w800)),
    );
  }
  if (b['caps'] != null) {
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Text(b['caps'].toString(), style: const TextStyle(color: Pal.text, fontSize: 13.5, height: 1.5, fontWeight: FontWeight.w700)),
    );
  }
  if (b['list'] != null) {
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final (i, x) in (b['list'] is List ? b['list'] as List : const []).indexed)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 28, child: Text('(${i + 1})', style: const TextStyle(color: Pal.textDim, fontSize: 13.5, height: 1.5))),
              Expanded(child: Text(x.toString(), style: const TextStyle(color: Pal.text, fontSize: 13.5, height: 1.5))),
            ]),
          ),
      ]),
    );
  }
  return Padding(
    padding: const EdgeInsets.only(top: 10),
    child: Text((b['p'] ?? '').toString(), style: const TextStyle(color: Pal.text, fontSize: 13.5, height: 1.55)),
  );
}

/// Yasal metinler güncellendiyse (ya da hiç onaylanmadıysa) girişten sonra bir kez onay istenir.
/// Onaylamayan kişi çıkış yapabilir. Eski sunucu (sürüm bilgisi göndermeyen) için hiçbir şey yapılmaz.
class TermsGate {
  static bool _showing = false;

  static bool needed(Map<String, dynamic>? me) {
    if (me == null || !me.containsKey('termsVersion')) return false;
    final v = me['termsVersion']?.toString();
    return v == null || v.compareTo(kTermsVersion) < 0;
  }

  static const _skipKey = 'terms_skip';
  static String get _skipValue => '${Session.id}|$kTermsVersion';

  static Future<void> check(BuildContext context) async {
    if (_showing || !needed(Session.me.value)) return;
    // Bu sürüm için sunucu onayı kaydedemediyse (skipForSession) karar kalıcıdır: kullanıcıya her açılışta yeniden sorulmaz.
    try {
      final p = await SharedPreferences.getInstance();
      if (p.getString(_skipKey) == _skipValue) {
        final me = Session.me.value;
        if (me != null) Session.me.value = {...me, 'termsVersion': kTermsVersion};
        return;
      }
    } catch (_) {}
    if (_showing || !needed(Session.me.value) || !context.mounted) return;
    _showing = true;
    try {
      await _showTermsGate(context);
    } finally {
      _showing = false;
    }
    // Pencere onaylanmadan kapandıysa (ör. üstüne başka sayfa açıldı) ve oturum sürüyorsa yeniden sorulur.
    if (context.mounted && Api.token != null && needed(Session.me.value)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) check(context);
      });
    }
  }

  /// Sunucu onayı kaydedemediyse (eski/yeni sunucu sürümü) kullanıcı engellenmez; bu sürüm için bir daha sorulmaz (kalıcı).
  static void skipForSession() {
    SharedPreferences.getInstance().then((p) => p.setString(_skipKey, _skipValue)).catchError((_) => false);
    final me = Session.me.value;
    if (me != null) Session.me.value = {...me, 'termsVersion': kTermsVersion};
  }
}

/// Açık oturumda güncel sürüm onaylanmamışsa: Gizlilik Politikası metniyle alttan açılan onay penceresi. Pencere kapatılamaz;
/// onaylamayan çıkış yapabilir.
Future<void> _showTermsGate(BuildContext context) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      isDismissible: false,
      enableDrag: false,
      backgroundColor: Colors.transparent,
      builder: (_) => const PopScope(canPop: false, child: _PrivacySheet()),
    );

class _PrivacySheet extends StatefulWidget {
  const _PrivacySheet();

  @override
  State<_PrivacySheet> createState() => _PrivacySheetState();
}

class _PrivacySheetState extends State<_PrivacySheet> {
  Map<String, dynamic>? _doc;
  String? _error;
  bool _busy = false;
  bool _leaving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final r = await Api.get('/api/legal/privacy.json?lang=${L10n.lang.value}');
      if (mounted) setState(() => _doc = r);
    } on ApiException catch (e) {
      if (!mounted) return;
      // Metni sunmayan (eski) sunucu: onay penceresinde kullanıcı engellenmez.
      if (e.statusCode == 404) {
        TermsGate.skipForSession();
        Navigator.of(context).pop();
        return;
      }
      setState(() => _error = e.message);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _confirm() async {
    setState(() => _busy = true);
    try {
      await recordTermsAcceptance();
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      // Sunucuda bu uç / sürüm yoksa (çok eski ya da farklı sürüm sunucu) kullanıcı engellenmez.
      if (e.statusCode == 404 || e.statusCode == 409) {
        TermsGate.skipForSession();
        Navigator.of(context).pop();
        return;
      }
      toast(context, e.message, error: true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      toast(context, errorText(e), error: true);
    }
  }

  Future<void> _logout() async {
    if (_leaving) return;
    setState(() => _leaving = true);
    final nav = Navigator.of(context, rootNavigator: true);
    await AuthService.logout();
    TermsGate._showing = false;
    nav.pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final doc = _doc;
    final title = (doc?['title'] ?? tx('Gizlilik Politikası')).toString();
    final Widget body;
    if (doc == null) {
      body = Center(
        child: _error == null
            ? const CircularProgressIndicator()
            : Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                  const SizedBox(height: 12),
                  OutlinedButton(onPressed: _load, child: Text(tx('Try again'))),
                ]),
              ),
      );
    } else {
      body = ListView(padding: const EdgeInsets.fromLTRB(18, 4, 18, 18), children: [
        ..._legalBody(doc),
        const SizedBox(height: 18),
        Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text(tx('By confirming, you confirm that you are at least 18 years old and accept the current '), style: const TextStyle(color: Pal.textDim, fontSize: 12.5)),
          GestureDetector(
            onTap: () => openLegal(context, 'terms.html'),
            child: Text(tx('Terms of Service'), style: const TextStyle(color: Pal.cyan, fontSize: 12.5, fontWeight: FontWeight.w800, decoration: TextDecoration.underline, decorationColor: Pal.cyan)),
          ),
          Text(tx(' and this Privacy Policy.'), style: const TextStyle(color: Pal.textDim, fontSize: 12.5)),
        ]),
      ]);
    }
    return Container(
      height: MediaQuery.sizeOf(context).height * 0.86,
      decoration: const BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      child: SafeArea(
        top: false,
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 14, 8, 6),
            child: Row(children: [
              Expanded(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.text, fontSize: 18, fontWeight: FontWeight.w900))),
              const SizedBox(height: 48),
            ]),
          ),
          Expanded(child: body),
          TextButton(onPressed: _busy || _leaving ? null : _logout, child: Text(tx('I do not agree, sign out'))),
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 6, 18, 12),
            child: SizedBox(
              width: double.infinity,
              height: 50,
              child: FilledButton(
                style: FilledButton.styleFrom(backgroundColor: Pal.cyan, foregroundColor: Pal.onBright, shape: const StadiumBorder()),
                onPressed: doc == null || _busy || _leaving ? null : _confirm,
                child: _busy
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.2, color: Pal.onBright))
                    : Text(tx('Okudum ve onaylıyorum'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900)),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

// ---------- Ayarlar → Sözleşmeler ve politikalar ----------

class LegalHubScreen extends StatelessWidget {
  const LegalHubScreen({super.key});

  @override
  Widget build(BuildContext context) {
    Widget row(IconData icon, Color color, String title, VoidCallback onTap, {bool external = false}) => InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
            child: Row(children: [
              Icon(icon, color: color, size: 25),
              const SizedBox(width: 16),
              Expanded(child: Text(title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: Pal.text))),
              Icon(external ? Icons.open_in_new_rounded : Icons.chevron_right, color: Pal.textDim, size: external ? 19 : 24),
            ]),
          ),
        );
    Widget group(List<Widget> rows) => Container(
          margin: const EdgeInsets.fromLTRB(12, 12, 12, 0),
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: Pal.outline.withValues(alpha: 0.55))),
          child: Column(children: [
            for (var i = 0; i < rows.length; i++) ...[
              if (i > 0) const Divider(height: 1, thickness: 0.6, indent: 57, color: Color(0x22FFFFFF)),
              rows[i],
            ],
          ]),
        );
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(backgroundColor: Pal.bg, title: Text(tx('Sözleşmeler ve politikalar'))),
      body: ListView(padding: const EdgeInsets.only(bottom: 28), children: [
        group([
          for (final p in kLegalPages) row(p.$2, p.$3, legalTitle(p.$1), () => openLegal(context, p.$1), external: !_inAppDocs.containsKey(p.$1)),
        ]),
        group([
          row(Icons.monetization_on_outlined, const Color(0xFFFFC43D), tx('Coin, Hediye ve Elmas Koşulları'),
              () => Navigator.push(context, MaterialPageRoute(builder: (_) => const CoinTermsScreen()))),
          row(Icons.person_remove_outlined, const Color(0xFFFF4D4F), tx('Hesap silme'),
              () => Navigator.push(context, MaterialPageRoute(builder: (_) => const AccountDeletionInfoScreen()))),
        ]),
        Padding(
          padding: EdgeInsets.fromLTRB(18, 14, 18, 0),
          child: Text(tx('Sorun ve talepler için: Ayarlar → Yardım ya da trlivedestek@proton.me'), style: TextStyle(color: Pal.textDim, fontSize: 12)),
        ),
      ]),
    );
  }
}

// ---------- Uygulama içi metinler ----------

class _Doc extends StatelessWidget {
  final String title;
  final List<(String, String)> sections;
  final String? intro;
  final Widget? footer;
  const _Doc({required this.title, required this.sections, this.intro, this.footer});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(backgroundColor: Pal.bg, title: Text(title)),
      body: ListView(padding: const EdgeInsets.fromLTRB(18, 8, 18, 32), children: [
        Text(tx('Son güncelleme: 31 Ekim 2026'), style: TextStyle(color: Pal.textDim, fontSize: 12)),
        if (intro != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.outline)),
            child: Text(intro!, style: const TextStyle(color: Pal.text, height: 1.5, fontSize: 13.5)),
          ),
        ],
        for (final s in sections) ...[
          const SizedBox(height: 18),
          Text(s.$1, style: const TextStyle(color: Pal.cyan, fontSize: 16, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(s.$2, style: const TextStyle(color: Pal.text, height: 1.55, fontSize: 13.5)),
        ],
        if (footer != null) ...[const SizedBox(height: 24), footer!],
      ]),
    );
  }
}

/// Coin, Gift and Diamond Terms (annex to the Terms of Service; in-app only). Legal texts are always in English.
class CoinTermsScreen extends StatelessWidget {
  const CoinTermsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const _Doc(
      title: 'Coin, Gift and Diamond Terms',
      intro: 'These terms are an annex to the Terms of Service. Coins, gifts, diamonds and other virtual items are virtual items provided '
          'for use only within TR Live; they are not real money, electronic money or securities.',
      sections: [
        ('1. Definitions',
            '• Coin: a virtual unit purchased in the app or earned as a reward.\n'
                '• Gift: a virtual item sent to another user with Coins.\n'
                '• Diamond: points added to the account of the user who receives a gift, according to the value of the gift.\n'
                '• Virtual items: appearance items such as WIP membership, frames, entrance effects, colored IDs and similar.'),
        ('2. Buying Coins',
            'Coins can only be bought through the official purchase methods shown in the app. Prices are shown at the time of purchase and '
                'include taxes. Coins are credited to your account immediately once payment is confirmed. For these transactions, which are '
                'performed immediately in electronic form, the right of withdrawal cannot be exercised once you give your consent at the time '
                'of purchase, to the extent permitted by law. Buying Coins, accounts or virtual items from persons or sites other than TR Live '
                'is prohibited; items obtained this way may be revoked.'),
        ('3. Using Coins',
            'Coins are used for in-app features such as sending gifts and buying WIP membership and store items. Coins cannot be exchanged '
                'for cash, transferred to another account or sold. Coins do not expire; however, they end when the account is deleted or closed.'),
        ('4. Gifts',
            'A gift that has been sent cannot be taken back or refunded. Sending a gift is not a payment or a fee for a service to the '
                'recipient; asking for any behaviour, meeting or service in return violates the Community Guidelines.'),
        ('5. Lucky gifts',
            'For lucky gifts, a random draw is made for each unit sent and Coins equal to the resulting multiplier are added to the '
                'sender\'s account. The probability of each multiplier is shown in the "Odds" section of the gift panel. Results are random and '
                'not guaranteed; rewards are given only as Coins and cannot be exchanged for cash. The maximum amount that can be won in a '
                'single send is stated in the app.'),
        ('6. Diamonds',
            'Diamonds are points given only to the user who receives a gift and have no cash value. Users who are not hosts can convert '
                'their diamonds to Coins at the stated rate with "Exchange Diamonds" in the Income Center. For approved hosts, diamonds are '
                'assessed under the salary system.'),
        ('7. Host salaries',
            'Approved hosts belonging to an agency may earn a salary at the end of each period according to the salary table and '
                'conditions (days, hours, diamonds) published in the app. Identity verification must be completed for payment. Diamonds and '
                'salaries obtained through cheating, fake gifts, multiple accounts or breaches of the Community Guidelines are cancelled. Tax '
                'obligations arising from payments belong to the host unless the law provides otherwise.'),
        ('8. Refunds and erroneous transactions',
            'Purchases of virtual items are not refunded except where required by law. If your payment was taken but Coins were not '
                'credited to your account, or a technical error occurred, write to Customer Service via Settings → Help with your transaction '
                'details; after review, the item is credited or the price is refunded.'),
        ('9. Changes',
            'Coin prices, gift values, rates and the salary table may be changed going forward; changes do not affect transactions already '
                'completed.'),
        ('10. End of the account',
            'When your account is deleted or closed because of a breach of the Terms of Service, unused Coins, diamonds and virtual items '
                'end. If it is established that the account was closed unjustly, these items are restored.'),
      ],
    );
  }
}

/// Account deletion information: what is deleted and what is kept. If [onDelete] is given, a delete button appears at the bottom.
class AccountDeletionInfoScreen extends StatelessWidget {
  final Future<void> Function()? onDelete;
  const AccountDeletionInfoScreen({super.key, this.onDelete});

  @override
  Widget build(BuildContext context) {
    final del = onDelete;
    return _Doc(
      title: 'Account deletion',
      intro: 'Deleting your account is permanent and cannot be undone. Read the information below before deleting.',
      sections: const [
        ('How to delete',
            'Profile → Settings → Account & Security → Delete account. If you have a password you will be asked for it; if you signed in with '
                'Google/Facebook you will be asked to type "DELETE" to confirm. If you cannot access the app, you can send an e-mail with the subject '
                '"Account deletion request" and your username or ID to trlivedestek@proton.me; after your identity is verified, the request is '
                'completed within 30 days at the latest.'),
        ('What is deleted',
            'Your profile information (photos, about me, date of birth, gender, country/city), password, phone number, uploaded photos, follows '
                'and family memberships and Google/Facebook links are deleted. Your posts (Moments) are taken down. Your display name becomes '
                '"Deleted User", your username is turned into a random code and the account can no longer be signed in to.'),
        ('What is kept',
            'Private messages you sent to others, your room chat messages and comments may remain visible to the other party under the name '
                '"Deleted User". Purchase, payment and gift records, support conversations and security/violation records are kept for the period '
                'required by law for legal obligations and possible disputes; sign-in and security records (IP, device) are kept for at most 2 years.'),
        ('Coins, diamonds and virtual items',
            'Unused Coins, diamonds, WIP membership and all virtual items in your account end permanently with the account and are not refunded.'),
        ('Before deleting',
            '• If you own a family, you must first transfer ownership or disband the family.\n'
                '• If you own an agency, you must contact support first.\n'
                '• If you have a pending host salary, do not delete your account before the payment is completed.'),
      ],
      footer: del == null ? null : _DeleteButton(onDelete: del),
    );
  }
}

class _DeleteButton extends StatefulWidget {
  final Future<void> Function() onDelete;
  const _DeleteButton({required this.onDelete});

  @override
  State<_DeleteButton> createState() => _DeleteButtonState();
}

class _DeleteButtonState extends State<_DeleteButton> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    return FilledButton.icon(
      style: FilledButton.styleFrom(backgroundColor: const Color(0xFFE5483D), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(50)),
      onPressed: _busy
          ? null
          : () async {
              setState(() => _busy = true);
              try {
                await widget.onDelete();
              } finally {
                if (mounted) setState(() => _busy = false);
              }
            },
      icon: const Icon(Icons.delete_forever_rounded),
      label: Text(tx('Hesabımı kalıcı olarak sil'), style: TextStyle(fontWeight: FontWeight.w800)),
    );
  }
}
