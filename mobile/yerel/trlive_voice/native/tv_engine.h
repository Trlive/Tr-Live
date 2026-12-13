/*
 * TR Live Voice Engine — ortak (platformdan bağımsız) ses işleme çekirdeği.
 *
 * Görev: WebRTC ses işleme modülünün (APM) "capture post-processing" kancasından gelen 10 ms'lik mikrofon
 * çerçevesini yapay zekâ gürültü bastırıcısından (RNNoise 0.2) geçirmek. Kanca, APM'nin kendi işlemesinden
 * (yankı giderme AEC, otomatik kazanç AGC, yüksek geçiren süzgeç) SONRA çağrılır; yani ikinci bir AEC ya da ikinci
 * bir mikrofon yakalama motoru yoktur.
 *
 * Arabellek biçimi (webrtc-sdk m150 kaynağıyla doğrulandı; bkz. docs/VOICE_ENGINE_GATES.md):
 *   external_audio_processor.cc: Process(num_bands, num_frames, buffer_size = 160 * num_bands, channels()[0])
 *   audio_buffer.cc: num_bands = 3 (480 örnek), 2 (320), aksi 1  -> buffer_size = 480 / 320 / 160
 *   - Kanal 0'ın TAM BANT örnekleri, float, 16-bit tamsayı ölçeğinde (-32768..32767), yerinde değiştirilir.
 *   - Arabellek yalnız çağrı süresince geçerlidir (JNI NewDirectByteBuffer); saklanmaz.
 *   - Hız: APM çıkışı 48 kHz ise "fullband" arabellek kullanılır -> 480 örnek (tipik yol). Çıkış 48 kHz değilse
 *     APM iç işleme hızı (varsayılan üst sınır 32 kHz) -> 320 veya 160 örnek gelebilir.
 *   48 kHz doğrudan RNNoise'a gider; 32/16 kHz tv_resample ile 48 kHz'e yükseltilip geri indirilir.
 *   Başka boyutlar (ör. 441) ve çok kanallı yakalama (yalnız kanal 0 verildiği için) DOKUNULMADAN geçer.
 *
 * Gerçek zaman kuralları: tv_process içinde bellek ayırma, dosya/ağ erişimi, kilit yoktur. Tüm bellek
 * tv_create sırasında ayrılır. Ayarlar atomik bayraklarla değişir.
 */
#ifndef TRLIVE_TV_ENGINE_H
#define TRLIVE_TV_ENGINE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TV_FRAME 480          /* 10 ms @ 48 kHz */
#define TV_SAMPLE_RATE 48000

typedef struct tv_engine tv_engine;

typedef struct {
  uint64_t frames_in;         /* kancaya gelen toplam çerçeve */
  uint64_t frames_processed;  /* yapay zekâdan geçen çerçeve */
  uint64_t frames_bypassed;   /* dokunulmadan geçen (kapalı, desteklenmeyen hız, otomatik kapanma) */
  uint64_t frames_bad_format; /* desteklenmeyen boyut (48/32/16 kHz dışı) veya kanal sayısı != 1 */
  uint64_t nonfinite_fixed;   /* NaN/Inf olup sıfırlanan örnek */
  uint64_t overruns;          /* süre bütçesini aşan çerçeve */
  double avg_us;              /* çerçeve başına ortalama işlem süresi (mikrosaniye, üstel ortalama) */
  uint32_t max_us;            /* en uzun çerçeve işlem süresi */
  float vad;                  /* son konuşma olasılığı (0..1, RNNoise çıktısı) */
  int enabled;                /* istenen durum */
  int active;                 /* şu an gerçekten işliyor mu */
  int auto_disabled;          /* süre bütçesi aşıldığı için kendini kapattı mı */
  /* Akıllı müzik koruma (tv_set_music_mode). Kapalıyken scene = -1 ve music_floor = 0. */
  int music_mode;             /* 0 kapalı, 1 otomatik */
  int music_bleed;            /* oda müziği hoparlörden çalıyor: koruma devre dışı */
  int scene;                  /* tv_scene_kind (bkz. tv_scene.h) veya -1 */
  float music_floor;          /* uygulanan bant kazancı alt sınırı (0 = tam bastırma) */
  float mean_gain;            /* modelin son ortalama bant kazancı (0..1) */
  uint64_t frames_music;      /* müzik / karma sahnede geçen çerçeve */
  /* Kuru/ıslak hizalama (bkz. tv_set_enabled) */
  int delayed;                /* çıkış şu an RNNoise gecikmesinde mi (ıslak ya da hizalı kuru) */
  int delay_samples;          /* o gecikme (örnek, giriş hızında; 48 kHz'de 960 = 20 ms); gecikmesizken 0 */
  uint64_t shifts;            /* yapılan zaman kaydırması (20 ms ekleme/çıkarma) */
  uint64_t shifts_forced;     /* konuşmasız an bulunamadığı için 3 s sonunda zorunlu yapılan kaydırma */
  float makeup_db;            /* konuşma düzeyi telafisi (0..3 dB; RNNoise'un konuşmadan kıstığını geri verir) */
} tv_stats;

/* Akıllı müzik koruma: sahne MÜZİK iken bant kazancının alt sınırı (-6 dB) ve KARMA iken (-10 dB). */
#define TV_FLOOR_MUSIC 0.50f
#define TV_FLOOR_MIXED 0.32f

/* Model ikili dosyasından (RNNoise "weights blob") motor oluşturur. Veri kopyalanır; çağıran serbest bırakabilir.
 * Hata durumunda NULL döner ve err (varsa) doldurulur. */
tv_engine *tv_create(const void *blob, int blob_len, char *err, int err_len);
void tv_destroy(tv_engine *e);

/* Yükleme doğrulaması: 0,6 s sentetik beyaz gürültüyü modelden geçirir; çıktı sonlu ve en az 10 dB bastırılmış
 * olmalı. 0 = geçti, <0 = başarısız. Motor kancaya takılmadan ÖNCE çağrılmalı (ses iş parçacığıyla eşzamanlı değil).
 * Model durumu çağrı sonunda ilk hâline döner. */
int tv_selftest(tv_engine *e);

/* Açık/kapalı (atomik; ses iş parçacığı bir sonraki çerçevede görür).
 *
 * RNNoise çıkışı girişin 20 ms (48 kHz'de 960 örnek; 32/16 kHz'de yeniden örnekleyici gecikmesi eklenir) gerisindedir.
 * Kuru sinyal ile ıslak sinyal arasında doğrudan çapraz geçiş yapılsaydı açılışta 20 ms ses tekrarlanır, kapanışta
 * 20 ms atlanırdı. Bunun yerine:
 *  - Kuru sinyal aynı gecikmeyle bir hatta tutulur ("hizalı kuru"). Islak <-> hizalı kuru geçişi 10 ms'lik çapraz
 *    geçiştir ve iki sinyal zaman olarak hizalı olduğu için hiçbir örnek atlanmaz/tekrarlanmaz.
 *  - 20 ms'lik gecikmenin eklenmesi (açılış) ve kaldırılması (kapanış) yalnız konuşmasız anda yapılır (son 40 ms
 *    sessiz + RNNoise VAD düşük). 1 s içinde böyle an yoksa tek ölçüt yeter; 3 s'de zorunlu (shifts_forced).
 *  - Kapalıyken (gecikme kaldırıldıktan sonra) ek gecikme yoktur ve RNNoise çalışmaz.
 * Açılışta RNNoise en az 50 ms ısınır; o sürede ve konuşmasız an gelene kadar kuru (gecikmesiz) sinyal verilir. */
void tv_set_enabled(tv_engine *e, int on);

/* Süre bütçesi (mikrosaniye). Kayan pencerede (100 çerçeve = 1 s) bütçeyi aşan çerçeve sayısı limit'i geçerse motor
 * kendini kapatır (auto_disabled) — düşük segment cihaz / termal kısma için güvenli geri dönüş. 0 = denetim yok. */
void tv_set_budget(tv_engine *e, uint32_t budget_us, int overrun_limit_per_100);

/* Otomatik kapanmayı sıfırlar (kullanıcı tekrar açınca). */
void tv_clear_auto_disable(tv_engine *e);

/* WebRTC initialize(sample_rate, num_channels) ile gelen kanal sayısı. != 1 ise motor dokunmadan geçirir. */
void tv_set_channels(tv_engine *e, int num_channels);

/* WebRTC kancası. buf yerinde değiştirilir. Dönüş: 1 = işlendi, 0 = dokunulmadan geçti. */
int tv_process(tv_engine *e, int num_bands, int num_frames, float *buf, int buf_len);

void tv_get_stats(tv_engine *e, tv_stats *out);

/* Akıllı müzik koruma (TRLIVE_SMART_MUSIC_PRESERVATION). 0 = kapalı (varsayılan; işleme bu değişiklikten önceki
 * hâliyle BİREBİR aynıdır), 1 = otomatik: sahne sınıflandırıcı müzik/karma görürse RNNoise bant kazancına alt sınır
 * uygulanır (müziği "gürültü" diye silmez; gürültü de o ölçüde daha az bastırılır). Alt sınır yumuşak değişir
 * (yükselme ~250 ms, inme ~500 ms). Bu bir kaynak AYIRMA değildir. */
void tv_set_music_mode(tv_engine *e, int mode);

/* Oda müziği bu cihazın hoparlöründen çalıyor (mikrofona sızabilir): mikrofondaki müzik bizim çaldığımız müziğin
 * yankısıdır, KORUNMAZ (alt sınır 0). Kulaklıkta / müzik yokken 0 verilmelidir. */
void tv_set_music_bleed(tv_engine *e, int on);

/* Ölçüm için saat kaynağını değiştirir (testler). NULL = CLOCK_MONOTONIC. */
void tv_set_clock(tv_engine *e, uint64_t (*now_us)(void));

#ifdef __cplusplus
}
#endif
#endif
