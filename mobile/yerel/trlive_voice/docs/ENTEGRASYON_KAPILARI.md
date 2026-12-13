# trlive_voice — entegrasyon kapıları: kanıtlar, ölçümler, sınırlar

Bu belge, RNNoise'un oda sesine bağlanmasından önce geçilmesi istenen kapıların **kaynak koduna dayalı** kanıtlarını
ve ölçüm sonuçlarını toplar. "Doğrulandı" yazan her madde ya bir kaynak dosyasına ya da çalıştırılmış bir teste
dayanır. Gerçek Android cihazda yapılmamış hiçbir şey cihazda doğrulanmış sayılmaz (bkz. §9).

Kaynak sürümleri: `livekit_client 2.14.0` (mobile/pubspec.lock) → `flutter_webrtc 1.6.3` →
Android `io.github.webrtc-sdk:android:150.7871.04` (WebRTC m150, `webrtc-sdk/webrtc` dalı `m150_release`).

## 1. Bağımlılıklar ve WebRTC sürümü

| Bileşen | Sürüm | Kanıt |
|---|---|---|
| livekit_client | 2.14.0 | `mobile/pubspec.lock` |
| flutter_webrtc | 1.6.3 | `mobile/pubspec.lock`; livekit_client 2.14.0 `pubspec.yaml` bu sürümü sabitler |
| WebRTC (Android) | `io.github.webrtc-sdk:android:150.7871.04` | flutter_webrtc 1.6.3 `android/build.gradle` (`implementation`) |
| WebRTC (iOS) | `WebRTC-SDK 150.7871.04` | flutter_webrtc 1.6.3 `ios/flutter_webrtc.podspec` |

trlive_voice bu iki kütüphaneye yalnız **compileOnly** bağlıdır (`android/build.gradle`): pakete ikinci bir WebRTC
kopyası girmez. CI'daki APK incelemesi (`tools/inspect_apk.py`) her ABI'de tek `libjingle_peerconnection_so.so`
olduğunu denetler.

## 2. LiveKit aynı WebRTC motorunu mu kullanıyor?

- LiveKit Dart: `rtc.createPeerConnection` (`lib/src/core/engine.dart`) ve `rtc.navigator.mediaDevices.getUserMedia`
  (`lib/src/participant/local.dart`) — ikisi de flutter_webrtc'nin tek `MethodChannel`'ına gider.
- LiveKit Android eklentisi kendi `PeerConnectionFactory`'sini kurmaz; `FlutterWebRTCPlugin.sharedSingleton` üzerinden
  flutter_webrtc'nin fabrikasını ve yerel izlerini kullanır (`LiveKitPlugin.kt`: `flutterWebRTCPlugin.getLocalTrack`,
  `getPeerConnectionFactory`, `audioDeviceModule`).
- flutter_webrtc `MethodCallHandlerImpl.initialize`: fabrika bir kez kurulur (`if (mFactory != null) return;`) ve
  `AudioProcessingController` + `ExternalAudioProcessingFactory` ile oluşturulur (`setAudioProcessingFactory`).
- `FlutterWebRTCPlugin.sharedSingleton` kurucuda atanan `public static` alandır; `getAudioProcessingController()`
  `public`tir. Uygulamada ikinci bir Flutter motoru yoktur (`flutter_foreground_task` geri çağırmasız başlatılır), bu
  yüzden `sharedSingleton` oda motorunun kendisidir.
- **Çalışma anı kanıtı (emülatör sondası, `example/lib/main.dart`):** motor kancaya geçirgen takılır; LiveKit
  mikrofonu yayınlanmadan önce kancaya çerçeve gelmez, `setMicrophoneEnabled(true)` sonrasında gelir. CI işi
  `emulator` bunu `check` satırı olarak yazar. (Emülatör kanıtıdır; cihaz değil.)

## 3. Kancanın gerçek PCM biçimi (WebRTC m150 kaynağı)

| Özellik | Değer | Kaynak |
|---|---|---|
| Kanca | `AudioProcessingController.capturePostProcessing` (`AudioProcessingAdapter`) → `ExternalAudioProcessingFactory.setCapturePostProcessing` → APM `capture_post_processor` | flutter_webrtc `audio/AudioProcessingController.java`; WebRTC `sdk/android/src/jni/pc/external_audio_processing_factory.cc` |
| Örnek türü | `float`, **S16 ölçeği** (±32768), yerel bayt sırası | `modules/audio_processing/audio_buffer.h` (float S16); JNI `NewDirectByteBuffer` |
| Bant / çerçeve | `num_bands = 1/2/3`, `num_frames = 160/320/480` (10 ms) | `external_audio_processor.cc` `Process`: `Process(num_bands, num_frames, kNsFrameSize * num_bands, channels()[0])`, `kNsFrameSize = 160`; `audio_buffer.cc` `NumBandsFromFramesPerChannel` |
| Örnekleme hızı | Tipik yol **48 kHz / 480** (fullband kopya: işleme hızı < çıkış hızı ve çıkış 48 kHz). Diğer durumlarda işleme hızı: 32 kHz/320 veya 16 kHz/160 | `audio_processing_impl.cc` `capture_fullband_audio`; `proc_fullband_sample_rate_hz()` |
| Kanallar | Yalnız `channels()[0]` (ilk kanal) verilir; `Initialize(rate, num_proc_channels)` | `external_audio_processor.cc` |
| ByteBuffer | Doğrudan tampon, `position=0`, `limit=capacity=buffer_size*4`; **yalnız çağrı süresince geçerli**; yerinde değiştirilir | JNI `NewDirectByteBuffer`; flutter_webrtc `AudioProcessingAdapter.process` |
| İş parçacığı | WebRTC ses yakalama iş parçacığı; `ExternalAudioProcessor` `MutexLock` + `AudioProcessingAdapter` `synchronized` | `external_audio_processor.cc`; `AudioProcessingAdapter.java` |
| Zincirdeki yeri | HPF (tam bant, `apply_in_full_band=true`) → split (iç işleme en çok **32 kHz**, `maximum_internal_processing_rate`) → AGC1 analiz → NS analiz → **AEC3** → NS → AGC1 → merge → fullband 48 kHz kopya → AGC2 → post_filter → **capture_post_processor (RNNoise)** | `audio_processing_impl.cc` `ProcessCaptureStreamLocked`; `audio_processing.h` |
| Çağrılma koşulu | Yalnız yakalama çıktısı kullanılıyorken (`capture_output_used`) | aynı dosya |

Sonuçlar:
- AEC referansı ve AEC3 RNNoise'tan **önce** çalışır; RNNoise yankı giderici yolunu bozmaz.
- AGC1 (Android'de `kFixedDigital`) ve (etkinse) AGC2 RNNoise'tan önce uygulanır; etkisi §6.4'te m150 damgalı gerçek APM ile ölçüldü.
- Kanca bir **yakalama** kancasıdır; oynatma (karşı tarafın sesi) etkilenmez.

## 4. RNNoise giriş/çıkış uyumu

- RNNoise 0.2: 48 kHz, 480 örnek, float S16 ölçeği → 48 kHz yolunda **dönüşüm yok, kopya yok** (yerinde işleme).
- 32 kHz / 16 kHz: polifaz Kaiser FIR (β≈7.86, ~80 dB) ile 48 kHz'e çıkış ve geri iniş (`tv_resample.c`). Ölçülen
  (masaüstü testi [11]): SNR 32k 88.9/98.6/82.5 dB, 16k 97.4/112.6/82.9 dB; görüntü (imaging) −130.6 dB, örtüşme
  −103 dB. Çerçeve kayması yok (sabit gecikme, çerçeve başına aynı uzunluk), örnek kaybı yok.
- Çıkış `[-32768, 32767]`'ye kırpılır; NaN/Inf düzeltilir ve sayılır (`nonFiniteFixed`).
- Desteklenmeyen biçim (441 örnek, 2+ kanal, kısa tampon): çerçeve **değiştirilmeden** geçer, `framesBadFormat`
  sayılır; Dart denetleyicisi bunu görünce RNNoise'u bırakır.
- Geri çağırmada bellek ayırma yok (`tv_process`); tüm tamponlar `tv_create`'te ayrılır.

## 5. Gürültü bastırma politikası ve geri dönüş

| Durum | WebRTC NS | RNNoise | AEC | AGC |
|---|---|---|---|---|
| Bayrak kapalı (varsayılan derleme) | profil ayarı | yok | profil | profil |
| RNNoise etkin, doğrulandı | **kapalı** (`setAudioProcessingOptions(noiseSuppression:false)`) | açık | profil (değişmez) | profil (değişmez) |
| Herhangi bir hata | profil ayarına **geri** | bırakılır (önce geçirgen, sonra kancadan çıkar) | profil | profil |

**v2.171.0 güncellemesi:** kullanıcıya tek anahtar gösterilir — "Gürültü engelleme: AÇIK / KAPALI". KAPALI'da RNNoise ve WebRTC
NS kapalıdır, WebRTC'nin denetleyebildiği yerleşik NS efekti (`setPlatformNs(false)`,
`JavaAudioDeviceModule.setNoiseSuppressorEnabled`) kapatılır; AEC ve AGC açık kalır. Yapay zekâ etkinken bu efekt de kapatılır.
Akıllı müzik koruma ve 3D uzamsal ses için bkz. `docs/SES_MOTORU_TESLIM_2_171.md` (depo kökü).

**v2.171.1 düzeltmesi (sınır):** WebRTC m150 (`WebRtcAudioEffects`) AOSP'nin yazılım NS'sini "desteklenmiyor" sayar ve hiç
oluşturmaz; üreticinin ses donanım katmanının (HAL) görüşme kaydına kendiliğinden uyguladığı işleme uygulamaya görünmez. Bu
yüzden yukarıdaki "kapatılır" yalnız WebRTC'nin gördüğü efekt içindir; "telefonda hiçbir NS yok" garanti edilmez ve
`setPlatformNs` sonucundaki `active=false` bunu kanıtlamaz. Ayrıntı: `docs/SES_MOTORU_DENETIM_2_171_1.md`.

Sıra (iki NS'nin aynı anda kapalı ya da açık kalmaması için):
1. Motor kancaya **geçirgen** takılır (ses değişmez). Kancadan ≥30 çerçeve geçtiği görülmeden NS'ye dokunulmaz.
2. NS kapatılır; başarılı olmazsa RNNoise açılmaz ve NS yeniden istenir.
3. RNNoise açılır. v2.172.0: kuru ve işlenmiş ses ZAMAN HİZALI geçer. RNNoise'un 20 ms gecikmesi (48 kHz'te 960 örnek;
   32/16 kHz'te yeniden örnekleyiciyle 720/400, ölçüldü) yalnız konuşmasız bir anda eklenir/kaldırılır (son 40 ms enerji
   + RNNoise VAD < 0,3; 1 s sonra tek ölçüt yeter, 3 s'de zorunlu); işlenmiş ↔ gecikmeli kuru arası 10 ms çapraz geçiştir.
   Böylece konuşma ortasında 20 ms atlanmaz ya da tekrarlanmaz. Akışın ilk çerçevesinde (oda girişi) gecikme hemen eklenir
   (önceki ses yok). KAPALI'da gecikme kalkınca RNNoise durur: KAPALI'da ek gecikme yoktur.
Kapatma ve geri dönüş: RNNoise kuru (gecikmeli) sese hizalı geçer → NS geri → gecikme sessiz bir anda kalkınca (en çok
3,5 s beklenir; kancaya ses gelmiyorsa beklenmez) kancadan çıkar. İstatistik: `delayed`, `delaySamples`, `shifts`,
`shiftsForced` (zorunlu kaydırma sayısı).

**v2.172.0 — kayıt yolu sabit:** gürültü engelleme anahtarı artık kayıt yolunu değiştirmez. Önceden KAPALI seçimi bir
sonraki açılışta `bypassVoiceProcessing` (MIC + iki kanal) ile başlatıyordu; aynı oturumda AÇIK'a dönülünce kanca iki
kanallı ses gördüğü için RNNoise `format` nedeniyle WebRTC NS'ye düşüyordu. Artık kayıt her zaman tek kanallı standart
sesli iletişim yolu + AEC3'tür (flutter_webrtc varsayılanı); eski tercih ilk açılışta silinir (`AudioProcessing.init`).
Kanca yine de kanal sayısını denetler: tek kanal dışındaki ses işlenmez (`format` → WebRTC NS yedeği, kullanıcıya
"ses biçimi desteklenmiyor" olarak gösterilir); kancaya yalnız ilk kanal geldiği için doğru bir aşağı karıştırma
(downmix) burada yapılamaz ve tahminle tek kanal sayılmaz.

Geri dönüş nedenleri (her biri birim testli, `test/ai_noise_controller_test.dart`): `library`, `controller`,
`model_asset`, `model_sha256`, `model_invalid`, `model_selftest_N`, `format`, `deadline` (süre bütçesi aşımı; yerel
motor kendini anında geçirgen yapar), `stall`, `engine_lost`, `stats…` (köprü hatası), `apply_failed`,
`enable_failed`. Bütçe aşımında bir sonraki odada `little` model denenir; ikinci aşımda oturum boyunca denenmez.

NS kontrolü motor genelidir (APM yapılandırması tek): `audio_processing_controller.cc`
`ApplyAudioProcessingOptions` — `enabled=false` → donanım NS (`DisablePlatformEffect`) ve APM NS kapanır.
Mikrofon izi yeniden oluşturulursa (profil değişimi, yeniden yayın) `LocalTrackPublishedEvent` ile ayar yeniden
uygulanır; yeni iz zaten `noiseSuppression:false` yakalama ayarıyla başlatılır (`AudioProfiles.capture(aiDenoise:)`).

## 6. Ölçümler (masaüstü; aynı veri seti ve tohum)

### 6.1 Zincir karşılaştırması — eSTOI (SNR 5 dB / 0 dB) ve sessizlik artığı

WebRTC APM: masaüstü `webrtc-audio-processing 0.3.1` (m150 değil; eğilim göstergesidir).

| Zincir | eSTOI SNR5 | eSTOI SNR0 | Artık (dBFS) |
|---|---|---|---|
| İşlenmemiş | 0.745 | 0.648 | −27.6 |
| A: mevcut (HPF+AGC+NS high) | 0.742 | 0.653 | −32.2 / −29.0 |
| B: HPF+NS (AGC yok) | 0.739 | 0.650 | −38.4 |
| C: yalnız RNNoise | 0.790 | 0.702 | −46.8 / −44.0 |
| **D: önerilen HPF+AGC → RNNoise (NS kapalı)** | **0.763** | **0.675** | **−39.0 / −36.3** |
| E: HPF → RNNoise (AGC yok) | 0.769 | 0.680 | −45.7 |
| G: çift NS (WebRTC NS + RNNoise) | 0.760 | 0.679 | −39.7 |

- Önerilen zincir mevcuttan +0.021 eSTOI ve ~7 dB daha düşük gürültü artığı verir.
- ~~AGC artığı ~6.7 dB yükseltir (E'ye karşı D)~~ — **DÜZELTME:** 0.3.1 aracında AGC1 parametreleri uygulanmamıştı
  (geri okunan değerler 2/7; başlık/kütüphane ABI uyuşmazlığı). Bu satır geçersizdir; yerine §6.4 (m150 damgalı gerçek APM).
- Çift NS, tek RNNoise'tan kötüdür → "ikisi aynı anda asla" politikası ölçümle desteklenir.
- eSTOI tek başına kalite başarısı değildir; dinleme testi ve cihaz ölçümü yapılmadı (§9).

### 6.2 ARM NEON doğruluğu

- aarch64 / armv7 NEON çıktısı x86'ya göre −49.6 / −49.4 dB fark (default), −47.2 / −47.9 dB (little). Fark
  RNNoise'un NEON yolundaki polinom yaklaşımlarından (`lpcnet_exp`, `tanh_approx`); genel C aarch64 −75.5 dB.
- Aynı veri setinde kalite: aarch64 NEON ve x86 eSTOI SNR0 0.7018 / 0.7018, SNR5 0.7897 / 0.7896; en büyük tek örnek
  farkı 0.001. Artık aynı (−44.0 / −46.8 dBFS).

### 6.3 İşlem süresi

- x86 masaüstü: default ~414 µs/çerçeve (gerçek zaman oranı 0.041), little ~250 µs; 32k/16k yolu ~419 µs.
- qemu altındaki ARM süreleri emülasyon süresidir, telefon performansı **değildir**.
- Emülatör (x86_64, 16 kHz yolu): ortalama 391 µs, en uzun 4682 µs / 10 ms çerçeve (§7b); telefon yerine geçmez.
- Telefon CPU / RAM / ısı / pil / gecikme ölçümü **yapılmadı** (cihaz yok).

### 6.4 AGC1 / AGC2 çalışması — m150 damgalı gerçek APM (masaüstü x86; Android cihaz sonucu DEĞİLDİR)

Araç ve yeniden üretim: `tools/agc_study/` (`build_apm_tool.sh` → `fetch_data.sh` → `eval_agc6.py` → `summarize.py`).

**Sürüm kanıtı (doğrulanmış):** aşağıdaki üç ikilide aynı `WebRTC source stamp 2026-06-01T04:07:44` dizgisi bulunur:
Android `io.github.webrtc-sdk:android:150.7871.04` AAR `libjingle_peerconnection_so.so` (arm64/armv7/x86), LiveKit Python
`livekit 1.3.0` `liblivekit_ffi.so`, LiveKit `webrtc-a545de4` `linux-x64-release` `libwebrtc.a` (zip SHA256
`2ece73b9…bd`). Bu `libwebrtc.a`'nın `api/audio/audio_processing.h` başlığı m150_release kopyasıyla bayt bayt aynıdır.
`build_apm_tool.sh` damga farklıysa derlemeyi durdurur. Ölçüm aracı (`apm_m150_tool`) bu kütüphanedeki **gerçek APM**'yi
kullanır; RNNoise, Android'deki gibi `capture_post_processor` olarak (`BuiltinAudioProcessingBuilder.SetCapturePostProcessing`)
takılır.

**AGC1 ve AGC2 ayrı denetlenebilir mi?**
- Gerçek APM (C++ aracı): **evet** (doğrulanmış). Her çalıştırmada yapılandırma APM'den geri okunur, ör.
  `agc1=1(mod=2 hedef=3 sikistirma=9 sinirlayici=1) agc2=0(adaptive=0)` ve `agc1=0 … agc2=1(adaptive=1)`; `mod=2` =
  `kFixedDigital`. Etki de ölçülür: S3'te AGC2 konuşmada ort. +3.5 dB kazanç uyguladı (aşağıda), AGC kapalıyken kazanç 0.
- LiveKit Python SDK (`rtc.AudioProcessingModule`): **hayır** (doğrulanmış). `rust-sdks` `webrtc-sys` (`apm.h`/`apm.cpp`)
  `auto_gain_control=True` için yalnız `gain_controller2.enabled` ve `adaptive_digital.enabled` ayarlar; AGC1 hiç
  açılamaz, NS seviyesi ve AGC parametreleri ayarlanamaz. Python ile ölçülen AGC2 kazanç izi (−45 dBFS konuşma: 7.8 → 20.8 dB,
  ~6 dB/s; yalnız gürültü −60 dBFS → −49.3 dBFS) AGC2'nin etkin olduğunu gösterir, ancak Python sonucu Android sonucu
  olarak KULLANILMADI; tablolar C++ gerçek APM aracındandır.

**Android m150 ile farklar:**

| Konu | Android (uygulama) | Masaüstü aracı | Not |
|---|---|---|---|
| Kaynak damgası | 2026-06-01T04:07:44 | aynı | doğrulanmış |
| AGC1 | açık, `kFixedDigital`, hedef 3, sıkıştırma 9, sınırlayıcı (`audio_processing_controller.cc`) | aynı yapılandırma (geri okundu) | doğrulanmış |
| AGC2 | **kapalı** (dokunulmuyor; varsayılan) — flutter_webrtc 1.6.3 alan denemesi/AGC2 seçeneği sunmaz | senaryoya göre | doğrulanmış (kaynak) |
| NS | RNNoise etkinken kapalı; geri dönüşte `kHigh` | aynı | doğrulanmış |
| İç işleme hızı | en çok 32 kHz, HPF tam bant | aynı (`ic_hiz_ust=32000`) | doğrulanmış |
| İşlemci | arm64 NEON | x86_64 | **bit düzeyinde aynı değil**; APM NEON farkı ölçülmedi |
| Mikrofon / analog kazanç / platform AEC-NS-AGC efektleri | cihaza bağlı | yok (dosya girişi) | ölçülmedi |

**Veri seti:** 3 açık konuşma kaydı (librosa/data, SHA256 doğrulamalı) × 8 gürültü (fan, klima, trafik, klavye,
televizyon, kalabalık, geniş bant, 50 Hz uğultu) × SNR 5/15 dB × konuşma seviyesi −38/−28/−18 dBFS = senaryo başına 48
koşul, iki düzen (orijinal; ifadeler arasına 350 ms durak eklenmiş "duraklı"). Toplam 576 çalıştırma, her senaryoda
aynı girişler. Konuşma kaydı kullanılmadı/üretilmedi; yalnız açık veri.

Senaryolar: S1 AGC kapalı → RNNoise · **S2 AGC1 → RNNoise (mevcut zincir)** · S3 AGC2 → RNNoise · S4 AGC1+AGC2 → RNNoise ·
S5 RNNoise → AGC2 (varsayımsal; Android'de yerel değişiklik gerektirir) · **S6 AGC1 + WebRTC NS kHigh, RNNoise yok (mevcut
geri dönüş)**. Hepsinde HPF ve AEC3 açık.

Orijinal düzen, 48 koşul ortalaması (masaüstü, doğrulanmış):

| Senaryo | RNNoise girişi konuşma / sessizlik dBFS | Çıkış konuşma dBFS | Durak artığı dBFS | Konuşma−artık dB | İlk 1,5 s artık dBFS | Kırpma ppm | Tepe dBFS | eSTOI | LSD dB | Seviye yayılımı dB |
|---|---|---|---|---|---|---|---|---|---|---|
| S1 AGC kapalı | −27.8 / −39.9 | −28.7 | −59.4 | 30.7 | −55.9 | 0.1 | −11.1 | 0.82 | 12.9 | 20.0 |
| **S2 AGC1 (mevcut)** | −21.7 / −33.9 | −22.7 | −51.8 | 29.1 | −49.1 | 0.2 | −6.4 | 0.81 | 10.9 | 16.7 |
| S3 AGC2 | −23.3 / −35.0 | −24.2 | −53.4 | 29.2 | **−43.5** | 0.7 | −5.3 | 0.82 | 11.5 | 10.1 |
| S4 AGC1+AGC2 | −19.8 / −31.0 | −20.9 | −49.0 | 28.1 | −38.1 | 1.6 | −3.2 | 0.81 | 10.5 | 12.1 |
| S5 RNNoise → AGC2 | −27.8 / −39.9 | −20.6 | −50.5 | 29.9 | −41.6 | **12.7** | −1.7 | 0.81 | 12.9 | 5.7 |
| **S6 geri dönüş (NS)** | — | −22.7 | −45.6 | 23.0 | −44.4 | 5.0 | −5.8 | 0.77 | 13.8 | 16.6 |

Duraklı düzen (pompalama ve kelime başı):

| Senaryo | AGC kazancı konuşma / durak dB | Kazanç oynaması p95−p5 dB | 10 ms kazanç değişimi std dB | Kelime başı göreli seviye dB |
|---|---|---|---|---|
| S1 | — | — | — | −9.7 |
| **S2** | 6.7 / 6.4 | 1.8 | 0.24 | −8.0 |
| S3 | 3.5 / 4.2 | 2.7 | 0.04 | −8.1 |
| S4 | 7.8 / 7.8 | 3.5 | 0.26 | −7.0 |
| S5 | 6.8 / 7.0 | 6.1 | 0.12 | −8.9 |
| S6 | — | — | — | −3.9 |

Ölçüt tanımları: durak artığı = iç duraklar + kuyruk (ilk 1,5 s hariç); "ilk 1,5 s artık" = başlangıç geçişi; LSD =
seviye normalize log-spektral uzaklık (doğallık vekili, düşük iyi); seviye yayılımı = −38 ve −18 dBFS girişlerin çıkış
konuşma seviyeleri farkı; kelime başı = ifade başındaki ilk 50 ms'nin sonraki 300 ms'ye göre seviyesi (temiz referansa
göre değil, mutlak; senaryolar arası karşılaştırma içindir).

**Bulgular (masaüstü, doğrulanmış):**
1. Mevcut AGC1, RNNoise girişinde konuşmayı +6.0 dB, sessizliği +6.1 dB yükseltir; çıkışta artık +7.6 dB, konuşma +6.0 dB
   → konuşma−artık farkı yalnız −1.6 dB. Eski "6,7 dB gürültü artışı" büyük ölçüde **seviye kazancıdır**, bastırma kaybı
   değildir. eSTOI farkı −0.01, kırpma ihmal edilebilir (0.2 ppm), pompalama düşük (p95−p5 1.8 dB), kelime başını
   kötüleştirmez (−8.0 dB, AGC kapalı −9.7 dB).
2. AGC'yi kapatmak (S1) en düşük mutlak artığı ve +1.6 dB konuşma−artık farkını verir, ancak sessiz konuşanın çıkışı
   −38.7 dBFS'te kalır (AGC1: −31.6) ve seviye yayılımı 20 dB'dir; LSD daha kötüdür. **AGC'yi kapatma kararı ölçümle
   desteklenmedi.**
3. AGC2 (S3) seviye tutarlılığını iyileştirir (yayılım 10.1 dB) ve konuşma−artık farkı AGC1 ile aynıdır; buna karşılık
   başlangıçta gürültüyü yükseltir (ilk 1,5 s artık −43.5 / AGC1 −49.1 dBFS), kırpma ve kazanç oynaması daha yüksektir,
   eSTOI farkı +0.01 (anlamlı değil). S4 her ölçütte S2'den kötü ya da eşit. S5 (RNNoise sonrası AGC2) en iyi seviye
   tutarlılığını verir ama kırpma 12.7 ppm, tepe −1.7 dBFS, kazanç oynaması 6.1 dB; ayrıca yerel değişiklik ister.
4. Geri dönüş zinciri (S6) RNNoise zincirlerinden belirgin düşük konuşma−artık farkı (23.0) ve eSTOI (0.77) verir, ama
   artığı sabittir (dalgalanma 4.8 dB) ve kelime başını daha az zayıflatır (−3.9 dB). RNNoise'un kelime başlarını
   daha çok bastırması (−8 dB civarı) dinleme testinde ayrıca kontrol edilmelidir.

**Karar:** Android'de mevcut AGC1 (kFixedDigital 3/9 + sınırlayıcı) korunur; **AGC2 için Android'e yerel müdahale
eklenmedi.** AGC2'nin tek belirgin üstünlüğü seviye tutarlılığıdır; bu, başlangıç gürültü artışı, daha yüksek kırpma ve
yerel değişiklik riskiyle birlikte belirgin fayda sayılmadı. Bu nedenle m150 AGC2 entegrasyon planı hazırlanmadı. Gerçek
cihaz dinleme testi sessiz konuşanlarda seviye sorunu gösterirse yeniden değerlendirilecek (ilk aday S3; başlangıç
artığı ve kırpma cihazda ölçülmeden açılmaz).

**Tahmini (doğrulanmamış çıkarım):** ARM NEON'da APM ve RNNoise eğilimlerinin aynı kalması beklenir (RNNoise NEON farkı
−49 dB, §6.2), ancak gerçek mikrofon seviyeleri, cihazın analog kazancı ve platform ses efektleri bu tablolardaki mutlak
değerleri değiştirir. Bu çalışmada Android'de hiçbir ayar değişmediği için CPU/pil etkisi yoktur.

### 6.5 Gerçek cihaz ölçüm kiti (HAZIR — cihazda ÇALIŞTIRILMADI)

USB/ADB ile bağlı gerçek telefonda tek komut (emülatörü reddeder; cihaz yoksa `BLOKE` yazıp 2 ile çıkar, rapor üretmez):

```
tools/device_measure.sh                       # 120 s RNNoise kapalı + 900 s RNNoise açık oda, 5 s örnekleme
tools/device_measure.sh --rate 48000          # ADM'yi 48 kHz'e zorlar (48 kHz yol doğrulaması)
tools/device_measure.sh --routes              # hoparlör / kablolu / Bluetooth için 90'ar s yönlendirmeli bölüm
```

Yerel LiveKit sunucusunu (docker, yalnız loopback, `adb reverse`) başlatır, cihaz ABI'si için sonda APK'sını derler,
süreç CPU'su (`/proc/<pid>/stat`), RSS, pil seviyesi/sıcaklığı/akımı, termal durum, `dumpsys meminfo/thermalservice`,
`batterystats` ve sonda günlüğünü toplar; `device_report.py` `report.md` + `summary.json` üretir. Rapor başlığı
GERÇEK CİHAZ / EMÜLATÖR / SENTETİK etiketini taşır. Ses kaydedilmez. Uçtan uca (ağızdan kulağa) gecikme ve dinleme
kalitesi bu kitle ölçülmez; USB şarjı açıkken pil akımı gerçek tüketimi göstermez (rapor uyarır).

### 6.6 Kör dinleme testi kiti (HAZIR — dinleyiciyle YAPILMADI)

`tools/agc_study/make_listening_kit.py` aynı açık veri ve aynı gerçek APM aracıyla 6 madde × 6 körleştirilmiş örnek
üretir (temiz referans, işlenmemiş, S1, S2 mevcut, S3 AGC2, S6 geri dönüş; fan/kalabalık/klavye/trafik SNR 5 dB, sessiz
konuşan −38 dBFS, duraklı düzen). Örnekler aynı etkin konuşma seviyesine (−26 dBFS) getirilir, madde başına ortak
kısma ile tepe ≤ −1 dBFS. Dinleyici çevrimdışı `index.html`'de P.835 benzeri üç ölçek (konuşma, arka plan, genel; 1–5)
ve "kelime/hece kaybı" işareti verir; puanlar yalnız JSON olarak indirilir. `score_listening.py ANAHTAR_key.json
dinleme_*.json` senaryo başına ortalama ve %95 GA verir; dinleyici dosyası yoksa çalışmaz, 8'den az dinleyicide uyarır.
Kullanıcı konuşması kullanılmaz ve kaydedilmez. **Henüz hiçbir dinleyiciyle yapılmadı; öznel kalite sonucu yoktur.**

## 7. Model ve kaynak paketleme

Ayrıntılar: `MODEL_PROVENANCE.md`. Özet: RNNoise 0.2 (BSD-3), Debian `rnnoise_0.2+ds-1` kaynak paketi (SHA-256
doğrulamalı), upstream `372f7b4` yaması, kendi `0002` yamamız (`rnnoise_model_from_buffer` başlatılmamış `file`
alanı → kapatırken çökme; emülatörde bulundu, masaüstünde yeniden üretildi, gerileme testi + valgrind), `VENDORED_SHA256SUMS`; model dosyaları kaynaktan **birebir** yeniden
üretilebilir (`tools/make_model_blobs.sh`, CI'da her çalıştırmada). Çalışma anında SHA-256 + `rnnoise_create` +
`tv_selftest`; bozuk model kancaya takılmaz.

## 7b. Emülatör sondası sonucu (CI çalıştırması 47537428703, commit 7815a66) — EMÜLATÖR, cihaz değil

Ortam: Android 14 (API 34) x86_64 emülatör, yerel LiveKit sunucusu v1.13.11, release sonda APK'sı
(`example/`, livekit_client 2.14.0 + flutter_webrtc 1.6.3). Sonuç: **PASS, 16/16 denetim**.

| Gözlem | Değer |
|---|---|
| Bağlantıdan önce ses işleme denetleyicisi | yok (`controller:false`); bağlantıdan sonra var — flutter_webrtc fabrikası LiveKit bağlanınca kurulur |
| Mikrofon yayınından önce / sonra kancaya gelen çerçeve | 0 / 285 (3 s) → kancayı LiveKit'in WebRTC motoru çağırıyor |
| Kancanın gördüğü biçim (emülatör) | **16 kHz, mono**, 160 örnek (yeniden örnekleme yolu çalıştı); biçim dışı çerçeve 0 |
| Başlangıç APM durumu | NS / AEC / AGC / HPF: yazılım, açık (emülatörde donanım efekti yok) |
| RNNoise açıkken | NS `disabled` (yazılım+donanım kapalı); AEC ve AGC `software` — değişmedi |
| 20 s işlem | 2000 çerçevenin 2000'i işlendi; ortalama 391 µs, en uzun 4682 µs; bütçe aşımı 0; NaN 0 (**emülatör süresi**) |
| Mikrofon kapat/aç | RNNoise aktif, NS kapalı kaldı |
| 5 aç/kapat döngüsü | 5/5 — kapalıda NS `software`, açıkta `disabled` |
| Kapatma | NS ilk hâline döndü |
| Süre bütçesi aşımı (1 µs bütçe) | `fallback/deadline`; NS geri açıldı; motor kancadan çıkarıldı |

Bu sonda sırasında bulunan iki hata düzeltildi: RNNoise `rnnoise_model_from_buffer` başlatılmamış alan → motor
kapatılırken süreç ölümü (yama 0002) ve denetim yollarında `stats`↔`destroy` yarışı (VoiceEngine kilidi).

## 7c. Emülatör 48 kHz + uzun süreli oda koşusu (CI çalıştırması 47546710129, commit 2a7dc2e) — EMÜLATÖR, cihaz değil

İkinci sonda APK'sı `PROBE_RATE=48000` (flutter_webrtc `WebRTC.initialize(audioSampleRate: 48000)`) ve
`PROBE_SOAK_SEC=480` ile derlenir; varsayılan sonda koşusu (16 kHz yolu) ayrıca PASS verdi.

| Ölçüt | Sonuç |
|---|---|
| Kancanın gördüğü biçim | 48000 Hz, mono, 480 örnek (yeniden örnekleme yok) |
| 20 s başarım | 2001 çerçeve, hepsi işlendi; ort. 238 µs, en uzun 6273 µs / 10 ms; aşım 0 |
| 480 s oda | 48 005 / 48 005 çerçeve işlendi; aşım 0; NaN/Inf 0; biçim dışı 0; durum sürekli `active`, geri dönüş yok |
| RSS | ısınma sonrası 188 084 kB → son 190 540 kB (artış 2.4 MB; en çok 192 516 kB; JIT/GC dahil) |
| Diğer kontroller | NS kapalı / AEC ve AGC değişmedi, mikrofon kapat-aç, 5 aç/kapat döngüsü, bütçe aşımında geri dönüş: hepsi geçti |
| Sonuç | **PASS (EMÜLATÖR)** |

Sınırlar: x86_64 emülatör, sanal mikrofon, donanım ses efekti yok; süreler telefon başarımı değildir. Gerçek
mikrofonun 48 kHz yolu, Bluetooth (genelde 16 kHz) ve kablolu kulaklık yolları cihazda doğrulanmadı (§6.5 kiti).
CI notları: aynı işte derlenen iki APK farklı imzalı olduğundan sonda kurulmadan önce kaldırılır; bir koşuda sonda,
emülatör açılışından hemen sonra LiveKit'in ağ denetiminde ("no internet connection") düştü — betik artık etkin ağı
bekler (bu koşuda ağ ilk denemede hazırdı; düşmenin kesin nedeni zamanlama olarak doğrulanmadı).

## 8. iOS (yalnız kaynak araştırması — UYGULANMADI)

- flutter_webrtc 1.6.3 iOS'ta da yakalama-sonrası kanca vardır: `AudioManager.sharedInstance.capturePostProcessingAdapter`
  (`common/darwin/Classes/AudioManager.m`), `RTCDefaultAudioProcessingModule.capturePostProcessingDelegate`;
  işlemciler `ExternalAudioProcessingDelegate` (`audioProcessingInitializeWithSampleRate:channels:`,
  `audioProcessingProcess:(RTCAudioBuffer*)`) ile eklenir; liste `os_unfair_lock` ile korunur.
- Aynı C çekirdeği (`tv_engine`) kullanılabilir; ancak iOS'ta NS çoğunlukla Apple VoiceProcessingIO (donanım) üzerinden
  çalışır ve LiveKit iOS'un NS kapatma yolu ayrıca doğrulanmalıdır.
- macOS/Xcode ve iOS cihaz olmadığı için derleme, test ve entegrasyon **yapılmadı**; uygulamada iOS'ta özellik kapalıdır
  (`Denoiser.supported` yalnız Android).

## 9. Doğrulanmamış olanlar (açıkça)

- **Gerçek Android cihaz testi yapılmadı.** Bluetooth/kulaklık/hoparlör geçişi, arka plan, uzun kullanım, zayıf cihaz,
  ısı/pil, gerçek CPU/RAM ve uçtan uca gecikme ölçülmedi.
- Emülatör sondası kancanın LiveKit tarafından çağrıldığını, NS geçişini ve geri dönüşü emülatörde gösterir; emülatör
  ses donanımı/HW NS gerçek cihazdakiyle aynı değildir.
- Masaüstü APM 0.3.1 ile yapılan zincir ölçümü (§6.1) m150 ile birebir aynı değildir; AGC parametreleri o araçta uygulanmamıştı.
- §6.4 AGC çalışması m150 damgalı gerçek APM kodu ile ama **masaüstü x86**'da yapıldı; ARM NEON, gerçek mikrofon ve
  platform ses efektleri içermez. Android cihaz sonucu değildir.
- §6.5 cihaz kiti hazırdır ama gerçek cihazda **çalıştırılmadı** (cihaz bağlı değil).
- Dinleme (öznel) testi yapılmadı (kit hazır, §6.6); eSTOI ve LSD tek başına kalite kanıtı değildir.
