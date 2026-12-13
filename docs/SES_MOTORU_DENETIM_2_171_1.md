# TR Live v2.171.1 — Ses/RTC motoru denetimi, hata giderme ve yayın hazırlığı

Bu rapor yalnız **kaynak koduna ve bu çalışmada çalıştırılan testlere** dayanır. Gerçek telefonda hiçbir test yapılmadı;
hiçbir madde "cihazda doğrulandı" olarak işaretlenmedi. Masaüstü (x86_64) ve JVM sonuçları telefon sonucu yerine geçmez.

Denetlenen kod: `native/tv_engine.c`, `tv_scene.c`, `tv_spatial.c`, RNNoise 0.2 `denoise.c`, `VoiceEngine.java`,
`SpatialPlayer.java`, `TrliveVoicePlugin.java` + JNI (`tv_jni.c`), `trlive_voice.dart`, `denoiser.dart`, `audio_profile.dart`,
`audio_processing.dart`, `spatial_audio.dart`, `room/room_livekit.dart`, `room_screen.dart`, flutter_webrtc 1.6.3 Android
başlatma kodu (`MethodCallHandlerImpl.initialize`), WebRTC m150 `WebRtcAudioEffects` (javap), `eval_audio.py`,
`olcum_v2.171.0.json`, `ENTEGRASYON_KAPILARI.md`, `MODEL_PROVENANCE.md` ve ilgili testler. Yollar `mobile/yerel/trlive_voice/`
altındadır (aksi yazılmadıkça).

---

## Doğrulanan işleme sırası (Android, kaynak koduyla)

```
Mikrofon — AudioRecord
  kaynak: VOICE_COMMUNICATION (varsayılan)  |  MIC + stereo (KAPALI seçildikten sonraki uygulama açılışında, aşağıya bakın)
  └─ üreticinin ses katmanı (HAL) ön işlemesi ........ uygulamaya GÖRÜNMEZ, denetlenemez
  └─ Android efektleri (AcousticEchoCanceler / NoiseSuppressor; yalnız AOSP DIŞI olanlar, WebRtcAudioEffects)
       flutter_webrtc varsayılanı: donanım AEC/NS istenir, başlangıçta NS açılır (MethodCallHandlerImpl 300-307, 373-377)
       yapay zekâ etkinken ve KAPALI'da: setPlatformNs(false) bu NS efektini kapatır
  └─ WebRTC APM (m150) ProcessCaptureStream:
       HPF → AGC1 analiz → NS analiz → AEC3 → NS* → AGC1 (kFixedDigital, hedef 3 dBFS, sıkıştırma 9 dB, sınırlayıcı)
       → birleştirme → 48 kHz tam bant → AGC2 (kapalı) → post_filter
       → capture_post_processor = tv_engine: RNNoise 0.2 (+ müzik koruma alt sınırı, bayrak kapalı)
  └─ Opus → LiveKit SFU
  * WebRTC NS yalnız AÇIK + yapay zekâ çalışamıyorken (yedek). Yapay zekâ etkinken ve KAPALI'da kapalı.
```

- AGC1/AGC2 yapılandırması ve m150 APM sırası daha önce kaynakla doğrulandı (`ENTEGRASYON_KAPILARI.md` §3, §6.4).
- **KAPALI'nın ikinci etkisi (bu denetimde netleşti):** KAPALI seçilince `AudioProcessing.setPlatform(false)` kaydedilir;
  uygulama bir sonraki açılışında `WebRTC.initialize(bypassVoiceProcessing: true)` ile başlar: kayıt kaynağı **MIC**, giriş ve
  çıkış **stereo**, donanım AEC/NS **istenmez** (flutter_webrtc `MethodCallHandlerImpl` 300-305). WebRTC'nin yazılım AEC3'ü
  çalışmaya devam eder. Bu davranış v2.171.0'dan önce de vardı; değiştirilmedi.

### 10 ms / 480 örnek ve 20 ms / 960 örnek — nereden geliyor

| Bileşen | Değer | Kaynak |
|---|---|---|
| WebRTC APM kare boyu | 10 ms (48 kHz'te 480, 32 kHz'te 320, 16 kHz'te 160 örnek) | APM her zaman 10 ms işler; `tv_process` yalnız bu üç boyu kabul eder (`tv_engine.c`) |
| RNNoise kare boyu | 480 örnek | `denoise.h:31` `FRAME_SIZE 480` |
| RNNoise analiz penceresi | 960 örnek = önceki 480 + şimdiki 480 | `denoise.c:338-340` (`analysis_mem`) |
| İleri bakış | +480 örnek: o anki karenin kazançları **bir önceki karenin** spektrumuna uygulanır | `denoise.c:484-509` (`delayed_X` süzülür, sentezlenir, sonra yerine şimdiki `X` konur) |
| Bindirme-toplama | çıkış = IFFT'nin ilk yarısı + önceki ikinci yarı | `denoise.c:403-409` (`synthesis_mem`) |
| **Toplam algoritmik gecikme** | n. çağrının çıkışı (n−2). giriş karesidir: **960 örnek = 20 ms** | yukarıdaki üç satırın toplamı; ölçümle de doğrulandı (hizalama 960 örnekte, test [4b]) |
| 32 / 16 kHz yolunda ek | yeniden örnekleyici grup gecikmesi ≈ 1 ms / ≈ 3,3 ms | `tv_resample` (ctest [12]) |

10 ms'lik kare beklemesi RNNoise'a özgü değildir (APM zaten 10 ms kareyle çalışır). RNNoise'un **eklediği** gecikme 20 ms'dir
(+ 32/16 kHz'te 1–3,3 ms). İşlem kare içinde, yakalama iş parçacığında, yerinde yapılır; süre bütçesini aşmadıkça gecikmeye
eklenmez (masaüstü P95 ≈ 0,3 ms; telefonda ölçülmedi).

---

## A. Kaynak kodundan doğrulanan sorunlar

| # | Sorun | Yer | Kanıt |
|---|---|---|---|
| A1 | **Gürültü engelleme açılırken ~10 ms ses kesintisi.** Sıfırlanan RNNoise'un ilk iki çıktısı gecikme hattı boş olduğu için ≈ sessiz; motor ilk karede kurudan bu sessiz ıslak sese geçiyordu. Oda girişinde (doğrulama sonrası), anahtar açılınca ve yedekten dönüşte bir kez olur (madde D: "ilk hece / geç açılma"). | `native/tv_engine.c` (açılış + çıkış aşaması) | Ölçüldü: açılıştan sonraki 2. kare **−30,0 dB**; yeni test [4b] eski kodda −29,3 dB ile KALDI |
| A2 | **"Gürültü azaltma −61,8 dB" yanıltıcı.** Betik belgesi "yalnız-gürültü bölümlerinde" diyordu; kod ise aynı gürültüyü konuşmasız, **tek başına** ayrı bir çalıştırmada işliyordu. Model hiç konuşma görmediği için değer sohbetteki aralardan çok daha derin çıkar. | `tools/audio_eval/eval_audio.py` | Konuşmalı karışımın aralarında gerçek değer: fan 5 dB **−49,3 dB**, sessiz oda **−18,6 dB** (tek başına: −56,7 dB) |
| A3 | **"Konuşma düzeyi" konuşma kaybını abartıyordu.** Çıkış, konuşma bölgelerinde **gürültülü** girişle karşılaştırılıyordu; kaldırılan gürültü enerjisi de "konuşma kaybı" görünüyordu. | `eval_audio.py` | Pembe 0 dB: eski ölçü −6,4 dB, konuşmanın kendi kazancı (izdüşüm) **−2,51 dB**; fan 5 dB: −3,6 → **−2,16 dB** |
| A4 | **Ölçüm açılış geçişine aşırı duyarlı.** −40 dB'nin altındaki bastırmalarda tek bir 10 ms geçiş karesi sonucu belirliyordu (A1 düzeltmesinden sonra "tek başına" değeri −61,8'den −43,2'ye "kötüleşti"; ısınma atlanınca −69,1). | `eval_audio.py` | Aynı kayıtta iki çalıştırma (bölüm D) |
| A5 | **"Telefonun yerleşik NS'si kapalı / görünmeyen ikinci NS yok" iddiası kanıtlanamaz.** WebRTC m150 `WebRtcAudioEffects.isNoiseSuppressorSupported()` AOSP yazılım NS'sini dışlar ve NS efektini yalnız "destekleniyorsa" oluşturur; HAL'ın görüşme kaydına kendiliğinden uyguladığı işleme hiç görünmez. `setPlatformNs` sonucu `active=false` bunu kanıtlamaz (madde J). | `denoiser.dart`, `audio_profile.dart`, `TrliveVoicePlugin.java`, `trlive_voice.dart`, `room_livekit.dart` açıklamaları; `ENTEGRASYON_KAPILARI.md`; v2.171.0 raporu §4.2, §10 | javap: `WebRtcAudioEffects` (m150 AAR) |
| A6 | **3D ses mono aygıtta tınıyı bozar.** `SpatialPlayer` çıkış aygıtının kanal sayısını hiç denetlemiyordu. Yalnız tek kanal bildiren kablolu/USB aygıtta binaural çıkış tek kanala toplanır; 0,1–0,7 ms'lik sol/sağ gecikmesi tarak süzgeci gibi davranır (≈750 Hz'ten başlayan çentikler). (Bölüm 4, madde 8.) | `SpatialPlayer.java` `currentRoute` | Kod incelemesi; düzeltme sonrası JNI testi 6b |
| A7 | **24 kaynak sınırı ile 30 koltuk uyumsuz.** Oda düzenlerinde 30 koltuk var (`seat_picker.dart:9`); motor en çok 24 kaynak işler (`TV_SP_MAX_SRC`). Fazlası sessizce listeden atılıyor, o konuşmacılar düz WebRTC çıkışında kalıyordu: kimi ses koltuğundan, kimi kafanın ortasından. (Bölüm 4, madde 6.) | `SpatialPlayer.java` `set` | Kod incelemesi; düzeltme sonrası JNI testi 6c |

**Doğrulanan, sorun bulunmayan noktalar** (kodla izlendi; cihazda doğrulanmadı):

- **F — iki NS üst üste binmez:** `AiNoiseController` önce kancadan ≥30 kare geçtiğini görür, sonra WebRTC NS'yi kapatır
  (`_nsReplaced` önce kalkar), sonra RNNoise'u açar; her hatada önce RNNoise geçirgen olur, sonra NS geri açılır
  (`trlive_voice.dart` 525-613). Yeni mikrofon izinde `trackRecreated` → `reassert` NS'yi yeniden kapatır.
- **G — güvenli geri dönüş:** yükleme/SHA/selftest/biçim/süre bütçesi/takılma/köprü hatası → `fallback`, WebRTC NS açık;
  bütçe aşımında bir sonraki odada `little` model, ikinci aşımda oturum boyunca denenmez (`denoiser.dart`). Birim testli.
- **H — anahtar mikrofonu yeniden başlatmaz:** Android'de `_setNoiseSuppression` yalnız `setAudioProcessingOptions` (çalışma
  anında APM ayarı) ve motor durumunu değiştirir; `restartTrack` yalnız Android dışı yolda (`room_livekit.dart` 407-422).
- **I — tercih kalıcı:** `SharedPreferences` `audio_profile` (+ eski `noise_cancel` uyumu); oda değişimi ve yeniden açılışta
  okunur (`audio_profile.dart`).
- **E — AGC:** AGC1 `kFixedDigital` sabit sıkıştırıcıdır (uyarlamalı değil; pompalama üretmez), RNNoise'tan **önce** çalışır ve
  m150 APM ölçümünde konuşmayı ve sessizliği ≈ +6 dB yükseltir (`ENTEGRASYON_KAPILARI.md` §6.4); RNNoise aralardaki bu
  yükseltilmiş gürültüyü bastırır. RNNoise'tan sonra AGC yoktur. AGC2 kapalı.
- **3D ses 1-5, 7, 10:** tek çalma (kanca WebRTC çıkış kazancından ÖNCE beslenir, iz kazancı 0); sökme sırası (kendi
  çıkışımız durur → kazanç 1 → kanca senkron sökülür → yerel kaynak bırakılır); susturulan kaynak `active=0` → seviye 0;
  oda kapanınca `SpatialAudio.unbind` + `shutdown`; koltuk değişimi olaylardan + 500 ms yoklamadan, 60 ms yumuşatmayla;
  halka dolunca yeni veri atılır (eski ezilmez), 100 ms'yi aşan doluluk 30 ms'ye kırpılır, eksikte sessizlikle yeniden
  dolum; çıkış iş parçacığı 1 s içinde durmazsa yerel tutamaç bilerek bırakılmaz; telefon araması, video odası ve kapanışta
  sahne `null` → WebRTC çıkışı.

## B. Düzeltilen sorunlar ve değiştirilen dosyalar

| Commit | Sorun | Eski davranış | Yeni davranış | Test |
|---|---|---|---|---|
| `81511a3` | A1 | Açılışta ilk kare kurudan ≈ sessiz ıslağa geçiş, 2. kare −30 dB | RNNoise'un gecikme hattı dolarken 2 kare (20 ms) kuru sinyal, 3. karede 10 ms geçiş. Geçiş başlamadan kapatılırsa doğrudan devre dışı. Kapanış değişmedi. | ctest `tv_engine` [4b]: en düşük kare −1,8 dB (eşik > −10 dB); eski kodda −29,3 dB KALDI |
| `bdead0e` | A2-A4 | `noise_reduction_db` (tek başına gürültü), `speech_level_db` (gürültülü girişe göre) | `nr_pause_db` (karışımın konuşmadan ≥50 ms uzak bölümleri), `nr_noise_only_db` (bilgi amaçlı, açık adla), `speech_gain_db` (izdüşüm kazancı), `level_change_speech_regions_db` (eski ölçü, açık adla); ilk 0,5 s atlanır; ölçülen zincirin yalnız kanca olduğu sonuca yazılır | Değerlendirme bir kez + ısınma düzeltmesinden sonra bir kez çalıştırıldı (bölüm D) |
| `af0fe77` | A6 | Mono aygıtta da binaural | Aygıt yalnız 1 kanal bildiriyorsa yol `wired_mono`, uzamsal devreye girmez, WebRTC çıkışı sürer; kanal bildirmeyen aygıtta önceki davranış | JNI 6b |
| `78ffccf` | A7 | >24 kaynakta fazlası düz çıkışta | >24 kaynakta hiçbiri uzamsal değil (`too_many`), sayı düşünce geri döner; ses hiçbir durumda kaybolmaz / çift çalmaz | JNI 6c |
| `8e85809` | A5 | "yerleşik NS kapalı / görünmeyen NS yok" | "WebRTC'nin denetleyebildiği yerleşik NS efekti kapatılır; telefonda hiçbir NS olmadığı garanti edilmez" + v2.171.0 raporuna düzeltme notu | `dart analyze` (değişen 4 Dart dosyası): sorun yok |
| `fcb4cdb` | — | 2.171.0+162 | 2.171.1+163, `CHANGES.md` | CI (bölüm E) |

Değişen dosyalar: `native/tv_engine.c`, `native/tv_engine.h`, `native/tests/test_engine.c`, `tools/audio_eval/eval_audio.py`,
`tools/audio_eval/sonuclar/olcum_v2.171.1.json` (yeni), `android/.../SpatialPlayer.java`, `android/.../TrliveVoicePlugin.java`
(yalnız açıklama), `lib/trlive_voice.dart` (yalnız açıklama), `native/tests/jni/SpatialJniTest.java`,
`native/tests/jni/stubs/android/media/AudioDeviceInfo.java`, `docs/ENTEGRASYON_KAPILARI.md`; uygulamada
`mobile/lib/services/denoiser.dart`, `audio_profile.dart`, `screens/room/room_livekit.dart` (yalnız açıklama); depo kökünde
`docs/SES_MOTORU_TESLIM_2_171.md` (düzeltme notu), bu rapor, `CHANGES.md`, `mobile/pubspec.yaml`, `mobile/lib/version.dart`,
`backend/package.json` (sürüm). Kullanıcı arayüzü, ekran tasarımı, sunucu kodu, bayraklar ve migration **değişmedi**. Yeni
bağımlılık, model, SDK veya bayrak yok.

### Güncel ölçüm (aynı kayıt, aynı koşul; yalnız kanca — WebRTC HPF/AEC3/AGC ve üretici işlemesi YOK; masaüstü)

Kaynak: `tools/audio_eval/sonuclar/olcum_v2.171.1.json`. Konuşma 39 s (%78 etkin), konuşmasız ölçüm bölümü 3,9 s.

| Senaryo | SI-SDR KAPALI → AÇIK | eSTOI KAPALI → AÇIK | Konuşma aralarında gürültü | Konuşmanın kendi kazancı | (eski) konuşma bölgesi düzey farkı | (eski) tek başına gürültü |
|---|---|---|---|---|---|---|
| Sessiz oda, 30 dB | 25.37 → 12.48 | 0.976 → 0.973 | −18.6 dB | −0.40 dB | −0.2 | −56.7 |
| Fan/klima, 5 dB | 0.36 → 6.33 | 0.608 → 0.714 | **−49.3 dB** | −2.16 dB | −3.6 | −69.1 |
| Vızıltı + ıslık, 10 dB | 5.40 → 7.08 | 0.691 → 0.700 | −48.4 dB | −2.39 dB | −2.5 | −52.2 |
| Pembe gürültü, 0 dB | −4.59 → 5.23 | 0.350 → 0.494 | −50.5 dB | **−2.51 dB** | −6.4 | −50.7 |
| Kalabalık uğultusu, 10 dB | 5.47 → 6.15 | 0.577 → 0.605 | **−5.0 dB** | −1.76 dB | −1.9 | −3.7 |
| Klavye, 10 dB | 5.37 → 10.68 | 0.806 → 0.857 | −17.1 dB | −0.68 dB | −1.2 | −21.5 |
| Kapı çarpması, 5 dB | 0.47 → 7.51 | 0.947 → 0.937 | −18.5 dB | −0.59 dB | −2.2 | −26.7 |
| Arka planda müzik, 10 dB | 5.41 → 7.24 | 0.803 → 0.838 | −6.0 dB | −0.86 dB | −1.1 | −7.8 |

SI-SDR/STOI/eSTOI v2.171.0 ile birebir aynıdır (düzeltmeler bu ölçüleri etkilemedi). Kare süresi P95 280–342 µs (masaüstü).

## C. Bilerek değiştirilmeyen sınırlamalar ve nedenleri

1. **RNNoise modeli ve kazanç davranışı değiştirilmedi.** Kazanç alt sınırı (en fazla −30/−25/−20 dB bastırma) aynı kayıtlarda
   denendi (deney aracı depoya girmedi): fan 5 dB'de SI-SDR 6.33 → 6.33/6.31/6.24, eSTOI 0.714 → 0.712/0.709/0.702; pembe 0
   dB'de eSTOI 0.494 → 0.482/0.469/0.453; kalabalıkta eSTOI +0.004…+0.007; konuşmanın kendi kazancı hiçbirinde değişmedi
   (−2.16 / −2.51 dB). **Ölçülebilir iyileşme yok → uygulanmadı.**
2. **Konuşmanın kendi kaybı 0,4–2,5 dB** (düşük SNR'de büyür) RNNoise'un bant kazançlarından gelir; RNNoise AGC1'den sonra
   çalıştığı için bu kayıp geri kazanılmaz. Telafi kazancı eklenmedi (yönerge: yapay seviye yükseltme yok). Gerçek
   telefondaki seviye farkı cihazda dinlenerek doğrulanmalı.
3. **Kalabalık / arka konuşma:** konuşma aralarında yalnız −5,0 dB, eSTOI +0,028. RNNoise insan sesini insan sesinden ayıramaz;
   bu **modelin kapasite sınırıdır**, kodla düzeltilemez. Sahne sınıflandırıcı da kalabalığı %100 "konuşma" sayar.
4. **Çok sessiz odada işlem artefaktı:** SI-SDR 25,4 → 12,5 dB, anlaşılırlık değişmez (eSTOI 0.976 → 0.973). Önlemek için
   bir eşikle RNNoise'u atlamak gerekirdi ("rastgele eşik" yasak). Kullanıcı bu durumda KAPALI'yı seçebilir.
5. **20 ms algoritmik gecikme** RNNoise 0.2'nin yapısıdır (yukarıdaki tablo). Kapanışta gecikmeli yoldan doğrudan yola
   dönülürken 20 ms ses atlanır (10 ms çapraz geçişle); bu, gecikmeli bir yoldan çıkmanın kaçınılmaz bedelidir.
6. **Üreticinin ses katmanındaki NS uygulamadan denetlenemez** (A5). Değişiklik yalnız dürüst belgelemedir.
7. **3D ses:** parametrik baş modeli (Woodworth ITD + Brown–Duda gölge), ölçülmüş HRTF/SOFA DEĞİL, yükseklik yok. Hoparlör ve
   Bluetooth'ta kapalı (AEC referansında bu çıkış yok). `TYPE_USB_DEVICE` bir USB hoparlör de olabilir; uygulama bunu kulaklıktan
   ayıramaz. Yol değişimine tepki `AudioDeviceCallback` + 1 s yoklamadır: kulaklık çıkarıldığında en çok ~1 s uzamsal çıkış yeni
   yola (hoparlöre) gidebilir, bu sürede karşı tarafa kısa yankı olabilir — cihazda doğrulanmalı. Kapanışta duraklat + boşalt
   sonrası en çok bir 10 ms blok yazılabilir — cihazda dinlenmeli.
8. **3D sesin ek gecikmesi** = halka doluluğu (başlangıç eşiği 20 ms, sürekli durumda ≈ 20–30 ms, 100 ms'yi aşarsa 30 ms'ye
   kırpılır) + uzamsal `AudioTrack` arabelleği (`max(getMinBufferSize, 20 ms)`, cihaza bağlı) − WebRTC'nin kendi çıkış arabelleği
   (uzamsal yolda atlanır). Masaüstünde ölçülemez; telefonda ölçülmedi. C çekirdeğinin blok süresi (masaüstü P95 ≈ 125 µs)
   gecikme DEĞİLDİR.
9. **Kaynak sınırı:** testler 20 kaynakla (en sık büyük düzen) ve şimdi 24/25 kaynakla yapıldı; bellek 24 kaynak için sabit
   ≈ 780 KB (kaynak başına 8192 örneklik float halka ≈ 32 KB + durum). 30 koltuklu odada 24'ü aşınca uzamsal kapalı (A7).
10. **Müzik koruma kaynak ayırma DEĞİLDİR**; sınıflandırıcı sezgiseldir. Ölçülen yanlış kararlar (temiz kayıtlar): konuşmanın
    "müzik/karma" sayılması %1,4 (temiz konuşma), %7,2 (arka planda müzik, 10 dB); müziğin kaçırılması %43,3 (temiz müzikte %39,4
    "konuşma" + %3,9 "gürültü"); müzik + pembe gürültüde müzik yalnız %2,7. Yalnız müzik kaydında SI-SDR −3,81 → −0,71 dB
    (AI → AI+MK). Bayrak **kapalı** kaldı. Oda müziği `just_audio` yolu değişmedi; otomatik kısma (−6 dB ducking) yok
    (`RoomAudio` yalnız hediye/efekt seslerini kısar).
11. **Kullanıcıya görünen tanı ekranı yok:** motor durumu (`AiNoiseState`, `VoiceEngineStats`, `spatialStatus`) hiçbir ekranda
    gösterilmiyor. Yönerge gereği yeni arayüz eklenmedi; cihaz testi bu yüzden dinlemeye dayanır (bölüm F).
12. **(v2.172.0'da kapatıldı: kayıt yolu artık anahtarla değişmez — `docs/SES_MOTORU_TESLIM_2_172.md`.)**
    **KAPALI'dan sonraki açılış:** kayıt MIC + stereo yolunda başlar. Aynı oturumda AÇIK'a geçilirse APM kancaya stereo verirse
    motor `bad_format` ile WebRTC NS'ye döner (güvenli). APM'nin bu yolda tek kanala indirip indirmediği cihazda doğrulanmalı.

## D. Hedefli testlerin sonuçları (bu çalışmada, masaüstü)

| Test | Neden | Sonuç |
|---|---|---|
| ctest (6 test: `tv_engine`, `tv_scene`, `tv_spatial` + `dirty_malloc` çeşitleri) | C motoru değişti | **6/6 geçti**; yeni [4b] eski kodda KALDI (−29,3 dB), yeni kodda geçti (−1,8 dB) |
| `native/tests/jni/run.sh` (gerçek JNI, `-Xcheck:jni`) | `SpatialPlayer.java` değişti | **TÜMÜ GEÇTİ** (41 denetim; yeni 6b, 6c dahil) |
| `eval_audio.py` | Ölçüm formülleri değişti | 2 çalıştırma (≈80 s): ilki ısınma kusurunu (A4) ortaya çıkardı, düzeltmeden sonra bir kez daha |
| Kazanç alt sınırı deneyi | Değişiklik gerekçesi arandı | İyileşme yok → uygulanmadı (C.1) |
| `dart analyze` (denoiser, audio_profile, room_livekit, trlive_voice) | Yalnız açıklama değişti | Sorun yok |
| Tekrar ÇALIŞTIRILMAYANLAR | Kod değişmedi | Sunucu testleri (yalnız sürüm alanı değişti), Flutter testleri ve APK/emülatör adımları yalnız CI'da bir kez |

## E. Son CI durumu

Kod commit'i `fcb4cdbbb74bcd6125d30aba2bef815ca4c032f3` için CI **bir kez** çalıştırıldı; **üç iş akışı da başarılı**.
Sonraki belge commit'leri `[skip ci]` ile gönderildi (aynı kodla CI tekrarlanmadı).

| İş akışı | Sonuç | Bağlantı |
|---|---|---|
| Mobile (analyze + Flutter testleri) | başarılı | https://github.com/Trlive/Tr-Live/actions/runs/48956405092 |
| Backend (unit Node 20 + 22, e2e) | başarılı | https://github.com/Trlive/Tr-Live/actions/runs/48956405176 |
| Voice Engine (native, plugin, android, emulator) | başarılı | https://github.com/Trlive/Tr-Live/actions/runs/48956405087 |

Voice Engine ayrıntısı (CI günlüklerinden):
- **native:** ctest 6/6 (x86_64, aarch64 ve armv7 qemu'da), valgrind temiz, JNI testi "TÜMÜ GEÇTİ" (6b `wired_mono`, 6c
  `too_many` dahil).
- **android:** debug + release APK derlendi; arm64-v8a / armeabi-v7a / x86_64'te `libtrlive_voice.so` var, JNI 21/21, ELF ve
  zip 16 KB hizalı, `SpatialPlayer` sınıfı APK'da. (CI APK'sı resmî anahtarla imzalanmaz, saklanmaz — bölüm L.)
- **emulator (x86_64 Android emülatörü; telefon DEĞİL):** 480 s oda: 48007/48007 kare işlendi, süre aşımı 0, sonlu olmayan
  örnek 0, bellek artışı 3,7 MB, kare ort. ≈ 0,22–0,26 ms (en uzun 2,0 ms); mikrofon aç/kapa sonrası durum `active`, WebRTC NS
  kapalı / AEC3 + AGC + HPF yazılımda açık; süre bütçesi geri dönüşü `fallback/deadline` çalıştı.

## F. Gerçek cihazda doğrulanması gerekenler

Teknik liste (hiçbiri yapılmadı): ARM64/NEON çalışma zamanı · RNNoise kare süresi ve süre bütçesi (`deadline` geri dönüşü) ·
CPU, RAM, pil, ısı · 20 kişilik odada 30 dk kararlılık ve kesinti · üreticinin HAL NS'si (KAPALI'da gerçekten doğal mı) ·
KAPALI → yeniden açılış → AÇIK yolunda yapay zekânın çalışıp çalışmadığı (C.12) · açılış geçişinin duyulmaması (A1) ·
konuşma seviyesi farkı AÇIK/KAPALI · kablolu/USB kulaklıkta stereo ve yön hissi · mono USB kulaklıkta normal ses (A6) · yol
değişimleri (çıkar/tak, Bluetooth, hoparlör) ve geçişte yankı (C.7) · uzamsal ses gecikmesi (C.8) · telefon araması / arka plan
/ odaya yeniden giriş.

### Omix O1 için kısa test listesi (bilgisayar gerekmez; iki telefon: A = Omix O1, B = dinleyen)

1. A'ya yeni sürümü kurun. A ve B aynı sesli odaya girsin, A koltuğa otursun. B kulaklıkla dinlesin.
2. **AÇIK, sessiz oda:** A 30 sn normal konuşsun. B: ses doğal mı, boğuk/metalik mi? Odaya girişin ilk saniyelerinde kelime
   kesildi mi?
3. **AÇIK, gürültü:** A'nın yanında fan/klima veya musluk açık; A konuşsun, arada sussun. B: aralarda gürültü duyuluyor mu,
   konuşma sırasında ses "pompalıyor" mu?
4. **Kalabalık:** A'nın yanında televizyonda konuşma programı açık. B: TV'deki konuşmalar ne kadar geçiyor? (Zayıf olması
   beklenir; not alın.)
5. **Seviye:** sessiz odada A aynı cümleyi önce AÇIK, sonra KAPALI ile söylesin. B: ses düzeyi belirgin değişiyor mu?
6. **Anahtar:** A konuşurken anahtarı 5 kez açıp kapatsın. B: konuşma kesildi mi, "tık" sesi var mı? A'nın mikrofonu hiç
   kapanmamalı.
7. **Kalıcılık:** odadan çıkıp tekrar girin, sonra uygulamayı tamamen kapatıp açın: anahtar aynı durumda kalmalı.
8. **KAPALI'dan dönüş:** KAPALI seçip uygulamayı tamamen kapatıp açın, odaya girin, AÇIK yapın; 3. adımı tekrarlayın. Gürültü
   yine bastırılıyor mu?
9. **Uzun oturum:** kalabalık odada 30 dk kalın. Telefon aşırı ısındı mı, pil yüzde kaç düştü, ses takıldı mı? Not alın.
10. **Telefon araması:** oda açıkken A'yı arayın, görüşmeyi bitirin: odanın sesi geri gelmeli, A'nın mikrofonu çalışmalı.

**3D ses** (yalnız kendi hesaplarınız için açıldıysa — bölüm J): 11) kablolu kulaklık takın: soldaki/sağdaki koltuktaki kişi o
yönden mi geliyor, aynı kişi iki kez duyuluyor mu? 12) bir kişiyi susturun: tamamen sessiz olmalı. 13) biri konuşurken
kulaklığı çıkarın: ses hoparlörden kesilmeden sürmeli; B tarafı yankı duymamalı. 14) Bluetooth kulaklıkta normal (düz) ses
olmalı.

## G. RNNoise'un durumu ve alternatif motor

RNNoise 0.2 sürekli gürültüde (fan, vızıltı, pembe, klavye) konuşma aralarında −17 … −50 dB bastırır ve anlaşılırlığı
artırır (eSTOI +0,01 … +0,14; vızıltıda en az, pembe gürültüde en çok), konuşmanın kendi kaybı 0,4–2,5 dB'dir. Zayıf olduğu tek sınıf **kalabalık / arka konuşmadır**;
bu bir kod hatası değil, modelin sınırıdır. Bu çalışmada ölçülen sorunlar mimariden (açılış geçişi) ve ölçüm betiğinden
kaynaklanıyordu; ikisi de düzeltildi.

**Karar: şu an alternatif motor gerekmiyor.** Aşağıdaki tablo yalnız daha önce aynı veriyle ölçülmüş ya da kaynaktan
okunmuş değerleri içerir (`SES_MOTORU_TESLIM_2_171.md` §4.1); ölçülmeyen alan "ölçülmedi" yazılır.

| Ölçüt | RNNoise 0.2 (mevcut) | DeepFilterNet3 | Ticari SDK'lar (Krisp vb.) |
|---|---|---|---|
| Android ARM64 | var, CI'da derleniyor | bu projede derlenmedi | ölçülmedi |
| Flutter/LiveKit uygunluğu | aynı WebRTC kancasında çalışıyor | aynı kancaya ONNX/Rust çalışma zamanıyla bağlanmalı | ölçülmedi |
| Algoritmik gecikme | 20 ms (ölçüldü) | ≈ 40 ms (yapılandırmadan hesap; ölçülmedi) | ölçülmedi |
| İşlem / bellek | masaüstü P95 ≈ 0,3 ms/10 ms; model 5,5 MB (2,8 MB little) | masaüstü RTF 0,037 (PyTorch); ≈ 8 MB + çalışma zamanı; mobilde ölçülmedi | ölçülmedi |
| eSTOI, SNR 5 / 0 dB (13 gürültü ort.) | 0.790 / 0.702 | 0.744–0.777 / 0.685–0.691 | ölçülmedi |
| SI-SDR, SNR 5 dB | 7.07 dB | 9.37 dB | ölçülmedi |
| Kalabalıkta bastırma | zayıf (aralarda −5 dB) | aynı senaryoda ölçülmedi | ölçülmedi |
| Lisans | BSD-3-Clause (kod + ağırlıklar) | MIT / Apache-2.0 (kod); ağırlıklar aynı depoda | ticari; koşullar/fiyat burada doğrulanmadı |
| Mevcut zinciri değiştirme riski | yok | yeni çalışma zamanı, APK boyutu, 2 kat gecikme | yeni SDK, yeni bağımlılık |

Kalabalıkta bastırma gerçekten öncelikse, bir sonraki adım bir modeli **cihazda** (Omix O1) aynı kayıtlarla ölçmektir; bu
çalışmada hiçbir SDK ya da model eklenmedi.

## H. 3D uzamsal sesin cihaz testi öncesi durumu

**Uygulandı · masaüstü/JVM'de test edildi · cihazda doğrulanmadı · sunucu bayrağı KAPALI · kullanıcı anahtarı varsayılan
kapalı.** Yalnız Android, yalnız sesli oda, yalnız kablolu/USB ve **en az iki kanal bildiren** (ya da kanal bildirmeyen)
kulaklıkta, en çok 24 konuşmacıda devreye girer. İşlenen ses yalnız bu telefonda çalınır; mikrofona, yankı gidericiye veya SFU'ya
gitmez. Hoparlör ve Bluetooth'ta WebRTC'nin kendi çıkışı sürer. Parametrik model, ölçülmüş HRTF/SOFA değildir; gerçek HRTF
cihaz testi ve işlem maliyeti ölçülmeden eklenmeyecek. Genel kullanıma açılmadan önce bölüm F'deki 11-14 numaralı adımlar
gereklidir.

## I. iOS eksikleri

iOS'ta bu özellikler **engellidir**: `trlive_voice` eklentisi yalnız Android platformu bildirir (`pubspec.yaml`), Dart tarafında
`Denoiser.supported` ve `SpatialAudio.supported` yalnız Android'de doğrudur. iOS kullanıcılarında davranış değişmedi.
Taşıma için teknik engeller:

1. Bu ortamda macOS/Xcode ve iOS cihazı yok; `ios_build.yml` (elle tetiklenir) bu çalışmada çalıştırılmadı.
2. Eklentinin iOS katmanı (Swift/ObjC köprü, model yükleme, C çekirdeğinin iOS derlemesi) hiç yazılmadı.
3. flutter_webrtc 1.6.3'ün iOS'ta yakalama sonrası kancası var (`common/darwin/Classes/AudioProcessingAdapter`), ancak TR Live
   ile hiç derlenmedi ve kare biçimi doğrulanmadı.
4. iOS'ta ses işleme Apple'ın ses işleme biriminde (VPIO) yapılır; Apple NS'sini kapatıp AEC'yi koruyan ayrı bir anahtar yok
   ("bypassVoiceProcessing" AEC'yi de kapatır). "Tek NS" ilkesi iOS'ta aynı yolla sağlanamaz.
5. 3D ses için uzak izden ham PCM alma (`RTCAudioRenderer`) + ayrı stereo çıkış + çift çalmayı önleme iOS'ta yeniden
   tasarlanmalı; AirPods'un kendi uzamsal sesiyle çakışma ayrıca incelenmeli.

## J. Sunucu bayrakları ve migration 143

- `trlive_smart_music_preservation` ve `trlive_spatial_audio`: migration 143'te **kapalı, %0**. Bu çalışmada açılmadı,
  migration değişmedi.
- Migration 143 canlı veritabanında **çalıştırılmadı** (canlı sunucuya ve veritabanına bağlanılmadı). Sunucu ZIP ile
  güncellendiğinde yalnız iki kapalı bayrak satırı ekler (`ON CONFLICT DO NOTHING`). Geri alma:
  `tools/sql/geri_al_143_audio_engine_flags.sql`.
- Yalnız kendi hesaplarınızda denemek için: bayrağın "her zaman açık" listesine (`allow_user_ids`) kendi kullanıcı
  kimliklerinizi ekleyin; bayrak kapalıyken de yalnız o hesaplarda açılır, diğer kullanıcıları etkilemez.

## K. Dal, HEAD ve commit'ler

- Dallar: `ccr-80e047e0-r0c4op` ve `ccr-80e047e0-denetim` (ikisi aynı commit'te).
- Bu çalışmanın commit'leri (eskiden yeniye): `81511a3` açılış kesintisi · `bdead0e` ölçüm formülleri · `af0fe77` mono
  kulaklık · `8e85809` NS belgeleri · `78ffccf` 24 kaynak sınırı · `fcb4cdb` sürüm 2.171.1+163 · bu raporun commit'i.
- CI'dan geçen kod commit'i: `fcb4cdbbb74bcd6125d30aba2bef815ca4c032f3`. Sonraki commit'ler yalnız bu rapordur (`[skip ci]`);
  tam HEAD teslim mesajındadır.

## L. APK ve ZIP teslim durumu

- **ZIP:** `TR-Live-v2.171.1.zip` (HEAD'den `git archive`; derleme önbelleği, `.env`, anahtar, `.pyc` yok). SHA-256 teslim
  mesajındadır. GitHub'a yüklenmedi, Release oluşturulmadı.
- **APK: teslim edilmedi — engel.** Resmî imza anahtarı yalnız GitHub Actions gizli değişkenlerinde, yalnız `apk_build.yml`
  içinde kullanılır; bu iş akışı `main` dalına gönderimde ya da elle tetiklenince çalışır ve sonucu canlı kullanıcıların
  indirdiği "son-apk" Release'ine yükler. Bu çalışmada Release oluşturmak/güncellemek ve canlıya dokunmak yasak olduğu için
  çalıştırılmadı. `voice_engine.yml` CI'ı APK'yı derleyip inceler ama resmî anahtarla imzalamaz ve dosyayı saklamaz; hata
  ayıklama imzalı bir APK nihai sürüm gibi sunulmadı. Resmî imzalı ARM64 APK'nın yolu: ZIP'i deponun ana dizinine yüklemek →
  `zip_ile_guncelle.yml` → `apk_build.yml` (paket kimliği `com.trlive.tr_live`, sürüm 2.171.1+163).
