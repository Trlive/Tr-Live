package android.content;

/** Masaüstü JNI testi için en küçük taklit (Android SDK'sı değildir). */
public class Context {
  public static final String AUDIO_SERVICE = "audio";
  public Object service;

  public Object getSystemService(String name) {
    return AUDIO_SERVICE.equals(name) ? service : null;
  }
}
