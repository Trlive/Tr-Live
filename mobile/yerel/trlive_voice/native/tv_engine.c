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
/* Kuru sinyal gecikme hattı (2'nin kuvveti; en büyük hizalama gecikmesi 960 + bir çerçeve 480 sığar). */
#define TV_HIST 2048
#define TV_HIST_MASK (TV_HIST - 1)
/* Islak çıkışın geçerli sayılması için RNNoise'un sıfırlamadan sonra en az çalışması gereken çerçeve (çıkış girişin
 * 2 çerçeve gerisindedir; 5 çerçeve = 50 ms, VAD de bu sürede oturur). */
#define TV_MIN_WARM 5
/* Zaman kaydırma (20 ms gecikme ekleme/çıkarma) yalnız konuşmasız anda yapılır: son 4 çerçeve hem enerji olarak
 * sessiz (1 s'lik en düşük düzeyin en fazla 6 dB üstü veya -60 dBFS altı) hem RNNoise VAD < 0,3 olmalı. 1 s içinde
 * böyle bir an gelmezse ölçütlerden biri yeter; 3 s'de zorunlu kaydırılır (sayılır: shifts_forced). */
#define TV_SHIFT_BITS 0xFu
#define TV_VAD_QUIET 0.3f
#define TV_WAIT_RELAX 100
#define TV_WAIT_FORCE 300
#define TV_FLOOR_N 100
#define TV_ABS_QUIET 1074.f /* -60 dBFS ortalama kare (16 bit ölçek: (32768 * 1e-3)^2) */

/* Konuşma düzeyi telafisi. RNNoise, gürültülü bantlarda konuşmanın bir kısmını da kısar: aynı kayıtta konuşma bileşeni
 * sabit gürültü / kalabalıkta 1,8-2,5 dB, sessiz odada 0,4 dB düşer (tools/audio_eval, speech_gain_db). APM'nin otomatik
 * kazancı (AGC1) RNNoise'tan ÖNCE çalıştığı için bu kaybı geri alan bir aşama yoktu. Telafi:
 *  - Yalnız RNNoise'un konuşmadan emin olduğu çerçevelerde (hizalı son 4 çerçevenin VAD'ı > 0,8) öğrenir.
 *  - Girişteki konuşma enerjisi = giriş enerjisi - konuşmasız anlardan izlenen gürültü enerjisi; çıkıştaki de aynı
 *    şekilde. Oran konuşmanın kaybını verir; kaldırılan gürültü bu orana karışmaz (gürültü geri yükseltilmez).
 *  - Tek, geniş bantlı, yavaş değişen kazançtır (konuşma/artık oranı değişmez, pompalama yapmaz); hiçbir zaman kısmaz,
 *    en fazla +3 dB. Gürültü tahmini oturmadan (en az 200 ms konuşmasız an) ve 0,5 s konuşma görülmeden 0 dB'dir.
 *  - Tepe koruması: kazançlı çıkış 30000'i (-0,8 dBFS) geçmez; kazanç değişimi çerçeve boyunca doğrusal yayılır.
 *  - Bastırılamayan gürültüde (kalabalık uğultusu, arka plan müziği: çıkışta konuşma ile artık arası < 25 dB) telafi
 *    orantılı azalır, 15 dB'de sıfırdır: duyulur artığı konuşmayla birlikte yükseltmesin. */
#define TV_MK_MAX_DB 3.0f
#define TV_MK_VAD_SPEECH 0.8f
#define TV_MK_VAD_PAUSE 0.2f
#define TV_MK_FORGET 0.995    /* konuşma toplamlarında unutma (~200 konuşma çerçevesi = 2 s) */
#define TV_MK_NOISE_A 0.05f   /* gürültü enerjisi üstel ortalaması */
#define TV_MK_MIN_PAUSE 20
#define TV_MK_MIN_SPEECH 50
#define TV_MK_PEAK 30000.f
#define TV_MK_SNR_LO 15.f      /* çıkış konuşma/artık (dB): bunun altında telafi yok */
#define TV_MK_SNR_HI 25.f      /* bunun üstünde tam telafi */

/* Çıkış kipi. DRY0: kuru, gecikmesiz (yapay zekâ kapalı; ek gecikme yok). WET: RNNoise çıkışı (girişin `dly` örnek
 * gerisinde). DRYD: kuru ama ıslakla aynı gecikmede (hizalı). WET <-> DRYD geçişi hizalı çapraz geçiştir (zaman kayması
 * yok); DRY0 <-> WET/DRYD geçişi 20 ms'lik zaman kaydırmasıdır ve yalnız konuşmasız anda yapılır. */
enum { TV_M_DRY0 = 0, TV_M_WET = 1, TV_M_DRYD = 2 };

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
  int mode;                 /* TV_M_DRY0 / TV_M_WET / TV_M_DRYD */
  int rnn_on;               /* RNNoise şu an çalışıyor mu (durumu geçerli) */
  int warm;                 /* sıfırlamadan beri RNNoise'un çalıştığı çerçeve */
  int wait;                 /* bekleyen zaman kaydırması için geçen çerçeve */
  int dly;                  /* bu hızda ıslak yolun gecikmesi (örnek): 48k 960; 32k/16k yeniden örnekleyici dahil */
  int auto_disabled;
  unsigned char ring[100];  /* son 100 çerçevenin bütçe aşımı (0/1) */
  int ring_pos, ring_sum;
  float dry[TV_MAX_IN];
  float wet[TV_MAX_IN];
  float dd[TV_MAX_IN];      /* `dly` örnek geciktirilmiş kuru sinyal (ıslakla hizalı) */
  float hist[TV_HIST];      /* kuru sinyal gecikme hattı */
  unsigned hpos;
  float e_ring[TV_FLOOR_N]; /* son 1 s çerçeve enerjileri (sessizlik tabanı) */
  int e_pos, e_cnt;
  unsigned q_bits, v_bits;  /* son çerçevelerin sessiz / konuşmasız bitleri (bit 0 = bu çerçeve) */

  /* Akıllı müzik koruma (yalnız ses iş parçacığı) */
  tv_scene scene;
  int scene_on;             /* sınıflandırıcı şu an çalışıyor mu (kapalıyken sıfırlanır) */
  float floor_cur;          /* uygulanan alt sınır */

  /* Konuşma düzeyi telafisi (yalnız ses iş parçacığı; bkz. TV_MK_*) */
  float vad_h[4];           /* son 4 çerçevenin VAD'ı (çıkış girişin 2-3 çerçeve gerisinde) */
  double mk_sin, mk_sout;   /* konuşma çerçevelerinde giriş / çıkış konuşma enerjisi (unutmalı toplam) */
  float mk_so;              /* çıkış konuşma enerjisinin üstel ortalaması (artığa oranı için) */
  float mk_nin, mk_nout;    /* konuşmasız çerçevelerde giriş / çıkış gürültü enerjisi */
  int mk_npause, mk_nspeech;
  float mk_g;               /* uygulanan doğrusal kazanç (son çerçevenin sonu) */

  /* İstatistik (ses iş parçacığı yazar, okuma kaba anlık görüntüdür) */
  tv_stats s;
  uint64_t (*now_us)(void);
};

static void reset_stream(tv_engine *e, int n);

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
  reset_stream(e, 0);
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

/* Bu hızda ıslak yolun toplam gecikmesi (örnek, giriş hızında): RNNoise 960 örnek @48k = 2 çerçeve; 32/16 kHz'de
 * yükseltme + indirme süzgeçlerinin grup gecikmesi eklenir (tv_rs_delay_out; testte ölçülerek doğrulanır). */
static int align_delay(tv_engine *e, int n) {
  if (n == TV_FRAME) return 2 * TV_FRAME;
  const tv_rs *up = n == 320 ? &e->up32 : &e->up16, *down = n == 320 ? &e->down32 : &e->down16;
  const double d = 2.0 * n + tv_rs_delay_out(up) * (double)n / (double)TV_FRAME + tv_rs_delay_out(down);
  return (int)d; /* 32 kHz'de 720,5 -> 720 (ölçülen en iyi hizalama 720; yarım örnek farkı ihmal edilebilir) */
}

/* Kuru gecikme hattı, sessizlik tabanı ve kip: biçim/hız değişiminde (ve oluşturulunca) temiz başlangıç. */
static void reset_stream(tv_engine *e, int n) {
  e->cur_frames = n;
  e->mode = TV_M_DRY0;
  e->rnn_on = 0;
  e->warm = 0;
  e->wait = 0;
  memset(e->hist, 0, sizeof e->hist);
  e->hpos = 0;
  e->e_pos = e->e_cnt = 0;
  e->q_bits = e->v_bits = 0;
  e->dly = n > 0 ? align_delay(e, n) : 2 * TV_FRAME;
}

static void mk_reset(tv_engine *e) {
  memset(e->vad_h, 0, sizeof e->vad_h);
  e->mk_sin = e->mk_sout = 0;
  e->mk_so = 0.f;
  e->mk_nin = e->mk_nout = 0.f;
  e->mk_npause = e->mk_nspeech = 0;
  e->mk_g = 1.f;
  e->s.makeup_db = 0.f;
}

/* Konuşma düzeyi telafisi: ıslak çerçeveyi (e->wet) yerinde ölçekler ve tahmini günceller. dd = hizalı kuru giriş. */
static void makeup_step(tv_engine *e, int n, float vad) {
  e->vad_h[3] = e->vad_h[2]; e->vad_h[2] = e->vad_h[1]; e->vad_h[1] = e->vad_h[0]; e->vad_h[0] = vad;
  float vmin = e->vad_h[0], vmax = e->vad_h[0];
  for (int i = 1; i < 4; i++) { if (e->vad_h[i] < vmin) vmin = e->vad_h[i]; if (e->vad_h[i] > vmax) vmax = e->vad_h[i]; }
  double ein = 0, eout = 0;
  float pk = 0.f;
  for (int i = 0; i < n; i++) {
    ein += (double)e->dd[i] * e->dd[i];
    eout += (double)e->wet[i] * e->wet[i];
    const float a = fabsf(e->wet[i]);
    if (a > pk) pk = a;
  }
  ein /= n; eout /= n;
  if (e->warm >= TV_MIN_WARM + 4) {
    if (vmax < TV_MK_VAD_PAUSE) {
      if (e->mk_npause == 0) { e->mk_nin = (float)ein; e->mk_nout = (float)eout; }
      else { e->mk_nin += TV_MK_NOISE_A * ((float)ein - e->mk_nin); e->mk_nout += TV_MK_NOISE_A * ((float)eout - e->mk_nout); }
      if (e->mk_npause < 1000000) e->mk_npause++;
    } else if (vmin > TV_MK_VAD_SPEECH && e->mk_npause >= TV_MK_MIN_PAUSE && ein > 2.0 * e->mk_nin && ein > TV_ABS_QUIET) {
      const double si = ein - e->mk_nin;
      double so = eout - e->mk_nout;
      if (so < 0.1 * si) so = 0.1 * si; /* çıkışta konuşma neredeyse yok: tek çerçeve oranı uçurmasın */
      e->mk_sin = e->mk_sin * TV_MK_FORGET + si;
      e->mk_sout = e->mk_sout * TV_MK_FORGET + so;
      e->mk_so = e->mk_nspeech == 0 ? (float)so : e->mk_so + 0.02f * ((float)so - e->mk_so);
      if (e->mk_nspeech < 1000000) e->mk_nspeech++;
    }
  }
  float target_db = 0.f;
  if (e->mk_nspeech >= TV_MK_MIN_SPEECH && e->mk_sout > 0) {
    target_db = (float)(10.0 * log10(e->mk_sin / e->mk_sout));
    if (!(target_db > 0.f)) target_db = 0.f; /* NaN dahil */
    if (target_db > TV_MK_MAX_DB) target_db = TV_MK_MAX_DB;
    const float snr = 10.f * log10f((e->mk_so + 1.f) / (e->mk_nout + 1.f));
    float k = (snr - TV_MK_SNR_LO) / (TV_MK_SNR_HI - TV_MK_SNR_LO);
    if (!(k > 0.f)) k = 0.f;
    if (k > 1.f) k = 1.f;
    target_db *= k;
  }
  /* Hedefe yumuşak yaklaşma (~0,2 s) ve tepe koruması (çerçevenin başı da sonu da sınırı aşmasın). */
  float g1 = e->mk_g + 0.05f * (powf(10.f, target_db / 20.f) - e->mk_g);
  float g0 = e->mk_g;
  if (pk > 0.f) {
    const float lim = TV_MK_PEAK / pk;
    if (g1 > lim) g1 = lim;
    if (g0 > lim) g0 = lim;
  }
  if (g1 < 1.f) g1 = 1.f;
  if (g0 < 1.f) g0 = 1.f;
  if (g0 != 1.f || g1 != 1.f) {
    const float inv = 1.f / (float)n;
    for (int i = 0; i < n; i++) e->wet[i] *= g0 + (g1 - g0) * ((float)i * inv);
  }
  e->mk_g = g1;
  e->s.makeup_db = 20.f * log10f(g1);
}

/* RNNoise (yeniden) başlar: model, yeniden örnekleyiciler ve müzik koruma temiz başlar (bellek ayırmadan). */
static void rnn_start(tv_engine *e, int n) {
  memcpy(e->st, e->pristine, (size_t)e->st_size);
  if (n == 320) { tv_rs_reset(&e->up32); tv_rs_reset(&e->down32); }
  if (n == 160) { tv_rs_reset(&e->up16); tv_rs_reset(&e->down16); }
  e->floor_cur = 0.f;
  if (e->scene_on) { tv_scene_reset(&e->scene); e->scene_on = 0; }
  mk_reset(e);
  e->rnn_on = 1;
  e->warm = 0;
}

/* Zaman kaydırması (20 ms ekleme/çıkarma) şimdi yapılabilir mi? Kaydırmada tekrarlanan / atlanan bölüm son 2 çerçeve
 * (+32/16 kHz'de süzgeç gecikmesi) olduğu için son 4 çerçeveye bakılır. */
static int shift_ok(tv_engine *e, int have_vad) {
  const int q = (e->q_bits & TV_SHIFT_BITS) == TV_SHIFT_BITS;
  const int v = have_vad && (e->v_bits & TV_SHIFT_BITS) == TV_SHIFT_BITS;
  int ok = have_vad ? ((q && v) || (e->wait >= TV_WAIT_RELAX && (q || v))) : (q || e->wait >= TV_WAIT_RELAX);
  if (!ok && e->wait >= TV_WAIT_FORCE) { ok = 1; e->s.shifts_forced++; }
  if (ok) e->s.shifts++;
  return ok;
}

static const float *src_of(const tv_engine *e, int mode) {
  return mode == TV_M_WET ? e->wet : (mode == TV_M_DRYD ? e->dd : e->dry);
}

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
   * ve çok kanallı yakalama dokunulmadan geçer: kanca yalnız kanal 0'ı verir; yalnız onu işlemek kanalları
   * tutarsızlaştırır (WebRTC sonra ortalama alarak tek kanala indirir: bastırma yarıya düşer). Stereo veri asla
   * mono sayılmaz. */
  const int n = num_frames;
  const int ok_rate = (n == TV_FRAME || n == 320 || n == 160) && buf_len >= n;
  if (!ok_rate || atomic_load(&e->channels) != 1) {
    e->s.frames_bad_format++;
    e->s.frames_bypassed++;
    if (e->cur_frames != 0 || e->mode != TV_M_DRY0) reset_stream(e, 0);
    return 0;
  }
  if (n != e->cur_frames) reset_stream(e, n); /* hız değişti (WebRTC Reset): her şey temiz başlar */

  /* 1) Kuru çerçeve: NaN/Inf temizliği, gecikme hattı, sessizlik ölçüsü (her çerçevede; ucuz). */
  double es = 0;
  for (int i = 0; i < n; i++) {
    float v = buf[i];
    if (!isfinite(v)) { v = 0.f; e->s.nonfinite_fixed++; }
    e->dry[i] = v;
    es += (double)v * v;
    e->hist[(e->hpos + (unsigned)i) & TV_HIST_MASK] = v;
  }
  for (int i = 0; i < n; i++) e->dd[i] = e->hist[(e->hpos + (unsigned)i - (unsigned)e->dly) & TV_HIST_MASK];
  e->hpos = (e->hpos + (unsigned)n) & TV_HIST_MASK;
  const float en = (float)(es / n);
  e->e_ring[e->e_pos] = en;
  e->e_pos = (e->e_pos + 1) % TV_FLOOR_N;
  if (e->e_cnt < TV_FLOOR_N) e->e_cnt++;
  float fl_e = en;
  for (int i = 0; i < e->e_cnt; i++) if (e->e_ring[i] < fl_e) fl_e = e->e_ring[i];
  e->q_bits = (e->q_bits << 1) | (unsigned)(en <= 4.f * fl_e || en < TV_ABS_QUIET);

  /* 2) RNNoise gerekli mi: istenince, ıslak çıkış verilirken ve (normal) kapanışta gecikme kaldırılana kadar VAD için.
   * Süre bütçesi aşıldıysa kapanışta RNNoise çalıştırılmaz (cihaz yetişemiyor); sessizlik ölçüsü yeter. */
  const int need = want || e->mode == TV_M_WET || (e->mode == TV_M_DRYD && !e->auto_disabled);
  if (!need) e->rnn_on = 0;
  else if (!e->rnn_on) rnn_start(e, n);

  if (e->mode == TV_M_DRY0 && want) e->wait++;
  else if (e->mode == TV_M_DRYD && !want) e->wait++;
  else e->wait = 0;

  if (!e->rnn_on && e->mode == TV_M_DRY0) { e->v_bits <<= 1; e->s.frames_bypassed++; return 0; }

  /* 3) RNNoise (gerekirse). */
  const uint64_t t0 = e->now_us();
  float vad = 0.f;
  const int ran = e->rnn_on;
  if (ran) {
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
    e->warm++;
    makeup_step(e, n, vad);
    e->s.frames_processed++;
    e->s.vad = vad;
  } else {
    e->s.frames_bypassed++;
  }
  e->v_bits = (e->v_bits << 1) | (unsigned)(ran && vad < TV_VAD_QUIET);

  /* 4) Kip geçişi. */
  const int from = e->mode;
  int instant = 0;
  switch (e->mode) {
    case TV_M_DRY0:
      if (want && e->rnn_on) {
        if (e->s.frames_in == 1) { e->mode = TV_M_WET; instant = 1; } /* akışın ilk çerçevesi: kaydırılacak geçmiş yok */
        else if (e->warm >= TV_MIN_WARM && shift_ok(e, 1)) e->mode = TV_M_WET;
      }
      break;
    case TV_M_WET:
      if (!want) e->mode = TV_M_DRYD; /* hizalı: atlama/tekrar yok */
      break;
    case TV_M_DRYD:
      if (want && e->rnn_on && e->warm >= TV_MIN_WARM) e->mode = TV_M_WET; /* hizalı */
      else if (!want && shift_ok(e, e->rnn_on)) e->mode = TV_M_DRY0; /* konuşmasız anda 20 ms çıkarılır */
      break;
  }

  /* 5) Çıkış: aynı kipte doğrudan; kip değiştiyse bir çerçevelik (10 ms) doğrusal çapraz geçiş. */
  const float *a = src_of(e, from), *b = src_of(e, e->mode);
  if (from == e->mode || instant) {
    for (int i = 0; i < n; i++) buf[i] = clamp16(b[i]);
  } else {
    const float inv = 1.f / (float)n;
    for (int i = 0; i < n; i++) {
      const float g = (float)i * inv; /* 0 -> 1 */
      buf[i] = clamp16(g * b[i] + (1.f - g) * a[i]);
    }
  }
  if (e->mode == TV_M_DRY0 && !want) e->rnn_on = 0; /* gecikme kaldırıldı: RNNoise durur */
  const uint64_t dt = e->now_us() - t0;

  /* İstatistik + süre bütçesi denetimi (yalnız RNNoise çalıştığında) */
  if (ran) {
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
      if (e->ring_sum > atomic_load(&e->overrun_limit)) {
        e->auto_disabled = 1;       /* bir sonraki çerçevede hizalı kapanış başlar */
      }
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
  out->active = e->mode == TV_M_WET || (e->mode == TV_M_DRY0 && e->rnn_on);
  out->delayed = e->mode != TV_M_DRY0;
  out->delay_samples = e->mode != TV_M_DRY0 ? e->dly : 0;
  out->auto_disabled = e->auto_disabled;
  out->music_mode = atomic_load(&e->music_mode);
  out->music_bleed = atomic_load(&e->music_bleed);
}
