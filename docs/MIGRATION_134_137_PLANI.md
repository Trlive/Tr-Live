# Migration 134–137: değişiklik, etki ve geri alma planı

**Durum:** dört migration da yalnız izole test veritabanlarında uygulandı ve geri alındı. **Canlı veritabanına
uygulanmadı.** Canlıya uygulamak için ayrıca onayınız gerekir (bölüm 6).

> **Önemli:** canlıda migration'lar **konteyner açılırken kendiliğinden** çalışır
> (`backend/Dockerfile`: `migration_runner.js && node src/server.js`). Bu yüzden bu daldaki imajı canlıya dağıtmak,
> 134–137'yi de uygulamak demektir. Dağıtım onayı ile migration onayı ayrı verilemez. İkisi aynı anda verilmelidir.

## 1. Özet tablo

| # | Dosya | Ne yapar | Dokunduğu veri | Para tablolarına etkisi | Geri alma |
|---|---|---|---|---|---|
| 134 | `134_music_media_path_flag.sql` | `music_media_path` bayrağını **kapalı** ekler | `feature_flags` 1 satır | Yok | `tools/sql/geri_al_134_music_media_path_flag.sql` ya da yalnız bayrağı kapalı tutmak |
| 135 | `135_event_prize_guard.sql` | Etkinlik Coin ödülüne veritabanı koruması (tetikleyici + 2 fonksiyon) | Veri yazmaz | Yok (yalnız gelecekteki Coin ödülü değişikliğini sınırlar) | `tools/sql/geri_al_135_event_prize_guard.sql` |
| 136 | `136_internal_api.sql` | İki sunucu iç API'si için 3 **boş** tablo | Yeni tablolar (boş) | Yok | `tools/sql/geri_al_136_internal_api.sql` |
| 137 | `137_sdui_slot_drafts.sql` | 5 SDUI yuvasına **taslak** yazar, yayınlamaz | `sdui_screens` en çok 5 satırın `draft` sütunu | Yok | `tools/sql/geri_al_137_sdui_slot_drafts.sql` |

Ortak özellikler:
- Uygulayıcı her dosyayı tek bir `BEGIN … COMMIT` içinde çalıştırır. Hata olursa o dosya hiç uygulanmamış olur.
- Hiçbiri `users`, `wallet_transactions`, `gift_transactions`, `usd_*`, `dealer_*`, `payment_orders`, `user_wip`,
  `game_wallets`, `game_ledger`, `agency_commissions`, `host_statements`, `financial_audit_logs` tablolarına dokunmaz.
  Prova bunu bayt bayt doğruladı (bölüm 5).
- Geri alma betikleri `schema_migrations` kaydını da siler. Böylece gerekirse migration yeniden uygulanabilir.

## 2. Migration 134: `music_media_path` bayrağı

**SQL değişikliği**
```sql
INSERT INTO feature_flags(key, description, enabled, rollout_percent)
VALUES ('music_media_path', '…yalnız cihaz testi için', false, 0)
ON CONFLICT (key) DO NOTHING;
```

**Veri etkisi:** `feature_flags` tablosuna bir satır eklenir. Satır zaten varsa hiçbir şey değişmez
(`DO NOTHING`, mevcut ayarın üzerine yazılmaz).

**Davranış etkisi:** bayrak kapalı olduğu için hiçbir kullanıcının ses yolu değişmez. Varsayılan yol
(`followSession`) korunur.

**Güvenlik etkisi**
- Sunucu kodu (`feature_flags.service.js`, `TEST_ONLY_FLAGS`) bu bayrağı **yalnız izinli listedeki** kullanıcılara açar.
- Panel %0'dan büyük oranı ve 5'ten fazla kullanıcıyı reddeder.
- Biri satırı doğrudan SQL ile %100 yapsa bile listede olmayan kullanıcıya bayrak açılmaz.
- Testler: `test/music_media_path_flag.test.js` ve `e2e` "music_media_path yalnız izinli test kullanıcısında".

**Geri alma**

| Yol | Ne yapılır | Ne zaman |
|---|---|---|
| A (önerilen) | Panelde bayrağı kapatın. | Her zaman. Yeni APK ya da yeniden başlatma gerekmez, en geç 10 sn içinde geçerli olur. |
| B | `geri_al_134_…sql` ile satırı ve migration kaydını silin. | Her zaman. Kod, olmayan bayrağı "kapalı" sayar. |

- **Ön koşul:** yok.
- **Uygulamaya etkisi:** yok.

## 3. Migration 135: etkinlik Coin ödülü koruması

**SQL değişikliği**
- `event_coin_rewards(jsonb)`: ödül JSON'undaki yalnız `type = 'coins'` girdilerini sıralı bir metne çevirir
  (IMMUTABLE, yan etkisiz).
- `event_prize_guard()` tetikleyici fonksiyonu: Coin ödülleri değişiyorsa iki koşul arar:
  1. `finance_actor_ok()`: oturumda `trlive.finance_actor` işareti var ve bu kullanıcı `finance_owners` içinde.
  2. `trlive_minter` rolü kuruluysa, yazan bağlantı o role sahip.

  İkisinden biri yoksa yazım `42501` hatasıyla reddedilir.
- `trg_event_prize_guard`: `weekly_event_config` üzerinde `BEFORE INSERT OR UPDATE OR DELETE` tetikleyicisi.

**Veri etkisi:** veri yazmaz. Mevcut ödül değerleri, kurallar ve mali kayıtlar olduğu gibi kalır.

**Davranış etkisi**
- `weekly_event_config` tablosuna uygulamada yalnız bir yer yazar: `PUT /api/admin/weekly-events/:kind`
  (`admin_security.routes.js`).
  - Coin ödülü değişiyorsa owner şartı aranır ve yazım `runAsFinanceActor` ile yapılır. Tetikleyici bunu kabul eder.
  - Coin'e dokunmayan değişiklikler (WIP/eşya ödülü, kurallar, hediye, açık/kapalı) normal bağlantıdan gider ve
    etkilenmez.
- Hafta kapanışı (`settleWeek`) bu tabloyu yalnız **okur**. Ödül dağıtımı (`wallet_transactions 'event_reward'`)
  değişmez.

**Güvenlik etkisi**
- Coin üretimi anlamına gelen etkinlik ödülü, uygulama katmanı atlansa ya da eski bir sürüme dönülse bile yalnız
  owner'ın mali işlem bağlantısıyla değişir.
- Fonksiyonların sahibi `trlive_owner`. İkisi de `SECURITY DEFINER` değildir, yani yetki yükseltmez.

**Dikkat edilecekler**
1. **Dağıtım sırası:** bu dalın kodu ile birlikte uygulanmalıdır. Eski kodla birlikte uygulanırsa eski kod Coin ödülü
   değişikliğini işaretsiz yazar ve veritabanı reddeder. Bu güvenli bir başarısızlıktır (veri bozulmaz), ama
   owner'ın Coin ödülü değişikliği kaydedilmez. Dockerfile migration'ı kodla aynı imajda çalıştırdığı için bu
   sıra kendiliğinden sağlanır.
2. **Gelecekteki migration'lar:** ileride bir migration `weekly_event_config` içindeki **Coin** ödülünü değiştirmek
   isterse reddedilir. O dosya önce `SET LOCAL trlive.finance_actor = '<owner id>'` yapmalı ya da owner panelden
   değiştirmelidir. Coin dışı alanlar etkilenmez.

**Geri alma:** `geri_al_135_event_prize_guard.sql` tetikleyiciyi ve iki fonksiyonu kaldırır, migration kaydını siler.
- **Ön koşul:** yok. Veri değişmez.
- **Etki:** koruma yalnız uygulama katmanında kalır. Bu, 2.163.7 öncesi durumdur.

## 4. Migration 136: iç API tabloları

**SQL değişikliği:** üç tablo ve indeksleri, hepsi `IF NOT EXISTS` ile oluşturulur:

| Tablo | Ne tutar | Saklama süresi | Kısıtlar |
|---|---|---|---|
| `internal_outbox` | Giden çağrı kuyruğu | — | `target`, `path` ve `idem_key` biçim kontrollü; `status ∈ pending/sent/dead` |
| `internal_nonces` | HMAC tekrar koruması | 10 dk | `nonce` 32 hex karakter |
| `internal_idempotency` | Gelen çağrının ilk yanıtı | 30 gün | — |

**Veri etkisi:** yalnız yeni tablolar eklenir. `FINANCE_MODE=local` (bugünkü tek sunucu, varsayılan) iken hiçbir akış
bu tablolara yazmaz. Tablolar boş kalır.

**Güvenlik etkisi**
- Sahibi `trlive_owner`.
- Varsayılan yetkilerle `trlive_app` için SELECT/INSERT/UPDATE/DELETE, `trlive_ro` için SELECT tanımlanır
  (rol ayrımlı test veritabanında doğrulandı).
- Mali tablolara yazma yetkisi vermez. `body` sütununa sır yazılmaz; HMAC anahtarı yalnız ortam değişkenindedir.

**Geri alma:** `geri_al_136_internal_api.sql` üç tabloyu siler ve migration kaydını siler.
- **Ön koşul:** `SELECT count(*) FROM internal_outbox WHERE status = 'pending'` sonucu **0** olmalıdır. Tek sunucu
  modunda bu her zaman 0'dır. İki sunucuya geçildikten sonra geri alınacaksa önce kuyruk boşaltılmalıdır, yoksa
  gönderilmemiş iç çağrılar kaybolur.
- **Etki:** yok (`FINANCE_MODE=local`).

## 5. Migration 137: beş SDUI yuva taslağı

**SQL değişikliği:** `events`, `family`, `settings`, `profile_sections` ve `agency` ekranlarının `draft` sütununa
taslak yazar. Her `UPDATE` şu koşulu taşır:
```sql
WHERE screen_id = '…' AND draft_updated_by IS NULL AND published IS NULL
```
Yani panelden elle düzenlenmiş ya da yayımlanmış bir ekrana **dokunmaz**.

**Veri etkisi:** en çok 5 satırın `draft` sütunu değişir. `published` boş kalır. Uygulama yayımlanmamış ekran için
`root: null` alır ve yuvada hiçbir şey çizmez. Kullanıcı ekranı **değişmez**.

**Güvenlik etkisi**
- Taslaklar yalnız `openScreen` / `support` / `help` gibi mevcut ve doğrulanmış eylemleri kullanır.
- Para ya da yetki içeren eylem yoktur. Doğrulayıcı (`sdui_v2` şeması) taslakları kabul eder (birim testi).
- Yayın yalnız `requireSuperAdmin` uçlarıyla yapılır.

**Geri alma:** `geri_al_137_sdui_slot_drafts.sql` taslakları boş sütuna döndürür ve migration kaydını siler.
Yalnız `draft_updated_by IS NULL AND published IS NULL` olan satırlara dokunur.
- **Ön koşul:** yuva yayımlandıysa önce panelden geri çekilmelidir (`rollback` ya da oran %0). Yayımlanmış bir yuvaya
  betik dokunmaz.

## 6. Doğrulama kanıtları (izole test veritabanları)

Araç: `backend/tools/migration_rehearsal.mjs`. Yalnız adında test/e2e/prova/rehearsal geçen veritabanında çalışır,
canlıya bağlanmayı reddeder. Adımları:

1. Veri dolu veritabanında 137→134 geri alınır.
2. Migration uygulayıcısıyla uygulanır.
3. Tekrar geri alınır ve uygulama öncesiyle karşılaştırılır.
4. Yeniden uygulanır.

Her adımda **165 tablonun tamamının** satır sayısı ve md5 özeti alınır.

| Veritabanı | Bağlantı | Sonuç |
|---|---|---|
| `trlive_prova` (e2e ile doldurulmuş, 88 kullanıcı, cüzdan/hediye/bayi hareketleri) | süper kullanıcı | **43/43 GEÇTİ** |
| `trlive_roles_test` (canlıdaki rol ayrımının aynısı, `trlive_migrator` + `MIGRATION_SET_ROLE=trlive_owner`) | rol ayrımlı | **43/43 GEÇTİ** |
| `trlive_e2e` (e2e takımı koştuktan hemen sonra) | süper kullanıcı | **GEÇTİ** |

Provanın kanıtladıkları:
- Uygulamanın değiştirdiği tablolar yalnız şunlar: `feature_flags`, `sdui_screens`, `schema_migrations` ve yeni
  `internal_*` tabloları.
- 15 para ve kimlik tablosu uygulamadan sonra ve yeniden uygulamadan sonra bayt bayt aynı.
- `music_media_path` kapalı, oranı %0, izinli listesi boş. 135 tetikleyicisi ve iki fonksiyonu var.
- Beş yuva taslak almış, hiçbiri yayında değil.
- 135, işaretsiz Coin ödülü değişikliğini `42501` ile reddediyor. Coin'e dokunmayan güncelleme serbest. Denemeler
  geri alınan işlem içinde yapıldı ve veri değişmedi.
- İkinci geri alma veritabanını uygulama öncesine **birebir** döndürüyor. Yeniden uygulama aynı sonucu veriyor.

Ek kanıtlar:
- e2e 71 test: 69 geçti, 0 kaldı, 2 atlandı. Atlanan ikisi yalnız rol ayrımlı modda (`E2E_DB_ROLES=1`) çalışan finans bağlantısı testleridir; rol modu daha önce 69/69 geçti.
- Birim 664 test: 650 geçti, 0 kaldı.
- CI `backend.yml` e2e işi bu provayı her itmede yeniden çalıştırır.

**Yapılmayan:** canlı veritabanına bağlanılmadı. Canlıdaki gerçek satır sayısı ve sürüm durumu bilinmiyor.

## 7. Canlıya uygulama prosedürü (YAPILMADI, onayınızı bekliyor)

1. **Yedek:** panelden şifreli yedek alın. `pg_dump` dosyasının açılıp listelendiğini doğrulayın.
2. **Ön kontrol (yalnız okuma, `trlive_ro` ile):**
   ```sql
   SELECT version FROM schema_migrations WHERE version::int >= 130 ORDER BY 1;  -- 130 ise 131–133 de çalışır (bkz. KARAR_SON_NETLESTIRME §1.0)
   SELECT key FROM feature_flags WHERE key = 'music_media_path';               -- boş olmalı
   SELECT screen_id, draft_updated_by, published IS NOT NULL FROM sdui_screens
    WHERE screen_id IN ('events','family','settings','profile_sections','agency');
   ```
   Bir yuvada `draft_updated_by` doluysa 137 o yuvaya dokunmaz. Bu beklenen davranıştır, not alın.
3. **Dağıtım:** imaj `MIGRATION_DATABASE_URL` (trlive_migrator) ve `MIGRATION_SET_ROLE=trlive_owner` ile açılır.
   Uygulayıcı 134–137'yi sırayla uygular. Sunucu ancak bundan sonra başlar.
4. **Son kontrol:** adım 2 sorgularını tekrarlayın. Ek olarak:
   - `SELECT count(*) FROM pg_trigger WHERE tgname='trg_event_prize_guard'` sonucu 1 olmalı.
   - `/api/health` yeşil olmalı.
   - Panelde bir etkinliğin Coin dışı alanını kaydedip başarılı olduğunu görün.
5. **Sorun çıkarsa:** ilgili `tools/sql/geri_al_13x_*.sql` betiğini ters sırayla (137 → 134) `trlive_owner` olarak
   çalıştırın. Bölüm 2–5'teki ön koşullara bakın. Kod geri dönüşü otomatik güncellemenin sağlık kontrolüyle yapılır.

---

## Güncelleme (2.164.3): `music_media_path` kaldırıldı

Migration 134'ün eklediği bayrak, müzik her zaman medya yolundan çalacak şekilde uygulamadan kaldırıldı; satırı
migration **140** siler (`tools/sql/geri_al_140_flag_cleanup.sql` geri koyar). Yukarıdaki "yalnız izinli liste" ve
`TEST_ONLY_FLAGS` anlatımı tarihîdir; kod artık yok. Cihazda ölçülmedi: Bluetooth'ta görüşme bağlantısı açıkken müzik bazı
telefonlarda susabilir ya da hoparlöre gidebilir.
