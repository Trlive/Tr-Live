# TR Live — Üretime Hazırlık (güvenlik açısından)

Tarih: 2026-12-19 · Dal: `tr-live-security-hardening`

> **Bu belge üretim onayı değildir.** Bir yapay zekâ TR Live'ın ticari kullanıma hazır olduğunu ilan edemez.
> Nihai karar owner, hukuk ve bağımsız güvenlik uzmanı değerlendirmesiyle verilir.

## 1. Bu dalın durumu

| Konu | Durum |
|---|---|
| Kod değişiklikleri | 3 düzeltme (SEC-02, SEC-03, SEC-04) + 2 sertleştirme (H-1 GCM etiket uzunluğu, H-2 yetki/IDOR sondaları) |
| Yerel testler | Backend birim, PG listesi, `test:pg`, uçtan uca, i18n, Android ayar denetimi — sonuçlar `SECURITY_TEST_RESULTS.md` |
| CI | Push sonrası çalışır; sonuç rapora eklenir. **CI yeşil olmadan birleştirilmez** |
| Birleştirme | **Yapılmadı.** `main`'e birleştirmek canlı güncellemeyi başlatır; owner kararı |

## 2. Canlıya geçmeden önce zorunlu koşullar

1. CI'daki tüm işler yeşil (backend, PG testleri, panel, mobil, Android derlemesi).
2. Android derlemesinde birleşik manifestte `allowBackup=false` (SEC-02) görülmüş olmalı.
3. SEC-01: Owner, Play Console'da eski sertifikanın kullanılmadığını teyit etmeli.
4. Veritabanı yedeği alınmış ve geri yükleme denenmiş olmalı (`update.sh` yedek almadan migration uygulamaz).
5. Sunucuda salt okunur altyapı kontrolleri (`INFRASTRUCTURE_SECURITY_AUDIT.md`).
6. Varlık koruması (v2.182.0): CI `apk_dogrula.sh` şifreli görsel + sertifika gömme denetimi yeşil; 2.182.0 dağıtıldıktan sonra panelde en düşük sürüm 2.182.0 (`VARLIK_KORUMA.md` §7).
7. Telefonda: giriş, 2FA (10 hatalı denemede 429 ve 15 dk bekleme), oyun eklentisi onayı, uygulama yedeği kapalı.

## 3. Ticari yayın öncesi ek koşullar (bu dalın dışında)

- Hukuk: USDT, yabancı kart, vergi, KYC (`docs/OPEN_RISKS.md` R-01…R-04) ve KYC anahtarlarının açılması (SEC-06).
- Dış bağımsız sızma testi (mobil + API + altyapı).
- Panelden dış oyun sunucusu bağlanırsa onun ayrı güvenlik incelemesi.
- KVKK aydınlatma, saklama süreleri ve silme sürecinin hukuki değerlendirmesi.

## 4. Migration 157 ve geri alma

- `157_totp_guard.sql` yalnız yeni tablo ekler; mevcut veriye dokunmaz, kilit süresi ihmal edilebilir (boş tablo oluşturma).
- Geri alma sırası: önce kodu önceki sürüme döndür (eski kod tabloyu kullanmaz), sonra isterseniz `DROP TABLE totp_guard;`.
  Tabloyu bırakmak zararsızdır.
- Manifest değişikliği yeni APK ile geri alınabilir.
