/* TR Live Voice Engine — çevrimdışı değerlendirme aracı (tools/audio_eval/ betikleri kullanır).
 * Kullanım: tv_eval <model.bin> <giriş.f32> <çıkış.f32> <ns:0|1> <muzik_koruma:0|1> [sahne.txt]
 * Giriş/çıkış: 48 kHz mono float32 (int16 ölçeği). sahne.txt: çerçeve başına "sahne alt_sinir vad". */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "tv_engine.h"

static double now_us(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec * 1e6 + ts.tv_nsec / 1e3;
}

static int cmp_u32(const void *a, const void *b) {
  const unsigned x = *(const unsigned *)a, y = *(const unsigned *)b;
  return x < y ? -1 : x > y;
}
int main(int argc, char **argv) {
  if (argc < 6) { fprintf(stderr, "kullanım: %s model.bin in.f32 out.f32 ns muzik [sahne.txt]\n", argv[0]); return 2; }
  FILE *mf = fopen(argv[1], "rb"); if (!mf) return 3;
  fseek(mf, 0, SEEK_END); long ml = ftell(mf); fseek(mf, 0, SEEK_SET);
  void *mb = malloc((size_t)ml); if (fread(mb, 1, (size_t)ml, mf) != (size_t)ml) return 3; fclose(mf);
  char err[128];
  tv_engine *e = tv_create(mb, (int)ml, err, sizeof err);
  if (!e) { fprintf(stderr, "model: %s\n", err); return 4; }
  tv_set_enabled(e, atoi(argv[4]) ? 1 : 0);
  tv_set_music_mode(e, atoi(argv[5]) ? 1 : 0);
  FILE *in = fopen(argv[2], "rb"), *out = fopen(argv[3], "wb"), *sc = argc > 6 ? fopen(argv[6], "w") : NULL;
  if (!in || !out) return 5;
  float buf[TV_FRAME]; tv_stats st; long frames = 0;
  /* Kare başına duvar saati süresi (yüzdelikler için; ölçüm bu masaüstü makinesine aittir, cihaz değildir). */
  long cap = 1 << 16; unsigned *dur = malloc((size_t)cap * sizeof *dur);
  if (!dur) return 6;
  while (fread(buf, sizeof(float), TV_FRAME, in) == TV_FRAME) {
    const double t0 = now_us();
    tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
    const double dt = now_us() - t0;
    if (frames >= cap) {
      unsigned *n2 = realloc(dur, (size_t)cap * 2 * sizeof *dur);
      if (!n2) return 6;
      dur = n2; cap *= 2;
    }
    dur[frames] = (unsigned)(dt + 0.5);
    fwrite(buf, sizeof(float), TV_FRAME, out);
    tv_get_stats(e, &st);
    if (sc) fprintf(sc, "%d %.3f %.3f\n", st.scene, st.music_floor, st.vad);
    frames++;
  }
  tv_get_stats(e, &st);
  unsigned p50 = 0, p95 = 0, p99 = 0;
  if (frames > 0) {
    qsort(dur, (size_t)frames, sizeof *dur, cmp_u32);
    p50 = dur[(frames - 1) * 50 / 100]; p95 = dur[(frames - 1) * 95 / 100]; p99 = dur[(frames - 1) * 99 / 100];
  }
  free(dur);
  fprintf(stderr, "frames=%ld avg_us=%.1f max_us=%u p50_us=%u p95_us=%u p99_us=%u\n", frames, st.avg_us, st.max_us, p50, p95,
          p99);
  fclose(in); fclose(out); if (sc) fclose(sc);
  tv_destroy(e); free(mb);
  return 0;
}
