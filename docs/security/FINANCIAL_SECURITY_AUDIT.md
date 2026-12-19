# TR Live — Finansal Güvenlik Denetimi

Tarih: 2026-12-19 · Yollar `backend/src/` altındadır. Bu çalışmada **hiçbir oran, fiyat, bakiye, hakediş, komisyon ya da
ödeme akışı değiştirilmedi**; finans anahtarları açılmadı. Ayrıntılı finans karar ve risk kayıtları:
`docs/FINANCIAL_DECISIONS.md`, `docs/FINANCIAL_REMEDIATION_PLAN.md`, `docs/OPEN_RISKS.md`.

## 17 risk maddesi

| # | Risk | Mekanizma (kanıt) | Test kanıtı | Durum |
|---|---|---|---|---|
| 1 | Çift Coin harcaması | Bakiye satırları `FOR UPDATE` ile kilitlenir (`modules/gifts/gifts.routes.js:177`); tek yazma yolu `activity_coins.applyOn` (`modules/games/activity_coins.service.js`) | `game_wallet_gateway_pg`, `dealer_payments_pg`, e2e hediye testleri | DOĞRULANDI |
| 2 | Aynı hediyenin iki kez işlenmesi | `idempotent()` ara katmanı + Idempotency-Key | e2e | DOĞRULANDI |
| 3 | Yetkisiz bakiye artırımı | Bakiye değiştiren uçlar yönetim + rol / owner MFA arkasında; normal kullanıcı 316/316 yönetim adresinde 403 | `authz_probe_pg` | DOĞRULANDI |
| 4 | Negatif bakiye | Veritabanı kısıtları: `CHECK (coins >= 0 AND diamonds >= 0)`, `coin_balance >= 0`, borç ayrı tabloda (`coins_debt >= 0`) | migration'lar; `finance_infra_pg` | DOĞRULANDI |
| 5 | Eşzamanlı istek çakışması | Satır kilidi + sıralı kilit (`ORDER BY id FOR UPDATE`, kilitlenme önleme) | `agency_transfer_dispute_pg` T5, `totp_guard_pg` G7, gateway PG testleri | DOĞRULANDI |
| 6 | Sahte hediye | Hediye fiyatı sunucuda okunur, istemci yalnız kimlik ve adet gönderir (adet ≤ 10000) | e2e | DOĞRULANDI |
| 7 | İstemciden fiyat/miktar manipülasyonu | Paket ve hediye fiyatları sunucu tablosundan; ödeme tutarı imzalı sağlayıcı alanından | e2e, PayTR kuralları birim testi | DOĞRULANDI |
| 8 | Yayıncı kazancı yanlış hesap | Elmas = hediye Coin değeri (1:1), kendine hediye %20 sınırı | `self_gift_cap.test.js` | DOĞRULANDI |
| 9 | Ajans/bayi komisyonu yanlış hesap | Tek yetkili kaynak kararı G8; `agency_commissions` yazımı kapalı (önceki görev PR-8) | önceki görev testleri | DOĞRULANDI (önceki görev) |
| 10 | Yetkisiz para transferi | Bayi → yalnız kendi alt bayisi; çekim iptali yalnız sahibi; ajans uçları sahibine özel | `idor_probe_pg`, kod satırları `API_SECURITY_AUDIT.md` | DOĞRULANDI |
| 11 | Ödeme bildiriminin taklidi | PayTR HMAC + sabit zamanlı karşılaştırma; Play makbuzu sunucuda doğrulanır | birim testleri | DOĞRULANDI (kod + birim); gerçek sağlayıcıyla TEST EDİLEMEDİ |
| 12 | Tekrarlanan webhook | Sipariş durum makinesi (yalnız `pending` → `paid`), txId tekrar koruması, çakışan tekrar alarmı | `game_wallet_gateway_pg` | DOĞRULANDI |
| 13 | İade / ters kayıt | Yalnız eklemeli ters kayıt, harcanmış Coin için borç, mahsup (migration 154) | `finance_infra_pg` | DOĞRULANDI |
| 14 | İşlem geçmişinin değiştirilmesi | Uygulama rolü defterleri güncelleyemez/silemez (`deploy/oracle/db_roles.sql`); mali koruma ve kur/borç tabloları tetikleyicilerle korunur (migration 128, 151, 154) | e2e (yalnız `E2E_DB_ROLES=1` ile — bu koşuda **atlandı**) | DOĞRULANDI (kod); bu çalışmada rol testi koşulmadı |
| 15 | Raporlanan bakiye ↔ işlem geçmişi uyuşmazlığı | Günlük mutabakat (`reconcile`), owner panelinde fark tablosu | `reconcile.test.js` | DOĞRULANDI |
| 16 | Kullanıcı / yayıncı / ajans / bayi hesaplarının karışması | Ayrı tablolar ve sahiplik koşulları; IDOR sondası | `idor_probe_pg` | DOĞRULANDI |
| 17 | Küsurat / yuvarlama / kur | Tutarlar tamsayı (kuruş/sent, BIGINT); kur sürümlü ve siparişte sabitlenir (migration 151) | `finance_infra_rules`, `finance_infra_pg` | DOĞRULANDI |

## Bu çalışmadaki finansla ilgili bulgular
- **SEC-04** (P3): finans anahtarı adında prototip adı kabul ediliyordu → düzeltildi, test edildi. Para etkisi yoktu.
- **SEC-06** (P2): KYC kapıları varsayılan kapalı → hukuki onay ve owner kararı bekliyor; bu çalışmada açılmadı.
- **H-1**: AES-GCM etiket uzunluğu açıkça 16.

## Bekleyen (kod dışı) kararlar
`docs/OPEN_RISKS.md` R-01…R-04 (USDT hukuki durumu, PayTR yabancı kart, vergi, KYC yükümlülükleri) **DOĞRULANMADI**;
bunlar kapanmadan canlı finansal işlem açılmamalıdır.
