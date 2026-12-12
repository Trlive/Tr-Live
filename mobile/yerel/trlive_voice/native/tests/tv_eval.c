/* TR Live Voice Engine — çevrimdışı değerlendirme aracı (tools/audio_eval/ betikleri kullanır).
 * Kullanım: tv_eval <model.bin> <giriş.f32> <çıkış.f32> <ns:0|1> <muzik_koruma:0|1> [sahne.txt]
 * Giriş/çıkış: 48 kHz mono float32 (int16 ölçeği). sahne.txt: çerçeve başına "sahne alt_sinir vad". */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tv_engine.h"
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
  float buf[TV_FRAME]; tv_stats st; long frames = 0; double tot_us = 0; unsigned max_us = 0;
  while (fread(buf, sizeof(float), TV_FRAME, in) == TV_FRAME) {
    tv_process(e, 3, TV_FRAME, buf, TV_FRAME);
    fwrite(buf, sizeof(float), TV_FRAME, out);
    tv_get_stats(e, &st);
    if (sc) fprintf(sc, "%d %.3f %.3f\n", st.scene, st.music_floor, st.vad);
    frames++;
  }
  tv_get_stats(e, &st);
  fprintf(stderr, "frames=%ld avg_us=%.1f max_us=%u\n", frames, st.avg_us, st.max_us);
  (void)tot_us; (void)max_us;
  fclose(in); fclose(out); if (sc) fclose(sc);
  tv_destroy(e); free(mb);
  return 0;
}
