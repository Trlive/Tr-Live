package android.media;

public class AudioDeviceInfo {
  public static final int TYPE_BUILTIN_EARPIECE = 1;
  public static final int TYPE_BUILTIN_SPEAKER = 2;
  public static final int TYPE_WIRED_HEADSET = 3;
  public static final int TYPE_WIRED_HEADPHONES = 4;
  public static final int TYPE_BLUETOOTH_SCO = 7;
  public static final int TYPE_BLUETOOTH_A2DP = 8;
  public static final int TYPE_USB_DEVICE = 11;
  public static final int TYPE_USB_HEADSET = 22;
  public static final int TYPE_HEARING_AID = 23;
  public static final int TYPE_BLE_HEADSET = 26;
  private final int type;
  private final int[] channelCounts;

  public AudioDeviceInfo(int type) {
    this(type, new int[0]);
  }

  public AudioDeviceInfo(int type, int[] channelCounts) {
    this.type = type;
    this.channelCounts = channelCounts;
  }

  public int[] getChannelCounts() {
    return channelCounts;
  }

  public int getType() {
    return type;
  }
}
