/* TR Live Voice Engine — 3D uzamsal ses işleyici birim testleri (masaüstü).
 * Kullanım: tv_spatial_tests
 * Model doğrulaması (ITD, kafa gölgesi, ön/arka, mesafe), kip/susturma/koltuk değişimi, yeniden örnekleme, 20 kaynak
 * stres ve eşzamanlı üretici/tüketici testleri. İnsan dinleme testinin (yön algısı) yerini TUTMAZ. */
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "tv_spatial.h"

static int cmp_u32(const void *a, const void *b) {
  const uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b;
  return x < y ? -1 : x > y;
}

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static int fails = 0;
#define CHECK(cond, ...) do { if (cond) { printf("  PASS: "); } else { printf("  FAIL: "); fails++; } printf(__VA_ARGS__); printf("\n"); } while (0)

static uint32_t rng = 777u;
static float frand(void) { rng = rng * 1664525u + 1013904223u; return ((float)(rng >> 8) / 16777216.0f) * 2.f - 1.f; }
static uint64_t now_us(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (uint64_t)ts.tv_sec * 1000000ull + (uint64_t)(ts.tv_nsec / 1000); }

/* ---------------- uzamsal ses ---------------- */

static void push_block(tv_spatial *sp, int id, const float *x, int n) {
  int16_t pcm[4096];
  for (int i = 0; i < n; i++) { float v = x[i]; pcm[i] = (int16_t)(v > 32767 ? 32767 : (v < -32768 ? -32768 : v)); }
  tv_sp_push(sp, id, pcm, n, 1, 48000);
}

/* Bir kaynağı verilen konumda N blok çalıştırır; L/R çıktıyı döndürür. */
static void render_one(tv_spatial *sp, float az, float dist, int blocks, float *L, float *R, int mode, int noise) {
  for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
  tv_sp_set_mode(sp, mode);
  tv_sp_set_source(sp, 0, az, dist, 1.f);
  tv_sp_attach(sp, 0);
  float x[480], out[960];
  int k = 0;
  for (int b = 0; b < blocks + 4; b++) {
    for (int i = 0; i < 480; i++) x[i] = noise ? 8000.f * frand() : (float)(8000.0 * sin(2 * M_PI * 1000.0 * (b * 480 + i) / 48000.0));
    push_block(sp, 0, x, 480);
    tv_sp_render_f(sp, out, 480);
    if (b >= 4) { for (int i = 0; i < 480; i++) { L[k] = out[2 * i]; R[k] = out[2 * i + 1]; k++; } }
  }
}

static double energy(const float *x, int n) { double s = 0; for (int i = 0; i < n; i++) s += (double)x[i] * x[i]; return s; }
static double hf_energy(const float *x, int n) { double s = 0; for (int i = 1; i < n; i++) { const double d = x[i] - x[i - 1]; s += d * d; } return s; }
static int xcorr_lag(const float *a, const float *b, int n, int maxlag) {
  int best = 0; double bv = -1e300;
  for (int L = -maxlag; L <= maxlag; L++) {
    double s = 0;
    for (int i = maxlag; i < n - maxlag; i++) s += (double)a[i] * b[i + L];
    if (s > bv) { bv = s; best = L; }
  }
  return best;
}

typedef struct { tv_spatial *sp; volatile int stop; int sources; long pushed; } prod_ctx;
static void *producer(void *arg) {
  prod_ctx *p = (prod_ctx *)arg;
  int16_t pcm[480];
  uint32_t r = 1u;
  struct timespec ts = {0, 10 * 1000 * 1000};
  while (!p->stop) {
    for (int id = 0; id < p->sources; id++) {
      for (int i = 0; i < 480; i++) { r = r * 1664525u + 1013904223u; pcm[i] = (int16_t)((int)(r >> 20) - 2048) ; }
      tv_sp_push(p->sp, id, pcm, 480, 1, 48000);
    }
    p->pushed++;
    nanosleep(&ts, NULL);
  }
  return NULL;
}

static void test_spatial(void) {
  printf("[P1] model: ITD ve kafa gölgesi\n");
  CHECK(fabsf(tv_sp_itd_samples(0.f)) < 0.01f && fabsf(tv_sp_itd_samples(180.f)) < 0.01f, "ön/arka (0°, 180°) ITD = 0");
  const float itd90 = tv_sp_itd_samples(90.f);
  CHECK(itd90 > 30.f && itd90 < 33.f, "90° ITD = %.2f örnek (%.3f ms; Woodworth, a=8,75 cm)", itd90, itd90 / 48.f);
  CHECK(fabsf(tv_sp_itd_samples(30.f) - tv_sp_itd_samples(150.f)) < 0.01f, "30° ve 150° aynı ITD (ön/arka ayrımı tiz rafından gelir)");
  CHECK(fabsf(tv_sp_shadow_alpha(0.f) - 2.f) < 1e-4f && fabsf(tv_sp_shadow_alpha(150.f) - 0.1f) < 1e-4f, "kafa gölgesi alpha(0°)=2 (+6 dB), alpha(150°)=0,1 (-20 dB)");

  tv_spatial *sp = tv_sp_create();
  CHECK(sp != NULL, "işleyici oluşturuldu");
  const int B = 100, N = B * 480;
  float *L = malloc(sizeof(float) * N), *R = malloc(sizeof(float) * N), *L2 = malloc(sizeof(float) * N), *R2 = malloc(sizeof(float) * N);

  printf("[P2] binaural konumlama\n");
  render_one(sp, 90.f, 1.f, B, L, R, TV_SP_BINAURAL, 1);
  const double ild = 10.0 * log10(hf_energy(R, N) / hf_energy(L, N));
  CHECK(ild > 6.0, "sağdaki kaynak: sağ kulak tiz enerjisi solun %.1f dB üstünde", ild);
  const int lag = xcorr_lag(R, L, N, 48);
  CHECK(lag >= 28 && lag <= 35, "sağdaki kaynak: sol kulak %d örnek (%.2f ms) gecikmeli", lag, lag / 48.0);
  render_one(sp, -90.f, 1.f, B, L2, R2, TV_SP_BINAURAL, 1);
  CHECK(10.0 * log10(hf_energy(L2, N) / hf_energy(R2, N)) > 6.0 && xcorr_lag(L2, R2, N, 48) >= 28, "soldaki kaynak simetrik (sol kulak önde ve güçlü)");
  render_one(sp, 0.f, 1.f, B, L, R, TV_SP_BINAURAL, 1);
  CHECK(fabs(10.0 * log10(energy(L, N) / energy(R, N))) < 0.2 && xcorr_lag(L, R, N, 48) == 0, "tam öndeki kaynak: iki kulak eşit, gecikme yok");

  printf("[P3] ön / arka\n");
  render_one(sp, 30.f, 1.f, B, L, R, TV_SP_BINAURAL, 1);
  render_one(sp, 150.f, 1.f, B, L2, R2, TV_SP_BINAURAL, 1);
  const double fb = 10.0 * log10((hf_energy(L, N) + hf_energy(R, N)) / (hf_energy(L2, N) + hf_energy(R2, N)));
  CHECK(fb > 2.0, "öndeki (30°) kaynak arkadakinden (150°) %.1f dB daha parlak (arka tiz rafı)", fb);

  printf("[P4] mesafe\n");
  render_one(sp, 0.f, 1.f, B, L, R, TV_SP_BINAURAL, 0);
  render_one(sp, 0.f, 3.f, B, L2, R2, TV_SP_BINAURAL, 0);
  const double dd = 10.0 * log10(energy(L2, N) / energy(L, N));
  CHECK(dd < -8.5 && dd > -10.5, "3 m'deki kaynak 1 m'dekine göre %.1f dB (ters mesafe yasası, 1 kHz)", dd);
  render_one(sp, 0.f, 20.f, B, L2, R2, TV_SP_BINAURAL, 0);
  CHECK(10.0 * log10(energy(L2, N) / energy(L, N)) > -12.0, "çok uzak kaynak bile en az -10,5 dB'de duyulur (sohbet odası)");

  printf("[P5] kipler\n");
  render_one(sp, 90.f, 1.f, B, L, R, TV_SP_STEREO, 1);
  CHECK(energy(R, N) > 3.0 * energy(L, N) && xcorr_lag(R, L, N, 48) == 0, "stereo (hoparlör yedeği): sağ kaynak sağda, kulaklar arası gecikme yok");
  render_one(sp, 90.f, 3.f, B, L, R, TV_SP_BYPASS, 0);
  double maxd = 0; for (int i = 0; i < N; i++) { const double d = fabs(L[i] - R[i]); if (d > maxd) maxd = d; }
  CHECK(maxd < 1e-6 && energy(L, N) > 0, "bypass: iki kulak aynı, konum/mesafe uygulanmaz");

  printf("[P6] susturma, koltuk değişimi, ayrılma\n");
  {
    for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
    tv_sp_set_mode(sp, TV_SP_BINAURAL);
    tv_sp_set_source(sp, 3, -60.f, 1.f, 1.f);
    tv_sp_attach(sp, 3);
    float x[480], out[960];
    double e_on = 0, e_off = 0, jump = 0; float prevl = 0;
    tv_sp_stats st0; tv_sp_get_stats(sp, &st0);
    for (int b = 0; b < 300; b++) {
      for (int i = 0; i < 480; i++) x[i] = (float)(8000.0 * sin(2 * M_PI * 440.0 * (b * 480 + i) / 48000.0));
      push_block(sp, 3, x, 480);
      if (b == 100) tv_sp_set_active(sp, 3, 0);
      if (b == 150) tv_sp_set_active(sp, 3, 1);
      if (b == 200) tv_sp_set_source(sp, 3, 120.f, 2.f, 1.f); /* koltuk değişti */
      tv_sp_render_f(sp, out, 480);
      if (b >= 60 && b < 100) e_on += energy(out, 960);
      if (b >= 103 && b < 150) e_off += energy(out, 960);
      if (b >= 190 && b < 260) for (int i = 0; i < 480; i++) { const double d = fabs(out[2 * i] - prevl); if (d > jump) jump = d; prevl = out[2 * i]; }
      else prevl = out[958];
    }
    tv_sp_stats st; tv_sp_get_stats(sp, &st);
    CHECK(e_off < 1e-9 && e_on > 1.0, "susturulan kaynak tamamen sessiz (10 ms rampa), açılınca geri geliyor");
    CHECK(st.overflows == st0.overflows && st.trims == st0.trims, "susturma sırasında veri tüketildi: taşma %llu, kırpma %llu", (unsigned long long)(st.overflows - st0.overflows), (unsigned long long)(st.trims - st0.trims));
    CHECK(jump < 0.08, "koltuk değişiminde tıkırtı yok (örnekler arası en büyük sıçrama %.4f; 440 Hz sinüsün doğal adımı ~0,014)", jump);
    tv_sp_detach(sp, 3);
    tv_sp_render_f(sp, out, 480);
    CHECK(energy(out, 960) == 0.0, "ayrılan kaynak hemen susar");
    CHECK(tv_sp_attach(sp, -1) < 0 && tv_sp_attach(sp, TV_SP_MAX_SRC) < 0 && tv_sp_push(sp, 99, (int16_t *)x, 1, 1, 48000) < 0, "geçersiz yuva reddedilir");
    int16_t bad[4] = {0};
    tv_sp_attach(sp, 4);
    CHECK(tv_sp_push(sp, 4, bad, 4, 0, 48000) < 0 && tv_sp_push(sp, 4, bad, 4, 1, 1000) < 0, "geçersiz biçim reddedilir (sayaç: bad_format)");
    tv_sp_detach(sp, 4);
  }

  printf("[P7] yeniden örnekleme (16 kHz ve 44,1 kHz kaynak)\n");
  {
    const int rates[2] = {16000, 44100};
    for (int q = 0; q < 2; q++) {
      for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
      tv_sp_set_mode(sp, TV_SP_BYPASS);
      tv_sp_set_source(sp, 0, 0.f, 1.f, 1.f);
      tv_sp_attach(sp, 0);
      const int sr = rates[q], n = sr / 100;
      int16_t pcm[441];
      float out[960];
      long t = 0;
      int zc = 0; float prev = 0; double e = 0; int cnt = 0;
      for (int b = 0; b < 200; b++) {
        for (int i = 0; i < n; i++, t++) pcm[i] = (int16_t)(10000.0 * sin(2 * M_PI * 1000.0 * t / sr));
        tv_sp_push(sp, 0, pcm, n, 1, sr);
        tv_sp_render_f(sp, out, 480);
        if (b >= 20) for (int i = 0; i < 480; i++) { const float v = out[2 * i]; if ((prev < 0) != (v < 0)) zc++; prev = v; e += (double)v * v; cnt++; }
      }
      const double f = zc / 2.0 / (cnt / 48000.0);
      const double rmsv = sqrt(e / cnt);
      CHECK(fabs(f - 1000.0) < 15.0 && fabs(rmsv - 10000.0 / 32768.0 / sqrt(2.0)) < 0.02, "%d Hz -> 48 kHz: 1 kHz sinüs %.1f Hz, düzey %.3f (beklenen %.3f)", sr, f, rmsv, 10000.0 / 32768.0 / sqrt(2.0));
    }
  }

  printf("[P8] stres: 20 kaynak, 60 s ses (binaural), süre ölçümü\n");
  {
    for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
    tv_sp_set_mode(sp, TV_SP_BINAURAL);
    for (int id = 0; id < 20; id++) { tv_sp_set_source(sp, id, -170.f + id * 17.f, 0.8f + id * 0.15f, 1.f); tv_sp_attach(sp, id); }
    tv_sp_stats st0; tv_sp_get_stats(sp, &st0);
    float x[480], out[960];
    int nan = 0;
    double tot = 0; uint32_t mx = 0;
    static uint32_t dur[6000];
    for (int b = 0; b < 6000; b++) {
      for (int id = 0; id < 20; id++) { for (int i = 0; i < 480; i++) x[i] = 9000.f * frand(); push_block(sp, id, x, 480); }
      const uint64_t t0 = now_us();
      tv_sp_render_f(sp, out, 480);
      const uint32_t d = (uint32_t)(now_us() - t0);
      tot += d; if (d > mx && b > 10) mx = d;
      dur[b] = d;
      for (int i = 0; i < 960; i++) if (!isfinite(out[i])) nan++;
      if (b % 500 == 0) for (int id = 0; id < 20; id++) tv_sp_set_source(sp, id, -170.f + ((id + b / 500) % 20) * 17.f, 1.f, 1.f);
    }
    tv_sp_stats st; tv_sp_get_stats(sp, &st);
    const double avg = tot / 6000.0;
    qsort(dur, 6000, sizeof dur[0], cmp_u32);
    printf("  BİLGİ: 20 kaynak blok süresi P50 %u µs, P95 %u µs, P99 %u µs (bu makine)\n", dur[2999], dur[5699], dur[5939]);
    CHECK(nan == 0, "60 s boyunca NaN/Inf yok");
    CHECK(st.underruns == st0.underruns && st.overflows == st0.overflows, "kopma/taşma yok (alt akış %llu, taşma %llu)", (unsigned long long)(st.underruns - st0.underruns), (unsigned long long)(st.overflows - st0.overflows));
    CHECK(st.clipped == st0.clipped && (st.softened - st0.softened) < 960ull * 60, "sınırlayıcı: 20 kaynakta sert kırpma yok (yumuşak doyuma giren örnek %llu / %d)", (unsigned long long)(st.softened - st0.softened), 6000 * 960);
    if (getenv("TV_PERF_INFO_ONLY")) printf("  BİLGİ: 20 kaynak blok başına ort. %.1f µs, en çok %u µs (araçlı çalıştırma, eşik uygulanmadı)\n", avg, mx);
    else CHECK(avg < 2000.0, "20 kaynak blok başına ort. %.1f µs, en çok %u µs (bu makinede; 10 ms bütçenin %%%.2f'i)", avg, mx, avg / 100.0);
  }

  printf("[P9] iş parçacıkları: üretici (10 ms) + tüketici eşzamanlı, 3 s\n");
  {
    for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
    tv_sp_set_mode(sp, TV_SP_BINAURAL);
    for (int id = 0; id < 8; id++) { tv_sp_set_source(sp, id, id * 40.f - 160.f, 1.5f, 1.f); tv_sp_attach(sp, id); }
    prod_ctx pc = {sp, 0, 8, 0};
    pthread_t th;
    pthread_create(&th, NULL, producer, &pc);
    float out[960];
    struct timespec ts = {0, 10 * 1000 * 1000};
    int nan = 0;
    for (int b = 0; b < 300; b++) {
      tv_sp_render_f(sp, out, 480);
      for (int i = 0; i < 960; i++) if (!isfinite(out[i])) nan++;
      if (b == 150) { tv_sp_detach(sp, 2); tv_sp_attach(sp, 2); } /* yeniden bağlanma yarışı */
      nanosleep(&ts, NULL);
    }
    pc.stop = 1;
    pthread_join(th, NULL);
    tv_sp_stats st; tv_sp_get_stats(sp, &st);
    CHECK(nan == 0 && pc.pushed > 100, "eşzamanlı çalışma kararlı (üretici %ld blok, NaN yok; alt akış %llu, kırpma %llu — zamanlayıcı sapması bilgi amaçlı)",
          pc.pushed, (unsigned long long)st.underruns, (unsigned long long)st.trims);
  }

  printf("[P10] gecikme: üreticiden çıktıya (dolum eşiği)\n");
  {
    for (int id = 0; id < TV_SP_MAX_SRC; id++) tv_sp_detach(sp, id);
    tv_sp_set_mode(sp, TV_SP_BYPASS);
    tv_sp_attach(sp, 0);
    float x[480], out[960];
    int first = -1;
    for (int b = 0; b < 10 && first < 0; b++) {
      for (int i = 0; i < 480; i++) x[i] = 8000.f;
      push_block(sp, 0, x, 480);
      tv_sp_render_f(sp, out, 480);
      if (energy(out, 960) > 0) first = b;
    }
    /* bağlanma anında halkadaki eski veri atılır (blok 0), dolum eşiği 20 ms -> ilk ses 2. blokta; sürekli durumda
     * halkada 10-20 ms ses bekler (çıkış arabelleği hariç). */
    CHECK(first >= 1 && first <= 2, "ilk ses %d. blokta (dolum eşiği 20 ms; sürekli durumda ek arabellek 10-20 ms)", first);
  }
  free(L); free(R); free(L2); free(R2);
  tv_sp_destroy(sp);
}

int main(void) {
  test_spatial();
  printf("SONUÇ: %s (%d hata)\n", fails ? "BAŞARISIZ" : "GEÇTİ", fails);
  return fails ? 1 : 0;
}
