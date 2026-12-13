/* TR Live Voice Engine — ses sahnesi sınıflandırıcı (TRLAudioSceneClassifier).
 *
 * 10 ms'lik 48 kHz mikrofon çerçevesinden hafif sinyal özellikleri çıkarır ve sahneyi tahmin eder:
 * sessizlik, konuşma, müzik, ortam gürültüsü, ani darbe (kapı/tık), karma (konuşma + müzik).
 *
 * DÜRÜSTLÜK NOTU: Bu bir öğrenilmiş model DEĞİLDİR; el ile ayarlanmış DSP sezgileridir (enerji, spektral düzlük,
 * spektral akı, kalıcı tonal tepeler, enerji zarfı istatistiği, RNNoise VAD olasılığı) ve histerezis. Müziği
 * "tespit etmek" müziği konuşmadan AYIRMAK değildir: karma sahnede iki kaynak aynı mikrofondan gelir ve ayrılmaz.
 * Sonuç yalnız gürültü bastırmanın ne kadar agresif olacağını (bant kazancı alt sınırı) seçmek için kullanılır.
 *
 * Gerçek zaman kuralları: tv_scene_update bellek ayırmaz, kilit almaz, G/Ç yapmaz. Tüm tablolar tv_scene_init'te
 * (ses iş parçacığı dışında) hazırlanır. Yapı doğrudan (statik/gömülü) kullanılabilir; ayrı bellek gerektirmez.
 */
#ifndef TV_SCENE_H
#define TV_SCENE_H

#ifdef __cplusplus
extern "C" {
#endif

#define TV_SCENE_FRAME 480 /* 10 ms @ 48 kHz */
#define TV_SCENE_FFT 2048
#define TV_SCENE_HIST 100  /* 1 s enerji geçmişi */
#define TV_SCENE_BIRTH_WIN 250 /* 2,5 s nota değişimi penceresi */

typedef enum {
  TV_SCENE_SILENCE = 0,
  TV_SCENE_SPEECH = 1,
  TV_SCENE_MUSIC = 2,
  TV_SCENE_NOISE = 3,
  TV_SCENE_TRANSIENT = 4,
  TV_SCENE_MIXED = 5
} tv_scene_kind;

/* Son çerçevenin özellikleri ve yumuşatılmış puanlar (tanı / test için). */
typedef struct {
  float energy_db;   /* dBFS (int16 tam ölçeğe göre) */
  float flatness;    /* 0..1, 200 Hz-6 kHz spektral düzlük */
  float flux_db;     /* pozitif log-spektral akı (dB) */
  float tonal;       /* 0..1, >= 250 ms süren tonal tepe kanıtı */
  float env_std_db;  /* 1 s enerji zarfı standart sapması */
  float low_ratio;   /* 1 s içinde "duraklama" çerçevesi oranı */
  float vad;         /* RNNoise VAD (dışarıdan verilir) */
  float s_speech, s_music, s_noise; /* yumuşatılmış puanlar 0..1 */
  int scene;         /* tv_scene_kind */
  int raw_scene;     /* histerezis öncesi karar */
} tv_scene_info;

typedef struct {
  /* Hazırlanan tablolar */
  float win[TV_SCENE_FFT];
  float cosv[TV_SCENE_FFT / 2], sinv[TV_SCENE_FFT / 2];
  unsigned short bitrev[TV_SCENE_FFT];
  /* Durum */
  float hist[TV_SCENE_FFT];        /* son 2048 örnek (~43 ms) */
  float re[TV_SCENE_FFT], im[TV_SCENE_FFT];
  float logp_prev[TV_SCENE_FFT / 2 + 1];
  unsigned char peak_prev[TV_SCENE_FFT / 2 + 1];
  unsigned short peak_age[TV_SCENE_FFT / 2 + 1];
  unsigned char peak_miss[TV_SCENE_FFT / 2 + 1];
  float psm[TV_SCENE_FFT / 2 + 1];  /* zamanda yumuşatılmış güç spektrumu */
  float ph_prev[TV_SCENE_FFT / 2 + 1], dph_prev[TV_SCENE_FFT / 2 + 1];
  float coh[TV_SCENE_FFT / 2 + 1];  /* faz ilerlemesi kararsızlığı (radyan; küçük = tonal) */
  float lfloor[TV_SCENE_FFT / 2 + 1]; /* kutu başına uzun süreli taban (dB; anında düşen, 3 dB/s yükselen minimum) */
  unsigned char birth_ring[TV_SCENE_BIRTH_WIN];
  int birth_pos, births, last_birth;
  float ehist[TV_SCENE_HIST];
  int ehist_pos, ehist_n;
  float e_slow;
  float vad_avg, tonal_avg, flat_avg;
  int transient_hold;
  int t_wait;      /* aday darbe onay penceresi (çerçeve) */
  float t_peak;    /* aday darbenin tepe enerjisi (dB) */
  int cand, cand_frames;
  int frames;
  int primed;
  tv_scene_info info;
} tv_scene;

/* Tabloları hazırlar ve durumu sıfırlar (ses iş parçacığı DIŞINDA çağrılmalı). */
void tv_scene_init(tv_scene *s);

/* Durumu sıfırlar (tablolar korunur; bellek ayırmaz). */
void tv_scene_reset(tv_scene *s);

/* 480 örnek (48 kHz, int16 ölçeği) + RNNoise VAD olasılığı ile bir adım. Döner: tv_scene_kind. */
int tv_scene_update(tv_scene *s, const float *x48, float vad);

const char *tv_scene_name(int kind);

#ifdef __cplusplus
}
#endif

#endif
