/* TR Live Voice Engine — Android JNI köprüsü (com.trlive.trlive_voice.VoiceEngine, SpatialPlayer). */
#include <jni.h>
#include <stdint.h>
#include "tv_engine.h"
#include "tv_spatial.h"

#define FN(name) Java_com_trlive_trlive_1voice_VoiceEngine_##name

JNIEXPORT jlong JNICALL FN(nativeCreate)(JNIEnv *env, jclass cls, jbyteArray blob) {
  (void)cls;
  if (!blob) return 0;
  jsize n = (*env)->GetArrayLength(env, blob);
  jbyte *p = (*env)->GetByteArrayElements(env, blob, NULL);
  if (!p) return 0;
  char err[128] = {0};
  tv_engine *e = tv_create(p, (int)n, err, (int)sizeof err);  /* veri kopyalanır */
  (*env)->ReleaseByteArrayElements(env, blob, p, JNI_ABORT);
  return (jlong)(intptr_t)e;
}

JNIEXPORT jint JNICALL FN(nativeSelfTest)(JNIEnv *env, jclass cls, jlong h) {
  (void)env; (void)cls;
  return (jint)tv_selftest((tv_engine *)(intptr_t)h);
}

JNIEXPORT void JNICALL FN(nativeDestroy)(JNIEnv *env, jclass cls, jlong h) {
  (void)env; (void)cls;
  tv_destroy((tv_engine *)(intptr_t)h);
}

JNIEXPORT void JNICALL FN(nativeSetEnabled)(JNIEnv *env, jclass cls, jlong h, jboolean on) {
  (void)env; (void)cls;
  tv_set_enabled((tv_engine *)(intptr_t)h, on ? 1 : 0);
}

JNIEXPORT void JNICALL FN(nativeSetBudget)(JNIEnv *env, jclass cls, jlong h, jint budgetUs, jint limit) {
  (void)env; (void)cls;
  tv_set_budget((tv_engine *)(intptr_t)h, (uint32_t)(budgetUs < 0 ? 0 : budgetUs), (int)limit);
}

JNIEXPORT void JNICALL FN(nativeClearAutoDisable)(JNIEnv *env, jclass cls, jlong h) {
  (void)env; (void)cls;
  tv_clear_auto_disable((tv_engine *)(intptr_t)h);
}

JNIEXPORT void JNICALL FN(nativeSetChannels)(JNIEnv *env, jclass cls, jlong h, jint channels) {
  (void)env; (void)cls;
  tv_set_channels((tv_engine *)(intptr_t)h, (int)channels);
}

/* Ses iş parçacığından her 10 ms'de çağrılır. Doğrudan (direct) ByteBuffer: kopya yok, bellek ayırma yok. */
JNIEXPORT jint JNICALL FN(nativeProcess)(JNIEnv *env, jclass cls, jlong h, jint bands, jint frames, jobject buffer) {
  (void)cls;
  if (!h || !buffer) return 0;
  float *buf = (float *)(*env)->GetDirectBufferAddress(env, buffer);
  jlong cap = (*env)->GetDirectBufferCapacity(env, buffer);
  if (!buf || cap <= 0) return 0;
  return (jint)tv_process((tv_engine *)(intptr_t)h, (int)bands, (int)frames, buf, (int)(cap / (jlong)sizeof(float)));
}

/* Akıllı müzik koruma: 0 kapalı (önceki davranışla bit düzeyinde aynı), 1 otomatik (sahne sınıflandırıcı). */
JNIEXPORT void JNICALL FN(nativeSetMusicMode)(JNIEnv *env, jclass cls, jlong h, jint mode) {
  (void)env; (void)cls;
  tv_set_music_mode((tv_engine *)(intptr_t)h, (int)mode);
}

/* Oda müziği hoparlörden çalıyor (mikrofona sızıyor): koruma devre dışı, gürültü bastırma tam. */
JNIEXPORT void JNICALL FN(nativeSetMusicBleed)(JNIEnv *env, jclass cls, jlong h, jboolean on) {
  (void)env; (void)cls;
  tv_set_music_bleed((tv_engine *)(intptr_t)h, on ? 1 : 0);
}

/* [frames_in, processed, bypassed, bad_format, nonfinite, overruns, avg_us*1000, max_us, vad*1000, enabled, active,
 *  auto_disabled, music_mode, music_bleed, scene (-1 kapalı), music_floor*1000, mean_gain*1000, frames_music,
 *  delayed, delay_samples, shifts, shifts_forced, makeup_db*1000] */
#define TV_STATS_LEN 23
JNIEXPORT jlongArray JNICALL FN(nativeStats)(JNIEnv *env, jclass cls, jlong h) {
  (void)cls;
  tv_stats s = {0};
  tv_get_stats((tv_engine *)(intptr_t)h, &s);
  jlong v[TV_STATS_LEN] = {(jlong)s.frames_in, (jlong)s.frames_processed, (jlong)s.frames_bypassed,
                           (jlong)s.frames_bad_format, (jlong)s.nonfinite_fixed, (jlong)s.overruns,
                           (jlong)(s.avg_us * 1000.0), (jlong)s.max_us, (jlong)(s.vad * 1000.f), s.enabled, s.active,
                           s.auto_disabled, s.music_mode, s.music_bleed, s.scene, (jlong)(s.music_floor * 1000.f),
                           (jlong)(s.mean_gain * 1000.f), (jlong)s.frames_music, s.delayed, s.delay_samples,
                           (jlong)s.shifts, (jlong)s.shifts_forced, (jlong)(s.makeup_db * 1000.f)};
  jlongArray out = (*env)->NewLongArray(env, TV_STATS_LEN);
  if (out) (*env)->SetLongArrayRegion(env, out, 0, TV_STATS_LEN, v);
  return out;
}

/* ---------------- 3D uzamsal ses (com.trlive.trlive_voice.SpatialPlayer) ----------------
 * Üretici (nativeSpPush) WebRTC'nin oynatma iş parçacığında AudioTrackSink.onData içinden, tüketici (nativeSpRender)
 * eklentinin çıkış iş parçacığından çağrılır. İkisi de bellek ayırmaz, kilit almaz (bkz. tv_spatial.h). */
#define SP(name) Java_com_trlive_trlive_1voice_SpatialPlayer_##name
#define SPH(h) ((tv_spatial *)(intptr_t)(h))

JNIEXPORT jlong JNICALL SP(nativeSpCreate)(JNIEnv *env, jclass cls) {
  (void)env; (void)cls;
  return (jlong)(intptr_t)tv_sp_create();
}

JNIEXPORT void JNICALL SP(nativeSpDestroy)(JNIEnv *env, jclass cls, jlong h) {
  (void)env; (void)cls;
  if (h) tv_sp_destroy(SPH(h));
}

JNIEXPORT void JNICALL SP(nativeSpSetMode)(JNIEnv *env, jclass cls, jlong h, jint mode) {
  (void)env; (void)cls;
  if (h) tv_sp_set_mode(SPH(h), (int)mode);
}

JNIEXPORT jint JNICALL SP(nativeSpAttach)(JNIEnv *env, jclass cls, jlong h, jint id) {
  (void)env; (void)cls;
  return h ? (jint)tv_sp_attach(SPH(h), (int)id) : -1;
}

JNIEXPORT void JNICALL SP(nativeSpDetach)(JNIEnv *env, jclass cls, jlong h, jint id) {
  (void)env; (void)cls;
  if (h) tv_sp_detach(SPH(h), (int)id);
}

JNIEXPORT void JNICALL SP(nativeSpSetSource)(JNIEnv *env, jclass cls, jlong h, jint id, jfloat az, jfloat dist, jfloat gain) {
  (void)env; (void)cls;
  if (h) tv_sp_set_source(SPH(h), (int)id, (float)az, (float)dist, (float)gain);
}

JNIEXPORT void JNICALL SP(nativeSpSetActive)(JNIEnv *env, jclass cls, jlong h, jint id, jboolean on) {
  (void)env; (void)cls;
  if (h) tv_sp_set_active(SPH(h), (int)id, on ? 1 : 0);
}

/* AudioTrackSink.onData: doğrudan ByteBuffer (WebRTC'nin kendi arabelleği, yalnız çağrı süresince geçerli). 16 bit
 * dışındaki biçim ya da arabellek boyutunu aşan çerçeve sayısı "biçim dışı" sayılır (frames=0 ile). */
JNIEXPORT jint JNICALL SP(nativeSpPush)(JNIEnv *env, jclass cls, jlong h, jint id, jobject buf, jint bits, jint rate,
                                         jint channels, jint frames) {
  (void)cls;
  if (!h || !buf) return -1;
  const int16_t *pcm = (const int16_t *)(*env)->GetDirectBufferAddress(env, buf);
  const jlong cap = (*env)->GetDirectBufferCapacity(env, buf);
  const jlong need = (jlong)frames * (jlong)(channels > 0 ? channels : 1) * 2;
  if (!pcm || bits != 16 || frames <= 0 || cap < need) return tv_sp_push(SPH(h), (int)id, pcm, 0, 1, TV_SP_RATE);
  return (jint)tv_sp_push(SPH(h), (int)id, pcm, (int)frames, (int)channels, (int)rate);
}

/* Çıkış: frames (<= TV_SP_BLOCK) stereo 16 bit örnek doğrudan ByteBuffer'a. */
JNIEXPORT jint JNICALL SP(nativeSpRender)(JNIEnv *env, jclass cls, jlong h, jobject buf, jint frames) {
  (void)cls;
  if (!h || !buf || frames <= 0 || frames > TV_SP_BLOCK) return -1;
  int16_t *out = (int16_t *)(*env)->GetDirectBufferAddress(env, buf);
  const jlong cap = (*env)->GetDirectBufferCapacity(env, buf);
  if (!out || cap < (jlong)frames * 4) return -1;
  return (jint)tv_sp_render(SPH(h), out, (int)frames);
}

/* [blocks, underruns, overflows, trims, clipped, softened, bad_format, avg_us*1000, max_us, active_sources, mode] */
#define TV_SP_STATS_LEN 11
JNIEXPORT jlongArray JNICALL SP(nativeSpStats)(JNIEnv *env, jclass cls, jlong h) {
  (void)cls;
  tv_sp_stats s = {0};
  if (h) tv_sp_get_stats(SPH(h), &s);
  jlong v[TV_SP_STATS_LEN] = {(jlong)s.blocks, (jlong)s.underruns, (jlong)s.overflows, (jlong)s.trims, (jlong)s.clipped,
                              (jlong)s.softened, (jlong)s.bad_format, (jlong)(s.avg_us * 1000.0), (jlong)s.max_us,
                              s.active_sources, s.mode};
  jlongArray out = (*env)->NewLongArray(env, TV_SP_STATS_LEN);
  if (out) (*env)->SetLongArrayRegion(env, out, 0, TV_SP_STATS_LEN, v);
  return out;
}
