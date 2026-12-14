package com.trlive.trlive_voice;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Handler;
import android.os.Process;

import com.cloudwebrtc.webrtc.FlutterWebRTCPlugin;

import io.flutter.embedding.engine.FlutterEngine;

import org.webrtc.AudioTrackSink;
import org.webrtc.MediaStreamTrack;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 3D uzamsal ses oynatıcısı (TRLSpatialAudioEngine'in Android tarafı). YALNIZ YEREL çalma yolu: uzak katılımcıların
 * WebRTC'nin çözdüğü sesi koltuk konumuna göre stereo/binaural işlenip bu cihazın kulaklığına çalınır. İşlenmiş ses
 * mikrofona, yankı gidericiye ya da yukarı akışa (SFU) VERİLMEZ.
 *
 * <p>Nasıl (çift çalma yok): her uzak ses izine bir {@link AudioTrackSink} takılır. WebRTC bu kancayı çıkış kazancı
 * uygulanmadan ÖNCE besler; iz kazancı 0 yapılınca WebRTC'nin kendi çıkışı susar, ses yalnız bu oynatıcıdan gelir.
 * Kapatılırken önce kendi çıkışımız durur, sonra iz kazancı 1'e döner, kanca sökülür.
 *
 * <p>Ne zaman: yalnız ses kablolu/USB kulaklığa gidiyorken (aygıt yalnız tek kanal bildiriyorsa girmez: bkz.
 * {@link #wiredChannels}). Hoparlörde, ahizede ve Bluetooth'ta devreye GİRMEZ:
 * bu oynatıcının çıkışı WebRTC yankı gidericisinin referansında olmadığı için hoparlörde karşı tarafa yankı
 * dönebilirdi. Yol değişince (kulaklık çıkarıldı, hoparlör açıldı) aynı ana iş parçacığı adımında WebRTC'nin
 * kendi çıkışına geri dönülür. Herhangi bir hata da aynı geri dönüşü yapar: ses hiçbir durumda kesik kalmaz.
 *
 * <p>İş parçacıkları: denetim (set/stats/yol) ANA iş parçacığında (flutter_webrtc iz nesneleri de orada yönetilir);
 * üretici WebRTC oynatma iş parçacığı (onData → kilitsiz halka); tüketici kendi çıkış iş parçacığımız
 * (THREAD_PRIORITY_URGENT_AUDIO, 10 ms blok, bellek ayırma yok).
 */
final class SpatialPlayer {
  static final int MAX_SOURCES = 24;
  static final int BLOCK = 480; // 10 ms @ 48 kHz
  static final int RATE = 48000;
  static final int MODE_BINAURAL = 2;
  private static final long ROUTE_POLL_MS = 1000;

  static final String ROUTE_WIRED = "wired";
  static final String ROUTE_WIRED_MONO = "wired_mono";
  static final String ROUTE_BT = "bluetooth";
  static final String ROUTE_SPEAKER = "speaker";
  static final String ROUTE_NONE = "none";

  static native long nativeSpCreate();
  static native void nativeSpDestroy(long h);
  static native void nativeSpSetMode(long h, int mode);
  static native int nativeSpAttach(long h, int id);
  static native void nativeSpDetach(long h, int id);
  static native void nativeSpSetSource(long h, int id, float az, float dist, float gain);
  static native void nativeSpSetActive(long h, int id, boolean on);
  static native int nativeSpPush(long h, int id, ByteBuffer buf, int bits, int rate, int channels, int frames);
  static native int nativeSpRender(long h, ByteBuffer out, int frames);
  static native long[] nativeSpStats(long h);

  /** Dart'tan gelen istenen kaynak. */
  static final class Want {
    final String track;
    final float az, dist, gain;
    final boolean audible;

    Want(String track, float az, float dist, float gain, boolean audible) {
      this.track = track;
      this.az = az;
      this.dist = dist;
      this.gain = gain;
      this.audible = audible;
    }
  }

  /** WebRTC'nin oynatma iş parçacığından beslenen kanca. h = 0 → kapalı (söküldükten sonra hiçbir şey yapmaz). */
  static final class Sink implements AudioTrackSink {
    final int id;
    volatile long h;

    Sink(int id, long h) {
      this.id = id;
      this.h = h;
    }

    @Override
    public void onData(ByteBuffer data, int bits, int rate, int channels, int frames, long captureTimeMs) {
      long x = h;
      if (x != 0) nativeSpPush(x, id, data, bits, rate, channels, frames);
    }
  }

  private static final class Slot {
    final int id;
    final org.webrtc.AudioTrack track;
    final Sink sink;

    Slot(int id, org.webrtc.AudioTrack track, Sink sink) {
      this.id = id;
      this.track = track;
      this.sink = sink;
    }
  }

  /** Bir çalma oturumu: yerel motor + Android çıkışı + çıkış iş parçacığı. */
  private static final class Output {
    final long h;
    final AudioTrack at;
    final Thread thread;
    volatile boolean run = true;
    volatile String failure;

    Output(long h, AudioTrack at, Runnable onFail) {
      this.h = h;
      this.at = at;
      this.thread = new Thread(() -> loop(onFail), "trlive-spatial");
    }

    private void loop(Runnable onFail) {
      try {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
      } catch (Throwable ignored) {
      }
      final ByteBuffer buf = ByteBuffer.allocateDirect(BLOCK * 4).order(ByteOrder.nativeOrder());
      try {
        while (run) {
          buf.clear();
          if (nativeSpRender(h, buf, BLOCK) < 0) {
            failure = "render";
            break;
          }
          int n = at.write(buf, BLOCK * 4, AudioTrack.WRITE_BLOCKING);
          if (n < 0) {
            failure = "write_" + n;
            break;
          }
        }
      } catch (Throwable t) {
        failure = "exception_" + t.getClass().getSimpleName();
      }
      if (run && failure != null) onFail.run(); // beklenmeyen bitiş: ana iş parçacığı WebRTC çıkışına döner
    }
  }

  private final Context ctx;
  private final AudioManager am;
  private final Handler main;

  private boolean enabled;
  private boolean blocked; // çıkış bu oturumda başlatılamadı / bozuldu: anahtar kapatılıp açılana kadar denenmez
  private boolean overLimit; // istenen kaynak sayısı MAX_SOURCES'u aşıyor: hiçbiri uzamsal işlenmez (tutarlı sahne)
  private final Map<String, Want> wants = new LinkedHashMap<>();
  private final Map<String, Slot> slots = new HashMap<>();
  private Output out;
  private String reason = "off";
  private String route = ROUTE_NONE;
  private int engagements, fallbacks;
  private long[] lastStats;
  private Object deviceCallback;
  private final Runnable poll = this::onPoll;
  private boolean polling;

  /** Odanın çalıştığı Flutter motoru (flutter_webrtc örneği buradan alınır; bkz. WebRtcLookup). */
  private final FlutterEngine engine;

  SpatialPlayer(Context ctx, Handler main, FlutterEngine engine) {
    this.engine = engine;
    this.ctx = ctx;
    this.am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
    this.main = main;
  }

  // ------------------------------------------------------------ denetim (ana iş parçacığı)

  /** İstenen durumu uygular (tekrar çağrılabilir; yalnız fark uygulanır). */
  Map<String, Object> set(boolean on, List<Want> list) {
    enabled = on;
    wants.clear();
    overLimit = false;
    if (on && list != null) {
      for (Want w : list) {
        if (w.track != null && !w.track.isEmpty()) wants.put(w.track, w);
      }
      // 30 koltuklu odada 24'ten fazla konuşmacı olabilir. Fazlası eskiden WebRTC'nin düz çıkışında kalıyordu: kimi ses
      // koltuğundan, kimi kafanın ortasından gelirdi. Artık sınır aşılınca hiçbiri uzamsal işlenmez (sayı düşünce döner).
      if (wants.size() > MAX_SOURCES) {
        overLimit = true;
        wants.clear();
      }
    }
    if (!on) {
      blocked = false;
      disengage("off");
      watchRoute(false);
      return status();
    }
    watchRoute(true);
    reconcile();
    return status();
  }

  void shutdown() {
    enabled = false;
    blocked = false;
    wants.clear();
    disengage("off");
    watchRoute(false);
  }

  Map<String, Object> status() {
    Map<String, Object> m = new HashMap<>();
    m.put("ok", true);
    m.put("enabled", enabled);
    m.put("engaged", out != null);
    m.put("blocked", blocked);
    m.put("route", route);
    m.put("reason", reason);
    m.put("wanted", wants.size());
    m.put("sources", slots.size());
    m.put("engagements", engagements);
    m.put("fallbacks", fallbacks);
    Output o = out;
    long[] s = o != null ? nativeSpStats(o.h) : lastStats;
    if (s != null && s.length >= 11) {
      m.put("blocks", s[0]);
      m.put("underruns", s[1]);
      m.put("overflows", s[2]);
      m.put("trims", s[3]);
      m.put("clipped", s[4]);
      m.put("softened", s[5]);
      m.put("badFormat", s[6]);
      m.put("avgUs", s[7] / 1000.0);
      m.put("maxUs", s[8]);
      m.put("active", s[9]);
      m.put("mode", s[10]);
    }
    return m;
  }

  private void reconcile() {
    if (!enabled) return;
    if (blocked) {
      if (out != null) disengage(reason);
      return;
    }
    route = currentRoute();
    if (!ROUTE_WIRED.equals(route)) {
      disengage("route");
      return;
    }
    if (overLimit) {
      disengage("too_many");
      return;
    }
    FlutterWebRTCPlugin p = WebRtcLookup.of(engine);
    if (p == null) {
      disengage("webrtc");
      return;
    }
    if (out == null && !engage()) return;
    // Artık istenmeyen kaynaklar çıkarılır.
    for (Iterator<Map.Entry<String, Slot>> it = slots.entrySet().iterator(); it.hasNext(); ) {
      Map.Entry<String, Slot> e = it.next();
      if (!wants.containsKey(e.getKey())) {
        release(e.getValue());
        it.remove();
      }
    }
    // Yeni kaynaklar takılır, var olanların konumu/duyulurluğu güncellenir.
    int missing = 0;
    for (Want w : wants.values()) {
      Slot s = slots.get(w.track);
      if (s == null) {
        s = attach(p, w);
        if (s == null) {
          missing++;
          continue;
        }
        slots.put(w.track, s);
      }
      nativeSpSetSource(out.h, s.id, w.az, w.dist, w.gain);
      nativeSpSetActive(out.h, s.id, w.audible);
    }
    reason = missing == 0 ? "ok" : "track_missing";
  }

  private boolean engage() {
    long h = nativeSpCreate();
    if (h == 0) {
      reason = "native";
      return false;
    }
    AudioTrack at = null;
    try {
      AudioAttributes attrs = new AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build();
      AudioFormat fmt = new AudioFormat.Builder()
          .setSampleRate(RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .build();
      int min = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
      int size = Math.max(min, BLOCK * 4 * 2); // en az 20 ms
      at = new AudioTrack(attrs, fmt, size, AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
      if (at.getState() != AudioTrack.STATE_INITIALIZED) throw new IllegalStateException("init");
      nativeSpSetMode(h, MODE_BINAURAL);
      at.play();
    } catch (Throwable t) {
      if (at != null) {
        try {
          at.release();
        } catch (Throwable ignored) {
        }
      }
      nativeSpDestroy(h);
      reason = "output_init";
      fallbacks++;
      blocked = true;
      return false;
    }
    final Output o = new Output(h, at, () -> main.post(this::onOutputFailed));
    out = o;
    o.thread.start();
    engagements++;
    return true;
  }

  private Slot attach(FlutterWebRTCPlugin p, Want w) {
    MediaStreamTrack t;
    try {
      t = p.getRemoteTrack(w.track);
    } catch (Throwable e) {
      t = null;
    }
    if (!(t instanceof org.webrtc.AudioTrack)) return null;
    org.webrtc.AudioTrack track = (org.webrtc.AudioTrack) t;
    int id = freeId();
    if (id < 0) return null;
    if (nativeSpAttach(out.h, id) != 0) return null;
    nativeSpSetSource(out.h, id, w.az, w.dist, w.gain);
    nativeSpSetActive(out.h, id, w.audible);
    Sink sink = new Sink(id, out.h);
    try {
      track.addSink(sink);
      track.setVolume(0.0); // WebRTC'nin kendi çıkışı susar; ses yalnız bu oynatıcıdan
    } catch (Throwable e) {
      sink.h = 0;
      try {
        track.removeSink(sink);
      } catch (Throwable ignored) {
      }
      try {
        track.setVolume(1.0);
      } catch (Throwable ignored) {
      }
      nativeSpDetach(out.h, id);
      return null;
    }
    return new Slot(id, track, sink);
  }

  private int freeId() {
    boolean[] used = new boolean[MAX_SOURCES];
    for (Slot s : slots.values()) used[s.id] = true;
    for (int i = 0; i < MAX_SOURCES; i++) if (!used[i]) return i;
    return -1;
  }

  /** Kaynağı WebRTC'nin kendi çıkışına geri verir. İz flutter_webrtc tarafından bırakılmışsa istisna yutulur. */
  private void release(Slot s) {
    try {
      s.track.setVolume(1.0);
    } catch (Throwable ignored) {
    }
    try {
      s.track.removeSink(s.sink); // eşzamanlı: dönünce onData bir daha çağrılmaz
    } catch (Throwable ignored) {
    }
    s.sink.h = 0;
    Output o = out;
    if (o != null) nativeSpDetach(o.h, s.id);
  }

  private void disengage(String why) {
    Output o = out;
    if (o != null) {
      // Önce kendi çıkışımız susar (çift çalma olmasın), sonra WebRTC çıkışı geri açılır ve kancalar sökülür.
      o.run = false;
      try {
        o.at.pause();
        o.at.flush();
      } catch (Throwable ignored) {
      }
    }
    for (Slot s : slots.values()) release(s);
    slots.clear();
    if (o != null) {
      out = null;
      lastStats = nativeSpStats(o.h);
      try {
        o.at.stop();
      } catch (Throwable ignored) {
      }
      finish(o, 0);
    }
    reason = why;
  }

  /** Çıkış iş parçacığı bitince Android çıkışı ve yerel motor bırakılır (kancalar zaten söküldü). */
  private void finish(Output o, int tries) {
    if (o.thread.isAlive() && tries < 20) {
      main.postDelayed(() -> finish(o, tries + 1), 50);
      return;
    }
    if (o.thread.isAlive()) return; // iş parçacığı takıldı: motoru bırakmak güvenli değil (bilinçli küçük sızıntı)
    try {
      o.at.release();
    } catch (Throwable ignored) {
    }
    nativeSpDestroy(o.h);
  }

  private void onOutputFailed() {
    Output o = out;
    if (o == null) return;
    String f = o.failure;
    fallbacks++;
    // Çıkış bozulduysa yeniden denenmez; anahtar kapatılıp açılırsa (ya da yeni oda) yeniden denenir.
    blocked = true;
    disengage(f != null ? f : "output");
  }

  // ------------------------------------------------------------ ses yolu

  private void onPoll() {
    polling = false;
    if (!enabled) return;
    reconcile();
    schedulePoll();
  }

  private void schedulePoll() {
    if (polling || !enabled) return;
    polling = true;
    main.postDelayed(poll, ROUTE_POLL_MS);
  }

  private void watchRoute(boolean on) {
    if (on) {
      schedulePoll();
      if (deviceCallback == null && Build.VERSION.SDK_INT >= 23 && am != null) {
        AudioDeviceCallback cb = new AudioDeviceCallback() {
          @Override
          public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
            if (enabled) reconcile();
          }

          @Override
          public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            if (enabled) reconcile();
          }
        };
        try {
          am.registerAudioDeviceCallback(cb, main);
          deviceCallback = cb;
        } catch (Throwable ignored) {
        }
      }
    } else {
      main.removeCallbacks(poll);
      polling = false;
      if (deviceCallback != null && Build.VERSION.SDK_INT >= 23 && am != null) {
        try {
          am.unregisterAudioDeviceCallback((AudioDeviceCallback) deviceCallback);
        } catch (Throwable ignored) {
        }
      }
      deviceCallback = null;
    }
  }

  /** Görüşme sesinin şu an gittiği yol. Android 12+ iletişim aygıtı; öncesinde hoparlör/SCO/kablolu durumu. */
  String currentRoute() {
    if (am == null) return ROUTE_NONE;
    try {
      if (Build.VERSION.SDK_INT >= 31) {
        AudioDeviceInfo d = am.getCommunicationDevice();
        if (d != null) return wiredChannels(classify(d.getType()), d);
      }
      if (am.isSpeakerphoneOn()) return ROUTE_SPEAKER;
      if (am.isBluetoothScoOn()) return ROUTE_BT;
      if (Build.VERSION.SDK_INT >= 23) {
        String found = ROUTE_NONE;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
          String r = wiredChannels(classify(d.getType()), d);
          if (ROUTE_WIRED.equals(r)) return ROUTE_WIRED;
          if (ROUTE_WIRED_MONO.equals(r)) found = r;
        }
        return found;
      }
      return am.isWiredHeadsetOn() ? ROUTE_WIRED : ROUTE_NONE;
    } catch (Throwable t) {
      return ROUTE_NONE;
    }
  }

  /**
   * Kablolu/USB aygıt yalnız tek kanal bildiriyorsa (ör. tek kanallı USB kulaklık) uzamsal ses devreye girmez: binaural
   * çıkış tek kanala toplanınca sol/sağ arasındaki 0,1–0,7 ms'lik gecikme tarak süzgeci gibi davranır (yaklaşık 750 Hz'ten
   * başlayan çentikler) ve ses tınısı bozulur. Boş liste = aygıt kanal sayısı bildirmiyor; stereo kabul edilir.
   */
  private static String wiredChannels(String route, AudioDeviceInfo d) {
    if (!ROUTE_WIRED.equals(route) || Build.VERSION.SDK_INT < 23) return route;
    int[] counts = d.getChannelCounts();
    if (counts == null || counts.length == 0) return route;
    for (int c : counts) if (c >= 2) return route;
    return ROUTE_WIRED_MONO;
  }

  static String classify(int type) {
    switch (type) {
      case AudioDeviceInfo.TYPE_WIRED_HEADSET:
      case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
      case AudioDeviceInfo.TYPE_USB_HEADSET:
      case AudioDeviceInfo.TYPE_USB_DEVICE:
        return ROUTE_WIRED;
      case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
      case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
      case AudioDeviceInfo.TYPE_BLE_HEADSET:
      case AudioDeviceInfo.TYPE_HEARING_AID:
        return ROUTE_BT;
      case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
        return ROUTE_SPEAKER;
      default:
        return ROUTE_NONE;
    }
  }

  /** Dart'tan gelen liste. Hatalı öğeler atlanır. */
  static List<Want> parse(Object raw) {
    List<Want> list = new ArrayList<>();
    if (!(raw instanceof List)) return list;
    for (Object o : (List<?>) raw) {
      if (!(o instanceof Map)) continue;
      Map<?, ?> m = (Map<?, ?>) o;
      Object track = m.get("track");
      if (!(track instanceof String)) continue;
      list.add(new Want((String) track, num(m.get("az"), 0f), num(m.get("dist"), 1f), num(m.get("gain"), 1f),
          !Boolean.FALSE.equals(m.get("audible"))));
    }
    return list;
  }

  private static float num(Object o, float def) {
    if (o instanceof Number) {
      float f = ((Number) o).floatValue();
      return Float.isNaN(f) || Float.isInfinite(f) ? def : f;
    }
    return def;
  }
}
