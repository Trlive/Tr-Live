/* TR Live Voice Engine — 3D uzamsal ses işleyici. Bkz. tv_spatial.h (model, sınırlar, iş parçacığı kuralları). */
#include "tv_spatial.h"

#include <math.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define RING 8192u              /* kaynak başına ~170 ms (2'nin kuvveti) */
#define RMASK (RING - 1u)
#define DL 128                  /* gecikme hattı (en büyük ITD ~32 örnek) */
#define PRIME 960u              /* 20 ms birikince çalmaya başla */
#define HIGH 4800u              /* 100 ms'yi aşarsa ... */
#define TARGET 1440u            /* ... 30 ms'ye indir */

#define HEAD_A 0.0875f
#define SOUND_C 343.0f
#define PI_F 3.14159265358979f

typedef struct {
  /* denetim -> diğerleri */
  atomic_int in_use;
  atomic_int active;
  atomic_int gen;
  atomic_uint az_bits, dist_bits, gain_bits;
  /* üretici -> tüketici */
  atomic_uint wpos;
  atomic_uint rpos_pub;        /* tüketicinin yayınladığı okuma konumu (üretici doluluğu buradan bilir) */
  float ring[RING];
  /* yalnız üretici */
  int p_gen;
  double rs_pos;               /* yeniden örnekleme konumu (giriş örneği birimi) */
  float rs_prev;
  /* yalnız tüketici */
  unsigned rpos;
  int c_gen;
  int primed;
  float cx, cy, cdist, clevel; /* yumuşatılmış yön vektörü, mesafe, düzey */
  float dl[DL];
  int dl_pos;
  float cdl, cdr;              /* geçerli ITD gecikmeleri */
  float air_y, rear_x1, rear_y1, hs_lx1, hs_ly1, hs_rx1, hs_ry1;
} sp_src;

struct tv_spatial {
  sp_src src[TV_SP_MAX_SRC];
  atomic_int mode;
  /* tüketici */
  float bus[2 * TV_SP_BLOCK];
  float tmp[TV_SP_BLOCK];
  float lim_gain;
  /* sayaçlar: üretici yazar (overflows/bad_format), tüketici diğerlerini */
  atomic_ullong overflows, bad_format;
  tv_sp_stats s;
};

static inline unsigned f2u(float f) { unsigned u; memcpy(&u, &f, sizeof u); return u; }
static inline float u2f(unsigned u) { float f; memcpy(&f, &u, sizeof f); return f; }
static inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

static uint64_t now_us(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (uint64_t)ts.tv_sec * 1000000ull + (uint64_t)(ts.tv_nsec / 1000);
}

tv_spatial *tv_sp_create(void) {
  tv_spatial *sp = (tv_spatial *)calloc(1, sizeof(tv_spatial));
  if (!sp) return NULL;
  for (int i = 0; i < TV_SP_MAX_SRC; i++) {
    sp_src *s = &sp->src[i];
    atomic_store(&s->az_bits, f2u(0.f));
    atomic_store(&s->dist_bits, f2u(1.f));
    atomic_store(&s->gain_bits, f2u(1.f));
    atomic_store(&s->active, 1);
  }
  atomic_store(&sp->mode, TV_SP_BINAURAL);
  sp->lim_gain = 1.f;
  return sp;
}

void tv_sp_destroy(tv_spatial *sp) { free(sp); }

void tv_sp_set_mode(tv_spatial *sp, int mode) {
  if (!sp) return;
  atomic_store(&sp->mode, mode == TV_SP_BYPASS || mode == TV_SP_STEREO ? mode : TV_SP_BINAURAL);
}

static int valid(tv_spatial *sp, int id) { return sp && id >= 0 && id < TV_SP_MAX_SRC; }

int tv_sp_attach(tv_spatial *sp, int id) {
  if (!valid(sp, id)) return -1;
  sp_src *s = &sp->src[id];
  atomic_fetch_add(&s->gen, 1);   /* tüketici ve üretici yeni nesli görünce kendi durumunu sıfırlar */
  atomic_store(&s->active, 1);
  atomic_store(&s->in_use, 1);
  return 0;
}

void tv_sp_detach(tv_spatial *sp, int id) {
  if (!valid(sp, id)) return;
  atomic_store(&sp->src[id].in_use, 0);
  atomic_fetch_add(&sp->src[id].gen, 1);
}

void tv_sp_set_source(tv_spatial *sp, int id, float az, float dist, float gain) {
  if (!valid(sp, id)) return;
  if (!isfinite(az)) az = 0.f;
  if (!isfinite(dist)) dist = 1.f;
  if (!isfinite(gain)) gain = 1.f;
  while (az > 180.f) az -= 360.f;
  while (az < -180.f) az += 360.f;
  atomic_store(&sp->src[id].az_bits, f2u(az));
  atomic_store(&sp->src[id].dist_bits, f2u(clampf(dist, 0.2f, 50.f)));
  atomic_store(&sp->src[id].gain_bits, f2u(clampf(gain, 0.f, 2.f)));
}

void tv_sp_set_active(tv_spatial *sp, int id, int active) {
  if (valid(sp, id)) atomic_store(&sp->src[id].active, active ? 1 : 0);
}

/* ---------------- üretici ---------------- */

int tv_sp_push(tv_spatial *sp, int id, const int16_t *pcm, int frames, int channels, int rate) {
  if (!valid(sp, id) || !pcm) return -1;
  sp_src *s = &sp->src[id];
  if (!atomic_load_explicit(&s->in_use, memory_order_acquire)) return 0;
  if (frames <= 0 || channels < 1 || channels > 8 || rate < 8000 || rate > 96000 || frames > 4096) {
    atomic_fetch_add(&sp->bad_format, 1);
    return -2;
  }
  const int g = atomic_load(&s->gen);
  if (g != s->p_gen) { s->p_gen = g; s->rs_pos = 0.0; s->rs_prev = 0.f; }
  unsigned w = atomic_load_explicit(&s->wpos, memory_order_relaxed);
  const unsigned r = atomic_load_explicit(&s->rpos_pub, memory_order_acquire);
  const unsigned used = w - r;
  /* Boş yer: halka dolarsa (tüketici durdu / yavaş) yeni veri ATILIR, eski veri ezilmez. */
  int room = used >= RING - 64u ? 0 : (int)(RING - 64u - used);
  const float inv = 1.f / (32768.f * (float)channels);
  int written = 0, dropped = 0;
  if (rate == TV_SP_RATE) {
    for (int i = 0; i < frames; i++) {
      if (written >= room) { dropped = 1; break; }
      int acc = 0;
      for (int c = 0; c < channels; c++) acc += pcm[i * channels + c];
      s->ring[w & RMASK] = (float)acc * inv;
      w++;
      written++;
    }
  } else {
    /* Doğrusal ara değerleme (giriş hızı -> 48 kHz). Konum birimi giriş örneği; -1 = önceki çağrının son örneği. */
    const double step = (double)rate / (double)TV_SP_RATE;
    double pos = s->rs_pos;
    for (;;) {
      const int i0 = (int)floor(pos);
      const int i1 = i0 + 1;
      if (i1 > frames - 1) break;
      if (written >= room) { dropped = 1; break; }
      float a, b;
      if (i0 < 0) {
        a = s->rs_prev;
      } else {
        int acc = 0;
        for (int c = 0; c < channels; c++) acc += pcm[i0 * channels + c];
        a = (float)acc * inv;
      }
      int acc = 0;
      for (int c = 0; c < channels; c++) acc += pcm[i1 * channels + c];
      b = (float)acc * inv;
      const float t = (float)(pos - (double)i0);
      s->ring[w & RMASK] = a + (b - a) * t;
      w++;
      written++;
      pos += step;
    }
    int acc = 0;
    for (int c = 0; c < channels; c++) acc += pcm[(frames - 1) * channels + c];
    s->rs_prev = (float)acc * inv;
    pos -= (double)frames;
    s->rs_pos = pos < -1.0 ? -1.0 : pos;
  }
  if (dropped) atomic_fetch_add(&sp->overflows, 1);
  atomic_store_explicit(&s->wpos, w, memory_order_release);
  return written;
}

/* ---------------- model ---------------- */

float tv_sp_itd_samples(float az_deg) {
  const float th = az_deg * PI_F / 180.f;
  float phi = asinf(clampf(sinf(th), -1.f, 1.f)); /* ön/arka simetrik yanal açı */
  phi = fabsf(phi);
  return (HEAD_A / SOUND_C) * (phi + sinf(phi)) * (float)TV_SP_RATE;
}

float tv_sp_shadow_alpha(float ang_deg) {
  const float amin = 0.1f, thmin = 150.f;
  ang_deg = clampf(fabsf(ang_deg), 0.f, 180.f);
  return (1.f + amin * 0.5f) + (1.f - amin * 0.5f) * cosf(ang_deg / thmin * PI_F);
}

static inline float wrap180(float a) {
  while (a > 180.f) a -= 360.f;
  while (a < -180.f) a += 360.f;
  return a;
}

/* Brown-Duda kafa gölgesi, çift doğrusal dönüşüm: H(z) = (b0 + b1 z^-1) / (1 + a1 z^-1). */
static inline void shadow_coefs(float alpha, float *b0, float *b1, float *a1) {
  const float K = (float)TV_SP_RATE * HEAD_A / SOUND_C; /* fs / w0 */
  const float d = 1.f / (1.f + K);
  *b0 = (1.f + alpha * K) * d;
  *b1 = (1.f - alpha * K) * d;
  *a1 = (1.f - K) * d;
}

/* ---------------- tüketici ---------------- */

static void reset_consumer(sp_src *s) {
  s->rpos = atomic_load_explicit(&s->wpos, memory_order_acquire); /* eski veri atılır */
  atomic_store_explicit(&s->rpos_pub, s->rpos, memory_order_release);
  s->primed = 0;
  const float az = u2f(atomic_load(&s->az_bits)) * PI_F / 180.f;
  s->cx = sinf(az);
  s->cy = cosf(az);
  s->cdist = u2f(atomic_load(&s->dist_bits));
  s->clevel = 0.f;
  memset(s->dl, 0, sizeof s->dl);
  s->dl_pos = 0;
  s->cdl = s->cdr = 0.f;
  s->air_y = s->rear_x1 = s->rear_y1 = 0.f;
  s->hs_lx1 = s->hs_ly1 = s->hs_rx1 = s->hs_ry1 = 0.f;
}

/* Kaynaktan n örnek okur (eksikse sıfırla tamamlar). Dönüş: 1 = ses var, 0 = henüz/yine birikiyor. */
static int pull(tv_spatial *sp, sp_src *s, float *dst, int n) {
  const unsigned w = atomic_load_explicit(&s->wpos, memory_order_acquire);
  unsigned avail = w - s->rpos;
  if (avail > RING) { s->rpos = w - TARGET; avail = TARGET; sp->s.trims++; } /* tur atladı: güvenli konuma */
  if (!s->primed) {
    if (avail < PRIME) return 0;
    s->primed = 1;
  }
  if (avail > HIGH) { s->rpos += avail - TARGET; avail = TARGET; sp->s.trims++; }
  atomic_store_explicit(&s->rpos_pub, s->rpos, memory_order_release);
  const int k = (int)(avail < (unsigned)n ? avail : (unsigned)n);
  for (int i = 0; i < k; i++) dst[i] = s->ring[(s->rpos + (unsigned)i) & RMASK];
  s->rpos += (unsigned)k;
  atomic_store_explicit(&s->rpos_pub, s->rpos, memory_order_release);
  if (k < n) {
    for (int i = k; i < n; i++) dst[i] = 0.f;
    sp->s.underruns++;
    s->primed = 0; /* yeniden biriktir (takılma yerine kısa sessizlik) */
  }
  return 1;
}

static int render_core(tv_spatial *sp, int frames) {
  if (frames > TV_SP_BLOCK) frames = TV_SP_BLOCK;
  memset(sp->bus, 0, sizeof(float) * 2 * (size_t)frames);
  const int mode = atomic_load(&sp->mode);
  const float k_smooth = 1.f - expf(-(float)frames / (0.060f * (float)TV_SP_RATE)); /* ~60 ms */
  int nsrc = 0;
  for (int id = 0; id < TV_SP_MAX_SRC; id++) {
    sp_src *s = &sp->src[id];
    if (!atomic_load_explicit(&s->in_use, memory_order_acquire)) continue;
    const int g = atomic_load(&s->gen);
    if (g != s->c_gen) { s->c_gen = g; reset_consumer(s); }
    float *x = sp->tmp;
    if (!pull(sp, s, x, frames)) continue;
    nsrc++;

    /* hedefler ve yumuşatma (yön birim vektörde: ±180 geçişinde sıçrama olmaz) */
    const float taz = u2f(atomic_load(&s->az_bits)) * PI_F / 180.f;
    const float tdist = u2f(atomic_load(&s->dist_bits));
    const float tgain = u2f(atomic_load(&s->gain_bits));
    const int act = atomic_load(&s->active);
    s->cx += k_smooth * (sinf(taz) - s->cx);
    s->cy += k_smooth * (cosf(taz) - s->cy);
    s->cdist += k_smooth * (tdist - s->cdist);
    const float az_deg = atan2f(s->cx, s->cy) * 180.f / PI_F;
    const float dist_gain = clampf(1.f / fmaxf(s->cdist, 1.f), 0.3f, 1.f);
    const float lvl_target = act ? tgain * (mode == TV_SP_BYPASS ? 1.f : dist_gain) : 0.f;
    const float lvl0 = s->clevel;
    const float dlvl = (lvl_target - lvl0) / (float)frames;
    s->clevel = lvl_target;
    if (lvl0 == 0.f && lvl_target == 0.f) continue; /* susturulmuş: veri tüketildi, ses yok */

    float *L = sp->bus, *R = sp->bus + 1;
    if (mode == TV_SP_BYPASS) {
      for (int i = 0; i < frames; i++) {
        const float v = x[i] * (lvl0 + dlvl * (float)i);
        L[2 * i] += v;
        R[2 * i] += v;
      }
      continue;
    }

    /* ortak: hava soğurması (mesafeye bağlı alçak geçiren) + arka raf kısması */
    const float fc = 20000.f / (1.f + fmaxf(s->cdist - 1.f, 0.f) * 0.35f);
    const float a_air = expf(-2.f * PI_F * fc / (float)TV_SP_RATE);
    const float rear = fmaxf(0.f, -cosf(az_deg * PI_F / 180.f)); /* 1 = tam arka */
    const float a_hp = expf(-2.f * PI_F * 3000.f / (float)TV_SP_RATE); /* raf için 3 kHz yüksek geçiren */
    const float rear_cut = 0.45f * rear;                                /* arkada ~-5 dB tiz */
    for (int i = 0; i < frames; i++) {
      float v = x[i] * (lvl0 + dlvl * (float)i);
      s->air_y = (1.f - a_air) * v + a_air * s->air_y;
      v = s->air_y;
      const float hp = a_hp * (s->rear_y1 + v - s->rear_x1); /* tek kutuplu yüksek geçiren */
      s->rear_x1 = v;
      s->rear_y1 = hp;
      x[i] = v - rear_cut * hp;
    }

    if (mode == TV_SP_STEREO) {
      /* eşit güçlü kaydırma; ön/arka aynı yana katlanır, genişlik %70 (hoparlörde güvenli) */
      const float pan = 0.7f * s->cx; /* sin(az) */
      const float th = (pan + 1.f) * PI_F * 0.25f;
      const float gl = cosf(th), gr = sinf(th);
      for (int i = 0; i < frames; i++) {
        L[2 * i] += x[i] * gl;
        R[2 * i] += x[i] * gr;
      }
      continue;
    }

    /* BINAURAL: ITD (uzak kulak gecikir) + kulak başına kafa gölgesi */
    const float itd = tv_sp_itd_samples(az_deg);
    const float tdl = s->cx > 0.f ? itd : 0.f; /* kaynak sağda: sol kulak uzak */
    const float tdr = s->cx > 0.f ? 0.f : itd;
    const float ddl = (tdl - s->cdl) / (float)frames, ddr = (tdr - s->cdr) / (float)frames;
    float b0l, b1l, a1l, b0r, b1r, a1r;
    shadow_coefs(tv_sp_shadow_alpha(wrap180(az_deg + 90.f)), &b0l, &b1l, &a1l); /* sol kulak ekseni -90° */
    shadow_coefs(tv_sp_shadow_alpha(wrap180(az_deg - 90.f)), &b0r, &b1r, &a1r); /* sağ kulak ekseni +90° */
    for (int i = 0; i < frames; i++) {
      s->dl[s->dl_pos] = x[i];
      const float dlv = s->cdl + ddl * (float)i, drv = s->cdr + ddr * (float)i;
      float xl, xr;
      {
        const int di = (int)dlv;
        const float fr = dlv - (float)di;
        const float a = s->dl[(s->dl_pos - di + DL) & (DL - 1)], b = s->dl[(s->dl_pos - di - 1 + DL) & (DL - 1)];
        xl = a + (b - a) * fr;
      }
      {
        const int di = (int)drv;
        const float fr = drv - (float)di;
        const float a = s->dl[(s->dl_pos - di + DL) & (DL - 1)], b = s->dl[(s->dl_pos - di - 1 + DL) & (DL - 1)];
        xr = a + (b - a) * fr;
      }
      s->dl_pos = (s->dl_pos + 1) & (DL - 1);
      const float yl = b0l * xl + b1l * s->hs_lx1 - a1l * s->hs_ly1;
      s->hs_lx1 = xl;
      s->hs_ly1 = yl;
      const float yr = b0r * xr + b1r * s->hs_rx1 - a1r * s->hs_ry1;
      s->hs_rx1 = xr;
      s->hs_ry1 = yr;
      L[2 * i] += yl;
      R[2 * i] += yr;
    }
    s->cdl = tdl;
    s->cdr = tdr;
  }

  /* sınırlayıcı: blok tepe değerine göre, blok içinde doğrusal kazanç geçişi; son güvenlik kırpması çıktıda */
  float peak = 0.f;
  for (int i = 0; i < 2 * frames; i++) {
    const float a = fabsf(sp->bus[i]);
    if (a > peak) peak = a;
  }
  const float ceil_v = 0.95f;
  float g1 = sp->lim_gain + (1.f - sp->lim_gain) * 0.02f; /* yavaş bırakma (~0,5 s) */
  if (peak * g1 > ceil_v) g1 = ceil_v / peak;            /* hızlı yakalama */
  const float g0 = sp->lim_gain, dg = (g1 - g0) / (float)frames;
  for (int i = 0; i < frames; i++) {
    const float gg = g0 + dg * (float)(i + 1);
    sp->bus[2 * i] *= gg;
    sp->bus[2 * i + 1] *= gg;
  }
  sp->lim_gain = g1;
  sp->s.active_sources = nsrc;
  return nsrc;
}

/* Sınırlayıcının blok içi geçişinden taşan nadir tepeler için yumuşak doyum: |v| <= 0,9 dokunulmaz, üstü 1'e
 * asimptotik yaklaşır (sert kırpma ve tıkırtı olmaz). Dokunulan örnekler 'softened' sayacına yazılır. */
static inline float soft_clip(tv_spatial *sp, float v) {
  const float a = fabsf(v);
  if (a <= 0.9f) return v;
  sp->s.softened++;
  const float y = 0.9f + 0.1f * tanhf((a - 0.9f) * 10.f);
  return v < 0 ? -y : y;
}

static void account(tv_spatial *sp, uint64_t t0) {
  const uint64_t dt = now_us() - t0;
  const uint32_t d = dt > 0xffffffffull ? 0xffffffffu : (uint32_t)dt;
  sp->s.blocks++;
  if (d > sp->s.max_us) sp->s.max_us = d;
  sp->s.avg_us = sp->s.blocks == 1 ? (double)d : sp->s.avg_us * 0.99 + (double)d * 0.01;
}

int tv_sp_render(tv_spatial *sp, int16_t *out, int frames) {
  if (!sp || !out || frames <= 0) return 0;
  if (frames > TV_SP_BLOCK) frames = TV_SP_BLOCK;
  const uint64_t t0 = now_us();
  const int n = render_core(sp, frames);
  for (int i = 0; i < 2 * frames; i++) {
    float v = soft_clip(sp, sp->bus[i]) * 32767.f;
    if (v > 32767.f) { v = 32767.f; sp->s.clipped++; }
    else if (v < -32768.f) { v = -32768.f; sp->s.clipped++; }
    out[i] = (int16_t)lrintf(v);
  }
  account(sp, t0);
  return n;
}

int tv_sp_render_f(tv_spatial *sp, float *out, int frames) {
  if (!sp || !out || frames <= 0) return 0;
  if (frames > TV_SP_BLOCK) frames = TV_SP_BLOCK;
  const uint64_t t0 = now_us();
  const int n = render_core(sp, frames);
  for (int i = 0; i < 2 * frames; i++) {
    float v = soft_clip(sp, sp->bus[i]);
    if (v > 1.f) { v = 1.f; sp->s.clipped++; }
    else if (v < -1.f) { v = -1.f; sp->s.clipped++; }
    out[i] = v;
  }
  account(sp, t0);
  return n;
}

void tv_sp_get_stats(tv_spatial *sp, tv_sp_stats *out) {
  if (!sp || !out) return;
  *out = sp->s;
  out->overflows = atomic_load(&sp->overflows);
  out->bad_format = atomic_load(&sp->bad_format);
  out->mode = atomic_load(&sp->mode);
}
