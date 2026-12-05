/* Dosya işleme aracı: motoru (cihazdakiyle AYNI kod) ham PCM üzerinde çalıştırır.
 * Kullanım: tv_cli model.bin giris.f32 cikis.f32   (48 kHz, mono, float32 [-1,1]) */
#include <stdio.h>
#include <stdlib.h>
#include "tv_engine.h"

int main(int argc, char **argv) {
  if (argc < 4) { fprintf(stderr, "kullanım: %s model.bin giris.f32 cikis.f32\n", argv[0]); return 2; }
  FILE *m = fopen(argv[1], "rb"); if (!m) return 3;
  fseek(m, 0, SEEK_END); long n = ftell(m); fseek(m, 0, SEEK_SET);
  void *blob = malloc((size_t)n); if (fread(blob, 1, (size_t)n, m) != (size_t)n) return 3; fclose(m);
  char err[128]; tv_engine *e = tv_create(blob, (int)n, err, sizeof err);
  if (!e) { fprintf(stderr, "model: %s\n", err); return 4; }
  tv_set_enabled(e, 1);
  FILE *in = fopen(argv[2], "rb"), *out = fopen(argv[3], "wb"); if (!in || !out) return 5;
  float buf[TV_FRAME];
  while (fread(buf, sizeof(float), TV_FRAME, in) == TV_FRAME) {
    for (int i = 0; i < TV_FRAME; i++) buf[i] *= 32768.f;
    tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
    for (int i = 0; i < TV_FRAME; i++) buf[i] /= 32768.f;
    fwrite(buf, sizeof(float), TV_FRAME, out);
  }
  tv_stats st; tv_get_stats(e, &st);
  fprintf(stderr, "islenen=%llu ort_us=%.1f max_us=%u\n", (unsigned long long)st.frames_processed, st.avg_us, st.max_us);
  fclose(in); fclose(out); tv_destroy(e); free(blob);
  return 0;
}
