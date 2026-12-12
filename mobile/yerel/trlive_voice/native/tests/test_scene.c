/* TR Live Voice Engine — sahne sınıflandırıcı ve akıllı müzik koruma birim testleri (masaüstü).
 * Kullanım: tv_scene_tests <default.bin>
 * Sinyaller SENTETİKTİR (konuşma/müzik vekilleri). Gerçek kayıtlarla nesnel ölçüm: tools/audio_eval/ (rapor:
 * docs/SES_MOTORU_TEST_RAPORU.md). Bu testler bir insan dinleme testinin yerini TUTMAZ. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "tv_engine.h"
#include "tv_scene.h"

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static int fails = 0;
#define CHECK(cond, ...) do { if (cond) { printf("  PASS: "); } else { printf("  FAIL: "); fails++; } printf(__VA_ARGS__); printf("\n"); } while (0)

static void *read_file(const char *p, int *len) {
  FILE *f = fopen(p, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  void *b = malloc((size_t)n);
  if (fread(b, 1, (size_t)n, f) != (size_t)n) { free(b); fclose(f); return NULL; }
  fclose(f); *len = (int)n; return b;
}

static uint32_t rng = 777u;
static float frand(void) { rng = rng * 1664525u + 1013904223u; return ((float)(rng >> 8) / 16777216.0f) * 2.f - 1.f; }
static uint64_t now_us(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (uint64_t)ts.tv_sec * 1000000ull + (uint64_t)(ts.tv_nsec / 1000); }

/* ---- sentetik sinyaller (48 kHz, int16 ölçeği) ---- */

/* Müzik vekili: 3 sesli akor (her biri 6 harmonikli), 500 ms'de bir akor değişir; sürekli. */
static void gen_music(float *x, int n, float amp, long t0) {
  static const float roots[4] = {220.f, 261.63f, 196.f, 246.94f};
  static const float ratios[3] = {1.f, 1.25f, 1.5f};
  for (int i = 0; i < n; i++) {
    const long t = t0 + i;
    const int chord = (int)((t / 24000) % 4);
    const double ts = (double)t / 48000.0;
    double v = 0;
    for (int k = 0; k < 3; k++) {
      const double f = roots[chord] * ratios[k] * (1.0 + 0.001 * k); /* sabit hafif akort farkı (koro etkisi) */
      for (int h = 1; h <= 6; h++) v += sin(2 * M_PI * f * h * ts) / (double)h;
    }
    x[i] = (float)(amp * v / 6.0);
  }
}

/* Konuşma vekili: titreşimli perde (110-180 Hz) darbe dizisi + 3 formant, hece zarfı ve kelime arası duraklamalar. */
typedef struct { double y[6]; long next; long t; } sp_state;
static void gen_speech(sp_state *s, float *x, int n, float amp) {
  for (int i = 0; i < n; i++, s->t++) {
    const double ts = (double)s->t / 48000.0;
    const double f0 = 140.0 + 30.0 * sin(2 * M_PI * 0.7 * ts) + 10.0 * sin(2 * M_PI * 3.1 * ts);
    double p = 0;
    if (s->t >= s->next) { p = 1.0; s->next = s->t + (long)(48000.0 / f0); }
    const int syl = (int)(ts * 4.0);                       /* saniyede 4 hece */
    const double fa = 500 + 300 * ((syl * 7) % 5) / 4.0;   /* heceye göre formant */
    const double fb = 1200 + 900 * ((syl * 3) % 4) / 3.0;
    const double r = 0.96;
    double out = 0;
    const double fs[3] = {fa, fb, 2600.0};
    for (int k = 0; k < 3; k++) {
      const double c = 2 * r * cos(2 * M_PI * fs[k] / 48000.0);
      const double y = p + c * s->y[2 * k] - r * r * s->y[2 * k + 1];
      s->y[2 * k + 1] = s->y[2 * k];
      s->y[2 * k] = y;
      out += y / (k + 1);
    }
    const double ph = fmod(ts * 4.0, 1.0);
    double env = sin(M_PI * ph); env *= env;               /* hece zarfı */
    if (fmod(ts, 1.6) > 1.25) env = 0;                     /* kelime arası duraklama */
    x[i] = (float)(amp * env * out * 0.08);
  }
}

static void gen_noise(float *x, int n, float amp) { for (int i = 0; i < n; i++) x[i] = amp * frand(); }

/* Motoru bir sinyalle çalıştırıp sahne sayımını döndürür (son `tail` çerçeve). */
typedef void (*gen_fn)(float *x, int n, long t0, void *ctx);
static void run_engine(tv_engine *e, gen_fn g, void *ctx, int frames, int tail, int counts[6], float *out_all) {
  memset(counts, 0, sizeof(int) * 6);
  float buf[TV_FRAME];
  tv_stats st;
  for (int f = 0; f < frames; f++) {
    g(buf, TV_FRAME, (long)f * TV_FRAME, ctx);
    tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
    if (out_all) memcpy(out_all + (size_t)f * TV_FRAME, buf, sizeof buf);
    tv_get_stats(e, &st);
    if (f >= frames - tail && st.scene >= 0 && st.scene < 6) counts[st.scene]++;
  }
}

static void g_music(float *x, int n, long t0, void *c) { (void)c; gen_music(x, n, 6000.f, t0); }
static void g_speech(float *x, int n, long t0, void *c) { (void)t0; gen_speech((sp_state *)c, x, n, 9000.f); }
static void g_noise(float *x, int n, long t0, void *c) { (void)t0; (void)c; gen_noise(x, n, 2500.f); }
/* Durağan tonal gürültü: 100 Hz şebeke vızıltısı harmonikleri + 1,7 kHz fan ıslığı + geniş bant uğultu. */
static void g_hum(float *x, int n, long t0, void *c) {
  (void)c;
  for (int i = 0; i < n; i++) {
    const double ts = (double)(t0 + i) / 48000.0;
    double v = 0;
    for (int h = 1; h <= 8; h++) v += sin(2 * M_PI * 100.0 * h * ts) / h;
    v += 0.5 * sin(2 * M_PI * 1700.0 * ts);
    x[i] = (float)(1500.0 * v) + 600.f * frand();
  }
}
static void g_silence(float *x, int n, long t0, void *c) { (void)t0; (void)c; for (int i = 0; i < n; i++) x[i] = 0.5f * frand(); }
static void g_clicks(float *x, int n, long t0, void *c) {
  (void)c;
  for (int i = 0; i < n; i++) {
    const long t = t0 + i;
    const long ph = t % 48000;                                       /* saniyede bir kapı/tık */
    x[i] = ph < 300 ? 20000.f * expf(-(float)ph / 60.f) * frand() : 3.f * frand();
  }
}
typedef struct { sp_state sp; } mix_ctx;
static void g_mixed(float *x, int n, long t0, void *c) {
  float m[TV_FRAME];
  gen_speech(&((mix_ctx *)c)->sp, x, n, 9000.f);
  gen_music(m, n, 4000.f, t0);
  for (int i = 0; i < n; i++) x[i] += m[i];
}
static void g_music_noise(float *x, int n, long t0, void *c) {
  (void)c;
  gen_music(x, n, 6000.f, t0);
  for (int i = 0; i < n; i++) x[i] += 1200.f * frand();
}

/* Gecikme hizalı SI-SDR (dB): y'nin ref'e (gecikme d) ölçek bağımsız benzerliği. */
static double si_sdr(const float *ref, const float *y, int n, int d, int from) {
  double rr = 0, ry = 0;
  for (int i = from; i < n; i++) { rr += (double)ref[i - d] * ref[i - d]; ry += (double)ref[i - d] * y[i]; }
  const double a = ry / (rr + 1e-9);
  double es = 0, ee = 0;
  for (int i = from; i < n; i++) { const double t = a * ref[i - d]; es += t * t; ee += (y[i] - t) * (y[i] - t); }
  return 10.0 * log10(es / (ee + 1e-9));
}

static int argmax6(const int c[6]) { int b = 0; for (int i = 1; i < 6; i++) if (c[i] > c[b]) b = i; return b; }

static const void *g_bd; /* model verisi (taze motor oluşturmak için) */
static int g_ld;
static void test_scene_and_music(tv_engine *e, tv_engine *e2) {
  int c[6];
  printf("[S1] sahne sınıflandırıcı (sentetik vekiller, son 2 s çoğunluk)\n");
  tv_set_enabled(e, 1);
  tv_set_music_mode(e, 1);
  tv_set_music_bleed(e, 0);
  struct { const char *name; gen_fn g; int want; } cases[] = {
    {"müzik (akor dizisi)", g_music, TV_SCENE_MUSIC},
    {"beyaz gürültü", g_noise, TV_SCENE_NOISE},
    {"sessizlik", g_silence, TV_SCENE_SILENCE},
  };
  for (unsigned k = 0; k < sizeof cases / sizeof cases[0]; k++) {
    tv_set_enabled(e, 0); float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_set_enabled(e, 1); /* temiz başlangıç */
    run_engine(e, cases[k].g, NULL, 500, 200, c, NULL);
    CHECK(argmax6(c) == cases[k].want, "%s -> %s (sessizlik %d, konuşma %d, müzik %d, gürültü %d, darbe %d, karma %d)",
          cases[k].name, tv_scene_name(argmax6(c)), c[0], c[1], c[2], c[3], c[4], c[5]);
  }
  {
    tv_set_enabled(e, 0); float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_set_enabled(e, 1);
    run_engine(e, g_hum, NULL, 800, 300, c, NULL);
    CHECK(c[TV_SCENE_MUSIC] + c[TV_SCENE_MIXED] == 0, "durağan tonal gürültü (vızıltı + fan ıslığı) müzik sanılmadı, son 3 s: %s (sessizlik %d, konuşma %d, müzik %d, gürültü %d, darbe %d, karma %d)",
          tv_scene_name(argmax6(c)), c[0], c[1], c[2], c[3], c[4], c[5]);
  }
  {
    sp_state sp; memset(&sp, 0, sizeof sp);
    tv_set_enabled(e, 0); float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_set_enabled(e, 1);
    run_engine(e, g_speech, &sp, 500, 200, c, NULL);
    CHECK(c[TV_SCENE_MUSIC] + c[TV_SCENE_MIXED] < 20, "konuşma vekili müzik sanılmadı (müzik %d, karma %d / 200; konuşma %d, sessizlik %d)",
          c[TV_SCENE_MUSIC], c[TV_SCENE_MIXED], c[TV_SCENE_SPEECH], c[TV_SCENE_SILENCE]);
  }
  {
    tv_set_enabled(e, 0); float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_set_enabled(e, 1);
    run_engine(e, g_clicks, NULL, 500, 500, c, NULL);
    CHECK(c[TV_SCENE_TRANSIENT] > 0 && c[TV_SCENE_MUSIC] == 0 && c[TV_SCENE_MIXED] == 0,
          "kapı/tık darbeleri -> darbe (%d çerçeve), müzik sanılmadı (müzik %d, karma %d)", c[TV_SCENE_TRANSIENT], c[TV_SCENE_MUSIC], c[TV_SCENE_MIXED]);
  }
  {
    mix_ctx mc; memset(&mc, 0, sizeof mc);
    tv_set_enabled(e, 0); float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_set_enabled(e, 1);
    run_engine(e, g_mixed, &mc, 600, 300, c, NULL);
    CHECK(c[TV_SCENE_MUSIC] + c[TV_SCENE_MIXED] > 150, "konuşma + müzik -> müzik/karma (müzik %d, karma %d, konuşma %d / 300)",
          c[TV_SCENE_MUSIC], c[TV_SCENE_MIXED], c[TV_SCENE_SPEECH]);
  }

  printf("[S2] akıllı müzik koruma etkisi (müzik + gürültü, gecikme hizalı SI-SDR, temiz müziğe göre)\n");
  const int F = 700, N = F * TV_FRAME;
  float *clean = malloc(sizeof(float) * N), *y0 = malloc(sizeof(float) * N), *y1 = malloc(sizeof(float) * N);
  gen_music(clean, N, 6000.f, 0);
  /* aynı gürültü dizisi iki çalıştırmada: rng sabitlenir */
  tv_set_music_mode(e, 0); tv_set_music_mode(e2, 1);
  tv_set_enabled(e, 0); tv_set_enabled(e2, 0);
  { float z[TV_FRAME] = {0}; tv_process(e, 3, TV_FRAME, z, TV_FRAME); tv_process(e2, 3, TV_FRAME, z, TV_FRAME); }
  tv_set_enabled(e, 1); tv_set_enabled(e2, 1);
  rng = 4242u; run_engine(e, g_music_noise, NULL, F, 1, c, y0);
  rng = 4242u; run_engine(e2, g_music_noise, NULL, F, 1, c, y1);
  const double s_in = 10.0 * log10(1.0 / (1200.0 * 1200.0 / 3.0) * 6000.0 * 6000.0 * 0.1); (void)s_in;
  const double q0 = si_sdr(clean, y0, N, 960, 300 * TV_FRAME), q1 = si_sdr(clean, y1, N, 960, 300 * TV_FRAME);
  tv_stats st; tv_get_stats(e2, &st);
  CHECK(q1 > q0 + 1.5, "müzik koruma AÇIK: SI-SDR %.2f dB, KAPALI: %.2f dB (fark %+.2f dB; alt sınır %.2f, sahne %s)",
        q1, q0, q1 - q0, st.music_floor, tv_scene_name(st.scene));
  /* Bit düzeyinde karşılaştırmalar aynı başlangıç durumundan yapılır: iki TAZE motor (müzik koruma kapalı / açık).
   * (v2.172'den önce "kapat + bir çerçeve + aç" motoru sıfırlıyordu; artık hızlı kapat-aç RNNoise'u sıfırlamaz,
   * hizalı devam eder — bkz. tv_set_enabled.) */
  {
    /* Oda müziği hoparlörden çalıyor (sızma riski): koruma uygulanmaz, çıktı KAPALI ile birebir aynı. */
    tv_engine *f0 = tv_create(g_bd, g_ld, NULL, 0), *f1 = tv_create(g_bd, g_ld, NULL, 0);
    tv_set_music_mode(f1, 1); tv_set_music_bleed(f1, 1); tv_set_enabled(f0, 1); tv_set_enabled(f1, 1);
    rng = 99u; run_engine(f0, g_music_noise, NULL, 400, 1, c, y0);
    rng = 99u; run_engine(f1, g_music_noise, NULL, 400, 1, c, y1);
    CHECK(f0 && f1 && memcmp(y0, y1, sizeof(float) * 400 * TV_FRAME) == 0, "sızma riski (hoparlörden oda müziği): koruma yok, çıktı KAPALI ile bit düzeyinde aynı");
    tv_destroy(f0); tv_destroy(f1);
  }
  {
    /* Müzik koruma AÇIK ama sahne gürültü: alt sınır 0 kalır, çıktı KAPALI ile bit düzeyinde aynı. */
    tv_engine *f0 = tv_create(g_bd, g_ld, NULL, 0), *f1 = tv_create(g_bd, g_ld, NULL, 0);
    tv_set_music_mode(f1, 1); tv_set_enabled(f0, 1); tv_set_enabled(f1, 1);
    rng = 7u; run_engine(f0, g_noise, NULL, 300, 1, c, y0);
    rng = 7u; run_engine(f1, g_noise, NULL, 300, 1, c, y1);
    CHECK(f0 && f1 && memcmp(y0, y1, sizeof(float) * 300 * TV_FRAME) == 0, "gürültü sahnesinde müzik koruma AÇIK/KAPALI çıktısı bit düzeyinde aynı (gürültü bastırma zayıflamadı)");
    tv_destroy(f0); tv_destroy(f1);
  }
  {
    /* Süre: sınıflandırıcının çerçeve başına ek maliyeti */
    tv_scene *sc = malloc(sizeof(tv_scene));
    tv_scene_init(sc);
    float x[TV_FRAME];
    gen_music(x, TV_FRAME, 6000.f, 0);
    const uint64_t t0 = now_us();
    for (int i = 0; i < 3000; i++) tv_scene_update(sc, x, 0.5f);
    const double us = (double)(now_us() - t0) / 3000.0;
    /* qemu/valgrind altında süre ölçüm değildir: TV_PERF_INFO_ONLY=1 ise yalnız bilgi (eşik ctest x86_64'te uygulanır). */
    if (getenv("TV_PERF_INFO_ONLY")) printf("  BİLGİ: sahne sınıflandırıcı çerçeve başına %.1f µs (araçlı çalıştırma, eşik uygulanmadı)\n", us);
    else CHECK(us < 500.0, "sahne sınıflandırıcı çerçeve başına %.1f µs (bu makinede; 10 ms bütçenin %%%.2f'i)", us, us / 100.0);
    free(sc);
  }
  free(clean); free(y0); free(y1);
  tv_set_music_mode(e, 0); tv_set_music_mode(e2, 0);
}

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "kullanım: %s default.bin\n", argv[0]); return 2; }
  int ld = 0; void *bd = read_file(argv[1], &ld);
  char err[128] = {0};
  tv_engine *e = bd ? tv_create(bd, ld, err, sizeof err) : NULL;
  tv_engine *e2 = bd ? tv_create(bd, ld, err, sizeof err) : NULL;
  if (!e || !e2) { printf("FAIL: model yüklenemedi %s\n", err); return 1; }
  g_bd = bd; g_ld = ld;
  test_scene_and_music(e, e2);
  tv_destroy(e); tv_destroy(e2); free(bd);
  printf("SONUÇ: %s (%d hata)\n", fails ? "BAŞARISIZ" : "GEÇTİ", fails);
  return fails ? 1 : 0;
}
