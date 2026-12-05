# İki sunucu: iç API (mTLS + HMAC + outbox) — kod durumu ve sunucu kurulum adımları

Tasarım: `docs/IKI_SUNUCU_NIHAI_MIMARI.md` §2, §5, §8. Bu belge yalnız **kodda ne olduğunu** ve **sunucuda yapılacakları**
ayırır.

## 1. Kodda olan (bu dalda, testli)

| Parça | Dosya | Durum |
|---|---|---|
| HMAC imza/doğrulama (±120 sn, nonce, anahtar değişimi) | `backend/src/infrastructure/internal_auth/hmac.js` | kullanılıyor (iç API) |
| Yapılandırma, `FINANCE_MODE=local\|remote` (varsayılan `local`) | `…/internal_auth/config.js` | eksik ayarla `remote` açılmaz |
| mTLS sunucusu (istemci sertifikası zorunlu, TLS 1.3, CN denetimi) | `…/internal_auth/internal_app.js` | |
| mTLS istemcisi (sunucu CN denetimi, zaman aşımı) | `…/internal_auth/client.js` | |
| Nonce deposu (PostgreSQL, çok süreç) | `…/internal_auth/pg_nonce_store.js` | |
| Gelen çağrı idempotency (30 gün, aynı işlemde) | `…/internal_auth/idempotency.js` | |
| Outbox (aynı işlemde kuyruk, kira, üstel gecikme, 7 gün → dead + uyarı) | `…/internal_auth/outbox.js` | |
| Açılış (local modda hiçbir şey yapmaz) | `…/internal_auth/index.js`, `src/server.js` | |
| Tablolar | `backend/src/migrations/136_internal_api.sql` | geri alma: `tools/sql/geri_al_136_internal_api.sql` |

Testler: `test/internal_api.test.js` (gerçek TLS el sıkışması: P9, P10, P11, sahte B, sahte istemci CN),
`test/internal_api_pg.test.js` (gerçek PostgreSQL: eşzamanlı çift istek, outbox yeniden deneme / dead, iki işçi,
uçtan uca P12 "yanıt kayboldu → yeniden gönderildi → etki tek").

**Bilerek yapılmayan (onay gerekir):** para hareketi yapan iç uçlar (`POST /internal/coins/credit`, bayi satışı,
ödeme siparişi, §4.4) ve finans akışlarının B'ye taşınması. Bunlar iş kuralı ve veri değişikliğidir. Altyapı hazır;
bir uç `idempotentRoute({ path, tx, run })` ile eklenir ve outbox'a `enqueue(client, {...})` ile yazılır.

## 2. Sunucuda yapılacaklar (OCI erişimi yok — HİÇBİRİ YAPILMADI)

1. B örneğini özel subnette, genel IP'siz aç; NAT Gateway; NSG: A→B yalnız 3100/tcp (§8 P1–P3, P6, P7).
2. Özel CA'yı çevrim dışı makinede üret; A ve B için 30 günlük sertifika (CN `trlive-a`, `trlive-b`), otomatik yenileme.
   Örnek (test için `backend/test/helpers/internal_certs.js` aynı komutları kullanır):
   `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 -subj /CN=trlive-ca -keyout ca.key -out ca.crt`
3. İki yön için ayrı 32+ karakter anahtar üret (`openssl rand -hex 32`): A→B ve B→A.
4. Her sunucuda ortam: `FINANCE_MODE=remote`, `INTERNAL_HMAC_OUT_KEY` (kendi yönü), `INTERNAL_HMAC_IN_KEYS` (karşı yön;
   değişimde `eski,yeni`), `INTERNAL_TLS_CERT/KEY/CA`, `INTERNAL_PEER_CN`, `INTERNAL_LISTEN_HOST` (özel IP),
   `INTERNAL_PORT=3100`, `INTERNAL_PEER_URL=https://<karşı özel IP>:3100`, `INTERNAL_PEER_NAME`.
5. Migration 136'yı **onayla** uygula (bugün yalnız izole test veritabanında uygulandı).
6. §8 P1–P17 testlerini çalıştır; hepsi beklenen sonucu vermeden canlıya geçilmez.

## 3. Engeller

- OCI hesabına erişim yok: ağ, örnek, NSG, Bastion kurulamadı ve doğrulanamadı.
- Finans uçlarının taşınması ve A'daki finans tablolarının salt okunur yapılması (§5.2) onay bekliyor.
- B yönetim arayüzü, dört göz onayı ve B defteri (§2.5) yazılmadı.
