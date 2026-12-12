/* TR Live Voice Engine — bkz. tv_engine.h */
#include "tv_engine.h"

#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "rnnoise.h"
#include "tv_resample.h"
#include "tv_scene.h"

#define TV_MAX_IN TV_FRAME
#define TV_PRIME_FRAMES 2 /* RNNoise 0.2 algoritmik gecikmesi: 960 örnek = 2 x 480 (denoise.c: pencere bindirme + bir çerçeve ileri bakış) */

struct tv_engine {
  RNNModel *model;
  void *blob;               /* model verisi; model/state yaşadıkça serbest bırakılmaz */
  DenoiseState *st;
  void *pristine;           /* ilk durumun kopyası: yeniden açılışta bellek ayırmadan sıfırlamak için */
  int st_size;

  atomic_int want_on;       /* istenen durum (ana iş parçacığı yazar) */
  atomic_int clear_auto;    /* otomatik kapanmayı sıfırla isteği */
  atomic_uint budget_us;
  atomic_int overrun_limit;
  atomic_int channels;      /* WebRTC initialize() ile bildirilen kanal sayısı */
  atomic_int music_mode;    /* 0 kapalı, 1 otomatik (ana iş parçacığı yazar) */
  atomic_int music_bleed;   /* oda müziği hoparlörden çalıyor */

  /* 32 kHz ve 16 kHz yolları: 48 kHz'e yükselt -> RNNoise -> geri indir */
  tv_rs up32, down32, up16, down16;
  int cur_frames;           /* son görülen çerçeve boyu (hız değişimini yakalamak için) */
  float in48[TV_FRAME];

  /* Yalnız ses iş parçacığının dokunduğu durum */
  int active;               /* yapay zekâ çıktısı veriliyor mu */
  int fade;                 /* 0 yok, +1 açılış (kuru->ıslak), -1 kapanış (ıslak->kuru) */
  int prime;                /* açılışta RNNoise gecikme hattı dolarken kuru sinyal verilecek çerçeve sayısı */
  int auto_disabled;
  unsigned char ring[100];  /* son 100 çerçevenin bütçe aşımı (0/1) */
  int ring_pos, ring_sum;
  float dry[TV_MAX_IN];
  float wet[TV_MAX_IN];

  /* Akıllı müzik koruma (yalnız ses iş parçacığı) */
  tv_scene scene;
  int scene_on;             /* sınıflandırıcı şu an çalışıyor mu (kapalıyken sıfırlanır) */
  float floor_cur;          /* uygulanan alt sınır */

  /* İstatistik (ses iş parçacığı yazar, okuma kaba anlık görüntüdür) */
  tv_stats s;
  uint64_t (*now_us)(void);
};

static uint64_t mono_us(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (uint64_t)ts.tv_sec * 1000000ull + (uint64_t)(ts.tv_nsec / 1000);
}

static void set_err(char *err, int len, const char *msg) {
  if (err && len > 0) snprintf(err, (size_t)len, "%s", msg);
}

tv_engine *tv_create(const void *blob, int blob_len, char *err, int err_len) {
  if (!blob || blob_len <= 0) { set_err(err, err_len, "model verisi bos"); return NULL; }
  if (rnnoise_get_frame_size() != TV_FRAME) { set_err(err, err_len, "beklenmeyen RNNoise cerceve boyu"); return NULL; }
  tv_engine *e = (tv_engine *)calloc(1, sizeof(tv_engine));
  if (!e) { set_err(err, err_len, "bellek yok"); return NULL; }
  e->blob = malloc((size_t)blob_len);
  if (!e->blob) { set_err(err, err_len, "bellek yok"); free(e); return NULL; }
  memcpy(e->blob, blob, (size_t)blob_len);
  e->model = rnnoise_model_from_buffer(e->blob, blob_len);
  if (!e->model) { set_err(err, err_len, "model okunamadi"); free(e->blob); free(e); return NULL; }
  e->st = rnnoise_create(e->model);
  if (!e->st) { set_err(err, err_len, "model gecersiz (boyut/surum uyusmuyor)"); rnnoise_model_free(e->model); free(e->blob); free(e); return NULL; }
  e->st_size = rnnoise_get_size();
  e->pristine = malloc((size_t)e->st_size);
  if (!e->pristine) { set_err(err, err_len, "bellek yok"); tv_destroy(e); return NULL; }
  memcpy(e->pristine, e->st, (size_t)e->st_size);
  /* 32k<->48k: 96 kHz ara hızda 15 kHz kesim; 16k<->48k: 48 kHz'de 7.5 kHz kesim (~80 dB, ~241 katsayı). */
  if (tv_rs_init(&e->up32, 3, 2, 81, 15000.0, 96000.0, 320) || tv_rs_init(&e->down32, 2, 3, 121, 15000.0, 96000.0, TV_FRAME) ||
      tv_rs_init(&e->up16, 3, 1, 81, 7500.0, 48000.0, 160) || tv_rs_init(&e->down16, 1, 3, 241, 7500.0, 48000.0, TV_FRAME)) {
    set_err(err, err_len, "bellek yok");
    tv_destroy(e);
    return NULL;
  }
  atomic_store(&e->budget_us, 0u);
  atomic_store(&e->overrun_limit, 20);
  atomic_store(&e->channels, 1);
  atomic_store(&e->music_mode, 0);
  atomic_store(&e->music_bleed, 0);
  tv_scene_init(&e->scene);
  e->s.scene = -1;
  e->now_us = mono_us;
  return e;
}

void tv_destroy(tv_engine *e) {
  if (!e) return;
  if (e->st) rnnoise_destroy(e->st);
  if (e->model) rnnoise_model_free(e->model); /* from_buffer: blob'u serbest bırakmaz */
  tv_rs_free(&e->up32);
  tv_rs_free(&e->down32);
  tv_rs_free(&e->up16);
  tv_rs_free(&e->down16);
  free(e->pristine);
  free(e->blob);
  free(e);
}

void tv_set_enabled(tv_engine *e, int on) { if (e) atomic_store(&e->want_on, on ? 1 : 0); }

void tv_set_budget(tv_engine *e, uint32_t budget_us, int overrun_limit_per_100) {
  if (!e) return;
  atomic_store(&e->budget_us, budget_us);
  atomic_store(&e->overrun_limit, overrun_limit_per_100 < 1 ? 1 : (overrun_limit_per_100 > 100 ? 100 : overrun_limit_per_100));
}

void tv_clear_auto_disable(tv_engine *e) { if (e) atomic_store(&e->clear_auto, 1); }

void tv_set_channels(tv_engine *e, int num_channels) { if (e) atomic_store(&e->channels, num_channels); }

void tv_set_music_mode(tv_engine *e, int mode) { if (e) atomic_store(&e->music_mode, mode == 1 ? 1 : 0); }

void tv_set_music_bleed(tv_engine *e, int on) { if (e) atomic_store(&e->music_bleed, on ? 1 : 0); }

/* Sahneye göre hedef alt sınır ve yumuşak geçiş (çerçeve başına). */
static float music_floor_step(tv_engine *e, float vad, const float *x48) {
  const int mode = atomic_load(&e->music_mode);
  if (mode != 1) {
    if (e->scene_on) { e->scene_on = 0; tv_scene_reset(&e->scene); }
    e->s.scene = -1;
    /* Kapanırken alt sınır yumuşak iner (ani bastırma sıçraması olmasın). */
    e->floor_cur = e->floor_cur > 0.01f ? e->floor_cur - 0.01f : 0.f;
    return e->floor_cur;
  }
  e->scene_on = 1;
  const int sc = tv_scene_update(&e->scene, x48, vad);
  e->s.scene = sc;
  float target = 0.f;
  if (!atomic_load(&e->music_bleed)) {
    if (sc == TV_SCENE_MUSIC) target = TV_FLOOR_MUSIC;
    else if (sc == TV_SCENE_MIXED) target = TV_FLOOR_MIXED;
  }
  if (sc == TV_SCENE_MUSIC || sc == TV_SCENE_MIXED) e->s.frames_music++;
  if (e->floor_cur < target) { e->floor_cur += 0.02f; if (e->floor_cur > target) e->floor_cur = target; }
  else if (e->floor_cur > target) { e->floor_cur -= 0.01f; if (e->floor_cur < target) e->floor_cur = target; }
  return e->floor_cur;
}

void tv_set_clock(tv_engine *e, uint64_t (*now_us)(void)) { if (e) e->now_us = now_us ? now_us : mono_us; }

static inline float clamp16(float v) { return v > 32767.f ? 32767.f : (v < -32768.f ? -32768.f : v); }

int tv_process(tv_engine *e, int num_bands, int num_frames, float *buf, int buf_len) {
  (void)num_bands;
  if (!e || !buf) return 0;
  e->s.frames_in++;

  if (atomic_exchange(&e->clear_auto, 0)) {
    e->auto_disabled = 0;
    memset(e->ring, 0, sizeof(e->ring));
    e->ring_sum = 0;
  }
  const int want = atomic_load(&e->want_on) && !e->auto_disabled;

  /* Desteklenen biçimler: kanal 0, 10 ms, 48/32/16 kHz. Diğerleri (ör. 44.1 kHz'te 441 örnek, buffer_size 160)
   * ve çok kanallı yakalama dokunulmadan geçer: yalnız kanal 0 verildiği için stereo'da kanallar tutarsızlaşırdı. */
  const int n = num_frames;
  const int ok_rate = (n == TV_FRAME || n == 320 || n == 160) && buf_len >= n;
  if (!ok_rate || atomic_load(&e->channels) != 1) {
    e->s.frames_bad_format++;
    e->s.frames_bypassed++;
    if (e->active) { e->active = 0; e->fade = 0; }
    e->cur_frames = 0;
    return 0;
  }
  if (n != e->cur_frames) {        /* hız değişti (WebRTC Reset): yeniden örnekleyiciler ve model temiz başlar */
    e->cur_frames = n;
    if (n == 320) { tv_rs_reset(&e->up32); tv_rs_reset(&e->down32); }
    if (n == 160) { tv_rs_reset(&e->up16); tv_rs_reset(&e->down16); }
    if (e->active) { e->active = 0; e->fade = 0; }
  }

  if (!e->active && !want) { e->s.frames_bypassed++; return 0; }

  if (!e->active && want) {        /* açılış: durum sıfırlanır (bellek ayırmadan); 20 ms kuru, sonra 10 ms kuru->ıslak geçiş */
    memcpy(e->st, e->pristine, (size_t)e->st_size);
    if (n == 320) { tv_rs_reset(&e->up32); tv_rs_reset(&e->down32); }
    if (n == 160) { tv_rs_reset(&e->up16); tv_rs_reset(&e->down16); }
    e->floor_cur = 0.f;            /* müzik koruma da temiz başlar (sahne yeniden öğrenilir) */
    if (e->scene_on) { tv_scene_reset(&e->scene); e->scene_on = 0; }
    e->active = 1;
    e->fade = +1;
    /* RNNoise 0.2 çıkışı girişin 960 örnek (iki 10 ms çerçeve) gerisindedir: sıfırlanmış modelin ilk iki çıktısı
     * neredeyse sessizdir. Hemen ıslak sese geçilseydi ~10 ms ses kesilirdi (ölçüldü: 2. çerçeve -30 dB). Bu iki
     * çerçevede model girişle beslenir, çıkışa kuru sinyal verilir; geçiş üçüncü çerçevede yapılır. */
    e->prime = TV_PRIME_FRAMES;
  } else if (e->active && !want && e->prime > 0) {
    e->active = 0;                 /* geçiş başlamadan kapatıldı: çıkış zaten kuruydu, doğrudan devre dışı */
    e->fade = 0;
    e->prime = 0;
    e->s.frames_bypassed++;
    return 0;
  } else if (e->active && !want && e->fade != -1) {
    e->fade = -1;                  /* kapanış: bu çerçevede ıslak->kuru geçiş, sonra devre dışı */
  }

  const uint64_t t0 = e->now_us();
  for (int i = 0; i < n; i++) {
    float v = buf[i];
    if (!isfinite(v)) { v = 0.f; e->s.nonfinite_fixed++; }
    e->dry[i] = v;
  }
  float vad;
  float mg = e->s.mean_gain;
  /* Alt sınır bir önceki çerçevenin sahne kararından gelir (10 ms gecikme; geçiş zaten yumuşak). Müzik koruma
   * kapalıyken floor_cur 0'dır ve rnnoise_process_frame_ex üst proje işleviyle birebir aynı çalışır. */
  const float fl = e->floor_cur;
  const float *x48;
  if (n == TV_FRAME) {
    vad = rnnoise_process_frame_ex(e->st, e->wet, e->dry, fl, &mg);
    x48 = e->dry;
  } else {
    float out48[TV_FRAME];
    tv_rs *up = n == 320 ? &e->up32 : &e->up16, *down = n == 320 ? &e->down32 : &e->down16;
    tv_rs_run(up, e->dry, e->in48);
    vad = rnnoise_process_frame_ex(e->st, out48, e->in48, fl, &mg);
    tv_rs_run(down, out48, e->wet);
    x48 = e->in48;
  }
  e->s.mean_gain = mg;
  e->s.music_floor = fl;
  music_floor_step(e, vad, x48);

  if (e->prime > 0) {
    e->prime--;                                       /* gecikme hattı doluyor: kuru sinyal (kesinti yok) */
    for (int i = 0; i < n; i++) buf[i] = clamp16(e->dry[i]);
  } else if (e->fade == 0) {
    for (int i = 0; i < n; i++) buf[i] = clamp16(e->wet[i]);
  } else {
    const float inv = 1.f / (float)n;
    for (int i = 0; i < n; i++) {
      const float g = (float)i * inv;                 /* 0 -> 1 */
      const float w = e->fade > 0 ? g : 1.f - g;      /* ıslak ağırlık */
      buf[i] = clamp16(w * e->wet[i] + (1.f - w) * e->dry[i]);
    }
    if (e->fade < 0) e->active = 0;
    e->fade = 0;
  }
  const uint64_t dt = e->now_us() - t0;

  /* İstatistik + süre bütçesi denetimi */
  e->s.frames_processed++;
  e->s.vad = vad;
  const uint32_t dtu = dt > 0xffffffffull ? 0xffffffffu : (uint32_t)dt;
  if (dtu > e->s.max_us) e->s.max_us = dtu;
  e->s.avg_us = e->s.frames_processed == 1 ? (double)dtu : e->s.avg_us * 0.99 + (double)dtu * 0.01;
  const uint32_t budget = atomic_load(&e->budget_us);
  if (budget) {
    const unsigned char over = dtu > budget;
    if (over) e->s.overruns++;
    e->ring_sum += over - e->ring[e->ring_pos];
    e->ring[e->ring_pos] = over;
    e->ring_pos = (e->ring_pos + 1) % 100;
    if (e->ring_sum > atomic_load(&e->overrun_limit) && e->active) {
      e->auto_disabled = 1;       /* bir sonraki çerçevede yumuşak kapanış başlar */
    }
  }
  return 1;
}

/* Yükleme doğrulaması için sentetik sinyaller (insan dinleme testinin yerini TUTMAZ). */
static float st_noise(uint32_t *seed) {
  *seed = *seed * 1664525u + 1013904223u;
  return (float)(*seed >> 8) / 16777216.0f * 2.f - 1.f;
}

int tv_selftest(tv_engine *e) {
  if (!e) return -1;
  float in[TV_FRAME], out[TV_FRAME];
  uint32_t seed = 0x5eedu;
  int rc = 0;
  /* 1) Beyaz gürültü (0,6 s): en az 10 dB bastırılmalı. */
  double ein = 0, eout = 0;
  for (int f = 0; f < 60 && !rc; f++) {
    for (int i = 0; i < TV_FRAME; i++) in[i] = st_noise(&seed) * 2000.f;
    rnnoise_process_frame(e->st, out, in);
    for (int i = 0; i < TV_FRAME; i++) {
      if (!isfinite(out[i])) { rc = -2; break; }
      if (f >= 30) { ein += (double)in[i] * in[i]; eout += (double)out[i] * out[i]; }
    }
  }
  if (!rc && !(eout * 10.0 < ein)) rc = -3;
  /* 2) Ötümlü ünlü vekili + hafif gürültü (1 s): düzeyi 10 dB'den fazla düşmemeli (her şeyi susturan model reddedilir). */
  memcpy(e->st, e->pristine, (size_t)e->st_size);
  double sin2 = 0, sout2 = 0, ya1 = 0, ya2 = 0, yb1 = 0, yb2 = 0;
  const double r = 0.97, ca = 2.0 * r * cos(2.0 * 3.14159265358979 * 700.0 / 48000.0),
               cb = 2.0 * r * cos(2.0 * 3.14159265358979 * 1200.0 / 48000.0);
  long t = 0;
  for (int f = 0; f < 100 && !rc; f++) {
    double fs = 0;
    for (int i = 0; i < TV_FRAME; i++, t++) {
      const double x = (t % 400) == 0 ? 1.0 : 0.0; /* 120 Hz darbe dizisi */
      const double ya = x + ca * ya1 - r * r * ya2; ya2 = ya1; ya1 = ya;
      const double yb = x + cb * yb1 - r * r * yb2; yb2 = yb1; yb1 = yb;
      const float v = (float)(300.0 * (ya + 0.7 * yb));
      fs += (double)v * v;
      in[i] = v + st_noise(&seed) * 300.f;
    }
    rnnoise_process_frame(e->st, out, in);
    double fo = 0;
    for (int i = 0; i < TV_FRAME; i++) {
      if (!isfinite(out[i])) { rc = -2; break; }
      fo += (double)out[i] * out[i];
    }
    if (f >= 50) { sin2 += fs; sout2 += fo; }
  }
  if (!rc && !(sout2 * 10.0 > sin2)) rc = -4;
  memcpy(e->st, e->pristine, (size_t)e->st_size); /* durum ilk hâline döner */
  return rc;
}

void tv_get_stats(tv_engine *e, tv_stats *out) {
  if (!e || !out) return;
  *out = e->s;
  out->enabled = atomic_load(&e->want_on);
  out->active = e->active;
  out->auto_disabled = e->auto_disabled;
  out->music_mode = atomic_load(&e->music_mode);
  out->music_bleed = atomic_load(&e->music_bleed);
}
