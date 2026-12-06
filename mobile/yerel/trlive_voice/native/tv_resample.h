/*
 * TR Live Voice Engine — sabit oranlı, akışlı çok fazlı (polyphase) FIR yeniden örnekleyici.
 *
 * Neden: WebRTC APM kancası kanal 0'ı 48 kHz (480 örnek) dışında 32 kHz (320) veya 16 kHz (160) olarak da
 * verebilir (bkz. tv_engine.h). RNNoise yalnız 48 kHz / 480 örnek çalışır. Bu modül 10 ms'lik çerçeveleri
 * 32k<->48k (3/2, 2/3) ve 16k<->48k (3/1, 1/3) arasında, çerçeve sınırında faz kaybı olmadan dönüştürür.
 *
 * Tasarım: Kaiser pencereli sinc alçak geçiren ön-süzgeç (yaklaşık 80 dB durdurma bandı), L fazına bölünür.
 * Tüm bellek tv_rs_init'te ayrılır; tv_rs_run bellek ayırmaz, kilit almaz.
 */
#ifndef TRLIVE_TV_RESAMPLE_H
#define TRLIVE_TV_RESAMPLE_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  int L, M, K;      /* yukarı örnekleme, aşağı örnekleme, faz başına katsayı */
  int in_len, out_len;
  float *h;         /* faz düzeninde katsayılar: h[p*K + k] = ön_süzgeç[p + k*L] */
  float *x;         /* geçmiş (K-1) + bu çerçeve (in_len) */
} tv_rs;

/* in_len * L, M'ye tam bölünmelidir. cutoff_hz ve rate_up_hz: ön-süzgeç kesimi ve L ile yükseltilmiş hız.
 * Başarı 0, hata -1. */
int tv_rs_init(tv_rs *r, int L, int M, int K, double cutoff_hz, double rate_up_hz, int in_len);
void tv_rs_reset(tv_rs *r);
/* in: in_len örnek, out: out_len örnek. in ve out çakışmamalı. */
void tv_rs_run(tv_rs *r, const float *in, float *out);
void tv_rs_free(tv_rs *r);
/* Grup gecikmesi (çıkış örneği cinsinden, kesirli olabilir). */
double tv_rs_delay_out(const tv_rs *r);

#ifdef __cplusplus
}
#endif
#endif
