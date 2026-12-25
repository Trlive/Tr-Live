import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:trlive_voice/trlive_voice.dart';

import '../widgets/seat_picker.dart';

/// Oda ekranındaki bir uzak ses izi.
@immutable
class SpatialRemote {
  const SpatialRemote({required this.trackId, required this.identity, this.audible = true});

  /// WebRTC ses izi kimliği (`RemoteAudioTrack.mediaStreamTrack.id`).
  final String trackId;

  /// LiveKit katılımcı kimliği (= kullanıcı kimliği).
  final String identity;

  /// Bu cihazda duyulur mu (oda sesi açık ve kişi susturulmamış).
  final bool audible;
}

/// Uzamsal ses için oda sahnesinin anlık görüntüsü: koltuk düzeni, kimin hangi koltukta olduğu, dinleyicinin koltuğu.
/// Koltuk düzenleri (2, 5, 8, 9, 12, 15, 20, doğum günü...) [seatLayoutFor]'dan okunur; burada DEĞİŞTİRİLMEZ.
@immutable
class SpatialScene {
  const SpatialScene({
    required this.seatCount,
    this.skin,
    this.seatOrder,
    required this.seatOf,
    this.mySeat,
    required this.remotes,
  });

  final int seatCount;
  final String? skin;

  /// Ekrandaki konum sırası → koltuk numarası (PK sahnesi gibi özel sıralar); null = sırayla.
  final List<int>? seatOrder;

  /// Kullanıcı kimliği → koltuk numarası.
  final Map<String, int> seatOf;

  /// Dinleyicinin koltuğu (koltukta değilse null: izleyici, sahnenin önünde).
  final int? mySeat;
  final List<SpatialRemote> remotes;
}

/// 3D uzamsal ses (TRLSpatialAudioEngine'in uygulama tarafı).
///
/// Uzak konuşmacıların sesi, koltuklarının dinleyiciye göre yönü ve uzaklığıyla YALNIZ BU CİHAZDA konumlandırılır
/// (yerel: `yerel/trlive_voice` SpatialPlayer + tv_spatial). İşlenmiş ses yukarı akışa (SFU) gönderilmez, LiveKit
/// SFU ve oda sistemi değişmez. Oda müziği (just_audio medya yolu) uzamsallaştırılmaz.
///
/// Açılma koşulları (hepsi): Android + derleme anahtarı `TRLIVE_SPATIAL_AUDIO` (varsayılan açık) + sesli oda (canlı video değil) + telefon araması yok. Yerel taraf ayrıca yalnız ses kablolu/USB
/// kulaklığa gidiyorken devreye girer; hoparlör, ahize ve Bluetooth'ta WebRTC'nin kendi çıkışı sürer (yankı
/// gidericinin referansı korunur). Kullanıcıya ayrı bir anahtar gösterilmez: koşullar sağlanınca kendiliğinden
/// açılır, sağlanmayınca kendiliğinden kapanır. Sunucu bayrağı yoktur.
class SpatialAudio {
  SpatialAudio._();

  static const bool compiledIn = bool.fromEnvironment('TRLIVE_SPATIAL_AUDIO', defaultValue: true);

  /// Sahne genişliği (metre): koltuk düzeninin soldan sağa uzandığı varsayılan genişlik.
  static const double stageWidthM = 3.0;

  /// Koltukta olmayan dinleyicinin en alt sıranın ne kadar önünde (aşağısında) durduğu (metre).
  static const double audienceGapM = 1.2;

  /// Gerçek uzaklığın motora verilen mesafeye katkısı. Motor 1 m'nin altında yükseltmez, üstünde ters mesafe yasası
  /// uygular; 0,35 ile en uzak koltuk ~-6..-7 dB kalır (anlaşılırlık korunur, derinlik hissi kalır).
  static const double distanceScale = 0.35;

  static bool get supported => compiledIn && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Uzamsal ses bu cihazda kullanılabilir mi (Android + derleme anahtarı açık).
  static bool get available => supported;

  // ------------------------------------------------------------------ geometri (saf; test edilir)

  /// Koltuk numarası → (x, y) metre. x: sahne ortasına göre sağ (+); y: ilk sıradan aşağı (+, dinleyiciye doğru).
  /// Sıralama oda ekranındaki koltuk ızgarasıyla aynıdır (satır satır, soldan sağa; [seatOrder] verilirse o sıra).
  static Map<int, (double, double)> seatPositions(int seatCount, {String? skin, List<int>? seatOrder}) {
    final spec = seatLayoutFor(seatCount, skin: skin);
    final out = <int, (double, double)>{};
    var i = 0;
    var y = 0.0;
    for (var r = 0; r < spec.rows.length; r++) {
      if (r > 0) y += spec.pitch[r - 1];
      for (final x in spec.rows[r].xs) {
        if (i >= seatCount) break;
        final pos = i++;
        final idx = seatOrder != null && pos < seatOrder.length ? seatOrder[pos] : pos;
        out[idx] = ((x - 0.5) * stageWidthM, y * stageWidthM);
      }
    }
    return out;
  }

  /// Dinleyiciden kaynağa yön (derece; 0 = ön, +90 = sağ, ±180 = arka) ve motor mesafesi (>= 1 m).
  /// Dinleyici sahneye (ekranın üstüne) bakar.
  static (double, double) direction((double, double) listener, (double, double) source) {
    final dx = source.$1 - listener.$1;
    final dy = source.$2 - listener.$2;
    final d = math.sqrt(dx * dx + dy * dy);
    if (d < 1e-6) return (0.0, 1.0);
    final az = math.atan2(dx, -dy) * 180 / math.pi;
    return (az, 1.0 + distanceScale * d);
  }

  /// Düzenin ortalama uzaklık kaybını geri veren ortak kazanç (motorun 1/uzaklık yasasının tersi, enerji ortalaması).
  ///
  /// Motor her koltuğu uzaklığına göre kısar, hiçbir yerde yükseltmez; WebRTC'nin kendi çıkışı ise aynı sesi tam düzeyde
  /// çalar. Bu yüzden kablolu kulaklık takılınca oda 3,5-5,3 dB (koltuktayken 1,7-3,3 dB) kısılıyordu. Kazanç bütün
  /// konuşmacılara eşit verilir: koltuklar arası yön ve derinlik farkı değişmez, yalnız kaybolan düzey geri gelir.
  static double sceneGain(Iterable<double> distances) {
    var n = 0;
    var energy = 0.0;
    for (final d in distances) {
      final g = 1 / math.max(1.0, d);
      energy += g * g;
      n++;
    }
    return n == 0 ? 1.0 : math.min(2.0, math.sqrt(n / energy));
  }

  /// Sahneden motor kaynak listesi. Koltuğu bilinmeyen konuşmacı sahnenin ön ortasına yerleşir.
  static List<SpatialSource> sourcesFor(SpatialScene scene) {
    final seats = seatPositions(scene.seatCount, skin: scene.skin, seatOrder: scene.seatOrder);
    var maxY = 0.0;
    for (final p in seats.values) {
      if (p.$2 > maxY) maxY = p.$2;
    }
    final me = scene.mySeat == null ? null : seats[scene.mySeat];
    final listener = me ?? (0.0, maxY + audienceGapM);
    // Yalnız düzene bağlı (kimin konuştuğuna değil): biri oturup kalkınca ötekilerin sesi oynamasın.
    final gain = double.parse(sceneGain([
      for (final e in seats.entries)
        if (me == null || e.key != scene.mySeat) direction(listener, e.value).$2,
    ]).toStringAsFixed(2));
    final out = <SpatialSource>[];
    for (final r in scene.remotes) {
      final seat = scene.seatOf[r.identity];
      final pos = (seat == null ? null : seats[seat]) ?? (0.0, 0.0);
      final (az, dist) = direction(listener, pos);
      out.add(SpatialSource(
        trackId: r.trackId,
        azimuth: double.parse(az.toStringAsFixed(1)), // küçük titreşimler yeniden gönderim yapmasın
        distance: double.parse(dist.toStringAsFixed(2)),
        gain: gain,
        audible: r.audible,
      ));
    }
    return out;
  }

  // ------------------------------------------------------------------ çalışma anı

  static MethodChannelVoiceEngine _ch = MethodChannelVoiceEngine();
  static SpatialScene? Function()? _provider;
  static Timer? _timer;
  static bool _pending = false;
  static bool _busy = false;
  static bool _dirty = false;
  static bool? _sentOn;
  static List<SpatialSource> _sent = const [];
  static SpatialStatus? _last;

  /// Son yerel durum (tanı).
  static SpatialStatus? get lastStatus => _last;

  @visibleForTesting
  static set channel(MethodChannelVoiceEngine c) => _ch = c;

  /// Oda ses bağlantısı kurulunca çağrılır. [provider] anlık sahneyi verir; null dönerse (telefon araması, video
  /// odası...) uzamsal ses kapalı tutulur.
  static void bind(SpatialScene? Function() provider) {
    if (!supported) return;
    _provider = provider;
    poke();
  }

  /// Oda kapanınca: WebRTC'nin kendi çıkışına dönülür, kancalar sökülür.
  static Future<void> unbind() async {
    if (_provider == null) return;
    _provider = null;
    _timer?.cancel();
    _timer = null;
    await _sync();
  }

  /// Sahne değişti (koltuk, abonelik, susturma): bir sonraki mikro görevde eşitlenir (birleştirilir).
  static void poke() {
    if (_pending) return;
    _pending = true;
    scheduleMicrotask(() {
      _pending = false;
      unawaited(_sync());
    });
  }

  static bool get _wanted => available && _provider != null;

  static Future<void> _sync() async {
    if (!supported) return;
    if (_busy) {
      _dirty = true; // süren çağrı bitince son durum yeniden gönderilir
      return;
    }
    _busy = true;
    _dirty = false;
    try {
      SpatialScene? scene;
      if (_wanted) {
        try {
          scene = _provider?.call();
        } catch (_) {
          scene = null;
        }
      }
      final on = scene != null;
      // Koltuk değişimleri olaylardan da gelir; yine de açıkken yarım saniyede bir sahne yoklanır.
      if (on && _timer == null) {
        _timer = Timer.periodic(const Duration(milliseconds: 500), (_) => poke());
      } else if (!on && _timer != null) {
        _timer?.cancel();
        _timer = null;
      }
      final list = on ? sourcesFor(scene) : const <SpatialSource>[];
      if (on == _sentOn && listEquals(list, _sent)) return;
      if (!on && _sentOn != true) {
        _sentOn = false;
        _sent = const [];
        return; // hiç açılmadı: yerel tarafa gerek yok
      }
      _sentOn = on;
      _sent = list;
      try {
        _last = await _ch.spatialSet(on, list).timeout(const Duration(seconds: 3));
      } catch (_) {
        _sentOn = null; // bir sonraki eşitlemede yeniden denenir
      }
    } finally {
      _busy = false;
      if (_dirty) poke();
    }
  }
}
