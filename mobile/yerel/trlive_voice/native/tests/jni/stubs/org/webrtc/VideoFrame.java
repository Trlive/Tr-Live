package org.webrtc;

import java.nio.ByteBuffer;

/** Taklit: yalnız FrameGrabber'ın kullandığı yüzey (gerçek sınıfla aynı imzalar). */
public class VideoFrame {
  public interface Buffer {
    int getWidth();

    int getHeight();

    I420Buffer toI420();

    void retain();

    void release();

    Buffer cropAndScale(int cropX, int cropY, int cropWidth, int cropHeight, int scaleWidth, int scaleHeight);
  }

  public interface I420Buffer extends Buffer {
    ByteBuffer getDataY();

    ByteBuffer getDataU();

    ByteBuffer getDataV();

    int getStrideY();

    int getStrideU();

    int getStrideV();
  }

  private final Buffer buffer;
  private final int rotation;

  public VideoFrame(Buffer buffer, int rotation, long timestampNs) {
    this.buffer = buffer;
    this.rotation = rotation;
  }

  public Buffer getBuffer() {
    return buffer;
  }

  public int getRotation() {
    return rotation;
  }
}
