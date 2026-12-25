package com.trlive.trlive_voice;

import android.graphics.Bitmap;
import android.os.Handler;

import org.webrtc.VideoFrame;
import org.webrtc.VideoSink;
import org.webrtc.VideoTrack;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Yerel kameradan tek bir KÜÇÜK kare alır (canlı yayın denetimi: mobile/lib/services/live_guard.dart).
 *
 * <p>Neden flutter_webrtc'nin {@code captureFrame}'i kullanılmıyor: tam boy JPEG sıkıştırma, çözme, döndürme, yeniden
 * sıkıştırma ve diske iki kez yazma işini kamera iş parçacığında, WebRTC'nin kare dağıtım kilidi altında yapıyor. O sırada
 * ana iş parçacığı ve WebRTC'nin ses paketlerini de taşıyan iş parçacığı aynı kilidi bekliyor: 15-20 saniyede bir görüntü
 * donuyor, konuşma takılıyordu. Burada kamera iş parçacığında yalnız küçültülmüş karenin kopyası alınır; renk dönüşümü ve
 * sıkıştırma arka plandadır, alıcı da kilit boşaldıktan sonra sökülür. Diske hiçbir şey yazılmaz.
 */
final class FrameGrabber implements VideoSink {
  interface Done {
    /** Ana iş parçacığında, bir kez. Kare alınamadıysa null. */
    void accept(byte[] jpeg);
  }

  /** Kamera kapanırsa kare hiç gelmez: istek sonsuza dek açık kalmasın. */
  static final long TIMEOUT_MS = 3000;

  private final VideoTrack track;
  private final int width;
  private final Handler main;
  private final Executor worker;
  private final Done done;
  private final AtomicBoolean taken = new AtomicBoolean();
  private boolean finished; // yalnız ana iş parçacığı
  private final Runnable timeout = () -> finish(null);

  private FrameGrabber(VideoTrack track, int width, Handler main, Executor worker, Done done) {
    this.track = track;
    this.width = width;
    this.main = main;
    this.worker = worker;
    this.done = done;
  }

  /** Ana iş parçacığında çağrılır (izin alıcı listesi orada yönetilir). */
  static void grab(VideoTrack track, int width, Handler main, Executor worker, Done done) {
    FrameGrabber g = new FrameGrabber(track, width, main, worker, done);
    main.postDelayed(g.timeout, TIMEOUT_MS);
    try {
      track.addSink(g);
    } catch (Throwable t) { // iz bu arada bırakılmış
      g.finish(null);
    }
  }

  @Override
  public void onFrame(VideoFrame frame) { // kamera iş parçacığı: en kısa sürede dönülür
    if (!taken.compareAndSet(false, true)) return;
    Small s = null;
    try {
      s = Small.copy(frame, width);
    } catch (Throwable ignored) {
      // kare okunamadı: bu tur atlanır
    }
    final Small small = s;
    try {
      worker.execute(() -> {
        byte[] out = null;
        try {
          if (small != null) out = small.jpeg(width);
        } catch (Throwable ignored) {
          // bellek yetmedi vb.: bu tur atlanır
        }
        final byte[] jpeg = out;
        main.post(() -> finish(jpeg));
      });
    } catch (RejectedExecutionException e) {
      main.post(timeout);
    }
  }

  private void finish(byte[] jpeg) {
    if (finished) return;
    finished = true;
    main.removeCallbacks(timeout);
    try {
      track.removeSink(this);
    } catch (Throwable ignored) {
      // iz kapatılmış: alıcı zaten sökülmüştür
    }
    done.accept(jpeg);
  }

  /** Küçültülmüş karenin düz (I420) kopyası. */
  static final class Small {
    final int w, h, rotation;
    final byte[] y, u, v;

    Small(int w, int h, int rotation, byte[] y, byte[] u, byte[] v) {
      this.w = w;
      this.h = h;
      this.rotation = ((rotation % 360) + 360) % 360;
      this.y = y;
      this.u = u;
      this.v = v;
    }

    /**
     * Dik duran karenin genişliği [target]'ın iki katı olacak kadar küçültüp kopyalar (son küçültme arka planda, düzgün
     * ortalama ile yapılır; kamera dokusundan tek adımda 6 kat küçültmek ayrıntıyı bozardı).
     */
    static Small copy(VideoFrame frame, int target) {
      VideoFrame.Buffer src = frame.getBuffer();
      final int sw = src.getWidth(), sh = src.getHeight();
      final int upright = frame.getRotation() % 180 == 0 ? sw : sh;
      final double k = Math.min(1.0, 2.0 * target / upright);
      final int w = even(sw * k), h = even(sh * k);
      VideoFrame.Buffer scaled = src.cropAndScale(0, 0, sw, sh, w, h);
      try {
        VideoFrame.I420Buffer i = scaled.toI420();
        if (i == null) return null; // doku okunamadı
        try {
          return new Small(w, h, frame.getRotation(),
              plane(i.getDataY(), i.getStrideY(), w, h),
              plane(i.getDataU(), i.getStrideU(), w / 2, h / 2),
              plane(i.getDataV(), i.getStrideV(), w / 2, h / 2));
        } finally {
          i.release();
        }
      } finally {
        scaled.release();
      }
    }

    private static int even(double v) {
      return Math.max(2, (int) Math.round(v / 2) * 2);
    }

    private static byte[] plane(ByteBuffer data, int stride, int w, int h) {
      ByteBuffer d = data.duplicate();
      final int base = d.position();
      byte[] out = new byte[w * h];
      for (int r = 0; r < h; r++) {
        d.position(base + r * stride);
        d.get(out, r * w, w);
      }
      return out;
    }

    int uprightWidth() {
      return rotation % 180 == 0 ? w : h;
    }

    int uprightHeight() {
      return rotation % 180 == 0 ? h : w;
    }

    /** Dik duran karenin ARGB pikselleri (BT.601, 16-235 → 0-255). */
    int[] argb() {
      final int ow = uprightWidth();
      int[] out = new int[w * h];
      for (int r = 0; r < h; r++) {
        for (int c = 0; c < w; c++) {
          final int yy = 298 * ((y[r * w + c] & 0xff) - 16) + 128;
          final int ci = (r / 2) * (w / 2) + c / 2;
          final int cb = (u[ci] & 0xff) - 128, cr = (v[ci] & 0xff) - 128;
          final int px = 0xff000000
              | clip((yy + 409 * cr) >> 8) << 16
              | clip((yy - 100 * cb - 208 * cr) >> 8) << 8
              | clip((yy + 516 * cb) >> 8);
          final int x, z; // dik karedeki sütun, satır (saat yönünde döndürme)
          switch (rotation) {
            case 90: x = h - 1 - r; z = c; break;
            case 180: x = w - 1 - c; z = h - 1 - r; break;
            case 270: x = r; z = w - 1 - c; break;
            default: x = c; z = r;
          }
          out[z * ow + x] = px;
        }
      }
      return out;
    }

    private static int clip(int v) {
      return v < 0 ? 0 : Math.min(v, 255);
    }

    byte[] jpeg(int target) {
      final int ow = uprightWidth(), oh = uprightHeight();
      Bitmap full = Bitmap.createBitmap(argb(), ow, oh, Bitmap.Config.ARGB_8888);
      Bitmap out = ow <= target ? full : Bitmap.createScaledBitmap(full, target, Math.max(1, Math.round(oh * (float) target / ow)), true);
      try {
        ByteArrayOutputStream o = new ByteArrayOutputStream(32 * 1024);
        return out.compress(Bitmap.CompressFormat.JPEG, 90, o) ? o.toByteArray() : null;
      } finally {
        if (out != full) out.recycle();
        full.recycle();
      }
    }
  }
}
