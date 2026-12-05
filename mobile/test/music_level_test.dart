import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/services/music_level.dart';

// Oda müziği düzey kuralları (lib/services/music_level.dart). Davranış 2.163.7 ile birebir aynı olmalı:
// bu dosya düzeltme değil, denetimde ölçülebilirlik ve geriye dönük kilit içindir.
void main() {
  double lv({bool silenced = false, double user = 1, double room = 1, double gain = 1, bool speaking = false, double duck = 0.5}) =>
      MusicLevel.level(silenced: silenced, user: user, room: room, gain: gain, speaking: speaking, duck: duck);

  test('susturma (kullanıcı/oda/arama/telefon sesi en altta) her şeyi ezer', () {
    expect(lv(silenced: true), 0);
    expect(lv(silenced: true, speaking: true), 0);
  });

  test('çarpanlar: kullanıcı × oda × parça kazancı × konuşma kısması', () {
    expect(lv(), 1);
    expect(lv(user: 0.5, room: 0.5), closeTo(0.25, 1e-9));
    expect(lv(gain: 0.63, speaking: true), closeTo(0.315, 1e-9));
  });

  test('konuşma kısması 0,5 ≈ -6 dB', () {
    expect(MusicLevel.toDb(lv(speaking: true))!, closeTo(-6.02, 0.01));
  });

  test('aralık dışı girdiler 0..1 dışına taşmaz', () {
    expect(lv(user: 2, room: 3), 1);
    expect(lv(user: -1), 0);
  });

  test('parça kazancı: ölçülmemiş -4 dB; ölçülen yalnız kısar, -20 dB altına inmez', () {
    expect(MusicLevel.trackGain(null, measured: true), MusicLevel.unmeasuredGain);
    expect(MusicLevel.trackGain(-6, measured: false), MusicLevel.unmeasuredGain);
    expect(MusicLevel.trackGain(0, measured: true), 1);
    expect(MusicLevel.trackGain(3, measured: true), 1, reason: 'yükseltme yok (bozulma/patlama olmaz)');
    expect(MusicLevel.toDb(MusicLevel.trackGain(-9, measured: true))!, closeTo(-9, 1e-9));
    expect(MusicLevel.toDb(MusicLevel.trackGain(-40, measured: true))!, closeTo(-20, 1e-9));
  });

  test('en kötü durum: yüksek kayıtlı parça (-9 dB) + konuşma → toplam ≈ -15 dB', () {
    final v = lv(gain: MusicLevel.trackGain(-9, measured: true), speaking: true);
    expect(MusicLevel.toDb(v)!, closeTo(-15.02, 0.01));
  });
}
