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
//
// Sonuçlar logcat'e "TRLIVE_PROBE" önekli tek satırlar olarak yazılır; CI bunları okur. Ses kaydedilmez/gönderilmez:
// oda yerel bir LiveKit geliştirme sunucusudur ve başka katılımcı yoktur.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:trlive_voice/trlive_voice.dart';

// LiveKit'in ses işleme durumu API'si @experimental (2.14.0); sonda yalnız okuma için kullanır.
// ignore_for_file: experimental_member_use

const _url = String.fromEnvironment('LK_URL');
const _token = String.fromEnvironment('LK_TOKEN');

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
    _log('start', {'url': _url, 'tokenLen': _token.length});
    _log('available_before_connect', await ch.invokeMethod<dynamic>('available'));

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
    await room.connect(_url, _token);
    _log('connected', room.connectionState.name);
    _log('available_after_connect', await ch.invokeMethod<dynamic>('available'));

    // 1) Motor kancaya GEÇİRGEN takılır; mikrofon henüz yayınlanmadı.
    final st = await eng.start(model: 'default', enabled: false);
    _log('start_passthrough', {'ok': st.ok, 'reason': st.reason});
    _check(st.ok, 'motor kancaya takıldı (SHA-256 + selftest geçti)');
    await Future<void>.delayed(const Duration(seconds: 2));
    final s0 = await eng.stats();
    _log('stats_before_mic', _stats(s0));

    final lp = room.localParticipant!;
    await lp.setMicrophoneEnabled(true);
    await Future<void>.delayed(const Duration(seconds: 3));
    final s1 = await eng.stats();
    _log('stats_after_mic', _stats(s1));
    _check(s1.framesIn > s0.framesIn + 100, 'LiveKit mikrofonu yayınlanınca kancaya çerçeve geliyor (aynı WebRTC motoru)');
    _check(s1.framesBadFormat == 0, 'kanca biçimi destekleniyor (mono, 48/32/16 kHz)');
    final ap0 = await _apState('baseline');
    await eng.stop();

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
    await ctl.enable();
    await _waitState(ctl, {AiNoiseState.active, AiNoiseState.fallback}, const Duration(seconds: 20));
    _log('state_enable', {'state': ctl.state.value.name, 'reason': ctl.lastReason});
    _check(ctl.state.value == AiNoiseState.active, 'denetleyici aktif oldu');
    final ap1 = await _apState('ai_on');
    _check(!_nsOn(ap1), 'RNNoise açıkken WebRTC NS kapalı (yazılım + donanım)');
    _check(_aecEffective(ap1) == _aecEffective(ap0), 'AEC değişmedi');
    _check(_agcEffective(ap1) == _agcEffective(ap0), 'AGC değişmedi');

    // 3) 20 s süre ölçümü (emülatör).
    final a = await eng.stats();
    await Future<void>.delayed(const Duration(seconds: 20));
    final b = await eng.stats();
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

    // 4) Mikrofon kapat / aç (iz yeniden başlayabilir): durum korunmalı, NS ikinci kez açılmamalı.
    await lp.setMicrophoneEnabled(false);
    await Future<void>.delayed(const Duration(seconds: 2));
    await lp.setMicrophoneEnabled(true, audioCaptureOptions: const lk.AudioCaptureOptions(
      echoCancellation: true,
      autoGainControl: true,
      highPassFilter: true,
      noiseSuppression: false,
    ));
    await ctl.reassert();
    await Future<void>.delayed(const Duration(seconds: 3));
    _log('state_mic_toggle', {'state': ctl.state.value.name, 'reason': ctl.lastReason});
    final ap2 = await _apState('mic_toggle');
    _check(ctl.state.value == AiNoiseState.active && !_nsOn(ap2), 'mikrofon kapat/aç sonrası RNNoise aktif, NS kapalı');

    // 5) Aç/kapat döngüsü.
    var cycles = 0;
    for (var i = 0; i < 5; i++) {
      await ctl.disable();
      final off = await _apState('cycle${i}_off');
      await ctl.enable();
      await _waitState(ctl, {AiNoiseState.active, AiNoiseState.fallback}, const Duration(seconds: 15));
      final on = await _apState('cycle${i}_on');
      if (_nsOn(off) && !_nsOn(on) && ctl.state.value == AiNoiseState.active) cycles++;
    }
    _check(cycles == 5, '5 aç/kapat döngüsünün hepsinde NS doğru geçti ($cycles/5)');

    // 6) Kapatma: NS geri gelmeli.
    await ctl.disable();
    final ap3 = await _apState('ai_off');
    _check(_nsOn(ap3) == _nsOn(ap0), 'kapatınca NS ilk hâline döndü');
    await ctl.dispose();

    // 7) Süre bütçesi aşımı → otomatik geri dönüş, NS geri.
    final slow = AiNoiseController(platform: eng, applyProcessing: apply, budgetUs: 1, overrunLimit: 3);
    await slow.enable();
    await _waitState(slow, {AiNoiseState.fallback}, const Duration(seconds: 20));
    _log('state_deadline', {'state': slow.state.value.name, 'reason': slow.lastReason});
    final ap4 = await _apState('after_deadline');
    _check(slow.state.value == AiNoiseState.fallback && slow.lastReason == 'deadline', 'bütçe aşımında geri dönüş');
    _check(_nsOn(ap4) == _nsOn(ap0), 'geri dönüşte NS geri açıldı');
    _check(!slow.webRtcNsReplaced, 'geri dönüşte iki NS de kapalı kalmadı');
    final s9 = await eng.stats();
    _check(!s9.running, 'geri dönüşte motor kancadan çıkarıldı');
    await slow.dispose();
  } catch (e, st) {
    _failures.add('istisna: $e');
    _log('exception', '$e\n$st');
  } finally {
    try {
      await eng.stop();
      await room?.disconnect();
    } catch (_) {}
    _log('done', {'result': _failures.isEmpty ? 'PASS' : 'FAIL', 'failures': _failures});
  }
}
