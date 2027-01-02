import 'dart:math' as math;
import '../l10n/l10n.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/auth_service.dart';
import '../services/phone_verify.dart';
import 'verify_screens.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/language_sheet.dart';
import 'home_screen.dart';
import 'legal_screens.dart';

/// Giriş / kayıt: Google, Facebook, telefon numarası ya da kullanıcı adı + şifre.
enum _Mode { start, phone, username }

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> with SingleTickerProviderStateMixin {
  final _id = TextEditingController(); // telefon ya da kullanıcı adı
  final _password = TextEditingController();
  final _displayName = TextEditingController();
  final _totp = TextEditingController(); // iki adımlı doğrulama kodu (yalnızca yetkili hesaplarda)
  _Mode _mode = _Mode.start;
  bool _register = false;
  bool _busy = false;
  bool _showPassword = false;
  // Şifre doğrulandıktan sonra sunucu kod isterse açılır.
  bool _needTotp = false;
  Map<String, dynamic> _providers = const {'google': false, 'facebook': false, 'phone': true};
  bool _socialCancelled = false;
  // Alttaki yuvarlak kutu: 18 yaş + Hizmet Şartları + Gizlilik Politikası + Çocuk Güvenliği. İşaretlenmeden giriş yok.
  bool _accepted = false;
  bool _flash = false; // onaysız denenince kutu kısa süre kırmızı yanar

  // Arka plandaki ağır ağır süzülen altın tozları ve açılış animasyonu.
  late final AnimationController _anim = AnimationController(vsync: this, duration: const Duration(seconds: 24))..repeat();

  @override
  void initState() {
    super.initState();
    AuthService.providers().then((p) {
      if (mounted) setState(() => _providers = p);
    });
  }

  @override
  void dispose() {
    _anim.dispose();
    _id.dispose();
    _password.dispose();
    _displayName.dispose();
    _totp.dispose();
    super.dispose();
  }

  void _goHome() => Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const HomeScreen()), (_) => false);

  /// Onay kutusu işaretli değilse uyarır (true: devam edilebilir).
  bool _needConsent() {
    if (_accepted) return true;
    FocusScope.of(context).unfocus(); // klavye açıkken kutu gizlidir
    toast(context, tx('Devam etmek için 18 yaşından büyük olduğunu ve sözleşmeleri kabul ettiğini onayla.'), error: true);
    setState(() => _flash = true);
    Future.delayed(const Duration(milliseconds: 1600), () {
      if (mounted) setState(() => _flash = false);
    });
    return false;
  }

  /// Girişten sonra onay sunucuya kaydedilir (sürüm + zaman). Hata girişi engellemez.
  Future<void> _saveConsent() async {
    try {
      await recordTermsAcceptance();
    } catch (_) {/* ana ekranda yeniden sorulur */}
  }

  /// Sol üstteki küçük bağlantılar: dil ve giriş yardımı.
  Widget _topLinks() {
    Widget link(String label, VoidCallback onTap) => InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: _busy ? null : onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
            child: Text(label, style: const TextStyle(color: _Gold.mid, fontSize: 13, fontWeight: FontWeight.w600)),
          ),
        );
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Wrap(spacing: 8, children: [
        link(tx('Dil'), () async {
          final code = await pickLanguage(context);
          if (code != null) await L10n.set(code);
        }),
        link(tx('Giriş yapılamıyor mu?'), _help),
      ]),
    );
  }

  Future<void> _help() => showModalBottomSheet<void>(
        context: context,
        backgroundColor: Pal.surface,
        showDragHandle: true,
        builder: (c) => SafeArea(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(tx('Giriş yapılamıyor mu?'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            ListTile(
              leading: const Icon(Icons.lock_reset_rounded, color: _Gold.mid),
              title: Text(tx('Şifremi unuttum'), style: const TextStyle(fontWeight: FontWeight.w700)),
              trailing: const Icon(Icons.chevron_right),
              onTap: () {
                Navigator.pop(c);
                Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const ForgotPasswordScreen()));
              },
            ),
            ListTile(
              leading: const Icon(Icons.mail_outline_rounded, color: _Gold.mid),
              title: Text(tx('Destek ekibine yaz'), style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: const Text(kSupportEmail, style: TextStyle(color: Pal.textDim, fontSize: 12.5)),
              trailing: const Icon(Icons.chevron_right),
              onTap: () async {
                Navigator.pop(c);
                final ok = await launchUrl(Uri(scheme: 'mailto', path: kSupportEmail)).catchError((_) => false);
                if (ok || !mounted) return;
                await Clipboard.setData(const ClipboardData(text: kSupportEmail));
                if (mounted) toast(context, tx('E-posta adresi kopyalandı.'));
              },
            ),
            const SizedBox(height: 12),
          ]),
        ),
      );

  void _setMode(_Mode m, {bool register = false}) {
    setState(() {
      _mode = m;
      _register = register;
      _id.clear();
      _password.clear();
      _displayName.clear();
    });
  }

  String? _validate() {
    final id = _id.text.trim();
    if (_mode == _Mode.phone) {
      final digits = id.replaceAll(RegExp(r'[^0-9]'), '');
      if (digits.length < 10) return tx('Telefon numaranızı girin (ör. 0555 123 45 67).');
      if (_register && _displayName.text.trim().isEmpty) return tx('Görünen adınızı yazın.');
    } else {
      if (id.length < 3) return tx('Kullanıcı adınızı girin.');
      if (_register && !RegExp(r'^[a-zA-Z0-9._]{3,30}$').hasMatch(id)) {
        return tx('Kullanıcı adı 3-30 karakter olmalı; yalnızca harf, rakam, nokta ve alt çizgi kullanılabilir.');
      }
    }
    // 8 karakter kuralı yalnızca YENİ şifreye uygulanır. Girişte uygulanırsa eski kuralla (en az 6) şifre koymuş
    // kullanıcılar uygulamaya giremez; sunucu da girişte uzunluk denetlemez.
    if (_register && _password.text.length < 8) return tx('Şifre en az 8 karakter olmalı.');
    if (!_register && _password.text.isEmpty) return tx('Şifrenizi girin.');
    return null;
  }

  Future<void> _submit() async {
    if (_busy) return;
    final problem = _validate();
    if (problem != null) {
      toast(context, problem, error: true);
      return;
    }
    if (!_needConsent()) return;
    setState(() => _busy = true);
    try {
      final id = _id.text.trim();
      if (_mode == _Mode.phone && _register) {
        // SMS doğrulaması açıksa (yönetim > Firebase) önce numara kodla doğrulanır.
        String? idToken;
        if (await Verify.phoneOn()) {
          final e164 = toE164(id);
          if (e164 == null) throw Exception(tx('Telefon numarası geçersiz.'));
          if (!mounted) return;
          setState(() => _busy = false);
          idToken = await verifyPhone(context, e164);
          if (idToken == null || !mounted) return; // vazgeçti
          setState(() => _busy = true);
        }
        await AuthService.registerPhone(id, _password.text, _displayName.text.trim(), idToken: idToken);
      } else if (_mode == _Mode.username && _register) {
        final name = _displayName.text.trim();
        await AuthService.register(id.toLowerCase(), _password.text, name.isEmpty ? id : name);
      } else {
        // Sunucu girilen değerin telefon mu kullanıcı adı mı olduğunu kendisi ayırır.
        await AuthService.login(
          _mode == _Mode.username ? id.replaceAll('İ', 'i').toLowerCase() : id,
          _password.text,
          totpCode: _needTotp ? _totp.text.trim() : null,
        );
      }
      await _saveConsent();
      if (!mounted) return;
      _goHome();
    } on TotpRequired {
      // Şifre doğru, iki adımlı doğrulama kodu gerekiyor. Hata değil, akışın bir adımı:
      // kırmızı kutu göstermek yerine kod alanı açılır ve şifre korunur.
      if (!mounted) return;
      setState(() {
        _busy = false;
        _needTotp = true;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      toast(context, errorText(e), error: true);
    }
  }

  Future<void> _social(String provider, String label) async {
    if (_busy) return;
    if (!_needConsent()) return;
    setState(() {
      _busy = true;
      _socialCancelled = false;
    });
    // Bekleme penceresi: kullanıcı tarayıcıda onay verip dönünce kendiliğinden kapanır.
    var dialogOpen = true;
    final hint = ValueNotifier<String>(tx('{p} ile girişi tarayıcıda tamamlayın.\nOnay verdikten sonra uygulamaya dönün.', {'p': label}));
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      // Geri tuşu pencereyi kapatmasın (kapatma yalnızca "Vazgeç" ile; bekleme de onunla biter).
      builder: (d) => PopScope(
        canPop: false,
        child: AlertDialog(
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const SizedBox(height: 6),
          const CircularProgressIndicator(),
          const SizedBox(height: 16),
          ValueListenableBuilder<String>(valueListenable: hint, builder: (_, t, __) => Text(t, textAlign: TextAlign.center)),
        ]),
        actions: [
          TextButton(
            onPressed: () {
              _socialCancelled = true;
              dialogOpen = false;
              Navigator.pop(d);
            },
            child: Text(tx('Vazgeç')),
          ),
        ],
      ),
      ),
    ).whenComplete(() => dialogOpen = false);
    try {
      await AuthService.social(
        provider,
        cancelled: () => _socialCancelled || !mounted,
        onWaitingApp: () => hint.value = tx('Onay alındı. Tarayıcıya dönüp "TR Live\'a dön" düğmesine dokunun.'),
      );
      if (!mounted) return;
      if (dialogOpen) Navigator.of(context).pop();
      if (_socialCancelled) {
        setState(() => _busy = false);
        return;
      }
      await _saveConsent();
      if (!mounted) return;
      _goHome();
    } catch (e) {
      if (!mounted) return;
      if (dialogOpen) Navigator.of(context).pop();
      setState(() => _busy = false);
      toast(context, errorText(e), error: true);
    }
  }

  // ---------------- Görünüm: logo ile aynı siyah-altın tema ----------------

  Widget _goldButton({required IconData icon, required String text, required VoidCallback? onTap, bool busy = false}) => _Pressable(
        onTap: onTap,
        child: Container(
          height: 56,
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [_Gold.light, _Gold.mid, _Gold.deep, _Gold.mid],
              stops: [0, 0.38, 0.78, 1],
            ),
            borderRadius: BorderRadius.circular(18),
            boxShadow: [BoxShadow(color: _Gold.mid.withValues(alpha: 0.35), blurRadius: 22, offset: const Offset(0, 6))],
          ),
          padding: const EdgeInsets.symmetric(horizontal: 18),
          child: busy
              ? const Center(child: SizedBox(height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: _Gold.ink)))
              : Row(children: [
                  Icon(icon, color: _Gold.ink, size: 22),
                  Expanded(child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: _Gold.ink, fontSize: 16.5, fontWeight: FontWeight.w800, letterSpacing: 0.3))),
                  const SizedBox(width: 22),
                ]),
        ),
      );

  /// İkinci sıradaki giriş yöntemleri: siyah zemin, altın çerçeve, solda yuvarlak rozet içinde simge / marka logosu.
  Widget _darkButton({required Widget logo, required String text, required VoidCallback? onTap, Color badge = Colors.white}) => _Pressable(
        onTap: onTap,
        child: Container(
          height: 56,
          padding: const EdgeInsets.all(1.3), // degrade altın çerçeve
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [_Gold.light.withValues(alpha: 0.9), _Gold.deep.withValues(alpha: 0.45), _Gold.mid.withValues(alpha: 0.85)],
            ),
          ),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16.7),
              gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Pal.surfaceHi, Pal.bg]),
            ),
            child: Row(children: [
              Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(shape: BoxShape.circle, color: badge, border: Border.all(color: _Gold.mid.withValues(alpha: 0.6))),
                child: logo,
              ),
              Expanded(child: Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Pal.text, fontSize: 16, fontWeight: FontWeight.w700, letterSpacing: 0.3))),
              const SizedBox(width: 36),
            ]),
          ),
        ),
      );

  Widget _start() => Column(key: const ValueKey('start'), mainAxisSize: MainAxisSize.min, children: [
        _goldButton(icon: Icons.phone_iphone_rounded, text: tx('Telefon numarası ile'), onTap: _busy ? null : () => _setMode(_Mode.phone)),
        const SizedBox(height: 14),
        _darkButton(
          logo: const Icon(Icons.person_rounded, color: _Gold.light, size: 22),
          badge: Pal.surface,
          text: tx('Kullanıcı adı ile'),
          onTap: _busy ? null : () => _setMode(_Mode.username),
        ),
        if (_providers['google'] == true || _providers['facebook'] == true) ...[
          const SizedBox(height: 22),
          const _OrDivider(),
          const SizedBox(height: 18),
        ],
        if (_providers['google'] == true) ...[
          _darkButton(
            logo: const CustomPaint(size: Size.square(20), painter: _GoogleG()),
            text: tx('Google ile devam et'),
            onTap: _busy ? null : () => _social('google', 'Google'),
          ),
          const SizedBox(height: 14),
        ],
        if (_providers['facebook'] == true)
          _darkButton(
            logo: const Icon(Icons.facebook_rounded, color: Color(0xFF1877F2), size: 34),
            text: tx('Facebook ile devam et'),
            onTap: _busy ? null : () => _social('facebook', 'Facebook'),
          ),
      ]);

  InputDecoration _field(String label, IconData icon, {String? hint, Widget? suffix}) => InputDecoration(
        labelText: label,
        hintText: hint,
        counterText: '',
        labelStyle: const TextStyle(color: Color(0xFFB9A57A)),
        floatingLabelStyle: const TextStyle(color: _Gold.light, fontWeight: FontWeight.w700),
        hintStyle: const TextStyle(color: Color(0xFF6E6250)),
        prefixIcon: Icon(icon, color: _Gold.mid),
        suffixIcon: suffix,
        filled: true,
        fillColor: const Color(0xE6100D08),
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: BorderSide(color: _Gold.mid.withValues(alpha: 0.28))),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: _Gold.mid, width: 1.6)),
      );

  Widget _form() {
    final phone = _mode == _Mode.phone;
    return Column(key: ValueKey('form-$phone'), mainAxisSize: MainAxisSize.min, children: [
      // Giriş yap / Kayıt ol
      Container(
        padding: const EdgeInsets.all(4),
        margin: const EdgeInsets.only(bottom: 18),
        decoration: BoxDecoration(
          color: const Color(0xCC0B0906),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: _Gold.mid.withValues(alpha: 0.3)),
        ),
        child: Row(children: [
          for (final reg in [false, true])
            Expanded(
              child: GestureDetector(
                onTap: _busy ? null : () => setState(() => _register = reg),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    gradient: _register == reg ? const LinearGradient(colors: [_Gold.light, _Gold.mid, _Gold.deep]) : null,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(reg ? tx('Kayıt ol') : tx('Giriş yap'),
                      style: TextStyle(fontWeight: FontWeight.w800, color: _register == reg ? _Gold.ink : const Color(0xFFB9A57A))),
                ),
              ),
            ),
        ]),
      ),
      TextField(
        controller: _id,
        autocorrect: false,
        cursorColor: _Gold.mid,
        style: const TextStyle(color: Colors.white, fontSize: 16),
        keyboardType: phone ? TextInputType.phone : TextInputType.text,
        textInputAction: TextInputAction.next,
        decoration: _field(phone ? tx('Telefon numarası') : tx('Kullanıcı adı'), phone ? Icons.phone_iphone_rounded : Icons.person_rounded, hint: phone ? '0555 123 45 67' : null),
      ),
      const SizedBox(height: 12),
      if (_register) ...[
        TextField(
          controller: _displayName,
          cursorColor: _Gold.mid,
          style: const TextStyle(color: Colors.white, fontSize: 16),
          textInputAction: TextInputAction.next,
          maxLength: 60,
          decoration: _field(phone ? tx('Görünen ad') : tx('Görünen ad (isteğe bağlı)'), Icons.badge_outlined),
        ),
        const SizedBox(height: 12),
      ],
      TextField(
        controller: _password,
        obscureText: !_showPassword,
        cursorColor: _Gold.mid,
        style: const TextStyle(color: Colors.white, fontSize: 16),
        onSubmitted: (_) => _submit(),
        decoration: _field(
          _register ? tx('Şifre belirle') : tx('Şifre'),
          Icons.lock_rounded,
          suffix: IconButton(
            icon: Icon(_showPassword ? Icons.visibility_off_rounded : Icons.visibility_rounded, color: const Color(0xFFB9A57A)),
            onPressed: () => setState(() => _showPassword = !_showPassword),
          ),
        ),
      ),
      if (_needTotp) ...[
        const SizedBox(height: 12),
        TextField(
          controller: _totp,
          keyboardType: TextInputType.number,
          autofocus: true,
          maxLength: 9,
          cursorColor: _Gold.mid,
          style: const TextStyle(color: Colors.white, fontSize: 18, letterSpacing: 4),
          onSubmitted: (_) => _submit(),
          decoration: _field(tx('Doğrulama kodu'), Icons.verified_user_outlined),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 4, left: 4, right: 4),
          child: Text(
            tx('Kimlik doğrulayıcı uygulamanızdaki 6 haneli kodu girin. Telefonunuza erişemiyorsanız kurtarma kodlarınızdan birini yazın.'),
            style: const TextStyle(color: Color(0xFF9B8E72), fontSize: 12, height: 1.4),
          ),
        ),
      ],
      const SizedBox(height: 22),
      _goldButton(icon: _register ? Icons.how_to_reg_rounded : Icons.login_rounded, text: _register ? tx('Kayıt ol') : tx('Giriş yap'), onTap: _busy ? null : _submit, busy: _busy),
      if (!_register)
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: TextButton(
            style: TextButton.styleFrom(foregroundColor: const Color(0xFFE8C66A)),
            onPressed: _busy ? null : () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ForgotPasswordScreen())),
            child: Text(tx('Şifremi unuttum')),
          ),
        ),
      const SizedBox(height: 8),
      TextButton.icon(
        style: TextButton.styleFrom(foregroundColor: const Color(0xFFB9A57A)),
        onPressed: _busy ? null : () => _setMode(_Mode.start),
        icon: const Icon(Icons.arrow_back_rounded, size: 18),
        label: Text(tx('Diğer giriş seçenekleri')),
      ),
    ]);
  }

  String get _subtitle => _mode == _Mode.start
      ? tx('Hoş geldin')
      : (_mode == _Mode.username ? (_register ? tx('Kullanıcı adıyla kayıt') : tx('Kullanıcı adıyla giriş')) : (_register ? tx('Telefonla kayıt') : tx('Telefonla giriş')));

  @override
  Widget build(BuildContext context) {
    final compact = _mode != _Mode.start || MediaQuery.of(context).viewInsets.bottom > 0;
    return PopScope(
      canPop: _mode == _Mode.start,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !_busy) _setMode(_Mode.start);
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: Stack(children: [
          // Zemin: logonun siyahıyla birleşen koyu zemin, logonun arkasında altın ışıma, aşağıda sıcak koyu ton.
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.black, Colors.black, Color(0xFF120C04)], stops: [0, 0.55, 1]),
              ),
            ),
          ),
          Positioned.fill(
            child: IgnorePointer(
              child: AnimatedBuilder(
                animation: _anim,
                builder: (_, __) => CustomPaint(painter: _GoldDust(_anim.value)),
              ),
            ),
          ),
          SafeArea(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              _topLinks(),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(24, 0, 24, 16),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 420),
                      child: Column(mainAxisSize: MainAxisSize.min, children: [
                    // Logo: kenarları zemine yumuşakça karışır (kutu görünmez), arkasında altın ışıma.
                    TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: 1),
                      duration: const Duration(milliseconds: 900),
                      curve: Curves.easeOutCubic,
                      builder: (_, v, child) => Opacity(opacity: v, child: Transform.scale(scale: 0.9 + 0.1 * v, child: child)),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 300),
                        curve: Curves.easeOut,
                        width: compact ? 190 : 280,
                        height: compact ? 190 : 280,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          boxShadow: [BoxShadow(color: _Gold.mid.withValues(alpha: 0.22), blurRadius: 90, spreadRadius: 6)],
                        ),
                        child: ShaderMask(
                          blendMode: BlendMode.dstIn,
                          // Yalnızca köşeler yumuşakça kaybolur; yazı ve taç kesilmez.
                          shaderCallback: (r) => const RadialGradient(radius: 0.71, colors: [Colors.white, Colors.white, Colors.transparent], stops: [0, 0.66, 1.0]).createShader(r),
                          child: Image.asset('assets/images/app_logo.webp', fit: BoxFit.cover, filterQuality: FilterQuality.medium),
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    ShaderMask(
                      shaderCallback: (r) => const LinearGradient(colors: [_Gold.light, _Gold.mid, _Gold.light]).createShader(r),
                      child: Text(_subtitle, style: const TextStyle(fontSize: 20, color: Colors.white, fontWeight: FontWeight.w700, letterSpacing: 1.2)),
                    ),
                    const SizedBox(height: 6),
                    Container(width: 70, height: 2, decoration: BoxDecoration(gradient: LinearGradient(colors: [Colors.transparent, _Gold.mid.withValues(alpha: 0.9), Colors.transparent]))),
                    const SizedBox(height: 26),
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 280),
                      switchInCurve: Curves.easeOutCubic,
                      transitionBuilder: (child, a) => FadeTransition(
                        opacity: a,
                        child: SlideTransition(position: Tween(begin: const Offset(0, 0.06), end: Offset.zero).animate(a), child: child),
                      ),
                      child: _mode == _Mode.start ? _start() : _form(),
                    ),
                      ]),
                    ),
                  ),
                ),
              ),
              // Klavye açıkken yer kaplamaz; onaysız denenince klavye kapanır ve kutu kırmızı yanar.
              if (MediaQuery.viewInsetsOf(context).bottom == 0)
                Center(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 420),
                      child: LegalConsent(value: _accepted, highlight: _flash, onChanged: (v) => setState(() => _accepted = v)),
                    ),
                  ),
                ),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Google "G" işareti, markanın dört rengiyle (48x48 ölçüsündeki resmî çizim).
class _GoogleG extends CustomPainter {
  const _GoogleG();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 48, size.height / 48);
    void draw(int color, Path path) => canvas.drawPath(path, Paint()..color = Color(color));
    draw(
        0xFFEA4335,
        Path()
          ..moveTo(24, 9.5)
          ..relativeCubicTo(3.54, 0, 6.71, 1.22, 9.21, 3.6)
          ..relativeLineTo(6.85, -6.85)
          ..cubicTo(35.9, 2.38, 30.47, 0, 24, 0)
          ..cubicTo(14.62, 0, 6.51, 5.38, 2.56, 13.22)
          ..relativeLineTo(7.98, 6.19)
          ..cubicTo(12.43, 13.72, 17.74, 9.5, 24, 9.5)
          ..close());
    draw(
        0xFF4285F4,
        Path()
          ..moveTo(46.98, 24.55)
          ..relativeCubicTo(0, -1.57, -0.15, -3.09, -0.38, -4.55)
          ..lineTo(24, 20)
          ..relativeLineTo(0, 9.02)
          ..relativeLineTo(12.94, 0)
          ..relativeCubicTo(-0.58, 2.96, -2.26, 5.48, -4.78, 7.18)
          ..relativeLineTo(7.73, 6)
          ..relativeCubicTo(4.51, -4.18, 7.09, -10.36, 7.09, -17.65)
          ..close());
    draw(
        0xFFFBBC05,
        Path()
          ..moveTo(10.53, 28.59)
          ..relativeCubicTo(-0.48, -1.45, -0.76, -2.99, -0.76, -4.59)
          ..relativeCubicTo(0, -1.6, 0.27, -3.14, 0.76, -4.59)
          ..relativeLineTo(-7.98, -6.19)
          ..cubicTo(0.92, 16.46, 0, 20.12, 0, 24)
          ..relativeCubicTo(0, 3.88, 0.92, 7.54, 2.56, 10.78)
          ..relativeLineTo(7.97, -6.19)
          ..close());
    draw(
        0xFF34A853,
        Path()
          ..moveTo(24, 48)
          ..relativeCubicTo(6.48, 0, 11.93, -2.13, 15.89, -5.81)
          ..relativeLineTo(-7.73, -6)
          ..relativeCubicTo(-2.15, 1.45, -4.92, 2.3, -8.16, 2.3)
          ..relativeCubicTo(-6.26, 0, -11.57, -4.22, -13.47, -9.91)
          ..relativeLineTo(-7.98, 6.19)
          ..cubicTo(6.51, 42.62, 14.62, 48, 24, 48)
          ..close());
  }

  @override
  bool shouldRepaint(_GoogleG old) => false;
}

/// Logodaki altın tonları.
class _Gold {
  static const light = Color(0xFFFFE9A3);
  static const mid = Color(0xFFE6B13A);
  static const deep = Color(0xFFA9760F);
  static const ink = Color(0xFF1C1405); // altın zemin üstündeki yazı
}

/// Basınca hafifçe küçülen düğme.
class _Pressable extends StatefulWidget {
  final Widget child;
  final VoidCallback? onTap;
  const _Pressable({required this.child, required this.onTap});

  @override
  State<_Pressable> createState() => _PressableState();
}

class _PressableState extends State<_Pressable> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onTap != null;
    return Semantics(
      button: true,
      enabled: enabled,
      child: GestureDetector(
        onTapDown: enabled ? (_) => setState(() => _down = true) : null,
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onTap: widget.onTap,
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: const Duration(milliseconds: 90),
          child: AnimatedOpacity(opacity: enabled ? 1 : 0.6, duration: const Duration(milliseconds: 150), child: widget.child),
        ),
      ),
    );
  }
}

class _OrDivider extends StatelessWidget {
  const _OrDivider();

  @override
  Widget build(BuildContext context) {
    Widget line(bool left) => Expanded(
          child: Container(
            height: 1,
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: left ? [Colors.transparent, const Color(0x80E6B13A)] : [const Color(0x80E6B13A), Colors.transparent]),
            ),
          ),
        );
    return Row(children: [
      line(true),
      Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(tx('veya'), style: const TextStyle(color: Color(0xFFB9A57A), fontSize: 13))),
      line(false),
    ]);
  }
}

/// Ağır ağır yükselen, parıldayan altın tozları (logonun ışıltısı gibi).
class _GoldDust extends CustomPainter {
  final double t;
  _GoldDust(this.t);

  static final List<List<double>> _seeds = () {
    final r = math.Random(7);
    return List.generate(38, (_) => [r.nextDouble(), r.nextDouble(), 0.6 + r.nextDouble() * 1.9, r.nextDouble(), 0.3 + r.nextDouble() * 0.7]);
  }();

  @override
  void paint(Canvas canvas, Size size) {
    // logonun arkasındaki sıcak ışıma
    final glow = Paint()
      ..shader = RadialGradient(colors: [const Color(0x33E6B13A), const Color(0x00E6B13A)]).createShader(
        Rect.fromCircle(center: Offset(size.width / 2, size.height * 0.3), radius: size.width * 0.75),
      );
    canvas.drawRect(Offset.zero & size, glow);
    final p = Paint();
    for (final s in _seeds) {
      final y = (s[1] - t * s[4]) % 1.0;
      final x = s[0] + math.sin((t * 2 * math.pi) + s[3] * 6) * 0.02;
      final tw = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(t * 2 * math.pi * 3 + s[3] * 10));
      p.color = const Color(0xFFFFD978).withValues(alpha: 0.55 * tw);
      p.maskFilter = const MaskFilter.blur(BlurStyle.normal, 1.6);
      canvas.drawCircle(Offset(x * size.width, y * size.height), s[2], p);
    }
  }

  @override
  bool shouldRepaint(_GoldDust old) => old.t != t;
}
