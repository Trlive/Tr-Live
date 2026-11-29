import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../hybrid/webview/navigation_policy.dart';
import '../hybrid/feature_flags/feature_flags.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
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
    return PopScope(
      canPop: false,
      child: Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(Gap.xl),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.system_update, size: 64, color: Pal.cyan),
                const SizedBox(height: Gap.l),
                Text(tx('Güncelleme gerekli'), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                const SizedBox(height: Gap.m),
                Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim, height: 1.4)),
                const SizedBox(height: Gap.s),
                Text(tx('Yüklü sürüm: {v1}', {'v1': kAppVersion}), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                const SizedBox(height: Gap.xl),
                if (link.isNotEmpty) ...[
                  SelectableText(link, textAlign: TextAlign.center, style: const TextStyle(color: Pal.cyan)),
                  const SizedBox(height: Gap.m),
                  FilledButton.icon(
                    onPressed: () async {
                      await Clipboard.setData(ClipboardData(text: link));
                      if (context.mounted) toast(context, tx('İndirme bağlantısı kopyalandı. Tarayıcıya yapıştırın.'));
                    },
                    icon: const Icon(Icons.copy),
                    label: Text(tx('İndirme bağlantısını kopyala')),
                  ),
                  const SizedBox(height: Gap.s),
                ],
                OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: const Text('Tekrar dene')),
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
          TextButton(onPressed: () => Navigator.pop(d), child: const Text('Sonra')),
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
