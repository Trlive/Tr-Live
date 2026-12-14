package com.trlive.trlive_voice;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Handler;

import com.cloudwebrtc.webrtc.FlutterWebRTCPlugin;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Masaüstü JVM'de JNI köprüsü ve eklentinin Java mantığı testi. Yerel kütüphane GERÇEK (libtrlive_voice, masaüstü
 * derlemesi); Android ve WebRTC sınıfları en küçük taklitlerdir (tests/jni/stubs). Gerçek cihaz testi YERİNE GEÇMEZ:
 * Android ses yolu, gerçek WebRTC iz/kanca davranışı ve gecikme burada ölçülmez.
 *
 * <p>Kullanım: java -Djava.library.path=&lt;derleme&gt; -cp &lt;sınıflar&gt; com.trlive.trlive_voice.SpatialJniTest
 * &lt;rnnoise02_default.bin&gt;
 */
public final class SpatialJniTest {
  private static int fails;

  private static void ok(boolean c, String msg) {
    System.out.println((c ? "  GEÇTİ  " : "  KALDI  ") + msg);
    if (!c) fails++;
  }

  private static final class Rig {
    final AudioManager am = new AudioManager();
    final Handler main = new Handler(null);
    final FlutterWebRTCPlugin webrtc = new FlutterWebRTCPlugin();
    final io.flutter.embedding.engine.FlutterEngine engine = new io.flutter.embedding.engine.FlutterEngine();
    final SpatialPlayer sp;

    Rig() {
      Context ctx = new Context();
      ctx.service = am;
      engine.plugins.put(FlutterWebRTCPlugin.class, webrtc);
      FlutterWebRTCPlugin.sharedSingleton = webrtc;
      sp = new SpatialPlayer(ctx, main, engine);
    }

    org.webrtc.AudioTrack track(String id) {
      org.webrtc.AudioTrack t = new org.webrtc.AudioTrack();
      webrtc.remote.put(id, t);
      return t;
    }

    void route(int type) {
      am.commDevice = new AudioDeviceInfo(type);
    }
  }

  private static SpatialPlayer.Want want(String id, float az, float dist, boolean audible) {
    return new SpatialPlayer.Want(id, az, dist, 1f, audible);
  }

  /** WebRTC oynatma iş parçacığının yapacağı gibi: kancaya 10 ms'lik 48 kHz mono 16 bit sinüs. */
  private static void feed(org.webrtc.AudioTrack t, int blocks, double freq) throws InterruptedException {
    ByteBuffer b = ByteBuffer.allocateDirect(480 * 2).order(ByteOrder.nativeOrder());
    long phase = 0;
    for (int k = 0; k < blocks; k++) {
      b.clear();
      for (int i = 0; i < 480; i++, phase++) b.putShort((short) (8000 * Math.sin(2 * Math.PI * freq * phase / 48000.0)));
      for (org.webrtc.AudioTrackSink s : t.sinks) s.onData(b, 16, 48000, 1, 480, 0);
      Thread.sleep(10);
    }
  }

  public static void main(String[] args) throws Exception {
    if (!VoiceEngine.libraryLoaded) {
      System.out.println("libtrlive_voice yüklenemedi (java.library.path?)");
      System.exit(2);
    }

    System.out.println("\n1) VoiceEngine JNI: model, öz sınama, işleme, sayaçlar (23 alan)");
    byte[] blob = Files.readAllBytes(Paths.get(args[0]));
    VoiceEngine e = VoiceEngine.create(blob, "default");
    ok(e != null, "motor oluşturuldu");
    ok(e.selfTest() == 0, "öz sınama 0");
    e.setMusicMode(1);
    e.setEnabled(true);
    e.initialize(48000, 1);
    ByteBuffer fb = ByteBuffer.allocateDirect(480 * 4).order(ByteOrder.nativeOrder());
    for (int k = 0; k < 50; k++) {
      fb.clear();
      for (int i = 0; i < 480; i++) fb.putFloat((float) (3000 * Math.sin(2 * Math.PI * 220 * (k * 480 + i) / 48000.0)));
      e.process(1, 480, fb);
    }
    long[] st = e.stats();
    ok(st != null && st.length == 23, "stats uzunluğu 23 (" + (st == null ? "null" : st.length) + ")");
    // [22] konuşma düzeyi telafisi (makeup_db × 1000, v2.178): 0..3 dB aralığında kalmalı.
    ok(st != null && st.length == 23 && st[22] >= 0 && st[22] <= 3000, "telafi 0..3 dB aralığında (" + (st == null || st.length < 23 ? "?" : st[22]) + ")");
    ok(st != null && st[0] == 50 && st[1] + st[2] == 50, "50 çerçeve geldi, hepsi işlendi/geçirildi: " + Arrays.toString(st));
    ok(st != null && st[12] == 1, "müzik koruma kipi yerelde 1");
    ok(st != null && st[18] == 1 && st[19] == 960, "ıslak çıkış: gecikme alanları (gecikmeli=1, 960 örnek)");
    e.setEnabled(false);
    for (int k = 0; k < 20; k++) { // sessizlik (konuşmasız an): gecikme kısa sürede kalkar
      fb.clear();
      for (int i = 0; i < 480; i++) fb.putFloat(0f);
      e.process(1, 480, fb);
    }
    st = e.stats();
    ok(st != null && st[18] == 0 && st[19] == 0 && st[20] >= 1, "kapanışta gecikme kalktı (kaydırma " + (st == null ? -1 : st[20]) + ")");
    e.destroy();
    ok(e.stats() == null, "bırakıldıktan sonra stats güvenli (null)");

    System.out.println("\n2) Hoparlörde 3D devreye girmez (yankı gidericinin referansı korunur)");
    Rig r = new Rig();
    org.webrtc.AudioTrack a = r.track("A");
    org.webrtc.AudioTrack b = r.track("B");
    r.route(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
    Map<String, Object> s = r.sp.set(true, List.of(want("A", -90, 1, true), want("B", 90, 1, true)));
    ok(Boolean.FALSE.equals(s.get("engaged")) && "route".equals(s.get("reason")), "hoparlör: devrede değil, neden route " + s);
    ok(a.volume == 1.0 && a.sinks.isEmpty() && b.volume == 1.0, "WebRTC kazancı 1, kanca yok");
    r.am.commDevice = new AudioDeviceInfo(AudioDeviceInfo.TYPE_BLUETOOTH_SCO);
    r.main.runPending(5);
    ok(Boolean.FALSE.equals(r.sp.status().get("engaged")), "Bluetooth: devrede değil");

    System.out.println("\n3) Kablolu kulaklık: devreye girer, WebRTC çıkışı susar (çift çalma yok), konum sol/sağ");
    r.route(AudioDeviceInfo.TYPE_WIRED_HEADPHONES);
    s = r.sp.set(true, List.of(want("A", 90, 1, true), want("B", -90, 1, false)));
    ok(Boolean.TRUE.equals(s.get("engaged")) && "ok".equals(s.get("reason")), "devrede " + s);
    ok(a.volume == 0.0 && b.volume == 0.0, "iki izin WebRTC kazancı 0");
    ok(a.sinks.size() == 1 && b.sinks.size() == 1, "her ize tek kanca");
    android.media.AudioTrack out = android.media.AudioTrack.last;
    ok(out != null && out.attrs.usage == 2 && out.format.mask == 12 && out.format.rate == 48000,
        "çıkış: görüşme kullanımı, stereo, 48 kHz");
    // A sağda (+90), B susturulmuş. Baş gölgesi yüksek frekansta güçlüdür (ILD); 500 Hz'de küçüktür (orada yön
    // ipucu kulaklar arası zaman farkıdır) — iki frekans ayrı denetlenir.
    feed(a, 40, 4000);
    out.takeRms();
    feed(a, 60, 4000);
    double[] rms = out.takeRms();
    ok(rms[1] > 300, "4 kHz: sağ kanalda ses var (" + Math.round(rms[1]) + ")");
    ok(rms[1] > 2.5 * rms[0], String.format("4 kHz: sağ > 2,5 × sol, ILD %.1f dB (R %.0f / L %.0f)",
        20 * Math.log10(rms[1] / Math.max(rms[0], 1e-9)), rms[1], rms[0]));
    feed(a, 20, 500);
    out.takeRms();
    feed(a, 60, 500);
    rms = out.takeRms();
    ok(rms[1] > 1.1 * rms[0], String.format("500 Hz: sağ > sol, ILD %.1f dB", 20 * Math.log10(rms[1] / Math.max(rms[0], 1e-9))));

    System.out.println("\n4) Susturma (oda sesi kapalı / kişiyi sustur) uzamsal yola da uygulanır");
    r.sp.set(true, List.of(want("A", 90, 1, false), want("B", -90, 1, false)));
    feed(a, 10, 500);
    out.takeRms();
    feed(a, 40, 500);
    rms = out.takeRms();
    ok(rms[0] < 5 && rms[1] < 5, String.format("sessiz (L %.1f, R %.1f)", rms[0], rms[1]));

    System.out.println("\n5) Kaynak listeden çıkınca WebRTC çıkışına döner; biçim dışı veri sayılır, çökmez");
    r.sp.set(true, List.of(want("A", 0, 1, true)));
    ok(b.volume == 1.0 && b.sinks.isEmpty(), "B: kazanç 1, kanca söküldü");
    ok(a.volume == 0.0 && a.sinks.size() == 1, "A: hâlâ uzamsal");
    ByteBuffer bad = ByteBuffer.allocateDirect(480).order(ByteOrder.nativeOrder());
    a.sinks.get(0).onData(bad, 8, 48000, 1, 480, 0);
    a.sinks.get(0).onData(bad, 16, 48000, 2, 480, 0); // arabellek 4 kat küçük
    Map<String, Object> st2 = r.sp.status();
    ok(((Number) st2.get("badFormat")).longValue() == 2, "biçim dışı 2 çağrı sayıldı: " + st2.get("badFormat"));

    System.out.println("\n6) Kulaklık çıkarılınca (hoparlöre geçiş) anında WebRTC çıkışına dönülür");
    r.route(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
    r.am.callback.onAudioDevicesRemoved(new AudioDeviceInfo[] {new AudioDeviceInfo(AudioDeviceInfo.TYPE_WIRED_HEADPHONES)});
    ok(Boolean.FALSE.equals(r.sp.status().get("engaged")), "devreden çıktı");
    ok(a.volume == 1.0 && a.sinks.isEmpty(), "A: kazanç 1, kanca yok");
    ok(!out.playing, "uzamsal çıkış durdu");
    for (int i = 0; i < 40 && !out.released; i++) {
      r.main.runPending(10);
      Thread.sleep(20);
    }
    ok(out.released, "Android çıkışı bırakıldı");
    r.route(AudioDeviceInfo.TYPE_USB_HEADSET);
    r.main.runPending(3); // yol yoklaması
    ok(Boolean.TRUE.equals(r.sp.status().get("engaged")) && a.volume == 0.0, "USB kulaklık takılınca yeniden devrede");

    System.out.println("\n6b) Tek kanallı (mono) kulaklıkta uzamsal ses devreye girmez, WebRTC çıkışı sürer");
    r.am.commDevice = new AudioDeviceInfo(AudioDeviceInfo.TYPE_USB_HEADSET, new int[] {1});
    r.am.callback.onAudioDevicesAdded(new AudioDeviceInfo[] {r.am.commDevice});
    Map<String, Object> m6 = r.sp.status();
    ok(Boolean.FALSE.equals(m6.get("engaged")) && "wired_mono".equals(m6.get("route")) && a.volume == 1.0
        && a.sinks.isEmpty(), "mono aygıt: devrede değil, A WebRTC çıkışında " + m6);
    r.am.commDevice = new AudioDeviceInfo(AudioDeviceInfo.TYPE_USB_HEADSET, new int[] {1, 2});
    r.main.runPending(3); // yol yoklaması
    ok(Boolean.TRUE.equals(r.sp.status().get("engaged")) && a.volume == 0.0, "stereo bildiren aygıtta yeniden devrede");

    System.out.println("\n6c) 24'ten fazla kaynak (30 koltuklu oda): hiçbiri uzamsal değil, hepsi WebRTC çıkışında");
    List<SpatialPlayer.Want> over = new java.util.ArrayList<>();
    List<org.webrtc.AudioTrack> manyTracks = new java.util.ArrayList<>();
    for (int i = 0; i < SpatialPlayer.MAX_SOURCES + 1; i++) {
      manyTracks.add(r.track("M" + i));
      over.add(want("M" + i, 0, 1, true));
    }
    Map<String, Object> m6c = r.sp.set(true, over);
    boolean allPlain = true;
    for (org.webrtc.AudioTrack t : manyTracks) allPlain &= t.volume == 1.0 && t.sinks.isEmpty();
    ok(Boolean.FALSE.equals(m6c.get("engaged")) && "too_many".equals(m6c.get("reason")) && allPlain
        && a.volume == 1.0 && a.sinks.isEmpty(), "25 kaynak: devrede değil, neden too_many " + m6c.get("reason"));
    m6c = r.sp.set(true, over.subList(0, SpatialPlayer.MAX_SOURCES));
    ok(Boolean.TRUE.equals(m6c.get("engaged")) && ((Number) m6c.get("sources")).intValue() == SpatialPlayer.MAX_SOURCES,
        "24 kaynak: yeniden devrede, 24 kaynak takılı");
    r.sp.set(true, List.of(want("A", 0, 1, true)));
    ok(manyTracks.get(0).volume == 1.0 && manyTracks.get(0).sinks.isEmpty() && a.volume == 0.0,
        "liste küçülünce fazla izler WebRTC çıkışına döndü");

    System.out.println("\n7) İz flutter_webrtc tarafından bırakılmışsa (abonelik bitti) istisna sızmaz");
    a.dispose();
    s = r.sp.set(true, List.of());
    ok(Boolean.TRUE.equals(s.get("engaged")) && ((Number) s.get("sources")).intValue() == 0, "kaynak yok, çökme yok");
    s = r.sp.set(true, List.of(want("YOK", 0, 1, true)));
    ok("track_missing".equals(s.get("reason")), "bulunamayan iz: track_missing, yeniden denenecek");

    System.out.println("\n8) Çıkış bozulursa WebRTC çıkışına dönülür ve anahtar kapatılıp açılana kadar denenmez");
    org.webrtc.AudioTrack c = r.track("C");
    r.sp.set(true, List.of(want("C", 0, 1, true)));
    ok(c.volume == 0.0, "C uzamsal");
    android.media.AudioTrack.failAfterWrites = 0;
    for (int i = 0; i < 50 && Boolean.TRUE.equals(r.sp.status().get("engaged")); i++) {
      Thread.sleep(20);
      r.main.runPending(10);
    }
    Map<String, Object> f = r.sp.status();
    ok(Boolean.FALSE.equals(f.get("engaged")) && Boolean.TRUE.equals(f.get("blocked")), "devreden çıktı, engellendi: " + f);
    ok(c.volume == 1.0 && c.sinks.isEmpty(), "C: WebRTC çıkışına döndü");
    android.media.AudioTrack.failAfterWrites = -1;
    r.sp.set(true, List.of(want("C", 0, 1, true)));
    ok(Boolean.FALSE.equals(r.sp.status().get("engaged")), "engelliyken yeniden açılmaz");
    r.sp.set(false, List.of());
    r.sp.set(true, List.of(want("C", 0, 1, true)));
    ok(Boolean.TRUE.equals(r.sp.status().get("engaged")) && c.volume == 0.0, "kapat/aç sonrası yeniden devrede");

    System.out.println("\n9) Çıkış başlatılamazsa (Android çıkışı yok) WebRTC çıkışı sürer");
    r.sp.set(false, List.of());
    android.media.AudioTrack.failInit = true;
    s = r.sp.set(true, List.of(want("C", 0, 1, true)));
    ok(Boolean.FALSE.equals(s.get("engaged")) && "output_init".equals(s.get("reason")) && c.volume == 1.0,
        "output_init, kazanç 1: " + s);
    android.media.AudioTrack.failInit = false;

    System.out.println("\n10) 20 kaynak: hepsi takılır, kapatınca hepsi geri verilir");
    r.sp.set(false, List.of());
    org.webrtc.AudioTrack[] many = new org.webrtc.AudioTrack[20];
    java.util.ArrayList<SpatialPlayer.Want> ws = new java.util.ArrayList<>();
    for (int i = 0; i < 20; i++) {
      many[i] = r.track("M" + i);
      ws.add(want("M" + i, -170 + 17 * i, 1 + 0.1f * i, true));
    }
    s = r.sp.set(true, ws);
    ok(((Number) s.get("sources")).intValue() == 20, "20 kaynak takıldı");
    Thread feeder = new Thread(() -> {
      try {
        ByteBuffer bb = ByteBuffer.allocateDirect(960).order(ByteOrder.nativeOrder());
        for (int k = 0; k < 100; k++) {
          for (org.webrtc.AudioTrack t : many) {
            bb.clear();
            for (int i = 0; i < 480; i++) bb.putShort((short) (2000 * Math.sin(i * 0.05 + k)));
            for (org.webrtc.AudioTrackSink sk : t.sinks) sk.onData(bb, 16, 48000, 1, 480, 0);
          }
          Thread.sleep(10);
        }
      } catch (InterruptedException ignored) {
      }
    });
    feeder.start();
    feeder.join();
    Map<String, Object> st3 = r.sp.status();
    ok(((Number) st3.get("clipped")).longValue() == 0, "sert kırpma yok (20 kaynak): " + st3.get("clipped"));
    System.out.println("    bilgi: blok başına ort. " + st3.get("avgUs") + " µs, en uzun " + st3.get("maxUs") + " µs (masaüstü)");
    r.sp.shutdown();
    boolean all = true;
    for (org.webrtc.AudioTrack t : many) all &= t.volume == 1.0 && t.sinks.isEmpty();
    ok(all, "kapatınca 20 izin hepsi WebRTC çıkışına döndü");
    for (int i = 0; i < 40; i++) {
      r.main.runPending(10);
      Thread.sleep(10);
    }

    System.out.println("\n11) İkinci Flutter motoru (ön plan servisi) sharedSingleton'ı ezse de odanın WebRTC örneği kullanılır");
    Rig r2 = new Rig();
    org.webrtc.AudioTrack tc = r2.track("C");
    FlutterWebRTCPlugin.sharedSingleton = new FlutterWebRTCPlugin(); // servis motoru: başlatılmamış, izi yok
    ok(WebRtcLookup.of(r2.engine) == r2.webrtc, "arama: motorun kendi örneği (sharedSingleton değil)");
    ok(WebRtcLookup.of(null) == FlutterWebRTCPlugin.sharedSingleton, "motor yoksa eski yol (sharedSingleton)");
    r2.route(AudioDeviceInfo.TYPE_WIRED_HEADPHONES);
    Map<String, Object> s5 = r2.sp.set(true, List.of(want("C", 30, 1, true)));
    ok(Boolean.TRUE.equals(s5.get("engaged")) && tc.sinks.size() == 1 && tc.volume == 0.0,
        "iz odanın WebRTC örneğinden bulundu ve takıldı " + s5);
    r2.sp.shutdown();
    ok(tc.volume == 1.0 && tc.sinks.isEmpty(), "kapatınca iz WebRTC çıkışına döndü");
    for (int i = 0; i < 40; i++) {
      r2.main.runPending(10);
      Thread.sleep(10);
    }

    System.out.println(fails == 0 ? "\nSONUÇ: TÜMÜ GEÇTİ" : "\nSONUÇ: " + fails + " KALDI");
    System.exit(fails == 0 ? 0 : 1);
  }
}
