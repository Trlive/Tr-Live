# TR Live — Güvenlik Denetimi (genel rapor)

Tarih: 2026-12-19 · Dal: `tr-live-security-hardening` · Başlangıç commit'i: `f1b705a` (v2.181.0)
Ayrıntılar: `SECURITY_FINDINGS.md`, `SECURITY_REMEDIATION.md`, `SECURITY_TEST_RESULTS.md`, `API_SECURITY_AUDIT.md`,
`FINANCIAL_SECURITY_AUDIT.md`, `INFRASTRUCTURE_SECURITY_AUDIT.md`, `DEPENDENCY_AUDIT.md`, `OPEN_RISKS.md`, `PRODUCTION_READINESS.md`.

> Bu çalışma bir yapay zekâ tarafından, yalnız depo ve izole yerel test ortamı üzerinde yapıldı. Canlı sunucuya,
> canlı veritabanına, gerçek kullanıcı verisine, ödeme sağlayıcısına ve fiziksel cihaza erişilmedi.
> **Bu bir dış, bağımsız sızma testi veya denetim yerine geçmez. TR Live'ın ticari kullanıma hazır olduğu ilan edilmemektedir.**

## 1. Kapsam

| Katman | Teknoloji | Kapsam |
|---|---|---|
| Mobil | Flutter/Dart, Android yerel (Java/C, RNNoise) | Manifest, depolama, ağ, log, bağımlılık — statik |
| Backend | Node.js, Express 5, `ws` WebSocket | Tüm rotalar (706), kimlik, yetki, girdi, oturum — statik + dinamik (yerel) |
| Veritabanı | PostgreSQL (yerelde 16.15, üretim 18) | Şema, kısıtlar, tetikleyiciler, roller, migration — yerel PG üzerinde test |
| Panel | React + TypeScript | Bağımlılık, yetki (sunucu tarafı) |
| Medya | LiveKit (kendi barındırılan) | Token üretimi ve yetki kapsamı — kod incelemesi |
| Altyapı | Oracle VM, Docker Compose, Caddy, betikler | Yalnız depodaki yapılandırma (statik) |
| Oyunlar | Game Center, dış oyun sunucuları | Game Center köprüsü incelendi; **bağlı dış oyun sunucusu yok → KAPSAM DIŞI** |

## 2. Yöntem

1. Kendi önceki kodum dahil hiçbir şey güvenli kabul edilmedi; önceki raporlar kanıt sayılmadı.
2. Rota envanteri: Express router'ı sarmalayan `backend/tools/security/route_inventory.mjs` → 706 rota.
3. Dinamik yetki sondası (DAST, yerel): `backend/tools/security/authz_probe.mjs` her rotayı anonim ve normal kullanıcı olarak çağırır.
4. IDOR/BOLA sondası: iki ayrı kullanıcı/ajans/aile ile çapraz erişim + DB anlık görüntüsü karşılaştırması (`backend/test/idor_probe_pg.test.js`).
5. SAST: semgrep (javascript + generic/secrets kuralları), 219 uyarı tek tek incelendi.
6. Sır taraması: gitleaks (çalışma ağacı + tüm git geçmişi).
7. Bağımlılık: `npm audit` (backend, panel), pub.dev güvenlik duyuruları (149 Dart paketi).
8. Kod incelemesi: kimlik, oturum yenileme, WebSocket, LiveKit, PayTR, bayi/ajans sahipliği, finans anahtarları.
9. Her düzeltme için önce hatayı gösteren test, sonra düzeltme, sonra düzeltmeyi geri alıp testin düştüğünü görme (negatif doğrulama).

## 3. Mimari haritası (özet)

Flutter istemci → HTTPS (Caddy) → Express API (`backend/src/app.js`) → PostgreSQL.
Gerçek zamanlı: `ws` (`backend/src/realtime.js`, kimlik + oda üyeliği zorunlu). Ses/görüntü: LiveKit; token yalnız
backend'de üretilir (15 dk, veri yayını kapalı). Ödeme: PayTR HMAC geri çağrısı, Google Play doğrulaması, USDT/havale
elle onay. Finans yazımı tek yol (`activity_coins.applyOn` ve cüzdan servisleri) + DB tetikleyicileri + rol ayrımı
(`deploy/oracle/db_roles.sql`). Panel: aynı API, rol + owner MFA.

## 4. Sonuç sayıları

| | P0 | P1 | P2 | P3 | Toplam |
|---|---|---|---|---|---|
| Tespit edilen | 0 | 0 | 3 | 3 | 6 |
| Düzeltilen | 0 | 0 | 1 | 2 | 3 |
| Testle kapanışı doğrulanan | 0 | 0 | 1 | 1 | 2 |
| Düzeltildi, uçtan uca yeniden test edilemedi | 0 | 0 | 0 | 1 | 1 (SEC-02) |
| Açık | 0 | 0 | 2 | 1 | 3 (SEC-01, SEC-05, SEC-06) |

P0/P1 bulunmaması "P0/P1 yok" demek değildir: yalnız bu yöntemlerle bulunamadığını gösterir. Altyapı, cihaz ve
dış oyun sunucuları test edilemedi.

## 5. Mimari etki

- Yeni tablo: `totp_guard` (migration 157, yalnız ekleme). Varsayılan ayrıcalıklarla uygulama rolüne açılır (`db_roles.sql:91`).
- Yeni hata yanıtı: 2FA'da 10 hatalı denemede 429 (15 dk). İstemci zaten 429'u genel hata olarak gösteriyor.
- Android: uygulama yedeği kapatıldı (`allowBackup=false`). Kullanıcı telefon değiştirince yeniden giriş yapar.
- Finans kuralları, oranlar, bakiyeler, API sözleşmeleri, arayüz ve ses zinciri **değişmedi**.

## 6. İkinci (karşıt) inceleme

Düzeltmelerden sonra ilk incelemenin varsayımlarını sorgulayan ayrı bir tur yapıldı. **Aynı yapay zekâ tarafından
yapıldığı için gerçek bağımsız denetim değildir.**

| Kontrol | Sonuç |
|---|---|
| Testler azaldı mı? | `git diff f1b705a` test dosyalarında yalnız ekleme var; tek silinen satır bir import satırının genişletilmesi (`totp.test.js`). CI listesine 3 test eklendi, çıkarılan yok |
| Testler gerçekten hata yakalıyor mu? | Eski `finance_switches` koduyla yeni test düştü (9/1); `/api/rooms` PUBLIC listeden çıkarılınca yetki sondası 2 rotayı adıyla gösterip düştü; TOTP kilidi kaldırılınca G1 düşer |
| SEC-03 ilk düzeltme yeni hata yarattı mı? | **Evet, yakalandı:** tek kullanımlık kural ilk hâliyle oyun eklentisi onayında (30 sn içinde aynı kodla 3 işlem) uçtan uca testi bozuyordu. Kural yalnız girişe sınırlandı; adım onayı başarısı `last_step` yazmıyor. G4 testi bunu sabitliyor |
| Kontrol sunucuda mı? | Kilit ve tekrar koruması DB satır kilidiyle (`SELECT … FOR UPDATE`) sunucuda; 20 eşzamanlı istek testi (G7) sayacın kaçmadığını gösteriyor. İki backend süreci aynı DB'yi paylaştığı için süreçler arası da geçerli |
| Kilit ile hizmet engelleme | Kilidi tetiklemek için önce doğru şifre gerekir (`auth.routes.js:171-180`). Şifreyi bilen saldırgan kurbanın 2FA'sını 15 dk kilitleyebilir; bu durumda asıl sorun şifre sızıntısıdır. Kabul edildi |
| Kurtarma kodu kilitte | Kilit sırasında kurtarma kodu da reddedilir (bilerek; aksi hâlde kilit kurtarma koduyla aşılırdı) |
| Kapsam dışı kalan TOTP yolu | `confirmSetup` (`two_factor.service.js:46`) sayaçsız `verifyCode` kullanıyor. Yalnız oturum açmış kullanıcının kendi bekleyen sırrını onaylaması; hesap ele geçirme yolu değil. Bulgu sayılmadı, not edildi |
| Yeni tablo yetkisi | `totp_guard` için ayrı GRANT gerekmiyor (`ALTER DEFAULT PRIVILEGES … TO trlive_app`, `db_roles.sql:91`) |
| Finans geçmişi | Değişikliklerin hiçbiri bakiye yazmıyor; mevcut mutabakat ve finans testleri (PG listesi 92/92) geçiyor |
| Eski API davranışı | 2FA'sı kapalı kullanıcıda giriş akışı değişmedi; e2e 74 geçti |

## 7. Ticari yayın öncesi gerekenler

`PRODUCTION_READINESS.md` dosyasına bakın. Kısaca: CI yeşil, Android derlemesinde birleşik manifest kontrolü, SEC-01 için
Play imza durumunun owner tarafından teyidi, KYC/hukuk kararları (SEC-06, `docs/OPEN_RISKS.md` R-01..R-04), sunucuda salt
okunur altyapı kontrolleri, fiziksel cihaz testleri ve **dış bağımsız sızma testi**.
