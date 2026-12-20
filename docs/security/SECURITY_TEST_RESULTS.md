# TR Live — Güvenlik Test Sonuçları

Tarih: 2026-12-19 (UTC) · Ortam: bulut geliştirme kabı, Linux, Node 22, PostgreSQL 16.15 yerel (üretim 18; sürüm farkı not edilir) (atılabilir veritabanları
`sec_probe`, `sec_e2e`). **Canlı sunucuya, canlı veritabanına, gerçek kullanıcıya ya da ödeme sağlayıcısına istek atılmadı.**
Fiziksel cihaz testi yapılmadı.

Tür etiketleri: STATİK (kod/analiz) · OTOMATİK (yerel test) · DAST (çalışan uygulamaya istek) · CİHAZ · ÜRETİM.

## 1. Çalıştırılan testler

| Test | Komut | Tür | Sonuç |
|---|---|---|---|
| Backend birim (tamamı) | `cd backend && npm test` (DATABASE_URL yok) | OTOMATİK | 786 test: **766 geçti, 19 atlandı (PG gerektiren), 1 kaldı** → kalan: yeni 429 mesajının İngilizcesi eksikti; eklendi, `test/i18n_messages.test.js` 3/3 geçti |
| Gerçek PG test listesi (CI ile aynı 14 dosya) | `node --test --test-force-exit <backend.yml listesi>` | OTOMATİK | **92/92 geçti** |
| Eski gerçek-PG kontrolleri | `npm run test:pg` | OTOMATİK | **TÜM KONTROLLER GEÇTİ** |
| Uçtan uca API (e2e) | `TEST_DATABASE_URL=… npm run test:e2e` (boş veritabanı, bütün migration'lar) | OTOMATİK | 76 test: **74 geçti, 2 atlandı** (yalnız `E2E_DB_ROLES=1` ile çalışır), **0 test hatası**. Son testten sonra test süreci kapanmadı (açık kalan bağlantı); 5 dk sonra elle durduruldu ve bu da "1 fail" olarak sayıldı. Bu bekleme bu kaptaki Node 22'de görüldü; CI Node 20 kullanır, orada doğrulanacak |
| TOTP kilidi (SEC-03) | `node --test test/totp_guard_pg.test.js` | OTOMATİK | **9/9** |
| IDOR / BOLA sondası | `node --test test/idor_probe_pg.test.js` | DAST + OTOMATİK | **3/3**: 21 ajans uç + 13 aile uç (yabancı) + 5 lider işlemi (sıradan üye) → hepsi 403/404, veri değişmedi |
| Yetki sondası (bütün adresler) | `node --test test/authz_probe_pg.test.js` | DAST | **1/1**: 706 adres; tokensız 665×401, 19×200 (bilerek açık), 10×400 (açık uçta girdi doğrulaması), 9×404, 2×302, 1×503 (LiveKit anahtarı yok); normal kullanıcı **316/316 yönetim adresinde 403** |
| Android ayar denetimi | `python3 -m pytest mobile/tools/test_android_ayar_denetimi.py` | STATİK | **19/19** (yeni `test_yedekleme_acik` dahil) |
| TOTP birim | `node --test backend/src/modules/users/tests/totp.test.js` | OTOMATİK | **15/15** |
| Finans kuralları birim | `node --test backend/test/finance_infra_rules.test.js` | OTOMATİK | **10/10** |

## 2. Negatif doğrulama (testler gerçekten hata yakalıyor mu?)
- **SEC-04:** düzeltme geri alınıp eski `finance_switches.service.js` ile koşuldu → test **kırıldı** (9 geçti / 1 kaldı). Düzeltmeyle 10/10.
- **Yetki sondası:** bilerek açık `/api/rooms` girdisi PUBLIC listesinden çıkarıldı → test **kırıldı** ve iki adresi
  (`GET /api/rooms`, `GET /api/rooms/countries`) adıyla raporladı. Liste geri alındı.
- **SEC-03:** G9 testi aynı kodla ikinci girişin 401 olduğunu, 10 hatalı koddan sonra 429 döndüğünü gerçek HTTP ile kanıtlar.
  Eski kodda bu çağrılar 200 / 401 dönerdi (kodda tek sınır IP başına bellek sayacıydı; test her istekte farklı
  `X-Forwarded-For` gönderir).
- **IDOR sondası:** 403/404 dışındaki her yanıtı (400 dahil) sızıntı sayar. İlk koşuda `chat/unread` 200 yakalandı;
  inceleme sonucu veri sızmadığı görüldü ve test, aileye mesaj varken 0 döndüğünü ayrıca doğrulayacak şekilde güncellendi.

## 3. Statik analiz (semgrep, yerel kural kopyası `semgrep-rules` javascript + generic/secrets)
219 uyarı, tamamı incelendi:

| Kural | Adet | Sonuç |
|---|---|---|
| missing-template-string-indicator, no-stringify-keys, no-replaceall, javascript-confirm, useless-assignment | 176 | Stil / gürültü |
| tainted-sql-string | 9 | **Yanlış alarm**: tablo/sütun adları sabit izin listelerinden (`admin_events` STATEMENT_TABLES, `activities` readItem sütunları, `campaigns` campaignBody, `room_pk` takım, `me.routes` kind oneOf, `contracts` kaynak haritası); değerler `$n` parametreli |
| html-in-template-string | 14 | **Yanlış alarm**: değişkenler `esc()` ile kaçırılıyor (OAuth dönüş sayfası, etkinlik sayfası, e-posta kodu yalnız rakam); OAuth sayfasındaki `JSON.stringify(open)` URL-kodlu sorgu içerir, `</script>` üretemez |
| detect-redos | 4 | **Yanlış alarm**: e-posta, ülke listesi, günlük ödül, alan adı kalıpları kötü niyetli 200–1000 karakterlik girdilerle < 0,1 ms |
| unsafe-dynamic-method | 3 | 2'si **gerçek → SEC-04**; 1'i (`wallet_gateway/core.js` `outcome[req.op]`) yanlış alarm: op imzalı istekte sabit listeden |
| gcm-no-tag-length | 1 | Etiket her zaman 16 bayt dilimleniyordu; yine de `authTagLength: 16` açıkça yazıldı (H-1) |
| unsafe-formatstring | 5 | Yalnız günlük (log) biçimi; güvenlik etkisi yok |
| direct-response-write | 2 | İkili medya / oyun dosyası; `nosniff` + CSP ile, HTML'de CSP var |
| detect-non-literal-regexp | 2 | Sabit etiket adı (TCMB ayrıştırıcı) ve çeviri yer tutucusu |
| incomplete-sanitization | 2 | Panelde `$` işaretinin görüntü için kaldırılması (güvenlik bağlamı değil) |
| private-key | 1 | Günlük maskeleme kalıbının kendisi (`redact.js`) |

## 4. Sır taraması (gitleaks)
- Git geçmişi: 13 eşleşme. 12'si test sırrı / yer tutucu. **1 gerçek: SEC-01** (eski imza anahtarı + parola, geçmişte).
- Çalışma ağacı: 1014 eşleşme. Neredeyse tamamı `mobile/build` test önbelleği (derleme çıktısı, depoda değil); kalanlar
  test sırları. Bugünkü ağaçta gerçek sır yok.

## 5. Bağımlılık
Bkz. `DEPENDENCY_AUDIT.md`: npm backend 0, panel 0 açık; Dart 149 paket, 4 bilinen uyarı, hepsi kurulu sürümde kapanmış.

## 6. Yapılamayan testler
| Alan | Neden | Durum |
|---|---|---|
| Fiziksel cihaz (yedekleme davranışı, oturum, WebView) | Cihaz yok | CİHAZ — BEKLİYOR |
| APK birleşik manifesti (`allowBackup`) | Bu kapta Android derlemesi yapılmadı | CI `android_derleme.yml` — BEKLİYOR |
| Üretim sunucusu (port, SSH, TLS, güvenlik duvarı) | Erişim yok, yetki verilmedi | KAPSAM DIŞI |
| Google Play Console (SEC-01 eşleşmesi) | Erişim yok | KAPSAM DIŞI |
| King / Kedi oyun sunucuları | Kaynak depoda yok | KAPSAM DIŞI |
| LiveKit Cloud / üçüncü taraf altyapı | Yetkisiz saldırı testi yasak | KAPSAM DIŞI |

## 7. Son değişikliklerden sonra yeniden çalıştırma (2026-12-19)

| Test | Sonuç |
|---|---|
| Backend birim (`npm test`) | 786 test: 767 geçti, 0 kaldı, 19 atlandı |
| `totp_guard_pg` + `idor_probe_pg` + `authz_probe_pg` (`--test-force-exit`, CI ile aynı) | 13/13 geçti |
| Android ayar denetimi (pytest) | 19/19 geçti |
