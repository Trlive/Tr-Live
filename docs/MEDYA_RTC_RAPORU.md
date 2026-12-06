# TR LIVE — RTC Medya Sistemi: Nihai Rapor (FAZ 1–5)

**Sürüm:** 2.163.7 · **Kapsam:** Flutter + LiveKit ses/görüntü altyapısı
**İlke:** Yalnızca güvenli ve doğrulanabilir geliştirmeler uygulandı; proje
baştan yazılmadı, Agora/Zego eklenmedi, ekonomi/sözleşme/panel/veritabanı iş
mantığına ve canlı sunucuya dokunulmadı.

## Durum anahtarı
- **GEÇTİ** — uygulandı ve doğrulandı (kaynak eşlemesi + birim test + CI analizi).
- **TEST EDİLEMEDİ** — uygulandı, ancak etkisi yalnızca gerçek cihaz/ağda ölçülebilir
  (bu konteynerde Dart/Flutter, Android/iOS SDK, cihaz, mikrofon yok).
- **KALDI** — denendi, uygulanmadı/çalışmadı.
- **UYGULANMADI** — bilinçli olarak yapılmadı (lisans/kaynak/donanım yok veya risk).

---

## Ortam gerçeği (neden bir kısmı "TEST EDİLEMEDİ")
Bu geliştirme konteynerinde **Dart/Flutter araç zinciri, Android/iOS SDK, fiziksel
cihaz, emülatör ve mikrofon yoktur.** Bu yüzden kod düzeyi doğrulama (SDK kaynak
eşlemesi + birim test + `flutter analyze`/derleme CI'da) yapıldı; sesin kulakta
nasıl duyulduğu, 1080p'de kare düşüşü, gerçek paket kaybı gibi **ölçümler cihaz
laboratuvarına** bırakıldı. Çalıştırılmamış hiçbir test "başarılı" gösterilmedi.

Tüm LiveKit sembolleri `livekit_client 2.14.0` (pub cache) kaynağına göre
doğrulandı: `AudioCaptureOptions`, `AudioProcessingMode`, `AudioManager.getAudioProcessingState`,
`VideoParametersPresets.h1080_169`, `restartTrack`, iz başına istatistik olayları
(`AudioSenderStatsEvent` / `VideoReceiverStatsEvent` …) ve alanları.

---

## FAZ 1 — Mevcut durumun sabitlenmesi (GEÇTİ)
- Kod tabanı dallandı (`ccr-80e047e0-r0c4op`); her faz **bağımsız commit**.
- Mevcut ses/görüntü davranışı çıkarıldı: tek `noiseCancel` anahtarı, 64/32 kbps
  Opus+DTX, kamera 540/720/360p, canlıda bit hızı yükseltme, simulcast+dynacast,
  bağlantı kalitesi uyarısı. Başlangıç noktası olarak belgelendi.
- **Geri alınabilirlik:** tüm FAZ 2 değişiklikleri eklemeli; varsayılanlar eski
  davranışı birebir korur (aşağıda).

## FAZ 2 — Güvenli geliştirmeler

### M1 · RTC getStats gözlem modülü — **GEÇTİ**
`mobile/lib/services/media_stats.dart` (yeni, yalnızca okuma). LiveKit'in iz
başına 2 sn'de bir yaydığı istatistik olaylarını dinler; yükleme bit hızı, RTT,
titreme, **paket kaybı %** (kümülatif sayaç farkından), kodek, çözünürlük, FPS,
kalite kısıtı (bant genişliği/CPU) ve indirme özeti üretir. Odaya
`attach`/`detach` ile bağlanır; **yayını/kodeği/ağı değiştirmez.**
- Doğrulama: SDK kaynak eşlemesi + `test/media_stats_test.dart` (sağlık eşikleri,
  özet biçimi). Gerçek değerlerin cihazda doğruluğu: **TEST EDİLEMEDİ**.

### M2 · Merkezi 3 ses profili (Hafif/Dengeli/Güçlü) — **GEÇTİ**
`mobile/lib/services/audio_profile.dart` (yeni). Tek anahtar yerine üç kademe:
- **Dengeli (varsayılan):** eski "açık" düzeniyle **BİREBİR aynı** (regresyon
  testiyle sabitlendi: `test/audio_profile_test.dart`).
- **Hafif:** en az işleme (eski "kapalı" düzeni).
- **Güçlü:** otomatik ses düzeyi KAPALI (arka plandaki kalabalığı yükseltmesin) +
  gürültü bastırma **yazılım (WebRTC APM) moduna** zorlu — her cihazda tutarlı,
  güçlü işleme. Kullanıcının "gürültü engelleme işe yaramıyor" geri bildirimine
  doğrudan yanıt.
- Eski `noise_cancel` ayarından otomatik geçiş; UI 3 seçenekli seçici.
- Doğrulama: kaynak eşlemesi + birim test (`flutter analyze` + `flutter test`
  CI'da yeşil). **Güçlü profilin yazılım-NS etkisinin cihazda hissedilir olup
  olmadığı: TEST EDİLEMEDİ.**
- Not: Güçlü profil `AudioProcessingMode.software` kullanır; bu enum bu SDK
  sürümünde **deneysel** (ileride değişebilir) — bilinçli, `// ignore` ile.
  İlk denemede eklenen `getAudioProcessingState()` tanısı, üç deneysel API
  bağımlılığı getirdiği için kaldırıldı (gözlem M1'de zaten var).

### M3 · 1080p üst video katmanı — **GEÇTİ (varsayılan kapalı)**
Canlı video yayınına isteğe bağlı 1080p@30. `EffectPrefs.hdVideo` (varsayılan
**false**); yalnızca **canlı + güçlü cihaz (RAM>6,6 GB) + kullanıcı onayı** ile
etkin. Zayıf izleyiciye SFU simulcast+dynacast ile düşük katman gider. Hiçbir
cihazı kendiliğinden etkilemez (sıfır regresyon). Açılınca yayındaki kamera yeni
çözünürlükle yeniden başlar.
- Doğrulama: kaynak eşlemesi (`h1080_169`, `restartTrack`). **Kare düşüşü/ısınma:
  TEST EDİLEMEDİ.**

### Bağlantı kalitesi — mevcut, korundu (GEÇTİ)
Zayıf bağlantıda kullanıcı uyarısı (dakikada bir) zaten vardı; M1 artık nesnel
ölçümü de sağlıyor. Ek değişiklik yapılmadı.

## FAZ 3 — Teknoloji entegrasyon hazırlığı

| Teknoloji | Durum | Not |
|---|---|---|
| Krisp gürültü bastırma | **UYGULANMADI** | Ticari lisans/SDK yok. Lisans kanıtlanmadan "aktif" gösterilmez (kullanıcı talimatı). |
| RNNoise (yapay zekâ azaltma) | **UYGULANMADI** | Eklenti kaynağı (`SERDUN/flutter_webrtc_noise_suppression`) erişilemiyor; `Denoiser.supported=false`. Bağımlılık geri eklenirse pub get kırılıyordu. |
| Bağımsız müzik izi (stereo) | **UYGULANMADI (plan var)** | Şu an müzik sunucu aracılı tek ses yolundan gidiyor. Ayrı yüksek kaliteli stereo müzik izi (`presetMusicHighQualityStereo`, 128 kbps) yayını için SDK desteği mevcut; ancak koltuk/yayın izni ve ekonomi akışıyla kesişmeden eklenmesi ayrı, test gerektiren bir iş. Riskli olduğundan yalnızca plan olarak bırakıldı. |
| Konuşmada müzik kısma (ducking) | **Mevcut (GEÇTİ)** | `RoomAudio.setSpeaking` ile konuşma varken oda müziği/hediye sesi kısılıyor; korundu. |
| VP9/AV1 SVC | **UYGULANMADI (belgelendi)** | LiveKit VP9/AV1 SVC destekler; ancak cihaz donanım kodlayıcı uyumu ve pil etkisi gerçek cihaz testi ister. H.264/VP8 + simulcast güvenli varsayılan olarak korundu. |

## FAZ 4 — Performans, platform, CI, gözlemlenebilirlik

### CI · gerçek derleme doğrulaması — **GEÇTİ**
- `mobile.yml`: her push/PR'da sürüm tutarlılığı + `flutter pub get` +
  `flutter analyze` (**hata ve uyarıda kırmızı**) + `flutter test`. `analyze`
  **tüm `lib/` Dart kodunu tam tip-denetler** → medya değişikliklerinin gerçek
  derleme (compile) doğrulaması. Bu görevdeki tüm Dart değişiklikleri **saf Dart
  olup mevcut bağımlılıkları kullanır** (yeni native/eklenti yok), bu yüzden
  analyze+test kapsamı yeterlidir.
- **Tam APK/AAB derlemesi** (Gradle/native dahil): mevcut `apk_build.yml`
  (release, arm64, bellek+swap ayarlı) main'e birleşince ve elle (dispatch)
  üretir — gerçek derleme doğrulaması bu işte yapılır. iOS: `ios_build.yml`.
  İlk denemede `mobile.yml`'a eklenen debug-build işi, `apk_build.yml`'daki
  dikkatli kurulumu (gradle.properties, bellek, swap) tekrarladığı ve kırılgan
  olduğu için geri alındı — çalışan derleme altyapısını riske atmamak adına.
- CI tarafından yakalanıp düzeltildi (gerçek doğrulamanın değeri): `VideoSenderStats`
  tip adının dışa aktarılmaması (çıkarıma geçildi), kullanılmayan getter, deneysel
  API uyarıları.
- **Düzeltme:** `lib/version.dart` (2.163.4) pubspec (2.163.6) ile uyuşmuyordu —
  CI sürüm tutarlılığı adımı zaten kırmızıydı; **2.163.7**'de hizalandı.

### Android/iOS, performans — kısmen (TEST EDİLEMEDİ)
- Şarj tüketimi modu (360p, animasyon kısma) ve cihaz sınıfına göre (FxLoad.tier)
  kamera katmanı zaten vardı; korundu ve 1080p üst katman buna eklendi.
- Gerçek cihazda CPU/pil/ısınma/kare ölçümü: **cihaz laboratuvarına** bırakıldı.

### Gözlemlenebilirlik — **GEÇTİ**
M1 getStats modülü gerçek ağ/kodek durumunu (bit hızı, RTT, titreme, paket
kaybı %, FPS, çözünürlük, kalite kısıtı) okunur kılar.

## FAZ 5 — Nihai kabul (GO / NO-GO)

**GO (koşullu):** Tüm değişiklikler eklemeli, varsayılanlar eski davranışı
birebir korur, bağımsız commit'lerde, kod düzeyinde doğrulandı ve CI tarafından
derlenip test ediliyor. Çalışan sistemleri bozma riski düşük.

**Cihaz laboratuvarı kabul listesi (yapılmalı):**
1. Güçlü profilin gürültü bastırması: kalabalık ortamda A/B (Dengeli vs Güçlü),
   MOS/subjektif + M1 paket kaybı/RTT kaydı.
2. 1080p: orta ve üst cihazda güzellik filtresi açıkken kare düşüşü, ısınma, veri.
3. Zayıf ağ: simulcast katman düşüşü ve M1 ölçümlerinin tutarlılığı.
4. iOS'ta ses izolasyonu + yazılım-NS modunun gerçek etkisi.

---

### Değiştirilen / eklenen dosyalar
- **Yeni:** `mobile/lib/services/media_stats.dart`, `mobile/lib/services/audio_profile.dart`,
  `mobile/test/media_stats_test.dart`, `mobile/test/audio_profile_test.dart`, bu rapor.
- **Değişen:** `mobile/lib/screens/room_screen.dart`, `.../room/room_livekit.dart`,
  `.../room/room_admin.dart`, `mobile/lib/services/effect_prefs.dart`,
  sürüm (pubspec + version.dart + backend). `mobile.yml` mevcut haliyle korundu
  (debug-build denemesi geri alındı).
- **Dokunulmadı:** ekonomi (Coin/Diamond/Fasulye/maaş/ajans/bayi), sözleşme,
  yönetim paneli iş mantığı, veritabanı, canlı sunucu.
