# TR Live v2.171.0 — Yapay zekâ ses motoru ve 3D uzamsal ses: teslim raporu

> **v2.171.1 düzeltme notu.** Bu raporun üç noktası denetimde yanlış ya da eksik bulundu ve düzeltildi; güncel değerler
> `docs/SES_MOTORU_DENETIM_2_171_1.md` içindedir: (1) §8.1 "Gürültü azaltma" sütunu konuşmalı kaydın aralarından değil,
> gürültünün tek başına işlenmesinden ölçülmüştü (ör. fan −61.8 dB; konuşma aralarında gerçek değer −49.3 dB);
> (2) "Konuşma düzeyi" sütunu kaldırılan gürültüyü de konuşma kaybı gibi sayıyordu (pembe 0 dB: −6.4 dB; konuşmanın kendi
> kaybı −2.5 dB); (3) "telefonun yerleşik NS'si kapalı" yalnız WebRTC'nin görebildiği efekt için geçerlidir, üreticinin
> ses katmanının (HAL) uyguladığı işleme uygulamaya görünmez.

Bu rapor yalnız **çalıştırılmış testlere ve kaynak koduna** dayanır. Gerçek telefonda hiçbir ölçüm yapılmadı; bu yüzden
hiçbir özellik "CİHAZDA DOĞRULANDI" (DEVICE VERIFIED) olarak işaretlenmedi. Masaüstü ve emülatör sonuçları telefon sonucu
yerine geçmez.

Ayrıntılı eski kanıtlar (WebRTC m150 kancası, PCM biçimi, AGC çalışması, emülatör sondası):
`mobile/yerel/trlive_voice/docs/ENTEGRASYON_KAPILARI.md`. Model kaynağı ve lisans: `mobile/yerel/trlive_voice/MODEL_PROVENANCE.md`.

## 1. Durum tablosu

| Özellik | Durum | Açıklama |
|---|---|---|
| A. Gürültü engelleme tek anahtar (AÇIK/KAPALI), kalıcı, mikrofonu yeniden başlatmadan geçiş | **UYGULANDI · TEST EDİLDİ · CİHAZDA DOĞRULANMADI** | Android. Flutter birim testleri + emülatör sondası (önceki sürümler). |
| A. KAPALI iken gizli ikinci NS yok (WebRTC NS + telefonun yerleşik NS'si kapalı, AEC/AGC açık) | **UYGULANDI · TEST EDİLDİ · CİHAZDA DOĞRULANMADI** | Yerleşik NS'nin gerçekten kapandığı telefonda ölçülmedi (bazı üreticiler HAL düzeyinde zorla açık tutar — §10). |
| B. Akıllı müzik koruma (sahne sınıflandırıcı + RNNoise kazanç alt sınırı) | **UYGULANDI · TEST EDİLDİ · CİHAZDA DOĞRULANMADI** | Sunucu bayrağı `trlive_smart_music_preservation` **KAPALI, %0**. |
| B. 6 dB otomatik kısma (ducking) yok | **DOĞRULANDI (kod + test)** | Kodda müzik düzeyini otomatik değiştiren yol yok (§5.3). |
| C. 3D uzamsal ses (koltuk konumu, kulaklar arası gecikme/düzey farkı, ön/arka, mesafe) | **UYGULANDI · TEST EDİLDİ · CİHAZDA DOĞRULANMADI** | Yalnız Android, yalnız **kablolu/USB kulaklık**. Sunucu bayrağı `trlive_spatial_audio` **KAPALI, %0** + kullanıcı anahtarı (varsayılan kapalı). |
| C. Hoparlör / Bluetooth'ta uzamsal ses | **BİLEREK YOK** | Gerekçe §6.4 (yankı giderme referansı). Bu yollarda ses standart WebRTC çalmasıyla sürer. |
| iOS (A, B, C) | **ENGELLİ (BLOCKED)** | macOS/Xcode ve iPhone yok; iOS'ta özellikler kapalı, mevcut davranış sürer (§9). |
| Gerçek cihazda CPU / RAM / pil / ısı / uçtan uca gecikme | **ÖLÇÜLMEDİ** | Cihaz test listesi §11. |

## 2. Modüller (yönergedeki adlar → gerçek dosyalar)

Yönergedeki sınıf adları yeni bir katman olarak yazılmadı; var olan ve çalışan `trlive_voice` eklentisi genişletildi
("mevcut modülleri yeniden yazma" kuralı).

| Yönergedeki ad | Gerçek karşılığı |
|---|---|
| TRLAudioEngine | `native/tv_engine.c` (C çekirdeği), `android/.../VoiceEngine.java` (JNI), `mobile/lib/services/denoiser.dart` (uygulama tarafı yaşam döngüsü), `AiNoiseController` (`lib/trlive_voice.dart`, geri dönüş denetleyicisi) |
| TRLNoiseSuppressor | RNNoise 0.2 (`native/rnnoise/`, BSD-3) — WebRTC'nin mikrofon "işleme sonrası" kancasında |
| TRLAudioSceneClassifier | `native/tv_scene.c` / `tv_scene.h` (sezgisel, model yok) |
| TRLMusicPreservation | `tv_scene` alt sınır kararı + RNNoise yaması `0003-trlive-gain-floor-mean-gain.patch` + `Denoiser._syncMusic` |
| TRLSpatialAudioEngine | `native/tv_spatial.c` / `tv_spatial.h` |
| TRLAudioRenderer | `android/.../SpatialPlayer.java` (iz kancaları + kendi stereo Android çıkışı) |
| TRLAudioMetrics | `tv_stats` (18 alan) ve `tv_sp_stats` (11 alan) → Dart `VoiceEngineStats`, `SpatialStatus` |

Hata durumunda her modül **LiveKit'in standart ses yoluna** döner (§7). Yeni bir RTC sağlayıcısı, ikinci bir
PeerConnection, ikinci bir mikrofon yakalama ya da ikinci bir yankı giderici yoktur. Agora/Zego kodu, modeli ya da SDK'sı
kullanılmadı.

## 3. Ses akışı ve tam işleme sırası (Android)

### 3.1 Mikrofon → karşı taraf (uplink)

```
Mikrofon (Android AudioRecord, VOICE_COMMUNICATION)
  └─ [telefonun yerleşik efektleri: AEC / NS / AGC — NS'yi setPlatformNs açar/kapatır]
      └─ WebRTC APM (m150), ProcessCaptureStream:
           HPF → (bölme) → AGC1 analiz → NS analiz → AEC3 (uzak uç referansıyla) → NS* → AGC1 → birleştirme
           → 48 kHz tam bant kopya → AGC2 → post_filter
           → capture_post_processor = TR Live motoru:
                RNNoise 0.2 (10 ms / 480 örnek, yerinde)
                + sahne sınıflandırıcı (aynı kare, yalnız müzik koruma açıksa kazanç alt sınırı)
      └─ Opus kodlayıcı → LiveKit SFU
  * WebRTC NS: yalnız gürültü engelleme AÇIK ama yapay zekâ çalışamıyorsa (yedek). Yapay zekâ etkinken ve KAPALI'da kapalı.
```

Kaynak: `ENTEGRASYON_KAPILARI.md` §3 (WebRTC `audio_processing_impl.cc` `ProcessCaptureStreamLocked`). Sonuçları:
AEC3 RNNoise'tan **önce** çalışır ve uzak uç referansını alır; RNNoise yankı giderme yolunu bozmaz. Kanca yalnız yakalama
yolundadır; karşı tarafın sesi ve oda müziği RNNoise'tan geçmez.

### 3.2 Karşı taraf → hoparlör/kulaklık (downlink)

```
LiveKit SFU → Opus çözücü → NetEq → (katılımcı başına) ChannelReceive
   ├─ AudioTrackSink kancası (çıkış kazancından ÖNCE beslenir)  ── yalnız uzamsal ses devredeyse ──┐
   └─ çıkış kazancı (AudioTrack.setVolume) → WebRTC karıştırıcı → render APM (AEC referansı) → playout
                                                                                                  │
   Uzamsal ses devredeyse: WebRTC çıkış kazancı 0 (aynı kişi iki kez duyulmaz)                     ▼
   tv_spatial (kaynak başına kilitsiz halka → ITD + baş gölgesi + arka raf + mesafe) → stereo
   → SpatialPlayer çıkışı (Android AudioTrack, USAGE_VOICE_COMMUNICATION, 48 kHz stereo, "trlive-spatial" iş parçacığı)
```

- Kanca WebRTC m150'de çıkış kazancından önce beslenir (`ChannelReceive::GetAudioFrameWithInfo`): kazanç 0 iken kanca
  veriyi almaya devam eder; böylece **çift çalma olmaz** (JNI testi §8.4: "iki izin WebRTC kazancı 0", "her ize tek kanca").
- `removeSink` WebRTC'de `sink_lock` altında çalışır: döndükten sonra kanca bir daha çağrılmaz; yerel tutamaç ondan sonra
  serbest bırakılır.
- **İşlenmiş 3D ses hiçbir yoldan uplink'e gitmez:** uzamsal çıktı yalnız kendi Android çıkışına yazılır; mikrofon yakalama
  yoluna, LiveKit'e ya da sunucuya bağlantısı yoktur. Kulaklıkta hoparlör olmadığı için mikrofona akustik sızıntı da yoktur.

### 3.3 Oda müziği

Müzik çalar `just_audio` ile medya yolundan çalar (mevcut sistem, değişmedi). Müzik ne RNNoise'tan ne uzamsal motordan
geçer (müzik **uzamsallaştırılmaz**). Müzik düzeyine otomatik dokunan kod yoktur (§5.3).

## 4. Gürültü engelleme (Modül A)

### 4.1 Model karşılaştırması ve seçim

Ölçüm: masaüstü x86_64, tek iş parçacığı, aynı temiz konuşma (LibriSpeech, CC BY 4.0) + 13 gürültü türü, aynı SNR ve
tohum (V2 çalışması, 2026-12-05; araçlar `tools/agc_study/`). Telefon ölçümü **değildir**.

| Ölçüt | RNNoise 0.2 (seçilen) | DeepFilterNet3 | WebRTC APM NS (high) |
|---|---|---|---|
| eSTOI, SNR 5 dB (13 gürültü ort.; işlenmemiş 0.745) | **0.790** | 0.744 (sınırsız) / 0.777 (12 dB sınırlı) | 0.745 |
| eSTOI, SNR 0 dB (işlenmemiş 0.648) | **0.702** | 0.685 / 0.691 | 0.652 |
| SI-SDR, SNR 5 dB | 7.07 dB | **9.37 dB** / 9.19 dB | −4.30 dB (16 kHz yolu, yeniden örnekleme dahil) |
| Sessizlikte artık gürültü | −46.8 dBFS | −52.2 / −36.5 dBFS | −36.8 dBFS |
| Algoritmik gecikme | **20 ms** (960 örnek; ölçüldü) | ≈40 ms (yapılandırmadan: 960 pencere + 2×480 ileri bakış; burada ölçülmedi) | ≈7 ms (ölçülen hizalama) |
| İşlem süresi (x86, 10 ms başına) | ~300–440 µs (§8.1) | RTF 0.037 (PyTorch, x86) — mobil çalışma zamanı ölçülmedi | RTF 0.002 |
| Model boyutu | 5.5 MB (default) / 2.8 MB (little) | ~8 MB (ONNX arşivi) + ONNX Runtime veya Rust `libDF`/tract çalışma zamanı | yok (WebRTC içinde) |
| Android ARM64 | **Var** (C, NEON; aarch64 doğruluğu x86 ile aynı, §6.2 kapılar belgesi) | Rust/ONNX derlemesi gerekir — bu projede derlenmedi | Var |
| iOS | C kodu taşınabilir (derlenmedi, §9) | Derlenmedi | Var |
| Örnekleme hızı | 48 kHz (16/32 kHz için motor içi yeniden örnekleme) | 48 kHz | 8–48 kHz |
| Kanal | mono (WebRTC kancası zaten yalnız ilk kanalı verir) | mono | mono/çok kanal |
| Lisans | BSD-3-Clause (kod + ağırlıklar) | MIT / Apache-2.0 (kod); ağırlıklar aynı depoda | BSD-3-Clause |
| Yeni bağımlılık | **Yok** (zaten projede) | ONNX Runtime ya da Rust `libDF`/tract çalışma zamanı (APK'ya ek boyut; ölçülmedi) | Yok |

Karar: **RNNoise 0.2 korundu.** DeepFilterNet3 SI-SDR'de daha iyi, ancak anlaşılırlıkta (eSTOI) daha iyi değil, gecikmesi
yaklaşık iki kat, mobil çalışma zamanı ve boyutu belirgin biçimde büyük ve telefonda hiç ölçülmedi. "Modelin uygun olduğu
kanıtlanmadan yeni bağımlılık ekleme" kuralı gereği eklenmedi. Gerçek cihaz ölçümü yapılırsa yeniden değerlendirilebilir.

### 4.2 Anahtar davranışı

| Durum | Yapay zekâ (RNNoise) | WebRTC NS | Telefonun yerleşik NS'si | AEC | AGC |
|---|---|---|---|---|---|
| **AÇIK**, yapay zekâ doğrulandı | açık (+ sahne analizi) | **kapalı** | **kapatılır\*** | açık | açık |
| AÇIK, yapay zekâ çalışamıyor (yükleme/doğrulama hatası, cihaz yetişemedi) | kapalı | açık (yedek) | WebRTC'nin seçimi | açık | açık |
| **KAPALI** | kapalı | **kapalı** | **kapatılır\*** | açık | açık |

\* Yalnız WebRTC'nin görebildiği NoiseSuppressor efekti. Üreticinin ses katmanının (HAL) kendiliğinden uyguladığı işleme
uygulamaya görünmez ve kapatılamaz; "telefonda hiçbir NS yok" garanti edilmez (v2.171.1 denetimi).

- Tek gürültü bastırıcı ilkesi: iki NS hiçbir durumda üst üste çalışmaz (ölçümle de kötü: kapılar belgesi §6.1 "G").
- Kalıcılık: tercih `SharedPreferences` (`audio_profile`); oda değişse ve uygulama kapanıp açılsa da korunur. Eski 3 kademeli
  ayardan geçiş: `strong` ve `balanced` → AÇIK, `light` → KAPALI; eski `noise_cancel` anahtarı da okunur.
- Geçiş mikrofonu yeniden başlatmaz: Android'de yalnız APM ayarı ve motor durumu değişir (`_setNoiseSuppression` →
  `Denoiser.profileChanged` + `applyNow`; `restartTrack` çağrılmaz). Motor açılırken önce geçirgen takılır, kancadan gerçek
  ses geçtiği görülmeden WebRTC NS kapatılmaz; bu sırada ses kesilmez (önceki sürümlerde emülatörde doğrulandı).
- Arayüz: oda ayarlarında tek satır "Gürültü engelleme: AÇIK/KAPALI" (8 dil). Ekran tasarımı değişmedi; yalnız eski üç
  kademeli seçici bu anahtarla değişti.
- Canlı kullanıcılar: Android'de RNNoise önceki sürümlerden beri varsayılan açıktır (yeni değil). Bu sürümde **yeni** olan iki özellik (müzik
  koruma ve uzamsal ses) sunucu bayrağıyla **kapalı** gelir.

## 5. Akıllı müzik koruma (Modül B)

### 5.1 Ne yapar

Yerel sahne sınıflandırıcı (`tv_scene.c`, 10 ms karede, 2048 noktalı FFT): **sessizlik, konuşma, müzik, gürültü, ani ses
(darbe), karma**. Özellikler: tonal tepe kalıcılığı, faz ilerlemesi tutarlılığı, nota "doğumu" sayısı, uzun süreli
spektral taban, enerji geçmişi, RNNoise ses etkinliği olasılığı. Karar müzik/karma ise RNNoise'un 32 bant kazancına alt
sınır konur (`TV_FLOOR_MUSIC 0.50`, `TV_FLOOR_MIXED 0.32`; yumuşak geçişli). Alt sınır 0 iken RNNoise çıktısı yamadan
öncekiyle **bit düzeyinde aynıdır** (ctest `tv_scene`).

### 5.2 Ne yapmaz (açıkça)

- **Kaynak ayırma değildir.** Konuşma ile müzik aynı anda olduğunda müziği konuşmadan ayırıp ayrı işlemez; yalnız bastırmayı
  gevşetir. Bu nedenle müzik korunurken o bölümlerdeki arka plan gürültüsü de daha az bastırılır.
- Ağır bir model eklenmedi; sınıflandırıcı sezgiseldir ve yanlış karar verebilir (ölçülen oranlar §8.2).
- Oda müziği hoparlörden çalıyorsa (kulaklık yok) mikrofona sızan müzik **korunmaz** (`musicBleeds`): korunursa karşı tarafa
  yankı gibi geri döner. Bu durumda bastırma tam çalışır.

### 5.3 Otomatik kısma (ducking) yok — kanıt

- Müzik çaların düzeyini değiştiren tek yol kullanıcının kendi ses kaydırıcısıdır; konuşmaya/sahneye bağlı düzey değişimi
  yoktur. Daha önce kaldırılan −6 dB kısma geri getirilmedi (commit `e4e5fdd`; `mobile/test/music_level_test.dart`
  "konuşma müziği kısmaz" ve "müzik mikrofon işlemesine girmez" grupları aynen geçiyor). Parça başına sabit düzey dengelemesi
  (ölçülen parça yalnız kısılır, konuşmadan bağımsız) önceden vardı ve değişmedi.
- Müzik koruma yalnız **mikrofon** yolundaki RNNoise kazancını etkiler; çalar düzeyine, AGC'ye ya da karşı tarafın sesine
  dokunmaz (`denoiser_toggle_test.dart`: bayrak/sızıntı/kulaklık doğruluk tablosu).

## 6. 3D uzamsal ses (Modül C)

### 6.1 Geometri (koltuk düzenleri değişmedi)

`SpatialAudio.seatPositions` var olan `seatLayoutFor` düzenini (2, 5, 8, 9, 12, 15, 20 koltuk ve doğum günü teması; PK
sahnesinde `kPkSeatOrder`) kullanır: sahne genişliği 3.0 m, satır aralığı düzenden. Dinleyici kendi koltuğundadır; koltukta
değilse sahnenin 1.2 m önünde (seyirci). Yön `atan2(dx, −dy)` (0° = tam ön, ±90° = yan, ±180° = arka), mesafe
`1 + 0.35 × d`. Koltuk değişimi, abone olma/ayrılma ve susturma değişimi anında yeniden hesaplanır (500 ms yedek yoklama;
yalnız değişince yerel tarafa gönderilir).

### 6.2 İşleme (`tv_spatial.c`, model/veri kümesi yok — özgün kod)

- Kulaklar arası zaman farkı: Woodworth küresel baş modeli (baş yarıçapı 8.75 cm; 90°'de ~0.67 ms = 32 örnek).
- Baş gölgesi: Brown–Duda birinci dereceden raf süzgeci (yüksek frekansta uzak kulak zayıflar). Ölçülen: 4 kHz'te ILD 14.1 dB,
  500 Hz'te 2.1 dB (fiziksel olarak beklenen frekans bağımlılığı).
- Ön/arka: arka yarı düzlemde yüksek frekans rafı (kulak kepçesi gölgesinin yaklaşımı).
- Mesafe: `clamp(1/max(d,1), 0.3, 1)` kazanç + hava soğurması (alçak geçiren).
- Kip: BINAURAL (kulaklık), STEREO (yedek: yalnız düzey farkı, gecikme yok), BYPASS.
- Sınırlayıcı: 20 kaynakta sert kırpma yok (yumuşak doyum).
- **Sınır:** ölçülmüş HRTF (SOFA) değil, parametrik modeldir; yükseklik algısı yoktur ve kişiye göre ön/arka karışabilir.

### 6.3 Gerçek zaman kuralları

- WebRTC kancası (`onData`) yalnız `nativeSpPush` çağırır: Java nesnesi oluşturmaz, kilit almaz, log yazmaz; C tarafında
  kaynak başına tek üretici/tek tüketici kilitsiz halka (atomik indeksler).
- Çıkış iş parçacığı (`trlive-spatial`, URGENT_AUDIO): 10 ms blok üretir, `AudioTrack.write` ile bekler; bellek ayırmaz.
- Tüm denetim (takma, sökme, rota) ana iş parçacığında; bellek yalnız oluşturmada ayrılır.
- RNNoise kancası (`tv_process`) da bellek ayırmaz; tamponlar `tv_create`'te ayrılır.

### 6.4 Rota politikası ve gerekçesi

- **Yalnız kablolu/USB kulaklık** (WIRED_HEADSET, WIRED_HEADPHONES, USB_HEADSET, USB_DEVICE). Hoparlör, kulaklık ahizesi ve
  Bluetooth'ta (SCO/A2DP/BLE/işitme cihazı) devreye **girmez**; ses standart WebRTC çalmasıyla sürer.
- Gerekçe: uzamsal çıktı WebRTC'nin çalma yolunun dışında olduğu için **AEC3'ün uzak uç referansında yer almaz**. Hoparlörde bu,
  karşı tarafa yankı demektir. Kulaklıkta akustik geri besleme olmadığından güvenlidir. Bluetooth'ta ek gecikme ve SCO'nun
  mono/16 kHz yolu nedeniyle ayrıca dışarıda bırakıldı.
- Kulaklık çıkarılınca (cihaz geri çağrısı + 1 s yoklama) anında WebRTC çıkışına dönülür.

### 6.5 Açılış koşulları

Tümü gerekir: Android; derleme anahtarı `TRLIVE_SPATIAL_AUDIO` (varsayılan açık); sunucu bayrağı `trlive_spatial_audio`
(migration 143 ile **kapalı, %0**); kullanıcının oda ayarındaki "3D ses (kulaklık)" anahtarı (varsayılan **kapalı**); sesli oda
(görüntülü odada ve telefon görüşmesi sırasında devre dışı); kablolu/USB kulaklık.

## 7. Geri dönüş ve temizlik

| Olay | Davranış |
|---|---|
| RNNoise model/doğrulama/biçim/süre bütçesi hatası | RNNoise bırakılır, WebRTC NS geri açılır, mikrofon kesilmez (`AiNoiseController`, birim testli) |
| Uzamsal: iz bulunamadı / iz bırakılmış | O kaynak atlanır (`track_missing`), istisna sızmaz, yeniden denenir |
| Uzamsal: Android çıkışı açılamadı / yazma hatası | Tüm izler WebRTC çıkışına döner (kazanç 1, kanca sökülür), anahtar kapatılıp açılana kadar yeniden denenmez |
| Rota hoparlöre/Bluetooth'a döndü | Uzamsal devreden çıkar, WebRTC çıkışı sürer |
| Odadan çıkış / eklenti kapanışı | `SpatialAudio.unbind` + `shutdown`: tüm kancalar sökülür, kazançlar 1, çıkış durdurulur, yerel bellek bırakılır |
| İş parçacığı 1 s içinde durmazsa | Yerel tutamaç bilerek bırakılmaz (çökme yerine küçük sızıntı tercih edildi) |

## 8. Ölçümler (masaüstü x86_64; telefon değildir)

Ham sonuç: `mobile/yerel/trlive_voice/tools/audio_eval/sonuclar/olcum_v2.171.0.json` (`eval_audio.py`; aynı kayıt üç koşulda
işlenir: KAPALI / AI / AI+MK). PESQ **kullanılmadı** (ITU-T P.862 başvuru kodunun lisansı doğrulanmadı).

### 8.1 Gürültü engelleme: aynı kayıt, KAPALI ve AÇIK

| Senaryo | SI-SDR KAPALI → AÇIK | STOI KAPALI → AÇIK | eSTOI KAPALI → AÇIK | Yalnız-gürültü bastırma (sohbet değeri DEĞİL) | Konuşma bölgesi düzey farkı (gürültü dahil) | Kare süresi P95 |
|---|---|---|---|---|---|---|
| Fan/klima, 5 dB | 0.36 → **6.33** | 0.832 → 0.865 | 0.608 → 0.714 | −61.8 dB | −3.6 dB | 396 µs |
| Vızıltı + fan ıslığı, 10 dB | 5.40 → 7.08 | 0.871 → 0.860 | 0.691 → 0.700 | −25.2 dB | −2.5 dB | 394 µs |
| Pembe gürültü, 0 dB | −4.59 → **5.23** | 0.642 → 0.719 | 0.350 → 0.494 | −50.6 dB | −6.4 dB | 370 µs |
| Kalabalık uğultusu, 10 dB | 5.47 → 6.15 | 0.793 → 0.787 | 0.577 → 0.605 | −3.7 dB | −1.9 dB | 410 µs |
| Klavye, 10 dB | 5.37 → **10.68** | 0.829 → 0.901 | 0.806 → 0.857 | −21.5 dB | −1.2 dB | 382 µs |
| Kapı çarpması, 5 dB | 0.47 → 7.51 | 0.962 → 0.959 | 0.947 → 0.937 | −26.7 dB | −2.2 dB | 337 µs |
| Arka planda müzik, 10 dB | 5.41 → 7.24 | 0.917 → 0.930 | 0.803 → 0.838 | −7.8 dB | −1.1 dB | 395 µs |
| Sessiz oda, 30 dB | 25.37 → 12.48 | 0.995 → 0.992 | 0.976 → 0.973 | −42.1 dB | −0.2 dB | 400 µs |

Okuma: gürültülü odalarda belirgin iyileşme; **kalabalık/arka konuşma** RNNoise'un zayıf olduğu türdür (konuşmayı gürültüden
ayıramaz). Çok sessiz odada SI-SDR düşer (işlem artefaktı; STOI değişmez) — kullanıcı bu durumda KAPALI'yı seçebilir.
Algoritmik gecikme **20 ms** (RNNoise 0.2, 960 örnek; yönergedeki "<20 ms" hedefinin tam sınırında, altında değil).
Kare süresi ortalama ~300–440 µs, P95 337–478 µs, en uzun 1–6 ms (masaüstü; telefon ARM çekirdeğinde daha uzun olacaktır).

### 8.2 Müzik koruma (bayrak açıkken; yalnız müzik kayıtları)

| Kayıt | SI-SDR: AI → AI+MK | Düzey kaybı: AI → AI+MK |
|---|---|---|
| Yalnız müzik | −3.81 → **−0.71 dB** | −8.2 → −6.8 dB |
| Müzik + fan, 15 dB | −3.13 → −1.28 dB | −8.0 → −7.0 dB |
| Müzik + pembe gürültü, 10 dB | −5.01 → −4.50 dB | −9.8 → −9.5 dB |

Konuşma senaryolarında müzik koruma sonucu değiştirmez (8 senaryonun 7'sinde AI ile aynı; "arka planda müzik"te 7.24 → 7.19).
Sınıflandırıcının konuşma kayıtlarında yanlış "müzik" kararı %0–5.3; temiz müzikte müzik %39.9 + karma %16.8, konuşma %39.4
(müzik koruma yalnız müzik/karma kararlarında devreye girer). Yani müzik kısmen korunur, tam değil — dürüst sonuç budur.

### 8.3 Uzamsal ses (C çekirdeği, ctest `tv_spatial`)

- 20 kaynak, 60 s: NaN/Inf yok, kopma/taşma yok, sert kırpma yok. Blok (10 ms) süresi **P50 104 µs, P95 123–126 µs, P99
  137–145 µs** (masaüstü).
- Yön/mesafe testleri: sağdaki kaynakta sol kulak 32 örnek (0.67 ms) gecikmeli; öndeki kaynakta gecikme ve düzey farkı yok;
  stereo kipinde gecikme yok; öndeki (30°) kaynak arkadakinden (150°) 3.1 dB daha parlak; 3 m'deki kaynak 1 m'dekinden
  −9.6 dB, en uzak kaynak bile en çok −10.5 dB (sohbet odasında kimse kaybolmaz).
- Gecikme: dolum eşiği 20 ms, sürekli durumda halka 10–30 ms (100 ms'yi aşarsa 30 ms'ye kırpılır) + Android çıkış arabelleği
  (en az 20 ms). Toplam uzamsal yol ek gecikmesi cihazda ölçülmedi.
- Bellek: kaynak başına ~33 KB halka, 24 kaynak için ~780 KB (sabit, oluşturmada ayrılır).

### 8.4 JNI + Android oynatıcı testi (`native/tests/jni/run.sh`, gerçek JNI, `-Xcheck:jni`)

Gerçek `libtrlive_voice.so` (masaüstü derlemesi) + gerçek `SpatialPlayer.java`/`VoiceEngine.java`; Android ve WebRTC sınıfları
test taslaklarıyla. 10 bölüm, **tümü geçti** (CI'da da çalışır):
hoparlör ve Bluetooth'ta devreye girmez · kablolu kulaklıkta devreye girer, WebRTC kazancı 0, ize tek kanca, çıkış stereo 48 kHz
görüşme kullanımı · 4 kHz ILD 14.1 dB · susturma sessiz · listeden çıkan kaynak WebRTC'ye döner · biçim dışı veri sayılır,
çökmez · kulaklık çıkınca anında geri döner, USB'de yeniden devreye girer · bırakılmış izde istisna sızmaz · çıkış yazma
hatasında WebRTC'ye döner ve engellenir · çıkış açılamazsa WebRTC sürer · 20 kaynak takılır, kapatınca hepsi geri verilir.

## 9. iOS

**ENGELLİ.** macOS/Xcode ve iOS cihaz bu ortamda yok. flutter_webrtc iOS'ta da yakalama sonrası kanca sunar
(`capturePostProcessingDelegate`) ve aynı C çekirdeği taşınabilir; ancak derlenmedi, test edilmedi. iOS'ta `Denoiser.supported`
ve `SpatialAudio.supported` yalnız Android'e açıktır: iOS kullanıcıları mevcut WebRTC/Apple ses işlemesiyle sürer, hiçbir
davranış değişmez.

## 10. Sınırlamalar (açıkça)

1. Hiçbir sonuç gerçek telefonda ölçülmedi (CPU, RAM, pil, ısı, uçtan uca gecikme, dropout).
2. RNNoise algoritmik gecikmesi 20 ms'dir; "<20 ms" hedefinin altında değildir.
3. Kalabalık/arka konuşma bastırması zayıftır (RNNoise insan sesini gürültüden ayırmaz).
4. Müzik koruma kaynak ayırma değildir; sınıflandırıcı sezgiseldir ve hatalı karar verebilir.
5. Bazı telefonlar yerleşik NS'yi HAL düzeyinde kapatmaya izin vermez; bu durumda KAPALI'da bile üretici NS'si çalışabilir
   (`platformAudio` yalnız WebRTC'nin gördüğü efekti raporlar, HAL işlemesini göremez; cihazda doğrulanmadı).
6. Uzamsal ses parametrik baş modelidir (SOFA HRTF değil); yükseklik yoktur.
7. Uzamsal ses yalnız kablolu/USB kulaklıkta çalışır (AEC referansı gerekçesi, §6.4).
8. Bazı cihazlarda `USAGE_VOICE_COMMUNICATION` stereo çıkışı mono'ya indirilebilir; o cihazda uzamsal etki duyulmaz (cihazda
   doğrulanmadı).
9. iOS uygulanmadı (§9).

## 11. Cihaz test listesi (yayından önce yapılmalı)

1. Gürültü engelleme AÇIK/KAPALI: konuşurken anahtarı değiştir → ses kesilmemeli, karşı taraf kopma duymamalı.
2. KAPALI'da fan/klima açıkken kayıt → gürültü duyulmalı (gizli NS yok); `platformAudio` çıktısında `ns.active=false`.
3. AÇIK'ta fan, klavye, trafik, kalabalık → bastırma; konuşma doğallığı (kör dinleme kiti: `tools/agc_study/make_listening_kit.py`).
4. Uygulamayı kapat-aç, oda değiştir → tercih korunmalı.
5. Hoparlörde oda müziği + konuşma → yankı olmamalı; müzik düzeyi hiç kendiliğinden değişmemeli.
6. Müzik koruma bayrağı açık, kulaklıkla şarkı söyleme → müzik daha az bastırılmalı; hoparlörde koruma devre dışı olmalı.
7. Uzamsal ses: bayrak + anahtar açık, kablolu kulaklık → solda/sağda oturan konuşmacı yönünden duyulmalı; aynı kişi iki kez
   duyulmamalı; koltuk değişince yön değişmeli; mikrofon kapanınca sessiz olmalı.
8. Kulaklık çıkar/tak, Bluetooth'a geç → anında normal sese dönmeli, ses kesilmemeli; hoparlörde yankı olmamalı.
9. 20 kişilik oda, 30 dk: CPU, RAM, pil, ısı, dropout (`spatialStats`: underruns/overflows/trims; `VoiceEngineStats`).
10. Zayıf cihazda süre bütçesi: `deadline` geri dönüşü olursa little model ve sonra WebRTC NS'ye düşmeli.

## 12. Bayraklar, açma ve geri alma

| Anahtar | Tür | Varsayılan |
|---|---|---|
| `TRLIVE_AI_NOISE_SUPPRESSION` | derleme (`--dart-define`) | açık (false: yapay zekâ hiç başlamaz, AÇIK = WebRTC NS) |
| `TRLIVE_SMART_MUSIC_PRESERVATION` | derleme | açık (false: sunucu bayrağından bağımsız kapalı) |
| `TRLIVE_SPATIAL_AUDIO` | derleme | açık (false: anahtar hiç görünmez) |
| `trlive_smart_music_preservation` | sunucu bayrağı (migration 143) | **kapalı, %0** |
| `trlive_spatial_audio` | sunucu bayrağı (migration 143) | **kapalı, %0** |

- Migration 143 yalnız iki bayrak satırı ekler (`ON CONFLICT DO NOTHING`; var olan satıra dokunmaz). Yerel PostgreSQL 16'da iki
  kez çalıştırıldı (idempotent) ve geri alma denendi. Canlı veritabanında **çalıştırılmadı**.
- Geri alma: `tools/sql/geri_al_143_audio_engine_flags.sql`. Kademeli açma yönetim panelinin bayrak ekranından (yüzde ile).
- Hiçbir ses kaydı ya da kişisel ses verisi loglanmaz; tanı yalnız sayaçlardır.

## 13. Testler ve CI

| Takım | Sonuç |
|---|---|
| Yerel C (ctest): `tv_engine`, `tv_engine_dirty_malloc`, `tv_scene`, `tv_scene_dirty_malloc`, `tv_spatial`, `tv_spatial_dirty_malloc` | 6/6 geçti |
| JNI + uzamsal oynatıcı (`native/tests/jni/run.sh`, `-Xcheck:jni`) | 10 bölüm, tümü geçti; 4 ardışık koşu kararlı |
| Eklenti Dart testleri (`trlive_voice`) | 31 geçti (28 → 31); `flutter analyze` sorunsuz |
| Uygulama Flutter testleri | 162 geçti (yeni: `denoiser_toggle_test` 4, `spatial_audio_test` 7; `audio_profile_test` güncellendi) |
| Uygulama `flutter analyze` | yeni uyarı yok (önceden var olan 335 bilgi düzeyi kullanım-dışı uyarı aynı) |
| Sunucu `node --test` | 712 test: 698 geçti, 0 kaldı, 14 atlandı (önceden de atlanan); `flag_cleanup` 7/7 |
| CI (GitHub Actions) | Mobile, Backend, Voice Engine (native + JNI + plugin + Android APK incelemesi + emülatör) — son sonuç teslim mesajında |

Hiçbir test silinmedi ya da atlanmaya alınmadı.

## 14. Değişen dosyalar ve bağımlılıklar

Yeni bağımlılık: **yok** (Dart, Gradle, npm, C). Var olan bağımlılık sürümleri değişmedi.

- Yerel C: `native/tv_scene.{c,h}` (yeni), `native/tv_spatial.{c,h}` (yeni), `native/tv_engine.{c,h}`, `native/CMakeLists.txt`,
  RNNoise yaması `0003` (+ `include/rnnoise.h`, `src/denoise.c`, `VENDORED_SHA256SUMS`).
- Android: `cpp/tv_jni.c`, `SpatialPlayer.java` (yeni), `TrliveVoicePlugin.java`, `VoiceEngine.java`.
- Dart köprüsü: `yerel/trlive_voice/lib/trlive_voice.dart`, `test/method_channel_test.dart`.
- Uygulama: `lib/services/audio_profile.dart`, `denoiser.dart`, `spatial_audio.dart` (yeni), `screens/room/room_admin.dart`,
  `room_livekit.dart`, `room_bars.dart`, `screens/room_screen.dart`, `l10n/*.dart` (8 dil); testler
  `test/audio_profile_test.dart`, `denoiser_toggle_test.dart` (yeni), `spatial_audio_test.dart` (yeni).
- Testler/araçlar: `native/tests/test_scene.c`, `test_spatial.c`, `tv_eval.c`, `native/tests/jni/**` (yeni),
  `tools/audio_eval/eval_audio.py` (yeni) + sonuç JSON, `tools/inspect_apk.py`, `.github/workflows/voice_engine.yml`.
- Sunucu: `backend/src/migrations/143_audio_engine_flags.sql`, `backend/test/flag_cleanup.test.js`,
  `tools/sql/geri_al_143_audio_engine_flags.sql`.

Commit'ler (her biri bağımsız geri alınabilir): `33d5d02` sahne sınıflandırıcı + alt sınır (C) · `a71bd26` uzamsal işleyici
(C) · `e53ffcd` eklenti köprüsü (müzik koruma, yerleşik NS) · `037cb62` tek anahtar · `af77efa` sunucu bayrakları ·
`fb92f58` uzamsal oynatıcı + JNI testi · `738d263` uygulama entegrasyonu · `889003a` P95 ölçümü · sürüm/rapor commit'i.
