# TR Live — Güvenlik Bulguları

Tarih: 2026-12-19 · Dal: `tr-live-security-hardening` (taban `f1b705a`, v2.181.0) · Yollar depo köküne göredir.

**Durum etiketleri:** DOĞRULANDI (kod veya test kanıtı var) · OLASI (şüphe var, kanıt yetersiz) · KAPSAM DIŞI / TEST EDİLEMEDİ.
**Öncelik:** P0 kritik · P1 yüksek · P2 orta · P3 düşük.

## Özet

| | P0 | P1 | P2 | P3 | Toplam |
|---|---|---|---|---|---|
| Tespit edilen gerçek bulgu | 0 | 0 | 3 | 3 | **6** |
| Düzeltilen | 0 | 0 | 1 | 2 | 3 |
| Düzeltmesi testle doğrulanan (negatif test dahil) | 0 | 0 | 1 | 1 | 2 |
| Düzeltilen ama uçtan uca yeniden test edilemeyen | 0 | 0 | 0 | 1 | 1 (SEC-02, APK düzeyi) |
| Açık kalan | 0 | 0 | 2 | 1 | 3 |

Ayrıca: 2 sertleştirme (bulgu değil), statik analizde 219 uyarı (hepsi incelendi; güvenlik açığı çıkanlar SEC-04 ile
sertleştirme H-1, kalanı yanlış alarm, bkz. `SECURITY_TEST_RESULTS.md` §3).

## Bulgular

| No | Öncelik | Durum | Başlık | Sonuç |
|---|---|---|---|---|
| SEC-01 | P2 | DOĞRULANDI | Eski Android imza anahtarı ve parolası git geçmişinde | **AÇIK** — geçmiş yeniden yazılamaz; prosedür `SECURITY_REMEDIATION.md` §SEC-01 |
| SEC-02 | P3 | DOĞRULANDI | Android `allowBackup` varsayılan açık | **DÜZELTİLDİ** — statik denetim testi var; APK'da birleşik manifest CI'da doğrulanacak |
| SEC-03 | P2 | DOĞRULANDI | 2FA (TOTP) kodunda hesap başına deneme sınırı yok; giriş kodu tekrar kullanılabiliyor | **DÜZELTİLDİ ve TEST EDİLDİ** |
| SEC-04 | P3 | DOĞRULANDI | Finans anahtarı adı Object prototipi adlarını (`constructor`…) kabul ediyor | **DÜZELTİLDİ ve TEST EDİLDİ** |
| SEC-05 | P3 | OLASI | Normal hesaplarda dağıtık şifre deneme (çok IP) ve süreç başına bellek içi sayaç | **KABUL EDİLEN TASARIM / AÇIK** |
| SEC-06 | P2 | DOĞRULANDI | KYC kapıları kodda var ama varsayılan kapalı: kapalıyken para çekimi ve bayi aktarımı kimliksiz | **AÇIK — yönetim/hukuk kararı** (kodla kapatılmaz) |

### SEC-01 — Eski imza anahtarı git geçmişinde (P2, DOĞRULANDI, AÇIK)
- **Tespit:** gitleaks git geçmişi taraması. `mobile/imza/upload.jks` ve parolaları içeren `mobile/imza/imza.properties`
  `422f9c6` (v2.117.0) ile eklenmiş; `55cf9f9` (v2.157.0) ve `a1a9dd7` ile silinmiş. Dosyalar bugünkü ağaçta yok, **geçmişte duruyor**.
- **Kanıt:** eski sertifika SHA-256 parmak izi `25:98:74:44:…:B6:89` (takma ad `trlive`). Bugünkü imza anahtarının
  sertifikası `A4:0D:26:77:…:EB:49` — **farklı**. Yani bugünkü APK'lar bu sızıntıdan etkilenmez.
- **Kök neden:** v2.117'de imza dosyası depo içinde tutuldu; sonradan silmek geçmişten çıkarmaz.
- **Risk:** eski anahtar bir zaman Google Play'e "yükleme anahtarı" olarak kaydedildiyse, depoyu gören biri o anahtarla
  imzalı paket yükleyebilir. Play'e kayıtlı değilse etkisi yok. Bu ortamdan Play Console görülemez → **TEST EDİLEMEDİ**.
- **Neden kodla kapatılmadı:** geçmişi yeniden yazmak (force push) başkalarının dallarını bozar ve görev kuralına aykırı.
  Ayrıca depo kopyalarında zaten var; yeniden yazmak sırrı geri almaz. Doğru çözüm: anahtarı **hiç kullanmamak** ve
  Play'de kayıtlıysa yükleme anahtarı sıfırlaması istemek. Parolalar bu raporda yazılmadı.

### SEC-02 — `allowBackup` açık (P3, DOĞRULANDI, DÜZELTİLDİ)
- **Tespit:** `mobile/android/app/src/main/AndroidManifest.xml` `<application>` etiketinde `allowBackup` yoktu (Android varsayılanı `true`).
- **Kök neden ve etki:** oturum belirteçleri `flutter_secure_storage` ile Keystore anahtarına bağlı şifreli tutuluyor
  (`mobile/lib/services/token_store.dart`). Google yedeği başka cihaza geri yüklenince Keystore anahtarı gelmez; şifreli
  kayıt çözülemez ve uygulama bozuk oturumla açılır. Diğer tercihler de buluta çıkar.
- **Çözüm:** `android:allowBackup="false"`, `android:fullBackupContent="false"`, `tools:replace="android:allowBackup"`.
  `mobile/tools/android_ayar_denetimi.py` artık bunu zorunlu tutuyor; `test_yedekleme_acik` negatif testi eklendi.
- **Doğrulanmayan:** birleşik (merged) release manifestinde değer bu ortamda APK derlenerek görülmedi → `android_derleme.yml`
  (ccr-* dallarında) ve fiziksel cihazda bekliyor. Kullanıcıya etkisi: telefon değiştirenler yeniden giriş yapar.

### SEC-03 — TOTP kaba kuvvet ve tekrar kullanım (P2, DOĞRULANDI, DÜZELTİLDİ ve TEST EDİLDİ)
- **Tespit:** `backend/src/modules/users/two_factor.service.js` `verifyLogin` yalnız kodu doğruluyordu. Tek sınır,
  `backend/src/middleware/security/firewall.js` `loginGuard` — **IP + kullanıcı adı** başına ve **süreç belleğinde**.
- **Kanıt (saldırı yolu):** şifresi ele geçmiş bir personel hesabında saldırgan her IP'den birkaç deneme yaparak 10⁶
  olasılıklı kodu denemeye devam edebiliyordu; iki sunucuda sayaç ayrıca ikiye bölünüyordu. Ayrıca aynı kod ~90 sn
  (±1 adım) boyunca ikinci girişte de geçiyordu (omuz üstünden görülen kod tekrar kullanılabilir).
- **Kök neden:** sayaç doğru yerde değildi (hesap yerine IP) ve kalıcı değildi (veritabanı yerine bellek).
- **Çözüm:** migration `157_totp_guard.sql` (hesap başına, veritabanında, satır kilitli sayaç): art arda **10** hatalı kod →
  **15 dk** kod kilidi (429). Kilit yalnız 2FA kodunu kapatır, şifre girişini kilitlemez. Giriş kodu tek kullanımlık
  (`singleUse`, aynı ya da eski zaman adımı reddedilir ve hatalı deneme sayılır). Yetkili işlem onaylarında (paket yükleme,
  2FA kapatma) aynı kod 30 sn içinde tekrar geçerli; orada saldırganın zaten geçerli personel oturumu olması gerekir.
- **Test:** `backend/test/totp_guard_pg.test.js` (gerçek PostgreSQL, 9 test: kilit, sıfırlama, tekrar, kurtarma kodu,
  hesap yalıtımı, eşzamanlı 20 deneme, kilit bitişi, HTTP girişi), `backend/src/modules/users/tests/totp.test.js` (`matchStep`).

### SEC-04 — Finans anahtarlarında prototip adı (P3, DOĞRULANDI, DÜZELTİLDİ ve TEST EDİLDİ)
- **Tespit:** semgrep `unsafe-dynamic-method`. `backend/src/modules/finance/finance_switches.service.js` `key in SWITCH_DEFAULTS`
  kullanıyordu; `'constructor' in {}` doğru döner. `setSwitch(…, 'constructor', true)` → `VALIDATORS.constructor` = `Object`
  → değer "geçerli" sayılır ve `finance_switches` tablosuna anlamsız bir satır yazılırdı.
- **Etki:** yalnız owner + MFA uçlarından erişilebilir (`admin_fin_ops.routes.js`) → düşük. Bakiye/para etkisi yok.
- **Çözüm:** `Object.hasOwn` (servis ve route). **Test:** `backend/test/finance_infra_rules.test.js` — eski kodda kırılıyor (doğrulandı), yeni kodda geçiyor.

### SEC-05 — Dağıtık şifre denemesi (P3, OLASI, KABUL EDİLEN TASARIM)
- `loginGuard` IP+kullanıcı adı başına ve bellek içi; kullanıcı adı başına sayaç yalnız kayıt yazar (kilitlemez). Çok IP'li
  saldırgan normal bir hesabın şifresini yavaş yavaş deneyebilir. **Bilerek** hesap kilidi yok: kilit, başkasının hesabını
  kilitleme (hizmet engelleme) aracına dönerdi. Personel hesaplarında zorunlu 2FA + SEC-03 bu riski karşılar.
- **Öneri (karar gerektirir):** şifre denemelerine artan gecikme (kilit değil) ve CAPTCHA. Bu çalışmada uygulanmadı.

### SEC-06 — KYC kapıları kapalı (P2, DOĞRULANDI, AÇIK — yönetim kararı)
- `withdraw_kyc_required`, `dealer_transfer_kyc_required` anahtarları kodda var (`finance_switches.service.js`) ve
  **varsayılan kapalı**; hukuki onaydan sonra owner panelden açacak (G7 kararı, `docs/OPEN_RISKS.md` R-05, R-07).
  Kapalı oldukları sürece yayıncı çekimi ve Fasulye → bayi aktarımı kimlik doğrulaması olmadan yapılabilir.
- Bu görev kuralları gereği anahtarlar **açılmadı** ("Hukuki veya ticari onay gerektiren işlemleri kapalı tut").

## Bulgu olmayan ama raporlanan gözlemler
- `GET /api/families/:id/chat/unread`: aile üyesi olmayana 403 yerine `{"unread":0}` döner. Sorgu üyeliğe JOIN'li; veri sızmaz
  (`backend/test/idor_probe_pg.test.js` aileye mesaj varken 0 döndüğünü doğrular).
- 8 adres bilerek misafire açık (oda listesi, afişler, gönderiler, uygulama yapılandırması, son duyuru, istemci hata
  bildirimi): `backend/tools/security/authz_probe.mjs` PUBLIC listesinde gerekçeleriyle.
