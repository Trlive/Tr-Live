/* TR Live Voice Engine — ses sahnesi sınıflandırıcı. Bkz. tv_scene.h (sınırlar ve dürüstlük notu). */
#include "tv_scene.h"

#include <math.h>
#include <string.h>

#define NB (TV_SCENE_FFT / 2 + 1)
#define BIN_HZ (48000.0f / TV_SCENE_FFT)
#define K_LO 8    /* ~190 Hz */
#define K_HI 256  /* ~6 kHz */
#define LONG_AGE 25 /* 250 ms */
#ifndef COH_MAX
#define COH_MAX 0.6f   /* faz ilerlemesi kararsızlığı üst sınırı (radyan): üstü tonal sayılmaz */
#endif
#ifndef STAT_DB
#define STAT_DB 8.f    /* tepe, kutunun uzun süreli tabanından bu kadar yüksek değilse "durağan" (vızıltı/ıslık) */
#endif
#ifndef TONAL_OFF
#define TONAL_OFF 0.5f /* tonal kanıt: (uzun tepe sayısı - OFF) / DIV  (1 tepe: 0,25; 2: 0,75; 3+: 1) */
#endif
#ifndef TONAL_DIV
#define TONAL_DIV 2.f
#endif
#ifndef FLOOR_PROM
#define FLOOR_PROM 6.f /* kalıcı ton: taban tepesinin komşu tabanlara üstünlüğü (dB) */
#endif
#ifndef TR_WAIT
#define TR_WAIT 10     /* darbe onayı penceresi (çerçeve) */
#endif
#ifndef TR_DROP
#define TR_DROP 10.f   /* darbe onayı: tepeden düşüş (dB) */
#endif
#ifndef FLOOR_RISE
#define FLOOR_RISE 0.03f /* taban yükselme hızı: 3 dB/s (çerçeve başına dB) */
#endif

static inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

void tv_scene_init(tv_scene *s) {
  memset(s, 0, sizeof(*s));
  const double pi = 3.14159265358979323846;
  for (int i = 0; i < TV_SCENE_FFT; i++) s->win[i] = (float)(0.5 - 0.5 * cos(2.0 * pi * i / TV_SCENE_FFT));
  for (int i = 0; i < TV_SCENE_FFT / 2; i++) {
    s->cosv[i] = (float)cos(2.0 * pi * i / TV_SCENE_FFT);
    s->sinv[i] = (float)-sin(2.0 * pi * i / TV_SCENE_FFT);
  }
  int bits = 0;
  while ((1 << bits) < TV_SCENE_FFT) bits++;
  for (int i = 0; i < TV_SCENE_FFT; i++) {
    unsigned r = 0;
    for (int b = 0; b < bits; b++) if (i & (1 << b)) r |= 1u << (bits - 1 - b);
    s->bitrev[i] = (unsigned short)r;
  }
  tv_scene_reset(s);
}

void tv_scene_reset(tv_scene *s) {
  memset(s->hist, 0, sizeof s->hist);
  for (int k = 0; k < NB; k++) { s->logp_prev[k] = -100.f; s->peak_prev[k] = 0; s->peak_age[k] = 0; s->peak_miss[k] = 0; }
  memset(s->ehist, 0, sizeof s->ehist);
  s->ehist_pos = s->ehist_n = 0;
  s->e_slow = -90.f;
  s->vad_avg = s->tonal_avg = s->flat_avg = 0.f;
  s->transient_hold = 0;
  s->t_wait = 0;
  s->t_peak = -200.f;
  memset(s->psm, 0, sizeof s->psm);
  memset(s->ph_prev, 0, sizeof s->ph_prev);
  memset(s->dph_prev, 0, sizeof s->dph_prev);
  for (int k = 0; k < NB; k++) { s->coh[k] = 3.14159265f; s->lfloor[k] = 200.f; /* ilk çerçevede ölçüme oturur */ }
  memset(s->birth_ring, 0, sizeof s->birth_ring);
  s->birth_pos = s->births = 0;
  s->last_birth = -1000;
  s->cand = TV_SCENE_SILENCE;
  s->cand_frames = 0;
  s->frames = 0;
  s->primed = 0;
  memset(&s->info, 0, sizeof s->info);
  s->info.scene = s->info.raw_scene = TV_SCENE_SILENCE;
}

/* Yerinde, yinelemeli radix-2 karmaşık FFT (tablolar init'te). */
static void fft(tv_scene *s) {
  float *re = s->re, *im = s->im;
  const int n = TV_SCENE_FFT;
  for (int i = 0; i < n; i++) {
    int j = s->bitrev[i];
    if (j > i) { float t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (int len = 2; len <= n; len <<= 1) {
    const int half = len >> 1, step = n / len;
    for (int i = 0; i < n; i += len) {
      for (int k = 0; k < half; k++) {
        const float wr = s->cosv[k * step], wi = s->sinv[k * step];
        const int a = i + k, b = a + half;
        const float xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

const char *tv_scene_name(int kind) {
  switch (kind) {
    case TV_SCENE_SILENCE: return "silence";
    case TV_SCENE_SPEECH: return "speech";
    case TV_SCENE_MUSIC: return "music";
    case TV_SCENE_NOISE: return "noise";
    case TV_SCENE_TRANSIENT: return "transient";
    case TV_SCENE_MIXED: return "mixed";
    default: return "?";
  }
}

int tv_scene_update(tv_scene *s, const float *x, float vad) {
  /* 1) Geçmiş: son 2048 örnek */
  memmove(s->hist, s->hist + TV_SCENE_FRAME, sizeof(float) * (TV_SCENE_FFT - TV_SCENE_FRAME));
  double e = 0;
  for (int i = 0; i < TV_SCENE_FRAME; i++) {
    float v = x[i];
    if (!(v == v) || v > 1e6f || v < -1e6f) v = 0.f; /* NaN/aşırı değer: sıfır */
    s->hist[TV_SCENE_FFT - TV_SCENE_FRAME + i] = v;
    e += (double)v * v;
  }
  const float energy_db = (float)(10.0 * log10(e / TV_SCENE_FRAME / (32768.0 * 32768.0) + 1e-12));
  s->frames++;

  /* 2) Spektrum */
  for (int i = 0; i < TV_SCENE_FFT; i++) { s->re[i] = s->hist[i] * s->win[i]; s->im[i] = 0.f; }
  fft(s);
  float logp[NB];
  float maxl = -200.f;
  double sum_p = 0, sum_logp = 0;
  float flux = 0;
  float logs[NB]; /* zamanda yumuşatılmış spektrum (~40 ms): gürültünün rastgele tepeleri söner, süren tonlar kalır */
  for (int k = 0; k < NB; k++) {
    const float p = s->re[k] * s->re[k] + s->im[k] * s->im[k] + 1e-3f;
    logp[k] = 10.f * log10f(p);
    s->psm[k] = s->frames == 1 ? p : s->psm[k] + 0.25f * (p - s->psm[k]);
    logs[k] = 10.f * log10f(s->psm[k] + 1e-3f);
    if (k >= K_LO && k <= K_HI) {
      sum_p += p;
      sum_logp += log((double)p);
      const float d = logp[k] - s->logp_prev[k];
      if (d > 0) flux += d;
      if (logs[k] > maxl) maxl = logs[k];
    }
  }
  /* Faz tutarlılığı: kararlı bir tonda kutunun çerçeveler arası faz ilerlemesi sabittir; gürültüde rastgeledir.
   * coh[k] = |Δ(faz ilerlemesi)| üstel ortalaması (radyan). Küçük = tonal. */
  {
    const float exp_adv = 2.f * 3.14159265f * (float)TV_SCENE_FRAME / (float)TV_SCENE_FFT;
    for (int k = K_LO - 1; k <= K_HI + 1; k++) {
      const float ph = atan2f(s->im[k], s->re[k]);
      float d = ph - s->ph_prev[k] - exp_adv * (float)k;
      d -= 6.2831853f * floorf((d + 3.14159265f) / 6.2831853f);
      float dd = d - s->dph_prev[k];
      dd -= 6.2831853f * floorf((dd + 3.14159265f) / 6.2831853f);
      s->coh[k] += 0.3f * (fabsf(dd) - s->coh[k]);
      s->ph_prev[k] = ph;
      s->dph_prev[k] = d;
    }
  }
  const int nb = K_HI - K_LO + 1;
  const float flatness = (float)(exp(sum_logp / nb) / (sum_p / nb + 1e-12));
  flux /= (float)nb;

  /* 3) Kalıcı tonal tepeler. Tepe: iki yandaki (±4 kutu) en derin vadilerin yükseği üzerinde >= 6 dB (yoğun
   *    harmonik spektrumda da sağlam). Süreklilik: ±1 kutu içinde devam eden tepe yaşını taşır; 3 çerçeveye kadar
   *    kaybolma (vuru/titreşim) yaşı sıfırlamaz. 3 s'den uzun süren tepeler (uğultu, fan ıslığı, şebeke vızıltısı)
   *    müzik kanıtı SAYILMAZ: müzikte notalar/akorlar değişir. */
  unsigned char peak[NB];
  memset(peak, 0, sizeof peak);
  int n_long = 0, n_vlong = 0, n_peaks = 0, n_tone = 0;
  /* Kalıcı ton kutuları: uzun süreli tabanın kendisi tepe yapıyorsa (komşu tabanların >= FLOOR_PROM dB üstü) o
   * frekansta saniyelerdir kesintisiz bir ton vardır (vızıltı/ıslık). Konuşma üstüne binip seviyeyi yükseltse
   * bile bu kutular müzik kanıtı sayılmaz. */
  unsigned char tone[NB];
  memset(tone, 0, sizeof tone);
  if (s->frames > 1) {
    for (int k = K_LO; k <= K_HI; k++) {
      float lmin = s->lfloor[k], rmin = s->lfloor[k];
      for (int j = 1; j <= 4; j++) {
        if (s->lfloor[k - j] < lmin) lmin = s->lfloor[k - j];
        if (s->lfloor[k + j] < rmin) rmin = s->lfloor[k + j];
      }
      if (s->lfloor[k] - (lmin > rmin ? lmin : rmin) >= FLOOR_PROM) { tone[k - 1] = tone[k] = tone[k + 1] = 1; n_tone++; }
    }
  }
  for (int k = K_LO; k <= K_HI; k++) {
    if (!(logs[k] > logs[k - 1] && logs[k] >= logs[k + 1])) continue;
    if (logs[k] < maxl - 45.f) continue;
    float lmin = logs[k], rmin = logs[k];
    for (int j = 1; j <= 4; j++) {
      if (logs[k - j] < lmin) lmin = logs[k - j];
      if (logs[k + j] < rmin) rmin = logs[k + j];
    }
    const float base = lmin > rmin ? lmin : rmin;
    if (logs[k] - base < 6.f) continue;
    /*DBG_RAW*/
    /* Müzik kanıtı sayılan tepe: faz tutarlı (tonal) ... */
    if (s->coh[k] > COH_MAX) { /*DBG_COH*/ continue; }
    /* ... ve durağan değil: kutunun uzun süreli tabanı (yavaş yükselen minimum) tepeye yakınsa bu ton saniyelerdir
     * kesintisiz sürüyordur (şebeke vızıltısı, fan ıslığı) — konuşma üstüne binip yaşını sıfırlasa bile elenir.
     * Müzikte notalar biter/yeniden vurulur; taban her boşlukta düşer. */
    if (tone[k] || logs[k] - s->lfloor[k] < STAT_DB) { /*DBG_OCC*/ continue; }
    peak[k] = 1;
    n_peaks++;
  }
  /* Kutu başına uzun süreli taban: anında düşer, FLOOR_RISE ile yavaş yükselir (minimum izleme). */
  for (int k = K_LO - 4; k <= K_HI + 4; k++) {
    const float up = s->lfloor[k] + FLOOR_RISE;
    s->lfloor[k] = logs[k] < up ? logs[k] : up;
  }
  unsigned short age[NB];
  unsigned char miss[NB];
  int born = 0; /* bu çerçevede "uzun" eşiğini geçen tepe (yeni nota / akor) */
  for (int k = 0; k < NB; k++) {
    age[k] = 0;
    miss[k] = 0;
    if (peak[k]) {
      unsigned short a = 0;
      for (int j = k - 1; j <= k + 1; j++)
        if (j >= 0 && j < NB && s->peak_prev[j] && s->peak_age[j] > a) a = s->peak_age[j];
      age[k] = (unsigned short)(a < 60000 ? a + 1 : a);
      if (a < LONG_AGE && age[k] >= LONG_AGE) born = 1;
    } else if (s->peak_prev[k] && s->peak_miss[k] < 2) {
      age[k] = s->peak_age[k];
      miss[k] = (unsigned char)(s->peak_miss[k] + 1);
    } else {
      continue;
    }
    if (age[k] >= 300) n_vlong++;
    else if (age[k] >= LONG_AGE) n_long++;
  }
  for (int k = 0; k < NB; k++) peak[k] = (unsigned char)(peak[k] || miss[k]);
  memcpy(s->peak_prev, peak, sizeof peak);
  memcpy(s->peak_age, age, sizeof age);
  memcpy(s->peak_miss, miss, sizeof miss);
  memcpy(s->logp_prev, logp, sizeof logp);
  (void)n_peaks;
  /* Nota/akor değişimi kanıtı: "doğum" kümeleri (aralarında >= 200 ms). Durağan tonal gürültü (vızıltı, fan) yalnız
   * başladığı anda tek küme üretir; müzikte notalar değiştikçe yeni kümeler doğar. Son 2,5 s'de >= 2 küme gerekir. */
  int cluster = 0;
  if (born && s->frames - s->last_birth >= 20) { cluster = 1; s->last_birth = s->frames; }
  s->births -= s->birth_ring[s->birth_pos];
  s->birth_ring[s->birth_pos] = (unsigned char)cluster;
  s->births += cluster;
  s->birth_pos = (s->birth_pos + 1) % TV_SCENE_BIRTH_WIN;
  const int changing = s->births >= 3;

  /* 4) Enerji zarfı istatistiği (1 s) */
  s->ehist[s->ehist_pos] = energy_db;
  s->ehist_pos = (s->ehist_pos + 1) % TV_SCENE_HIST;
  if (s->ehist_n < TV_SCENE_HIST) s->ehist_n++;
  float emax = -200.f, emean = 0;
  for (int i = 0; i < s->ehist_n; i++) { emean += s->ehist[i]; if (s->ehist[i] > emax) emax = s->ehist[i]; }
  emean /= (float)s->ehist_n;
  float evar = 0;
  int lows = 0;
  for (int i = 0; i < s->ehist_n; i++) {
    const float d = s->ehist[i] - emean;
    evar += d * d;
    if (s->ehist[i] < emax - 18.f) lows++; /* hece/kelime arası duraklama */
  }
  const float env_std = sqrtf(evar / (float)s->ehist_n);
  const float low_ratio = (float)lows / (float)s->ehist_n;

  /* 5) Ani darbe: hızlı enerji sıçraması + yüksek akı */
  const float onset = s->frames > 1 ? energy_db - s->e_slow : 0.f;
  s->e_slow = s->frames == 1 ? energy_db : s->e_slow + 0.05f * (energy_db - s->e_slow);
  /* Aday darbe, ancak enerji TR_WAIT çerçeve içinde tepeden >= TR_DROP dB düşerse onaylanır (kapı/tık hızla söner;
   * hece başlangıcı ise sürer — konuşmanın "darbe" sanılmasını önler). Etiket ~80 ms gecikir; yalnız tanı amaçlı. */
  if (s->transient_hold > 0) s->transient_hold--;
  if (s->t_wait == 0 && onset > 15.f && flux > 5.f && energy_db > -55.f) { s->t_wait = TR_WAIT; s->t_peak = energy_db; }
  else if (s->t_wait > 0) {
    if (energy_db > s->t_peak) s->t_peak = energy_db;
    if (energy_db < s->t_peak - TR_DROP) { s->transient_hold = 8; s->t_wait = 0; }
    else s->t_wait--;
  }

  /* 6) Anlık kanıtlar */
  const float a = 0.04f; /* ~250 ms zaman sabiti */
  const float tonal_now = changing ? clampf(((float)n_long - TONAL_OFF) / TONAL_DIV, 0.f, 1.f) : 0.f;
  s->vad_avg += a * (clampf(vad, 0.f, 1.f) - s->vad_avg);
  s->tonal_avg += a * (tonal_now - s->tonal_avg);
  s->flat_avg += a * (flatness - s->flat_avg);
  /* Müzik: kalıcı tonal tepeler + sürekli enerji (az duraklama). */
  const float cont = clampf(1.f - low_ratio * 3.f, 0.f, 1.f);
  float m = clampf(s->tonal_avg * 1.6f, 0.f, 1.f) * (0.35f + 0.65f * cont);
  /* Konuşma: VAD + hece ritmi (zarf değişkenliği / duraklamalar). */
  const float rhythm = clampf((env_std - 3.f) / 6.f, 0.f, 1.f) * 0.5f + clampf(low_ratio * 4.f, 0.f, 1.f) * 0.5f;
  float sp = s->vad_avg * (0.3f + 0.7f * rhythm);
  /* Gürültü: düz spektrum, düşük VAD, düşük tonallik. */
  float nz = clampf((s->flat_avg - 0.12f) / 0.25f, 0.f, 1.f) * (1.f - s->vad_avg) * (1.f - clampf(s->tonal_avg * 2.f, 0.f, 1.f));
  if (env_std < 2.5f && s->vad_avg < 0.3f) nz = clampf(nz + 0.3f, 0.f, 1.f); /* durağan uğultu */
  if ((n_vlong > 0 || n_tone > 0) && !changing) nz = clampf(nz + 0.4f, 0.f, 1.f); /* kalıcı tonlar: vızıltı/fan */

  const float b = 0.05f;
  s->info.s_music += b * (m - s->info.s_music);
  s->info.s_speech += b * (sp - s->info.s_speech);
  s->info.s_noise += b * (nz - s->info.s_noise);

  /* 7) Karar */
  /* Puan histerezisi: müzik sahnesine girmek 0,45, içinde kalmak 0,30 ister (müzik bir anda bitmez; ritmik
   * boşluklar sahneyi titretmez). Konuşma/gürültü müziğe yalnız giriş eşiğiyle geçer (kesinlik önce). */
  const int in_music = s->info.scene == TV_SCENE_MUSIC || s->info.scene == TV_SCENE_MIXED;
  const float mth = in_music ? 0.30f : 0.45f;
  int raw;
  if (energy_db < -62.f && emax < -55.f) raw = TV_SCENE_SILENCE;
  else if (s->transient_hold > 0 && s->info.s_music < 0.5f) raw = TV_SCENE_TRANSIENT;
  else if (s->info.s_music >= mth && s->info.s_speech >= 0.40f) raw = TV_SCENE_MIXED;
  else if (s->info.s_music >= mth) raw = TV_SCENE_MUSIC;
  else if (s->info.s_speech >= 0.35f || s->vad_avg >= 0.5f) raw = TV_SCENE_SPEECH; /* gürültü altında konuşma da */
  else if (s->info.s_noise >= 0.35f || s->vad_avg < 0.3f) raw = TV_SCENE_NOISE; /* enerji var, konuşma/müzik yok */
  else if (s->info.scene == TV_SCENE_SPEECH || s->info.scene == TV_SCENE_NOISE) raw = s->info.scene;
  else raw = s->info.s_noise > s->info.s_speech ? TV_SCENE_NOISE : TV_SCENE_SPEECH; /* müzik/darbe/sessizlik yapışkan değil */

  /* Histerezis: yeni karar 200 ms (darbe/sessizlik için 30 ms) sürmeden sahne değişmez. */
  if (raw == s->info.scene) {
    s->cand = raw;
    s->cand_frames = 0;
  } else {
    if (raw == s->cand) s->cand_frames++;
    else { s->cand = raw; s->cand_frames = 1; }
    const int need = (raw == TV_SCENE_TRANSIENT || raw == TV_SCENE_SILENCE) ? 3 : 20;
    if (s->cand_frames >= need) { s->info.scene = raw; s->cand_frames = 0; }
  }

  s->info.energy_db = energy_db;
  s->info.flatness = flatness;
  s->info.flux_db = flux;
  s->info.tonal = s->tonal_avg;
  s->info.env_std_db = env_std;
  s->info.low_ratio = low_ratio;
  s->info.vad = vad;
  s->info.raw_scene = raw;
  return s->info.scene;
}
