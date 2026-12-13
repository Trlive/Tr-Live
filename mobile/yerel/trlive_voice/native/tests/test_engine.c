/* TR Live Voice Engine birim testleri (masaüstü). Kullanım: tv_tests <default.bin> <little.bin>
 * Her test PASS/FAIL yazar; herhangi biri başarısızsa çıkış kodu 1'dir. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "tv_engine.h"
#include "tv_resample.h"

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

static uint32_t rng = 12345u;
static float frand(void) { rng = rng * 1664525u + 1013904223u; return ((float)(rng >> 8) / 16777216.0f) * 2.f - 1.f; }
static float rms(const float *x, int n) { double s = 0; for (int i = 0; i < n; i++) s += (double)x[i] * x[i]; return (float)sqrt(s / n + 1e-12); }
static float db(float a, float b) { return 20.f * log10f((a + 1e-9f) / (b + 1e-9f)); }

/* 120 Hz ötümlü ünlü benzeri sinyal: darbe dizisi + iki formant rezonatörü (konuşma vekili; insan dinleme testinin yerini TUTMAZ). */
static void vowel_sr(float *out, int n, float amp, int sr) {
  static float y1a, y2a, y1b, y2b; int period = sr / 120;
  const float r = 0.97f;
  const float wa = 2.f * (float)M_PI * 700.f / sr, wb = 2.f * (float)M_PI * 1200.f / sr;
  static long t = 0;
  for (int i = 0; i < n; i++, t++) {
    float x = (t % period) == 0 ? 1.f : 0.f;
    float ya = x + 2.f * r * cosf(wa) * y1a - r * r * y2a; y2a = y1a; y1a = ya;
    float yb = x + 2.f * r * cosf(wb) * y1b - r * r * y2b; y2b = y1b; y1b = yb;
    float env = 0.6f + 0.4f * sinf(2.f * (float)M_PI * 3.f * (float)t / sr); /* hece ritmi */
    out[i] = amp * env * (ya + 0.7f * yb) * 0.05f * (48000.f / sr); /* darbe enerjisi hızdan bağımsız kalsın */
  }
}
static void vowel(float *out, int n, float amp) { vowel_sr(out, n, amp, TV_SAMPLE_RATE); }

/* Hizalama ve geçiş testleri için durumu dışarıda tutulan, hafif titremeli (vibrato) ünlü: perde periyodu sabit
 * olmadığı için çapraz ilinti tek bir gecikmede tepe yapar. amp = 0: yalnız durum ilerler (sessiz bölüm). */
typedef struct { long t; float s[4]; } vstate;
static void vowel_vib(float *out, int n, float amp, int sr, vstate *v) {
  const float r = 0.97f, wa = 2.f * (float)M_PI * 700.f / sr, wb = 2.f * (float)M_PI * 1200.f / sr;
  for (int i = 0; i < n; i++, v->t++) {
    const long t = v->t;
    const int per = (int)((sr / 120) * (1.f + 0.03f * sinf(2.f * (float)M_PI * 5.f * (float)t / sr)));
    const float x = (t % per) == 0 ? 1.f : 0.f;
    const float ya = x + 2.f * r * cosf(wa) * v->s[0] - r * r * v->s[1]; v->s[1] = v->s[0]; v->s[0] = ya;
    const float yb = x + 2.f * r * cosf(wb) * v->s[2] - r * r * v->s[3]; v->s[3] = v->s[2]; v->s[2] = yb;
    const float env = 0.6f + 0.4f * sinf(2.f * (float)M_PI * 3.f * (float)t / sr);
    out[i] = amp * env * (ya + 0.7f * yb) * 0.05f * (48000.f / sr);
  }
}

/* Goertzel: x içinde f frekansının genliği. */
static double tone_amp(const float *x, int n, double f, double sr) {
  double w = 2.0 * M_PI * f / sr, c = 2.0 * cos(w), s1 = 0, s2 = 0;
  for (int i = 0; i < n; i++) { double s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; }
  double re = s1 - s2 * cos(w), im = s2 * sin(w);
  return 2.0 * sqrt(re * re + im * im) / n;
}

/* Yeniden örnekleyici zinciri (yukarı -> aşağı) bir sinüsü ne kadar temiz geri verir? Gecikme hizalı SNR (dB). */
static double chain_snr(int sr, double f) {
  tv_rs up, dn; int n = sr / 100;
  if (sr == 32000) { tv_rs_init(&up, 3, 2, 81, 15000.0, 96000.0, n); tv_rs_init(&dn, 2, 3, 121, 15000.0, 96000.0, 480); }
  else { tv_rs_init(&up, 3, 1, 81, 7500.0, 48000.0, n); tv_rs_init(&dn, 1, 3, 241, 7500.0, 48000.0, 480); }
  const int frames = 50, total = frames * n;
  float *in = malloc(sizeof(float) * total), *out = malloc(sizeof(float) * total), mid[480];
  for (int i = 0; i < total; i++) in[i] = (float)(10000.0 * sin(2.0 * M_PI * f * i / sr));
  for (int k = 0; k < frames; k++) { tv_rs_run(&up, in + k * n, mid); tv_rs_run(&dn, mid, out + k * n); }
  /* toplam gecikme giriş örneği cinsinden: up gecikmesi (48k) + down gecikmesi (sr) */
  double d = tv_rs_delay_out(&up) * sr / 48000.0 + tv_rs_delay_out(&dn);
  int di = (int)lround(d);
  double es = 0, ee = 0;
  for (int i = total / 2; i < total; i++) { double ref = 10000.0 * sin(2.0 * M_PI * f * (i - d) / sr); es += ref * ref; ee += (out[i] - ref) * (out[i] - ref); }
  (void)di; tv_rs_free(&up); tv_rs_free(&dn); free(in); free(out);
  return 10.0 * log10(es / (ee + 1e-9));
}

static uint64_t fake_now = 0, fake_step = 0;
static uint64_t fake_clock(void) { uint64_t v = fake_now; fake_now += fake_step; return v; }

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "kullanım: %s default.bin little.bin\n", argv[0]); return 2; }
  int ld = 0, ll = 0; void *bd = read_file(argv[1], &ld), *bl = read_file(argv[2], &ll);
  char err[128] = {0};

  printf("[1] model yükleme\n");
  tv_engine *e = bd ? tv_create(bd, ld, err, sizeof err) : NULL;
  CHECK(e != NULL, "varsayılan model yüklendi (%d bayt) %s", ld, err);
  tv_engine *el = bl ? tv_create(bl, ll, err, sizeof err) : NULL;
  CHECK(el != NULL, "little model yüklendi (%d bayt) %s", ll, err);
  unsigned char junk[4096]; for (int i = 0; i < 4096; i++) junk[i] = (unsigned char)(i * 37);
  tv_engine *bad = tv_create(junk, sizeof junk, err, sizeof err);
  CHECK(bad == NULL && err[0], "bozuk model reddedildi: \"%s\"", err);
  CHECK(tv_create(NULL, 0, err, sizeof err) == NULL, "boş model reddedildi");
  if (!e || !el) { printf("SONUÇ: model yüklenemedi\n"); return 1; }
  CHECK(tv_selftest(e) == 0 && tv_selftest(el) == 0, "yükleme doğrulaması (selftest) iki modelde de geçti");
  {
    /* Başlıkları sağlam, yalnız float ağırlıkları bozulmuş model: yüklenir ama selftest reddetmeli. */
    int kinds[2] = {0, 1}; const char *kn[2] = {"ağırlıklar ters/ölçekli", "ağırlıklar sıfır"};
    for (int q = 0; q < 2; q++) {
      unsigned char *cor = malloc((size_t)ld); memcpy(cor, bd, (size_t)ld);
      int off = 0, arrays = 0;
      while (off + 64 <= ld) {
        int type, size, block; memcpy(&type, cor + off + 8, 4); memcpy(&size, cor + off + 12, 4); memcpy(&block, cor + off + 16, 4);
        if (block < size || off + 64 + block > ld) break;
        if (type == 0) { float *fp = (float *)(cor + off + 64); for (int i = 0; i < size / 4; i++) fp[i] = kinds[q] ? 0.f : -4.f * fp[i] + 0.3f; arrays++; }
        off += 64 + block;
      }
      tv_engine *c = tv_create(cor, ld, err, sizeof err);
      int stc = c ? tv_selftest(c) : 99;
      CHECK(arrays > 0 && c != NULL && stc != 0, "%s (%d dizi) yüklendi, selftest reddetti (kod %d)", kn[q], arrays, stc);
      tv_destroy(c); free(cor);
    }
  }

  float buf[TV_FRAME], ref[TV_FRAME]; tv_stats st;

  printf("[2] kapalıyken dokunulmaz\n");
  for (int i = 0; i < TV_FRAME; i++) ref[i] = buf[i] = 1000.f * frand();
  int r = tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
  CHECK(r == 0 && memcmp(buf, ref, sizeof buf) == 0, "kapalı motor çerçeveyi değiştirmedi");

  printf("[3] desteklenmeyen biçim dokunulmadan geçer\n");
  tv_set_enabled(e, 1);
  float b44[441]; for (int i = 0; i < 441; i++) b44[i] = 1.f;
  r = tv_process(e, 1, 441, b44, 160); /* 44.1 kHz: WebRTC arabelleği 160 örnek verir -> işlenmemeli */
  CHECK(r == 0 && b44[0] == 1.f && b44[440] == 1.f, "44.1 kHz (441 örnek, arabellek 160) işlenmedi");
  float b32[320]; for (int i = 0; i < 320; i++) b32[i] = 2.f;
  r = tv_process(e, 2, 320, b32, 160); /* çerçeve boyu arabellekten büyükse asla yazılmaz */
  CHECK(r == 0 && b32[0] == 2.f && b32[319] == 2.f, "arabellekten büyük çerçeve (320 > 160) işlenmedi");
  tv_set_channels(e, 2);
  for (int i = 0; i < TV_FRAME; i++) ref[i] = buf[i] = 500.f * frand();
  r = tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
  CHECK(r == 0 && memcmp(buf, ref, sizeof buf) == 0, "çok kanallı yakalama (2 kanal) dokunulmadan geçti");
  tv_set_channels(e, 1);
  tv_get_stats(e, &st);
  CHECK(st.frames_bad_format == 3 && st.frames_processed == 0, "üç desteklenmeyen çerçeve sayıldı (%llu)", (unsigned long long)st.frames_bad_format);

  printf("[4] açılışta yumuşak geçiş: ilk örnek kuru sinyalle aynı\n");
  for (int i = 0; i < TV_FRAME; i++) ref[i] = buf[i] = 3000.f * sinf(2.f * (float)M_PI * 440.f * i / TV_SAMPLE_RATE);
  r = tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
  CHECK(r == 1 && fabsf(buf[0] - ref[0]) < 1e-3f, "ilk işlenen çerçeve kuru sinyalden başladı (atlama yok)");

  printf("[4b] açılışta ses kesintisi yok (RNNoise gecikme hattı dolarken kuru sinyal)\n");
  {
    tv_engine *g = tv_create(bd, ld, err, sizeof err);
    float vb[TV_FRAME]; float worst = 0.f; int ok = g != NULL;
    for (int f = 0; f < 30 && ok; f++) {
      if (f == 10) tv_set_enabled(g, 1);
      vowel(vb, TV_FRAME, 6000.f);
      const float a = rms(vb, TV_FRAME);
      tv_process(g, 3, TV_FRAME, vb, TV_FRAME);
      const float d = db(rms(vb, TV_FRAME), a);
      if (f >= 10 && f < 16 && d < worst) worst = d;
    }
    CHECK(ok && worst > -10.f, "açılıştan sonraki ilk 6 çerçevede en düşük düzey %.1f dB (eşik > -10 dB; düzeltme öncesi -30 dB)", worst);
    if (g) tv_destroy(g);
  }

  printf("[5] beyaz gürültü bastırma (2 s)\n");
  tv_engine *engines[2] = {e, el}; const char *names[2] = {"varsayılan", "little"};
  for (int k = 0; k < 2; k++) {
    tv_engine *x = engines[k]; tv_set_enabled(x, 1);
    double in2 = 0, out2 = 0; rng = 777u;
    for (int f = 0; f < 200; f++) {
      for (int i = 0; i < TV_FRAME; i++) buf[i] = 2000.f * frand();
      float a = rms(buf, TV_FRAME);
      tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
      if (f >= 100) { in2 += (double)a * a; out2 += (double)rms(buf, TV_FRAME) * rms(buf, TV_FRAME); }
    }
    float red = db((float)sqrt(in2), (float)sqrt(out2));
    CHECK(red > 15.f, "%s model: sürekli beyaz gürültü %.1f dB azaldı (eşik 15 dB)", names[k], red);
  }

  printf("[6] konuşma vekili (ötümlü ünlü) korunur, gürültü azalır\n");
  for (int k = 0; k < 2; k++) {
    tv_engine *x = engines[k]; tv_set_enabled(x, 0); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); tv_set_enabled(x, 1);
    double sp_in = 0, sp_out = 0; float noisebuf[TV_FRAME]; rng = 99u;
    for (int f = 0; f < 300; f++) {
      vowel(buf, TV_FRAME, 6000.f);
      float s = rms(buf, TV_FRAME);
      for (int i = 0; i < TV_FRAME; i++) { noisebuf[i] = 300.f * frand(); buf[i] += noisebuf[i]; }
      tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
      if (f >= 100) { sp_in += (double)s * s; sp_out += (double)rms(buf, TV_FRAME) * rms(buf, TV_FRAME); }
    }
    float loss = db((float)sqrt(sp_in), (float)sqrt(sp_out));
    CHECK(loss < 6.f, "%s model: ünlü sinyal düzeyi kaybı %.1f dB (eşik < 6 dB)", names[k], loss);
  }

  printf("[7] NaN/Inf girişi güvenli\n");
  for (int i = 0; i < TV_FRAME; i++) buf[i] = (i % 50 == 0) ? NAN : ((i % 77 == 0) ? INFINITY : 100.f);
  tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
  int finite = 1; for (int i = 0; i < TV_FRAME; i++) if (!isfinite(buf[i]) || fabsf(buf[i]) > 32768.f) finite = 0;
  tv_get_stats(e, &st);
  CHECK(finite && st.nonfinite_fixed > 0, "çıktı sonlu ve 16 bit aralığında; düzeltilen örnek: %llu", (unsigned long long)st.nonfinite_fixed);

  printf("[8] kapanış: hizalı geçiş (atlama yok), gecikme konuşmasız anda kalkar, ardından dokunulmaz\n");
  {
    /* Kapanışta çıkış ıslaktan, ıslakla AYNI gecikmedeki kuru sinyale geçer: kapanıştan 2 çerçeve sonrasından itibaren
     * çıkış, girişin tam `delay_samples` örnek gecikmiş kopyasıdır (hiçbir örnek atlanmaz). Konuşma sürerken gecikme
     * kalkmaz; duraklama gelince kalkar ve motor yeniden hiç dokunmadan geçirir. */
    enum { K = 60 };
    static float xin[K * TV_FRAME], yout[K * TV_FRAME];
    vstate vs = {0, {0}}; rng = 31u;
    tv_set_enabled(e, 0);
    int lifted = -1, exact = 1, delayed_ok = 1;
    for (int f = 0; f < K; f++) {
      const int speech = f < 30;
      vowel_vib(xin + f * TV_FRAME, TV_FRAME, speech ? 6000.f : 0.f, TV_SAMPLE_RATE, &vs);
      for (int i = 0; i < TV_FRAME; i++) xin[f * TV_FRAME + i] += 40.f * frand();
      memcpy(yout + f * TV_FRAME, xin + f * TV_FRAME, sizeof(float) * TV_FRAME);
      tv_process(e, 3, TV_FRAME, yout + f * TV_FRAME, TV_FRAME);
      tv_get_stats(e, &st);
      if (speech && f >= 2) {
        if (!st.delayed || st.delay_samples != 960) delayed_ok = 0;
        for (int i = 0; i < TV_FRAME; i++) if (yout[f * TV_FRAME + i] != xin[f * TV_FRAME + i - 960]) exact = 0;
      }
      if (!st.delayed && lifted < 0) lifted = f;
    }
    CHECK(delayed_ok && exact, "konuşma sürerken çıkış girişin birebir 960 örnek (20 ms) gecikmiş kopyası: atlama/tekrar yok");
    CHECK(lifted >= 30 && lifted <= 36, "gecikme duraklamada kalktı (çerçeve %d; konuşma 0-29)", lifted);
    for (int i = 0; i < TV_FRAME; i++) ref[i] = buf[i] = 10.f * frand();
    r = tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
    tv_get_stats(e, &st);
    CHECK(r == 0 && memcmp(buf, ref, sizeof buf) == 0 && st.active == 0 && st.delayed == 0,
          "gecikme kalktıktan sonra çerçeve dokunulmadan geçti (ek gecikme yok, RNNoise durdu)");
  }

  printf("[9] süre bütçesi aşılınca otomatik güvenli kapanma (sahte saat)\n");
  tv_set_clock(el, fake_clock); fake_step = 6000; /* her çerçeve 6 ms sürmüş gibi */
  tv_set_budget(el, 4000, 20); tv_clear_auto_disable(el); tv_set_enabled(el, 1);
  for (int f = 0; f < 40; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 100.f * frand(); tv_process(el, 3, TV_FRAME, buf, TV_FRAME); }
  tv_get_stats(el, &st);
  CHECK(st.auto_disabled == 1 && st.active == 0 && st.overruns >= 21, "bütçe aşımında motor kendini kapattı (aşım: %llu)", (unsigned long long)st.overruns);
  for (int i = 0; i < TV_FRAME; i++) ref[i] = buf[i] = 7.f * i;
  r = tv_process(el, 3, TV_FRAME, buf, TV_FRAME);
  CHECK(r == 0 && memcmp(buf, ref, sizeof buf) == 0, "otomatik kapanmadan sonra ses dokunulmadan geçiyor (kesinti yok)");
  fake_step = 100; tv_clear_auto_disable(el);
  r = tv_process(el, 3, TV_FRAME, buf, TV_FRAME);
  tv_get_stats(el, &st);
  CHECK(r == 1 && st.auto_disabled == 0 && st.active == 1, "sıfırlama sonrası yeniden işliyor");
  tv_set_clock(el, NULL); tv_set_budget(el, 0, 20);

  printf("[10] başarım (bu makine, tek iş parçacığı; mobil ölçüm DEĞİL)\n");
  for (int k = 0; k < 2; k++) {
    /* Önceki testlerin (sahte saat) istatistiği karışmasın: taze motor. */
    tv_engine *x = tv_create(k == 0 ? bd : bl, k == 0 ? ld : ll, err, sizeof err);
    if (!x) { CHECK(0, "başarım için motor oluşturulamadı"); continue; }
    tv_set_enabled(x, 1);
    struct timespec a, b; clock_gettime(CLOCK_MONOTONIC, &a);
    const int N = 3000; /* 30 s ses */
    for (int f = 0; f < N; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 1500.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    clock_gettime(CLOCK_MONOTONIC, &b);
    double us = ((b.tv_sec - a.tv_sec) * 1e6 + (b.tv_nsec - a.tv_nsec) / 1e3) / N;
    tv_get_stats(x, &st);
    printf("  BİLGİ: %s model: çerçeve başına %.1f µs (RTF %.4f), motor içi ort. %.1f µs, en uzun %u µs\n", names[k], us, us / 10000.0, st.avg_us, st.max_us);
    /* Valgrind/sanitizer altında süre ölçüm değildir (10-50x yavaşlama): TV_PERF_INFO_ONLY=1 ise yalnız bilgi yazılır.
       Eşik, araçsız ctest çalıştırmasında her zaman uygulanır. */
    if (getenv("TV_PERF_INFO_ONLY")) printf("  BİLGİ: araçlı çalıştırma, gerçek zaman eşiği uygulanmadı (ctest'te uygulanır)\n");
    else CHECK(us < 10000.0, "%s model gerçek zamandan hızlı (10 ms çerçeve < 10000 µs)", names[k]);
    tv_destroy(x);
  }

  printf("[11] yeniden örnekleyici (32k<->48k, 16k<->48k) doğruluğu\n");
  {
    const double f32[3] = {300, 3000, 12000}, f16[3] = {300, 2000, 6000};
    for (int i = 0; i < 3; i++) { double q = chain_snr(32000, f32[i]); CHECK(q > 60.0, "32 kHz zinciri %.0f Hz: SNR %.1f dB (eşik 60)", f32[i], q); }
    for (int i = 0; i < 3; i++) { double q = chain_snr(16000, f16[i]); CHECK(q > 60.0, "16 kHz zinciri %.0f Hz: SNR %.1f dB (eşik 60)", f16[i], q); }
    /* Görüntü (imaging) bastırma: 32k'da 10 kHz -> 48k'da 22 kHz görüntüsü olmamalı. */
    tv_rs up; tv_rs_init(&up, 3, 2, 81, 15000.0, 96000.0, 320);
    float in[320], o[480], all[480 * 40]; int t = 0;
    for (int k = 0; k < 40; k++) { for (int i = 0; i < 320; i++, t++) in[i] = (float)(10000.0 * sin(2.0 * M_PI * 10000.0 * t / 32000.0)); tv_rs_run(&up, in, o); memcpy(all + k * 480, o, sizeof o); }
    double main_a = tone_amp(all + 480 * 10, 480 * 30, 10000.0, 48000.0), img = tone_amp(all + 480 * 10, 480 * 30, 22000.0, 48000.0);
    CHECK(20 * log10(img / main_a + 1e-12) < -70.0, "32k->48k görüntü bastırma %.1f dB (eşik -70)", 20 * log10(img / main_a + 1e-12));
    tv_rs_free(&up);
    /* Örtüşme (aliasing) bastırma: 48k'da 20 kHz -> 32k'ya inince 12 kHz'e katlanmamalı. */
    tv_rs dn; tv_rs_init(&dn, 2, 3, 121, 15000.0, 96000.0, 480);
    float in48[480], o32[320], all32[320 * 40]; t = 0;
    for (int k = 0; k < 40; k++) { for (int i = 0; i < 480; i++, t++) in48[i] = (float)(10000.0 * sin(2.0 * M_PI * 20000.0 * t / 48000.0)); tv_rs_run(&dn, in48, o32); memcpy(all32 + k * 320, o32, sizeof o32); }
    double alias = tone_amp(all32 + 320 * 10, 320 * 30, 12000.0, 32000.0);
    CHECK(20 * log10(alias / 10000.0 + 1e-12) < -70.0, "48k->32k örtüşme bastırma %.1f dB (eşik -70)", 20 * log10(alias / 10000.0 + 1e-12));
    tv_rs_free(&dn);
  }

  printf("[12] 32 kHz ve 16 kHz kanca yolları (yükselt -> RNNoise -> indir)\n");
  {
    const int rates[2] = {32000, 16000};
    float b[TV_FRAME], rb[TV_FRAME], nb[TV_FRAME];
    for (int q = 0; q < 2; q++) {
      const int sr = rates[q], n = sr / 100, bands = n == 320 ? 2 : 1;
      tv_engine *x = tv_create(bd, ld, err, sizeof err);
      if (!x) { CHECK(0, "motor oluşturulamadı"); continue; }
      tv_set_enabled(x, 1);
      for (int i = 0; i < n; i++) rb[i] = b[i] = 3000.f * sinf(2.f * (float)M_PI * 440.f * i / sr);
      r = tv_process(x, bands, n, b, n);
      CHECK(r == 1 && fabsf(b[0] - rb[0]) < 1e-3f, "%d Hz: işlendi, açılış kuru sinyalden başladı", sr);
      double in2 = 0, out2 = 0; rng = 4242u;
      for (int f = 0; f < 200; f++) {
        for (int i = 0; i < n; i++) b[i] = 2000.f * frand();
        float a = rms(b, n); tv_process(x, bands, n, b, n);
        if (f >= 100) { in2 += (double)a * a; out2 += (double)rms(b, n) * rms(b, n); }
      }
      float red = db((float)sqrt(in2), (float)sqrt(out2));
      CHECK(red > 15.f, "%d Hz: beyaz gürültü %.1f dB azaldı (eşik 15 dB)", sr, red);
      double sp_in = 0, sp_out = 0; rng = 99u;
      for (int f = 0; f < 300; f++) {
        vowel_sr(b, n, 6000.f, sr); float s0 = rms(b, n);
        for (int i = 0; i < n; i++) { nb[i] = 300.f * frand(); b[i] += nb[i]; }
        tv_process(x, bands, n, b, n);
        if (f >= 100) { sp_in += (double)s0 * s0; sp_out += (double)rms(b, n) * rms(b, n); }
      }
      float loss = db((float)sqrt(sp_in), (float)sqrt(sp_out));
      CHECK(loss < 6.f, "%d Hz: ünlü düzeyi kaybı %.1f dB (eşik < 6 dB)", sr, loss);
      /* Hız değişimi (WebRTC Reset): 48k çerçeveye geçince de güvenle işler. */
      for (int i = 0; i < TV_FRAME; i++) rb[i] = b[i] = 3000.f * sinf(2.f * (float)M_PI * 440.f * i / 48000.f);
      r = tv_process(x, 3, TV_FRAME, b, TV_FRAME);
      CHECK(r == 1 && fabsf(b[0] - rb[0]) < 1e-3f, "%d Hz -> 48 kHz geçişinde temiz yeniden açılış", sr);
      struct timespec a0, b0; clock_gettime(CLOCK_MONOTONIC, &a0);
      for (int f = 0; f < 1000; f++) { for (int i = 0; i < n; i++) b[i] = 1500.f * frand(); tv_process(x, bands, n, b, n); }
      clock_gettime(CLOCK_MONOTONIC, &b0);
      printf("  BİLGİ: %d Hz yolu çerçeve başına %.1f µs (bu makine; mobil ölçüm DEĞİL)\n", sr, ((b0.tv_sec - a0.tv_sec) * 1e6 + (b0.tv_nsec - a0.tv_nsec) / 1e3) / 1000.0);
      tv_destroy(x);
    }
  }

  printf("[13] ıslak ve hizalı kuru sinyal zaman olarak hizalı (48/32/16 kHz)\n");
  {
    const int rates[3] = {48000, 32000, 16000};
    for (int q = 0; q < 3; q++) {
      const int sr = rates[q], n = sr / 100, bands = n == 480 ? 3 : (n == 320 ? 2 : 1), F = 300;
      tv_engine *x = tv_create(bd, ld, err, sizeof err);
      float *xi = calloc((size_t)(F * n), sizeof(float)), *yo = calloc((size_t)(F * n), sizeof(float));
      if (!x || !xi || !yo) { CHECK(0, "bellek/motor"); tv_destroy(x); free(xi); free(yo); continue; }
      tv_set_enabled(x, 1);
      vstate vs = {0, {0}}; rng = 5u;
      for (int f = 0; f < F; f++) {
        vowel_vib(xi + f * n, n, 6000.f, sr, &vs);
        for (int i = 0; i < n; i++) xi[f * n + i] += 30.f * frand();
        memcpy(yo + f * n, xi + f * n, sizeof(float) * (size_t)n);
        tv_process(x, bands, n, yo + f * n, n);
      }
      tv_get_stats(x, &st);
      int best = 0; double bc = -1;
      for (int lag = 2 * n - 40; lag <= 2 * n + 160; lag++) {
        double c2 = 0, a2 = 0, d2 = 0;
        for (int i = 100 * n; i < F * n; i++) { c2 += (double)yo[i] * xi[i - lag]; a2 += (double)yo[i] * yo[i]; d2 += (double)xi[i - lag] * xi[i - lag]; }
        c2 /= sqrt(a2 * d2 + 1e-30);
        if (c2 > bc) { bc = c2; best = lag; }
      }
      CHECK(st.delayed && abs(best - st.delay_samples) <= 1 && bc > 0.9,
            "%d Hz: ıslak çıkışın gecikmesi %d örnek, kuru gecikme hattı %d örnek (ilinti %.3f)", sr, best, st.delay_samples, bc);
      tv_destroy(x); free(xi); free(yo);
    }
  }

  printf("[14] açılış/kapanış zaman kaydırması yalnız konuşmasız anda (konuşma atlanmaz/tekrarlanmaz)\n");
  {
    /* Konuşma: 0-49, 80-149, 180-249, 280-329; arası duraklama (hafif gürültü). AÇIK 30'da ve 200'de, KAPALI 100'de ve
     * 300'de (hep konuşmanın ortasında) istenir. Kaydırmalar yalnız duraklamalarda olmalı. */
    enum { F = 400 };
    static float xi[F * TV_FRAME], yo[F * TV_FRAME];
    tv_engine *x = tv_create(bd, ld, err, sizeof err);
    vstate vs = {0, {0}}; rng = 77u;
    int sh[8], nsh = 0, prevd = 0, dry_exact = 1, dd_exact = 1;
    for (int f = 0; f < F && x; f++) {
      const int speech = f < 50 || (f >= 80 && f < 150) || (f >= 180 && f < 250) || (f >= 280 && f < 330);
      vowel_vib(xi + f * TV_FRAME, TV_FRAME, speech ? 6000.f : 0.f, TV_SAMPLE_RATE, &vs);
      for (int i = 0; i < TV_FRAME; i++) xi[f * TV_FRAME + i] += 60.f * frand();
      if (f == 30 || f == 200) tv_set_enabled(x, 1);
      if (f == 100 || f == 300) tv_set_enabled(x, 0);
      memcpy(yo + f * TV_FRAME, xi + f * TV_FRAME, sizeof(float) * TV_FRAME);
      tv_process(x, 3, TV_FRAME, yo + f * TV_FRAME, TV_FRAME);
      tv_get_stats(x, &st);
      if (st.delayed != prevd) { if (nsh < 8) sh[nsh] = f; nsh++; prevd = st.delayed; }
      /* AÇIK istendi ama kaydırma olmadı: çıkış giriş ile birebir aynı (kuru, gecikmesiz) */
      if (f >= 30 && f < 50 && memcmp(yo + f * TV_FRAME, xi + f * TV_FRAME, sizeof(float) * TV_FRAME) != 0) dry_exact = 0;
      /* KAPALI istendi, gecikme sürüyor: çıkış girişin 960 örnek gecikmiş kopyası */
      if (f >= 102 && f < 150) for (int i = 0; i < TV_FRAME; i++) if (yo[f * TV_FRAME + i] != xi[f * TV_FRAME + i - 960]) dd_exact = 0;
    }
    tv_get_stats(x, &st);
    const int in_pause = nsh == 4 && sh[0] >= 50 && sh[0] < 80 && sh[1] >= 150 && sh[1] < 180 && sh[2] >= 250 && sh[2] < 280 &&
                         sh[3] >= 330 && sh[3] < 400;
    CHECK(x && in_pause && st.shifts == 4 && st.shifts_forced == 0,
          "4 kaydırmanın hepsi duraklamada (çerçeveler %d, %d, %d, %d; zorunlu %llu)", nsh > 0 ? sh[0] : -1, nsh > 1 ? sh[1] : -1,
          nsh > 2 ? sh[2] : -1, nsh > 3 ? sh[3] : -1, (unsigned long long)st.shifts_forced);
    CHECK(dry_exact, "AÇIK istendikten sonra konuşma sürerken ses birebir korunur (kesinti/tekrar yok)");
    CHECK(dd_exact, "KAPALI istendikten sonra konuşma sürerken çıkış hizalı kuru sinyal (atlama yok)");
    tv_destroy(x);
  }

  printf("[15] hiç duraklama yoksa kaydırma ertelenir (en erken 1 s, en geç 3 s)\n");
  {
    tv_engine *x = tv_create(bd, ld, err, sizeof err);
    vstate vs = {0, {0}}; rng = 9u; int at = -1;
    for (int f = 0; f < 420 && x; f++) {
      if (f == 20) tv_set_enabled(x, 1);
      vowel_vib(buf, TV_FRAME, 6000.f, TV_SAMPLE_RATE, &vs);
      for (int i = 0; i < TV_FRAME; i++) buf[i] += 400.f * frand();
      tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
      tv_get_stats(x, &st);
      if (st.delayed && at < 0) at = f;
    }
    /* açma çerçevesi beklemenin 1. çerçevesidir: 1 s = 20 + 99, 3 s = 20 + 299 */
    CHECK(x && at >= 20 + 99 && at <= 20 + 299, "sürekli konuşmada kaydırma %d. çerçevede (açma 20; sınırlar 119..319), zorunlu: %llu",
          at, (unsigned long long)st.shifts_forced);
    tv_destroy(x);
  }

  printf("[16] konuşma düzeyi telafisi (RNNoise'un konuşmadan kıstığını geri verir; gürültüyü yükseltmez)\n");
  {
    char er[128];
    /* a) Gürültülü konuşma + aralar: telafi öğrenilir, 0..3 dB içinde kalır, aralarda artık gürültü konuşmadan az yükselir. */
    tv_engine *x = tv_create(bd, ld, er, sizeof er);
    tv_set_enabled(x, 1);
    float nb[TV_FRAME], peak = 0.f; rng = 7u;
    for (int f = 0; f < 60; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 900.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    for (int rep = 0; rep < 6; rep++) {
      for (int f = 0; f < 120; f++) {
        vowel(buf, TV_FRAME, 6000.f);
        for (int i = 0; i < TV_FRAME; i++) { nb[i] = 900.f * frand(); buf[i] += nb[i]; }
        tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
      }
      for (int f = 0; f < 40; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 900.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    }
    tv_get_stats(x, &st);
    const float learned = st.makeup_db;
    CHECK(learned > 0.05f && learned <= 3.0f + 1e-4f, "gürültülü konuşmada telafi öğrenildi: %.2f dB (0 < x <= 3)", learned);
    tv_destroy(x);

    /* b) Yalnız gürültü (konuşma yok): telafi 0 dB kalır (gürültü yükseltilmez). */
    x = tv_create(bd, ld, er, sizeof er);
    tv_set_enabled(x, 1);
    for (int f = 0; f < 600; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 2000.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    tv_get_stats(x, &st);
    CHECK(st.makeup_db == 0.f, "yalnız gürültüde telafi %.2f dB (beklenen 0)", st.makeup_db);
    tv_destroy(x);

    /* c) Yüksek seviyeli konuşma: telafili çıkış tepe sınırını (30000) aşmaz. */
    x = tv_create(bd, ld, er, sizeof er);
    tv_set_enabled(x, 1);
    for (int f = 0; f < 60; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 1500.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    int over = 0; float in_pk = 0.f;
    for (int rep = 0; rep < 6; rep++) {
      for (int f = 0; f < 120; f++) {
        vowel(buf, TV_FRAME, 60000.f);
        for (int i = 0; i < TV_FRAME; i++) { buf[i] += 1500.f * frand(); if (fabsf(buf[i]) > in_pk) in_pk = fabsf(buf[i]); }
        tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
        for (int i = 0; i < TV_FRAME; i++) { const float a = fabsf(buf[i]); if (a > peak) peak = a; if (a > 30000.5f) over++; }
      }
      for (int f = 0; f < 40; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 1500.f * frand(); tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    }
    tv_get_stats(x, &st);
    CHECK(over == 0, "yüksek seviyede tepe sınırı korundu: giriş tepe %.0f, çıkış tepe %.0f, telafi %.2f dB, aşan örnek %d",
          in_pk, peak, st.makeup_db, over);

    /* d) Kapatıp açınca telafi sıfırdan başlar (önceki konuşmacının/ortamın düzeyi taşınmaz). */
    tv_set_enabled(x, 0);
    for (int f = 0; f < 400; f++) { for (int i = 0; i < TV_FRAME; i++) buf[i] = 0.f; tv_process(x, 3, TV_FRAME, buf, TV_FRAME); }
    tv_set_enabled(x, 1);
    for (int i = 0; i < TV_FRAME; i++) buf[i] = 0.f;
    tv_process(x, 3, TV_FRAME, buf, TV_FRAME);
    tv_get_stats(x, &st);
    CHECK(st.active && st.makeup_db == 0.f, "yeniden açılışta telafi sıfırlandı (%.2f dB)", st.makeup_db);
    tv_destroy(x);
  }

  tv_destroy(e); tv_destroy(el); free(bd); free(bl);
  printf("SONUÇ: %s (%d başarısız)\n", fails ? "BAŞARISIZ" : "TÜM TESTLER GEÇTİ", fails);
  return fails ? 1 : 0;
}
