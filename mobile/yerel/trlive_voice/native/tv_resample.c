/* TR Live Voice Engine — bkz. tv_resample.h */
#include "tv_resample.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static double bessel_i0(double x) {
  double sum = 1.0, term = 1.0, q = x * x / 4.0;
  for (int k = 1; k < 64; k++) {
    term *= q / ((double)k * (double)k);
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

int tv_rs_init(tv_rs *r, int L, int M, int K, double cutoff_hz, double rate_up_hz, int in_len) {
  memset(r, 0, sizeof(*r));
  if (L < 1 || M < 1 || K < 2 || in_len < 1 || (in_len * L) % M != 0 || cutoff_hz <= 0 || rate_up_hz <= 0) return -1;
  r->L = L;
  r->M = M;
  r->K = K;
  r->in_len = in_len;
  r->out_len = in_len * L / M;
  const int N = L * K;
  r->h = (float *)calloc((size_t)N, sizeof(float));
  r->x = (float *)calloc((size_t)(K - 1 + in_len), sizeof(float));
  double *proto = (double *)malloc((size_t)N * sizeof(double));
  if (!r->h || !r->x || !proto) {
    free(proto);
    tv_rs_free(r);
    return -1;
  }
  const double fc = cutoff_hz / rate_up_hz; /* devir/örnek */
  const double beta = 7.857;                /* Kaiser: ~80 dB */
  const double c = (N - 1) / 2.0, i0b = bessel_i0(beta);
  double sum = 0.0;
  for (int n = 0; n < N; n++) {
    const double t = n - c;
    const double s = t == 0.0 ? 2.0 * fc : sin(2.0 * M_PI * fc * t) / (M_PI * t);
    const double u = 2.0 * n / (N - 1) - 1.0;
    const double w = bessel_i0(beta * sqrt(fmax(0.0, 1.0 - u * u))) / i0b;
    proto[n] = s * w;
    sum += proto[n];
  }
  /* Sıfır doldurmalı yukarı örneklemede kazanç L olmalı. */
  const double g = (double)L / sum;
  for (int p = 0; p < L; p++)
    for (int k = 0; k < K; k++) r->h[p * K + k] = (float)(proto[p + k * L] * g);
  free(proto);
  return 0;
}

void tv_rs_reset(tv_rs *r) {
  if (r->x) memset(r->x, 0, (size_t)(r->K - 1 + r->in_len) * sizeof(float));
}

void tv_rs_run(tv_rs *r, const float *in, float *out) {
  const int K = r->K, L = r->L, M = r->M;
  float *x = r->x;
  memcpy(x + K - 1, in, (size_t)r->in_len * sizeof(float));
  for (int n = 0; n < r->out_len; n++) {
    const int t = n * M;
    const int i = t / L, p = t % L;
    const float *hp = r->h + p * K;
    const float *xp = x + K - 1 + i; /* xp[-k] = x[i-k] */
    float acc = 0.f;
    for (int k = 0; k < K; k++) acc += hp[k] * xp[-k];
    out[n] = acc;
  }
  memmove(x, x + r->in_len, (size_t)(K - 1) * sizeof(float));
}

void tv_rs_free(tv_rs *r) {
  free(r->h);
  free(r->x);
  r->h = NULL;
  r->x = NULL;
}

double tv_rs_delay_out(const tv_rs *r) { return ((double)(r->L * r->K) - 1.0) / 2.0 / (double)r->M; }
