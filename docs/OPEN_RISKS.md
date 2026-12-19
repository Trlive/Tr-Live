# TR Live — Açık Finans Riskleri ve Doğrulanacak Konular

Tarih: 2026-12-19 · Bağlı belge: `docs/FINANCIAL_DECISIONS.md` (G1–G8) · Yollar `backend/src/` altındadır.

> Buradaki hiçbir madde **çözülmüş** değildir. "DOĞRULANMADI" = kanıt yok; "VAR" = kodda kanıtlı.
> Değişmez koruma kararı 5: PayTR yabancı kart kabulü, USDT hukuki durumu, vergi ve KYC yükümlülükleri doğrulanmadan
> **canlı finansal işlem açılmaz.** R-01, R-02, R-03, R-04 bu kapıdır.

## 1. Canlıya geçiş kapısı (hepsi DOĞRULANMADI)

| No | Konu | Neden önemli | Kim doğrular | Durum |
|---|---|---|---|---|
| R-01 | **USDT kanalının hukuki durumu** | TCMB'nin 2021 kripto varlıkların ödemede kullanılmasına ilişkin yönetmeliği. Bugün çalışan USDT kanalını da (TR) etkiler | Avukat | DOĞRULANMADI |
| R-02 | **PayTR yabancı kart (AZ) kabulü** | Resmî belge bulunamadı; tahsilat para birimi bugün `TL` (`modules/payments/providers.js:37`) | PayTR yazılı teyit | DOĞRULANMADI |
| R-03 | **Vergi** (TR KDV/fatura, AZ ƏDV/stopaj, yayıncı hakedişi stopajı) | AZ kullanıcıya TR'den satış ve AZ yayıncıya ödeme | Mali müşavir (iki ülke) | DOĞRULANMADI |
| R-04 | **KYC yükümlülükleri** (TR: MASAK kapsamı, KVKK belge saklama; AZ: belge türleri, yurt dışı ödeme) | G7 zorunlu KYC kararı | Avukat + KYC sağlayıcısı | DOĞRULANMADI |

## 2. Kodda kanıtlı açıklar (kararla çelişen veya eksik)

| No | Açık | Kanıt | Bağlı karar | Giderecek PR |
|---|---|---|---|---|
| R-05 | Çekim yalnız telefon doğrulamasıyla açılıyor; KYC aranmıyor | `modules/wallet/usd_wallet.service.js:205-215` | G7 | PR-7a |
| R-06 | Çekim hesabı serbest metin; IBAN biçim/sahiplik kontrolü yok | `usd_withdrawals.account TEXT` (`migrations/075_usd_wallet.sql`) | G7 | PR-2, PR-7a |
| R-07 | **Fasulye → bayi aktarımında telefon/KYC kapısı yok.** Bayi karşılığını platform dışında nakit öderse fiilen KYC'siz çekim yolu olur | `usd_wallet.service.js:265-268` | G7 | PR-7a (kapsama alınıp alınmayacağı owner kararı) |
| R-08 | Tek tek maaş ödemesi KYC istiyor, toplu ödeme istemiyor (tutarsız kural) | `modules/admin/admin_events.routes.js:167-169` ↔ `usd_wallet.service.js:144-158` | G7 | PR-7a |
| R-09 | 365 günlük cihaz taraması için oturum/cihaz kayıt saklama süresi doğrulanmadı; cihaz kimliği istemciden geliyor (güçlü değil) | `user_sessions.device_id` (`migrations/027…sql:14,31`) | G4-a | PR-6 |
| R-10 | İade/ters ibraz durumu yok; Play geri alması bakiye kadar, kalan borç kaydedilmiyor | `migrations/122_payment_orders.sql:23`; `modules/payments/play_billing.service.js:143` | G4 | PR-6 |
| R-11 | Siparişte müşteri ülkesi, tahsilat ülkesi, kur anlık görüntüsü yok | `122_payment_orders.sql:8-38` | G1, G3 | PR-3, PR-4 |
| R-12 | Tek sabit kur (`payUsdtRateKurus`), tarihsel kur yok | `modules/system/app_config.service.js` | G3 | PR-3 |
| R-13 | Bayinin gerçek tahsilat para birimi kaydedilmiyor (yalnız isteğe bağlı `price_try`) | `122_payment_orders.sql:86-87` | G6 | PR-10 |
| R-14 | Sağlayıcı zorunlu rezervi/bekletmesi hiçbir yerde kayıtlı değil | — | G5 | PR-9 |
| R-15 | Ölü `agency_commissions` tablosu hâlâ uygulama rolüne INSERT açık; canlıda geçmiş satır olup olmadığı bilinmiyor | `deploy/oracle/db_roles.sql:102,125`; `migrations/004…sql:143-156` | G8 | PR-8 |

## 3. Bilerek kabul edilen sınırlar

- Mutabakat (PR-1 dahil) farkı **bulur ve bildirir**, düzeltmez. Taban alındığı andaki geçmiş farklar tabana gömülür; yalnız sonraki farklar raporlanır.
- Mutabakat tabanları (`wallet_recon_baseline`, `recon_usd_baseline`, `recon_dealer_baseline`) uygulama rolünce güncellenebilir. Uygulama sunucusu ele geçirilirse farklar gizlenebilir. Ekleme-yalnız yapılması ayrı karar (öneri, PR-1b).
- Ülke kaydı vergi raporlaması içindir; tek ekonomide fiyatı ve Coin miktarını değiştirmez.

## 4. Owner için salt okunur kontrol (G8)

Canlı veritabanına **yalnız okuma** bağlantısıyla (örneğin sunucu panelindeki salt okunur sorgu ekranı, `default_transaction_read_only=on`):

```sql
SELECT status, count(*) AS satir, sum(diamond_amount) AS elmas, min(created_at) AS ilk, max(created_at) AS son
  FROM agency_commissions GROUP BY status;
```

- Sonuç boşsa: tablo hiç kullanılmamış; PR-8 yalnız yazımı kapatır.
- `accrued` satır varsa: elle inceleme. Bu satırlar `agency_statements` üzerinden ödenmiş olabilir. Otomatik ödeme yapılmaz; owner kararı gerekir.
- Bu sorgu bu oturumda **çalıştırılmadı** (canlıya bağlanılmadı).

## 5. İptal edilen öneriler (karar geçmişi)

| Tarih | Öneri | Durum |
|---|---|---|
| 2026-12-19 | G5: %10 iade rezervi, 120 gün bekletme | **İPTAL** (aynı gün, yerine "sabit rezerv yok, sağlayıcı rezervi izlenir" kararı) |
| 2026-12-19 | G2: bağımsız AZN paket fiyatları | İlk aşamadan çıkarıldı (tek merkezli ekonomi kararı); gelecek seçenek |
