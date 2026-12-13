import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:trlive_voice/trlive_voice.dart';

import '../hybrid/feature_flags/feature_flags.dart';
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
/// Açılma koşulları (hepsi): Android + derleme anahtarı `TRLIVE_SPATIAL_AUDIO` (varsayılan açık) + sunucu bayrağı
/// `trlive_spatial_audio` (migration 143, varsayılan KAPALI) + kullanıcının "3D ses (kulaklık)" anahtarı (varsayılan
/// kapalı) + sesli oda (canlı video değil) + telefon araması yok. Yerel taraf ayrıca yalnız ses kablolu/USB
/// kulaklığa gidiyorken devreye girer; hoparlör, ahize ve Bluetooth'ta WebRTC'nin kendi çıkışı sürer (yankı
/// gidericinin referansı korunur).
class SpatialAudio {
  SpatialAudio._();

  static const bool compiledIn = bool.fromEnvironment('TRLIVE_SPATIAL_AUDIO', defaultValue: true);
  static const flag = 'trlive_spatial_audio';
  static const _prefKey = 'spatial_audio_v1';

  /// Sahne genişliği (metre): koltuk düzeninin soldan sağa uzandığı varsayılan genişlik.
  static const double stageWidthM = 3.0;

  /// Koltukta olmayan dinleyicinin en alt sıranın ne kadar önünde (aşağısında) durduğu (metre).
  static const double audienceGapM = 1.2;

  /// Gerçek uzaklığın motora verilen mesafeye katkısı. Motor 1 m'nin altında yükseltmez, üstünde ters mesafe yasası
  /// uygular; 0,35 ile en uzak koltuk ~-6..-7 dB kalır (anlaşılırlık korunur, derinlik hissi kalır).
  static const double distanceScale = 0.35;

  /// Kullanıcı tercihi (kalıcı; varsayılan kapalı).
  static final ValueNotifier<bool> userOn = ValueNotifier<bool>(false);
  static bool _loaded = false;

  static bool get supported => compiledIn && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Anahtar kullanıcıya gösterilsin mi (sunucu bayrağı açık).
  static bool get available => supported && Flags.on(flag);

  static Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      userOn.value = (await SharedPreferences.getInstance()).getBool(_prefKey) ?? false;
    } catch (_) {}
  }

  static Future<void> setUserOn(bool v) async {
    userOn.value = v;
    try {
      await (await SharedPreferences.getInstance()).setBool(_prefKey, v);
    } catch (_) {}
  }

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

  /// Sahneden motor kaynak listesi. Koltuğu bilinmeyen konuşmacı sahnenin ön ortasına yerleşir.
  static List<SpatialSource> sourcesFor(SpatialScene scene) {
    final seats = seatPositions(scene.seatCount, skin: scene.skin, seatOrder: scene.seatOrder);
    var maxY = 0.0;
    for (final p in seats.values) {
      if (p.$2 > maxY) maxY = p.$2;
    }
    final me = scene.mySeat == null ? null : seats[scene.mySeat];
    final listener = me ?? (0.0, maxY + audienceGapM);
    final out = <SpatialSource>[];
    for (final r in scene.remotes) {
      final seat = scene.seatOf[r.identity];
      final pos = (seat == null ? null : seats[seat]) ?? (0.0, 0.0);
      final (az, dist) = direction(listener, pos);
      out.add(SpatialSource(
        trackId: r.trackId,
        azimuth: double.parse(az.toStringAsFixed(1)), // küçük titreşimler yeniden gönderim yapmasın
        distance: double.parse(dist.toStringAsFixed(2)),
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
    userOn.addListener(poke);
    Flags.revision.addListener(poke);
    unawaited(load().then((_) => poke()));
  }

  /// Oda kapanınca: WebRTC'nin kendi çıkışına dönülür, kancalar sökülür.
  static Future<void> unbind() async {
    if (_provider == null) return;
    _provider = null;
    userOn.removeListener(poke);
    Flags.revision.removeListener(poke);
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

  static bool get _wanted => available && userOn.value && _provider != null;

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
