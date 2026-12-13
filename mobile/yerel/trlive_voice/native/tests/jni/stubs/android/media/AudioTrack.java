package android.media;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Taklit çıkış: yazılan stereo 16 bit örneklerin sol/sağ enerjisini toplar; write gerçek zamanlı gibi ~10 ms bekler. */
public class AudioTrack {
  public static final int MODE_STREAM = 1;
  public static final int STATE_INITIALIZED = 1;
  public static final int WRITE_BLOCKING = 0;
  public static volatile AudioTrack last;
  public static volatile boolean failInit;
  public static volatile int failAfterWrites = -1;

  public final AudioAttributes attrs;
  public final AudioFormat format;
  public volatile boolean playing, released;
  public volatile long writes;
  private double sumL, sumR;
  private long n;

  public AudioTrack(AudioAttributes a, AudioFormat f, int size, int mode, int session) {
    attrs = a;
    format = f;
    last = this;
  }

  public static int getMinBufferSize(int rate, int mask, int enc) {
    return 3840;
  }

  public int getState() {
    return failInit ? 0 : STATE_INITIALIZED;
  }

  public void play() {
    playing = true;
  }

  public void pause() {
    playing = false;
  }

  public void flush() {}

  public void stop() {
    playing = false;
  }

  public void release() {
    released = true;
  }

  public int write(ByteBuffer b, int size, int mode) {
    if (released) return -3;
    if (failAfterWrites >= 0 && writes >= failAfterWrites) return -6;
    ByteBuffer v = b.duplicate().order(ByteOrder.nativeOrder());
    double l = 0, r = 0;
    for (int i = 0; i + 3 < size; i += 4) {
      double x = v.getShort(i), y = v.getShort(i + 2);
      l += x * x;
      r += y * y;
    }
    synchronized (this) {
      sumL += l;
      sumR += r;
      n += size / 4;
    }
    writes++;
    try {
      Thread.sleep(10);
    } catch (InterruptedException ignored) {
    }
    return size;
  }

  /** {rmsL, rmsR} ve sıfırla. */
  public synchronized double[] takeRms() {
    double[] out = {n == 0 ? 0 : Math.sqrt(sumL / n), n == 0 ? 0 : Math.sqrt(sumR / n)};
    sumL = sumR = 0;
    n = 0;
    return out;
  }
}
