package android.media;

/** Taklit: test görüşme yolunu doğrudan ayarlar. */
public class AudioManager {
  public static final int AUDIO_SESSION_ID_GENERATE = 0;
  public static final int GET_DEVICES_OUTPUTS = 2;
  public volatile AudioDeviceInfo commDevice;
  public volatile boolean speakerOn, scoOn, wiredOn;
  public volatile AudioDeviceInfo[] outputs = new AudioDeviceInfo[0];
  public volatile AudioDeviceCallback callback;

  public AudioDeviceInfo getCommunicationDevice() {
    return commDevice;
  }

  public boolean isSpeakerphoneOn() {
    return speakerOn;
  }

  public boolean isBluetoothScoOn() {
    return scoOn;
  }

  public boolean isWiredHeadsetOn() {
    return wiredOn;
  }

  public AudioDeviceInfo[] getDevices(int flags) {
    return outputs;
  }

  public void registerAudioDeviceCallback(AudioDeviceCallback cb, android.os.Handler h) {
    callback = cb;
  }

  public void unregisterAudioDeviceCallback(AudioDeviceCallback cb) {
    if (callback == cb) callback = null;
  }
}
