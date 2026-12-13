package android.os;

import java.util.concurrent.ConcurrentLinkedQueue;

/** Taklit ana iş parçacığı: gönderilen işler kuyrukta bekler, test runPending() ile (gecikmeyi yok sayarak) çalıştırır. */
public class Handler {
  private final ConcurrentLinkedQueue<Runnable> q = new ConcurrentLinkedQueue<>();

  public Handler(Looper l) {}

  public boolean post(Runnable r) {
    q.add(r);
    return true;
  }

  public boolean postDelayed(Runnable r, long ms) {
    q.add(r);
    return true;
  }

  public void removeCallbacks(Runnable r) {
    q.removeIf(x -> x == r);
  }

  /** Kuyruktaki işleri çalıştırır (çalışırken eklenenler dahil, en çok [max] iş). */
  public int runPending(int max) {
    int n = 0;
    Runnable r;
    while (n < max && (r = q.poll()) != null) {
      r.run();
      n++;
    }
    return n;
  }
}
