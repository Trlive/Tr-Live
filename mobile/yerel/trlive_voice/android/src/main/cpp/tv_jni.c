/* TR Live Voice Engine — Android JNI köprüsü (com.trlive.trlive_voice.VoiceEngine). */
#include <jni.h>
#include <stdint.h>
#include "tv_engine.h"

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
 *  auto_disabled, music_mode, music_bleed, scene (-1 kapalı), music_floor*1000, mean_gain*1000, frames_music] */
#define TV_STATS_LEN 18
JNIEXPORT jlongArray JNICALL FN(nativeStats)(JNIEnv *env, jclass cls, jlong h) {
  (void)cls;
  tv_stats s = {0};
  tv_get_stats((tv_engine *)(intptr_t)h, &s);
  jlong v[TV_STATS_LEN] = {(jlong)s.frames_in, (jlong)s.frames_processed, (jlong)s.frames_bypassed,
                           (jlong)s.frames_bad_format, (jlong)s.nonfinite_fixed, (jlong)s.overruns,
                           (jlong)(s.avg_us * 1000.0), (jlong)s.max_us, (jlong)(s.vad * 1000.f), s.enabled, s.active,
                           s.auto_disabled, s.music_mode, s.music_bleed, s.scene, (jlong)(s.music_floor * 1000.f),
                           (jlong)(s.mean_gain * 1000.f), (jlong)s.frames_music};
  jlongArray out = (*env)->NewLongArray(env, TV_STATS_LEN);
  if (out) (*env)->SetLongArrayRegion(env, out, 0, TV_STATS_LEN, v);
  return out;
}
