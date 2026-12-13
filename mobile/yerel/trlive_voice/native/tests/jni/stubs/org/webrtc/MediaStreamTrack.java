package org.webrtc;

public class MediaStreamTrack {
  public volatile boolean disposed;

  protected void check() {
    if (disposed) throw new IllegalStateException("MediaStreamTrack has been disposed.");
  }

  public void dispose() {
    disposed = true;
  }
}
