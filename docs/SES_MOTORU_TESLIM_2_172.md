# TR Live v2.172.0 — Gürültü engelleme motoru: son geliştirme ve cihaz testine hazırlık

Tarih: 2026-12-12 · Dal: `ccr-80e047e0-r0c4op` (ve aynı yerde `ccr-80e047e0-denetim`) · Sürüm: 2.172.0+164
Başlangıç: v2.171.1 (`db162f8`). Önceki düzeltmeler (`81511a3`, `bdead0e`, `af0fe77`, `8e85809`, `78ffccf`, `fcb4cdb`)
korunmuştur; hiçbiri geri alınmadı. `81511a3`'ün "açılışta 20 ms kuru + 10 ms çapraz geçiş" mantığı bu sürümde daha
kapsamlı hizalı geçişin içine alındı (bkz. §6).

**Gerçek cihazda hiçbir şey denenmedi.** Aşağıdaki bütün ölçümler masaüstü (x86_64) veya CI'dır; telefon performansı
yerine geçmez. Telefonda doğrulanacak maddeler §11'dedir.

---

## 1. Özet

| Konu | Durum |
|---|---|
| KAPALI → uygulamayı kapat/aç → AÇIK'ta yapay zekânın çalışmaması (C.12) | **Düzeltildi.** Kayıt yolu artık anahtarla değişmez. |
| AÇIK/KAPALI geçişinde 20 ms atlama, ilk hece, tık | **Düzeltildi.** Kuru ve işlenmiş ses zaman hizalı; gecikme yalnız konuşmasız anda eklenir/kaldırılır. |
| Kullanıcıya gerçek motor durumu | **Eklendi.** Anahtarın altında tek satır; yedek motor gizlenmez. |
| Motor seçimi | **RNNoise 0.2 korundu.** DeepFilterNet3 ve ticari seçenekler aynı koşulda karşılaştırıldı; §3. |
| Kalabalıkta arka konuşma | **Çözülmedi, modelin sınırı.** Hiçbir açık kaynak genel amaçlı model hedef konuşmacıyı ayırmıyor; §4. |
| Konuşma düzeyi ±2 dB | 8 senaryonun 5'inde tuttu; gürültülü/kalabalık 3 senaryoda −2,2 … −4,4 dB. Yapay kazanç eklenmedi; §5. |
| Android ARM64 performansı | **Ölçülmedi** (cihaz yok). Bütçe aşımında güvenli yedek var; §9. |
| Resmî imzalı APK | **Üretilemedi:** depoda resmî imza anahtarı yok. Yalnız Actions çıktısı üreten iş akışı hazır; §13. |

## 2. Gürültü engelleme zinciri (değişmedi, doğrulandı)

```
Mikrofon (VOICE_COMMUNICATION, tek kanal — v2.172.0'dan beri HER ZAMAN)
 └─ Telefonun ses katmanı (üretici HAL; uygulamaya görünmez)
    └─ [Android NoiseSuppressor efekti — WebRTC'nin denetleyebildiği tek yerleşik NS]
       └─ WebRTC m150 APM: HPF → AEC3 → [WebRTC NS*] → AGC1 (sabit dijital) 
          └─ capture post-processing kancası: tv_engine (RNNoise 0.2, 48 kHz tam bant)
             └─ Opus → LiveKit
 * AÇIK + yapay zekâ çalışıyor: WebRTC NS KAPALI + yerleşik NS KAPALI → tek NS = RNNoise.
   AÇIK + yapay zekâ çalışamıyor: WebRTC'nin kendi NS'si (yerleşik varsa o, yoksa yazılım; WebRTC birini seçer).
   KAPALI: uygulamanın açabildiği hiçbir NS yok; AEC3 ve AGC açık.
```
Üreticinin HAL katmanı görüşme kaydına kendi işlemesini uygulayabilir; uygulama bunu göremez ve kapatamaz. Bu yüzden
"KAPALI'da telefonda hiç NS yok" iddia edilmez (bkz. v2.171.1 raporu).

## 3. Motor kararı — hangi motor ve neden

### 3.1 Aynı kayıt, aynı koşul ölçümü
Betik: `mobile/yerel/trlive_voice/tools/audio_eval/compare_engines.py` · Sonuç:
`tools/audio_eval/sonuclar/motor_karsilastirma_v2.172.0.json`. Aynı 48 kHz giriş, 39 s konuşma (LibriSpeech, üç konuşmacı),
aynı gürültü ve SNR. Arka konuşma ve kalabalıkta her an **hedeften farklı** kişilerin sesi var. Masaüstü x86_64, tek iş
parçacığı. WebRTC NS gerçek m150 APM'dir. APM 48 kHz sesi bantlara ayırıyor ve bu süzgeç doğrusal fazlı değil; dalga
biçimine dayalı ölçütler (SI-SDR, konuşma kazancı) bu motorda anlamlı olmadığı için "—" yazıldı.

eSTOI (anlaşılırlık; yüksek iyi) / konuşma kazancı dB (0'a yakın iyi) / konuşmasız aralarda gürültü azaltma dB (negatif iyi):

| Senaryo | KAPALI | RNNoise (uygulama) | WebRTC NS (yedek) | DFN3 | DFN3 (12 dB sınır) |
|---|---|---|---|---|---|
| Sessiz oda 30 dB | 0,977 / 0,0 / 0 | 0,974 / −0,40 / −18,6 | 0,949 / — / −18,3 | 0,983 / −0,22 / −12,7 | 0,983 / −0,16 / −9,0 |
| Fan/klima 5 dB | 0,611 / 0,0 / 0 | 0,715 / −2,16 / −49,3 | 0,641 / — / −18,9 | 0,766 / −1,35 / −43,2 | 0,724 / −1,00 / −11,9 |
| Trafik 5 dB | 0,734 / 0,0 / 0 | 0,831 / −0,71 / −60,2 | 0,735 / — / −4,5 | 0,837 / −0,40 / −9,5 | 0,789 / −0,30 / −7,0 |
| Klavye 10 dB | 0,807 / 0,0 / 0 | 0,859 / −0,68 / −17,1 | 0,801 / — / −3,9 | 0,941 / −0,40 / −37,3 | 0,893 / −0,30 / −12,0 |
| Müzik (arka plan) 10 dB | 0,804 / 0,0 / 0 | 0,840 / −0,86 / −6,0 | 0,788 / — / −5,2 | 0,882 / −1,14 / −28,6 | 0,870 / −0,83 / −11,7 |
| Tek arka konuşmacı 10 dB | 0,686 / 0,0 / 0 | 0,663 / −1,13 / −0,6 | 0,651 / — / −1,8 | 0,651 / −2,22 / −2,1 | 0,686 / −1,60 / −1,7 |
| Kalabalık 5 dB | 0,431 / 0,0 / 0 | 0,396 / −2,82 / −3,9 | 0,403 / — / −7,0 | **0,322 / −12,45** / −11,8 | 0,435 / −7,32 / −8,3 |
| Kalabalık 0 dB | 0,291 / 0,0 / 0 | 0,238 / −4,38 / −3,5 | 0,263 / — / −6,5 | **0,174 / −16,31** / −11,8 | 0,278 / −8,71 / −8,3 |

İlk hece (sessizlikten sonra konuşmanın ilk 60 ms'i, izdüşüm kazancı dB): RNNoise −0,45 (sessiz oda) … −3,9 (kalabalık
0 dB); DFN3 −0,33 … −13,1. Masaüstü işlem süresi (10 ms ses başına): RNNoise 0,23–0,33 ms (çerçeve çerçeve, cihazdaki C
kodu); DFN3 0,43–0,78 ms (PyTorch, dosyanın tamamı tek seferde — gerçek zamanlı akıştan daha verimli bir ölçüm).

### 3.2 Karar tablosu

| Ölçüt | RNNoise 0.2 (mevcut) | DeepFilterNet3 | Krisp SDK (BVC dahil) | Agora / ZEGO yapay zekâ NS |
|---|---|---|---|---|
| Android ARM64 | Var, CI'da NEON derlemesi ve doğruluk testi (v2.171) | Rust libDF + tract; derleme ve telefon süresi **denenmedi** | Resmî SDK Android'i listeliyor | Yalnız kendi RTC SDK'sının içinde |
| Flutter/LiveKit kancasına uyum | Çalışıyor (capture post-processing, 48 kHz tek kanal) | Uyumlu olabilir; yeni Rust/ONNX yerel bağımlılığı gerekir | LiveKit'in Krisp filtresi yalnız LiveKit Cloud taşımasında; kendi kurduğumuz sunucuda yok | RTC sağlayıcısını değiştirmeden **kullanılamıyor** (belgelerde bağımsız kullanım yolu yok) |
| Algoritmik gecikme | 20 ms (48 kHz) | 40 ms (20 ms pencere + 2×10 ms ileri bakış; `config.ini`) | Yayımlanmış değer bulunamadı | ZEGO "düşük gecikme" kipi ~10 ms (belgede); Agora ölçülmedi |
| CPU/RAM (masaüstü) | 0,23–0,33 ms / 10 ms; model dosyası 5,5 MB (küçük model 2,8 MB) | 0,43–0,78 ms / 10 ms (toplu işleme); PyTorch denetim noktası 8,4 MB + çalışma zamanı | Ölçülmedi | Ölçülmedi |
| Doğallık / sessiz oda | eSTOI 0,974; SI-SDR 25,4 → 12,5 dB (dalga biçimini değiştiriyor) | eSTOI 0,983; SI-SDR 29,0 dB | Ölçülmedi | Ölçülmedi |
| Kalabalıkta arka konuşma | Bastırmıyor, hedefi −2,8 … −4,4 dB kısıyor | Hedefi **−12,5 … −16,3 dB** kısıyor, anlaşılırlık düşüyor | Ürünün amacı bu (BVC); **ölçülmedi** | Ölçülmedi |
| Lisans ve maliyet | BSD-3-Clause, ücretsiz | MIT/Apache-2.0, ücretsiz | Kurumsal teklif; fiyat yayımlanmamış | Kendi SDK'larının kullanım ücretleri; sağlayıcı değişikliği gerekir |
| AEC3 zincirine risk | Yok (APM'den sonra, tek kanca) | Gecikme iki katı; zincir aynı | Kancaya takılabilir mi doğrulanamadı | RTC sağlayıcısı değişir (yasak) |

**Karar: RNNoise 0.2 korundu.** Gerekçe:
1. DeepFilterNet3 fan, klavye, müzik ve sessiz odada daha iyi. Ama kullanıcının 1 numaralı şikâyeti olan **kalabalıkta
   hedef konuşmayı RNNoise'dan çok daha fazla kısıyor** (5 dB'de −12,5 dB; eSTOI 0,431 → 0,322). Trafikte aralardaki gürültüyü
   çok daha az azaltıyor (−9,5 dB'ye karşı −60,2 dB). Gecikmeyi 20 ms'den 40 ms'ye çıkarıyor, telefon süresi bilinmiyor ve
   Rust/ONNX gibi yeni bir yerel araç zinciri ekliyor. "Mevcut motordan daha iyi" olduğu ölçülmedi; tersi ölçüldü.
2. Kalabalıkta arka konuşmayı gerçekten bastıran tek seçenek hedef konuşmacıyı tanıyan ticari modeller (ör. Krisp BVC).
   Fiyat ve lisans doğrulanamadı; LiveKit'teki hazır sürüm yalnız LiveKit Cloud'da çalışıyor. Bu yüzden entegre edilmedi.
3. WebRTC NS yedek olarak kalır: anlaşılırlığı fan ve kalabalıkta RNNoise'dan düşük, sessiz odada da düşük (0,949).

### 3.3 RNNoise'a bastırma sınırı denemesi (uygulamaya EKLENMEDİ)
İşlenmiş sese hizalı kuru sesin küçük bir payı eklenerek bastırma 20 / 12 dB ile sınırlandı (konuşma düzeyi korunur).
Sonuç karışık: konuşma kaybı biraz azaldı (fan −2,16 → −1,92 dB; kalabalık 5 dB −2,82 → −2,49 dB) ve kalabalıkta
anlaşılırlık biraz arttı (0,396 → 0,426). Ama aralardaki fan ve trafik gürültüsü −49/−60 dB'den −20 dB'ye çıktı. Bu bir
takas; dinleme testi olmadan hangisinin daha iyi duyulduğu bilinemez. Kod değiştirilmedi; sonuç JSON'da `RNNOISE_LIM20` /
`RNNOISE_LIM12` satırlarında.

## 4. Arka konuşma (kalabalık) bastırma
- RNNoise ve DeepFilterNet3 "konuşmayı koru, gürültüyü kaldır" diye eğitilmiş genel modellerdir; arka plandaki insan sesi
  de konuşma olduğu için korunur. Ölçüm: tek arka konuşmacıda aralarda yalnız −0,6 dB, kalabalıkta −3,5 … −3,9 dB azalma.
- Hiçbir motor kalabalıkta anlaşılırlığı artırmadı: KAPALI 0,431; RNNoise 0,396; WebRTC NS 0,403; DFN3 0,322.
- Bu, kodda bir hata değil; **modelin kapasite sınırıdır**. Çözüm hedef konuşmacıyı tanıyan (kayıtlı ses örneği ile) bir
  model gerektirir; bu çalışmada eklenmedi (§3.2).

## 5. Konuşma doğallığı ve ses düzeyi (AGC / AEC)
- AEC3, AGC1 (sabit dijital, 9 dB sıkıştırma, sınırlayıcı açık) ve sıralama değişmedi. RNNoise AGC1'den SONRA çalışır;
  AGC1 RNNoise'un çıkışını görmez, bu yüzden "sessizlikten sonra gürültünün yeniden yükselmesi" RNNoise'tan kaynaklanmaz.
- **±2 dB hedefi** (RNNoise konuşma kazancı): tuttu — sessiz oda −0,40, trafik −0,71, klavye −0,68, müzik −0,86, tek arka
  konuşmacı −1,13 dB. **Tutmadı** — fan 5 dB −2,16, kalabalık 5 dB −2,82, kalabalık 0 dB −4,38 dB (v2.171.1 ölçümünde pembe
  gürültü 0 dB −2,51 dB). Düşük SNR'de modelin kazanç kararı; yapay kazanç (otomatik yükseltme) **eklenmedi**: gürültüyü de
  yükseltir ve ölçümü süsler.
- Sessiz odada RNNoise dalga biçimini değiştiriyor (SI-SDR 25,4 → 12,5 dB) ama anlaşılırlık aynı (eSTOI 0,977 → 0,974).
  Bu farkın kulakla duyulup duyulmadığı cihazda dinlenerek doğrulanmalı (§11 madde 8).
- Anahtar geçişinde tık / kesinti: §6.

## 6. Gecikme ve AÇIK/KAPALI geçişleri

### 6.1 Ölçülen algoritmik gecikme (RNNoise yolu)
| Örnekleme hızı | Gecikme | Kaynak |
|---|---|---|
| 48 kHz (Android'de beklenen) | 960 örnek = **20 ms** | RNNoise 480 örnek çerçeve + 480 örnek ileri bakış; test `[13]` en iyi hizalama 960 (korelasyon 0,936) |
| 32 kHz | 720 örnek = 22,5 ms | RNNoise + yeniden örnekleyici; test `[13]` 720/720 |
| 16 kHz | 400 örnek = 25 ms | aynı; test `[13]` 400/400 |
Uçtan uca (ağızdan kulağa) gecikme telefonda **ölçülmedi**. WebRTC NS yedeğinin ek gecikmesi ayrıca ölçülmedi (APM'nin
kendi bant ayrımı içinde çalışır).

### 6.2 Önceki sorun
v2.171.1'de AÇIK→KAPALI geçişinde çıkış bir anda işlenmiş sesten (20 ms geride) kuru sese (geride değil) atlıyordu:
konuşmanın ortasında 20 ms ses atlanıyordu. KAPALI→AÇIK'ta tersi oluyordu: 20 ms tekrar. Faz ve düzey sıçraması ve
duyulabilir tık riski vardı.

### 6.3 Yeni davranış (`native/tv_engine.c`)
- Üç durum: **DRY0** (kuru, gecikmesiz), **WET** (RNNoise), **DRYD** (kuru, RNNoise ile aynı gecikmede).
- WET ↔ DRYD: aynı zaman çizgisinde 10 ms doğrusal çapraz geçiş. Atlama, tekrar ya da faz kayması yok.
- DRY0 ↔ WET/DRYD (20 ms'lik zaman kayması) yalnız **konuşmasız bir anda** yapılır: son 4 çerçeve sessiz (1 s'lik taban
  enerjinin 4 katı altında ya da −60 dBFS altında) VE RNNoise VAD < 0,3. 1 s sonra tek ölçüt yeter; 3 s'de zorunlu yapılır
  (`shiftsForced` sayacı). Akışın ilk çerçevesinde (oda girişi; önceki ses yok) gecikme hemen eklenir.
- KAPALI'da gecikme kalkınca RNNoise durur: **KAPALI'da ek gecikme yok**.
- Denetleyici (Dart) motoru kancadan ancak gecikme kalkınca çıkarır (en çok 3,5 s; kancaya ses gelmiyorsa beklemez).
  Kancadan erken çıkarmak 20 ms atlamayı geri getirirdi.
- Ölçüm: test `[14]` — iki AÇIK ve iki KAPALI, dördü de aralarda (çerçeve 55, 156, 253, 335), zorunlu kaydırma 0; bekleme
  sırasında kuru ses bit bit aynı; DRYD bit bit `x[t−960]`. Test `[15]` — kesintisiz konuşmada kaydırma 1 s ile 3 s arasında
  (119. çerçevede, zorunlu değil). Test `[8]` — konuşma sırasında kapatınca çıkış bit bit `x[t−960]`; gecikme 35. çerçevede
  (araya denk gelen ilk sessiz anda) kalkar.
- Sınır: kesintisiz müzik ya da sürekli konuşmada kaydırma 1-3 s içinde, en sessiz uygun anda yapılır; bir aradan geçmezse
  3. saniyede zorunlu yapılır (o an 20 ms'lik bir atlama/tekrar olabilir). Cihazda duyulup duyulmadığı §11'de denetlenir.

## 7. KAPALI → uygulamayı yeniden açma → AÇIK (C.12) — düzeltme
- **Kök neden:** `AudioProcessing.setPlatform(false)` yalnız gürültü engelleme anahtarından yazılıyordu. Bir sonraki
  açılışta `WebRTC.initialize(bypassVoiceProcessing: true)` → kayıt kaynağı MIC, giriş/çıkış iki kanal, donanım AEC/NS
  istenmez (flutter_webrtc 1.6.3 `MethodCallHandlerImpl`). Kanca iki kanallı ses görünce RNNoise `format` nedeniyle
  bırakılıyordu.
- **Düzeltme:** `mobile/lib/services/audio_processing.dart` artık hiçbir şey başlatmaz; yalnız eski tercihi (anahtar
  `audio_platform_processing_v2`) ilk açılışta siler. `room_livekit.dart` anahtarı bu tercihe bağlamaz. Kayıt her zaman
  flutter_webrtc varsayılanı: VOICE_COMMUNICATION, tek kanal, AEC3. Anahtar yalnız denetlenebilen NS'leri değiştirir
  (`setAudioProcessingOptions` + `setPlatformNs`); mikrofon ve LiveKit ses izi yeniden başlatılmaz.
- **İki kanallı ses yine gelirse:** kanca kanal sayısını denetler, tek kanal dışındaki sesi işlemez ve tek kanal saymaz.
  Kancaya yalnız ilk kanal verildiği için (`external_audio_processor.cc`: `channels()[0]`) doğru bir aşağı karıştırma
  burada yapılamaz. Sonuç: WebRTC NS yedeği; durum satırında "ses biçimi desteklenmiyor".
- Testler: `mobile/test/audio_processing_test.dart` (eski tercih silinir, başka tercihe dokunulmaz, Android dışında bir
  şey yapılmaz).

## 8. Yedek motor ve kullanıcıya gösterilen durum
- Tek motor ilkesi: AÇIK = yapay zekâ (WebRTC NS ve yerleşik NS kapalı); yapay zekâ hata verirse WebRTC NS; KAPALI = uygulamanın
  açabildiği NS yok, AEC açık. İki NS aynı anda açık kalmaz; geçiş sırası `ENTEGRASYON_KAPILARI.md` §5.
- Geri dönüş nedenleri (değişmedi, birim testli): model yükleme/doğrulama, `format`, `deadline` (süre bütçesi: 10 ms'lik
  çerçeve başına 7 ms; son 100 çerçevenin 20'sinden fazlası aşılırsa motor kendini hizalı biçimde kapatır), `stall`,
  `engine_lost`, `apply_failed`, `enable_failed`. İlk bütçe aşımında sonraki odada küçük model denenir; ikinci aşımda oturum
  boyunca yapay zekâ denenmez.
- **Durum satırı** (`lib/screens/room/room_admin.dart`, anahtarın mevcut açıklamasının altında, 12 pt; tasarım değişmedi):
  | Durum | Metin |
  |---|---|
  | KAPALI | Durum: gürültü engelleme kapalı |
  | Yapay zekâ çalışıyor | Durum: yapay zekâ gürültü engelleme çalışıyor (yeşil) |
  | Doğrulanıyor | Durum: yapay zekâ başlatılıyor (bu sırada standart gürültü engelleme açık) |
  | Motor hatası | Durum: yapay zekâ çalışmıyor, standart gürültü engelleme (WebRTC) açık |
  | Biçim | Durum: ses biçimi desteklenmiyor, standart gürültü engelleme (WebRTC) açık |
  | Bütçe aşımı | Durum: cihaz yetişemedi, standart gürültü engelleme (WebRTC) açık |
  Sekiz dile çevrildi. Yalnız Android'de ve odadayken gösterilir. Ses, konuşma içeriği ya da döküm tutulmaz.

## 9. Android ARM64 performansı
- Telefon CPU, RAM, pil, ısı, kesinti ve 20 kişilik oda kararlılığı **ölçülmedi**.
- Masaüstü: RNNoise 0,23–0,33 ms / 10 ms çerçeve (tek iş parçacığı). v2.171'de ARM64 NEON derlemesinin doğruluğu CI'da
  qemu ile denetlendi; süre ölçümü qemu'da anlamlı değildir.
- Zayıf cihaz güvenliği: §8'deki süre bütçesi → yedek motor ve "cihaz yetişemedi" durumu. Bütçe aşımında motor kendini
  hizalı geçişle kapatır (ses kesilmez).
- Bellek: motor başına sabit tamponlar (gecikme hattı 2048 örnek, çerçeve tamponları); uzun süreli kullanımda artış
  beklenmez, ama cihazda doğrulanmadı.

## 10. 3D ses, müzik koruma, sunucu bayrakları, migration, iOS
- 3D uzamsal ses ve akıllı müzik koruma bu sürümde **değişmedi**; sunucu bayrakları `trlive_spatial_audio` ve
  `trlive_smart_music_preservation` kapalı, %0. Hoparlör, Bluetooth, tek kanallı USB ve kulaklık çıkarma güvenlik
  düzeltmeleri korunur. 3D ses testi bu cihaz testine katılmadı.
- Migration 143 canlı veritabanında **çalıştırılmadı**; bu sürümde yeni migration yok.
- iOS: özellikler engelli; iOS'ta davranış değişmedi.

## 11. Omix O1'de yapılacak test (bilgisayar gerekmez) — HENÜZ YAPILMADI
Her adımda oda ayarlarındaki gürültü engelleme anahtarının altındaki **Durum** satırını okuyun. Kulaklık kullanmayın
(hoparlör), karşı tarafta ikinci bir telefonla dinleyin.
1. Odaya girin, gürültü engellemeyi **AÇIK** yapın. Birkaç saniye içinde durum "yapay zekâ gürültü engelleme çalışıyor" olmalı.
2. Konuşurken AÇIK ↔ KAPALI'ya birkaç kez geçin. Karşı taraf kesinti, tık ya da kelime atlaması duymamalı; durum her seferinde
   doğru değişmeli.
3. KAPALI yapın, uygulamayı tamamen kapatın (son uygulamalardan kaydırın), açın, odaya girin, AÇIK yapın. Durum yine
   "yapay zekâ ... çalışıyor" olmalı ("ses biçimi desteklenmiyor" ÇIKMAMALI).
4. Fan veya klima yanında konuşun: AÇIK'ta uğultu belirgin azalmalı; KAPALI ile karşılaştırın.
5. Klavye yazarken ve trafik/açık pencere önünde konuşun: AÇIK'ta tıkırtı ve gürültü azalmalı.
6. Arkada TV ya da başka biri konuşurken deneyin. **Beklenti:** arka konuşma belirgin biçimde bastırılmaz (modelin sınırı, §4);
   kendi sesiniz kısılmamalı.
7. Sessiz odada AÇIK ve KAPALI'da aynı cümleyi söyleyin: AÇIK'ta ses boğuk, metalik ya da "işlenmiş" gelmemeli.
8. Cümleye birden başlayın (ör. "Merhaba!"): ilk hece kesilmemeli.
9. Karşı tarafta sesinizin yüksekliği AÇIK ve KAPALI'da yaklaşık aynı olmalı.
10. 30 dakika odada kalın, ara ara konuşun: ses kesintisi, gecikme artışı ya da uygulama kapanması olmamalı; durum satırı
    "cihaz yetişemedi"ye dönmemeli.
11. 30 dakikanın sonunda telefonun ısınmasını ve pil düşüşünü not edin (ör. %X → %Y); KAPALI ile aynı süreyle karşılaştırın.
Bir adımda durum "yapay zekâ çalışmıyor", "ses biçimi desteklenmiyor" ya da "cihaz yetişemedi" derse adım numarasını ve
metni bildirin.

## 12. Değişen dosyalar ve commit'ler
| Commit | Konu | Dosyalar |
|---|---|---|
| `68d9fd7` | Kayıt yolu anahtarla değişmez (C.12) | `mobile/lib/services/audio_processing.dart`, `mobile/lib/screens/room/room_livekit.dart`, `mobile/lib/screens/room_screen.dart`, `mobile/test/audio_processing_test.dart` |
| `29dd5ef` | Hizalı geçiş | `native/tv_engine.c`, `native/tv_engine.h`, `native/tests/test_engine.c`, `native/tests/test_scene.c`, `android/src/main/cpp/tv_jni.c`, `TrliveVoicePlugin.java`, `native/tests/jni/SpatialJniTest.java`, `lib/trlive_voice.dart`, `test/ai_noise_controller_test.dart` (eklenti yolu `mobile/yerel/trlive_voice/`) |
| `979cc19` | Durum satırı | `mobile/lib/services/denoiser.dart`, `mobile/lib/screens/room/room_admin.dart`, `mobile/lib/l10n/{en,de,es,pt,id,ru,ar,hi}.dart`, `mobile/test/denoiser_toggle_test.dart` |
| `1be48ab` | Motor karşılaştırması | `tools/audio_eval/compare_engines.py`, `tools/audio_eval/sonuclar/motor_karsilastirma_v2.172.0.json` |
| `91d217b` | İmzalı APK iş akışı | `.github/workflows/apk_imzali.yml`, `backend/test/apk_imzali_workflow.test.js` |
| `b866077` | 2.172.0+164, belgeler | `mobile/pubspec.yaml`, `mobile/lib/version.dart`, `backend/package.json`, `CHANGES.md`, bu rapor, `ENTEGRASYON_KAPILARI.md`, `SES_MOTORU_DENETIM_2_171_1.md` |
| `df5f19e` | İş akışı ayrıştırma hatası düzeltmesi | `.github/workflows/apk_imzali.yml` |

Değiştirilen eski test: `test_engine.c [8]` eski davranışı (kapanışta 20 ms atlama) doğruluyordu; yeni tasarımda bu davranış
kasıtlı olarak kaldırıldığı için test yeni davranışı (bit bit hizalı kuru ses, gecikmenin arada kalkması) doğrulayacak
şekilde yeniden yazıldı; gevşetilmedi. `test_scene.c`'deki iki bit bit karşılaştırma "kapat + bir çerçeve + aç" ile motoru
sıfırlamaya dayanıyordu; artık taze motorla aynı karşılaştırmayı yapıyor (aynı beklenen değerler).

## 13. APK durumu — resmî imzalı APK üretilemedi
- **Resmî imza anahtarı yok.** Depoda `.github/signing/upload.jks.enc` hiçbir dalda yok (geçmişte de yok); "Google Play
  paketi" Release'i hiç oluşmamış (o adım anahtar olmadan atlanıyor). `KEYSTORE_PASSWORD` gizli değeri de **tanımlı
  değil**: `apk_imzali.yml`'in push çalıştırmasının günlüğünde bu değişken boş görünüyor (tanımlı olsaydı `***` yazardı).
- **Canlıdaki APK debug imzalı.** `son-apk` (2.170.3+161) imzası: `CN=Android Debug, O=Android, C=US`, sertifika
  SHA-256 `FB5C6D73AE210F2F7B78E7AF323F8F4D6FBAFE58CEDAE4719516B697ADFE1C9F`, oluşturulma 2026-12-07 05:54 UTC (derlemeden
  2 dakika önce). Eski `apk-v2.40.0-129`: `3C6A28B2EDD84B76F15AE4249AAC42820DC2D5009B30E3F90086E1E9F4D66573`. Sertifika her
  derlemede yeniden üretiliyor; bu yüzden her yeni APK eski kurulumun üzerine güncelleme olarak kurulamaz (önce kaldırmak
  gerekir). Bu durum önceden vardı; canlı kullanıcıları etkileyeceği için `apk_build.yml`'e dokunulmadı.
- **Hazırlanan yol:** `.github/workflows/apk_imzali.yml` — resmî anahtarla imzalı tek normal APK (com.trlive.tr_live, arm64)
  üretir, yalnız o çalıştırmanın Artifacts bölümüne koyar (7 gün). İzni yalnız okuma; Release oluşturamaz/güncelleyemez.
  Anahtar yoksa APK üretmez (debug imzasına düşmez). İmzalayan sertifikanın anahtar dosyasıyla aynı ve debug olmadığını,
  paket kimliğini, sürüm adı/kodunu ve arm64 kodunu doğrular; şifre günlüğe yazılmaz. Derleme hazırlığı `apk_build.yml`
  adımlarından okunur (canlı APK ile aynı ayarlar). Kurallar `backend/test/apk_imzali_workflow.test.js` ile kilitli.
  Bu dalda push ile yalnız anahtar denetimi çalışır; derleme ve imza kısmı anahtar olmadığı için **hiç çalışmadı**
  (yalnız `actionlint` ile söz dizimi ve adım okuma mantığı yerelde denetlendi). İlk sürümde Python betiğindeki düz
  "dolar + çift süslü parantez" metni GitHub'ın ifade ayrıştırıcısını bozuyordu; `df5f19e` ile düzeltildi.
- **Telefondan yapılabilecek adımlar** (bilgisayar gerekmez; GitHub web sitesi):
  1. Settings → Secrets and variables → Actions → `KEYSTORE_PASSWORD` (en az 12 karakter; bir yere yazın).
  2. `apk_imzali.yml` dosyasını `.github/workflows/` klasörüne yükleyin (ZIP iş akışı dosyalarını taşımaz).
  3. Actions → "İmza anahtarı oluştur" → Run workflow (anahtar bir kez oluşturulur; Google Play yükleme anahtarı olur).
  4. Actions → "APK (resmî imzalı, yalnız indirme)" → Run workflow → kaynak: `ccr-80e047e0-r0c4op`.
  5. Bitince çalıştırma sayfasındaki Artifacts'tan APK'yı indirin. Telefondaki TR Live'ı **önce kaldırın** (imza farklı),
     sonra kurun. Hesap bilgileriniz sunucuda kalır; uygulamada yeniden giriş gerekir.
- Bilmeniz gereken yan etki (mevcut davranış, bu çalışmada değiştirilmedi): anahtar oluşturulduktan sonra mevcut
  `apk_build.yml`, her ZIP yüklemesinde canlı APK'ya ek olarak "Google Play paketi" (`play-aab`) ön sürümünü de oluşturur
  veya günceller. Bu AAB dosyası kullanıcı telefonlarına kurulmaz; canlı "Son APK" debug imzalı kalmaya devam eder.
- APK ve SHA-256: **yok** (üretilmedi).

## 14. Testler ve CI
Yalnız değişen modüllerin hedefli testleri çalıştırıldı (yerel):
- C (ctest): 6/6 geçti — `tv_engine`, `tv_engine_dirty_malloc`, `tv_scene`, `tv_scene_dirty_malloc`, `tv_spatial`,
  `tv_spatial_dirty_malloc`. Yeni testler `[13]` hizalama, `[14]` aralarda geçiş, `[15]` sürekli konuşma.
- JNI (`native/tests/jni/run.sh`): tümü geçti (22 alanlı istatistik, `delayed`/`delaySamples`/`shifts`).
- Eklenti Dart testleri: 34/34 geçti (yeni: gecikme kalkmadan kancadan çıkmama, ses gelmiyorsa beklememe, yeni alanlar).
- Uygulama Flutter testleri: `audio_processing_test`, `denoiser_toggle_test`, `denoiser_platform_test` 11/11 geçti.
- `dart analyze` (değişen dosyalar): hata 0, uyarı 0 (yalnız önceden var olan bilgi notları).
- Sunucu: `apk_imzali_workflow.test.js` + `flag_cleanup.test.js` 11/11 geçti.
- Ses ölçümü: `compare_engines.py` (+ bastırma sınırı deneyi). Tam `eval_audio.py` yeniden çalıştırılmadı: geçiş
  mantığı ilk 0,5 s dışında sürekli akıştaki RNNoise çıktısını değiştirmez (sessiz oda SI-SDR iki ölçümde de 12,48 dB).

CI (son kod commit'leri; her iş akışı bir kez, yinelenen dal çalıştırmaları iptal edildi):

| İş akışı | Commit | Sonuç | Bağlantı |
|---|---|---|---|
| Voice Engine (RNNoise): native ctest, eklenti testleri, Android APK derleme + inceleme, emülatör kanca testi | `b866077` | **geçti** (2. deneme) | https://github.com/Trlive/Tr-Live/actions/runs/48962305146 |
| Mobile: sürüm tutarlılığı, `flutter analyze`, tüm Flutter testleri | `df5f19e` | **geçti** | https://github.com/Trlive/Tr-Live/actions/runs/48962462343 |
| Backend: birim (Node 20, 22) + uçtan uca | `df5f19e` | **geçti** | https://github.com/Trlive/Tr-Live/actions/runs/48962462348 |
| APK (resmî imzalı, yalnız indirme): anahtar denetimi | `df5f19e` | **geçti**; anahtar yok → derleme atlandı | https://github.com/Trlive/Tr-Live/actions/runs/48962462357 |

- Voice Engine 1. denemede yalnız Android işi düştü: Gradle, Maven Central'dan `kotlin-gradle-plugins-bom` indirirken
  **HTTP 429 (Too Many Requests)** aldı (ağ kotası; kod hatası değil). Yalnız düşen iş bir kez yeniden çalıştırıldı ve
  bütün işler geçti. `df5f19e` yalnız iş akışı dosyasını değiştirdiği için ses kodu `b866077` ile aynıdır.
- `apk_imzali.yml`'in ilk iki çalıştırması (`91d217b`, 48962305254 ve 48962303471) iş akışı ayrıştırma hatasıyla hemen
  düştü; `df5f19e` ile düzeltildi (bkz. 13. bölüm).
- Kotayı korumak için `b866077`'nin Mobile/Backend çalıştırmaları ve `ccr-80e047e0-denetim` dalındaki aynı commit'lerin
  kopya çalıştırmaları iptal edildi; aynı kod `df5f19e` çalıştırmalarında doğrulandı.

## 15. Dal, commit ve ZIP
- Dal: `ccr-80e047e0-r0c4op` (ve `ccr-80e047e0-denetim`). Tam HEAD ve ZIP SHA-256 teslim mesajındadır (ZIP bu belgeyi de
  içerdiği için belgenin içine yazılamaz).
- ZIP: `TR-Live-v2.172.0.zip` (git archive; `.env`, imza anahtarı, derleme önbelleği yok). GitHub'a yüklenmedi, Release
  oluşturulmadı.
