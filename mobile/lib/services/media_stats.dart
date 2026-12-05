import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' as lk;

/// RTC medya kalite gözlemi (getStats). **Yalnızca okuma / tanı amaçlı** — hiçbir
/// yayın, kodek ya da ağ ayarını değiştirmez; LiveKit'in iz başına 2 sn'de bir
/// yaydığı istatistik olaylarını dinler, özetler ve [snapshot] ile sunar.
///
/// Neden: "ses/görüntü neden takılıyor?" sorusunun nesnel yanıtı için canlı
/// ölçüm gerekiyordu. Bağlantı kalitesi olayı (zayıf/iyi) yalnızca kaba bir
/// işaret; burada gerçek bit hızı, RTT, titreme (jitter), paket kaybı %, kare
/// hızı (FPS), çözünürlük, kodek ve kalite kısıtı (bant genişliği / CPU) okunur.
///
/// Eklemeli ve geri alınabilir: odaya [attach] edilmezse hiçbir etkisi yoktur;
/// [detach]/[dispose] tüm dinleyicileri bırakır. Paket kaybı yüzdesi kümülatif
/// sayaçların **farkından** (son 2 sn penceresi) hesaplanır — anlık ve okunur.
class MediaStats {
  MediaStats();

  /// En güncel özet. Oda yokken / ölçüm gelmeden önce null.
  final ValueNotifier<MediaStatsSnapshot?> snapshot = ValueNotifier<MediaStatsSnapshot?>(null);

  lk.Room? _room;
  lk.EventsListener<lk.RoomEvent>? _roomListener;
  final Map<lk.Track, lk.EventsListener<lk.TrackEvent>> _trackListeners = {};

  _UpSample? _audioUp;
  _UpSample? _videoUp;
  final Map<lk.Track, _DownSample> _downByTrack = {};

  bool _disposed = false;

  /// Odaya bağlanır: yeni yayınlanan/abone olunan izlere dinleyici takar ve
  /// hâlihazırda var olan izleri tarar. İkinci kez çağrılırsa önce [detach] eder.
  void attach(lk.Room room) {
    if (_disposed) return;
    if (_room != null) detach();
    _room = room;
    final listener = room.createListener();
    listener.on<lk.LocalTrackPublishedEvent>((e) => _attachTrack(e.publication.track));
    listener.on<lk.LocalTrackUnpublishedEvent>((e) => _detachTrack(e.publication.track));
    listener.on<lk.TrackSubscribedEvent>((e) => _attachTrack(e.track));
    listener.on<lk.TrackUnsubscribedEvent>((e) => _detachTrack(e.track));
    _roomListener = listener;
    _scanExisting(room);
  }

  /// Odadan ayrılır: tüm iz dinleyicilerini ve oda dinleyicisini bırakır,
  /// biriken örnekleri temizler. Özet null'a çekilir.
  void detach() {
    for (final l in _trackListeners.values) {
      _safeDispose(l);
    }
    _trackListeners.clear();
    _downByTrack.clear();
    _audioUp = null;
    _videoUp = null;
    final rl = _roomListener;
    _roomListener = null;
    _safeDispose(rl);
    _room = null;
    if (!_disposed) snapshot.value = null;
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    detach();
    snapshot.dispose();
  }

  void _scanExisting(lk.Room room) {
    final local = room.localParticipant;
    if (local != null) {
      for (final pub in local.trackPublications.values) {
        _attachTrack(pub.track);
      }
    }
    for (final p in room.remoteParticipants.values) {
      for (final pub in p.trackPublications.values) {
        if (pub.subscribed) _attachTrack(pub.track);
      }
    }
  }

  void _attachTrack(lk.Track? track) {
    if (track == null || _disposed) return;
    if (_trackListeners.containsKey(track)) return;
    final l = track.createListener();
    if (track is lk.LocalAudioTrack) {
      l.on<lk.AudioSenderStatsEvent>((e) => _onAudioUp(e));
    } else if (track is lk.LocalVideoTrack) {
      l.on<lk.VideoSenderStatsEvent>((e) => _onVideoUp(e));
    } else if (track is lk.RemoteAudioTrack) {
      l.on<lk.AudioReceiverStatsEvent>((e) => _onAudioDown(track, e));
    } else if (track is lk.RemoteVideoTrack) {
      l.on<lk.VideoReceiverStatsEvent>((e) => _onVideoDown(track, e));
    } else {
      _safeDispose(l);
      return;
    }
    _trackListeners[track] = l;
  }

  void _detachTrack(lk.Track? track) {
    if (track == null) return;
    final l = _trackListeners.remove(track);
    if (l != null) _safeDispose(l);
    if (_downByTrack.remove(track) != null) _recompute();
  }

  // ---- Yükleme (kendi gönderdiğimiz) --------------------------------------

  void _onAudioUp(lk.AudioSenderStatsEvent e) {
    final s = e.stats;
    final loss = _lossPct(
      prev: _audioUp?._rawLost,
      prevBase: _audioUp?._rawSent,
      lost: s.packetsLost,
      base: s.packetsSent,
    );
    _audioUp = _UpSample(
      bitrate: e.currentBitrate,
      rttMs: _secToMs(s.roundTripTime),
      jitterMs: _secToMs(s.jitter),
      lossPct: loss ?? _audioUp?.lossPct,
      codec: _codec(s.mimeType),
      rawLost: s.packetsLost,
      rawSent: s.packetsSent,
      fps: _audioUp?.fps,
      width: _audioUp?.width,
      height: _audioUp?.height,
      limitation: _audioUp?.limitation,
    );
    _recompute();
  }

  void _onVideoUp(lk.VideoSenderStatsEvent e) {
    // Katmanlar (simulcast): bit hızı toplamı olayda hazır; çözünürlük/FPS için
    // en büyük (etkin) katman, paket kaybı için tüm katmanların toplamı.
    // Not: VideoSenderStats sınıf adı SDK barrel'ında dışa aktarılmadığından tip
    // yazılmaz; `top` olay alanından çıkarımla tutulur (VideoSenderStats?).
    num? lostSum, sentSum;
    String? limitation;
    final layers = e.stats.values;
    var top = layers.isEmpty ? null : layers.first;
    for (final v in layers) {
      if (v.packetsLost != null) lostSum = (lostSum ?? 0) + v.packetsLost!;
      if (v.packetsSent != null) sentSum = (sentSum ?? 0) + v.packetsSent!;
      if (v.qualityLimitationReason != null && v.qualityLimitationReason != 'none') {
        limitation = v.qualityLimitationReason;
      }
      if ((v.frameWidth ?? 0) > (top?.frameWidth ?? 0)) top = v;
    }
    final loss = _lossPct(
      prev: _videoUp?._rawLost,
      prevBase: _videoUp?._rawSent,
      lost: lostSum,
      base: sentSum,
    );
    _videoUp = _UpSample(
      bitrate: e.currentBitrate,
      rttMs: _secToMs(top?.roundTripTime),
      jitterMs: _secToMs(top?.jitter),
      lossPct: loss ?? _videoUp?.lossPct,
      codec: _codec(top?.mimeType),
      rawLost: lostSum,
      rawSent: sentSum,
      fps: top?.framesPerSecond,
      width: _int(top?.frameWidth),
      height: _int(top?.frameHeight),
      limitation: limitation ?? 'none',
    );
    _recompute();
  }

  // ---- İndirme (karşı taraflardan aldığımız) ------------------------------

  void _onAudioDown(lk.Track track, lk.AudioReceiverStatsEvent e) {
    final s = e.stats;
    final prev = _downByTrack[track];
    final loss = _lossPct(
      prev: prev?._rawLost,
      prevBase: prev?._rawRecvBase,
      lost: s.packetsLost,
      base: _sum(s.packetsReceived, s.packetsLost),
    );
    _downByTrack[track] = _DownSample(
      video: false,
      bitrate: e.currentBitrate,
      lossPct: loss ?? prev?.lossPct,
      fps: null,
      rawLost: s.packetsLost,
      rawRecvBase: _sum(s.packetsReceived, s.packetsLost),
    );
    _recompute();
  }

  void _onVideoDown(lk.Track track, lk.VideoReceiverStatsEvent e) {
    final s = e.stats;
    final prev = _downByTrack[track];
    final loss = _lossPct(
      prev: prev?._rawLost,
      prevBase: prev?._rawRecvBase,
      lost: s.packetsLost,
      base: _sum(s.packetsReceived, s.packetsLost),
    );
    _downByTrack[track] = _DownSample(
      video: true,
      bitrate: e.currentBitrate,
      lossPct: loss ?? prev?.lossPct,
      fps: s.framesPerSecond,
      rawLost: s.packetsLost,
      rawRecvBase: _sum(s.packetsReceived, s.packetsLost),
    );
    _recompute();
  }

  // ---- Özetleme ------------------------------------------------------------

  void _recompute() {
    if (_disposed) return;
    final a = _audioUp;
    final v = _videoUp;

    num? downBitrate;
    double? downLossMax;
    num? videoDownFps;
    var remoteCount = 0;
    for (final d in _downByTrack.values) {
      if (d.bitrate != null) downBitrate = (downBitrate ?? 0) + d.bitrate!;
      if (d.lossPct != null) downLossMax = (downLossMax == null) ? d.lossPct : (d.lossPct! > downLossMax ? d.lossPct : downLossMax);
      if (d.video && d.fps != null) videoDownFps = d.fps;
      remoteCount++;
    }

    snapshot.value = MediaStatsSnapshot(
      audioUpBitrate: a?.bitrate,
      audioUpRttMs: a?.rttMs,
      audioUpJitterMs: a?.jitterMs,
      audioUpLossPct: a?.lossPct,
      audioUpCodec: a?.codec,
      videoUpBitrate: v?.bitrate,
      videoUpLossPct: v?.lossPct,
      videoUpFps: v?.fps,
      videoUpWidth: v?.width,
      videoUpHeight: v?.height,
      videoUpCodec: v?.codec,
      videoUpLimitation: v?.limitation,
      downBitrate: downBitrate,
      downLossPct: downLossMax,
      videoDownFps: videoDownFps,
      remoteTrackCount: remoteCount,
      updatedAt: DateTime.now(),
    );
  }

  // ---- Yardımcılar ---------------------------------------------------------

  /// Kümülatif kayıp/temel sayaç farkından pencere kaybı yüzdesi. İlk ölçümde
  /// (önceki yok) null döner; temel artmadıysa 0 döner.
  static double? _lossPct({num? prev, num? prevBase, num? lost, num? base}) {
    if (prev == null || prevBase == null || lost == null || base == null) return null;
    final dLost = lost - prev;
    final dBase = base - prevBase;
    if (dBase <= 0) return (dLost > 0) ? 100.0 : 0.0;
    final pct = (dLost / dBase) * 100.0;
    if (pct.isNaN || pct < 0) return 0.0;
    return pct > 100.0 ? 100.0 : pct.toDouble();
  }

  static num? _sum(num? a, num? b) => (a == null && b == null) ? null : (a ?? 0) + (b ?? 0);
  static num? _secToMs(num? s) => s == null ? null : s * 1000;
  static int? _int(num? n) => n?.round();

  /// "audio/opus" → "opus", "video/VP8" → "VP8".
  static String? _codec(String? mime) {
    if (mime == null) return null;
    final i = mime.indexOf('/');
    return i >= 0 ? mime.substring(i + 1) : mime;
  }

  static void _safeDispose(Object? listener) {
    try {
      (listener as dynamic)?.dispose();
    } catch (_) {/* zaten bırakılmış */}
  }
}

class _UpSample {
  _UpSample({
    this.bitrate,
    this.rttMs,
    this.jitterMs,
    this.lossPct,
    this.codec,
    this.fps,
    this.width,
    this.height,
    this.limitation,
    num? rawLost,
    num? rawSent,
  })  : _rawLost = rawLost,
        _rawSent = rawSent;
  final num? bitrate;
  final num? rttMs;
  final num? jitterMs;
  final double? lossPct;
  final String? codec;
  final num? fps;
  final int? width;
  final int? height;
  final String? limitation;
  final num? _rawLost;
  final num? _rawSent;
}

class _DownSample {
  _DownSample({
    required this.video,
    this.bitrate,
    this.lossPct,
    this.fps,
    num? rawLost,
    num? rawRecvBase,
  })  : _rawLost = rawLost,
        _rawRecvBase = rawRecvBase;
  final bool video;
  final num? bitrate;
  final double? lossPct;
  final num? fps;
  final num? _rawLost;
  final num? _rawRecvBase;
}

/// Tek ölçüm özeti (yalnızca okuma). Bit hızları **bps**, gecikme/titreme **ms**.
@immutable
class MediaStatsSnapshot {
  const MediaStatsSnapshot({
    this.audioUpBitrate,
    this.audioUpRttMs,
    this.audioUpJitterMs,
    this.audioUpLossPct,
    this.audioUpCodec,
    this.videoUpBitrate,
    this.videoUpLossPct,
    this.videoUpFps,
    this.videoUpWidth,
    this.videoUpHeight,
    this.videoUpCodec,
    this.videoUpLimitation,
    this.downBitrate,
    this.downLossPct,
    this.videoDownFps,
    this.remoteTrackCount = 0,
    required this.updatedAt,
  });

  final num? audioUpBitrate;
  final num? audioUpRttMs;
  final num? audioUpJitterMs;
  final double? audioUpLossPct;
  final String? audioUpCodec;

  final num? videoUpBitrate;
  final double? videoUpLossPct;
  final num? videoUpFps;
  final int? videoUpWidth;
  final int? videoUpHeight;
  final String? videoUpCodec;
  final String? videoUpLimitation;

  final num? downBitrate;
  final double? downLossPct;
  final num? videoDownFps;
  final int? remoteTrackCount;

  final DateTime updatedAt;

  /// Kaba genel sağlık: yükleme paket kaybı ve (varsa) kalite kısıtına göre.
  MediaHealth get health {
    final loss = [audioUpLossPct, videoUpLossPct, downLossPct].whereType<double>();
    final worst = loss.isEmpty ? 0.0 : loss.reduce((a, b) => a > b ? a : b);
    final limited = videoUpLimitation != null && videoUpLimitation != 'none';
    if (worst >= 8 || (audioUpRttMs != null && audioUpRttMs! >= 400)) return MediaHealth.poor;
    if (worst >= 3 || limited || (audioUpRttMs != null && audioUpRttMs! >= 250)) return MediaHealth.fair;
    return MediaHealth.good;
  }

  String _kbps(num? bps) => bps == null ? '—' : '${(bps / 1000).round()} kbps';
  String _ms(num? v) => v == null ? '—' : '${v.round()} ms';
  String _pct(double? v) => v == null ? '—' : '${v.toStringAsFixed(1)}%';

  /// İnsan-okunur tek satırlık özet (tanı penceresi / kayıt için).
  String get summary {
    final up = StringBuffer('Yük ses ${_kbps(audioUpBitrate)} RTT ${_ms(audioUpRttMs)} kayıp ${_pct(audioUpLossPct)}');
    if (videoUpBitrate != null) {
      up.write(' · video ${_kbps(videoUpBitrate)}');
      if (videoUpWidth != null && videoUpHeight != null) up.write(' ${videoUpWidth}x$videoUpHeight');
      if (videoUpFps != null) up.write(' @${videoUpFps!.round()}fps');
      if (videoUpLimitation != null && videoUpLimitation != 'none') up.write(' [kısıt: $videoUpLimitation]');
    }
    final down = (remoteTrackCount ?? 0) > 0
        ? ' | İndir ${_kbps(downBitrate)} kayıp ${_pct(downLossPct)} ($remoteTrackCount iz)'
        : '';
    return '$up$down';
  }
}

enum MediaHealth { good, fair, poor }
