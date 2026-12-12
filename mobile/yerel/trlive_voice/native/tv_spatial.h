/* TR Live Voice Engine — 3D uzamsal ses işleyici (TRLSpatialAudioEngine).
 *
 * Görev: odadaki her uzak katılımcının (LiveKit SFU'dan gelen, WebRTC'nin çözdüğü) mono sesini, koltuk konumuna göre
 * YALNIZ YEREL olarak stereo/binaural işleyip tek bir stereo çıkışta karıştırmak. İşlenmiş ses hiçbir zaman
 * mikrofona ya da yukarı akışa (uplink) verilmez; bu modül yalnız dinleyicinin kulaklığına giden yolu üretir.
 *
 * Model (kendi uygulamamız; harici kod/veri yok):
 *  - Kafa gölgesi: Brown & Duda (1998) küresel kafa yapısal HRTF modeli — kulak başına tek kutuplu/tek sıfırlı
 *    süzgeç, alpha(theta) = (1 + amin/2) + (1 - amin/2) cos(theta/thetamin * 180°), amin = 0.1, thetamin = 150°.
 *  - Kulaklar arası zaman farkı (ITD): Woodworth formülü tau = (a/c)(|phi| + sin|phi|), a = 8.75 cm, c = 343 m/s;
 *    uzak kulağa kesirli gecikme (doğrusal ara değerleme).
 *  - Ön/arka: arkadaki kaynağa yüksek frekans raf kısması (kulak kepçesi gölgesi vekili).
 *  - Mesafe: ters mesafe yasası (1 m referans, en az -10,5 dB) + mesafeye bağlı hafif hava soğurması (alçak geçiren).
 *  DÜRÜSTLÜK NOTU: Bu ölçülmüş (SOFA) HRTF DEĞİLDİR; parametrik bir yaklaşımdır. Baş takibi yoktur; ön/arka
 *  karışması yapısal modellerde bilinen bir sınırdır. Yükseklik (elevation) modellenmez (koltuklar düzlemde).
 *
 * Kipler: 0 = BYPASS (mono -> iki kulak, konum yok), 1 = STEREO (güvenli eşit güçlü kaydırma; hoparlör/yedek),
 *         2 = BINAURAL (kulaklık).
 *
 * İş parçacıkları (kilitsiz):
 *  - Denetim (ana/kuyruk): attach/detach/set_source/set_active/set_mode — atomik değişkenler.
 *  - Üretici (WebRTC oynatma iş parçacığı, AudioTrackSink.onData): tv_sp_push — kaynak başına tek üretici halka.
 *  - Tüketici (çıkış iş parçacığımız): tv_sp_render.
 *  tv_sp_push ve tv_sp_render bellek ayırmaz, kilit almaz, G/Ç yapmaz. Tüm bellek tv_sp_create'te ayrılır.
 */
#ifndef TRLIVE_TV_SPATIAL_H
#define TRLIVE_TV_SPATIAL_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TV_SP_MAX_SRC 24
#define TV_SP_RATE 48000
#define TV_SP_BLOCK 480       /* tv_sp_render en çok bu kadar çerçeve üretir (10 ms) */

enum { TV_SP_BYPASS = 0, TV_SP_STEREO = 1, TV_SP_BINAURAL = 2 };

typedef struct tv_spatial tv_spatial;

typedef struct {
  uint64_t blocks;          /* üretilen çıkış bloğu */
  uint64_t underruns;       /* kaynak halkası boşaldı (veri gelmedi) */
  uint64_t overflows;       /* halka doldu, üreticinin verisi atıldı */
  uint64_t trims;           /* gecikme birikti, eski veri atlandı */
  uint64_t clipped;         /* sert kırpılan örnek (yumuşak doyum sonrası; beklenen 0) */
  uint64_t softened;        /* yumuşak doyuma giren örnek (sınırlayıcı geçişinde nadir tepeler) */
  uint64_t bad_format;      /* desteklenmeyen biçimde gelen üretici çağrısı */
  double avg_us;            /* blok başına ortalama işleme süresi */
  uint32_t max_us;
  int active_sources;       /* son blokta işlenen kaynak */
  int mode;
} tv_sp_stats;

tv_spatial *tv_sp_create(void);
void tv_sp_destroy(tv_spatial *sp);

void tv_sp_set_mode(tv_spatial *sp, int mode);

/* Kaynak yuvası. id: 0..TV_SP_MAX_SRC-1. attach eski veriyi atar (tüketici bir sonraki blokta temiz başlar). */
int tv_sp_attach(tv_spatial *sp, int id);
void tv_sp_detach(tv_spatial *sp, int id);

/* Konum: azimut derece (0 = tam ön, +90 = sağ, -90 = sol, ±180 = arka), mesafe metre (>= 0.2), kazanç 0..2.
 * Değişiklikler ~60 ms'de yumuşak uygulanır (koltuk değişiminde tıkırtı olmaz). */
void tv_sp_set_source(tv_spatial *sp, int id, float azimuth_deg, float distance_m, float gain);

/* 0 = sustur (10 ms yumuşak), 1 = duyulur. Susturulmuş kaynağın verisi yine tüketilir (gecikme birikmez). */
void tv_sp_set_active(tv_spatial *sp, int id, int active);

/* Üretici: 16 bit PCM (aralıklı kanallar), herhangi bir hız (48 kHz dışı doğrusal yeniden örneklenir), kanallar
 * ortalanarak monoya indirilir. Dönüş: yazılan 48 kHz örnek sayısı, <0 hata. */
int tv_sp_push(tv_spatial *sp, int id, const int16_t *pcm, int frames, int channels, int sample_rate);

/* Tüketici: frames (<= TV_SP_BLOCK) stereo aralıklı 16 bit örnek üretir. Dönüş: işlenen kaynak sayısı. */
int tv_sp_render(tv_spatial *sp, int16_t *out_lr, int frames);

/* Aynısı, float (-1..1) çıktı; testler ve ölçüm için. */
int tv_sp_render_f(tv_spatial *sp, float *out_lr, int frames);

void tv_sp_get_stats(tv_spatial *sp, tv_sp_stats *out);

/* Model yardımcıları (testler): ITD (örnek) ve kafa gölgesi alpha katsayısı. */
float tv_sp_itd_samples(float azimuth_deg);
float tv_sp_shadow_alpha(float angle_from_ear_deg);

#ifdef __cplusplus
}
#endif
#endif
