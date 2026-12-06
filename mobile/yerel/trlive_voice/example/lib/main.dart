// trlive_voice entegrasyon sondası (yalnız CI / emülatör).
//
// Amaç: uygulamadaki gerçek yolu (LiveKit odası → flutter_webrtc → WebRTC APM → capturePostProcessing kancası) uçtan
// uca çalıştırıp şunları KANITLAMAK ve ölçmek:
//   1. Kanca, LiveKit mikrofonu yayınlanınca çağrılıyor (yayından önce çerçeve yok, sonra var) → aynı WebRTC motoru.
//   2. Kancanın gördüğü biçim (örnekleme hızı, kanal sayısı).
//   3. RNNoise açılınca WebRTC NS'nin gerçekten kapandığı, AEC/AGC'nin değişmediği (LiveKit getAudioProcessingState).
//   4. Kapatınca NS'nin geri geldiği; aç/kapat döngüsü; mikrofon kapat/aç.
//   5. Süre bütçesi aşımında otomatik geri dönüş ve NS'nin geri açılması.
//   6. Çerçeve başına işlem süresi (EMÜLATÖR değeridir; telefon performansı yerine geçmez).
//   7. (isteğe bağlı) PROBE_RATE=48000: WebRTC ses aygıtı 48 kHz'e zorlanır; kancanın 48 kHz / 480 örnek yolu doğrulanır.
//   8. (isteğe bağlı) PROBE_BASELINE_SEC: RNNoise KAPALI temel faz (cihaz kiti CPU/pil karşılaştırması için).
//   9. (isteğe bağlı) PROBE_SOAK_SEC: uzun süreli oda — her 10 s'de RSS bellek, çerçeve, aşım, durum günlüğe yazılır.
//
// Sonuçlar logcat'e "TRLIVE_PROBE" önekli tek satırlar olarak yazılır; CI bunları okur. Ses kaydedilmez/gönderilmez:
// oda yerel bir LiveKit geliştirme sunucusudur ve başka katılımcı yoktur.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:trlive_voice/trlive_voice.dart';

// LiveKit'in ses işleme durumu API'si @experimental (2.14.0); sonda yalnız okuma için kullanır.
// ignore_for_file: experimental_member_use

const _url = String.fromEnvironment('LK_URL');
const _token = String.fromEnvironment('LK_TOKEN');
const _rate = int.fromEnvironment('PROBE_RATE');
const _baselineSec = int.fromEnvironment('PROBE_BASELINE_SEC');
const _soakSec = int.fromEnvironment('PROBE_SOAK_SEC');

/// Süreç bellek kullanımı (VmRSS, kB); okunamazsa -1.
int _rssKb() {
  try {
    final m = RegExp(r'VmRSS:\s+(\d+)').firstMatch(File('/proc/self/status').readAsStringSync());
    return m == null ? -1 : int.parse(m.group(1)!);
  } catch (_) {
    return -1;
  }
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const Directionality(textDirection: TextDirection.ltr, child: Center(child: Text('trlive_voice probe'))));
  unawaited(_run());
}

void _log(String key, Object? value) {
  // ignore: avoid_print
  print('TRLIVE_PROBE $key ${jsonEncode(value)}');
}

final List<String> _failures = [];

/// Her bekleyiş adı ile günlüğe yazılır ve zaman aşımıyla sınırlanır: sonda hiçbir adımda takılı kalmaz, takılırsa
/// hangi adımda takıldığı görünür.
Future<T?> _step<T>(String name, Future<T> Function() f, {int sec = 15}) async {
  _log('step', name);
  try {
    return await f().timeout(Duration(seconds: sec));
  } on TimeoutException {
    _log('timeout', name);
    _failures.add('zaman aşımı: $name');
    return null;
  }
}

void _check(bool ok, String what) {
  _log('check', {'ok': ok, 'what': what});
  if (!ok) _failures.add(what);
}

Map<String, Object?> _stats(VoiceEngineStats s) => {
      'running': s.running,
      'model': s.model,
      'sampleRate': s.sampleRate,
      'channels': s.channels,
      'framesIn': s.framesIn,
      'framesProcessed': s.framesProcessed,
      'framesBypassed': s.framesBypassed,
      'framesBadFormat': s.framesBadFormat,
      'nonFiniteFixed': s.nonFiniteFixed,
      'overruns': s.overruns,
      'avgUs': s.avgUs,
      'maxUs': s.maxUs,
      'enabled': s.enabled,
      'active': s.active,
      'autoDisabled': s.autoDisabled,
    };

Map<String, Object?> _comp(lk.AudioProcessingComponentState c) => {
      'requested': c.requested?.enabled,
      'effective': c.effective.value,
      'sw': c.isSoftwareActive,
      'hw': c.isPlatformActive,
      'hwAvailable': c.isPlatformAvailable,
    };

/// LiveKit'in motor genelindeki APM durumu (NS / AEC / AGC gerçekten ne durumda).
Future<Map<String, Object?>?> _apState(String tag) async {
  try {
    final s = await lk.AudioManager.instance.getAudioProcessingState();
    if (s == null) {
      _log('ap_$tag', null);
      return null;
    }
    final m = {
      'apm': s.hasAudioProcessingModule,
      'ns': _comp(s.noiseSuppression),
      'aec': _comp(s.echoCancellation),
      'agc': _comp(s.autoGainControl),
      'hpf': _comp(s.highPassFilter),
    };
    _log('ap_$tag', m);
    return m;
  } catch (e) {
    _log('ap_$tag', 'error: $e');
    return null;
  }
}

bool _nsOn(Map<String, Object?>? ap) {
  final ns = ap?['ns'] as Map<String, Object?>?;
  return ns != null && (ns['sw'] == true || ns['hw'] == true);
}

String? _aecEffective(Map<String, Object?>? ap) => (ap?['aec'] as Map<String, Object?>?)?['effective'] as String?;
String? _agcEffective(Map<String, Object?>? ap) => (ap?['agc'] as Map<String, Object?>?)?['effective'] as String?;

/// Uzun süreli oda: RNNoise açık, her 10 s'de bellek + motor istatistikleri. Sonunda bellek artışı, aşım oranı ve durum
/// denetlenir. Ses kaydedilmez.
Future<void> _soak(MethodChannelVoiceEngine eng, AiNoiseController ctl) async {
  _log('phase', {'name': 'soak_start', 'rssKb': _rssKb()});
  final start = (await _step('soak_stats0', eng.stats))!;
  final t0 = DateTime.now();
  var rssWarm = -1;
  var maxRss = 0;
  VoiceEngineStats last = start;
  for (var t = 10; t <= _soakSec; t += 10) {
    await Future<void>.delayed(const Duration(seconds: 10));
    final s = await _step('soak_stats', eng.stats);
    if (s == null) break;
    last = s;
    final rss = _rssKb();
    if (t == 60 || (rssWarm < 0 && t >= _soakSec)) rssWarm = rss; // ilk dakika ısınma sayılır
    if (rss > maxRss) maxRss = rss;
    _log('soak', {
      't': DateTime.now().difference(t0).inSeconds,
      'rssKb': rss,
      'state': ctl.state.value.name,
      'reason': ctl.lastReason,
      'sampleRate': s.sampleRate,
      'framesIn': s.framesIn - start.framesIn,
      'processed': s.framesProcessed - start.framesProcessed,
      'badFormat': s.framesBadFormat - start.framesBadFormat,
      'overruns': s.overruns - start.overruns,
      'avgUs': s.avgUs,
      'maxUs': s.maxUs,
    });
    // Geri dönüşte de döngü sürer: cihaz kitinin ses yolu adımları (hoparlör/kulaklık/Bluetooth) durumu izlemeye devam eder.
  }
  final rssEnd = _rssKb();
  _log('phase', {'name': 'soak_end', 'rssKb': rssEnd});
  final dIn = last.framesIn - start.framesIn;
  final dProc = last.framesProcessed - start.framesProcessed;
  final dOver = last.overruns - start.overruns;
  final growthMb = rssWarm > 0 && rssEnd > 0 ? (rssEnd - rssWarm) / 1024 : 0.0;
  _log('soak_summary', {
    'sec': DateTime.now().difference(t0).inSeconds,
    'framesIn': dIn,
    'processed': dProc,
    'overruns': dOver,
    'nonFinite': last.nonFiniteFixed - start.nonFiniteFixed,
    'rssWarmKb': rssWarm,
    'rssEndKb': rssEnd,
    'rssMaxKb': maxRss,
    'growthMb': growthMb,
  });
  _check(ctl.state.value == AiNoiseState.active, 'uzun süreli odada RNNoise aktif kaldı (${ctl.state.value.name} ${ctl.lastReason ?? ''})');
  _check(dIn > 0 && dProc >= dIn * 0.95, 'uzun süreli odada çerçevelerin >=%95\'i işlendi ($dProc/$dIn)');
  _check(dIn > 0 && dOver <= dIn * 0.01, 'uzun süreli odada süre aşımı <= %1 ($dOver/$dIn)');
  _check(growthMb < 30, 'uzun süreli odada bellek artışı < 30 MB (${growthMb.toStringAsFixed(1)} MB; emülatörde JIT/GC payı dahil)');
}

Future<void> _waitState(AiNoiseController c, Set<AiNoiseState> want, Duration max) async {
  final end = DateTime.now().add(max);
  while (!want.contains(c.state.value) && DateTime.now().isBefore(end)) {
    await Future<void>.delayed(const Duration(milliseconds: 200));
  }
}

Future<void> _run() async {
  const ch = MethodChannel('trlive/voice');
  final eng = MethodChannelVoiceEngine();
  lk.Room? room;
  try {
    _log('start', {'url': _url, 'tokenLen': _token.length, 'rate': _rate, 'baselineSec': _baselineSec, 'soakSec': _soakSec});
    if (_rate > 0) {
      // WebRTC ses aygıtı oluşturulmadan ÖNCE (ilk WebRTC çağrısından önce) yapılmalı.
      await _step('webrtc_init_rate', () => rtc.WebRTC.initialize(options: {'audioSampleRate': _rate}));
    }
    _log('available_before_connect', await _step<dynamic>('available0', () => ch.invokeMethod<dynamic>('available')));

    room = lk.Room(
      roomOptions: const lk.RoomOptions(
        defaultAudioCaptureOptions: lk.AudioCaptureOptions(
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
          highPassFilter: true,
        ),
      ),
    );
    await _step('connect', () => room!.connect(_url, _token), sec: 30);
    _log('connected', room.connectionState.name);
    _log('available_after_connect', await _step<dynamic>('available1', () => ch.invokeMethod<dynamic>('available')));

    // 1) Motor kancaya GEÇİRGEN takılır; mikrofon henüz yayınlanmadı.
    final st = await _step('start_passthrough', () => eng.start(model: 'default', enabled: false));
    _log('start_passthrough', {'ok': st?.ok, 'reason': st?.reason});
    _check(st?.ok == true, 'motor kancaya takıldı (SHA-256 + selftest geçti)');
    await Future<void>.delayed(const Duration(seconds: 2));
    final s0 = (await _step('stats0', eng.stats))!;
    _log('stats_before_mic', _stats(s0));

    final lp = room.localParticipant!;
    await _step('mic_on', () => lp.setMicrophoneEnabled(true));
    await Future<void>.delayed(const Duration(seconds: 3));
    final s1 = (await _step('stats1', eng.stats))!;
    _log('stats_after_mic', _stats(s1));
    _check(s1.framesIn > s0.framesIn + 100, 'LiveKit mikrofonu yayınlanınca kancaya çerçeve geliyor (aynı WebRTC motoru)');
    _check(s1.framesBadFormat == 0, 'kanca biçimi destekleniyor (mono, 48/32/16 kHz)');
    if (_rate == 48000) {
      _check(s1.sampleRate == 48000 && s1.channels == 1, '48 kHz zorlandı: kanca 48 kHz mono görüyor (${s1.sampleRate} Hz)');
    }
    final ap0 = await _step('ap_baseline', () => _apState('baseline'));
    if (_baselineSec > 0) {
      // Cihaz kiti: RNNoise kapalı (motor geçirgen) temel ölçüm fazı.
      _log('phase', {'name': 'baseline_start', 'rssKb': _rssKb()});
      await Future<void>.delayed(const Duration(seconds: _baselineSec));
      _log('phase', {'name': 'baseline_end', 'rssKb': _rssKb()});
    }
    await _step('stop_passthrough', eng.stop);

    final pub = lp.audioTrackPublications.firstWhere((p) => p.source == lk.TrackSource.microphone);
    final track = pub.track!;
    Future<bool> apply(bool aiActive) async {
      try {
            await track.setAudioProcessingOptions(const lk.AudioCaptureOptions(
          echoCancellation: true,
          autoGainControl: true,
          highPassFilter: true,
        ).copyWith(noiseSuppression: !aiActive).processing);
        return true;
      } catch (e) {
        _log('apply_error', '$e');
        return false;
      }
    }

    // 2) Uygulamadaki denetleyici yolu: doğrula → NS kapat → RNNoise aç.
    final ctl = AiNoiseController(platform: eng, applyProcessing: apply);
    await _step('ctl_enable', ctl.enable);
    await _step('wait_active', () => _waitState(ctl, {AiNoiseState.active, AiNoiseState.fallback}, const Duration(seconds: 20)), sec: 25);
    _log('state_enable', {'state': ctl.state.value.name, 'reason': ctl.lastReason});
    _check(ctl.state.value == AiNoiseState.active, 'denetleyici aktif oldu');
    final ap1 = await _step('ap_ai_on', () => _apState('ai_on'));
    _check(!_nsOn(ap1), 'RNNoise açıkken WebRTC NS kapalı (yazılım + donanım)');
    _check(_aecEffective(ap1) == _aecEffective(ap0), 'AEC değişmedi');
    _check(_agcEffective(ap1) == _agcEffective(ap0), 'AGC değişmedi');

    // 3) 20 s süre ölçümü (emülatör).
    final a = (await _step('stats_a', eng.stats))!;
    await Future<void>.delayed(const Duration(seconds: 20));
    final b = (await _step('stats_b', eng.stats))!;
    _log('stats_20s', _stats(b));
    _log('perf_emulator', {
      'frames': b.framesIn - a.framesIn,
      'processed': b.framesProcessed - a.framesProcessed,
      'avgUs': b.avgUs,
      'maxUs': b.maxUs,
      'overruns': b.overruns,
      'nonFinite': b.nonFiniteFixed,
    });
    _check(b.framesProcessed - a.framesProcessed >= (b.framesIn - a.framesIn) * 0.95, 'çerçevelerin >=%95\'i işlendi');
    _check(ctl.state.value == AiNoiseState.active, '20 s sonra hâlâ aktif (geri dönüş yok)');
    if (_rate == 48000) {
      _check(b.sampleRate == 48000 && b.framesProcessed > a.framesProcessed, '48 kHz yolunda RNNoise çerçeve işliyor (480 örnek, yeniden örnekleme yok)');
    }

    // 3b) Uzun süreli oda (isteğe bağlı).
    if (_soakSec > 0) await _soak(eng, ctl);

    // 4) Mikrofon kapat / aç (iz yeniden başlayabilir): durum korunmalı, NS ikinci kez açılmamalı.
    await _step('mic_off', () => lp.setMicrophoneEnabled(false));
    await Future<void>.delayed(const Duration(seconds: 2));
    await _step('mic_on2', () => lp.setMicrophoneEnabled(true, audioCaptureOptions: const lk.AudioCaptureOptions(
      echoCancellation: true,
      autoGainControl: true,
      highPassFilter: true,
      noiseSuppression: false,
    )));
    await _step('reassert', ctl.reassert);
    await Future<void>.delayed(const Duration(seconds: 3));
    _log('state_mic_toggle', {'state': ctl.state.value.name, 'reason': ctl.lastReason});
    final ap2 = await _step('ap_mic_toggle', () => _apState('mic_toggle'));
    _check(ctl.state.value == AiNoiseState.active && !_nsOn(ap2), 'mikrofon kapat/aç sonrası RNNoise aktif, NS kapalı');

    // 5) Aç/kapat döngüsü.
    var cycles = 0;
    for (var i = 0; i < 5; i++) {
      await _step('cycle${i}_disable', ctl.disable);
      final off = await _step('cycle${i}_ap_off', () => _apState('cycle${i}_off'));
      await _step('cycle${i}_enable', ctl.enable);
      await _step('cycle${i}_wait', () => _waitState(ctl, {AiNoiseState.active, AiNoiseState.fallback}, const Duration(seconds: 15)), sec: 20);
      final on = await _step('cycle${i}_ap_on', () => _apState('cycle${i}_on'));
      if (_nsOn(off) && !_nsOn(on) && ctl.state.value == AiNoiseState.active) cycles++;
    }
    _check(cycles == 5, '5 aç/kapat döngüsünün hepsinde NS doğru geçti ($cycles/5)');

    // 6) Kapatma: NS geri gelmeli.
    await _step('disable', ctl.disable);
    final ap3 = await _step('ap_ai_off', () => _apState('ai_off'));
    _check(_nsOn(ap3) == _nsOn(ap0), 'kapatınca NS ilk hâline döndü');
    await _step('dispose', ctl.dispose);

    // 7) Süre bütçesi aşımı → otomatik geri dönüş, NS geri.
    final slow = AiNoiseController(platform: eng, applyProcessing: apply, budgetUs: 1, overrunLimit: 3);
    await _step('slow_enable', slow.enable);
    await _step('slow_wait', () => _waitState(slow, {AiNoiseState.fallback}, const Duration(seconds: 20)), sec: 25);
    _log('state_deadline', {'state': slow.state.value.name, 'reason': slow.lastReason});
    final ap4 = await _step('ap_after_deadline', () => _apState('after_deadline'));
    _check(slow.state.value == AiNoiseState.fallback && slow.lastReason == 'deadline', 'bütçe aşımında geri dönüş');
    _check(_nsOn(ap4) == _nsOn(ap0), 'geri dönüşte NS geri açıldı');
    _check(!slow.webRtcNsReplaced, 'geri dönüşte iki NS de kapalı kalmadı');
    final s9 = await _step('stats9', eng.stats);
    _check(s9 != null && !s9.running, 'geri dönüşte motor kancadan çıkarıldı');
    await _step('slow_dispose', slow.dispose);
  } catch (e, st) {
    _failures.add('istisna: $e');
    _log('exception', '$e\n$st');
  } finally {
    try {
      await _step('final_stop', eng.stop);
      await _step('disconnect', () => room?.disconnect() ?? Future<void>.value());
    } catch (_) {}
    _log('done', {'result': _failures.isEmpty ? 'PASS' : 'FAIL', 'failures': _failures});
  }
}
