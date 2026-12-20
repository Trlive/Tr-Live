# TR Live — Bağımlılık Denetimi

Tarih: 2026-12-19 · Ortam: bulut geliştirme kabı (osv.dev'e erişim yoktu; npm ve pub.dev'in kendi uyarı servisleri kullanıldı).

| Bileşen | Araç | Sonuç |
|---|---|---|
| Backend (Node) | `npm audit` (geliştirme bağımlılıkları dahil ve hariç) | **0 açık** |
| Yönetim paneli (React/Vite) | `npm audit` | **0 açık** |
| Mobil (Dart/Flutter) | pub.dev `advisories` API, `pubspec.lock`'taki 149 barındırılan paket tek tek | 4 bilinen uyarı (`archive`, `http`, `shared_preferences_android`); **hepsi kurulu sürümde kapanmış → etkileyen 0** |
| Android yerel (Gradle) | — | Bu ortamda taranmadı (Maven uyarı veritabanına erişim yok) — TEST EDİLEMEDİ |
| Yerel C (RNNoise, ses motoru) | — | Kaynak depoda; sürüm sabit. CVE taraması yapılmadı — TEST EDİLEMEDİ |

## Lisans
Yeni bağımlılık eklenmedi. Önceki görevlerde RNNoise (BSD-3) ve DeepFilterNet karşılaştırmasının lisansları belgelendi
(`docs/` ses raporları). Bu çalışmada ayrıntılı lisans taraması yapılmadı.

## Sır taraması
gitleaks: geçmişte 1 gerçek bulgu (SEC-01), bugünkü ağaçta gerçek sır yok.

## Öneriler (uygulanmadı, karar gerektirir)
- CI'a gitleaks adımı (yalnız yeni commit'ler) — yeni sırların depoya girmesini engeller.
- Dart için `dart pub outdated --mode=security` adımının CI'a eklenmesi.
- Android Gradle bağımlılıkları için OWASP Dependency-Check (ağ erişimi gerekir).
