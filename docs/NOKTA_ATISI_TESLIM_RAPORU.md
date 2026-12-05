# TR Live: nokta atışı eksik tamamlama, teslim raporu

Dal: `ccr-80e047e0-denetim`. Başlangıç: f715b6c (kabul edilen yeşil CI). Son kod commit'i: e263b2a.

**Üretime hiçbir şey dağıtılmadı.**
- Canlı veritabanına bağlanılmadı.
- Bakiye, Coin, Diamond, Fasulye ve WIP kayıtlarına dokunulmadı.
- Migration'lar (134–137) yalnız yerel, izole PostgreSQL 16 test veritabanında uygulandı.
- Fiziksel cihaz testi yapılmadı.

Durum anahtarı: **TAMAMLANDI** · **KISMEN TAMAMLANDI** · **ENGELLİ**.

## Özet

| # | Konu | Durum | Commit |
|---|---|---|---|
| 1 | Müzik: otomatik kısma kaldırıldı, mikrofon işlemesi müziğe uygulanmıyor | **TAMAMLANDI** (cihaz doğrulaması kullanıcıda) | e4e5fdd |
| 2 | Hibrit: modül bayrak kapısı | **TAMAMLANDI** | c1c33d8, e263b2a |
| 2 | Hibrit: modül döngüsü azaltma (21 → 10) | **KISMEN TAMAMLANDI** | 42183b7, baeb17f |
| 2 | Hibrit: SDUI ekranları | **KISMEN TAMAMLANDI** (bağlantı ve taslak tamam; yayın panelde) | f5d3185 |
| 3 | İki sunucu: kod tarafı (mTLS, HMAC, outbox, idempotency) | **TAMAMLANDI** | d62945a |
| 3 | İki sunucu: finans uçlarının B'ye taşınması | **ENGELLİ** (iş kuralı onayı) | — |
| 3 | İki sunucu: OCI kurulumu ve doğrulaması | **ENGELLİ** (OCI erişimi yok) | — |
| 4 | Etkinlik ödülü DB trigger'ı | **TAMAMLANDI** (yalnız izole test DB'de) | bbcf528 |
| 5 | RNNoise açık test APK'sı (Omix O1) | **TAMAMLANDI** (cihazda denenmedi) | 90d09e9 |

## 1. Müzik (ürün kararı)

**Ne yapıldı (e4e5fdd):**
- Konuşma algılamasının müziği 6 dB kısması tamamen kaldırıldı.
  - `music_service.dart` artık `RoomAudio.speaking`'i dinlemiyor.
  - `MusicLevel.level()` içinde konuşma parametresi yok.
  - `musicDuck` sabiti silindi.
- Müzik düzeyi = kullanıcı ayarı × oda düzeyi × parça kazancı. Bu değeri yalnız kullanıcı değiştirir.
- Hediye ve araç efekt sesleri konuşmada kısılmaya devam ediyor. Bu müzik değil, ayrı bir karar; değiştirilmedi.
- Müzik mikrofon zincirine hiç girmiyor:
  - Yerel oynatılıyor (`just_audio`) ve LiveKit'e yayınlanmıyor.
  - AEC, AGC, NS ve RNNoise yalnız mikrofon parçasına uygulanıyor.
  - Hoparlörden mikrofona sızan müziği bastıran yankı giderme (AEC) korundu.

**afd4978 incelemesi:** kural saf fonksiyonda kalmaya devam ediyor. Ses yolu değişince oynatıcıyı yeniden kurma mantığı korundu ve `music_media_path` bayrağını da kapsayacak şekilde genişletildi.

**voiceAudioPath etkisi (koddan analiz, cihazda ÖLÇÜLMEDİ):**
- Oda açıkken oturum `voiceCommunication/speech` kullanıyor. Müzik varsayılan olarak bu yolu izliyor.
- Bu yolda müzik:
  - hoparlörde ve kablolu kulaklıkta mono veya işlenmiş çıkabilir;
  - Bluetooth'ta dar bantlı SCO'ya düşebilir (boğuk ses).
- Bu davranış cihaza bağlı. Cihazda ölçülmediği için varsayılan yol değiştirilmedi.
- Bunun yerine `music_media_path` bayrağı eklendi (migration 134; varsayılan kapalı, %0).
  - Bayrak açılınca müzik stereo medya yolundan çalar.
  - Kullanıcı bazında A/B denemesi panelden yapılır.

**Kısmanın kaldırıldığını kanıtlayan testler (`mobile/test/music_level_test.dart`, CI "Mobile" yeşil):**
- "Konuşma müziği kısmaz" grubu kaynak kodu denetler:
  - `music_service.dart` içinde `RoomAudio.speaking`, `musicDuck` ve `_rampVolume` yok;
  - `music_level.dart` içinde `required bool speaking` yok;
  - `room_audio.dart` içinde `musicDuck` yok;
  - −9 dB'lik bir parça konuşma varken de −9 dB kalıyor.
- "Müzik mikrofon işlemesine girmez" grubu:
  - müzik servisi `livekit_client`, `denoiser` ve `audio_profile` kullanmıyor;
  - `lib/` altında `publishAudioTrack(` ya da `LocalAudioTrack.create(` müzik için yok.

## 2. Hibrit

### Modül bayrak kapısı (c1c33d8): TAMAMLANDI
- Panelden `module_<ad>` bayrağı kapatılınca modül 503 `module_disabled` döner.
- **Bayrak yoksa modül açık**, yani bugünkü davranış değişmez.
- İzinli/yasaklı kullanıcı, oran, sürüm ve platform kuralları geçerli.
- Kapsamdaki modüller: families, cp, guardians, checkin, leaderboards, mic_skins, room_themes, events, activities.
- Çekirdek ve mali akışlar kapsam dışı: giriş, oda, hediye, cüzdan, ödeme, bayi, yönetim paneli.
- Bayraklar okunamazsa modül açık kalır.
- Testler:
  - `test/module_gate.test.js`, 7 test: izolasyon, liste, arıza, kapsam, bağlama sırası.
  - e2e: kapat → 503; izinli kullanıcı geçer; çekirdek uç etkilenmez; aç; bayrak silinince açık (geri alma).

### Döngü azaltma (42183b7): KISMEN TAMAMLANDI
- En büyük döngüsel küme **21 → 10** modüle indi.
- Yalnız taşıma yapıldı, davranış değişmedi:
  - `system` modülü artık hiçbir modüle bağımlı değil;
  - kur/maaş döngü denetimi `agencies` modülüne taşındı; denetim kayıtlı değilse kur değişikliği 503 ile reddedilir (denetimsiz kayıt yok);
  - `wip.routes` → `users`, `alerts.service` → `notifications`;
  - `media → assets` ve `users → admin` kenarları kaldırıldı.
- Kümeden çıkan modüller: system, notifications, sdui, music, media, assets, admin, gifts, relations.
- `module_graph` testi:
  - eşik 10;
  - temel modüllerin kümeye geri girmesi ve `system`'in yeni bağımlılık alması test ile engellendi.
- **Kalan iş:**
  - 10'lu küme: agencies, auth, contracts, events, families, games, moderation, rooms, users, wallet.
  - `dealers ↔ payments` ikilisi.
  - Bunlar iş akışları üzerinden sıkı bağlı; ayırmak, servis sınırlarının yeniden çizilmesini (olay/arayüz katmanı) ister.

### SDUI ekranları (f5d3185): KISMEN TAMAMLANDI
- Tam ekran ve yerleşik yedekle bağlı: help, inbox, relations.
- Yuva olarak bağlı: events, family, settings, profile_sections ve yeni eklenen `agency` (Gelir Merkezi).
- Bu 5 yuva için referans **taslak** eklendi (migration 137):
  - yayına yazılmaz;
  - elle düzenlenen ya da yayında olan ekrana dokunmaz.
- dealer, apply_form, campaign ve event_detail zaten WebView, yani sunucudan dinamik geliyor. SDUI gerekmez.
- Yerel yedek korunuyor: sunucu → telefondaki son çalışan sürüm → yerleşik ekran.
- Testler:
  - `test/sdui_v2_drafts.test.js`: tüm göç taslakları sunucu doğrulayıcısından geçiyor; alan düşmüyor; yayına yazılmıyor; mobil yuva ve yedek bağlantıları kilitli.
  - e2e "SDUI v2": taslak/yayın ayrımı, kademeli açılış, sürüm eşiği, geri alma.
- **Kalan iş:** taslakların panelde gözden geçirilip kademeli yayınlanması (%1 → %100). Bu sizin kararınız.

## 3. İki sunucu (Oracle)

### Kod tarafı (d62945a): TAMAMLANDI

Ayrıntı: `docs/IKI_SUNUCU_IC_API_KURULUM.md`.

- **83990ca (HMAC) gerçekten kullanılmıyordu.** Artık iç API'de kullanılıyor.
- `FINANCE_MODE=local` varsayılan:
  - port açılmaz, işçi çalışmaz;
  - `remote` modda eksik ya da zayıf ayarla sunucu açılmaz.
- mTLS:
  - istemci sertifikası zorunlu, yalnız TLS 1.3;
  - iki yönde CN denetimi.
- HMAC:
  - yönlere göre ayrı anahtar;
  - anahtar değişiminde eski ve yeni birlikte kabul edilir;
  - nonce PostgreSQL'de tutulur.
- Outbox:
  - kuyruk satırı işle aynı işlemde yazılır;
  - `SKIP LOCKED` ile kiralanır;
  - üstel gecikmeyle (5 sn → en çok 15 dk) yeniden denenir;
  - kalıcı hata ya da 7 gün sonra `dead` olur ve uyarı yazılır.
- Gelen çağrı idempotency: 30 gün, işle aynı işlemde; eşzamanlı kopyada iş bir kez yapılır.
- Migration 136 ve geri alma betiği:
  - yerelde uygula → geri al → yeniden uygula denendi;
  - üç tablo silinip geri geldi.

### Finans uçlarının taşınması: ENGELLİ
`POST /internal/coins/credit` ve benzerleri yazılmadı, mevcut finans akışları değiştirilmedi. Bu bir iş kuralı ve veri değişikliği olduğu için onayınızı bekliyor.

### OCI: ENGELLİ (erişim yok)
- Hiçbir sunucu kurulmadı ve doğrulanmadı.
- Yapılacak adımlar ve P1–P17 testleri `docs/IKI_SUNUCU_IC_API_KURULUM.md` §2'de.

## 4. Etkinlik ödülü DB trigger'ı (bbcf528): TAMAMLANDI
- Owner-only uygulama kontrolü korundu.
- Migration 135: `weekly_event_config` içinde Coin ödülü değişirse işlem yalnız owner işaretiyle (ve varsa `trlive_minter` rolüyle) geçer; aksi halde 42501 hatası.
- Mevcut ödül değerleri ve mali kayıtlar değişmedi. Test, değerleri sonunda aynen geri yazıp doğruluyor.
- Testlerin kapsamı:
  - yetkisiz yazım → red;
  - süper admin → red;
  - geçerli owner → geçer;
  - Coin dışı değişiklik → serbest;
  - silme → red;
  - servis ödül ödemesi → çalışır.
- Geri alma: `tools/sql/geri_al_135_event_prize_guard.sql`. Yerelde uygula → geri al → yeniden uygula denendi.

## 5. RNNoise test APK'sı (90d09e9): TAMAMLANDI (cihazda denenmedi)
- Varsayılan uygulamada RNNoise kapalı kaldı; değişiklik yok.
- Derleme: https://github.com/Trlive/Tr-Live/actions/runs/47561535660 (commit 90d09e9).
- Artifact: `TR-Live-RNNoise-Test-2.163.7-90d09e9`, 2026-12-19'a kadar indirilebilir.
- APK: 107.698.308 bayt.
- SHA-256: `254ad0ffde22272fb53067da01188a540ff18d1c82099565e63b1af023ee0137`
- Paket: `com.trlive.tr_live.rnnoisetest`, normal uygulamanın yanına kurulur.
- Mimari: arm64-v8a ve armeabi-v7a. RNNoise kütüphanesi ve model SHA-256'ları her iki mimaride doğrulandı.
  - Fazladan bir x86_64 RNNoise kütüphanesi de var. Telefonda etkisi yok.
- Kurulum ve test talimatı: `docs/RNNOISE_TEST_APK_KURULUM.md`.

## Çalıştırılan testler ve gerçek sonuçlar

| Takım | Ortam | Sonuç |
|---|---|---|
| Backend birim (`node --test`) | yerel, DB yok | 658 test: 644 geçti, 0 başarısız, 14 atlandı (DB gerektirenler) |
| Backend birim, DB ile | yerel PG16 | 651/651 geçti (N4 aşamasında) |
| İç API DB testleri + etkinlik ödülü | yerel PG16 ve CI PG18 | 10/10 geçti |
| e2e (`test:e2e`) | yerel PG16, boş DB | 69 test: 67 geçti, 0 başarısız, 2 atlandı (rol ayrımı testleri; N2 aşamasında E2E_DB_ROLES=1 ile 68/68) |
| CI Backend / Mobile | GitHub Actions | son commit 1e5b3e5'te ikisi de yeşil. f5d3185'te Backend `npm run check` adımında kırıldı (statik denetim aracı varsayılanlı nesne açmayı tanımadı); e263b2a ile düzeltildi |
| Voice Engine + test APK | GitHub Actions | yeşil |

Not:
- Flutter SDK yerelde yok. Dart değişiklikleri CI'deki `flutter analyze` ve `flutter test` ile doğrulandı.
- e2e takımı boş bir veritabanı bekler; önceki çalıştırmalardan kalan kayıtlarla çakışır.

## Sizden beklenen cihaz testleri
1. Test APK'sı ile `docs/RNNOISE_TEST_APK_KURULUM.md` içindeki 9 senaryo, Omix O1'de. Her biri için İYİ / KABUL EDİLİR / KÖTÜ notu:
   - ilk kelime kesilmesi;
   - alçak sesle konuşma başlangıcı;
   - gürültü azaltma;
   - hoparlörde yankı;
   - ses seviyesi;
   - müziğin kısılmaması;
   - müzik ve konuşma yankısı;
   - kulaklık;
   - 30 dakikalık kullanım.
2. İsteğe bağlı `music_media_path` denemesi (yalnız kendi kullanıcı kimliğinizle):
   - Bluetooth'ta müzik boğuk mu, susuyor mu;
   - hoparlörde müzik yankısı karşı tarafa gidiyor mu.

## Üretime geçiş engelleri
1. **Onayınız:** migration 134–137'nin canlıya uygulanması ve sürüm dağıtımı.
2. **Cihaz testi:** RNNoise ve müzik ses yolu fiziksel cihazda doğrulanmadı.
3. **İki sunucu:** OCI erişimi; finans uçlarının taşınmasına iş onayı; B yönetimi, dört göz onayı ve B defteri yazılmadı.
4. **SDUI:** taslakların panelde gözden geçirilip kademeli yayınlanması.
5. **Döngü:** kalan 10'lu küme ve `dealers ↔ payments` ikilisi için tasarım kararı. Bu bir üretim engeli değil, teknik borç.

Üretime geçiş için ayrıca onayınız bekleniyor.
