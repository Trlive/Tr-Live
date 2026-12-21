# TR Live — Finans Yönetim Kararları G1–G8 (tek rapor)

Tarih: 2026-12-19 (G5–G8 son kararları işlendi) · Kod tabanı: `ccr-80e047e0-denetim` (commit `2202139` sonrası) · Yollar `backend/src/` altındadır.

> **Bu belge karar kaydıdır, uygunluk onayı değildir.**
> Yönetim kararı verilmiş olması teknik, muhasebesel veya hukuki uygunluğun doğrulandığı anlamına gelmez.
> Bu turda kod, migration, fiyat, ödeme sağlayıcısı, canlı veritabanı ve finansal kayıt **değiştirilmedi.**

Bağlı belgeler:
- Tasarım ayrıntısı: `docs/TEK_MERKEZLI_FINANS_KARARI.md` (tek merkezli ekonomi, v3) ve `docs/COK_ULKELI_FINANS_DENETIMI.md` (denetim, v2 + G5–G8 eki).
- Uygulama sırası: `docs/FINANCIAL_REMEDIATION_PLAN.md`
- Açık riskler ve doğrulanacak konular: `docs/OPEN_RISKS.md`

Durum etiketleri:
- **Karar:** KARARLAŞTI · AÇIK (karar bekliyor)
- **Kod:** VAR (kodda kanıtlı) · KISMİ · YOK · ÇELİŞİYOR (mevcut kod karara aykırı)
- **Uygunluk:** DOĞRULANDI · DOĞRULANMADI

### Değişmez koruma kararları
1. G1–G4 ve G4-a aynen korunur; yeniden yorumlanmaz.
2. Cihaz geçmişi 365 gün geriye taranır; güçlü cihaz eşleşmesi olmadan otomatik cihaz yasağı yok.
3. TR ve AZ ortak Coin/Elmas ekonomisi korunur.
4. Coin/Elmas oranı, hediye fiyatları, maaş tablosu, ajans ve bayi komisyonları değişmez.
5. **PayTR yabancı kart kabulü, USDT hukuki durumu, vergi ve KYC yükümlülükleri doğrulanmadan canlı finansal işlem açılmaz.** (Bu dört konunun hiçbiri bugün doğrulanmış değil: `docs/OPEN_RISKS.md`.)

---

## 1. Özet tablo

| Karar | Konu | Karar durumu | Kod durumu | Hukuki / muhasebe uygunluğu | Uygulanabilir mi? |
|---|---|---|---|---|---|
| G1 | Pazar ve müşteri ülkesi (tek merkez: `market_code = TR`) | KARARLAŞTI | YOK (ülke anlık görüntüsü yok) | DOĞRULANMADI | Evet, PR-3/PR-4 ile; para akışını değiştirmez |
| G1-a | Ülke çelişkisinde Coin yüklemesi durmaz | KARARLAŞTI | YOK (inceleme kuyruğu yok) | Gerekmez (Coin miktarını etkilemez) | Evet, PR-4 |
| G2 | AZN paketleri | KARARLAŞTI: ilk aşamada **pasif** | YOK (bilerek) | — | Uygulanmayacak |
| G3 | Kur: TCMB / CBA, tarihsel, sessiz eski kur yok | KARARLAŞTI | YOK (tek sabit `payUsdtRateKurus`) | DOĞRULANMADI (kaynak erişimi, lisans) | Evet, PR-3 |
| G4 | Ters ibraz: ters kayıt, borç, ban, ilişkili cihaz yasağı | KARARLAŞTI | KISMİ (ban VAR; borç, cihaz yasağı, durum makinesi YOK) | DOĞRULANMADI | Evet, PR-6; cihaz yasağı sınırlı (§2.4) |
| G4-a | Cihaz geçmişi 365 gün geriye taranır; güçlü cihaz eşleşmesi olmadan **otomatik** cihaz yasağı yok | KARARLAŞTI | YOK (cihaz kimliği bugün istemciden geliyor = güçlü değil) | Gerekmez | Evet: tarama + elle inceleme; otomatik yasak güçlü eşleşme gelene kadar kapalı (§2.4) |
| G5 | Sabit iade rezervi **yok**; iade/ters ibraz G4 ile; sağlayıcı zorunlu rezervi ayrı izlenir | KARARLAŞTI (19.12.2026, önceki %10/120 gün İPTAL) | YOK (sağlayıcı rezervi kaydı yok) | DOĞRULANMADI (sağlayıcı sözleşmeleri) | Evet: yalnız kayıt/izleme; hiçbir bakiye bloke edilmez (§3) |
| G6 | Bayi stok maliyeti TRY | KARARLAŞTI | VAR (TRY sütunları), KISMİ (tahsilat para birimi/ülke yok) | DOĞRULANMADI (AZ bayi vergi) | Evet; mevcut kod büyük ölçüde uyumlu (§4) |
| G7 | Çekimde zorunlu KYC + IBAN/kimlik eşleşmesi | KARARLAŞTI | **ÇELİŞİYOR** (bugün yalnız telefon doğrulaması) | DOĞRULANMADI (TR/AZ mevzuat, KYC sağlayıcısı) | Kısmen: kapı kodlanabilir, eşleşme dış hizmet ister (§5) |
| G8 | `agency_commissions` silinmez, kullanım kanıtı | KARARLAŞTI | Kanıt: yazan kod YOK, okuyan 1 yer (§6) | Gerekmez | Evet, PR-8 (yazımı kapatma) |

---

## 2. G1–G4 (önceki kararlar, aynen korunur)

Ayrıntı: `docs/TEK_MERKEZLI_FINANS_KARARI.md`. Burada yalnız güncel durum:

### 2.1 G1 — Pazar
- Tek ekonomi: her siparişte `market_code = 'TR'` sabit. Müşteri ülkesi ayrı alanda, kaynağıyla (`provider_verified` > `store_verified` > `kyc` > `phone_verified` > `declared`). IP yalnız risk sinyali.
- Kod: sipariş tablolarında ülke/pazar alanı **YOK** (`migrations/122_payment_orders.sql:8-38`). Google `regionCode` okunmuyor (`modules/payments/play_billing.service.js:50,55`).

### 2.2 G1-a — Çelişki (KARARLAŞTI 19.12.2026)
- "Ülke çelişkisinde Coin yüklemesi durmasın." Çelişkili sipariş yalnız inceleme kuyruğuna düşer.

### 2.3 G2 / G3
- G2: AZN paketleri ilk aşamada açılmaz; yalnız gelecekte açılabilecek fiyat katmanı olarak tasarımda durur.
- G3: `fx_rates` tablosu tasarımda (PR-3). Bugün tek sabit kur var (`payUsdtRateKurus`). TCMB ve CBA'dan otomatik çekim **kodlanmadı ve erişimi doğrulanmadı.**

### 2.4 G4 / G4-a
- Hesap banı VAR (`account_status = 'banned'`). Borç kaydı, ters ibraz durum makinesi, kısmi iade tavanı **YOK.**
- İlişkili cihaz yasağı **YOK.** Bugün kaydedilen cihaz kimliğini telefon kendisi bildiriyor (`user_sessions.device_id`, `migrations/027…sql:14,31`); yasak kolayca atlatılabilir. Güçlü cihaz kimliği (Play Integrity vb.) kodda yok, ayrı iştir.
- **G4-a KARARLAŞTI:** ters ibrazı kaybedilen hesabın son **365 günde** kullandığı cihazlar taranır. **Güçlü cihaz eşleşmesi olmadan otomatik cihaz yasağı uygulanmaz.**
  - Bugünkü durumda (yalnız istemci bildirimli `device_id`) eşleşme güçlü sayılmaz. Bu yüzden ilk aşamada tarama yalnız **elle inceleme listesi** üretir; yasağı yetkili kişi kararla koyar.
  - Otomatik yasak, ancak güçlü cihaz kanıtı (ör. Play Integrity) eklenip test edildikten sonra açılabilir.
  - Kayıt saklama: 365 günlük tarama için oturum/cihaz kayıtlarının en az 365 gün tutulması gerekir. Bugünkü saklama süresi kodda doğrulanmadı (OPEN_RISKS R-09); KVKK açısından saklama gerekçesi belgelenmeli.

---

## 3. G5 — İade rezervi (19.12.2026 son karar)

### 3.1 Karar (aynen)
- TR Live keyfî sabit bir iade rezervi oranı veya bekletme süresi **uygulamaz.**
- Gerçekleşen iadeler ve ters ibrazlar **G4** işlem ve ters kayıt mekanizmasıyla yönetilir.
- Ödeme sağlayıcısının sözleşme gereği zorunlu tuttuğu rezervler **ayrı kaydedilir ve takip edilir.**
- Şirketin kendi risk karşılığı, gerçek iade/ters ibraz verileri ve nakit akışı analizine göre ayrıca değerlendirilir.
- Yayıncı maaşı, ajans komisyonu, bayi hakedişi ve kullanıcı Coin bakiyesi genel bir iade rezervi gerekçesiyle **bloke edilmez.**
- İleride rezerv gerekirse oran ve süre ancak somut finansal veri, sağlayıcı sözleşmesi ve yönetim onayıyla belirlenir.

**Karar geçmişi:** Aynı gün verilen "%10 rezerv / 120 gün bekletme" kararı **İPTAL EDİLDİ.** Hiçbir taslakta, tasarımda veya açık karar notunda geçerli değildir; uygulanmayacak ve kodlanmayacak.

### 3.2 Mevcut kodla uyum
| Konu | Durum | Kanıt |
|---|---|---|
| Genel rezerv / bekletme | YOK — **karara uygun** | Kodda rezerv kavramı yok |
| Maaş, ajans, bayi, Coin blokajı | YOK — **karara uygun** | Ödeme yollarında rezerv kesintisi yok (`modules/wallet/usd_wallet.service.js:144-158`) |
| İade / ters ibraz durumu | **YOK** (G4 bekliyor) | `payment_orders.status` yalnız `created, paid, failed, expired, cancelled` (`migrations/122_payment_orders.sql:23`) |
| Sağlayıcı zorunlu rezervi kaydı | **YOK** | Sağlayıcı ödemesi/mahsup kaydı tutulmuyor |
| Google Play | Ayrı | İadeyi Google yapar; bugünkü geri alma bakiye kadar, borç yok (`modules/payments/play_billing.service.js:143`) |

### 3.3 Teknik tasarım (kod yok)
- **G4 dışında yeni blokaj yok.** G4'teki itiraz bazlı geçici tutma (yalnız itiraz konusu Coin'in gittiği hediyeler için, itiraz sonuçlanana kadar) G4'ün parçasıdır ve korunur; genel rezerv değildir.
- **Sağlayıcı rezervi izleme** (ekleme-yalnız `provider_reserve_entries`): `provider`, `currency`, `amount_minor` (işaretli), `kind IN ('held','released','offset')`, `provider_ref`, `statement_date`, `source` (sağlayıcı raporu / elle girilen ekstre). Yalnız sağlayıcının **kendi ekstresinden** gelen tutarlar girilir; TR Live hesaplamaz, tahmin etmez.
- Panelde "sağlayıcıda bekleyen tutar" ayrı satır olarak gösterilir. Kullanıcı, yayıncı, ajans veya bayi bakiyesine hiçbir etkisi yoktur.
- **Risk karşılığı analizi** için veri: PR-6 sonrası gerçek iade/ters ibraz oranı (sağlayıcı ve ay bazında), ortalama sonuçlanma süresi. Oran/süre önerisi bu veri birikmeden yapılmaz.

### 3.4 Doğrulanacaklar
- Her sağlayıcı sözleşmesinde zorunlu rezerv, teminat veya ödeme bekletme maddesi var mı? (PayTR dahil). DOĞRULANMADI.
- Sağlayıcı rezerv ekstresinin API ile mi, yalnız raporla mı alınabildiği. DOĞRULANMADI.
- Risk karşılığının muhasebe kaydı (karşılık ayrılıp ayrılmayacağı) mali müşavir kararıdır. DOĞRULANMADI.

---

## 4. G6 — Azerbaycan bayi stok maliyeti (TRY)

### 4.1 Karar (aynen)
- Ortak Coin ekonomisi; bayi stok maliyetinin muhasebe ve ana raporlama para birimi TRY. AZ bayileri aynı stok ve komisyon mantığında.
- AZN stok fiyatlandırması ilk aşamada açılmaz. Gerçek tahsilat para birimi ayrıca kaydedilir. Kur için G3 kayıtları kullanılır.
- Coin miktarı, hediye değeri, maaş kuralları değişmez.

### 4.2 Mevcut kodla uyum
| Konu | Durum | Kanıt |
|---|---|---|
| Stok maliyeti TRY | VAR | `dealer_accounts.stock_cost_try NUMERIC(18,4)` (`122…sql:85`), ağırlıklı ortalama düşüm (`modules/dealers/dealers.service.js:14`) |
| Hareket başı maliyet ve satış bedeli | VAR (TRY) | `dealer_transactions.cost_try`, `price_try` (`122…sql:86-87`) |
| USDT ile stok alımı | VAR | Sipariş `price_try` TL karşılığını tutar (`122…sql:19`) |
| Ülkeye göre bayi kuralı | YOK (uyumlu) | Bayi kodunda ülke koşulu yok: AZ bayisi zaten aynı kurala tabi |
| Gerçek tahsilat para birimi | **YOK** | Bayinin son kullanıcıdan aldığı bedel yalnız `price_try` (isteğe bağlı, bayi girer). AZN alan bayi TL'ye kendisi çevirmek zorunda |
| Kur kaydı | YOK | G3 / PR-3 bekliyor |

### 4.3 Teknik tasarım (kod yok)
- `dealer_transactions`'a isteğe bağlı `collected_currency` ve `collected_minor` (bayinin gerçekte aldığı). `price_try` korunur; AZN girilirse TL karşılığı **G3 kurundan** sunucuda hesaplanır, sessiz eski kur kullanılmaz (kur yoksa yalnız ham tutar saklanır, TL boş kalır ve raporda "kur yok" görünür).
- Bayi stok alımı (platforma ödeme) zaten TRY/USDT; AZN ile platforma ödeme açılmaz.

### 4.4 Doğrulanacaklar
- AZ'de yerleşik bayinin Türk şirketine TL/USDT ödemesi: döviz mevzuatı ve AZ vergi (stopaj/KDV) yükümlülüğü. DOĞRULANMADI.
- Bayinin AZN satışının TR şirket kayıtlarında nasıl yer alacağı (aracılık mı, kendi adına satış mı). Mali müşavir. DOĞRULANMADI.

---

## 5. G7 — Çekimde KYC ve hesap doğrulaması

### 5.1 Karar (aynen)
- Çekim öncesi kimlik doğrulaması zorunlu. Banka hesabı/IBAN sahipliği doğrulanır. Üçüncü kişi hesabına ödeme yok (hukuken izin verilen istisna: belgeli + owner onayı).
- KYC tamamlanmadan çekim yok. Mevcut asgari çekim tutarı korunur; yeni Coin eşiği yok. TR ve AZ için aynı güvenlik ilkeleri; ülkeye özgü yasal gereklilikler ayrıca doğrulanır.

### 5.2 Mevcut kod — karara AYKIRI noktalar
| Konu | Bugün | Kanıt |
|---|---|---|
| Çekim kapısı | **Yalnız telefon doğrulaması** | `modules/wallet/usd_wallet.service.js:208-219` (`phone_verified_at`) |
| Önceki owner kararı | "Kimlik fotoğrafı istenmeyecek, telefon yeterli" | `usd_wallet.service.js:146-152` yorumu. **G7 bu kararı değiştiriyor;** belge ve kod yorumları güncellenmeli |
| KYC durumu | Alan VAR, iş akışı elle | `users.kyc_status` none/pending/approved/rejected (`006…sql:100`); kullanıcı talep eder (`modules/users/me.routes.js:358`), süper admin onaylar (`modules/admin/admin_events.routes.js:262-267`) |
| Tutarsızlık | Tek tek maaş ödemesi KYC ister, toplu ödeme istemez | `admin_events.routes.js:167-169` ↔ `usd_wallet.service.js:144-158` |
| Hesap bilgisi | Serbest metin, kontrol yok | `usd_withdrawals.account TEXT`, `method VARCHAR(60)` (`075_usd_wallet.sql`) |
| Ad-soyad eşleşmesi | YOK | — |
| Asgari tutar | VAR, korunur | `usdWithdrawMinCents: 1000` (`modules/system/app_config.service.js:93`) |
| **Fasulye → bayi aktarımı** | Telefon/KYC kapısı **YOK** | `usd_wallet.service.js:284-288`. Bayi karşılığını platform dışında nakit öderse bu fiilen bir çekim yoludur (OPEN_RISKS R-07) |

### 5.3 Teknik tasarım (kod yok)
- Tek kapı fonksiyonu `assertPayoutEligible(userId, { channel })`: `kyc_status = 'approved'` + doğrulanmış alıcı hesabı + risk bayrağı yok. `requestWithdrawal` ve (karar verilirse) `transferToDealer` aynı kapıyı kullanır.
- Alıcı hesabı ayrı tablo (`payout_accounts`): şifreli tam IBAN, maskeli gösterim, `iban_format_ok` (ülke uzunluğu + mod-97), `holder_match` (`unknown/matched/mismatch`, kaynağı), `third_party_exception` (belge kimliği + owner onayı, 2FA). Seviyeler `COK_ULKELI_FINANS_DENETIMI.md §5` ile aynı.
- Biçim kontrolü ≠ hesap sahibi doğrulaması: `holder_match = matched` ancak banka/sağlayıcı hizmeti ya da belgeli elle inceleme ile set edilir.
- (Tasarım önerisi, kararda yok) Riskli işlem: yeni hesap, yakın zamanda değişen alıcı hesabı, ters ibrazlı geçmiş, olağan dışı tutar → `review` durumu. Sayısal eşikler (gün, tutar) **kararda yok**; uydurulmadı, owner kararı gerekir.
- **Geçiş etkisi:** bugün KYC'siz bekleyen çekim talepleri ve Fasulye bakiyesi olan yayıncılar var olabilir. Kapı açılınca bakiye kaybolmaz; çekim yalnız KYC tamamlanana kadar bekler. Duyuru ve süre owner kararı.

### 5.4 Doğrulanacaklar
- TR: MASAK yükümlülük kapsamı, KVKK (kimlik belgesi saklama, açık rıza, saklama süresi). DOĞRULANMADI.
- AZ: kimlik belgesi türleri, yurt dışı ödeme ve vergi. DOĞRULANMADI.
- KYC ve IBAN-ad eşleşmesi sağlayıcısı (ücretli dış hizmet; seçilmedi). Elle inceleme ara çözüm olabilir.

---

## 6. G8 — `agency_commissions`

### 6.1 Kullanım kanıtı (bu dal)
| Tür | Yer | Ne yapıyor |
|---|---|---|
| Tanım | `migrations/004_profile_wip_agency.sql:143-156` | Tablo + 2 indeks |
| **Yazan kod** | **YOK** | `grep -rn "INSERT INTO agency_commissions"` kaynakta boş; git geçmişinde (v2.117.0 içe aktarımından bu yana, `git log -S`) kaynakta hiç yazım yok |
| Okuyan | `deploy/oracle/panel/server.mjs:78` | Sunucu panelinin salt okunur defter özeti listesinde satır sayısı/toplam gösteriyor |
| Yetki | `deploy/oracle/db_roles.sql:102,125` | Ekleme-yalnız defter listesinde (uygulama INSERT edebilir, UPDATE/DELETE edemez) |
| Testler / araçlar | `e2e/api.e2e.js:3616`, `tools/migration_rehearsal.mjs:33`, `tools/migration_rehearsal_138.mjs:42` | Yetki ve migration provası tablo listeleri |
| Panel / mobil | YOK | Web panel ve Flutter kodunda referans yok |
| Tarih notu | `CHANGES.md:4092` (v2.3) | "Eski hediye-başı komisyon kullanımdan kalktı" |

**Sonuç:** Aktif kullanım **yok** (kodda kanıtlı). Canlıda geçmiş satır olup olmadığı **bilinmiyor** (v2.3 öncesi yazılmış olabilir; git geçmişi v2.117'den başlıyor). Canlı veritabanına bağlanılmadı.

### 6.2 Tek yetkili komisyon kaynağı
- `agency_statements` (dönem başına ajans başına tek satır: `UNIQUE (period_id, agency_id)`, `006…sql:200`) → `creditUsd(type 'agency_bonus', refId = statement id)` (`usd_wallet.service.js:95-100`, `:144-158`).
- Çift ödeme koruması: `uq_usd_tx_once (type, ref_id)` (`077_bean_coin_exchange.sql:10-13`).
- `agency_commissions` hiçbir ödeme yoluna bağlı değil → **iki defterden mükerrer ödeme yolu bugün yok.** Risk yalnız biri tabloyu okuyup elle ödeme yaparsa doğar.

### 6.3 Karar uygulaması (PR-8, kod yok)
1. Owner canlıda salt okunur sayım yapar: `SELECT status, count(*), sum(diamond_amount), min(created_at), max(created_at) FROM agency_commissions GROUP BY status;` (OPEN_RISKS ekindeki prosedürle).
2. Yeni yazımı kapatma: `db_roles.sql`'de `REVOKE INSERT` (uygulama rolü) **veya** her INSERT'i reddeden tetikleyici. Satır silinmez, tablo silinmez.
3. Sunucu panelindeki satıra "arşiv (kullanılmıyor)" etiketi.
4. `accrued` satır varsa: bunlar ödenmemiş eski hak ediş mi, yoksa `agency_statements`'a çoktan yansımış mı? Elle inceleme + owner kararı; otomatik ödeme yok.

---

## 7. Sonraki PR sırası (özet)

Ayrıntı ve ön koşullar: `docs/FINANCIAL_REMEDIATION_PLAN.md`.

| PR | İçerik | Durum | Ön koşul |
|---|---|---|---|
| PR-1 | Fasulye + bayi stok mutabakatı | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG 4/4, CI tamamı geçti); canlıda çalışmadı | — |
| PR-2 | IBAN/hesap maskeleme (log + API + panel; kayıtlı tam görüntüleme) | Tamamlandı ve test edildi (yerel + CI; canlıya alınmadı) | — |
| PR-8 | `agency_commissions` yazımını kapatma + arşiv etiketi | Bekliyor | Canlı sayım (owner) |
| PR-3 | Sipariş anlık görüntü (ülke, para birimi, kur) + `fx_rates` | Tamamlandı ve test edildi (9ee2cbe; anahtar kapalı) | — |
| PR-4 | Play `regionCode` + ülke çözümleyici + inceleme kuyruğu (G1-a) | Kısmen (regionCode kaydı var; inceleme kuyruğu yok) | PR-3 |
| PR-5 | Ödeme adaptör kaydı (davranış değişmeden) | Bekliyor | PR-3 |
| PR-7a | KYC çekim kapısı + alıcı hesabı tablosu (G7) | Tamamlandı ve test edildi (anahtar kapalı) | G7 hukuki teyit; şifreleme anahtarı; geçiş duyurusu |
| PR-6 | İade/ters ibraz durum makinesi, borç, ban (G4) | Tamamlandı ve test edildi; cihaz için yalnız elle inceleme listesi | Otomatik cihaz yasağı için G4-a |
| PR-9 | Sağlayıcı zorunlu rezervi izleme (G5; TR Live rezervi yok) | Bekliyor | Sağlayıcı sözleşmesi |
| PR-10 | Bayi tahsilat para birimi/ülke alanları (G6) | Bekliyor | PR-3 |
| PR-T | TR+AZ ortak işlem testleri | Bekliyor | PR-3, PR-4 |
| PR-11 | Çift taraflı muhasebe gölge görünümü | Tamamlandı ve test edildi (`fin_journal`) | — |

## 8. Ek yönlendirme: USD referanslı finans (19.12.2026)

- **Yönlendirme:** TRY gerçek tahsilat para birimi kalır; USD ortak hesaplama ve değer referansı olur. G1–G8 aynen
  korunur; G5'te iptal edilen sabit rezerv geri gelmez.
- **Durum:** TASARIM / ONAY BEKLİYOR. Kod, fiyat, maaş ve komisyon değişmedi.
- **Bulgu:** gider tarafı (maaş, ajans primi, Fasulye) zaten USD, gelir tarafı TL. Kur riski şirkette.
- **Düzeltme:** `TEK_MERKEZLI_FINANS_KARARI.md` Ek-A'daki en kötü durum marjı (%−2/−4) ajans primini iki kez saydığı
  için hatalıydı.
- Ayrıntı ve hesaplar: `docs/USD_REFERANSLI_FINANS.md`.


## Beta finans kilidi (21.12.2026, v2.189.0)

- Google Play beta süresince gerçek para işlemleri sunucuda kapalı: `financial_lock=true`, `beta_test_mode=true` (migration 165, yalnız satır yoksa eklenir).
- Beta kazançları gerçek maaş, ajans primi veya çekilebilir bakiyeye dönüşmez; gerçek kazanç `finance_live_since` (ilk açılışta bir kez yazılır) tarihinden başlar.
- Mevcut bakiyeler ve geçmiş kayıtlar silinmez, sıfırlanmaz. Bekleyen yükümlülükler panelde ayrıca listelenir.
- Açma/kapama yalnız owner + 2FA, gerekçeli ve denetim kayıtlı. Açılış önizleme + onay kodu + hazırlık kontrolleri ister.
