// ignore_for_file: experimental_member_use
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' show AudioProcessingException, AudioProcessingFailureReason;
import 'package:tr_live/services/denoiser.dart';

void main() {
  tearDown(() => Denoiser.applyError = null);

  test('kısa hata kodu: LiveKit işleme hatası, zaman aşımı, diğerleri en çok 32 karakter', () {
    expect(Denoiser.shortError(AudioProcessingException(AudioProcessingFailureReason.invalidCombination, 'x')),
        'invalidCombination');
    expect(Denoiser.shortError(AudioProcessingException(AudioProcessingFailureReason.platformUnavailable, '')),
        'platformUnavailable');
    expect(Denoiser.shortError(TimeoutException('t')), 'timeout');
    expect(Denoiser.shortError(Exception('a' * 100)).length, 32);
  });

  test('tanı kodu yalnız yedek durumlarında gösterilir', () {
    Denoiser.applyError = 'invalidCombination+restart';
    expect(Denoiser.statusCode(NsStatus.aiActive), isNull);
    expect(Denoiser.statusCode(NsStatus.aiStarting), isNull);
    expect(Denoiser.statusCode(NsStatus.off), isNull);
    expect(Denoiser.statusCode(NsStatus.webRtcFallback), 'invalidCombination+restart');
    expect(Denoiser.statusCode(NsStatus.devicePerformance), 'invalidCombination+restart');
  });

  test('kod yoksa satıra bir şey eklenmez; uzun kod 60 karakterde kesilir', () {
    Denoiser.applyError = null;
    expect(Denoiser.statusCode(NsStatus.webRtcFallback), isNull);
    Denoiser.applyError = 'x' * 100;
    expect(Denoiser.statusCode(NsStatus.webRtcFallback)!.length, 60);
  });
}
