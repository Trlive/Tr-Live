package com.trlive.trlive_voice;

import android.graphics.Bitmap;
import android.os.Handler;

import org.webrtc.VideoFrame;
import org.webrtc.VideoSink;
import org.webrtc.VideoTrack;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Yerel kameradan küçük kare alma ({@link FrameGrabber}): renk, döndürme, satır adımı, tek kare, süre sınırı ve hangi işin
 * hangi iş parçacığında yapıldığı. Android/WebRTC sınıfları taklittir; gerçek telefonda süre burada ölçülmez.
 */
public final class FrameGrabberTest {
  private static int fails;

  private static void ok(boolean c, String msg) {
    System.out.println((c ? "  GEÇTİ  " : "  KALDI  ") + msg);
    if (!c) fails++;
  }

  /** Düz renkli ya da köşesi işaretli I420 kare; satır adımı genişlikten büyük, veri başlangıcı kaydırılmış. */
  static final class Img implements VideoFrame.I420Buffer {
    final int w, h, pad = 7;
    final ByteBuffer y, u, v;
    int refs = 1;
    static final List<Img> made = new ArrayList<>();

    Img(int w, int h) {
      this.w = w;
      this.h = h;
      y = plane(w, h);
      u = plane(w / 2, h / 2);
      v = plane(w / 2, h / 2);
      made.add(this);
    }

    private ByteBuffer plane(int pw, int ph) {
      ByteBuffer b = ByteBuffer.allocateDirect(3 + (pw + pad) * ph);
      for (int i = 0; i < b.capacity(); i++) b.put(i, (byte) 0x55); // dolgu okunursa renk bozulur
      b.position(3);
      return b;
    }

    /** (x0,y0)-(x1,y1) dikdörtgenini verilen renge boyar (çift koordinatlar). */
    Img fill(int x0, int y0, int x1, int y1, int yy, int uu, int vv) {
      for (int r = y0; r < y1; r++) for (int c = x0; c < x1; c++) y.put(3 + r * (w + pad) + c, (byte) yy);
      for (int r = y0 / 2; r < y1 / 2; r++) {
        for (int c = x0 / 2; c < x1 / 2; c++) {
          u.put(3 + r * (w / 2 + pad) + c, (byte) uu);
          v.put(3 + r * (w / 2 + pad) + c, (byte) vv);
        }
      }
      return this;
    }

    @Override public int getWidth() { return w; }
    @Override public int getHeight() { return h; }
    @Override public VideoFrame.I420Buffer toI420() { refs++; return this; }
    @Override public void retain() { refs++; }
    @Override public void release() { refs--; }
    @Override public ByteBuffer getDataY() { return y.slice(); }
    @Override public ByteBuffer getDataU() { return u.slice(); }
    @Override public ByteBuffer getDataV() { return v.slice(); }
    @Override public int getStrideY() { return w + pad; }
    @Override public int getStrideU() { return w / 2 + pad; }
    @Override public int getStrideV() { return w / 2 + pad; }

    @Override
    public VideoFrame.Buffer cropAndScale(int cx, int cy, int cw, int ch, int sw, int sh) {
      Img o = new Img(sw, sh); // en yakın komşu
      for (int r = 0; r < sh; r++) for (int c = 0; c < sw; c++) o.y.put(3 + r * (sw + pad) + c, y.get(3 + (r * h / sh) * (w + pad) + c * w / sw));
      for (int r = 0; r < sh / 2; r++) {
        for (int c = 0; c < sw / 2; c++) {
          final int from = 3 + (r * (h / 2) / (sh / 2)) * (w / 2 + pad) + c * (w / 2) / (sw / 2), to = 3 + r * (sw / 2 + pad) + c;
          o.u.put(to, u.get(from));
          o.v.put(to, v.get(from));
        }
      }
      return o;
    }
  }

  /** Gecikmeli işler ayrı durur: test, süre sınırını yalnız istediğinde doldurur. */
  static final class Main extends Handler {
    final List<Runnable> later = new ArrayList<>();

    Main() {
      super(null);
    }

    @Override
    public boolean postDelayed(Runnable r, long ms) {
      if (ms != FrameGrabber.TIMEOUT_MS) throw new IllegalArgumentException("süre");
      return later.add(r);
    }

    @Override
    public void removeCallbacks(Runnable r) {
      super.removeCallbacks(r);
      later.remove(r);
    }

    void timeUp() {
      for (Runnable r : new ArrayList<>(later)) r.run();
    }
  }

  private static boolean near(int px, int r, int g, int b) {
    return Math.abs((px >> 16 & 255) - r) <= 3 && Math.abs((px >> 8 & 255) - g) <= 3 && Math.abs((px & 255) - b) <= 3 && (px >>> 24) == 255;
  }

  public static void main(String[] a) throws Exception {
    System.out.println("Renk (BT.601)");
    final int[][] colors = {{235, 128, 128, 255, 255, 255}, {16, 128, 128, 0, 0, 0}, {81, 90, 240, 255, 0, 0}, {145, 54, 34, 0, 255, 0}, {41, 240, 110, 0, 0, 255}, {126, 128, 128, 128, 128, 128}};
    for (int[] c : colors) {
      FrameGrabber.Small s = FrameGrabber.Small.copy(new VideoFrame(new Img(64, 48).fill(0, 0, 64, 48, c[0], c[1], c[2]), 0, 0), 224);
      boolean all = true;
      for (int px : s.argb()) all &= near(px, c[3], c[4], c[5]);
      ok(all, "YUV " + c[0] + "," + c[1] + "," + c[2] + " -> RGB " + c[3] + "," + c[4] + "," + c[5]);
    }

    System.out.println("Boyut ve döndürme (kamera karesi 1280x720, sol üst köşesi beyaz)");
    for (int rot : new int[] {0, 90, 180, 270}) {
      Img big = new Img(1280, 720).fill(0, 0, 1280, 720, 16, 128, 128).fill(0, 0, 320, 180, 235, 128, 128);
      FrameGrabber.Small s = FrameGrabber.Small.copy(new VideoFrame(big, rot, 0), 224);
      final int w = s.uprightWidth(), h = s.uprightHeight();
      int[] px = s.argb();
      final boolean tl = near(px[0], 255, 255, 255), tr = near(px[w - 1], 255, 255, 255),
          bl = near(px[(h - 1) * w], 255, 255, 255), br = near(px[h * w - 1], 255, 255, 255);
      // Saat yönünde döndürme: sol üst köşe 90°'de sağ üste, 180°'de sağ alta, 270°'de sol alta gider.
      final boolean corner = rot == 0 ? tl && !tr && !bl && !br : rot == 90 ? tr && !tl && !bl && !br : rot == 180 ? br && !tl && !tr && !bl : bl && !tl && !tr && !br;
      ok(w == 448 && Math.abs(h - (rot % 180 == 0 ? 252 : 796)) <= 2 && corner, rot + "°: " + w + "x" + h);
    }
    FrameGrabber.Small small = FrameGrabber.Small.copy(new VideoFrame(new Img(160, 120).fill(0, 0, 160, 120, 100, 128, 128), 0, 0), 224);
    ok(small.w == 160 && small.h == 120, "küçük kare büyütülmez");

    System.out.println("Akış");
    ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
      Thread th = new Thread(r, "arka-plan");
      th.setDaemon(true);
      return th;
    });
    final Thread mainThread = Thread.currentThread();
    {
      Img.made.clear();
      VideoTrack t = new VideoTrack();
      Main main = new Main();
      List<byte[]> got = new ArrayList<>();
      FrameGrabber.grab(t, 224, main, worker, got::add);
      VideoSink s = t.sinks.get(0);
      Thread cam = new Thread(() -> {
        for (int i = 0; i < 5; i++) s.onFrame(new VideoFrame(new Img(1280, 720).fill(0, 0, 1280, 720, 90, 128, 128), 270, 0));
      }, "kamera");
      cam.start();
      cam.join();
      ok(got.isEmpty() && t.sinks.size() == 1, "kamera iş parçacığı sonucu beklemez, alıcıyı sökmez");
      worker.submit(() -> {}).get(5, TimeUnit.SECONDS);
      main.runPending(10);
      ok(got.size() == 1 && "224 398 90".equals(new String(got.get(0), "UTF-8")), "beş kareden yalnız biri alındı: " + (got.isEmpty() ? "-" : new String(got.get(0), "UTF-8")));
      ok("arka-plan".equals(Bitmap.compressedOn.getName()), "sıkıştırma arka planda: " + Bitmap.compressedOn.getName());
      ok(t.sinks.isEmpty() && t.removedOn == mainThread, "alıcı ana iş parçacığında söküldü");
      int copies = 0;
      boolean released = true;
      for (Img i : Img.made) {
        if (i.w == 1280) continue;
        copies++;
        released &= i.refs == 0;
      }
      ok(copies == 1 && released, "ara karenin belleği bırakıldı, tek kopya alındı");
      ok(Bitmap.alive == 0, "bitmap'ler bırakıldı");
      ok(main.later.isEmpty(), "bekleyen zaman aşımı kaldırıldı");
    }
    {
      VideoTrack t = new VideoTrack();
      Main main = new Main();
      List<byte[]> got = new ArrayList<>();
      FrameGrabber.grab(t, 224, main, worker, got::add);
      VideoSink s = t.sinks.get(0);
      main.timeUp(); // kare hiç gelmedi
      ok(got.size() == 1 && got.get(0) == null && t.sinks.isEmpty(), "kamera kapalı: süre sınırında null, alıcı söküldü");
      s.onFrame(new VideoFrame(new Img(64, 48).fill(0, 0, 64, 48, 90, 128, 128), 0, 0)); // geç gelen kare
      worker.submit(() -> {}).get(5, TimeUnit.SECONDS);
      main.runPending(10);
      ok(got.size() == 1, "geç gelen kare ikinci kez yanıt vermez");
    }
    {
      VideoTrack t = new VideoTrack();
      t.dispose();
      Main main = new Main();
      List<byte[]> got = new ArrayList<>();
      FrameGrabber.grab(t, 224, main, worker, got::add);
      ok(got.size() == 1 && got.get(0) == null, "bırakılmış iz: hata fırlatılmaz, null");
    }
    {
      VideoTrack t = new VideoTrack();
      Main main = new Main();
      List<byte[]> got = new ArrayList<>();
      FrameGrabber.grab(t, 224, main, worker, got::add);
      worker.shutdown(); // eklenti kapanıyor
      t.sinks.get(0).onFrame(new VideoFrame(new Img(64, 48), 0, 0));
      main.runPending(10);
      ok(got.size() == 1 && got.get(0) == null && t.sinks.isEmpty(), "eklenti kapanırken: çökme yok, alıcı söküldü");
    }
    System.out.println(fails == 0 ? "SONUÇ: GEÇTİ" : "SONUÇ: " + fails + " KALDI");
    System.exit(fails == 0 ? 0 : 1);
  }
}
