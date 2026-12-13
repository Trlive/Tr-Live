package com.cloudwebrtc.webrtc.audio;

import java.nio.ByteBuffer;

public class AudioProcessingAdapter {
  public interface ExternalAudioFrameProcessing {
    void initialize(int sampleRateHz, int numChannels);

    void reset(int newRate);

    void process(int numBands, int numFrames, ByteBuffer buffer);
  }
}
