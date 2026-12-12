package com.trlive.trlive_voice;

import com.cloudwebrtc.webrtc.audio.AudioProcessingAdapter;

import java.nio.ByteBuffer;

/**
 * flutter_webrtc'nin mikrofon "işleme sonrası" kancasına (AudioProcessingController.capturePostProcessing) takılan
 * işlemci. WebRTC her 10 ms'de {@link #process} çağırır; arabellek yerinde değiştirilir.
 *
 * <p>Kanca WebRTC APM'nin kendi işlemesinden (AEC/AGC/HPF) SONRA çalışır: ikinci bir yankı giderici ya da ikinci bir
 * mikrofon yakalama yoktur. Yerel motor kaldırılmadan önce kancadan çıkarılır (AudioProcessingAdapter listesi
 * senkronize: çıkarıldıktan sonra process çağrılmaz), böylece ses iş parçacığı serbest bırakılmış belleğe dokunmaz.
 */
final class VoiceEngine implements AudioProcessingAdapter.ExternalAudioFrameProcessing {
  static boolean libraryLoaded;

  static {
    try {
      System.loadLibrary("trlive_voice");
      libraryLoaded = true;
    } catch (Throwable t) {
      libraryLoaded = false;
    }
  }

  private volatile long handle;
  /**
   * Denetim yolları (stats/selfTest/setEnabled/destroy) ana iş parçacığı ile kuyruk iş parçacığından aynı anda
   * gelebilir: destroy, bir stats çağrısı yerel belleği okurken belleği bırakmasın diye bu kilit altında çalışırlar.
   * Ses iş parçacığı ({@link #process}) kilit almaz; onun güvenliği kancadan önce çıkarılmakla sağlanır.
   */
  private final Object lock = new Object();
  final String model;
  volatile int sampleRate;
  volatile int channels;

  private VoiceEngine(long handle, String model) {
    this.handle = handle;
    this.model = model;
  }

  /** Model verisinden motor oluşturur; başarısızsa null. */
  static VoiceEngine create(byte[] blob, String model) {
    if (!libraryLoaded || blob == null) return null;
    long h = nativeCreate(blob);
    return h == 0 ? null : new VoiceEngine(h, model);
  }

  /** Yükleme doğrulaması (kancaya takılmadan önce): 0 = geçti. */
  int selfTest() {
    synchronized (lock) { long h = handle; return h == 0 ? -1 : nativeSelfTest(h); }
  }

  void setEnabled(boolean on) {
    synchronized (lock) { long h = handle; if (h != 0) nativeSetEnabled(h, on); }
  }

  void setBudget(int budgetUs, int limitPer100) {
    synchronized (lock) { long h = handle; if (h != 0) nativeSetBudget(h, budgetUs, limitPer100); }
  }

  void clearAutoDisable() {
    synchronized (lock) { long h = handle; if (h != 0) nativeClearAutoDisable(h); }
  }

  /** Akıllı müzik koruma: 0 kapalı (önceki davranış), 1 otomatik (sahne sınıflandırıcı + bant kazancı alt sınırı). */
  void setMusicMode(int mode) {
    synchronized (lock) { long h = handle; if (h != 0) nativeSetMusicMode(h, mode); }
  }

  /** Oda müziği hoparlörden çalıyor (mikrofona sızar): koruma devre dışı, gürültü bastırma tam. */
  void setMusicBleed(boolean on) {
    synchronized (lock) { long h = handle; if (h != 0) nativeSetMusicBleed(h, on); }
  }

  long[] stats() {
    synchronized (lock) { long h = handle; return h == 0 ? null : nativeStats(h); }
  }

  /** Yalnız kancadan çıkarıldıktan SONRA çağrılmalı. */
  void destroy() {
    synchronized (lock) {
      long h = handle;
      handle = 0;
      if (h != 0) nativeDestroy(h);
    }
  }

  // ---- WebRTC kancası (ses iş parçacığı) ----
  @Override
  public void initialize(int sampleRateHz, int numChannels) {
    sampleRate = sampleRateHz;
    channels = numChannels;
    long h = handle;
    if (h != 0) nativeSetChannels(h, numChannels); // != 1 ise yerel motor dokunmadan geçirir
  }

  @Override
  public void reset(int newRate) {
    sampleRate = newRate;
  }

  @Override
  public void process(int numBands, int numFrames, ByteBuffer buffer) {
    long h = handle;
    if (h != 0) nativeProcess(h, numBands, numFrames, buffer);
  }

  private static native long nativeCreate(byte[] blob);
  private static native void nativeDestroy(long h);
  private static native int nativeSelfTest(long h);
  private static native void nativeSetEnabled(long h, boolean on);
  private static native void nativeSetBudget(long h, int budgetUs, int limitPer100);
  private static native void nativeClearAutoDisable(long h);
  private static native void nativeSetChannels(long h, int channels);
  private static native int nativeProcess(long h, int bands, int frames, ByteBuffer buffer);
  private static native void nativeSetMusicMode(long h, int mode);
  private static native void nativeSetMusicBleed(long h, boolean on);
  private static native long[] nativeStats(long h);
}
