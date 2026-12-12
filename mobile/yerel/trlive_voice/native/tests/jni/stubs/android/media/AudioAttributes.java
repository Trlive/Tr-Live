package android.media;

public class AudioAttributes {
  public static final int USAGE_VOICE_COMMUNICATION = 2;
  public static final int CONTENT_TYPE_SPEECH = 1;
  public int usage, content;

  public static class Builder {
    private final AudioAttributes a = new AudioAttributes();

    public Builder setUsage(int u) {
      a.usage = u;
      return this;
    }

    public Builder setContentType(int c) {
      a.content = c;
      return this;
    }

    public AudioAttributes build() {
      return a;
    }
  }
}
