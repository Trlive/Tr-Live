# TR Live — Düzeltmeler ve Prosedürler

Tarih: 2026-12-19 · Dal: `tr-live-security-hardening`. Canlı sisteme, canlı veritabanına ve ana dala **hiçbir şey uygulanmadı**.

## Değişen dosyalar

| Dosya | Değişiklik | Bulgu |
|---|---|---|
| `backend/src/migrations/157_totp_guard.sql` | Yeni tablo `totp_guard` (yalnız ekleme; mevcut veri değişmez) | SEC-03 |
| `backend/src/modules/users/totp.service.js` | `matchStep` (eşleşen zaman adımını döner); `verifyCode` onu kullanır | SEC-03 |
| `backend/src/modules/users/two_factor.service.js` | `verifyLogin`: hesap başına kilit, `singleUse` | SEC-03 |
| `backend/src/modules/auth/auth.routes.js` | Giriş, `singleUse: true` ile doğrular | SEC-03 |
| `backend/src/shared/i18n/messages.*.json` | Yeni 429 mesajının 8 dil çevirisi | SEC-03 |
| `backend/src/modules/finance/finance_switches.service.js`, `backend/src/modules/admin/admin_fin_ops.routes.js` | `Object.hasOwn` | SEC-04 |
| `backend/src/modules/finance/fin_crypto.js` | AES-GCM `authTagLength: 16` açıkça | H-1 (sertleştirme) |
| `mobile/android/app/src/main/AndroidManifest.xml` | `allowBackup=false`, `fullBackupContent=false` | SEC-02 |
| `mobile/tools/android_ayar_denetimi.py`, `mobile/tools/test_android_ayar_denetimi.py` | allowBackup denetimi + negatif test | SEC-02 |
| `backend/tools/security/route_inventory.mjs`, `backend/tools/security/authz_probe.mjs` | Rota envanteri + DAST yetki sondası | H-2 |
| `backend/test/totp_guard_pg.test.js`, `backend/test/idor_probe_pg.test.js`, `backend/test/authz_probe_pg.test.js` | Yeni gerçek-PG testleri | SEC-03, H-2 |
| `backend/test/finance_infra_rules.test.js`, `backend/src/modules/users/tests/totp.test.js` | Yeni birim testleri | SEC-04, H-1, SEC-03 |
| `.github/workflows/backend.yml` | Üç yeni PG testi CI listesine eklendi | — |
| `docs/security/*.md` | Bu 10 belge | — |

Mimari etki: yeni servis, bağımlılık, framework yok. API sözleşmesi değişmedi; yalnız yeni bir yanıt kodu var
(2FA kodu kilitliyken `429`). Ekran ve tasarım değişmedi.

## Geri alma
- **SEC-03:** kodu geri alın (`git revert`), ardından `DROP TABLE IF EXISTS totp_guard;`. Tablo yalnız sayaç tutar; silmek
  veri kaybı yaratmaz. Kod geri alınmadan tablo silinirse giriş 500 verir; **sıra önemlidir: önce kod, sonra tablo.**
- **SEC-02:** manifest satırlarını kaldırın. Daha önce yedeklenmiş verisi olmayan kullanıcıyı etkilemez.
- **SEC-04 / H-1:** davranışı yalnız geçersiz girdide değiştirir; geri almaya gerek beklenmez.

## SEC-01 — Eski imza anahtarı için prosedür (owner yapar)
1. **Eski anahtarı hiçbir derlemede kullanmayın.** Bugünkü kalıcı anahtar farklıdır (sertifika `A4:0D:26:77:…:EB:49`).
2. Google Play Console → Uygulama bütünlüğü → Uygulama imzalama sayfasında **yükleme anahtarı sertifikasının** SHA-256
   değerine bakın.
   - `25:98:74:44:…:B6:89` **değilse** başka işlem gerekmez.
   - **Eşitse** aynı sayfadan "Yükleme anahtarını sıfırla" isteyin ve yeni sertifikayı (bugünkü kalıcı anahtarın
     sertifikası) yükleyin. Google onaylayana kadar eski anahtarla gelen yüklemeler kabul edilir.
3. Geçmişte parolası görünen anahtar başka bir yerde (ör. başka uygulama, sunucu) kullanıldıysa orada da değiştirin.
4. Git geçmişini yeniden yazmak **önerilmez**: bütün kopyalarda sır zaten var; force push diğer dalları bozar.
5. Gelecek için: imza dosyaları `.gitignore`'da, CI kalıcı anahtarı GitHub Secrets'tan okur
   (`docs/ANDROID_IMZA_VE_DERLEME.md`); gitleaks CI taraması önerilir (bkz. `DEPENDENCY_AUDIT.md`).

## Kapatılamayanlar
- **SEC-05** (dağıtık şifre denemesi): hesap kilidi bilerek yok; artan gecikme veya CAPTCHA ürün kararı.
- **SEC-06** (KYC kapıları kapalı): hukuki onay ve owner kararı; anahtarlar bu çalışmada açılmadı.
