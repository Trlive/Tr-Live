# TR Live — API Güvenlik Denetimi

Tarih: 2026-12-19 · Express 5.3, Node. Yollar `backend/src/` altındadır.

## Envanter
`backend/tools/security/route_inventory.mjs` uygulamayı başlatmadan bütün router'ları kaydeder: **706 adres**, bunların
**316'sı `/api/admin`**. `backend/tools/security/authz_probe.mjs` her adresi tokensız ve normal kullanıcıyla çağırır; CI'da
`backend/test/authz_probe_pg.test.js` olarak koşar (yeni bir adres kimlik kontrolünden önce işleyiciye ulaşırsa kırılır).

## Kimlik doğrulama
| Kontrol | Kanıt | Durum |
|---|---|---|
| JWT yalnız HS256, sır üretimde ≥ 32 karakter | `middleware/authentication/auth.js:40`, `config.js` | DOĞRULANDI |
| Cihaz oturumu + `token_version` (şifre değişince eski belirteçler düşer) | `modules/users/sessions.service.js` | DOĞRULANDI |
| Yenileme belirteci dönüşümlü; eski belirteç kısa süre sonra tekrar kullanılırsa oturum kapanır | `sessions.service.js:83-109` | DOĞRULANDI (kod) |
| Şifre girişi: kullanıcı yoksa da bcrypt çalışır (zamanlama sızıntısı yok) | `modules/auth/auth.routes.js:169-172` | DOĞRULANDI (kod) |
| Personel için zorunlu 2FA; owner işlemleri MFA'lı oturum ister | önceki görevler (K3, owner MFA) | DOĞRULANDI (mevcut e2e) |
| **2FA kodu: hesap başına 10 deneme / 15 dk kilit, giriş kodu tek kullanımlık** | `modules/users/two_factor.service.js`, migration 157 | **DÜZELTİLDİ (SEC-03)**, 9 PG testi |
| E-posta doğrulama kodu: kod başına 5 deneme veritabanında | `modules/notifications/email_codes.service.js` | DOĞRULANDI (kod) |
| Dağıtık şifre denemesi | `middleware/security/firewall.js` loginGuard | OLASI (SEC-05), kabul edilen tasarım |

## Yetkilendirme (rol bazlı)
| Rol | Test | Sonuç |
|---|---|---|
| Misafir (tokensız) | 706 adres | 665×401; açık olanlar gerekçeli PUBLIC listesinde (giriş, imzalı geri çağrılar, statik sayfalar, herkese açık içerik) |
| Normal kullanıcı → yönetim | 316 `/api/admin` adresi | **316/316 → 403** |
| Ajans sahibi → başka ajans | 21 uç (`/api/agencies/:id/*`, `/api/agency-center/:id/*`) | hepsi 403/404, veri değişmedi (`test/idor_probe_pg.test.js`) |
| Aile dışı kullanıcı → aile | 13 uç (sohbet, istekler, üye çıkarma/rol, ayarlar, devir, ödül, silme) | hepsi 403/404 |
| Sıradan aile üyesi → lider işlemi | 5 uç | hepsi 403/404 |
| Bayi → başka bayi / alt bayi | sipariş, API anahtarı, işlem iptali, alt bayiye aktarım | sorgular `dealer_id = <kendi bayisi>` ile sınırlı; alt bayi aktarımı `parent_dealer_id` kontrolü (`modules/dealers/dealers.service.js:141-143`) — DOĞRULANDI (kod) |
| Kullanıcı → başkasının çekim talebi | `/api/usd/withdrawals/:id/cancel` | `ownerId` ile kapatılır (`modules/wallet/usd_wallet.service.js:287`) — DOĞRULANDI (kod) |
| Yönetici alt rolleri (destek / admin / owner) | önceki görevlerin PG testleri (`agency_transfer_dispute_pg`: destek rolü 403) | DOĞRULANDI (mevcut testler) |

## Girdi ve enjeksiyon
- SQL: bütün değerler `$n` parametreli; dinamik tablo/sütun adları izin listesinden (semgrep 9 uyarının hepsi yanlış alarm).
- NoSQL: kullanılmıyor.
- XSS (sunucunun ürettiği HTML): OAuth dönüş, etkinlik, oyun sayfaları `esc()` + CSP (nonce) ile.
- SSRF: giden istekler sabit adreslere (TCMB, CBA, Play, PayTR, LiveKit); kullanıcı URL'sine istek atılmıyor.
- CSRF: API `Authorization: Bearer` başlığıyla çalışır, çerezle kimlik doğrulama yok → klasik CSRF uygulanamaz.
- Dosya yükleme: sihirli bayt tespiti, sabit uzantı, `nosniff`; müzik `detectAudio`. ZIP okuyucu: boyut / sembolik bağ / ZIP64 sınırları.
- Hız sınırları: IP ve kullanıcı başına (`firewall.js` ipLimit / userLimit); `trust proxy = 1`, backend `127.0.0.1:3000` Caddy arkasında.

## WebSocket
`infrastructure/websocket/realtime.js`: bağlanırken kimlik zorunlu (yoksa 1008); oda aboneliğinde üyelik kontrolü
(`isRoomMember`); en büyük mesaj 8 KB; IP başına soket sınırı; çevrimiçi durum izleme gizli/engelli kişileri süzer. DOĞRULANDI (kod).

## LiveKit
`infrastructure/livekit/livekit.js`: belirteç yalnız sunucuda; ömür 15 dk; `canPublishData: false`; yayın izni koltuk ve
susturma durumuna göre (`publish_policy.rules.js`); PK rakibi gizli ve yalnız dinler, engel kontrolü var; webhook imzalı.
Oda kimliği istemciden gelse de belirteç yalnız odanın üyesine verilir. DOĞRULANDI (kod + mevcut e2e). LiveKit Cloud'a test yapılmadı.

## Ödeme geri çağrıları
PayTR: `merchant_oid + salt + status + total_amount` üzerinde HMAC-SHA256, `timingSafeEqual`, tutar imzalı alandan
(`modules/payments/payments.rules.js:117`). Oyun sağlayıcısı / Coin geçidi: HMAC, ±300 sn zaman penceresi, txId tekrar
koruması, çakışan tekrar tespiti (`game_wallet_gateway_pg.test.js` geçti). Bayi API: anahtar özeti sabit zamanlı karşılaştırma.
