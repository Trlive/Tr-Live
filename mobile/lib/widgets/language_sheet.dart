import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import 'app_theme.dart';

/// Uygulamanın dilleri (giriş ekranı ve Ayarlar → Dil). Seçilen dilin kodunu döner; dili çağıran değiştirir.
Future<String?> pickLanguage(BuildContext context) => showModalBottomSheet<String>(
      context: context,
      backgroundColor: Pal.surface,
      showDragHandle: true,
      isScrollControlled: true, // kısa ekranda liste kayar (alttaki diller ekran dışında kalıyordu)
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(tx('Dil'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
          Flexible(
            child: ListView(shrinkWrap: true, children: [
              for (final code in L10n.supported)
                ListTile(
                  leading: Text(L10n.flags[code]!, style: const TextStyle(fontSize: 22)),
                  title: Text(L10n.names[code]!, style: const TextStyle(fontWeight: FontWeight.w700)),
                  trailing: L10n.lang.value == code ? const Icon(Icons.check_circle, color: Pal.cyan) : null,
                  onTap: () => Navigator.pop(c, code),
                ),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            child: Text(tx('Dil seçmezsen telefonunun dili kullanılır; uygulamada yoksa bölgenin dili.'), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          ),
        ]),
      ),
    );
