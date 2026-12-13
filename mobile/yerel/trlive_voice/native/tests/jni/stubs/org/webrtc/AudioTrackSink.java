package org.webrtc;

import java.nio.ByteBuffer;

public interface AudioTrackSink {
  void onData(ByteBuffer audioData, int bitsPerSample, int sampleRate, int numberOfChannels, int numberOfFrames,
      long absoluteCaptureTimestampMs);
}
