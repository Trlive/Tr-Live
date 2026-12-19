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

## İlk kurulum — kendiliğinden (2.180.0)

Elle bir şey yapmak gerekmez; sunucu güncellemesi şunları sırayla kendisi yapar:

1. **Yedek:** yeni sürümün migration'ları uygulanmadan önce veritabanı yedeği alınır (`update.sh` → `backup.sh`).
   Yedek alınamazsa yeni sürüm UYGULANMAZ, eski sürüm çalışmaya devam eder, 20 dakika sonra yeniden denenir.
2. **Anahtarlar:** `FIN_DATA_KEYS` / `FIN_DATA_KEY_ID` / `FIN_HASH_KEY` yoksa `install.sh` bir kez üretir
   (`/opt/trlive/env/secrets.env`, yalnız root okur). Var olan anahtarın üzerine ASLA yazılmaz. Panelde
   "Veri şifreleme: Hazır" görünür.
3. **Anahtar yedeği:** yedek şifrelemesi (sunucu paneli → yedek anahtarı) kuruluysa her günlük yedekte anahtarların
   owner açık anahtarıyla şifreli kopyası alınır: `/opt/trlive/backups/trlive-finkeys.enc` (uzak yedek ayarlıysa
   `keys/` altına da). Owner'ın özel anahtarıyla, veritabanı yedeği gibi çözülür (çıktı gzip'li env satırları).
4. **Kur:** TCMB kuru açılıştan ~15 sn sonra ve sonra saatte bir kendiliğinden çekilir (`fx_auto_fetch`). İlk kur ve
   ±%3 bant içindeki kurlar onaysız geçerli olur; bant dışı kur owner onayı bekler.
5. **Eski çekim hesapları:** yedek şifrelemesi kuruluysa ve anahtar yedeği o an alındıysa, `install.sh` eski düz metin
   çekim hesaplarını şifreler (`tools/encrypt_withdrawal_accounts.mjs`, migration rolüyle; yalnız sayı yazar).
   Yedek şifrelemesi kurulu değilse bu adım atlanır (anahtar kaybı = veri kaybı) ve sonraki güncellemede yeniden denenir.
   Geri dönüş: `node tools/encrypt_withdrawal_accounts.mjs --decrypt --apply` (backend konteynerinde, migration rolüyle).
6. **Kontroller:** günlük finans kontrolleri kendiliğinden çalışır; sonuç panel → Mali kayıtlar → Kur ve finans
   güvenliği → Kontrol.

Açık kalan tek owner kararı: `fx_required_for_orders`, `withdraw_kyc_required`, `dealer_transfer_kyc_required`
anahtarlarını panelden açmak (varsayılan kapalı; açılınca kimlik onayları panelden verilir).

**Yedek şifrelemesi kurulu değilse** anahtarlar yalnız sunucudadır; sunucu kaybolursa şifreli IBAN ve yasal adlar geri
okunamaz. Bu yüzden sunucu panelinden yedek anahtarını oluşturmak önerilir.

## Anahtar değişimi (rotasyon)

- Yeni anahtar üretin, `FIN_DATA_KEYS`'e **ekleyin** (`{"k1":"…","k2":"…"}`), `FIN_DATA_KEY_ID=k2` yapın.
- Eski anahtarı listeden **silmeyin**: eski kayıtlar onunla okunur.
- `FIN_HASH_KEY` değiştirilmez (değişirse eşleşme özetleri geçersiz olur); sızdıysa ayrı bir geçiş betiği gerekir.

## Erişim

- Tam IBAN: yalnız tam yetkili yönetici, ayrı istekle; her görüntüleme `financial_audit_logs`'a yazılır.
- Tam yasal ad: yalnız owner (MFA), ayrı istekle; kayda geçer.
