import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/app_integrity.dart';
import '../services/device_info.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'verify_screens.dart';

/// Yayıncı güvenliği penceresi. Sunucu bir yayıncı işlemini 'publisher_…' koduyla geri çevirince ortak hata yolu ([guard]) açar:
///  - yeni telefon: yayıncı hesabına bağlamak için doğrulama (e-posta kodu, SMS, iki adımlı kod) ya da yönetim incelemesi,
///  - ret / kısıtlama: neden ve itiraz,
///  - inceleme ve güncelleme: yalnız bilgi.
/// Kararı her zaman sunucu verir; buradaki hiçbir seçim denetimi atlatmaz. Başka hesapla ilgili bilgi gösterilmez.
class PublisherGuard {
  PublisherGuard._();

  static bool handles(Object e) => e is ApiException && (e.code ?? '').startsWith('publisher_');
  static bool _open = false;

  static Future<void> show(BuildContext context, ApiException e) async {
    if (_open) return;
    _open = true;
    try {
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: Colors.transparent,
        builder: (_) => PublisherGuardSheet(code: e.code!, message: e.message),
      );
    } finally {
      _open = false;
    }
  }

  /// Hassas isteğe eklenen bilgi: bu telefon ve (alınabilirse) yalnız bu istek için geçerli Google belgesi. Belge alınamazsa
  /// istek yine gider; ne olacağına sunucu karar verir.
  static Future<Map<String, dynamic>> evidence(String purpose) async {
    final device = await DeviceInfo.withKey();
    final uid = Session.id;
    try {
      final c = await Api.post('/api/publisher/challenge', {'purpose': purpose}).timeout(const Duration(seconds: 8));
      final secret = c['challenge'];
      final project = int.tryParse('${c['project']}');
      if (secret is! String || project == null) return {'device': device};
      final token = await AppIntegrity.tokenFor(project, 'trlive-publisher:$uid:$secret:${device['key'] ?? ''}');
      return {'device': device, if (token != null) 'proof': {'challenge': secret, 'token': token}};
    } catch (_) {
      return {'device': device};
    }
  }
}

class PublisherGuardSheet extends StatefulWidget {
  final String code;
  final String message;
  const PublisherGuardSheet({super.key, required this.code, required this.message});

  @override
  State<PublisherGuardSheet> createState() => _PublisherGuardSheetState();
}

class _PublisherGuardSheetState extends State<PublisherGuardSheet> {
  final _text = TextEditingController();
  Map<String, dynamic>? _status;
  bool _loading = true;
  bool _busy = false;
  String? _step; // null: seçenekler · email/totp: kod · review/appeal: açıklama
  String? _sentTo;
  String? _error;

  bool get _verify => widget.code == 'publisher_device_verify';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      _status = await Api.post('/api/publisher/status', {'device': await DeviceInfo.withKey()});
    } catch (_) {/* seçenekler gösterilemez, açıklama yine görünür */}
    if (mounted) setState(() => _loading = false);
  }

  List<String> get _methods => [for (final m in (_status?['methods'] as List? ?? const [])) '$m'];
  bool _pending(String kind) => (_status?['pending'] as List? ?? const []).any((p) => p is Map && p['kind'] == kind);

  Future<void> _run(Future<void> Function() job) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await job();
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _go(String step) => setState(() {
        _step = step;
        _error = null;
        _text.clear();
      });

  Future<void> _start(String method) async {
    if (method == 'totp') return _go('totp');
    if (method == 'email') {
      return _run(() async {
        await Api.post('/api/publisher/device/email');
        _sentTo = Session.me.value?['email']?.toString();
        if (mounted) _go('email');
      });
    }
    final phone = Session.me.value?['phone']?.toString();
    if (phone == null || _busy) return;
    final token = await verifyPhone(context, phone);
    if (token != null && mounted) await _send('phone', {'idToken': token});
  }

  Future<void> _send(String method, Map<String, dynamic> extra) => _run(() async {
        final r = await Api.post('/api/publisher/device/verify', {'method': method, ...extra, ...await PublisherGuard.evidence('device')});
        if (!mounted) return;
        toast(context, r['status'] == 'approved' ? tx('Yeni cihazın yayıncı hesabına bağlandı. Yayına başlayabilirsin.') : tx('İsteğin incelemeye alındı. Sonuçlanınca bildirim gelir.'));
        Navigator.pop(context);
      });

  Future<void> _appeal() => _run(() async {
        await Api.post('/api/publisher/appeal', {'message': _text.text.trim(), 'device': await DeviceInfo.withKey()});
        if (!mounted) return;
        toast(context, tx('İtirazın alındı. Sonuçlanınca bildirim gelir.'));
        Navigator.pop(context);
      });

  Widget _option(IconData icon, String title, String sub, VoidCallback onTap) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Material(
          color: Pal.surfaceHi,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: Pal.outline)),
          clipBehavior: Clip.antiAlias,
          child: ListTile(
            enabled: !_busy,
            leading: Icon(icon, color: Pal.amber),
            title: Text(title, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700, fontSize: 15)),
            subtitle: Text(sub, style: const TextStyle(color: Pal.textDim, fontSize: 12)),
            trailing: const Icon(Icons.chevron_right_rounded, color: Pal.textDim),
            onTap: onTap,
          ),
        ),
      );

  List<Widget> _choices() => [
        if (_methods.contains('email')) _option(Icons.mail_outline_rounded, tx('E-posta kodu'), tx('Kayıtlı e-postana 6 haneli kod göndeririz.'), () => _start('email')),
        if (_methods.contains('phone')) _option(Icons.sms_outlined, tx('SMS kodu'), tx('Kayıtlı telefon numarana kod göndeririz.'), () => _start('phone')),
        if (_methods.contains('totp')) _option(Icons.shield_outlined, tx('Doğrulama uygulaması'), tx('İki adımlı doğrulama kodunu gir.'), () => _start('totp')),
        if (!_pending('device_transfer'))
          _option(Icons.support_agent_rounded, tx('Bunlara erişemiyorum'), tx('Yönetim isteğini inceler; bu sürede yayın açılamaz.'), () => _go('review'))
        else
          Text(tx('Cihaz isteğin inceleniyor. Sonuçlanınca bildirim gelir.'), style: const TextStyle(color: Pal.amber, fontSize: 13)),
      ];

  List<Widget> _form() {
    final code = _step == 'email' || _step == 'totp';
    return [
      if (_step == 'email' && _sentTo != null)
        Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(tx('Kod {v1} adresine gönderildi.', {'v1': _sentTo!}), style: const TextStyle(color: Pal.textDim, fontSize: 13))),
      if (code)
        CodeField(controller: _text, onFull: (v) => _send(_step!, {'code': v}))
      else
        TextField(
          controller: _text,
          maxLines: 4,
          maxLength: _step == 'appeal' ? 1000 : 500,
          style: const TextStyle(color: Pal.text),
          decoration: InputDecoration(
            hintText: _step == 'appeal' ? tx('Durumunu kısaca anlat (ör. telefonu ikinci el aldım).') : tx('Kısaca anlat (ör. eski telefonum bozuldu).'),
            hintStyle: const TextStyle(color: Pal.textDim),
          ),
        ),
      const SizedBox(height: 14),
      GoldButton(
        busy: _busy,
        label: code ? tx('Doğrula') : tx('Gönder'),
        onTap: () {
          final v = _text.text.trim();
          if (code ? v.length != 6 : v.length < 10) {
            setState(() => _error = code ? tx('6 haneli kodu gir.') : tx('En az 10 karakter yaz.'));
          } else if (_step == 'appeal') {
            _appeal();
          } else {
            _send(_step!, code ? {'code': v} : {'message': v});
          }
        },
      ),
      TextButton(onPressed: _busy ? null : () => setState(() => _step = null), child: Text(tx('Geri'), style: const TextStyle(color: Pal.textDim))),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final appeal = !_verify && _status?['canAppeal'] == true;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Container(
        decoration: const BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(22)), border: Border(top: BorderSide(color: Pal.outline))),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(18, 18, 18, 14),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Icon(_verify ? Icons.phonelink_lock_rounded : Icons.verified_user_outlined, color: Pal.amber, size: 26),
                const SizedBox(width: 10),
                Expanded(child: Text(tx('Yayıncı güvenliği'), style: const TextStyle(color: Pal.cyan, fontSize: 18, fontWeight: FontWeight.w900))),
              ]),
              const SizedBox(height: 10),
              Text(widget.message, style: const TextStyle(color: Pal.text, fontSize: 14, height: 1.4)),
              const SizedBox(height: 16),
              if (_loading)
                const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator(color: Pal.amber)))
              else if (_step != null)
                ..._form()
              else ...[
                if (_verify) ..._choices(),
                if (appeal) _option(Icons.gavel_rounded, tx('İtiraz et'), tx('Bir yanlışlık varsa yönetim inceler.'), () => _go('appeal')),
                if (!_verify && _pending('appeal')) Text(tx('İtirazın inceleniyor. Sonuçlanınca bildirim gelir.'), style: const TextStyle(color: Pal.amber, fontSize: 13)),
                TextButton(onPressed: () => Navigator.pop(context), child: Text(tx('Kapat'), style: const TextStyle(color: Pal.textDim))),
              ],
              if (_error != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Pal.red, fontSize: 13))),
            ]),
          ),
        ),
      ),
    );
  }
}
