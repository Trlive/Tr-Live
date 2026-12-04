# TR LIVE v2.163.5 — Yalla modeli ETKİNLİK ekonomisi (tek Coin + ayrı etkinlik defteri)

**Tarih:** 2026-12-04 · **Dal:** `ccr-80e047e0-r0c4op` · **Depo:** `trlive/tr-live`

Durum etiketleri: **KANITLANDI** (koddan/şemadan doğrulandı) · **DÜZELTİLDİ/EKLENDİ** (bu sürümde yapıldı) ·
**TEST EDİLDİ** (gerçek PostgreSQL'de koşuldu, geçti) · **BEKLİYOR** (yapılmadı/kapsam dışı) ·
**CANLIDA DOĞRULANMADI** (yalnızca atılabilir test veritabanında doğrulandı; canlıya dokunulmadı).

---

## 0. Kullanıcının kararı (modelin tanımı)

İki düzeltme bu tasarımı belirledi:

1. *"Sistem öyle değil, düzeltme: tek coin olacak; oyundaki harcamalar ve kazançlar ayrı bir yerde tutulacak; yine coin
   etkinlik kazancıyla tek yerde olacak, kayıpta oradan düşecek."* → **Tek Coin bakiyesi** (`users.coins`). Ayrı ikinci
   para / oyun cüzdanı YOK. Yalnızca turların **kaydı** ayrı tutulur.
2. *"Yani tek coin, ayrı hesaplama, kayıtları ayırma. Oyun coins değil ETKİNLİK coins olarak düzelt!"* → Adlandırma
   **"etkinlik"** (mevcut `activity_*` terminolojisiyle tutarlı), "oyun/game" değil.

**Nihai model:** TEK bakiye (`users.coins`); etkinlik turu bu bakiyeyi hareket ettirir, ama tur AYRINTISI ayrı
`activity_ledger` defterine düşer (`wallet_transactions`'a değil); mutabakat iki defteri de kapsar; Mali Kayıtlar ekranı
etkinlik turlarını dışlar; ayrı "Etkinlik İşlemleri" yönetici bölümü etkinlik defterini gösterir. **Mevcut oyunların
hiçbiri kapatılmadı/silinmedi.**

---

## 1. Şema — migration 132 (`132_activity_ledger.sql`) — **EKLENDİ / TEST EDİLDİ**

Yalnızca EKLER; hiçbir mevcut tablo/satır değiştirilmez/silinmez:

- `activity_ledger` tablosu: `user_id`, `activity`, `provider`, `type ∈ {spend,win,refund,cancel}`, `amount`,
  `balance_after`, `tx_id`, `round_id`, `status`, `metadata`, `created_at`; **`UNIQUE (activity, tx_id)`** (idempotency'nin
  şema güvencesi); üç indeks (kullanıcı, etkinlik, tarih).
- `wallet_recon_baseline.led_activity BIGINT NOT NULL DEFAULT 0` (mutabakat tabanı etkinlik defterini kapsasın diye).

Re-runnable (`IF NOT EXISTS`). **TEST EDİLDİ:** `pg_legacy_check.mjs` bölüm 1, tablo + UNIQUE(activity,tx_id) + baseline
sütunu gerçek PG'de doğrulandı. **CANLIDA DOĞRULANMADI** (atılabilir DB).

## 2. Tek yazma yolu — `activity_coins.service.js` — **EKLENDİ / TEST EDİLDİ**

Tüm etkinlik Coin hareketinin TEK kaynağı. `applyOn(c, userId, {activity, provider, type, delta, txId, roundId, meta})`:

- `users` satırını `FOR UPDATE` ile kilitler (atomik, eşzamanlılık güvenli). **KANITLANDI** (kod) + **TEST EDİLDİ** (10–20 eşzamanlı).
- `activity_ledger (activity, tx_id)` ön kontrolü → aynı callback tekrar gelirse `{dup:true}`, farklı kullanıcıda
  `TXID_CONFLICT`. **TEST EDİLDİ.**
- `users.coins`'u `delta` kadar hareket ettirir; `activity_ledger`'a tek satır; `financial_audit_logs`'a
  `reference_type='activity_round'` denetim kaydı. **`wallet_transactions`'a YAZMAZ.** **KANITLANDI** + **TEST EDİLDİ.**
- Sarmalayıcılar: `spend` (kayıp, −), `win` (kazanç, +), `refund` (+), `cancel` (−); hepsi `amount>0` alır. COMMIT sonrası
  `hub` ile cüzdan bildirimi.
- `ACTIVITY_TX_TYPES` = eski `wallet_transactions` etkinlik tür adları (gösterimden dışlama listesi).

## 3. Oyun paketi köprüsü — `game_wallet.service.js` (`CoinWallet`) — **YENİDEN YAZILDI / TEST EDİLDİ**

Paket sözleşmesi (`balance/debit/credit`) korunur; artık `activity_coins`'a yönlenir, `wallet_transactions`'a HİÇ yazmaz.
Eski adlı (King/Wild King) oyun hâlâ `GAME_RETIRED` ile reddedilir. **KANITLANDI** (kod + `legacy_cleanup_guard.test.js`
`doesNotMatch(/INSERT INTO wallet_transactions/)`) + **TEST EDİLDİ** (`pg_legacy_check.mjs` bölüm 4).

## 4. Sağlayıcı API — `activities.routes.js` — **DÜZELTİLDİ / EKLENDİ**

- Sağlayıcı `/:id/balance` ucu `applyOn` kullanır: tek bakiyeyi hareket ettirir, `activity_ledger`'a yazar,
  `wallet_transactions`'a YAZMAZ; `activity_orders` sağlayıcı sipariş/dup kaydı olarak KORUNUR. **KANITLANDI** (kod).
- **Yeni kullanıcı ucu:** `GET /api/activities/wallet` → `{coins, rounds[], nextBefore}` (kimlikli kullanıcının tek
  bakiyesi + kendi etkinlik defteri, id tabanlı sayfalama). **EKLENDİ / KANITLANDI.**

## 5. Mutabakat — `reconcile.service.js` — **GENİŞLETİLDİ / TEST EDİLDİ**

Değişmez (iki defterli):

```
users.coins − taban = (Σ wallet_transactions − taban.led_coins) + (Σ activity_ledger − taban.led_activity)
```

Taban `led_activity`'yi de yakalar; kontrol sorgusu `activity_ledger` toplamını ekler. Etkinlik + normal hareket birlikte
bakiyeyi birebir açıklar (fark üretmez); hiçbir deftere yazmayan değişim YİNE yakalanır. **TEST EDİLDİ**
(`activity_coins.test.js`: "mutabakat iki defteri de kapsar" — tutarlı kullanıcıda 0 fark, deftersiz +700 değişim yakalandı).

## 6. Mali Kayıtlar ayrımı — `me.routes.js` + `admin_panel.routes.js` — **DÜZELTİLDİ / TEST EDİLDİ**

Kullanıcı cüzdan geçmişi ve yönetici cüzdan/hareket listeleri dışlama listesine `ACTIVITY_TX_TYPES`'ı ekler
(`NOT (transaction_type = ANY(...))`). Satırlar DURUR; yalnızca bu ekranlardan ayrıştırılır. **TEST EDİLDİ**
(`activity_coins.test.js`: "Mali Kayıtlar dışlaması" — eski `activity_spend/win` satırları gizlendi, `store_purchase` göründü).

## 7. Ayrı "Etkinlik İşlemleri" yönetici bölümü — `admin_activity.routes.js` — **EKLENDİ / TEST EDİLDİ**

Tümü `requireSuperAdmin`, **salt-okunur** (defter değiştirilemez), `/api/admin` altına bağlı:

- `GET /activity/summary` — etkinlik bazında katılım, harcanan/kazandırılan/iade, net, dönem filtresi (Türkiye saati).
- `GET /activity/reconcile` — gün / ay / tüm toplamlar.
- `GET /activity/ledger` — filtreli (etkinlik/kullanıcı/tür/yalnızca hatalı) tur geçmişi, sayfalı.
- `GET /activity/users` — en etkin oyuncular: net etkinlik etkisi + güncel TEK Coin bakiyesi.

**TEST EDİLDİ** (`activity_coins.test.js`: "Etkinlik İşlemleri paneli" — özet toplaması players/spend/win/net doğru).
**BEKLİYOR:** Web panel/mobil ön yüz ekranı (yalnızca sunucu uçları yapıldı; arayüz kapsam dışı bırakıldı).

## 8. Veri/rol koruması — `deploy/oracle/db_roles.sql` — **DÜZELTİLDİ / KANITLANDI**

`activity_ledger` salt-ekleme (append-only) politikasına eklendi: `trlive_app` yalnızca `SELECT, INSERT` alır; UPDATE/DELETE
edemez (defter değiştirilemez). **KANITLANDI** (kod) + `db_roles_grants.test.js` birim takımında geçer.

---

## 9. Test sonuçları

| Katman | Komut | Sonuç |
|---|---|---|
| Birim (DB'siz) | `node --test` | **612 test · 600 geçti · 0 başarısız · 12 atlandı** (DB-kapılı) |
| e2e (gerçek PG + gerçek sunucu) | `npm run test:e2e` | **66 test · 64 geçti · 0 başarısız · 2 atlandı** |
| Gerçek-PG harness | `npm run test:pg` | **TÜM GERÇEK-PG KONTROLLERİ GEÇTİ** (bölüm 1–4) |
| Yeni etkinlik testleri (gerçek PG) | `node --test test/activity_coins.test.js` | **9 test · 9 geçti · 0 başarısız** |

Yeni `activity_coins.test.js` senaryoları (hepsi **TEST EDİLDİ**, gerçek PG): tek coin + ayrı defter (wallet_transactions'a
yazmama); idempotency/tekrar callback; tx_id çakışması (TXID_CONFLICT); yetersiz bakiye; 20 eşzamanlı harcama tutarlılığı
(her biri tekil balance_after); iade; mutabakat iki-defter kapsaması; Mali Kayıtlar dışlaması; panel görünürlüğü.

**Bilinen, bu sürümden bağımsız durum:** `reconcile.test.js`'teki `basım bütçesi` testi, test veritabanında `finance_guard`
(migration 128–130) kuruluyken `DATABASE_URL` ile `node --test` koşulursa başarısız olur (test, bütçe türü `t_test`'i
`coin_budgets`'a kaydeder; finance_guard bu türün `wallet_transactions`'a ham yazımını owner-2FA bağlamı olmadan engeller).
Bu davranış **HEAD'de birebir tekrarlanır** (bu sürümün değişikliklerinden bağımsızdır) ve CI'da `npm test` DATABASE_URL
OLMADAN koştuğu için CI'ı etkilemez; `test:pg` adımı bu dosyayı değil ayrı harness'i çalıştırır. Kapsam dışı bırakıldı.

## 10. Çalışma sınırlarına uyum

- Mevcut Flutter + Node + PostgreSQL mimarisi korundu; proje yeniden yazılmadı.
- **Mevcut oyunlar kapatılmadı/silinmedi.**
- Canlı sunucuya/veritabanına bağlanılmadı; mali kayıt silinmedi/değiştirilmedi; gerçek kullanıcı bakiyelerine dokunulmadı.
- migration 132 yalnızca EKLER (veri kaybı yok); doğrulama atılabilir test veritabanında yapıldı (**CANLIDA DOĞRULANMADI**).
- Eksik test başarılı gösterilmedi; yalnızca statik arama yapılmadı — her sözleşme gerçek PG'de koşuldu.
- Ürün/hukuki karar gerektiren hiçbir değişiklik kendiliğinden uygulanmadı.

## 11. Değişen/eklenen dosyalar

**Yeni:** `backend/src/migrations/132_activity_ledger.sql`, `backend/src/modules/games/activity_coins.service.js`,
`backend/src/modules/admin/admin_activity.routes.js`, `backend/test/activity_coins.test.js`.
**Değişen:** `backend/src/modules/games/game_wallet.service.js`, `.../games/activities.routes.js`,
`.../wallet/reconcile.service.js`, `.../admin/admin.routes.js`, `.../admin/admin_panel.routes.js`,
`.../users/me.routes.js`, `backend/tools/pg_legacy_check.mjs`, `backend/test/legacy_cleanup_guard.test.js`,
`backend/test/route_map.json`, `deploy/oracle/db_roles.sql`, `CHANGES.md`, sürüm (`backend/package.json`, `mobile/pubspec.yaml`).
