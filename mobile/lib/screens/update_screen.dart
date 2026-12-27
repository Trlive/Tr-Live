import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../hybrid/webview/navigation_policy.dart';
import '../hybrid/feature_flags/feature_flags.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api.dart';
import '../version.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';

/// Sunucu bu sürümü artık kabul etmiyor (yönetim paneli > Uygulama ayarları > En düşük sürüm).
class UpdateRequiredScreen extends StatelessWidget {
  final String message;
  final String? url;
  final VoidCallback onRetry;
  const UpdateRequiredScreen({super.key, required this.message, this.url, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    final link = url ?? '';
    return _Blocked(icon: Icons.system_update, title: tx('Güncelleme gerekli'), message: message, actions: [
      if (link.isNotEmpty) ...[
        SelectableText(link, textAlign: TextAlign.center, style: const TextStyle(color: Pal.cyan)),
        const SizedBox(height: Gap.m),
        FilledButton.icon(
          onPressed: () => _copyLink(context, link),
          icon: const Icon(Icons.copy),
          label: Text(tx('İndirme bağlantısını kopyala')),
        ),
        const SizedBox(height: Gap.s),
      ],
      OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: Text(tx('Tekrar dene'))),
    ]);
  }
}

/// Uygulama değiştirilip başkası tarafından yeniden imzalanmış (services/app_integrity.dart). Buradan geri dönülmez.
/// Android resmî uygulamayı kopyanın üstüne kurmaz; önce kopyanın silinmesi gerekir.
class ModifiedAppScreen extends StatelessWidget {
  final String? url;
  const ModifiedAppScreen({super.key, this.url});

  @override
  Widget build(BuildContext context) {
    final link = url ?? '';
    return _Blocked(
      icon: Icons.gpp_bad_outlined,
      title: tx('Bu uygulama resmî değil'),
      message: '${tx('Bu uygulama değiştirilmiş. Güvenliğiniz için yalnızca resmî TR Live uygulamasını kullanın.')}\n\n'
          '${tx('Bu uygulamayı telefondan silip resmî TR Live uygulamasını kurun. Hesabınız ve bakiyeniz durur.')}',
      actions: [
        if (link.isNotEmpty)
          FilledButton.icon(
            onPressed: () async {
              final u = Uri.tryParse(link);
              final ok = u != null && await launchUrl(u, mode: LaunchMode.externalApplication).catchError((_) => false);
              if (!ok && context.mounted) await _copyLink(context, link);
            },
            icon: const Icon(Icons.download),
            label: Text(tx('Resmî uygulamayı indir')),
          ),
      ],
    );
  }
}

Future<void> _copyLink(BuildContext context, String link) async {
  await Clipboard.setData(ClipboardData(text: link));
  if (context.mounted) toast(context, tx('İndirme bağlantısı kopyalandı. Tarayıcıya yapıştırın.'));
}

/// Uygulamanın devam edemediği ekran: simge, başlık, açıklama ve düğmeler.
class _Blocked extends StatelessWidget {
  final IconData icon;
  final String title, message;
  final List<Widget> actions;
  const _Blocked({required this.icon, required this.title, required this.message, required this.actions});

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(Gap.xl),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Icon(icon, size: 64, color: Pal.cyan),
                const SizedBox(height: Gap.l),
                Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                const SizedBox(height: Gap.m),
                Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim, height: 1.4)),
                const SizedBox(height: Gap.s),
                Text(tx('Yüklü sürüm: {v1}', {'v1': kAppVersion}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                const SizedBox(height: Gap.xl),
                ...actions,
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Zorunlu olmayan güncelleme: yeni sürüm yayınlandıysa her sürüm için bir kez haber verir.
Future<void> checkOptionalUpdate(BuildContext context) async {
  try {
    final c = await Api.get('/api/app/config');
    // Aynı yanıttan özellik bayrakları da okunur: bayraklar için ayrı istek açılmaz.
    Flags.applyConfig(c);
    WebViewPolicy.applyConfig(c);
    final latest = c['latestAppVersion']?.toString() ?? '0.0.0';
    if (_compare(latest, kAppVersion) <= 0) return;
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString('update_notified') == latest) return;
    await prefs.setString('update_notified', latest);
    if (!context.mounted) return;
    final url = c['updateUrl'] is String ? c['updateUrl'] as String : '';
    await showDialog<void>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(tx('Yeni sürüm var')),
        content: Text(tx('TR Live {v1} yayında (sizdeki: {v2}). Yenilikler ve düzeltmeler için güncellemenizi öneririz.', {'v1': latest, 'v2': kAppVersion})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(tx('Sonra'))),
          if (url.isNotEmpty)
            FilledButton(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: url));
                if (d.mounted) Navigator.pop(d);
                if (context.mounted) toast(context, tx('İndirme bağlantısı kopyalandı. Tarayıcıya yapıştırın.'));
              },
              child: Text(tx('Bağlantıyı kopyala')),
            ),
        ],
      ),
    );
  } catch (_) {/* sürüm bilgisi alınamazsa sessizce geçilir */}
}

int _compare(String a, String b) {
  List<int> parts(String v) {
    final p = v.split('.').map((x) => int.tryParse(x) ?? 0).toList();
    while (p.length < 3) {
      p.add(0);
    }
    return p;
  }

  final pa = parts(a);
  final pb = parts(b);
  for (var i = 0; i < 3; i++) {
    if (pa[i] != pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}
