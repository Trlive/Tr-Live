# TR Live v2.176.0 — Ortak Coin geçidi (Seamless Wallet) teslim raporu

Tarih: 2026-12-13 · Dal: `ccr-80e047e0-denetim` (aynısı `ccr-80e047e0-r0c4op`) · Önceki rapor: `docs/OYUN_FINANS_GECIDI_FAZ1.md`

Bu rapor "TR LIVE — YOHO / BIGO / XENA SEVİYESİNDE GLOBAL OYUN PLATFORMU VE ORTAK COIN SİSTEMİ" görevinin kod teslimidir.
Canlı sunucuya ve canlı veritabanına bağlanılmadı. Migration 146 canlıda çalıştırılmadı, deploy yapılmadı. Gerçek bir oyun
sağlayıcısı eklenmedi. Hiçbir şey gerçek telefonda denenmedi.

Durum etiketleri: **TAMAMLANDI VE TEST EDİLDİ** · **KODLANDI, TESTİ YOK** · **BEKLİYOR** (dış koşula bağlı) ·
**DOĞRULANMADI** (cihaz, canlı ya da gerçek sağlayıcı gerekiyor).

---

## 0. Kısa sonuç

| Konu | Durum |
|---|---|
| Ortak Coin geçidi: Balance, Debit, Credit, Refund, Rollback, Transaction Status, Round Settlement, sağlayıcı kimlik doğrulaması, mutabakat | TAMAMLANDI VE TEST EDİLDİ (yerel PostgreSQL) |
| Tek Coin yazma yolu `activity_coins.applyOn` korundu; ikinci cüzdan, ikinci bakiye ya da paralel Coin defteri yok | TAMAMLANDI VE TEST EDİLDİ |
| İki oyun modeli ayrı: A (havuzlu/ücretli, kuralı TR Live belirler) ve B (sonucu sağlayıcı belirler, sınırlı) | TAMAMLANDI VE TEST EDİLDİ |
| Sağlayıcı başına adaptör yapısı (bugün tek adaptör: TR Live'ın kendi imzalı protokolü `native`) | TAMAMLANDI VE TEST EDİLDİ |
| Panel: sağlayıcı, geçit anahtarı, limitler, işlem geçmişi, uyarılar, iç ve sağlayıcı mutabakatı, owner telafisi | KODLANDI, derleme ve tip denetimi geçti; panel ekranları elle denenmedi |
| Mobil: sağlayıcı sonuçlu oyunda açılıştan önce açık onay, kartta harcama aralığı | TAMAMLANDI VE TEST EDİLDİ (widget testi); cihazda DOĞRULANMADI |
| Faz 1'in üç sorunu (zamanlayıcı yalıtımı, askıdaki hesaba iade, aynı kimlik farklı tutar) | TAMAMLANDI VE TEST EDİLDİ (commit `6ad18b1`) |
| Eski Etkinlik sağlayıcı ucu (sınırsız tutar, düz metin anahtar) | Davranış değişmedi; çakışan tekrar artık kaydediliyor. Kapatma ya da sınırlama ÜRÜN SAHİBİ KARARI (§10) |
| Ludo, TEK | Değişmedi |
| King, Kedi | BEKLİYOR: ZIP paketleri teslim edilmedi; incelenmedi, entegre edilmedi |
| İlk gerçek sağlayıcı | BEKLİYOR: anlaşma, resmî API belgesi, test ortamı yok (§7) |
| Sağlayıcı sonuçlu oyunun (slot/fishing benzeri) hukuki ve mağaza uygunluğu | ÜRÜN SAHİBİ ve HUKUK KARARI. Geçit varsayılan KAPALI, yayın iki ayrı owner onayına bağlı (§11) |

**En önemli uyarı:** Model B, satın alınmış Coin'in şansa dayalı bir sonuçla harcanıp kazanılmasıdır. Mevcut kod aynı şeyi
havuzlu oyunlar için bilerek kapatıyor (`rules.js:99`: "Coin yatır → şans → Coin"). Oyundan kazanılan Coin hediye edilip
Elmas → maaş → Fasulye → nakit zincirine girebildiği için (Faz 1 raporu §5.5) bu, kumar niteliği riskidir. Model B'yi
kodladım çünkü açıkça istediniz. Ama hukuk ve mağaza değerlendirmesi ile nakit köprüsü kararı verilmeden hiçbir sağlayıcı
sonuçlu oyunu yayına almamanızı öneriyorum. Kod bunu kendiliğinden yapmaz: geçit kapalı başlar, yayın iki owner onayı ister.

---

## 1. Mevcut Game Center ve finans sisteminin gerçek analizi

Ayrıntılı analiz Faz 1 raporundadır (`docs/OYUN_FINANS_GECIDI_FAZ1.md` §1–§2). Bu turda kaynak koddan yeniden doğrulananlar:

- **Coin'in tek yazma yolu:** `backend/src/modules/games/activity_coins.service.js:37` `applyOn(c, userId, {...})`.
  Aynı transaction içinde `users.coins`, `activity_ledger` ve `financial_audit_logs` yazılır. `(activity, tx_id)` tekildir.
  Aynı kimlik aynı içerikle gelirse ilk sonuç döner; farklı kullanıcı, tür ya da tutarla gelirse `TXID_CONFLICT` (`:54`).
- **Game Center Coin adaptörü:** `game_center/coin_adapter.js` her Coin hareketini `applyOn`'a yönlendirir; yeni geçit de
  yalnız bunu kullanır (`wallet_gateway/common.js:47` `moveCoin()`).
- **Masasız sağlayıcı oyunu (v2.175):** `game_center/direct.service.js:182` `providerOp` / `:201` `providerOpOn`. Havuzlu tur
  girişi, iadesi ve sıralamayla kapanışı burada; geçit model A için bunu çağırır, ikinci bir havuz yazmaz.
- **Olay kaydı:** `gc_events` (değiştirilemez olay geçmişi; tur kapanışı `event_key` ile tekil).
- **Eski Etkinlik ucu:** `modules/games/activities.routes.js:189` `POST /api/activity-provider/:id/balance`. Tutarı
  sağlayıcı belirler; anahtar `activity_items.app_secret` sütununda düz metin (§10).

## 2. YoHo / BIGO / Xena benzeri deneyim için gereken mimari

Bu uygulamaların iç kodu ve sağlayıcı sözleşmeleri kamuya açık değil; Faz 1 raporunda bunu "DOĞRULANAMADI" olarak
işaretledim ve burada da bir iddiada bulunmuyorum. Kamuya açık sağlayıcı belgelerinde (Faz 1 §3) ortak olan desen
şudur ve TR Live'a bu biçimde uygulandı:

1. Oyuncunun tek bakiyesi platformda kalır (Seamless). Sağlayıcı bakiye tutmaz; her harcama ve kazanç için platformu çağırır.
2. Her istek imzalı ve zaman damgalıdır; her işlemin sağlayıcı tarafından verilen tekil kimliği vardır.
3. Aynı kimlik tekrar gelirse ilk sonuç aynen döner (sağlayıcı ağ hatasında güvenle yeniden dener).
4. Geri alma (rollback) ve iade (refund) ayrı işlemlerdir; geri alma, harcamadan önce gelse bile harcamayı engeller.
5. Tur kapanışı tektir; kapanmış tura harcama ya da kazanç yazılmaz.
6. Platform, sağlayıcının işlem raporuyla kendi kaydını karşılaştırır (mutabakat).

Transfer Wallet (sağlayıcıya bakiye aktarma) **yazılmadı**. Gerekçe: Seamless çalışırken ikinci bir bakiye yeri açmak
"ikinci cüzdan" yasağına aykırı olur ve yarım transfer riski getirir. Yalnız Seamless sunmayan bir sağlayıcı zorunlu
kılarsa ayrı bir fazda değerlendirilmeli (Faz 1 §4).

## 3. Ortak Coin geçidi — dosya bazında

Hepsi `backend/src/modules/game_center/wallet_gateway/` altında (toplam 1063 satır):

| Dosya | Görev |
|---|---|
| `routes.js` | `POST /api/game-center/wallet/:providerId/v2/:op` (sağlayıcı → TR Live). İmza doğrulama, geçit anahtarı, sağlayıcı başına eşzamanlı istek sınırı, okuma/yazma ayrımı. Yönetim uçları `mountWalletAdmin` (`:74`). |
| `core.js` | Finans çekirdeği. `execute` (`:142`): işlem kimliği kilidi → tekrar/çakışma denetimi → iş kuralı (SAVEPOINT) → `gc_wallet_tx` kaydı, hepsi tek COMMIT. `balance` (`:39`), `status` (`:47`), model A yönlendirmesi `poolOp` (`:61`), tek harcamanın geri alınması `rollback` (`:91`). |
| `outcome.js` | Model B: `debit` (`:30`), `credit` (`:67`), `refund` (`:114`), `settle` (`:138`), `rollbackDebit` (`:151`). |
| `limits.js` | Saf kurallar: tur sınırları, harcama denetimi `debitCheck` (`:75`), kazanç denetimi `creditCheck` (`:92`), sağlayıcı başına eşzamanlılık sayacı (`:105`). |
| `common.js` | Kilitler (işlem kimliği, tur, kullanıcı), oturum ve oyuncu çözümü, defter kimlikleri, tur durumu. |
| `reconcile.js` | İç mutabakat (`:16`), sağlayıcı raporu karşılaştırması (`:60`), panel uyarıları (`:104`), özet, işlem listesi, owner telafisi `adjust` (`:162`). |
| `adapters/native.js`, `adapters/index.js` | Sağlayıcı protokolü → kanonik istek; imza (`:36`), doğrulama (`:47`), ayrıştırma (`:78`). |

Diğer değişen dosyalar:

- `backend/src/migrations/146_game_wallet_gateway.sql`: `gc_wallet_tx` tablosu (sağlayıcı işlem kaydı;
  `UNIQUE(provider_id, provider_tx_id)`), `gc_providers` için adaptör, ikinci anahtar, limitler ve `wallet_enabled`
  (varsayılan `FALSE`), `gc_games.outcome_limits`, ekonomi listesine `outcome`. Yalnız ekleme; mevcut satır değişmez.
- `deploy/oracle/db_roles.sql`: `gc_wallet_tx` uygulama rolü için yalnız ekleme ve okuma (güncelleme ve silme yok).
- `backend/src/app.js`: geçit yolu için ham gövde saklanır (imza ham baytlar üzerinden).
- `game_center/direct.service.js`: `providerOp` → `providerOpOn` ayrımı (geçit aynı transaction'da çağırır); model B oyunu
  geçit kapalıyken açılmaz (`wallet_disabled`).
- `game_center/catalog.service.js`, `rules.js`: tur sınırları ve yayın kuralı (§8).
- Panel: `web/panel/src/modules/admin/game_center/game-center.tsx` ("Coin geçidi" sekmesi ve sağlayıcı alanları).
- Mobil: `mobile/lib/game_center/gc_models.dart`, `gc_launcher.dart`, `gc_home.dart`, `mobile/lib/l10n/en.dart`.

### 3.1 Protokol (TR Live'ın kendi sözleşmesi)

- Başlıklar: `X-TRLive-Ts` (saniye) ve `X-TRLive-Sign` = hex HMAC-SHA256(anahtar, `"v2\n<providerId>\n<op>\n<ts>\n" + ham gövde`).
  Zaman penceresi ±300 sn. İşlem türü ve sağlayıcı kimliği imzaya dahildir: bir işlemin imzası başka işlemde kullanılamaz.
- İşlemler: `balance`, `debit`, `credit`, `rollback`, `refund`, `settle`, `status`.
- Anahtar değeri veritabanında **tutulmaz**; yalnız ortam değişkeninin adı tutulur (`secret_env`, `secret_env_next`).
  İkinci anahtar, kesintisiz anahtar yenileme içindir; hangi anahtarla imzalandığı her kayda yazılır (`key_slot`).
- Panelde `GET /api/admin/game-center/wallet/contract` sözleşmeyi gösterir (sağlayıcıya verilecek teknik özet).

## 4. Sağlayıcı adaptör sistemi

- Her sağlayıcının `gc_providers.adapter` alanı bir adaptör adı taşır. Adaptör üç şey yapar: imzayı doğrular, isteği
  kanonik biçime çevirir (`{ op, txId, sessionId, pid, round, amount, refTxId, final, ranking }`), yanıtı sağlayıcının
  beklediği biçime çevirir. Çekirdek protokolden habersizdir.
- Bugün tek adaptör var: `native` (yukarıdaki TR Live protokolü). Kendi oyun sunucumuz ve bu protokolü kabul eden bir
  sağlayıcı doğrudan bununla çalışır.
- Farklı protokollü bir sağlayıcı için `adapters/<ad>.js` yazılır ve `adapters/index.js`'e eklenir. Çekirdek, finans kodu
  ve diğer sağlayıcıların kodu değişmez. **Bu adaptör, sağlayıcının resmî API belgesi ve test ortamı olmadan yazılmayacak.**
- Bir sağlayıcının yoğunluğu diğerini durdurmaz: eşzamanlı istek sınırı sağlayıcı başınadır (varsayılan 8; dolunca
  `503 BUSY` + `Retry-After`, sağlayıcı aynı kimlikle yeniden dener).

## 5. Finans çekirdeğinde korunan ve değişen yerler

**Korunan (değişmedi):** `activity_coins.applyOn` tek Coin yazma yolu; `users.coins` tek bakiye; `activity_ledger` ve
`financial_audit_logs`; Elmas, Fasulye, maaş, ajans, bayi, para çekme kodları; Ludo ve TEK oyun motorları.

**Değişen (Faz 0, commit `6ad18b1`):**

- `applyOn`: `allowInactive` seçeneği (yalnız artı hareket; askıdaki hesaba başlamış turun iadesi ya da kazancı yazılır,
  denetim kaydına hesap durumu eklenir). Harcama yine yalnız etkin hesaptan.
- `applyOn`: aynı `tx_id` aynı kullanıcıda farklı tutar ya da türle gelirse `TXID_CONFLICT` (önceden ilk sonuç sessizce dönüyordu).
- `sessions.service.js` `sweep` ve `direct.service.js:316` `sweepRounds`: bir kaydın hatası diğer kayıtların iadesini
  durdurmaz; hata `sweep.error` olayı olarak yazılır.
- `direct.service.js` `providerOpOn`: aynı olay kimliği farklı içerikle gelirse `409 TX_CONFLICT` + güvenlik olayı.

**Yeni (bu tur):** `gc_wallet_tx` yalnız sağlayıcı işlem kaydıdır (bakiye değildir). Coin her zaman `applyOn` ile hareket eder;
`gc_wallet_tx` satırı, `activity_ledger` satırı ve bakiye değişikliği aynı COMMIT'tedir.

## 6. Mevcut dört oyun

- **Ludo ve TEK:** kod değişmedi. Masalı oyunlar geçidi kullanmaz; oyun motorundan gelen sonuçla mevcut yolda kalır.
  Game Center testleri (`game_center_pg`, `game_center_lobby_pg`) bu turdan sonra da geçti.
- **King ve Kedi:** ZIP paketleri teslim edilmedi. Kaynakları incelemedim, entegre etmedim, tahminle oyun yazmadım.
  Paketler gelince yapılacak iş: oyunun ekonomisine göre (sabit girişli/havuzlu ise model A, sonucu oyun sunucusu
  belirliyorsa model B) Game Center kaydı ve oyun sunucusunun bu protokolle imzalı çağrısı. Oyunun kendi kuralları ve
  tasarımı değişmez; uygulamaya gömülmez, ayrı oyun kökeninden açılır (v2.174).
- **Kedi Çarkı bugün eski Etkinlik ucunu kullanıyor** (Faz 1 raporu, "Kodda üç somut sorun"). Geçide taşınması King/Kedi paketiyle birlikte yapılmalı.

## 7. İlk gerçek sağlayıcı için gerekenler

Teknik:

1. Resmî API belgesi: işlem türleri, istek/yanıt şeması, hata kodları, yeniden deneme kuralı, zaman aşımları.
2. Test ortamı (sandbox) ve test hesapları; sağlayıcının sertifikasyon adımları.
3. Seamless desteği. Yoksa Transfer modeli ayrı faz ve ayrı karar.
4. İşlem kimliği garantisi: her harcama/kazanç/iade için tekil, yeniden denemede aynı kimlik.
5. Tur kimliği ve "tur bitti" bildirimi; iptal ve geri alma davranışı.
6. İmza yöntemi (bizimkine uymuyorsa adaptörde çevrilir) ve anahtar yenileme süreci.
7. Günlük ya da istek üzerine işlem raporu (mutabakat için; panelde karşılaştırma hazır).
8. Oyun istemcisi biçimi: HTML5/WebView ise mevcut ayrı oyun kökeni ve güvenli köprü kullanılır; yerel SDK gerekiyorsa
   ayrıca değerlendirilir (uygulamaya kaynak kod olarak gömülmez).
9. Sağlayıcı sunucu IP'leri (ileride IP kısıtı için) ve sağlık adresi.

Ticari ve hukuki (benim karar veremeyeceğim konular):

- Sözleşme, gelir paylaşımı, minimum ücretler, ülke kısıtları.
- Oyunun RTP/kazanç oranı ve bunun kim tarafından denetlendiği.
- Google Play ve App Store'un o oyun türü için koşulları; yaş sınırı.
- Kazanılan Coin'in nakit zincirine girip girmeyeceği (§11).

## 8. Güvenlik, eşzamanlılık, performans ve mutabakat

**Güvenlik**

- İmza + zaman damgası + işlem türü imzada; eski istek (`wallet.stale`) ve yanlış imza (`wallet.bad_signature`) güvenlik
  olayı olarak yazılır. Bilinmeyen sağlayıcı da yazılır.
- Sağlayıcı veritabanına erişmez, bakiye yazamaz, sınırı aşan tutar isteyemez. Model A'da kazanç tutarı bildiremez
  (`POOL_CREDIT_FORBIDDEN`); dağıtımı TR Live hesaplar.
- Sağlayıcı yalnız kendi oturumlarının oyuncusunu sorgulayabilir; başka sağlayıcının oturumu `403 FORBIDDEN`.
- Yönetim uçları: okuma yönetici (iki adımlı doğrulamalı süper yönetici), Coin'e dokunan ve geçidi açan üç uç yalnız owner.
- Geçit sağlayıcı başına **varsayılan kapalı**. Kapalıyken yeni harcama ve bakiye sorgusu reddedilir; açık turların kazancı,
  iadesi, geri alması ve kapanışı sürer (Coin yarıda kalmasın diye).

**Model B yayın kuralı (`rules.js:89–115`):** imzalı harici sağlayıcı, yalnız masasız açılış, sabit giriş tutarı yok,
eksiksiz ve tutarlı tur sınırları (`minSpend`, `maxSpend`, `maxWinPerRound`, `maxMultiplier` ≤ 10000, `maxSessionDebit`,
`maxDailyDebitPerUser`), owner'ın uygunluk kaydı ve ayrıca "sağlayıcı sonuçlu oyun" onayı (`outcomeAck`). Sınırlar yayınlanmış
sürümden okunur: değişiklik yeni bir owner yayını gerektirir.

**Sunucuda denetlenen sınırlar:** tek harcama alt/üst; oturum, kullanıcı-oyun günlük ve kullanıcı-sağlayıcı günlük net
harcama; tur kazancı ≤ min(turdaki net harcama × kat, tur kazanç sınırı); harcaması olmayan tura kazanç yazılamaz.

**Eşzamanlılık:** kilit sırası her işlemde aynı (kendi işlem kimliği → başvurulan işlem kimliği → tur → kullanıcı), bu
yüzden geçit işlemleri birbirini kilitlemez. Kullanıcı satırı kilitli olduğu için iki eşzamanlı harcama bakiyeyi eksiye
düşüremez.

**Tekrar ve çakışma:** aynı kimlik + aynı içerik → ilk yanıt (`duplicate: true`). Aynı kimlik + farklı içerik →
`409 TX_CONFLICT` + `wallet.tx_conflict` güvenlik olayı. Kalıcı retler (4xx) kaydedilir, sonradan "geçerli" olamaz.
Geçici hatalar (5xx) kaydedilmez; transaction bütünüyle geri alınır, sağlayıcı aynı kimlikle yeniden dener.

**Mutabakat:**

- İç: her uygulanmış geçit kaydının defter satırıyla tutarı ve kimliği eşleşiyor mu; eşi olmayan defter satırı var mı.
- Sağlayıcı raporu: panelde sağlayıcının işlem listesi yapıştırılır; TR Live'da olmayan, tutarı farklı, TR Live'da
  reddedilmiş ve sağlayıcı raporunda olmayan işlemler ayrı listelenir. Salt okumadır; sonuç olay kaydına yazılır.
- Uyarılar: çakışan tekrarlar, imza/zaman hataları, zamanlayıcı hataları, sağlayıcının kapatmadan bıraktığı turlar
  (varsayılan 30 dk), sınır retleri.
- Telafi (owner): sağlayıcının düşürdüğü bir harcamanın iadesi ya da hatalı bir kazancın geri alınması. Tek seferlik,
  gerekçe zorunlu, olay kaydına yazılır, yine `applyOn` üzerinden.

**Performans:** yalnız işlevsel testler yapıldı. Yük testi ve işlem süresi ölçümü **yapılmadı**; bir sağlayıcı geldiğinde
onun test ortamıyla, canlı olmayan bir sunucuda yapılmalı. Her harcamada üç net harcama sorgusu çalışır; `gc_wallet_tx`
üzerindeki indeksler migration 146'da tanımlı.

## 9. Uygulama aşamaları ve testler

| Aşama | Durum |
|---|---|
| Faz 0: zamanlayıcı yalıtımı, askıdaki hesaba iade, çakışan tekrar | TAMAMLANDI (`6ad18b1`) |
| Faz 1: geçit çekirdeği, adaptör, migration 146 | TAMAMLANDI (`b45d17d`, `8017c50`) |
| Faz 1: panel ve mobil | TAMAMLANDI (`5ab3f24`) |
| Faz 2: King ve Kedi | BEKLİYOR (ZIP paketleri) |
| Faz 3: ilk lisanslı sağlayıcı | BEKLİYOR (anlaşma + resmî belge + test ortamı + hukuk kararı) |
| Faz 4: Transfer Wallet | Gerekirse; bugün gerekmiyor |

### 9.1 Çalıştırılan testler ve gerçek sonuçlar

Yerel ortam: PostgreSQL 16 (canlı 18), Node 22, Flutter (depodaki sürüm). Testlerin hiçbiri canlı sistemde çalışmadı.

| Test | Sonuç |
|---|---|
| Sunucu birim takımı (`node --test`, tamamı) | 744 test: 728 geçti, 0 kaldı, 16 atlandı (PostgreSQL isteyen dosyalar veritabanı adresi olmadan atlanır) |
| Gerçek PostgreSQL: `game_wallet_gateway_pg` (11), `game_wallet_gateway` (10), `game_center_pg`, `game_center_lobby_pg`, `activity_coins` | İlk koşu 53/53 geçti. Son iki dosyaya eklenen iki testten sonra bu iki dosya yeniden: 21/21 geçti |
| Migration provası (`tools/migration_rehearsal_138.mjs`, 146 kilitleri dahil, boş geçici veritabanında) | Tüm denetimler GEÇTİ |
| Panel: `tsc --noEmit`, `eslint`, `next build` | Hatasız |
| Flutter: `analyze` (game_center + en.dart) | 11 bilgi notu; değişiklikten öncekiyle aynı, yeni uyarı/hata yok |
| Flutter: `gc_screens_test`, `gc_lobby_test` | 27/27 geçti |
| Sunucu statik denetimi (`npm run check`) | İlk CI'da KALDI, düzeltildi, yerelde hatasız (§12) |
| CI'ın backend adımlarının yerel eşdeğeri, temiz veritabanında: birim takımı, uçtan uca (`test:e2e`), `test:pg`, PostgreSQL test listesi (`backend.yml`), iki migration provası | Birim 745 test: 729 geçti, 0 kaldı, 16 atlandı. Uçtan uca hatasız (çıkış kodu 0). `test:pg`: tüm kontroller geçti. PostgreSQL listesi 45/45. İki prova: tüm denetimler GEÇTİ |
| Tam Flutter takımı | Yerelde çalıştırılmadı; CI Mobile işinde geçti (§12) |

### 9.2 İstenen senaryolar

| Senaryo | Nasıl korunuyor | Test |
|---|---|---|
| İki eşzamanlı Coin tahsilatı | Kullanıcı satırı kilidi; bakiye eksiye düşmez | TEST EDİLDİ |
| Aynı işlemin iki kez gönderilmesi | Tekil işlem kimliği; ilk yanıt döner | TEST EDİLDİ (sıralı ve 5 eşzamanlı) |
| Aynı kimlik farklı tutarla | `409 TX_CONFLICT` + güvenlik olayı | TEST EDİLDİ |
| İşlem sırasında sunucunun kapanması | Coin hareketi, defter ve geçit kaydı tek COMMIT; yarım işlem kalmaz; sağlayıcı aynı kimlikle yeniden dener | KODLANDI, süreç öldürme testi YOK |
| Sağlayıcının cevap vermemesi / turu kapatmaması | Seamless'te TR Live sağlayıcıyı beklemez; açık kalan tur panel uyarısına düşer; owner iade eder | TEST EDİLDİ (uyarı + telafi) |
| Kazancın yarım kalması | Kazanç, defter ve kayıt tek COMMIT | KODLANDI (ayrı arıza testi yok) |
| Aynı ödülün iki kez yazılması | Tekil kimlik; kapanan tura kazanç yazılmaz | TEST EDİLDİ |
| İadenin tekrar gönderilmesi / aynı harcamanın iki kez iadesi | İade defter kimliği harcamaya bağlı (`:refund`); geri alma, tur iadesi ve owner telafisi aynı kimliği paylaşır | TEST EDİLDİ |
| Geri almanın harcamadan önce gelmesi | Mezar taşı; sonradan gelen harcama uygulanmaz | TEST EDİLDİ |
| İki sağlayıcı aynı oyuncuyla eşzamanlı | Kayıtlar sağlayıcıya göre ayrık; turlar karışmaz | TEST EDİLDİ |
| Oturum kapandıktan sonra gelen istek | Yeni harcama reddedilir; açık turun kazancı/iadesi yazılır | TEST EDİLDİ |
| Askıdaki hesap | Harcama yok; başlamış turun kazancı/iadesi yazılır, denetimde işaretli | TEST EDİLDİ |
| Sağlayıcı ile TR Live kayıtlarının uyuşmaması | İç mutabakat + sağlayıcı raporu karşılaştırması | TEST EDİLDİ |
| Yetkisiz işlem (yanlış imza, eski zaman, bilinmeyen sağlayıcı, başka sağlayıcının oturumu) | İmza, zaman penceresi, sağlayıcı-oturum eşleşmesi | TEST EDİLDİ |
| Yönetim uçlarında owner kilidi | Coin'e dokunan 3 uç `requireOwner` | TEST EDİLDİ (uç tanımı); panelde rol ile elle denenmedi |

## 10. Faz 1 sorunları ve eski Etkinlik ucu

1. **Zamanlayıcı yalıtımı** — düzeltildi ve test edildi (`game_center_lobby_pg`: askıdaki oyuncunun masası diğer
   masaların iadesini durdurmuyor; beklenmeyen hata `sweep.error` olarak yazılıp sıradakiler işleniyor).
2. **Askıdaki hesaba iade** — düzeltildi: başlamış turun iadesi/kazancı yazılır, harcama yazılmaz (`activity_coins` testi).
3. **Aynı işlem kimliği farklı tutar** — `applyOn`, Game Center masasız yolu ve yeni geçitte `TX_CONFLICT`.
4. **Eski Etkinlik ucu (`activities.routes.js:189`)** — **davranışı değiştirmedim**: Kedi Çarkı bu yoldan çalışıyor ve
   paket elimde değilken tutar sınırı koymak oyunu bozabilir. Yapılan tek şey: aynı sipariş kimliği farklı tutarla gelirse
   yanıt değişmeden `activity.tx_conflict` güvenlik olayı yazılıyor (panel "Coin geçidi" uyarılarında görünür).
   Riskler aynen duruyor: **sağlayıcı anahtarını ele geçiren biri sınırsız Coin yazabilir** ve **anahtar veritabanında düz
   metin**. Öneri (ÜRÜN SAHİBİ KARARI): Kedi Çarkı geçide taşınınca bu uç kapatılsın; o zamana kadar ya uç dondurulsun ya da
   sipariş başına tutar üst sınırı eklensin ve anahtar ortam değişkenine taşınsın.

## 11. Ad değişikliği ve hukuki not

- Proje 2.163.4'te eski bahis modülünü kaldırırken bahis terimlerini (`wager`, `bet`, `stake`, `bahis`) koddan ve yeni
  kayıtlardan yasakladı (`backend/src/shared/legacy_terms.js`, `test/legacy_cleanup_guard.test.js`). Gösterim katmanı bu
  terimleri içeren kayıtları "(eski kayıt)" diye maskeler.
- Geçidin ilk sürümünde model B'yi `wager` diye adlandırmıştım. Tam test takımı bunu yakaladı. Bu ad hem korumayı kırıyor
  hem de yeni hareketlerin panelde yanlış maskelenmesine yol açacaktı. **Koruma testini gevşetmedim**; adları değiştirdim:
  ekonomi `outcome` (sağlayıcı sonuçlu), `minSpend`/`maxSpend`, `spent`, hareket türleri `outcome_*`, onay `outcomeAck`.
- Ad değişikliği oyunun niteliğini değiştirmez ve gizlemez. Panelde ve bu raporda açıkça "slot/fishing benzeri, sonucu
  sağlayıcı belirler, satın alınmış Coin" yazıyor; yayın onayı da bunu açıkça soruyor.
- **Nakit köprüsü kararı hâlâ açık** (Faz 1 §5.5, seçenek A/B/C). Kod bu kararı vermez. Kazanılan Coin bugün hediye
  edilebiliyor ve hediye zinciri nakde ulaşabiliyor.

## 12. CI, migration ve teslim

- **İlk CI (commit `83bf28d`):** Mobile iki dalda geçti. Backend iki dalda KALDI: sunucunun statik argüman denetimi
  (`npm run check`), geçidin `coin(c, userId, opts)` yardımcısını başka dosyadaki aynı adlı yerel `coin(x)` çağrılarıyla
  karıştırdı ve "yanlış argüman sayısı" verdi. Yardımcının adı `moveCoin` yapıldı (davranış aynı, denetim gevşetilmedi).
  Bu denetimi CI'dan önce yerelde çalıştırmamıştım; eksiğimdi. Voice Engine'in Android derlemesi bir dalda Maven Central
  "429 Too Many Requests" yüzünden kaldı (kod değil; aynı commit öbür dalda geçti).
- **Son CI (commit `1f4fecb`), iki dalda da bütün işler geçti:**
  - Backend (birim Node 20 ve 22, uçtan uca, gerçek PostgreSQL 18 testleri, migration provaları):
    [denetim](https://github.com/Trlive/Tr-Live/actions/runs/49060756807) ·
    [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/49060758596)
  - Mobile (analyze, sürüm tutarlılığı, Flutter testleri):
    [denetim](https://github.com/Trlive/Tr-Live/actions/runs/49060756756) ·
    [r0c4op](https://github.com/Trlive/Tr-Live/actions/runs/49060758616)
  - Voice Engine bu turda ses koduna dokunulmadığı için son commit'te tetiklenmedi. `83bf28d`'de denetim dalında geçti
    ([bağlantı](https://github.com/Trlive/Tr-Live/actions/runs/49058447610)); r0c4op dalındaki kalma Maven 429'du.
- **Migration 146** canlıda çalıştırılmadı. Sunucu olağan güncellemede kendisi kurar; yalnız ekleme yapar, mevcut satır
  değiştirmez. Geçit bütün sağlayıcılar için kapalı başlar; katalogda model B oyunu yoktur.
- **Geri alma:** `tools/sql/geri_al_146_game_wallet_gateway.sql`. Geçitten en az bir işlem geçtiyse ya da model B oyun/oturum
  varsa hiçbir şey değiştirmeden durur. Daha geriye gitmek gerekirse sıra **146 → 145 → 139 → 138**; 145 ve 138 betikleri
  146 geri alınmadan çalışmaz (açık mesajla durur).
- `.github/workflows/backend.yml` değişti (yeni PostgreSQL testi CI listesine eklendi). ZIP iş akışı dosyalarını taşımadığı
  için bu dosya ayrıca yüklenmeli.
- Yeni bağımlılık yok.

## 13. Doğrulanmamış noktalar

- Hiçbir gerçek sağlayıcıyla çalışılmadı; `native` dışında adaptör yok.
- Panel ekranları tarayıcıda elle denenmedi (derleme ve tip denetimi geçti).
- Mobil onay penceresi yalnız widget testinde denendi; telefonda denenmedi.
- Yük, gecikme ve uzun süreli çalışma ölçülmedi.
- PostgreSQL 18 (canlı sürüm) yerine 16 ile test edildi; CI PostgreSQL 18 kullanır.
- Hukuki ve mağaza uygunluğu değerlendirilmedi (benim yetkimde değil).
