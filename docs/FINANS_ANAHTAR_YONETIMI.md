# Finans verisi şifreleme anahtarları

IBAN, cüzdan adresi ve KYC yasal adı veritabanında AES-256-GCM ile şifreli tutulur
(`backend/src/modules/finance/fin_crypto.js`). Anahtarlar **yalnız sunucu ortamında** durur; depoya, panele,
loglara, rapora veya sohbete yazılmaz.

## Ortam değişkenleri

| Değişken | Ne | Biçim |
|---|---|---|
| `FIN_DATA_KEYS` | Şifreleme anahtarları (eski + yeni) | JSON: `{"k1":"<base64 32 bayt>"}` |
| `FIN_DATA_KEY_ID` | Yeni yazımlarda kullanılan anahtar | ör. `k1` |
| `FIN_HASH_KEY` | Eşleşme özetleri (IBAN tekrarı, ad eşleşmesi) | base64, en az 32 bayt |

Anahtar yoksa şifreleme kapalıdır; panel → Mali kayıtlar → Kur ve finans güvenliği → "Veri şifreleme: Kapalı"
gösterir. Bu durumda `withdraw_kyc_required` açılmamalıdır (kimlik onayı anahtar ister).

## İlk kurulum (owner, bir kez)

1. Sunucuda, oturum geçmişine yazılmayacak bir kabukta:
   `openssl rand -base64 32` → `FIN_DATA_KEYS` için; tekrar çalıştırın → `FIN_HASH_KEY` için.
2. Değerleri sunucunun gizli ortam dosyasına yazın (depodaki `.env.example`'a değil).
3. **Çevrimdışı yedek:** iki değeri şifreli bir parola yöneticisine ve ayrı bir fiziksel ortama koyun.
   Anahtar kaybolursa şifreli IBAN ve yasal adlar geri getirilemez.
4. Uygulamayı yeniden başlatın; panelde "Veri şifreleme: Hazır" görünmeli.
5. Mevcut düz metin çekim hesaplarını şifrelemek (yalnız yedek alındıktan sonra):
   `node backend/tools/encrypt_withdrawal_accounts.mjs` (önce kuru çalıştırma), sonra
   `--apply --anahtar-yedegi-alindi`. Geri dönüş: `--decrypt --apply`.

## Anahtar değişimi (rotasyon)

- Yeni anahtar üretin, `FIN_DATA_KEYS`'e **ekleyin** (`{"k1":"…","k2":"…"}`), `FIN_DATA_KEY_ID=k2` yapın.
- Eski anahtarı listeden **silmeyin**: eski kayıtlar onunla okunur.
- `FIN_HASH_KEY` değiştirilmez (değişirse eşleşme özetleri geçersiz olur); sızdıysa ayrı bir geçiş betiği gerekir.

## Erişim

- Tam IBAN: yalnız tam yetkili yönetici, ayrı istekle; her görüntüleme `financial_audit_logs`'a yazılır.
- Tam yasal ad: yalnız owner (MFA), ayrı istekle; kayda geçer.
