# TR LIVE — Sözleşme / Maaş-Fasulye / Yönetim Panelleri / Bayilik: Nihai Rapor (K1–K6)

**Sürüm:** 2.163.6  ·  **Durum:** ✅ TAMAMLANDI
**Testler:** Birim 600/600 (12 DB testi atlandı) · Bütünleşik e2e (gerçek PostgreSQL, rol ayrımı) 66/66

Bu rapor, dokuz bölümlük istek kapsamında yapılan uçtan uca düzeltme ve tamamlama
çalışmasını özetler. Kurallar kodda doğrudan düzeltildi; her değişiklik gerçek
PostgreSQL üzerinde çalışan bütünleşik API testleriyle doğrulandı.

---

## K1 — Sözleşme/onay tetikleme (✅)

**İstenen:** Kayıt sırasında yalnızca genel şartlar + tek "okudum kabul ediyorum";
yayıncı/ajans/bayi sözleşmeleri yalnızca o hizmete girilince ve **otomatik kabul**
edilerek (bloke eden ekran yok); kullanıcı metni yalnızca isterse görür.

**Yapılan:**
- `requireContract(kind)` artık **428 fırlatmıyor**; `ensureAutoAccept` ile hizmete
  girişte sözleşmeyi arka planda (bloke etmeden) kaydediyor (`contracts.routes.js`).
- Yayıncı olma (`self-join`) işlemi, sözleşmeyi **aynı transaction** içinde
  `via='self_join'` ile otomatik kaydediyor (`agencies.routes.js`).
- Bayi paneli (`/api/dealer/me`) ilk açılışta otomatik kabul ediyor (`via='auto_dealer'`).
- Kayıt değişmez (immutable), aynı sürüm ikinci kez kaydedilmez, kabul geçmişi korunur.
- Migration `133_contracts_general_autoaccept.sql` (ek: GEN türü + genel sıra) —
  additive, canlıda çalıştırılmadı.

**e2e kanıtı:** `sözleşme: yayımlama, işlemle birlikte kabul (ajans), panelde tek
dokunuş, değiştirilemez kayıt, kapılar` — ✔ (bloke 428 YOK; otomatik kabul doğrulandı).

---

## K2 — Maaş / Fasulye / Coin / USD (✅)

**İstenen:** Telefon doğrulaması maaş/Fasulye hesaplamasını, yatırmasını veya
görüntülenmesini **bloke etmemeli**; telefon yalnızca nakit/USD **çıkışında** (çekim,
ödeme hesabı) gerekli. Fasulye otomatik yatar, doğrudan nakde çevrilmez, yalnızca
Coin'e (kendine/başkasına) çevrilir; ay sonu otomatik, idempotent; 1 Fasulye = 1 USD.

**Yapılan:**
- `SALARY_PAYABLE_SQL` artık yalnızca **sözleşme** kapısı (`BROADCASTER_CONTRACT_SQL`);
  telefon koşulu kaldırıldı (`usd_wallet.service.js`). Telefon doğrulanmamış yayıncının
  maaşı **kaybolmaz ve bloke olmaz** — hak edilen maaş dönem kapanışında yatar.
- `salaryStatus` artık telefonu sebep olarak göstermiyor; tek kapı `contract_missing`
  (`instant_salary.service.js`).
- Çekim (`requestWithdrawal`) telefon doğrulaması istiyor (`phone_required`, 403) —
  yalnızca para çıkışı tarafında. 8 dile çeviri eklendi.
- Mobil/panel ekranları buna göre güncellendi (telefon-maaş uyarıları kaldırıldı;
  bekleyen maaş mesajı sözleşme temelli).

**e2e kanıtı:** `telefonu doğrulanmamış yayıncının maaşı ödenir (telefon maaş kapısı
değil, K2)` — ✔; `ay sonu: kota elması maaşa, kalan 5:1 Coin'e …` — ✔; `Fasulye: Coin'e
çevirme (kendine) ve başkasına gönderme` — ✔; `dolar cüzdanı: çekim telefon doğrulaması`
— ✔.

---

## K3 — Owner / Admin / Yardımcı Admin yetki matrisi (✅)

**İstenen:** Mevcut yetki matrisini çıkar; tek yönetim altyapısı, rolle ayrışan menü/işlem;
arka uçta zorla (menü gizleme ≠ API erişimi); MFA ve mali ayrımı koru.

**Yapılan:**
- `docs/YETKI_MATRISI.md` — roller (Owner/Admin/Yardımcı Admin), zorlanan uçlar, katmanlar
  (requireStaff → default-deny + allowlist → requireSuperAdmin → requireOwner + finance_guard).
- Mimari zaten "menü gizleme ≠ API erişimi"ni sağlıyordu; e2e'ye kanıt iddiaları eklendi:
  yardımcı admin `/api/admin/usd` ve `/api/admin/contracts/templates` uçlarına **403**.
- Hiçbir rolün önceki yetkisi kaldırılmadı.

**e2e kanıtı:** yardımcı admin ayrı mount edilen admin-only uçlara arayüzden bağımsız
403 alıyor — ✔.

---

## K4 — Panel sadeleştirme (✅)

**İstenen:** En çok 6 kategori; mobil-okunur; siyah-altın kimlik; kaydedilmemiş değişiklik.

**Yapılan:** `panel-shell.tsx` adminGroups 7 → **6 kategori**: Ana Sayfa, Kullanıcılar,
Finans, İşletme Yönetimi, Destek ve Güvenlik, Sistem Ayarları. Tüm 30 bağlantı korundu
(ikon/badge/adminOnly/keys/match); rol bazlı menü gizleme ve siyah-altın kimlik aynen.
Form sayfalarında kaydedilmemiş değişiklik göstergesi (`dirty`) mevcut. TypeScript temiz.

---

## K5 — Bayilik doğrudan satın alma (✅)

**İstenen:** Doğrulanmış ödeme webhook'u ile stok otomatik yüklensin (manuel admin onayı
olmadan); imza doğrulaması, idempotency, tutar/para birimi/sipariş/bayi eşleşmesi, tek
transaction; admin yalnızca istisnaları incelesin; gerçek entegrasyonu olmayan sağlayıcıya
sahte başarı yok.

**Yapılan / durum:**
- Çekirdek zaten `payment_orders` akışında mevcuttu: `createOrder(kind='dealer')` →
  PayTR/USDT webhook → `settle` → `fulfillOrder` bayi bakiyesini + stok maliyetini **tek
  transaction**ta yazıyor; imza (`paytrCallbackValid`), idempotency (FOR UPDATE +
  `status='paid'` + benzersiz `provider_ref`), tutar ve sağlayıcı eşleşmesi var.
- `availableProviders` yalnızca gerçek anahtarı tanımlı sağlayıcıları listeler
  (**sahte başarı yok**); havale `auto:false` → owner teyidi (istisna incelemesi).
- **Eklenen (eksik olan tek nokta):** `fulfillOrder`'a **para birimi (currency) eşleşmesi**
  — uyuşmazlıkta `currency_mismatch` olayı + 409. PayTR 'TRY', USDT 'USDT' geçiyor.

**e2e kanıtı:** bayi stok siparişi + webhook akışı testleri — ✔.

---

## K6 — Bütünleşik test, sürüm, teslim (✅)

- **Birim testler:** `npm test` → **600/600** geçti (12 DB testi atlandı).
- **Bütünleşik e2e (gerçek PostgreSQL + rol ayrımı, `E2E_DB_ROLES=1`):** `npm run test:e2e`
  → **66/66** geçti. Uygulama süper olmayan `trlive_app` ile koşar; mali yazımlar ayrı
  `trlive_finance` bağlantısı + `finance_guard` ile korunur (doğrulandı).
- **Doğrulama sırasında bulunan ve düzeltilen:** e2e sözleşme/maaş testleri K2 öncesi
  telefon/KYC kapısını kodluyordu (bayat). Kod K1/K2 niyetine uygun olduğundan **testler
  yeni davranışa hizalandı** (sözleşme tek kapı; telefon yalnızca çekimde). Bu, kullanıcının
  istediği "sözleşme ve maaş akışlarını e2e'de doğrula" talebinin doğrudan sonucudur.
- **Sürüm:** 2.163.5 → **2.163.6** (backend + mobil).
- **Not:** Gerçek ödeme sağlayıcı (PayTR/USDT) entegrasyonları yalnızca ortam
  değişkeniyle etkinleşir; testlerde sahte yanıt (`fetchImpl`) kullanılır — canlı ödeme/
  gerçek kullanıcı/bakiye ile deney yapılmadı.

### Değiştirilen başlıca dosyalar
- Backend: `contracts.{routes,service}.js`, `agencies.routes.js`, `usd_wallet.service.js`,
  `instant_salary.service.js`, `payments.service.js`, `pay.routes.js`, i18n (8 dil),
  migration 133, `e2e/api.e2e.js`.
- Panel: `panel-shell.tsx`, `admin/contracts/contracts.tsx`, `admin/users/user-actions.tsx`.
- Mobil: `contract_screen.dart`, `home_screen.dart`, `income_screens.dart`,
  `usd_wallet_screen.dart`, `l10n/*.dart`.
- Belgeler: `YETKI_MATRISI.md`, bu rapor.
