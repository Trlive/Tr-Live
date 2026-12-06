package com.trlive.trlive_voice;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;

import com.cloudwebrtc.webrtc.FlutterWebRTCPlugin;
import com.cloudwebrtc.webrtc.audio.AudioProcessingController;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

import io.flutter.embedding.engine.plugins.FlutterPlugin;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;

/**
 * TR Live Voice Engine — Flutter köprüsü ("trlive/voice").
 *
 * <ul>
 *   <li>{@code available}: yerel kütüphane yüklendi mi, flutter_webrtc ses işleme denetleyicisi hazır mı.</li>
 *   <li>{@code start {model: default|little, budgetUs, limit, enabled}}: modeli doğrular (SHA-256 + selftest), motoru
 *       oluşturur ve flutter_webrtc'nin mikrofon kancasına takar. {@code enabled=false} ile kancada "geçirgen" başlar:
 *       ses değişmez, yalnız çerçeveler sayılır (kancanın gerçekten çağrıldığını kanıtlamak için).</li>
 *   <li>{@code setEnabled {enabled}}: kancada kalarak aç/kapat (10 ms yumuşak geçiş; iz yeniden başlatılmaz).</li>
 *   <li>{@code stop}: kancadan çıkarır ve belleği bırakır.</li>
 *   <li>{@code stats}: sayaçlar (işlenen/atlanan/biçim dışı çerçeve, ortalama/en uzun süre, otomatik kapanma...).</li>
 * </ul>
 *
 * <p>Eşzamanlılık: start/setEnabled/stop tek iş parçacıklı bir kuyrukta SIRAYLA çalışır (başlat bitmeden durdur gelse
 * bile sıra korunur). Ses iş parçacığı yalnız {@link VoiceEngine#process} çağırır; motor kancadan çıkarılmadan bellek
 * bırakılmaz (AudioProcessingAdapter listesi senkronize). Hiçbir yolda istisna dışarı sızmaz: hata "ok=false, reason"
 * döner ve oda sesi mevcut WebRTC zinciriyle sürer.
 */
public class TrliveVoicePlugin implements FlutterPlugin, MethodChannel.MethodCallHandler {
  private MethodChannel channel;
  private Context context;
  private volatile VoiceEngine engine;
  private volatile AudioProcessingController attachedTo;
  private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "trlive-voice");
    t.setDaemon(true);
    return t;
  });
  private final Handler main = new Handler(Looper.getMainLooper());

  /**
   * Paketlenen model dosyalarının beklenen SHA-256 özetleri (bkz. MODEL_SHA256SUMS ve MODEL_PROVENANCE.md).
   * Özet tutmazsa model YÜKLENMEZ ve oda sesi mevcut WebRTC işleme zinciriyle sürer.
   */
  static final Map<String, String> MODEL_SHA256 = new HashMap<>();

  static {
    MODEL_SHA256.put("default", "35da861b090c25df53ba7f258b1ea55b1ea36d0c9063d9495bc145ada945c90e");
    MODEL_SHA256.put("little", "fc7d46fcc1389fe0452692c9cb4e8b4f0e1f9678e3f01b81333350df7359764c");
  }

  @Override
  public void onAttachedToEngine(@NonNull FlutterPluginBinding binding) {
    context = binding.getApplicationContext();
    channel = new MethodChannel(binding.getBinaryMessenger(), "trlive/voice");
    channel.setMethodCallHandler(this);
  }

  @Override
  public void onDetachedFromEngine(@NonNull FlutterPluginBinding binding) {
    if (channel != null) channel.setMethodCallHandler(null);
    channel = null;
    try {
      worker.execute(this::stopEngine);
    } catch (RejectedExecutionException ignored) {
      stopEngine();
    }
    worker.shutdown();
  }

  /** LiveKit'in de kullandığı flutter_webrtc örneğinin ses işleme denetleyicisi (WebRTC başlatılmadıysa null). */
  private static AudioProcessingController controller() {
    try {
      FlutterWebRTCPlugin p = FlutterWebRTCPlugin.sharedSingleton;
      return p == null ? null : p.getAudioProcessingController();
    } catch (Throwable t) {
      return null; // flutter_webrtc henüz başlatılmadı (ilk oda bağlantısında oluşur)
    }
  }

  @Override
  public void onMethodCall(@NonNull MethodCall call, @NonNull MethodChannel.Result result) {
    try {
      switch (call.method) {
        case "available": {
          Map<String, Object> m = new HashMap<>();
          m.put("library", VoiceEngine.libraryLoaded);
          m.put("controller", controller() != null);
          m.put("running", engine != null);
          result.success(m);
          return;
        }
        case "start": {
          String model = call.argument("model");
          if (!"little".equals(model)) model = "default";
          Integer budget = call.argument("budgetUs");
          Integer limit = call.argument("limit");
          Boolean enabled = call.argument("enabled");
          final String m = model;
          final int b = budget == null ? 0 : budget, l = limit == null ? 20 : limit;
          final boolean on = enabled == null || enabled;
          submit(result, () -> startEngine(m, b, l, on));
          return;
        }
        case "setEnabled": {
          final boolean on = Boolean.TRUE.equals(call.argument("enabled"));
          submit(result, () -> {
            VoiceEngine e = engine;
            if (e == null) return false;
            if (on) e.clearAutoDisable();
            e.setEnabled(on);
            return true;
          });
          return;
        }
        case "stop":
          submit(result, () -> {
            stopEngine();
            return true;
          });
          return;
        case "stats":
          result.success(statsMap());
          return;
        default:
          result.notImplemented();
      }
    } catch (Throwable t) {
      result.success(fail("exception: " + t.getClass().getSimpleName()));
    }
  }

  private interface Job {
    Object run() throws Exception;
  }

  /** İşi sıralı kuyrukta çalıştırır, sonucu ana iş parçacığında döndürür. */
  private void submit(MethodChannel.Result result, Job job) {
    try {
      worker.execute(() -> {
        Object r;
        try {
          r = job.run();
        } catch (Throwable t) {
          r = fail("exception: " + t.getClass().getSimpleName());
        }
        final Object out = r;
        main.post(() -> result.success(out));
      });
    } catch (RejectedExecutionException e) {
      result.success(fail("shutdown"));
    }
  }

  private static Map<String, Object> fail(String reason) {
    Map<String, Object> m = new HashMap<>();
    m.put("ok", false);
    m.put("reason", reason);
    return m;
  }

  private static Map<String, Object> ok(String model) {
    Map<String, Object> m = new HashMap<>();
    m.put("ok", true);
    m.put("model", model);
    return m;
  }

  /** Yalnız worker iş parçacığında çağrılır. */
  private Map<String, Object> startEngine(String model, int budgetUs, int limit, boolean enabled) {
    if (!VoiceEngine.libraryLoaded) return fail("library");
    AudioProcessingController c = controller();
    if (c == null) return fail("controller"); // ses motoru henüz yok: oda bağlandıktan sonra tekrar denenir
    VoiceEngine cur = engine;
    if (cur != null && cur.model.equals(model) && attachedTo == c) {
      cur.setBudget(budgetUs, limit);
      cur.clearAutoDisable();
      cur.setEnabled(enabled);
      return ok(model);
    }
    byte[] blob = readAsset("trlive_voice/rnnoise02_" + model + ".bin");
    if (blob == null) return fail("model_asset");
    String want = MODEL_SHA256.get(model);
    if (want == null || !want.equals(sha256(blob))) return fail("model_sha256");
    VoiceEngine e = VoiceEngine.create(blob, model);
    if (e == null) return fail("model_invalid");
    int st = e.selfTest();
    if (st != 0) {
      e.destroy(); // henüz kancaya takılmadı: doğrudan bırakılabilir
      return fail("model_selftest_" + st);
    }
    e.setBudget(budgetUs, limit);
    e.setEnabled(enabled);
    stopEngine(); // eski motor (farklı model) önce kancadan çıkar, sonra bırakılır
    c.capturePostProcessing.addProcessor(e);
    attachedTo = c;
    engine = e;
    return ok(model);
  }

  /** Yalnız worker iş parçacığında (veya worker kapandıktan sonra) çağrılır. */
  private void stopEngine() {
    VoiceEngine e = engine;
    AudioProcessingController c = attachedTo;
    engine = null;
    attachedTo = null;
    if (e == null) return;
    try {
      if (c != null) c.capturePostProcessing.removeProcessor(e); // senkronize: dönünce process çağrılmaz
    } catch (Throwable ignored) {
    }
    e.destroy();
  }

  private Map<String, Object> statsMap() {
    VoiceEngine e = engine;
    Map<String, Object> m = new HashMap<>();
    m.put("running", e != null);
    if (e == null) return m;
    long[] s = e.stats();
    if (s == null || s.length < 12) return m;
    m.put("model", e.model);
    m.put("sampleRate", e.sampleRate);
    m.put("channels", e.channels);
    m.put("framesIn", s[0]);
    m.put("framesProcessed", s[1]);
    m.put("framesBypassed", s[2]);
    m.put("framesBadFormat", s[3]);
    m.put("nonFiniteFixed", s[4]);
    m.put("overruns", s[5]);
    m.put("avgUs", s[6] / 1000.0);
    m.put("maxUs", s[7]);
    m.put("vad", s[8] / 1000.0);
    m.put("enabled", s[9] != 0);
    m.put("active", s[10] != 0);
    m.put("autoDisabled", s[11] != 0);
    return m;
  }

  static String sha256(byte[] data) {
    try {
      byte[] d = MessageDigest.getInstance("SHA-256").digest(data);
      StringBuilder sb = new StringBuilder(64);
      for (byte b : d) sb.append(String.format("%02x", b & 0xff));
      return sb.toString();
    } catch (Throwable t) {
      return "";
    }
  }

  private byte[] readAsset(String path) {
    try (InputStream in = context.getAssets().open(path)) {
      ByteArrayOutputStream out = new ByteArrayOutputStream(6 * 1024 * 1024);
      byte[] b = new byte[64 * 1024];
      int n;
      while ((n = in.read(b)) > 0) out.write(b, 0, n);
      return out.toByteArray();
    } catch (Throwable t) {
      return null;
    }
  }
}
