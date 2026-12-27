# Panelden oyun ekleme

Depoda hazır yabancı oyun yoktur. Uygulamanın kendi oyunları Ludo ve TEK'tir; başka her oyun panelden eklenir. Uygulamayı
güncellemek gerekmez: eklenen oyun sunucudan gelir, uygulamada **Oyun Merkezi** ve **Etkinlikler** listesinde görünür,
dokununca güvenli WebView'de açılır (odada alttan pencere, oda sesi sürer; oda dışında tam ekran).

İki yol var:

| Oyun | Nasıl eklenir | Coin |
|---|---|---|
| **HTML5 oyun** (sayfa, görsel, ses, betik) | Panelden zip yüklenir | Sayfa Coin hareketi yapamaz; bakiyeyi yalnız okuyabilir |
| **Motoru sunucuda çalışan oyun** (sonucu sunucu belirler) | Kendi oyun sunucusunda çalışır, panelden sağlayıcı olarak bağlanır | Coin'i yalnız TR Live hareket ettirir |

## 1. HTML5 oyun (zip)

**Oyun Paketleri** (Panel → Etkinlik ve duyuru → Oyun Paketleri):

1. Zip'in içi: `plugin.json` ve `client/index.html` (+ `client/` altındaki dosyalar). En çok 1500 dosya, 80 MB.
   `plugin.json`: `{ "id": "oyun-adi", "name": "Oyun Adı", "version": "1.0.0", "activity": { "title": "Oyun Adı", "icon": "🎮" } }`
2. İki adımlı doğrulama kodunu yazıp zip'i yükleyin. Etkinlik kartı **kapalı** olarak kendiliğinden oluşur.
3. Panel → Oda Etkinlikleri: kartta **Uygulamada göster**'i açıp kaydedin.
4. Aynı ekranda **Görme izni**: oyunu yalnız burada adı olan kişiler görür ve açar.

Tek bir oyun için kısa yol: Oda Etkinlikleri'nde bir etkinlik ekleyip **Oyun dosyası (zip)** yükleyin (kökte `index.html`;
en çok 800 dosya, 60 MB). Bağlantıyı sunucu yazar. Yeni zip yüklemek oyunu günceller.

Paketteki sunucu kodu (`server/`) ve `db.sql` çalıştırılmaz: ana sunucuda yabancı kod çalışması bütün Coin ve kullanıcı
verisine erişim demektir. Böyle bir paket oyunculara açılmaz; panel nedenini yazar. O oyun 2. yolla bağlanır.

### Oyun dosyaları kopyalanamasın (2.195.0)

Oyunun sayfası, görselleri, sesleri ve betikleri adresi bilen herkese açıktı. Artık yalnız uygulamadan açılan oyunun
dosyaları verilir (`backend/src/modules/games/game_files_gate.js`):

- Kullanıcı oyunu açınca sunucu izni denetler ve adrese 10 dakikalık imzalı bir geçiş ekler.
- Sayfa bu geçişle açılır; sunucu yalnız **o oyunun klasöründe** geçen, betikten okunamayan 12 saatlik bir çerez yazar.
  Sayfanın dosyaları ve "yenile" bu çerezle çalışır.
- Geçişsiz, süresi dolmuş, başka oyuna ait ya da sahte istek 403 alır; dosyanın var olup olmadığı da söylenmez.
- Oyunda ya da uygulamada değişiklik gerekmez; eski uygulama sürümlerinde de çalışır.
- Tek kaçış anahtarı: Panel → Uygulama ayarları → Varlık koruması.

## 2. Motoru sunucuda çalışan oyun

| Katman | Nerede | Ne yapar |
|---|---|---|
| Oyun motoru, kurallar, HTML5 arayüz | **Oyun sunucusu** (ayrı süreç, ayrı alan adı) | Oyunu yönetir, hamleleri doğrular, sıralamayı belirler |
| Uygulama (Flutter) | Telefon | Oyun Merkezi listesi + güvenli WebView başlatıcısı (`GcLauncherScreen`). **Oyun mantığı yok.** |
| Coin, oyuncu doğrulaması, sonucun kesinleşmesi | **TR Live API** | Giriş / iade / havuz dağıtımı mevcut finans yolundan (`coin_adapter` → `activity_coins.applyOn` → tek `users.coins`). İkinci cüzdan veya defter yok. |

Oyun sunucusu TR Live'a şu uçlarla bağlanır (istemcisi: `backend/game_host/provider_kit.js`, `createProviderClient`):

1. `POST /api/game-center/play/exchange`: başlatıcının adresin `#c=` parçasında verdiği 60 sn'lik, tek kullanımlık kodu oyun biletine çevirir.
2. `GET /api/game-center/play/me` (`Authorization: Bearer <oyun bileti>`): oyuncuyu doğrular. Oyun sunucusu yalnız oturuma
   özel takma kimliği (pid), koltuğu, görünen adı ve avatarı görür; kullanıcı kimliği veya ID numarası görmez.
3. `POST /api/game-center/providers/<sağlayıcı>/result` ve `/ops`: motorun sıralamasını ve tur işlemlerini bildirir.
   HMAC-SHA256 ile imzalanır, ±300 sn zaman penceresi uygulanır, aynı olay kimliği ikinci kez işlenmez.

### Bağlama adımları (panel, kod değişikliği gerekmez)

1. Sunucunun ortamına imza anahtarını koyun, örneğin `GC_OYUNADI_KEY=<en az 32 karakter>`. Anahtarın kendisi panele yazılmaz.
2. Panel → Game Center → Sağlayıcılar: `id: oyunadi`, `kind: external`, `secretEnv: GC_OYUNADI_KEY`.
3. Panel → Game Center → Oyunlar: sağlayıcı `oyunadi`. Alanlar:
   - `entryUrl`: `https://<oyun-sunucusu>/<oyun>/`
   - `allowedOrigins`: `["https://<oyun-sunucusu>"]`
   - `resultSource`: `provider_signed`
   - `playModes`: `["direct"]` (masasız; başka biçimle birlikte olamaz)
   - Ekonomi: `free`, `fee` ya da `pool`, aşağıdaki kurallara göre.
4. Owner yayınlar ve kimin göreceğini seçer. Yayın denetimi (`rules.publishErrors`) kuralı ihlal eden ayarı reddeder.

### Coin modeli: kod kuralları

- **Beceri ya da beceri+şans** oyunları `pool` olabilir. Bunun için owner'ın uygunluk kaydı ve en az 2 oyuncu gerekir.
- **Şansa dayalı** oyunlar:
  - `chance + pool` ("Coin yatır → şans → Coin", çark ya da slot gibi) **kodda kapalıdır** (Google Play'in "simulated gambling"
    yasağı ve "bahis niteliğindeki oyun finansa bağlanmaz" kuralı).
  - `chance + fee` (Coin ödülü olmayan giriş ücreti) owner uygunluk kaydıyla yayınlanabilir.
- Adında bahis terimi geçen oyun yayın denetiminde reddedilir.

### Masasız akış

Coin'li sağlayıcı oyunlarında masa yoktur. Oyun dokununca açılır; eşleştirme ve tur oyun sunucusundadır. **Coin hareketinin
tamamını TR Live yapar**; oyun sunucusu yalnız doğrulanmış işlem talebini iletir.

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
- `amount` yalnız oyunun yayınlanmış giriş tutarlarından biri olabilir; turda herkes aynı tutarı öder; bir kullanıcı bir tura
  bir kez girer (iade edilse bile aynı tura dönemez); tur oyuncu sayısı oyunun en çok oyuncu sayısını aşamaz.
- `sessionId`, işlemdeki oyuncunun (settle/iptalde turdaki oyunculardan birinin) ziyaret oturumudur; oturum o sağlayıcının
  masasız oyununa ait değilse 403.
- Her talep HMAC-SHA256 ile imzalanır: `op|<işlem>|<eventId>|<ts>|<tur>|<sessionId>|<pid>|<tutar>|<pid1,pid2,…>` (boş alanlar
  boş metin), ±300 sn. Aynı `eventId` ikinci kez işlenmez (`{ duplicate: true }`). Kit bunu kendisi yapar.
- Kapanan tura giriş, iade ya da ikinci sonuç işlenmez. Sonucu gelmeyen tur, oyunun en uzun süresi + 10 dk sonra herkese iade edilir.
- Oyuncunun oyunu kapatması Coin hareketi doğurmaz; açık turdaki girişi geri gelmez (tur sonuçlanırsa ödülü yine gelir).
- Tur kimliği: `^[A-Za-z0-9_-]{1,64}$`, oyun başına benzersiz olmalı.

Kayıt: her hareket `activity_ledger` (activity `game_center`, `metadata.round = <oyun>:<tur>`) ve `financial_audit_logs`'tadır;
panel defteri ve mutabakatı masasız turları da kapsar.

## Nasıl denendi

- Birim ve uçtan uca testler: panelden yüklenen paket ve zip oyunu Oyun Merkezi'nde görünür, açılır, dosyaları gelir; izinsiz
  kullanıcı listede göremez; geçişsiz istek 403 alır. Sağlayıcı kiti gerçek sunucuya karşı çalışır (giriş, iade, havuz, tekrar koruması).
- Gerçek Chromium'da çok dosyalı örnek oyun (modül betik, stil, yazı tipi, görsel, ses, JSON, wasm, işçi betiği) eksiksiz yüklendi.
- Fiziksel telefonda denenmedi.
