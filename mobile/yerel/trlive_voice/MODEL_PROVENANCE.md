# TR Live Voice Engine — kaynak, model ve lisans kaydı

## 1. Kaynak kod (RNNoise 0.2)

| Alan | Değer |
|---|---|
| Üst proje | RNNoise — Xiph.Org / Jean-Marc Valin (https://gitlab.xiph.org/xiph/rnnoise) |
| Sürüm | 0.2 (`model_version` = `0b50c45`) |
| Alındığı paket | Debian/Ubuntu `rnnoise_0.2+ds-1` (universe), `archive.ubuntu.com/ubuntu/pool/universe/r/rnnoise/` |
| `rnnoise_0.2+ds.orig.tar.xz` SHA-256 | `db2718ee4a0b294bfbbe198fe94aabfdc8cd0d77cb9cd95d76c7a818ad805f0b` (`.dsc` içindeki değerle aynı) |
| `rnnoise_0.2+ds-1.debian.tar.xz` SHA-256 | `a51dbd031514a5dd98244ffa6ecbe3f9d0f3159d7ee02c3a682179c19bdd55d4` |
| `rnnoise_0.2+ds-1.dsc` SHA-256 | `0d76874d5566ff275f1a1d5f0e381f9d2fde854d1a15172479e3e0284dc5e009` |
| Uygulanan yama | `native/rnnoise/patches/0001-upstream-372f7b4-fix-compilation-errors.patch` — upstream commit `372f7b4` (GitHub #222). 0.2 sürümü x86 dışı (ARM NEON / genel C) hedeflerde `os_support.h` eksikliği nedeniyle derlenmiyordu; Debian da aynı yamayı uygular. |
| TR Live yaması | `native/rnnoise/patches/0002-trlive-model-from-buffer-calloc.patch` — `rnnoise_model_from_buffer` modeli `malloc` ile ayırıp `file` alanını başlatmıyordu; `rnnoise_model_free` çöp işaretçiyle `fclose` çağırıyordu. Android emülatöründe motor kapatılırken süreç öldü; masaüstünde `MALLOC_PERTURB_=165` ile yeniden üretildi (SIGSEGV). Düzeltme: `calloc` + NULL denetimi. Üst proje `main` dalında (2026-12) düzeltilmemiş. Gerileme testi: ctest `tv_engine_dirty_malloc`; valgrind 0 hata. |
| TR Live yaması | `native/rnnoise/patches/0003-trlive-gain-floor-mean-gain.patch` — yeni `rnnoise_process_frame_ex(st, out, in, gain_floor, mean_gain)`: ağın ürettiği 32 bant kazancına isteğe bağlı alt sınır uygular (müzik koruma) ve ortalama bant kazancını döndürür (tanı). Ağırlıklar ve ağ DEĞİŞMEZ. `rnnoise_process_frame` = `_ex(…, 0, NULL)`: alt sınır 0 iken çıktı yamadan önceki ile bit düzeyinde aynıdır (ctest `tv_scene`: "gürültü sahnesinde … bit düzeyinde aynı"). |
| Kopyalanan dosyalar | `native/rnnoise/` — yalnız çalışma anında gereken `src/*.c` alt kümesi, tüm `src/*.h`, `src/x86/*.h`, `include/rnnoise.h`, `COPYING`, `AUTHORS`, `debian-copyright.txt`. SHA-256 listesi: `native/rnnoise/VENDORED_SHA256SUMS` (yama sonrası hâl). |
| Eklenen dosya | `native/rnnoise/src/rnnoise_data_init.c` — üst projenin `rnnoise_data.c` dosyasından **ağırlık dizileri çıkarılmış** hâli (yalnız `init_rnnoise` işlevi). Model koda gömülmez; ikili dosyadan yüklenir (`USE_WEIGHTS_FILE`). Varsayılan ve "little" modelin başlatma kodu aynıdır. |

**Lisans:** BSD-3-Clause (üst düzey `COPYING`); dosya başlarında BSD-2-Clause izinleri. Ticari kullanım, değiştirme ve
ikili dağıtım serbesttir. Koşul: ikili dağıtımda telif bildirimi ve lisans metni belgelerde yer almalıdır (uygulamanın
lisans ekranına eklenir — bkz. 4. bölüm).

## 2. Model dosyaları (ağırlıklar)

| Dosya | Boyut | SHA-256 | Kaynak |
|---|---|---|---|
| `android/src/main/assets/trlive_voice/rnnoise02_default.bin` | 5 530 816 B | `35da861b090c25df53ba7f258b1ea55b1ea36d0c9063d9495bc145ada945c90e` | `src/rnnoise_data.c` (orig tarball) |
| `android/src/main/assets/trlive_voice/rnnoise02_little.bin` | 2 810 560 B | `fc7d46fcc1389fe0452692c9cb4e8b4f0e1f9678e3f01b81333350df7359764c` | `src/rnnoise_data_little.c` (orig tarball) |

- Biçim: RNNoise/LPCNet "weights blob" (`DNNw` başlıklı 64 baytlık kayıtlar), üst projenin kendi aracı
  `src/write_weights.c` (`-DDUMP_BINARY_WEIGHTS`) ile üretildi.
- **Yeniden üretim:** `tools/make_model_blobs.sh` kaynak paketi indirir, SHA-256'sını doğrular, iki dosyayı üretir ve
  paketlenenlerle karşılaştırır. 2026-12-05 tarihinde çalıştırıldı: iki dosya da **birebir aynı** çıktı.
- **Lisans:** ağırlıklar üst projenin `COPYING` (BSD-3-Clause) kapsamındadır (Debian `copyright` dosyası:
  `src/rnnoise_data.{c,h}` ve `src/rnnoise_data_little.{c,h}` → BSD-3-Clause). Paket Debian **main** arşivindedir.
- **Eğitim verisi:** üst projeye göre 0.2 modeli yalnız herkese açık veri kümeleriyle eğitildi (`datasets.txt`:
  OpenSLR TTS derlemleri, Hi-Fi TTS vb.). Model dosyası veri kümesinden ses içermez. Bu veri kümelerinin bir kısmı
  CC BY-SA 4.0 / CC BY 4.0 lisanslıdır; eğitilmiş ağırlıkların bu lisanslarla ilişkisi hukuken yerleşik değildir.
  Kod ve ağırlık lisansı açıktır (BSD-3); ticari yayından önce veri kümesi atıflarının hukuk birimince gözden
  geçirilmesi önerilir. Bu belge hukuki görüş değildir.

## 3. Çalışma anında doğrulama (uygulama içinde)

`TrliveVoicePlugin.startEngine` sırası — herhangi bir adım başarısızsa motor kancaya **takılmaz**, oda sesi mevcut
WebRTC NS ile sürer:

1. Model dosyası assets'ten okunur (`model_asset`).
2. SHA-256 beklenen değerle karşılaştırılır (`model_sha256`).
3. `rnnoise_model_from_buffer` + `rnnoise_create` boyut/sürüm denetimi (`model_invalid`).
4. `tv_selftest`: 0,6 s sentetik gürültü en az 10 dB bastırılmalı ve 1 s ötümlü sinyal 10 dB'den fazla
   kaybolmamalı; çıktı sonlu olmalı (`model_selftest_N`). Masaüstü testi: ağırlıkları ters/ölçekli ve sıfırlanmış
   bozuk modeller yüklenebildiği hâlde selftest tarafından reddedildi.

## 4. Dağıtım yükümlülüğü

BSD-3 ikili dağıtım koşulu: `registerTrliveVoiceLicenses()` (`lib/trlive_voice.dart`) `COPYING` metnini Flutter
`LicenseRegistry`'ye "RNNoise (trlive_voice)" adıyla ekler; uygulama açılışında çağrılır (motor kapalı olsa da
kütüphane APK içindedir). Birim testi metnin `native/rnnoise/COPYING` ile birebir aynı olduğunu doğrular.

## 5. Model kullanmayan bileşenler (v2.171.0)

- `native/tv_scene.c` (sahne sınıflandırıcı) ve `native/tv_spatial.c` (3D uzamsal ses): TR Live'ın özgün kodudur; eğitilmiş
  model, ağırlık, HRTF veri kümesi (SOFA vb.) ya da üçüncü taraf kaynak kodu **içermez**. Uzamsal işleme yayımlanmış
  akustik modellere dayanır: Woodworth küresel baş modeli (kulaklar arası zaman farkı) ve Brown & Duda (1998) birinci
  dereceden baş gölgesi süzgeci. Agora, Zego ya da başka bir ticari SDK'nın kodu/modeli kullanılmadı.
- Ölçüm verisi: `tools/agc_study/fetch_data.sh` (LibriSpeech CC BY 4.0, Kevin MacLeod CC BY 3.0; SHA-256 doğrulamalı,
  depoya girmez). Kişisel ses kaydı kullanılmadı.
