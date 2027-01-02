/// TR Live yapay zekâ gürültü azaltma (RNNoise 0.2) — Android.
///
/// Motor, LiveKit'in kullandığı flutter_webrtc örneğinin mikrofon "işleme sonrası" kancasına takılır
/// (`AudioProcessingController.capturePostProcessing`). İkinci bir mikrofon yakalama, ikinci bir WebRTC oturumu ya da
/// ikinci bir yankı giderici YOKTUR.
///
/// [AiNoiseController] güvenli geçişi yönetir:
///  1. Motor kancaya **geçirgen** takılır (ses değişmez), WebRTC gürültü bastırması (NS) açık kalır.
///  2. Kancanın gerçekten çağrıldığı ve biçimin desteklendiği sayaçlarla doğrulanınca WebRTC NS kapatılır, RNNoise
///     açılır. İki NS aynı anda çalışmaz.
///  3. Her saniye denetlenir; süre bütçesi aşımı, biçim dışı çerçeve, işlenmeyen çerçeve, motorun kaybolması veya
///     herhangi bir hata görülürse RNNoise kapatılır ve WebRTC NS geri açılır. Mikrofon hiçbir adımda kesilmez.
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// RNNoise (BSD-3-Clause) ikili dağıtım koşulu: telif bildirimi ve lisans metni uygulamanın lisans ekranında yer alır.
/// Uygulama açılışında bir kez çağrılır (motor kullanılmasa da kütüphane APK içindedir).
void registerTrliveVoiceLicenses() {
  if (_licenseRegistered) return;
  _licenseRegistered = true;
  LicenseRegistry.addLicense(() async* {
    yield const LicenseEntryWithLineBreaks(<String>['RNNoise (trlive_voice)'], rnnoiseLicenseText);
  });
}

bool _licenseRegistered = false;

/// native/rnnoise/COPYING (RNNoise 0.2) metninin birebir kopyası.
const String rnnoiseLicenseText = r'''
Copyright (c) 2007-2017, 2024 Jean-Marc Valin
Copyright (c) 2023 Amazon
Copyright (c) 2017, Mozilla
Copyright (c) 2005-2017, Xiph.Org Foundation
Copyright (c) 2003-2004, Mark Borgerding

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

- Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.

- Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

- Neither the name of the Xiph.Org Foundation nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE FOUNDATION
OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.''';

/// Yerel motorun anlık sayaçları.
@immutable
class VoiceEngineStats {
  const VoiceEngineStats({
    required this.running,
    this.model,
    this.sampleRate = 0,
    this.channels = 0,
    this.framesIn = 0,
    this.framesProcessed = 0,
    this.framesBypassed = 0,
    this.framesBadFormat = 0,
    this.nonFiniteFixed = 0,
    this.overruns = 0,
    this.avgUs = 0,
    this.maxUs = 0,
    this.vad = 0,
    this.enabled = false,
    this.active = false,
    this.autoDisabled = false,
    this.musicMode = 0,
    this.musicBleed = false,
    this.scene = -1,
    this.musicFloor = 0,
    this.meanGain = 0,
    this.framesMusic = 0,
    this.delayed = false,
    this.delaySamples = 0,
    this.shifts = 0,
    this.shiftsForced = 0,
    this.makeupDb = 0,
  });

  final bool running;
  final String? model;
  final int sampleRate;
  final int channels;
  final int framesIn;
  final int framesProcessed;
  final int framesBypassed;
  final int framesBadFormat;
  final int nonFiniteFixed;
  final int overruns;
  final double avgUs;
  final int maxUs;
  final double vad;
  final bool enabled;
  final bool active;
  final bool autoDisabled;

  /// Akıllı müzik koruma: 0 kapalı, 1 otomatik.
  final int musicMode;

  /// Oda müziği hoparlörden çalıyor: koruma devre dışı (gürültü bastırma tam).
  final bool musicBleed;

  /// Sahne (yerel tv_scene_kind): -1 kapalı, 0 sessizlik, 1 konuşma, 2 müzik, 3 gürültü, 4 ani darbe, 5 karma.
  final int scene;

  /// Uygulanan bant kazancı alt sınırı (0 = tam bastırma; müzikte 0,50, karmada 0,32).
  final double musicFloor;

  /// Modelin son ortalama bant kazancı (0..1; tanı).
  final double meanGain;

  /// Müzik/karma sahnede geçen çerçeve sayısı.
  final int framesMusic;

  /// Çıkış şu an RNNoise gecikmesinde mi (yapay zekâ çıkışı ya da ona hizalı kuru ses). Kapanışta bu gecikme ancak
  /// konuşmasız bir anda kalkar; motor kancadan bu kalkınca çıkarılır (yoksa 20 ms ses atlanırdı).
  final bool delayed;

  /// O gecikme (örnek, kanca hızında; 48 kHz'de 960 = 20 ms). Gecikmesizken 0.
  final int delaySamples;

  /// Yapılan 20 ms zaman kaydırması (açılışta ekleme, kapanışta çıkarma) ve bunlardan konuşmasız an bulunamadığı için
  /// 3 s sonunda zorunlu yapılanlar.
  final int shifts, shiftsForced;

  /// Konuşma düzeyi telafisi (dB, 0..3): RNNoise'un konuşmadan kıstığı düzeyin geri verilen kısmı. Yalnız konuşma
  /// anlarından öğrenilir; gürültü tek başınayken 0 kalır.
  final double makeupDb;

  /// [scene] için okunur ad (tanı ekranı/telemetri; kişisel ses verisi içermez).
  String get sceneName {
    const names = ['sessizlik', 'konuşma', 'müzik', 'gürültü', 'ani darbe', 'karma'];
    return scene >= 0 && scene < names.length ? names[scene] : 'kapalı';
  }

  static const VoiceEngineStats none = VoiceEngineStats(running: false);

  factory VoiceEngineStats.fromMap(Map<dynamic, dynamic>? m) {
    if (m == null) return none;
    int i(String k) => (m[k] as num?)?.toInt() ?? 0;
    double d(String k) => (m[k] as num?)?.toDouble() ?? 0;
    bool b(String k) => m[k] == true;
    return VoiceEngineStats(
      running: b('running'),
      model: m['model'] as String?,
      sampleRate: i('sampleRate'),
      channels: i('channels'),
      framesIn: i('framesIn'),
      framesProcessed: i('framesProcessed'),
      framesBypassed: i('framesBypassed'),
      framesBadFormat: i('framesBadFormat'),
      nonFiniteFixed: i('nonFiniteFixed'),
      overruns: i('overruns'),
      avgUs: d('avgUs'),
      maxUs: i('maxUs'),
      vad: d('vad'),
      enabled: b('enabled'),
      active: b('active'),
      autoDisabled: b('autoDisabled'),
      musicMode: i('musicMode'),
      musicBleed: b('musicBleed'),
      scene: m.containsKey('scene') ? i('scene') : -1,
      musicFloor: d('musicFloor'),
      meanGain: d('meanGain'),
      framesMusic: i('framesMusic'),
      delayed: b('delayed'),
      delaySamples: i('delaySamples'),
      shifts: i('shifts'),
      shiftsForced: i('shiftsForced'),
      makeupDb: d('makeupDb'),
    );
  }

  @override
  String toString() => 'VoiceEngineStats(running: $running, model: $model, in: $framesIn, processed: $framesProcessed, '
      'bypassed: $framesBypassed, badFormat: $framesBadFormat, overruns: $overruns, avgUs: ${avgUs.toStringAsFixed(1)}, '
      'maxUs: $maxUs, active: $active, autoDisabled: $autoDisabled, music: $musicMode/${musicFloor.toStringAsFixed(2)}, '
      'scene: $sceneName, delayed: $delayed/$delaySamples, shifts: $shifts/$shiftsForced, makeup: ${makeupDb.toStringAsFixed(1)} dB)';
}

/// Başlatma sonucu: [ok] değilse [reason] (library, controller, model_asset, model_sha256, model_invalid,
/// model_selftest_N, exception: ...).
@immutable
class VoiceStartResult {
  const VoiceStartResult(this.ok, [this.reason]);
  final bool ok;
  final String? reason;
}

/// Yerel köprü soyutlaması (testlerde sahte uygulama verilir).
abstract class VoiceEnginePlatform {
  Future<bool> isAvailable();
  Future<VoiceStartResult> start({required String model, int budgetUs = 0, int overrunLimit = 20, bool enabled = true});
  Future<bool> setEnabled(bool enabled);
  Future<void> stop();
  Future<VoiceEngineStats> stats();
}

/// "trlive/voice" kanalı üzerinden Android uygulaması.
class MethodChannelVoiceEngine implements VoiceEnginePlatform {
  MethodChannelVoiceEngine([MethodChannel? channel]) : _ch = channel ?? const MethodChannel('trlive/voice');
  final MethodChannel _ch;

  @override
  Future<bool> isAvailable() async {
    final m = await _ch.invokeMethod<Map<dynamic, dynamic>>('available');
    return m?['library'] == true && m?['controller'] == true;
  }

  @override
  Future<VoiceStartResult> start({required String model, int budgetUs = 0, int overrunLimit = 20, bool enabled = true}) async {
    final m = await _ch.invokeMethod<Map<dynamic, dynamic>>(
      'start',
      {'model': model, 'budgetUs': budgetUs, 'limit': overrunLimit, 'enabled': enabled},
    );
    return VoiceStartResult(m?['ok'] == true, m?['reason'] as String?);
  }

  @override
  Future<bool> setEnabled(bool enabled) async {
    final r = await _ch.invokeMethod<dynamic>('setEnabled', {'enabled': enabled});
    return r == true;
  }

  @override
  Future<void> stop() => _ch.invokeMethod<dynamic>('stop');

  @override
  Future<VoiceEngineStats> stats() async =>
      VoiceEngineStats.fromMap(await _ch.invokeMethod<Map<dynamic, dynamic>>('stats'));

  /// Yerel kamera izinden küçük bir kare (JPEG, dik, [width] px genişlik). Kare alınamazsa null. Yayın etkilenmez: kamera
  /// iş parçacığında yalnız küçültülmüş kopya alınır (yerel: FrameGrabber).
  Future<Uint8List?> grabFrame(String trackId, {int width = 224}) =>
      _ch.invokeMethod<Uint8List>('grabFrame', {'track': trackId, 'width': width});

  /// Akıllı müzik koruma: true = otomatik (sahne sınıflandırıcı), false = kapalı (önceki davranışla aynı).
  /// Eklentide saklanır: motor sonradan başlasa da uygulanır.
  Future<bool> setMusicMode(bool auto) async => await _ch.invokeMethod<dynamic>('setMusicMode', {'mode': auto ? 1 : 0}) == true;

  /// Oda müziği hoparlörden çalıyor (mikrofona sızar): koruma devre dışı kalır, gürültü bastırma tam çalışır.
  Future<bool> setMusicBleed(bool on) async => await _ch.invokeMethod<dynamic>('setMusicBleed', {'on': on}) == true;

  /// Telefonun yerleşik gürültü bastırıcısı (Android NoiseSuppressor efekti). Yakalama yeniden başlamaz.
  /// Yalnız WebRTC'nin gördüğü (AOSP dışı) efekti denetler: `active=false` telefonda hiç NS olmadığı anlamına GELMEZ
  /// (üreticinin ses katmanının kendiliğinden uyguladığı işleme uygulamaya görünmez).
  Future<PlatformNsResult> setPlatformNs(bool enabled) async =>
      PlatformNsResult.fromMap(await _ch.invokeMethod<Map<dynamic, dynamic>>('setPlatformNs', {'enabled': enabled}));

  /// Uzaktan gelen bütün sesi çalma çıkışında susturur / açar (ses izlerinden bağımsız; anında). false: ses altyapısı
  /// henüz başlamadı.
  Future<bool> setOutputMute(bool on) async => await _ch.invokeMethod<dynamic>('setOutputMute', {'on': on}) == true;

  /// Telefonun yerleşik ses işleme durumu: {'aec'|'ns'|'agc': {available, requested, active}}.
  Future<Map<String, Map<String, bool?>>> platformAudio() async {
    final m = await _ch.invokeMethod<Map<dynamic, dynamic>>('platformAudio');
    final out = <String, Map<String, bool?>>{};
    for (final k in const ['aec', 'ns', 'agc']) {
      final v = m?[k];
      if (v is Map) out[k] = {'available': v['available'] as bool?, 'requested': v['requested'] as bool?, 'active': v['active'] as bool?};
    }
    return out;
  }

  /// 3D uzamsal ses: istenen durumu ve kaynak listesini uygular (tekrar çağrılabilir; yerelde yalnız fark uygulanır).
  /// Yerel taraf yalnız ses kablolu/USB kulaklığa gidiyorken devreye girer; aksi halde WebRTC'nin kendi çıkışı sürer.
  Future<SpatialStatus> spatialSet(bool enabled, List<SpatialSource> sources) async => SpatialStatus.fromMap(
        await _ch.invokeMethod<Map<dynamic, dynamic>>(
          'spatialSet',
          {'enabled': enabled, 'sources': [for (final s in sources) s.toMap()]},
        ),
      );

  /// 3D uzamsal ses durumu ve sayaçları (kişisel ses verisi içermez).
  Future<SpatialStatus> spatialStats() async =>
      SpatialStatus.fromMap(await _ch.invokeMethod<Map<dynamic, dynamic>>('spatialStats'));
}

/// 3D uzamsal ses kaynağı: bir uzak katılımcının ses izi (WebRTC iz kimliği) ve dinleyiciye göre konumu.
@immutable
class SpatialSource {
  const SpatialSource({required this.trackId, required this.azimuth, required this.distance, this.gain = 1.0, this.audible = true});

  /// WebRTC ses izinin kimliği (LiveKit `RemoteAudioTrack.mediaStreamTrack.id`).
  final String trackId;

  /// Derece: 0 = tam ön, +90 = sağ, -90 = sol, ±180 = arka.
  final double azimuth;

  /// Metre (yerelde 0,2..50 arasına sıkıştırılır; 1 m altı yükseltme yapmaz).
  final double distance;

  /// 0..2 (1 = değişmez).
  final double gain;

  /// false: bu kişinin sesi bu cihazda kapalı (oda sesi kapalı / kişiyi sustur / telefon araması).
  final bool audible;

  Map<String, Object> toMap() => {'track': trackId, 'az': azimuth, 'dist': distance, 'gain': gain, 'audible': audible};

  @override
  bool operator ==(Object other) =>
      other is SpatialSource &&
      other.trackId == trackId &&
      other.azimuth == azimuth &&
      other.distance == distance &&
      other.gain == gain &&
      other.audible == audible;

  @override
  int get hashCode => Object.hash(trackId, azimuth, distance, gain, audible);

  @override
  String toString() => 'SpatialSource($trackId, az=${azimuth.toStringAsFixed(1)}, d=${distance.toStringAsFixed(2)}, '
      'g=$gain, audible=$audible)';
}

/// [MethodChannelVoiceEngine.spatialSet] / [MethodChannelVoiceEngine.spatialStats] sonucu.
@immutable
class SpatialStatus {
  const SpatialStatus({
    required this.ok,
    this.enabled = false,
    this.engaged = false,
    this.blocked = false,
    this.route = 'none',
    this.reason,
    this.wanted = 0,
    this.sources = 0,
    this.blocks = 0,
    this.underruns = 0,
    this.overflows = 0,
    this.trims = 0,
    this.clipped = 0,
    this.badFormat = 0,
    this.avgUs = 0,
    this.maxUs = 0,
  });

  final bool ok;

  /// İstek açık mı.
  final bool enabled;

  /// Şu an uzamsal oynatıcı mı çalıyor (false: WebRTC'nin kendi çıkışı).
  final bool engaged;

  /// Çıkış bu oturumda bozuldu; anahtar kapatılıp açılana kadar denenmez.
  final bool blocked;

  /// 'wired' | 'wired_mono' (yalnız tek kanal bildiren kablolu/USB aygıt: uzamsal devreye girmez) | 'bluetooth' | 'speaker' | 'none'.
  final String route;

  /// ok | off | route | too_many (24'ten fazla kaynak: hiçbiri uzamsal değil) | webrtc | track_missing | output_init |
  /// write_* | library ...
  final String? reason;
  final int wanted, sources, blocks, underruns, overflows, trims, clipped, badFormat, maxUs;
  final double avgUs;

  static int _i(Object? v) => v is num ? v.toInt() : 0;

  factory SpatialStatus.fromMap(Map<dynamic, dynamic>? m) => SpatialStatus(
        ok: m?['ok'] == true,
        enabled: m?['enabled'] == true,
        engaged: m?['engaged'] == true,
        blocked: m?['blocked'] == true,
        route: (m?['route'] as String?) ?? 'none',
        reason: m?['reason'] as String?,
        wanted: _i(m?['wanted']),
        sources: _i(m?['sources']),
        blocks: _i(m?['blocks']),
        underruns: _i(m?['underruns']),
        overflows: _i(m?['overflows']),
        trims: _i(m?['trims']),
        clipped: _i(m?['clipped']),
        badFormat: _i(m?['badFormat']),
        avgUs: (m?['avgUs'] as num?)?.toDouble() ?? 0,
        maxUs: _i(m?['maxUs']),
      );

  @override
  String toString() => 'SpatialStatus(engaged=$engaged, route=$route, reason=$reason, sources=$sources/$wanted, '
      'blocks=$blocks, underruns=$underruns, overflows=$overflows, trims=$trims, clipped=$clipped, '
      'avgUs=${avgUs.toStringAsFixed(1)}, maxUs=$maxUs)';
}

/// [MethodChannelVoiceEngine.setPlatformNs] sonucu.
@immutable
class PlatformNsResult {
  const PlatformNsResult({required this.ok, this.supported = false, this.applied = false, this.active, this.reason});

  /// Ses aygıtı modülüne ulaşıldı mı (WebRTC başlatılmadıysa false).
  final bool ok;

  /// Cihazda yerleşik gürültü bastırıcı var mı.
  final bool supported;

  /// İstek uygulandı mı. Mikrofon kapalıyken efekt yoktur (false); sonraki iz yakalama ayarıyla başlar.
  final bool applied;

  /// Efekt şu an etkin mi (bilinmiyorsa null).
  final bool? active;
  final String? reason;

  factory PlatformNsResult.fromMap(Map<dynamic, dynamic>? m) {
    final ns = m?['ns'];
    return PlatformNsResult(
      ok: m?['ok'] == true,
      supported: m?['supported'] == true,
      applied: m?['applied'] == true,
      active: ns is Map ? ns['active'] as bool? : null,
      reason: m?['reason'] as String?,
    );
  }
}

/// Denetleyici durumu.
enum AiNoiseState {
  /// Kapalı: WebRTC NS mevcut ayarıyla çalışır.
  off,

  /// Motor yükleniyor (WebRTC NS açık).
  starting,

  /// Motor kancada geçirgen; mikrofon sesinin kancadan geçtiği doğrulanıyor (WebRTC NS açık).
  verifying,

  /// RNNoise etkin, WebRTC NS kapalı.
  active,

  /// Bir sorun nedeniyle RNNoise bırakıldı; WebRTC NS geri açıldı. [AiNoiseController.lastReason] nedenini verir.
  fallback,
}

/// WebRTC işleme ayarını uygulayan geri çağırma. `aiActive=true`: WebRTC NS KAPALI (RNNoise devralır);
/// `false`: profilin normal NS ayarı. Başarıysa true döner. Yankı giderme (AEC) ve otomatik kazanç (AGC) bu geri
/// çağırmada DEĞİŞMEMELİDİR (profil ayarı korunur).
typedef ApplyWebRtcProcessing = Future<bool> Function(bool aiActive);

/// RNNoise ↔ WebRTC NS geçişini ve otomatik geri dönüşü yöneten durum makinesi. Tüm işlemler sıralıdır (yarış yok).
class AiNoiseController {
  AiNoiseController({
    required VoiceEnginePlatform platform,
    required ApplyWebRtcProcessing applyProcessing,
    this.model = 'default',
    this.budgetUs = 7000,
    this.overrunLimit = 20,
    this.pollInterval = const Duration(seconds: 1),
    this.minFramesToVerify = 30,
    this.callTimeout = const Duration(seconds: 4),
    this.autoPoll = true,
    this.drainPoll = const Duration(milliseconds: 40),
    this.drainTimeout = const Duration(milliseconds: 3500),
  })  : _p = platform,
        _apply = applyProcessing;

  final VoiceEnginePlatform _p;
  final ApplyWebRtcProcessing _apply;

  /// 'default' (5,5 MB, daha iyi) veya 'little' (2,8 MB, ~%40 daha hızlı; zayıf cihazlar).
  final String model;

  /// Çerçeve başına süre bütçesi (µs). 10 ms'lik çerçevenin %70'i: aşım sıklaşırsa yerel motor kendini kapatır.
  final int budgetUs;

  /// Son 100 çerçevede izin verilen bütçe aşımı.
  final int overrunLimit;
  final Duration pollInterval;

  /// Geçişten önce kancadan geçmesi gereken çerçeve sayısı (30 = 0,3 s ses).
  final int minFramesToVerify;
  final Duration callTimeout;

  /// false: zamanlayıcı kurulmaz, [tick] elle çağrılır (testler).
  final bool autoPoll;

  /// Kapanışta motor kancadan çıkarılmadan önce 20 ms'lik gecikmenin (konuşmasız anda) kalkması beklenir: yoklama
  /// aralığı ve üst sınır. Yerel motor en geç 3 s'de gecikmeyi zorunlu kaldırır; ses akmıyorsa beklenmez.
  final Duration drainPoll, drainTimeout;

  final ValueNotifier<AiNoiseState> state = ValueNotifier(AiNoiseState.off);
  String? lastReason;
  VoiceEngineStats lastStats = VoiceEngineStats.none;

  /// WebRTC NS şu an RNNoise lehine kapalı mı? Mikrofon izi yeniden oluşturulurken (profil değişimi, koltuğa
  /// yeniden oturma) yakalama ayarı buna göre seçilmelidir; aksi hâlde yeni iz NS'yi yeniden açar.
  bool get webRtcNsReplaced => _nsReplaced;

  bool _nsReplaced = false;
  bool _wanted = false;
  Timer? _timer;
  Future<void> _queue = Future<void>.value();
  VoiceEngineStats? _prev;

  /// İşlemleri sıraya koyar: enable/disable/tick asla iç içe çalışmaz.
  Future<void> _serial(Future<void> Function() job) {
    final next = _queue.then((_) => job()).catchError((Object e) => _failSafe('exception: $e'));
    _queue = next;
    return next;
  }

  Future<T> _t<T>(Future<T> f) => f.timeout(callTimeout);

  /// RNNoise'u iste. WebRTC NS ancak kanca doğrulanınca kapatılır.
  Future<void> enable() {
    _wanted = true;
    return _serial(() async {
      if (!_wanted) return;
      if (state.value != AiNoiseState.off && state.value != AiNoiseState.fallback) return;
      lastReason = null;
      _prev = null;
      state.value = AiNoiseState.starting;
      VoiceStartResult r;
      try {
        r = await _t(_p.start(model: model, budgetUs: budgetUs, overrunLimit: overrunLimit, enabled: false));
      } catch (e) {
        r = VoiceStartResult(false, 'exception: $e');
      }
      if (!r.ok) {
        await _toFallback(r.reason ?? 'start');
        return;
      }
      state.value = AiNoiseState.verifying;
      _startTimer();
    });
  }

  /// RNNoise'u bırak, WebRTC NS'yi profil ayarına döndür.
  Future<void> disable() {
    _wanted = false;
    return _serial(() async {
      _stopTimer();
      await _release();
      lastReason = null;
      state.value = AiNoiseState.off;
    });
  }

  /// Mikrofon izi yeniden oluşturuldu (yeni iz profilin ayarıyla başlar): mevcut duruma uygun işleme yeniden uygulanır.
  Future<void> reassert() => _serial(() async {
        final ok = await _safeApply(_nsReplaced);
        if (!ok && _nsReplaced) await _toFallback('apply_failed');
      });

  /// Bir denetim adımı (zamanlayıcıdan veya testten).
  Future<void> tick() => _serial(_check);

  Future<void> _check() async {
    final st = state.value;
    if (st != AiNoiseState.verifying && st != AiNoiseState.active) return;
    VoiceEngineStats s;
    try {
      s = await _t(_p.stats());
    } catch (e) {
      await _toFallback('stats: $e');
      return;
    }
    lastStats = s;
    final prev = _prev;
    _prev = s;
    if (!s.running) {
      await _toFallback('engine_lost');
      return;
    }
    if (prev == null) return; // ilk örnek: karşılaştırma bir sonraki adımda
    final dIn = s.framesIn - prev.framesIn;
    final dProc = s.framesProcessed - prev.framesProcessed;
    final dBad = s.framesBadFormat - prev.framesBadFormat;
    if (dBad > 0) {
      await _toFallback('format');
      return;
    }
    if (st == AiNoiseState.verifying) {
      // Mikrofon kapalıysa (koltukta değil / sessize alınmış) kancaya çerçeve gelmez: NS açık bekler.
      if (s.framesIn < minFramesToVerify || dIn <= 0) return;
      // Önce WebRTC NS kapatılır, sonra RNNoise açılır: iki NS üst üste binmez; arada en fazla birkaç ms NS'siz kalır.
      // Uygulama yarıda kalmış olabilir: bayrak önce kalkar ki hata durumunda NS kesin olarak geri açılsın.
      _nsReplaced = true;
      if (!await _safeApply(true)) {
        await _toFallback('apply_failed');
        return;
      }
      bool on;
      try {
        on = await _t(_p.setEnabled(true));
      } catch (_) {
        on = false;
      }
      if (!on) {
        await _toFallback('enable_failed');
        return;
      }
      state.value = AiNoiseState.active;
      return;
    }
    // active
    if (s.autoDisabled) {
      await _toFallback('deadline');
      return;
    }
    if (dIn >= 20 && dProc < (dIn * 0.9)) {
      await _toFallback('stall');
      return;
    }
  }

  Future<bool> _safeApply(bool aiActive) async {
    try {
      return await _t(_apply(aiActive));
    } catch (_) {
      return false;
    }
  }

  /// RNNoise'u bırakır: önce motor geçirgen olur (yumuşak geçiş), sonra WebRTC NS geri açılır, sonra kancadan çıkar.
  Future<void> _release() async {
    try {
      await _t(_p.setEnabled(false));
    } catch (_) {}
    if (_nsReplaced) {
      // NS geri açılamazsa bir kez daha denenir; yine olmazsa bayrak indirilir ki sonraki iz NS açık başlasın.
      if (!await _safeApply(false)) await _safeApply(false);
      _nsReplaced = false;
    }
    await _awaitUndelayed();
    try {
      await _t(_p.stop());
    } catch (_) {}
  }

  /// Motor kapanınca çıkış önce RNNoise'a hizalı (20 ms gecikmeli) kuru sese geçer; gecikme konuşmasız bir anda
  /// kalkar. Kancadan bundan önce çıkarılırsa 20 ms ses atlanırdı: kalkana kadar (ya da ses akmıyorsa) beklenir.
  /// Bu sırada çıkış işlenmemiş (kuru) sestir; NS gerekiyorsa WebRTC NS zaten geri açılmıştır (tek NS).
  Future<void> _awaitUndelayed() async {
    final end = DateTime.now().add(drainTimeout);
    int? lastIn;
    while (DateTime.now().isBefore(end)) {
      VoiceEngineStats s;
      try {
        s = await _t(_p.stats());
      } catch (_) {
        return;
      }
      if (!s.running || !s.delayed) return;
      if (lastIn != null && s.framesIn == lastIn) return; // kancaya ses gelmiyor: atlanacak ses de yok
      lastIn = s.framesIn;
      await Future<void>.delayed(drainPoll);
    }
  }

  Future<void> _toFallback(String reason) async {
    _stopTimer();
    lastReason = reason;
    await _release();
    state.value = AiNoiseState.fallback;
    debugPrint('trlive_voice: RNNoise bırakıldı, WebRTC NS geri açıldı (neden: $reason)');
  }

  Future<void> _failSafe(String reason) async {
    try {
      await _toFallback(reason);
    } catch (_) {
      _nsReplaced = false;
      state.value = AiNoiseState.fallback;
    }
  }

  void _startTimer() {
    _stopTimer();
    if (!autoPoll) return;
    _timer = Timer.periodic(pollInterval, (_) => tick());
  }

  void _stopTimer() {
    _timer?.cancel();
    _timer = null;
  }

  Future<void> dispose() async {
    await disable();
    state.dispose();
  }
}
