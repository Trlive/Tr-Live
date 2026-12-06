# King ve Kedi: sunucu tarafı oyun olarak Game Center'a bağlama (2.165.2, masasız akış 2.168.0)

## Mimari (değişmez sınırlar)

| Katman | Nerede | Ne yapar |
|---|---|---|
| Oyun motoru, kurallar, HTML5 arayüz | **Oyun sunucusu** (ayrı süreç, ayrı alan adı) | Oyunu yönetir, hamleleri doğrular, sıralamayı belirler |
| Uygulama (Flutter) | Telefon | Yalnız Game Center listesi + güvenli WebView başlatıcısı (`GcLauncherScreen`) + bağlantı katmanı (`GcApi`). **Oyun mantığı yok.** |
| Coin, oyuncu doğrulaması, sonucun kesinleşmesi | **TR Live API** | Giriş ücreti / iade / havuz dağıtımı mevcut finans yolundan (`coin_adapter` → `activity_coins.applyOn` → tek `users.coins`). İkinci cüzdan veya defter yok. |

Ana API, oyun sunucusunun kodunu **çalıştırmaz**. Oyun sunucusu TR Live'a yalnız üç uçla bağlanır:

1. `POST /api/game-center/play/exchange`: başlatıcının adresin `#c=` parçasında verdiği 60 sn'lik, tek kullanımlık kodu oyun biletine çevirir.
2. `GET /api/game-center/play/me` (`Authorization: Bearer <oyun bileti>`): oyuncuyu doğrular. Oyun sunucusu yalnız oturuma özel takma kimliği (pid), koltuğu, görünen adı ve avatarı görür. Kullanıcı kimliği veya ID numarası görmez.
3. `POST /api/game-center/providers/<sağlayıcı>/result`: motorun sıralamasını bildirir. Bildirim HMAC-SHA256 ile imzalanır, ±300 sn zaman penceresi uygulanır. Aynı olay kimliği ikinci kez işlenmez. Dağıtımı API yapar.

Bu üç çağrının istemcisi `backend/game_host/provider_kit.js` dosyasındadır (`createProviderClient({ api, providerId, secret })`: `exchange`, `player`, `reportResult`). Kitte Coin çağrısı yoktur. İmzanın TR Live ile birebir aynı olduğunu birim testi doğrular. Uçtan uca testte kit gerçek sunucuya karşı çalışır: giriş ücreti düşer, kod tek kullanımlıktır, uygulama bileti oyun sunucusunda geçmez, imzalı sonuçla dağıtım yapılır, tekrar gelen sonuç işlenmez.

## Bağlama adımları (panel, kod değişikliği gerekmez)

1. Oyun sunucusunun sunucu ortamına imza anahtarını koyun, örneğin `GC_KING_KEY=<en az 32 karakter>`. Anahtarın kendisi panele yazılmaz.
2. Panel → Game Center → Sağlayıcılar: `id: king`, `kind: external`, `secretEnv: GC_KING_KEY`. Kedi için de aynısı (`kedi`, `GC_KEDI_KEY`).
3. Panel → Game Center → Oyunlar: sağlayıcı `king`. Alanlar:
   - `entryUrl`: `https://<oyun-sunucusu>/king/`
   - `allowedOrigins`: `["https://<oyun-sunucusu>"]`
   - `resultSource`: `provider_signed`
   - Ekonomi: `free`, `fee` ya da `pool`, aşağıdaki kurallara göre.
4. Owner yayınlar. Yayın denetimi (`rules.publishErrors`) kuralı ihlal eden ayarı reddeder.

## Coin modeli: kod kuralları (değişmedi)

- **Beceri ya da beceri+şans** oyunları (örneğin dört kişilik King kâğıt oyunu) `pool` olabilir. Bunun için owner'ın uygunluk kaydı gerekir.
- **Şansa dayalı** oyunlar:
  - `chance + pool` ("Coin yatır → şans → Coin", çark ya da slot gibi) **kodda kapalıdır**. Google Play'in "simulated gambling" yasağı ve önceki "bahis niteliğindeki oyun finansa bağlanmaz" kuralınız nedeniyle bu sürümde yayınlanamaz.
  - `chance + fee` (Coin ödülü olmayan giriş ücreti) owner uygunluk kaydıyla yayınlanabilir.
- Eski adlar (`bahis`, `King Bahsi`, `Wild King`) yayın denetiminde reddedilir.

## Masasız akış (2.168.0): önerilen bağlama

Ürün kararı: Coin'li sağlayıcı oyunlarında **masa yoktur**. Oyun dokununca açılır (odada alttan pencere, oda dışında tam ekran);
eşleştirme ve tur oyun sunucusundadır. **Coin hareketinin tamamını TR Live yapar**; oyun sunucusu yalnız doğrulanmış işlem talebini iletir.

| Adım | Kim | Ne olur |
|---|---|---|
| Oyuncu oyuna dokunur | Uygulama → `POST /api/game-center/open` | Ziyaret oturumu + 60 sn tek kullanımlık kod. **Coin hareketi yok.** |
| Oyun sayfası açılır | Oyun sunucusu → `exchange(code)` | Oyun bileti + `sessionId` + oyuncunun takma kimliği (`pid`). |
| Oyuncu tura katılır | Oyun sunucusu → `roundEntry({ sessionId, pid, round, amount, eventId })` | TR Live girişi düşer (bakiye yetmezse 402). |
| Oyuncu tur başlamadan ayrılır | `roundRefund({ sessionId, pid, round, eventId })` | Yalnız onun girişi iade. |
| Tur iptal | `roundRefund({ sessionId, round, eventId })` | Herkese iade, tur kapanır. |
| Tur biter | `roundSettle({ sessionId, round, ranking: [pid1, pid2, …], eventId })` | TR Live havuzu defterden hesaplar, platform payını ayırır, ödül paylarına göre dağıtır, tur kapanır. |

Kurallar (sunucuda zorlanır):

- Ödül tutarı gönderilmez; yalnız sıralama. Dağıtılan toplam + platform payı = turda toplanan giriş (Coin üretilmez).
- `amount` yalnız oyunun yayınlanmış giriş tutarlarından biri olabilir; turda herkes aynı tutarı öder; bir kullanıcı bir tura bir kez girer
  (iade edilse bile aynı tura dönemez); tur oyuncu sayısı oyunun en çok oyuncu sayısını aşamaz (eşzamanlı isteklerde de).
- `sessionId`, işlemdeki oyuncunun (settle/iptalde turdaki oyunculardan birinin) ziyaret oturumudur; oturum o sağlayıcının masasız oyununa ait değilse 403.
- Her talep HMAC-SHA256 ile imzalanır: `op|<işlem>|<eventId>|<ts>|<tur>|<sessionId>|<pid>|<tutar>|<pid1,pid2,…>` (boş alanlar boş metin),
  ±300 sn. Aynı `eventId` ikinci kez işlenmez (`{ duplicate: true }`). Kit bunu kendisi yapar.
- Kapanan tura giriş, iade ya da ikinci sonuç işlenmez. Sonucu gelmeyen tur, oyunun en uzun süresi + 10 dk sonra herkese iade edilir.
- Oyuncunun oyunu kapatması Coin hareketi doğurmaz; açık turdaki girişi geri gelmez (tur sonuçlanırsa ödülü yine gelir).
- Tur kimliği: `^[A-Za-z0-9_-]{1,64}$`, oyun başına benzersiz olmalı.

Panel ayarı: `playModes: ["direct"]` (başka biçimle birlikte olamaz), `resultSource: provider_signed`, sağlayıcı `kind: external`.
Havuzluysa en az 2 oyuncu ve owner uygunluk kaydı gerekir. Ücretli (`fee`) oyunda giriş katılım ücretidir, ödül dağıtılmaz.

Kayıt: her hareket `activity_ledger` (activity `game_center`, `metadata.round = <oyun>:<tur>`) ve `financial_audit_logs`'tadır;
panel defteri ve mutabakatı masasız turları da kapsar. Ek tablo/migration yoktur. Tur sayısı çok artarsa `metadata->>'round'`
için dizin önerilir (migration; owner onayıyla).

## Bu teslimde olmayanlar

- King ve Kedi oyunlarının kaynak kodu bu depoda yok. Canlıdaki eski paketler veritabanında duruyor ve bu ortamdan erişilmedi. Bu oyunların motoru oyun sunucusunda bu akışa göre çalışmalıdır: kodu kendisi değiştirmeli, oyuncuyu doğrulatmalı ve sonucu imzalı bildirmelidir.
- Eski "Etkinlikler" başlatıcısı (`/api/activities/:id/launch`), şablona göre kullanıcı kimliğini, adını ve 2 saatlik bileti adres satırına yazabiliyor. Bu nedenle Game Center'a **bağlanmadı**. 2.165.1'de eklenen liste köprüsü 2.165.2'de geri alındı.
- Fiziksel cihazda denenmedi.
