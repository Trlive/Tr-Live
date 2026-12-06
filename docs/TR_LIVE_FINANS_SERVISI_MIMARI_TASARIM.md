# TR Live — Ayrı Finans Yetkisi: Mimari Tasarım ve Tehdit Modeli (uygulama öncesi)

Durum: **TASARIM / DENETİM İÇİN**. Bu belgede kod değişikliği, migration ya da canlı işlem YOKTUR. Amaç, "finansal yetkiyi
`trlive_app` rolünden ayırma" kararının mimarisini ve tehdit modelini, uygulamaya geçmeden önce (ChatGPT denetimi için)
yazılı olarak sunmaktır.

> Şeffaflık notu: Bu mimarinin bir **referans uygulaması 2.163.3 sürümünde zaten mevcuttur** (migration 130,
> `deploy/oracle/db_roles.sql` içindeki `trlive_finance`/`trlive_minter`, `backend/src/infrastructure/database/database.js`
> içindeki ayrı finans havuzu). Aşağıdaki tasarım, denetimi kod ile yan yana yapabilmeniz için o uygulamayı birebir
> tarif eder. Denetim sonrası onaylanırsa ek kod/migration yazmadan devam edilir; değişiklik istenirse tasarım güncellenir.

## 0. Karar ve kapsam

- **Taşınmayacaklar (UX ve akış AYNEN korunur):** Bayi promosyonu/etkinlik ödülü, bayi stok yükleme/düşme, bayi talep
  onayları, Fasulye işlemleri — mevcut panel ve API akışından **taşınmaz**. Owner bu işlemleri bugünkü yönetim ekranlarından,
  aynı adımlarla yapar.
- **Değişecek tek şey:** Bu işlemlerin veritabanına yazıldığı **DB bağlantısının kimliği**. Uygulamanın normal rolü
  (`trlive_app`) artık mali kayıt yazamaz; mali yazmalar ayrı, dar yetkili bir bağlantıdan (`trlive_finance`) yürür.
- **Amaç:** `trlive_app` rolünün/bağlantısının ele geçirilmesi (DB şifresi sızması ya da SQL enjeksiyonu) durumunda
  saldırganın bayi stoğu/ödülü, Fasulye ya da ekonomi ayarı dahil **hiçbir yetkisiz finansal kayıt oluşturamaması/
  onaylayamaması**.

## 1. Tehdit modeli

### 1.1 Varlıklar
- Kullanıcı bakiyeleri: Coin, Diamond, Fasulye (USD).
- Bayi stoğu (dealer_accounts.coin_balance) ve bayi defteri (dealer_transactions).
- Mali defterler: wallet_transactions, usd_transactions, financial_audit_logs.
- Ödeme kayıtları: payment_orders (ve onayları).
- Ekonomi ayarları: app_config (lucky*/usd*/pay*/altBilling*), coin_packages, host_pay_levels(_video).

### 1.2 Aktörler ve güven sınırları
| Aktör | Yeteneği | Güven |
|---|---|---|
| Dış saldırgan (ağ) | HTTPS üzerinden API; kimliksiz | Güvensiz |
| Yetkisiz kullanıcı / yardımcı admin / admin | Oturumlu API | Kısıtlı (owner değil) |
| **Ele geçirilmiş `trlive_app` bağlantısı** | DB'de `trlive_app` olarak **ham SQL** (şifre sızması veya SQL enjeksiyonu) | **Bu tasarımın hedefi** |
| `trlive_finance` bağlantısı | Yalnızca owner mali uçlarının kullandığı ayrı bağlantı | Güvenilir (ayrı şifre) |
| Sunucu paneli (süper kullanıcı) | PANEL_PASSWORD; yedek/rol/owner Coin | Güvenilir (owner elinde) |
| Tam Node süreç ele geçirme (RCE) | Sürecin bellekteki TÜM sırları | **Kapsam dışı** (sunucu root'u ile eşdeğer) |

### 1.3 Güven sınırları (trust boundaries)
1. Ağ ↔ uygulama (HTTPS, kimlik doğrulama, requireOwner + 2FA).
2. Uygulama süreci ↔ veritabanı (iki ayrı DB rolü: `trlive_app` ve `trlive_finance`).
3. Uygulama ↔ sunucu paneli (ayrı süreç, ayrı şifre, süper kullanıcı).

### 1.4 Hedeflenen tehditler ve kapsam
- **Kapsam içi (kapatılacak):** `trlive_app` bağlantısını ele geçiren saldırgan (sızan şifre veya SQL enjeksiyonu) —
  oturum değişkenini (`trlive.finance_actor`) taklit ederek yetkisiz mint/onay/ayar değişikliği yapma.
- **Kapsam içi:** Eski sürüme geri dönüş (rollback) — eski kodun owner işareti olmadan mint yapması.
- **Kapsam içi:** Yetkisiz personel (admin/yardımcı admin) — requireOwner ile API düzeyinde zaten engelli; DB düzeyinde de
  minter değiller.
- **Kapsam DIŞI (bu tasarım bağımsız güvence vermez):** Tam Node RCE ve sunucu root ele geçirme. Bunlarda süreç her iki DB
  bağlantısının sırlarını da tutar. Bu, önceki raporlarda da belirtilen "root ele geçirilirse A sunucusu güvencesi değildir"
  notuyla aynıdır. (Buna karşı bağımsız güvence, planlanan ikinci/ayrı sunucu mimarisidir — bu belgenin kapsamı değildir.)

## 2. Mimari

### 2.1 Veritabanı rolleri (rol ayrımı — ön koşul)
| Rol | Giriş | Yetki |
|---|---|---|
| `trlive_app` | ✅ (ayrı şifre) | Uygulamanın NORMAL bağlantısı. Okuma/yazma var; **mali mint/onay/ekonomi ayarı YAZAMAZ** (guard engeller). Mint yetkilisi (minter) DEĞİL. |
| `trlive_finance` | ✅ (AYRI şifre) | Yalnızca owner mali uçlarının kullandığı bağlantı. `trlive_app` veri yetkilerini miras alır (INHERIT) + **minter**'dır. |
| `trlive_minter` | ❌ NOLOGIN | "Mali kayıt yazabilir" işaret rolü. Guard bunu arar. Üyeler: `trlive_owner`, `trlive_finance`. `trlive_app` **üye değil**. |
| `trlive_owner` | ❌ NOLOGIN | Şema sahibi (migration). minter'dır (seed/DDL). |
| `trlive_migrator` | ✅ | Yalnızca migration; `SET ROLE trlive_owner`. |
| `trlive_ro` | ✅ | Yalnızca okuma (rapor). |
| süper kullanıcı (`trlive`/panel) | ✅ | Sunucu paneli. Her şeyi yapar; minter sayılır. |

Kritik özellikler:
- `trlive_app`, `trlive_finance` rolüne **`SET ROLE` ile geçemez** (üyesi değil → `permission denied`). Yani `trlive_app`
  bağlantısını ele geçiren biri finans rolüne yükselemez.
- `trlive_finance`'in şifresi `trlive_app`'inkinden **farklıdır** ve yalnızca uygulamanın `FINANCE_DATABASE_URL`'inde bulunur.

### 2.2 Veritabanı kapısı (guard) — iki koşul birden
Korunan her mali yazmada (tetikleyici `finance_guard`, BEFORE INSERT/UPDATE) **iki** koşul aranır:
1. **İşletme sahibi işareti:** `current_setting('trlive.finance_actor')` ∈ `finance_owners` (owner kimliği + eski sürüm/
   rollback koruması).
2. **Yazan bağlantı minter olmalı:** `pg_has_role(current_user, 'trlive_minter', 'USAGE')`.

`trlive_app` işareti taklit etse bile (1) geçse de (2) başarısız → **reddedilir**. Yalnızca `trlive_finance` / panel / migration
ikisini birden sağlar. (Rol ayrımı yoksa `trlive_minter` yoktur; o zaman yalnızca (1) uygulanır — rol ayrımı bu korumanın
ön koşuludur; onsuz uygulama zaten süper kullanıcıdır.)

Korunan tablolar/koşullar:
- `wallet_transactions`: `admin_adjustment` ve bütçe türleri (`owner_adjust`, `system_test`, `event_prize`, `vip_compensation`, `marketing`).
- `usd_transactions`: `admin_adjust`.
- `dealer_transactions`: `credit`, `promo`, `admin_topup`.
- `payment_orders`: `status→paid` ve `decided_by` dolu (manuel onay; sağlayıcı webhook'u `decided_by` NULL olduğu için korunmaz).
- `coin_packages`, `host_pay_levels`, `host_pay_levels_video`: her değişiklik.
- `app_config`: ekonomi anahtarının **değeri değişince**.

### 2.3 Ayrı finans bağlantısı — mevcut API akışını DEĞİŞTİRMEDEN
Node tarafında iki bağlantı havuzu vardır: ana havuz (`trlive_app`) ve finans havuzu (`trlive_finance`,
`FINANCE_DATABASE_URL`). Yönlendirme **otomatiktir ve rota kodunu değiştirmez**:

1. `requireOwner` ara katmanı (owner + 2FA'lı oturum doğrulandıktan sonra) isteğin geri kalanını bir **bağlam** içinde
   çalıştırır: `runAsFinanceActor(ownerId, () => next())` (AsyncLocalStorage).
2. `tx()` / `query()` yardımcıları, bu bağlam etkinse (`currentFinanceActor()` doluysa) bağlantıyı **finans havuzundan**
   (`trlive_finance`) alır; değilse ana havuzdan (`trlive_app`).
3. İşlem başında `SET LOCAL trlive.finance_actor = <ownerId>` yazılır (yalnızca o işleme özel).

Sonuç: Bayi promosyonu, stok, talep onayı, Fasulye vb. uçların **rota kodu, API'si, tetikleme akışı ve kullanıcı deneyimi
değişmez**. Değişen tek şey, o owner isteğinin DB bağlantısının `trlive_finance` olmasıdır; guard bu bağlantıyı kabul eder.
Sağlayıcı webhook'u ve normal kullanıcı işlemleri owner bağlamı dışında olduğundan ana havuzdan (`trlive_app`) yürür ve
etkilenmez.

### 2.4 Owner → kullanıcı özel Coin (ayrık karar)
Bu işlem (gizli `owner_adjust`, 7 günlük saklama/silmenin konusu) halen **sunucu panelinden** (süper kullanıcı) yapılır ve
uygulama ucu 409 ile panele yönlendirir. Bu, 7 günlük inceleme/silmenin de panelde olmasıyla tutarlıdır. Bu tasarım onu
değiştirmez.

## 3. İşlem bazında yetki ve doğrulama

| İşlem | API (owner + 2FA) | Yazılan kayıt | DB rolü | Doğrulama katmanları |
|---|---|---|---|---|
| Bayi stok yükleme/düşme | `POST /dealers/:id/coins` | `dealer_transactions 'credit'` + bakiye | trlive_finance | requireOwner → finance_actor → minter guard; idempotency; tutar doğrulama |
| Bayi promo/etkinlik | `POST /dealer-promos` | `dealer_transactions 'promo'` + bakiye | trlive_finance | requireOwner; idempotency; çoklu hedef doğrulama; gizli denetim kaydı |
| Bayi talep onayı | `POST /topup-requests/:id/review` | `dealer_transactions 'admin_topup'` | trlive_finance | requireOwner (approve); durum geçişi; idempotency |
| Fasulye düzeltme | `POST /usd/adjust` | `usd_transactions 'admin_adjust'` | trlive_finance | requireOwner; idempotency; balance_after zinciri |
| Manuel ödeme onayı | `POST /payments/orders/:no/confirm` | `payment_orders paid+decided_by` | trlive_finance | requireOwner; tutar eşleşmesi; tek onay |
| Coin paketleri | `coin-packages` uçları | `coin_packages` | trlive_finance | requireOwner |
| Maaş tabloları | `agencies/pay-levels` | `host_pay_levels(_video)` | trlive_finance | requireOwner; doğrulama (validatePayLevels) |
| Ekonomi ayarları | `PUT /app-config` | `app_config` ekonomi anahtarları | trlive_finance | requireOwner; yalnızca değişen anahtar; owner-only anahtar listesi |

Her işlemde dört katman: (a) ağ/kimlik (HTTPS + token), (b) API yetkisi (requireOwner + 2FA, denetim kaydı), (c) DB rolü
(trlive_finance = minter), (d) DB kapısı (finance_guard: işaret + minter).

## 4. "trlive_app ele geçirilirse" — saldırgan ne YAPAMAZ

Saldırgan `trlive_app` bağlantısıyla ham SQL çalıştırabiliyorsa:
- `set_config('trlive.finance_actor', <owner>)` yapabilir (değişken ayarlanabilir) — **ama** korunan INSERT/UPDATE guard'ın
  (2) minter koşulunda reddedilir.
- `SET ROLE trlive_finance` → `permission denied` (üye değil).
- `trlive_finance` şifresini bilmiyor (ayrı sır; yalnızca FINANCE_DATABASE_URL'de).
- Korunan tabloları (dealer_transactions credit/promo/topup, usd admin_adjust, payment_orders onay, coin_packages,
  host_pay_levels, app_config ekonomi) **yazamaz/güncelleyemez**.
- Defter tabloları zaten yalnızca-eklenebilir (UPDATE/DELETE yok) ve `finance_owners` uygulamaya salt okunurdur (kendini
  owner yapamaz).
- Normal kullanıcı işlemleri (hediye, satın alma) yazabilir — bunlar mali üretim değildir ve kapsam dışıdır.

Kanıt yöntemi (uygulama aşamasında, doğrudan PostgreSQL): `trlive_app` ile her korunan türe `set_config + INSERT/UPDATE`
denenir → hepsi `finance_guard` hatasıyla reddedilmeli; `trlive_finance` ile aynısı geçmeli; `SET ROLE trlive_finance`
reddedilmeli.

## 5. Neden SECURITY DEFINER tek başına yeterli değil (ve bu tasarım neden farklı)

- `trlive_app`'in EXECUTE edebildiği bir SECURITY DEFINER fonksiyonu, ele geçirilmiş `trlive_app` tarafından da çağrılabilir;
  fonksiyon owner adına yazdığı için saldırgan da yazdırabilir. Yani tek başına koruma sağlamaz.
- Bu tasarımda güvenlik, **uygulama rolünün erişemediği ayrı bir kimlik/bağlantıdan** (trlive_finance, ayrı şifre, SET ROLE
  ile geçilemez) gelir. Guard ayrıca rolü (minter) arar. Dolayısıyla koruma, "uygulamanın çağırabildiği bir fonksiyona"
  değil, **ayrı yetki sınırına** dayanır.
- (İsteğe bağlı sertleştirme — tasarıma eklenebilir, uygulama değil: `REVOKE SET ON PARAMETER "trlive.finance_actor" FROM
  trlive_app` (PG 15+) ile uygulama rolünün değişkeni ayarlamasını da engellemek. Guard'ın minter koşulu bunu zaten
  gereksiz kılar, ama derinlemesine savunma için düşünülebilir.)

## 6. İşlem bütünlüğü senaryoları

| Senaryo | Mekanizma | Beklenen |
|---|---|---|
| **Çift işlem / tekrar istek** | `idempotent('<anahtar>')` ara katmanı (Idempotency-Key) + tek işlem (tx) | Aynı anahtarla ikinci istek yeni kayıt/mint üretmez |
| **Eşzamanlı istekler (yarış)** | İlgili satırlarda `FOR UPDATE` kilidi / advisory lock; bakiye ve defter aynı tx'te | Sınır/bakiye iki istekle aşılamaz; defter ile bakiye tutarlı |
| **Limit aşımı** | İş kuralındaki sınırlar (ör. bütçe aylık sınırı); bayi ödülünde haftalık sınır KALDIRILDI (owner kararı) | Sınır varsa tx içinde denetlenir ve aşılırsa tüm işlem geri alınır |
| **Yetkisiz onay** | requireOwner (API) + finance_guard minter (DB). Yardımcı admin/admin onaylayamaz; `trlive_app` yazamaz | 403 (API) ve/veya guard reddi (DB); denetim kaydı |
| **Mutabakat** | Günlük `wallet_recon_*`: bakiye ↔ defter değişmezi. Owner silme işleminde taban (led_coins) aynı tx'te düzeltilir | Fark 0 kalır; gerçek açıkta alarm; owner mali işlemleri gizli ama defterde (mutabakata dahil) |
| **Geri dönüş (rollback)** | Eski sürüm owner işaretini koymaz + minter değildir | Eski sürümde mint yapılamaz (mali işlemler donar) |
| **Webhook (sağlayıcı ödemesi)** | `decided_by` NULL → guard tetiklenmez → `trlive_app` ile çalışır | Gerçek ödeme bildirimleri bozulmaz |

## 7. Regresyon planı — bayi promosyon/ödül akışının DEĞİŞMEDİĞİ

Amaç: UX, tetikleme akışı ve API'nin birebir aynı kaldığını kanıtlamak.

1. **API sözleşmesi değişmedi:** `POST /api/admin/dealer-promos` istek/yanıt gövdesi, alanları ve hata kodları aynı
   (yalnızca arkadaki DB bağlantısı değişti). Sözleşme/route testleri (`tools/route_map`, `check.mjs`) değişiklik göstermez.
2. **Uçtan uca (E2E_DB_ROLES=1, uygulama trlive_app, mali uçlar trlive_finance):**
   - "Bayi etkinlik / promosyon ödülü" testi: owner çok bayili ödül verir; bakiyeler artar; tek tek ödüller gizli;
     denetim kaydı yazılır; sınır yok. **Beklenen: GEÇER** (finans havuzuyla).
   - "Konu 3" doğrudan rol testi: `trlive_app` promo/credit/owner_adjust/usd yazamaz; `trlive_finance` yazar.
3. **Uçtan uca (normal, rol ayrımı yok):** aynı akış tek bağlantıyla (süper kullanıcı) geçer — rol ayrımı olmayan sunucularda
   davranış değişmez.
4. **Panel/mobil WebView:** Bayi Merkezi ekranları (`/yonetim/m/dealer`) ve yönetim paneli bayi ekranı değişmez (tsc + build).
5. **Kabul ölçütü:** e2e rol modu ve normal mod yeşil; bayi promo/stok/talep/Fasulye akışlarında kod/UX farkı yok; yalnızca
   DB bağlantısı farkı loglarda görünür.

## 8. Alternatifler ve neden seçilmedi

| Alternatif | Neden seçilmedi |
|---|---|
| İşlemleri panele taşımak | Bayi promo/stok/Fasulye'nin UX ve akışını değiştirir — kararınıza aykırı |
| trlive_app'in çağırdığı SECURITY DEFINER fonksiyon | Ele geçirilmiş trlive_app da çağırır → koruma sağlamaz (madde 5) |
| İmzalı belirteç (HMAC) GUC | Belirteci üreten fonksiyon trlive_app'e açıksa yine taklit edilir; sır trlive_app'te değilse meşru uygulama üretemez |
| Yalnızca GUC (mevcut 128/129) | trlive_app GUC'u taklit edebiliyor (doğrulandı) — yetersiz |
| **Ayrı rol + ayrı bağlantı (bu tasarım)** | trlive_app finans rolüne geçemez, şifresini bilmez, guard minter arar → **seçildi** |

## 9. Kurulum, ön koşullar, geri dönüş

- **Ön koşul:** Rol ayrımı (sunucu paneli → "Rolleri ayır"). Bu olmadan `trlive_minter` yoktur ve koruma yalnızca GUC'a
  düşer; ayrıca uygulama süper kullanıcıdır.
- **Kurulum:** `db_roles.sql` rolleri (minter/finance) oluşturur; `db_roles.sh` `FINANCE_DB_PASSWORD` üretir; `install.sh`
  `FINANCE_DATABASE_URL`'i stack.env'e yazar. Uygulama yeniden başlar; owner mali istekleri finans havuzundan yürür.
- **Geri dönüş:** Rol ayrımı geri alınırsa (panel → "Eski bağlantıya dön") uygulama süper kullanıcıya döner; guard minter
  koşulu (trlive_minter var olsa da süper kullanıcı minter sayılır) ya da yoksa yalnızca GUC uygulanır. Kod geri alınırsa
  (önceki sürüm) mali işlemler donar (migration 130 guard'ı kalır); bu yüzden kalıcı kod geri dönüşünde guard tetikleyicisi
  ayrı bir adımla güvenli biçimde kaldırılmalıdır (not: canlıda yalnızca owner onayıyla).

## 10. Kalan risk (gizlenmedi)

- **Tam Node RCE / sunucu root:** Süreç her iki bağlantının sırlarını tutar → kapsam dışı (ikinci sunucu mimarisi ayrı iş).
- **Rol ayrımı yapılmadıysa:** Koruma yalnızca GUC düzeyindedir (trlive_app süper kullanıcı). Canlıda rol ayrımı zorunludur.
- **Sunucu paneli şifresi:** owner→kullanıcı Coin ve yedek/rol işlemleri süper kullanıcı panelinden; PANEL_PASSWORD güçlü olmalı.

---

### Denetim için kontrol soruları (ChatGPT'ye)
1. `trlive_app` ele geçirilirse (ham SQL), minter koşulu nedeniyle hiçbir korunan mali kaydı yazamıyor mu? (Evet — guard (2).)
2. Meşru owner akışı (requireOwner) UX değişmeden finans havuzundan yürüyor mu? (Evet — AsyncLocalStorage + havuz seçimi.)
3. `trlive_app` finans rolüne yükselebilir mi? (Hayır — üye değil, SET ROLE reddedilir, ayrı şifre.)
4. Çift işlem/limit/yetkisiz onay/mutabakat senaryoları kapsanıyor mu? (Bölüm 6.)
5. Kapsam dışı tek risk (tam RCE) açıkça belirtilmiş mi? (Bölüm 1.4, 10.)
