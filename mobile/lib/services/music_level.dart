import 'dart:math' as math;

/// Oda müziğinin çalınacağı düzey — saf kurallar (yan etkisiz, birim testli: test/music_level_test.dart).
///
/// MusicService bu kuralları çalardaki anlık durumla çağırır. Ayrı dosyada tutulmasının nedeni denetimdir:
/// müzik "kısık / dalgalı" şikâyetinde hangi çarpanın ne kadar kıstığı tek yerde, ölçülebilir biçimde görünsün.
class MusicLevel {
  MusicLevel._();

  /// Ölçülmemiş parçanın kazancı (≈ -4 dB). Sunucu ölçümü (EBU R128, hedef -18 LUFS) gelene kadar.
  static const unmeasuredGain = 0.63;

  /// Sunucunun ölçtüğü kazanç (dB) → çarpan. Yalnızca kısar: [-20, 0] dB aralığına sıkıştırılır.
  /// [measured] false (parça yok / ölçüm yok) ise [unmeasuredGain].
  static double trackGain(num? gainDb, {required bool measured}) {
    if (!measured || gainDb == null) return unmeasuredGain;
    return math.pow(10, gainDb.toDouble().clamp(-20.0, 0.0) / 20).toDouble();
  }

  /// Çalınacak düzey (0..1). [silenced]: kullanıcı/oda susturması, telefon araması ya da telefon sesi en altta.
  ///
  /// ÜRÜN KARARI (2.163.7 denetimi): konuşma müziği KISMAZ. Eskiden biri konuştukça müzik 0,5 (≈ -6 dB) ile
  /// kısılıyordu ("ducking"); kaldırıldı. Müzik düzeyini yalnız kullanıcı (kendi düzeyi, susturma) ve DJ (oda düzeyi)
  /// belirler. Bu fonksiyonun bilerek "konuşuyor" girdisi YOKTUR (test/music_level_test.dart bunu kilitler).
  static double level({
    required bool silenced,
    required double user,
    required double room,
    required double gain,
  }) {
    if (silenced) return 0;
    final v = user.clamp(0.0, 1.0) * room.clamp(0.0, 1.0) * gain;
    return v.clamp(0.0, 1.0).toDouble();
  }

  /// Müzik çaların ses yolu.
  ///
  /// * [MusicOutput.followSession]: uygulama ses oturumunu izler. Oda açıkken (RoomAudio, panel `voiceAudioPath`)
  ///   görüşme yolu (voiceCommunication / speech), oda kapalıyken medya yolu. Varsayılan, bugünkü davranış.
  /// * [MusicOutput.media]: müzik HER ZAMAN medya yolundan (usage media / contentType music) çalar; konuşma ve hediye
  ///   sesleri görüşme yolunda kalır. Bayrak `music_media_path` (varsayılan KAPALI; panelde kullanıcı listesiyle
  ///   yalnız test hesabına açılabilir). Gerçek cihazda ölçülmeden herkese açılmamalı: Bluetooth'ta görüşme bağlantısı
  ///   (SCO) açıkken medya sesi bazı telefonlarda susar ya da telefon hoparlörüne gider; yankı gidericinin müziği
  ///   referans alıp almadığı cihaza bağlıdır.
  static MusicOutput output({required bool mediaFlag}) => mediaFlag ? MusicOutput.media : MusicOutput.followSession;

  /// Çarpanı dB olarak (rapor/teşhis için). 0 → -inf yerine null.
  static double? toDb(double v) => v <= 0 ? null : 20 * math.log(v) / math.ln10;
}

enum MusicOutput { followSession, media }
