import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:trlive_voice/trlive_voice.dart';

/// Yerel köprünün sahte uygulaması: çağrı sırası kaydedilir, sayaçlar testten sürülür.
class FakeEngine implements VoiceEnginePlatform {
  final List<String> log = [];
  VoiceStartResult startResult = const VoiceStartResult(true);
  bool running = false;
  bool enabled = false;
  bool autoDisabled = false;
  int framesIn = 0, processed = 0, bad = 0;
  bool throwOnStats = false;
  bool setEnabledResult = true;

  /// Kapanışta yerel motorun 20 ms gecikmesi kaç stats okumasında kalkar (0 = hemen). [flowing] false ise kancaya ses
  /// gelmiyormuş gibi framesIn ilerlemez.
  int delayedPolls = 0;
  bool flowing = true;
  int statsCalls = 0;

  /// Mikrofon sesi akıyormuş gibi n çerçeve ilerlet (etkinse işlenir).
  void feed(int n, {bool process = true}) {
    framesIn += n;
    if (enabled && process) processed += n;
  }

  @override
  Future<bool> isAvailable() async => true;

  @override
  Future<VoiceStartResult> start({required String model, int budgetUs = 0, int overrunLimit = 20, bool enabled = true}) async {
    log.add('start(model=$model,enabled=$enabled)');
    if (startResult.ok) {
      running = true;
      this.enabled = enabled;
    }
    return startResult;
  }

  @override
  Future<bool> setEnabled(bool v) async {
    log.add('setEnabled($v)');
    if (!running) return false;
    enabled = v;
    return setEnabledResult;
  }

  @override
  Future<void> stop() async {
    log.add('stop');
    running = false;
    enabled = false;
  }

  @override
  Future<VoiceEngineStats> stats() async {
    if (throwOnStats) throw Exception('kanal hatası');
    statsCalls++;
    var delayed = false;
    if (running && !enabled && delayedPolls > 0) {
      delayedPolls--;
      delayed = true;
      if (flowing) framesIn += 4;
      log.add('stats(delayed)');
    }
    return VoiceEngineStats(
      running: running,
      framesIn: framesIn,
      framesProcessed: processed,
      framesBadFormat: bad,
      enabled: enabled,
      active: enabled,
      autoDisabled: autoDisabled,
      delayed: delayed,
      delaySamples: delayed ? 960 : 0,
    );
  }
}

void main() {
  late FakeEngine eng;
  late List<String> applied; // ortak çağrı günlüğü (motor + WebRTC ayarı)
  late bool applyOk;
  late AiNoiseController c;

  AiNoiseController make() => AiNoiseController(
        platform: eng,
        autoPoll: false,
        drainPoll: const Duration(milliseconds: 1),
        applyProcessing: (ai) async {
          eng.log.add('applyWebRtc(aiActive=$ai)');
          applied.add('$ai');
          return applyOk;
        },
      );

  setUp(() {
    eng = FakeEngine();
    applied = [];
    applyOk = true;
    c = make();
  });

  Future<void> toActive() async {
    await c.enable();
    await c.tick(); // ilk örnek
    eng.feed(50);
    await c.tick();
    expect(c.state.value, AiNoiseState.active);
  }

  test('yükleme başarısızsa WebRTC NS hiç değişmez, durum fallback', () async {
    eng.startResult = const VoiceStartResult(false, 'model_sha256');
    await c.enable();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'model_sha256');
    expect(applied, isEmpty);
    expect(c.webRtcNsReplaced, isFalse);
  });

  test('motor geçirgen başlar; çerçeve akışı doğrulanınca ÖNCE NS kapanır SONRA RNNoise açılır', () async {
    await c.enable();
    expect(eng.log.first, 'start(model=default,enabled=false)');
    expect(c.state.value, AiNoiseState.verifying);
    await c.tick();
    eng.feed(50);
    await c.tick();
    expect(c.state.value, AiNoiseState.active);
    expect(c.webRtcNsReplaced, isTrue);
    final iApply = eng.log.indexOf('applyWebRtc(aiActive=true)');
    final iOn = eng.log.indexOf('setEnabled(true)');
    expect(iApply, greaterThanOrEqualTo(0));
    expect(iOn, greaterThan(iApply));
  });

  test('mikrofon kapalıyken (kancaya çerçeve gelmiyor) NS kapatılmaz', () async {
    await c.enable();
    for (var i = 0; i < 5; i++) {
      await c.tick();
    }
    expect(c.state.value, AiNoiseState.verifying);
    expect(applied, isEmpty);
  });

  test('desteklenmeyen biçim doğrulamada görülürse NS hiç kapatılmadan bırakılır', () async {
    await c.enable();
    await c.tick();
    eng.feed(50);
    eng.bad += 50;
    await c.tick();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'format');
    expect(applied, isEmpty);
    expect(eng.running, isFalse);
  });

  test('süre bütçesi aşımı (deadline): RNNoise geçirgen olur, NS geri açılır, motor kancadan çıkar', () async {
    await toActive();
    eng.log.clear();
    eng.autoDisabled = true;
    eng.feed(100);
    await c.tick();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'deadline');
    expect(eng.log, ['setEnabled(false)', 'applyWebRtc(aiActive=false)', 'stop']);
    expect(c.webRtcNsReplaced, isFalse);
  });

  test('işlenmeyen çerçeve (stall) geri dönüşü tetikler', () async {
    await toActive();
    eng.feed(100, process: false);
    await c.tick();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'stall');
    expect(applied.last, 'false');
  });

  test('biçim aktifken değişirse (ör. stereo) geri dönüş', () async {
    await toActive();
    eng.feed(10);
    eng.bad += 10;
    await c.tick();
    expect(c.lastReason, 'format');
    expect(applied.last, 'false');
  });

  test('motor kaybolursa (engine_lost) geri dönüş', () async {
    await toActive();
    eng.running = false;
    await c.tick();
    expect(c.lastReason, 'engine_lost');
    expect(applied.last, 'false');
  });

  test('köprü hatası (stats istisnası) geri dönüş ve NS geri açılır', () async {
    await toActive();
    eng.throwOnStats = true;
    await c.tick();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, startsWith('stats'));
    expect(applied.last, 'false');
  });

  test('WebRTC NS kapatılamazsa RNNoise açılmaz ve NS kesin olarak geri istenir', () async {
    applyOk = false;
    await c.enable();
    await c.tick();
    eng.feed(50);
    await c.tick();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'apply_failed');
    expect(eng.log.contains('setEnabled(true)'), isFalse);
    expect(applied.contains('false'), isTrue);
    expect(c.webRtcNsReplaced, isFalse);
  });

  test('motor açılamazsa (setEnabled=false) NS geri açılır', () async {
    eng.setEnabledResult = false;
    await c.enable();
    await c.tick();
    eng.feed(50);
    await c.tick();
    expect(c.lastReason, 'enable_failed');
    expect(applied, ['true', 'false']);
  });

  test('kapatma sırası: geçirgen -> NS geri -> kancadan çık; durum off', () async {
    await toActive();
    eng.log.clear();
    await c.disable();
    expect(eng.log, ['setEnabled(false)', 'applyWebRtc(aiActive=false)', 'stop']);
    expect(c.state.value, AiNoiseState.off);
    expect(c.webRtcNsReplaced, isFalse);
  });

  test('kapanışta 20 ms gecikme kalkmadan motor kancadan çıkarılmaz (ses atlanmaz)', () async {
    await toActive();
    eng.log.clear();
    eng.delayedPolls = 3;
    await c.disable();
    expect(eng.log, [
      'setEnabled(false)',
      'applyWebRtc(aiActive=false)',
      'stats(delayed)',
      'stats(delayed)',
      'stats(delayed)',
      'stop',
    ]);
    expect(c.state.value, AiNoiseState.off);
  });

  test('kapanışta kancaya ses gelmiyorsa gecikme beklenmez', () async {
    await toActive();
    eng.log.clear();
    eng.delayedPolls = 100;
    eng.flowing = false;
    await c.disable();
    expect(eng.log.where((l) => l == 'stats(delayed)').length, lessThanOrEqualTo(2));
    expect(eng.log.last, 'stop');
  });

  test('VoiceEngineStats: gecikme ve kaydırma alanları okunur; eski köprüde varsayılan', () {
    final s = VoiceEngineStats.fromMap(
        {'running': true, 'delayed': true, 'delaySamples': 960, 'shifts': 3, 'shiftsForced': 1, 'makeupDb': 1.25});
    expect(s.makeupDb, 1.25);
    expect(s.delayed, isTrue);
    expect(s.delaySamples, 960);
    expect(s.shifts, 3);
    expect(s.shiftsForced, 1);
    final o = VoiceEngineStats.fromMap({'running': true});
    expect(o.delayed, isFalse);
    expect(o.delaySamples, 0);
    expect(o.makeupDb, 0);
  });

  test('beklemeden art arda aç/kapat (yarış): son istek kazanır, NS kapatılmaz', () async {
    final a = c.enable();
    final b = c.disable();
    final d = c.tick();
    await Future.wait([a, b, d]);
    expect(c.state.value, AiNoiseState.off);
    expect(applied.contains('true'), isFalse);
    expect(eng.running, isFalse);
  });

  test('aç -> kapat -> aç döngüsü temiz yeniden başlar', () async {
    await toActive();
    await c.disable();
    await toActive();
    expect(eng.log.where((l) => l.startsWith('start')).length, 2);
  });

  test('iz yeniden oluşturulunca (reassert) aktifken NS yeniden kapatılır', () async {
    await toActive();
    applied.clear();
    await c.reassert();
    expect(applied, ['true']);
    expect(c.state.value, AiNoiseState.active);
  });

  test('reassert başarısızsa geri dönüş', () async {
    await toActive();
    applyOk = false;
    await c.reassert();
    expect(c.state.value, AiNoiseState.fallback);
    expect(c.lastReason, 'apply_failed');
  });

  test('VoiceEngineStats.fromMap eksik/boş haritayı güvenle okur', () {
    expect(VoiceEngineStats.fromMap(null).running, isFalse);
    final s = VoiceEngineStats.fromMap({'running': true, 'framesIn': 5, 'avgUs': 12.5, 'autoDisabled': true});
    expect(s.framesIn, 5);
    expect(s.avgUs, 12.5);
    expect(s.autoDisabled, isTrue);
    expect(s.framesProcessed, 0);
  });

  test('RNNoise lisansı kayda girer ve COPYING ile birebir aynıdır', () async {
    registerTrliveVoiceLicenses();
    registerTrliveVoiceLicenses(); // ikinci çağrı çift kayıt yapmaz
    final entries = await LicenseRegistry.licenses.where((e) => e.packages.contains('RNNoise (trlive_voice)')).toList();
    expect(entries.length, 1);
    expect(rnnoiseLicenseText.trim(), File('native/rnnoise/COPYING').readAsStringSync().trim());
  });
}
