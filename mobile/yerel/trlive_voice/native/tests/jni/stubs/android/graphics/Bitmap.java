package android.graphics;

import java.io.OutputStream;

/** Taklit: pikselleri saklar; compress() "genişlik yükseklik kalite" yazar ve hangi iş parçacığında çağrıldığını tutar. */
public class Bitmap {
  public enum Config { ARGB_8888 }

  public enum CompressFormat { JPEG }

  public static volatile Thread compressedOn;
  public static volatile int alive;
  public final int width, height;

  private Bitmap(int w, int h) {
    width = w;
    height = h;
    alive++;
  }

  public static Bitmap createBitmap(int[] px, int w, int h, Config c) {
    if (px.length != w * h) throw new IllegalArgumentException("piksel sayısı");
    return new Bitmap(w, h);
  }

  public static Bitmap createScaledBitmap(Bitmap b, int w, int h, boolean filter) {
    return new Bitmap(w, h);
  }

  public boolean compress(CompressFormat f, int quality, OutputStream o) {
    compressedOn = Thread.currentThread();
    try {
      o.write((width + " " + height + " " + quality).getBytes("UTF-8"));
    } catch (java.io.IOException e) {
      return false;
    }
    return true;
  }

  public void recycle() {
    alive--;
  }
}
