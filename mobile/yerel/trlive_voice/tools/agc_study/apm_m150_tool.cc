// Kontrollü APM ölçüm aracı: GERÇEK WebRTC APM (LiveKit libwebrtc webrtc-a545de4; "WebRTC source stamp
// 2026-06-01T04:07:44" = Android io.github.webrtc-sdk:android:150.7871.04 AAR ile aynı damga; api/audio/audio_processing.h
// m150_release ile bayt bayt aynı). x86_64 derlemesidir: Android ARM (NEON) sonuçlarıyla sayısal olarak birebir değildir.
//
// Android m150 yapılandırması (media/engine/audio_processing_controller.cc): autoGainControl -> gain_controller1
// (kFixedDigital, varsayılan hedef 3 dBFS, sıkıştırma 9 dB, sınırlayıcı açık); gain_controller2 KAPALI;
// NS seviyesi kHigh; pipeline.maximum_internal_processing_rate varsayılan 32000.
// RNNoise (tv_engine, cihazdakiyle aynı C kodu) Android'deki gibi APM'nin capture post-processor'üne takılır
// (AGC2'den SONRA, tam bant 48 kHz arabellek).
//
// Kullanım: apm_m150_tool giris.f32 cikis.f32 hpf aec agc1 agc2 ns rnnoise [model.bin] [pre.f32]
//   (0/1 bayraklar; 48 kHz mono float32). pre.f32: RNNoise'a GİREN sinyal (AGC'lerden sonra) — seviye ölçümü için.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <vector>
#include "api/audio/audio_processing.h"
#include "api/audio/builtin_audio_processing_builder.h"
#include "api/environment/environment_factory.h"
#include "modules/audio_processing/audio_buffer.h"
extern "C" {
#include "tv_engine.h"
}
using namespace webrtc;

class TvPost : public CustomProcessing {
 public:
  TvPost(tv_engine* e, FILE* pre) : e_(e), pre_(pre) {}
  void Initialize(int sr, int ch) override { sr_ = sr; tv_set_channels(e_, ch); }
  void Process(AudioBuffer* a) override {
    float* d = a->channels()[0]; const int n = (int)a->num_frames();
    if (pre_) for (int i = 0; i < n; i++) { float v = d[i] / 32768.f; fwrite(&v, 4, 1, pre_); }
    frames_ += n; last_n_ = n;
    if (e_) tv_process(e_, (int)a->num_bands(), n, d, n);
  }
  std::string ToString() const override { return "TvPost"; }
  int sr_ = 0, last_n_ = 0; long frames_ = 0;
 private:
  tv_engine* e_; FILE* pre_;
};

int main(int argc, char** argv) {
  if (argc < 9 || argc > 11) { fprintf(stderr, "kullanım: in out hpf aec agc1 agc2 ns rnnoise [model] [pre]\n"); return 2; }
  // Koruma: argüman kayması (ör. tırnaksız boşluklu yol) bayrak/model/pre yerlerini karıştırıp bir dosyanın
  // (model gibi) üzerine yazmasın diye bayraklar tam "0"/"1" olmalı; yazılan dosyalar .f32 ile bitmeli.
  for (int i = 3; i <= 8; ++i)
    if (strcmp(argv[i], "0") != 0 && strcmp(argv[i], "1") != 0) { fprintf(stderr, "bayrak 0/1 olmalı: %s\n", argv[i]); return 2; }
  auto is_f32 = [](const char* s) { size_t l = strlen(s); return l > 4 && strcmp(s + l - 4, ".f32") == 0; };
  if (!is_f32(argv[2]) || (argc > 10 && !is_f32(argv[10]))) { fprintf(stderr, "çıkış dosyaları .f32 ile bitmeli\n"); return 2; }
  FILE* f = fopen(argv[1], "rb"); if (!f) return 3; fseek(f, 0, SEEK_END); long n = ftell(f) / 4; fseek(f, 0, SEEK_SET);
  std::vector<float> x(n); if (fread(x.data(), 4, n, f) != (size_t)n) return 3; fclose(f);
  const int hpf = atoi(argv[3]), aec = atoi(argv[4]), agc1 = atoi(argv[5]), agc2 = atoi(argv[6]), ns = atoi(argv[7]), rn = atoi(argv[8]);
  tv_engine* e = nullptr;
  if (rn) {
    FILE* m = fopen(argc > 9 ? argv[9] : "model.bin", "rb"); if (!m) return 6;
    fseek(m, 0, SEEK_END); long mn = ftell(m); fseek(m, 0, SEEK_SET); std::vector<char> blob(mn);
    if (fread(blob.data(), 1, mn, m) != (size_t)mn) return 6; fclose(m);
    char err[128]; e = tv_create(blob.data(), (int)mn, err, sizeof err); if (!e) { fprintf(stderr, "model: %s\n", err); return 6; }
    tv_set_enabled(e, 1);
  }
  FILE* pre = argc > 10 ? fopen(argv[10], "wb") : nullptr;
  auto post = std::make_unique<TvPost>(e, pre); TvPost* post_raw = post.get();
  BuiltinAudioProcessingBuilder b;
  if (rn || pre) b.SetCapturePostProcessing(std::move(post));
  scoped_refptr<AudioProcessing> apm = b.Build(CreateEnvironment());
  AudioProcessing::Config c;   // varsayılanlar (m150 audio_processing.h)
  c.high_pass_filter.enabled = hpf;
  c.echo_canceller.enabled = aec;
  c.gain_controller1.enabled = agc1;
  c.gain_controller1.mode = AudioProcessing::Config::GainController1::kFixedDigital;  // Android
  c.gain_controller2.enabled = agc2;
  c.gain_controller2.adaptive_digital.enabled = agc2;
  c.noise_suppression.enabled = ns;
  c.noise_suppression.level = AudioProcessing::Config::NoiseSuppression::kHigh;      // Android
  apm->ApplyConfig(c);
  apm->Initialize();
  const AudioProcessing::Config g = apm->GetConfig();
  fprintf(stderr, "APM: hpf=%d(full_band=%d) aec=%d agc1=%d(mod=%d hedef=%d sikistirma=%d sinirlayici=%d) "
                  "agc2=%d(adaptive=%d) ns=%d(seviye=%d) ic_hiz_ust=%d rnnoise=%d\n",
          g.high_pass_filter.enabled, g.high_pass_filter.apply_in_full_band, g.echo_canceller.enabled,
          g.gain_controller1.enabled, (int)g.gain_controller1.mode, g.gain_controller1.target_level_dbfs,
          g.gain_controller1.compression_gain_db, g.gain_controller1.enable_limiter, g.gain_controller2.enabled,
          g.gain_controller2.adaptive_digital.enabled, g.noise_suppression.enabled, (int)g.noise_suppression.level,
          g.pipeline.maximum_internal_processing_rate, rn);
  StreamConfig sc(48000, 1);
  std::vector<float> y(n, 0.f); int16_t in[480], out[480], rin[480], rout[480]; memset(rin, 0, sizeof rin);
  for (long i = 0; i + 480 <= n; i += 480) {
    if (aec) { apm->ProcessReverseStream(rin, sc, sc, rout); apm->set_stream_delay_ms(0); }  // uzak uç sessiz
    for (int k = 0; k < 480; k++) { float v = x[i + k] * 32768.f; v = v > 32767.f ? 32767.f : (v < -32768.f ? -32768.f : v); in[k] = (int16_t)(v + (v >= 0 ? 0.5f : -0.5f)); }
    const int r = apm->ProcessStream(in, sc, sc, out);
    if (r != 0) { fprintf(stderr, "ProcessStream hata %d\n", r); return 5; }
    for (int k = 0; k < 480; k++) y[i + k] = out[k] / 32768.f;
  }
  if (rn || pre) fprintf(stderr, "post-processor: hiz=%d cerceve=%d toplam=%ld ornek\n", post_raw->sr_, post_raw->last_n_, post_raw->frames_);
  if (e) { tv_stats st; tv_get_stats(e, &st); fprintf(stderr, "rnnoise: islenen=%llu bicim_disi=%llu\n", (unsigned long long)st.frames_processed, (unsigned long long)st.frames_bad_format); }
  FILE* o = fopen(argv[2], "wb"); fwrite(y.data(), 4, n, o); fclose(o); if (pre) fclose(pre);
  if (e) tv_destroy(e);
  return 0;
}
