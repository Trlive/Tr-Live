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
| Zincirdeki yeri | split → HPF → AGC1 analiz → NS analiz → **AEC3** → NS → AGC1 → merge → fullband kopya → AGC2 → post_filter → **capture_post_processor (RNNoise)** | `audio_processing_impl.cc` `ProcessCaptureStreamLocked` |
| Çağrılma koşulu | Yalnız yakalama çıktısı kullanılıyorken (`capture_output_used`) | aynı dosya |

Sonuçlar:
- AEC referansı ve AEC3 RNNoise'tan **önce** çalışır; RNNoise yankı giderici yolunu bozmaz.
- AGC1 (Android'de `kFixedDigital`) RNNoise'tan önce uygulanır; etkisi §6'da ölçüldü.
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

Sıra (iki NS'nin aynı anda kapalı ya da açık kalmaması için):
1. Motor kancaya **geçirgen** takılır (ses değişmez). Kancadan ≥30 çerçeve geçtiği görülmeden NS'ye dokunulmaz.
2. NS kapatılır; başarılı olmazsa RNNoise açılmaz ve NS yeniden istenir.
3. RNNoise açılır (10 ms çapraz geçiş).
Kapatma ve geri dönüş: RNNoise geçirgen → NS geri → kancadan çıkar.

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
- AGC (kancadan önce) artığı ~6.7 dB yükseltir (E'ye karşı D) — AGC ayrı ölçüldü; profil ayarı korunur.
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
- Masaüstü APM 0.3.1 ile yapılan zincir ölçümü m150 ile birebir aynı değildir.
- Dinleme (öznel) testi yapılmadı; eSTOI tek başına kalite kanıtı değildir.
