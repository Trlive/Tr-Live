import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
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
///
/// Doğruluk notu (livekit_client 2.14.0 kaynağıyla doğrulandı): SDK yerel SES izi için RTT / kayıp / titremeyi
/// `outbound-rtp` raporundan okur; WebRTC'de bu alanlar orada yoktur (karşı tarafın RTCP raporu `remote-inbound-rtp`'dedir),
/// bu yüzden yalnız sesli odalarda yükleme RTT/kayıp/titreme hep boş kalıyordu. Video için SDK doğru rapora bakar.
/// Burada ses için `remote-inbound-rtp` iki SDK ölçümünde bir (~4 sn) ayrıca okunur: tek iz, tek ek getStats.
///
/// Kayıt: oturum boyunca özet tutulur ([session]); oda kapanınca oturumda sorun olduysa (zayıf ölçüm, yeniden bağlanma,
/// ses kesilmesi) [report] ile tek satırlık sayısal özet verilir (uygulama bunu mevcut hata kaydına yazar). Ses içeriği,
/// konuşma ya da kişisel veri yoktur.
class MediaStats {
  MediaStats({this.report});

  /// Sorunlu oturumun sayısal özeti (oda kapanınca, en çok bir kez). Null = kaydedilmez.
  final void Function(String summary)? report;

  /// Bu oturumun birikmiş özeti (oda değişince sıfırlanır).
  MediaSession get session => _session;
  MediaSession _session = MediaSession();

  /// En güncel özet. Oda yokken / ölçüm gelmeden önce null.
  final ValueNotifier<MediaStatsSnapshot?> snapshot = ValueNotifier<MediaStatsSnapshot?>(null);

  lk.Room? _room;
  lk.EventsListener<lk.RoomEvent>? _roomListener;
  final Map<lk.Track, lk.EventsListener<lk.TrackEvent>> _trackListeners = {};

  _UpSample? _audioUp;
  _UpSample? _videoUp;
  final Map<lk.Track, _DownSample> _downByTrack = {};

  // Yükleme ses: remote-inbound-rtp (SDK'nın okumadığı) — iki SDK olayında bir okunur.
  int _audioUpTick = 0;
  bool _audioUpBusy = false;
  RemoteInboundAudio? _remoteIn;
  RemoteInboundAudio? _remoteInBase;
  double? _remoteInLossPct;

  // Bağlantı durumu
  String? _quality;
  bool _reconnecting = false;

  bool _disposed = false;

  /// Odaya bağlanır: yeni yayınlanan/abone olunan izlere dinleyici takar ve
  /// hâlihazırda var olan izleri tarar. İkinci kez çağrılırsa önce [detach] eder.
  void attach(lk.Room room) {
    if (_disposed) return;
    if (_room != null) detach();
    _room = room;
    _session = MediaSession();
    _quality = null;
    _reconnecting = false;
    final listener = room.createListener();
    listener.on<lk.RoomReconnectingEvent>((_) => _onReconnecting(full: true));
    listener.on<lk.RoomResumingEvent>((_) => _onReconnecting(full: false));
    listener.on<lk.RoomReconnectedEvent>((_) => _onReconnected()); // SDK her iki yol için de bunu yayar
    listener.on<lk.ParticipantConnectionQualityUpdatedEvent>((e) {
      if (e.participant is! lk.LocalParticipant) return;
      _quality = e.connectionQuality.name;
      _recompute();
    });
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
    if (_room != null) _reportSession();
    for (final l in _trackListeners.values) {
      _safeDispose(l);
    }
    _trackListeners.clear();
    _downByTrack.clear();
    _audioUp = null;
    _videoUp = null;
    _remoteIn = null;
    _remoteInBase = null;
    _remoteInLossPct = null;
    _audioUpTick = 0;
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
      l.on<lk.AudioSenderStatsEvent>((e) => _onAudioUp(e, track));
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

  void _onAudioUp(lk.AudioSenderStatsEvent e, lk.LocalAudioTrack track) {
    if ((++_audioUpTick).isOdd && !_audioUpBusy) unawaited(_sampleRemoteInbound(track));
    final s = e.stats;
    final loss = _lossPct(
      prev: _audioUp?._rawLost,
      prevBase: _audioUp?._rawSent,
      lost: s.packetsLost,
      base: s.packetsSent,
    );
    final ri = _remoteIn;
    final keepA = keepLossBase(_audioUp?._rawSent, s.packetsSent);
    _audioUp = _UpSample(
      bitrate: e.currentBitrate,
      rttMs: _secToMs(s.roundTripTime) ?? _secToMs(ri?.roundTripTime),
      jitterMs: _secToMs(s.jitter) ?? _secToMs(ri?.jitter),
      lossPct: loss ?? _remoteInLossPct ?? _audioUp?.lossPct,
      codec: _codec(s.mimeType),
      rawLost: keepA ? _audioUp!._rawLost : s.packetsLost,
      rawSent: keepA ? _audioUp!._rawSent : s.packetsSent,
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
    final keepV = keepLossBase(_videoUp?._rawSent, sentSum);
    _videoUp = _UpSample(
      bitrate: e.currentBitrate,
      rttMs: _secToMs(top?.roundTripTime),
      jitterMs: _secToMs(top?.jitter),
      lossPct: loss ?? _videoUp?.lossPct,
      codec: _codec(top?.mimeType),
      rawLost: keepV ? _videoUp!._rawLost : lostSum,
      rawSent: keepV ? _videoUp!._rawSent : sentSum,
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
    final conceal = concealPct(
      prevConcealed: prev?._rawConcealed,
      prevSilent: prev?._rawSilentConcealed,
      prevDurationSec: prev?._rawDuration,
      concealed: s.concealedSamples,
      silent: s.silentConcealedSamples,
      durationSec: s.totalSamplesDuration,
    );
    final keepD = keepLossBase(prev?._rawRecvBase, _sum(s.packetsReceived, s.packetsLost));
    _downByTrack[track] = _DownSample(
      video: false,
      bitrate: e.currentBitrate,
      lossPct: loss ?? prev?.lossPct,
      fps: null,
      jitterMs: _secToMs(s.jitter),
      concealPct: conceal ?? prev?.concealPct,
      rawLost: keepD ? prev!._rawLost : s.packetsLost,
      rawRecvBase: keepD ? prev!._rawRecvBase : _sum(s.packetsReceived, s.packetsLost),
      rawConcealed: s.concealedSamples,
      rawSilentConcealed: s.silentConcealedSamples,
      rawDuration: s.totalSamplesDuration,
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
    final keepDV = keepLossBase(prev?._rawRecvBase, _sum(s.packetsReceived, s.packetsLost));
    _downByTrack[track] = _DownSample(
      video: true,
      bitrate: e.currentBitrate,
      lossPct: loss ?? prev?.lossPct,
      fps: s.framesPerSecond,
      rawLost: keepDV ? prev!._rawLost : s.packetsLost,
      rawRecvBase: keepDV ? prev!._rawRecvBase : _sum(s.packetsReceived, s.packetsLost),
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
    num? downJitterMax;
    double? concealMax;
    var remoteCount = 0;
    for (final d in _downByTrack.values) {
      if (d.jitterMs != null && (downJitterMax == null || d.jitterMs! > downJitterMax)) downJitterMax = d.jitterMs;
      if (d.concealPct != null && (concealMax == null || d.concealPct! > concealMax)) concealMax = d.concealPct;
      if (d.bitrate != null) downBitrate = (downBitrate ?? 0) + d.bitrate!;
      if (d.lossPct != null) downLossMax = (downLossMax == null) ? d.lossPct : (d.lossPct! > downLossMax ? d.lossPct : downLossMax);
      if (d.video && d.fps != null) videoDownFps = d.fps;
      remoteCount++;
    }

    final snap = MediaStatsSnapshot(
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
      downJitterMs: downJitterMax,
      audioDownConcealPct: concealMax,
      remoteTrackCount: remoteCount,
      connectionQuality: _quality,
      reconnecting: _reconnecting,
      reconnects: _session.reconnects,
      updatedAt: DateTime.now(),
    );
    snapshot.value = snap;
    _session.add(snap);
  }

  // ---- Bağlantı durumu -----------------------------------------------------

  void _onReconnecting({required bool full}) {
    if (_disposed || _reconnecting) return;
    _reconnecting = true;
    if (full) {
      _session.reconnects++;
    } else {
      _session.resumes++;
    }
    _recompute();
  }

  void _onReconnected() {
    if (_disposed || !_reconnecting) return;
    _reconnecting = false;
    _recompute();
  }

  // ---- Yükleme ses: remote-inbound-rtp --------------------------------------

  Future<void> _sampleRemoteInbound(lk.LocalAudioTrack track) async {
    final sender = track.sender;
    if (sender == null) return;
    _audioUpBusy = true;
    try {
      final reports = await sender.getStats();
      if (_disposed || !_trackListeners.containsKey(track)) return;
      final cur = RemoteInboundAudio.parse(reports);
      if (cur == null) return;
      final pct = cur.lossPctSince(_remoteInBase);
      _remoteInLossPct = pct ?? _remoteInLossPct;
      // Kayıp tabanı: az paketli pencerede korunur (pencere uzar); sayaç geri gittiyse yeni taban. RTT/titreme için
      // son ölçüm (_remoteIn) her zaman güncellenir.
      if (pct != null || _remoteInBase == null || !keepLossBase(_remoteInBase!.packetsSent, cur.packetsSent)) _remoteInBase = cur;
      _remoteIn = cur;
    } catch (_) {
      // İz o anda kapandı / bağlantı yenileniyor: bir sonraki ölçüm denenir.
    } finally {
      _audioUpBusy = false;
    }
  }

  // ---- Oturum kaydı ------------------------------------------------------

  void _reportSession() {
    final r = report;
    final s = _session;
    if (r == null || !s.troubled) return;
    try {
      r(s.summary);
    } catch (_) {/* kayıt yazılamasa da oda kapanışı etkilenmez */}
  }

  // ---- Yardımcılar ---------------------------------------------------------

  /// Kayıp yüzdesinin hesaplandığı en küçük paket sayısı (~1 sn konuşma). Sessizlikte (Opus DTX) 2 sn'de yalnız
  /// birkaç paket gelir; 5 paketten 2'si kaybolunca pencere "%40 kayıp" görünüyordu (telefonda, panel tanı kaydında
  /// "indir %40.0"). Pencere bu kadar paket birikene dek uzatılır: önceki taban korunur.
  static const minLossPackets = 50;

  /// Pencere henüz [minLossPackets] paket biriktirmedi: önceki taban korunmalı. Sayaç geri gittiyse (iz yeniden
  /// başladı) yeni taban alınır.
  @visibleForTesting
  static bool keepLossBase(num? prevBase, num? base) =>
      prevBase != null && base != null && base >= prevBase && base - prevBase < minLossPackets;

  /// Kümülatif kayıp/temel sayaç farkından pencere kaybı yüzdesi. İlk ölçümde (önceki yok) ya da pencerede
  /// [minLossPackets]'ten az paket varken null döner (çağıran son geçerli değeri korur).
  @visibleForTesting
  static double? windowLossPct({num? prev, num? prevBase, num? lost, num? base}) => _lossPct(prev: prev, prevBase: prevBase, lost: lost, base: base);

  static double? _lossPct({num? prev, num? prevBase, num? lost, num? base}) {
    if (prev == null || prevBase == null || lost == null || base == null) return null;
    final dLost = lost - prev;
    final dBase = base - prevBase;
    if (dBase < minLossPackets) return null;
    final pct = (dLost / dBase) * 100.0;
    if (pct.isNaN || pct < 0) return 0.0;
    return pct > 100.0 ? 100.0 : pct.toDouble();
  }

  /// Duyulur ses kesilmesi yüzdesi (son pencere): gizlenen (yerine sentez konan) örneklerden sessizlik gizlemesi
  /// (DTX/sessizlik) çıkarılır, alınan ses süresine bölünür. WebRTC Opus çözücüsü 48 kHz verdiği için süre × 48000.
  @visibleForTesting
  static double? concealPct({
    num? prevConcealed,
    num? prevSilent,
    num? prevDurationSec,
    num? concealed,
    num? silent,
    num? durationSec,
  }) {
    if (prevConcealed == null || prevDurationSec == null || concealed == null || durationSec == null) return null;
    final dDur = durationSec - prevDurationSec;
    if (dDur <= 0) return null;
    final dConc = (concealed - prevConcealed) - ((silent ?? 0) - (prevSilent ?? 0));
    final pct = dConc / (dDur * 48000) * 100.0;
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
    this.jitterMs,
    this.concealPct,
    num? rawLost,
    num? rawRecvBase,
    num? rawConcealed,
    num? rawSilentConcealed,
    num? rawDuration,
  })  : _rawLost = rawLost,
        _rawRecvBase = rawRecvBase,
        _rawConcealed = rawConcealed,
        _rawSilentConcealed = rawSilentConcealed,
        _rawDuration = rawDuration;
  final bool video;
  final num? bitrate;
  final double? lossPct;
  final num? fps;
  final num? jitterMs;
  final double? concealPct;
  final num? _rawLost;
  final num? _rawRecvBase;
  final num? _rawConcealed;
  final num? _rawSilentConcealed;
  final num? _rawDuration;
}

/// Yerel ses izinin karşı taraf (SFU) RTCP raporu: `remote-inbound-rtp` (kind audio) + gönderilen paket sayısı.
@immutable
class RemoteInboundAudio {
  const RemoteInboundAudio({this.roundTripTime, this.jitter, this.packetsLost, this.packetsSent, this.fractionLost});

  /// Saniye.
  final num? roundTripTime;

  /// Saniye.
  final num? jitter;
  final num? packetsLost;
  final num? packetsSent;

  /// Son RTCP raporundaki kayıp oranı (0..1).
  final num? fractionLost;

  static num? _n(Object? v) => v is num ? v : (v is String ? num.tryParse(v) : null);

  /// getStats çıktısından ayrıştırır; ses `remote-inbound-rtp` yoksa null.
  static RemoteInboundAudio? parse(List<rtc.StatsReport> reports) {
    rtc.StatsReport? ri;
    num? sent;
    for (final r in reports) {
      final kind = r.values['kind'] ?? r.values['mediaType'];
      if (r.type == 'remote-inbound-rtp' && (kind == null || kind == 'audio')) ri ??= r;
      if (r.type == 'outbound-rtp' && (kind == null || kind == 'audio')) sent ??= _n(r.values['packetsSent']);
    }
    if (ri == null) return null;
    final v = ri.values;
    return RemoteInboundAudio(
      roundTripTime: _n(v['roundTripTime']),
      jitter: _n(v['jitter']),
      packetsLost: _n(v['packetsLost']),
      packetsSent: sent,
      fractionLost: _n(v['fractionLost']),
    );
  }

  /// Önceki ölçümden bu yana kayıp yüzdesi (kümülatif sayaç farkı); fark yoksa son RTCP oranı.
  double? lossPctSince(RemoteInboundAudio? prev) {
    final l = packetsLost, s = packetsSent, pl = prev?.packetsLost, ps = prev?.packetsSent;
    if (l != null && s != null && pl != null && ps != null && s > ps) {
      if (s - ps < MediaStats.minLossPackets) return null; // az paket: oran yanıltıcı (bkz. minLossPackets)
      final pct = (l - pl) / (s - ps) * 100.0;
      if (pct.isNaN || pct < 0) return 0.0;
      return math.min(100.0, pct.toDouble());
    }
    final f = fractionLost;
    return f == null ? null : math.min(100.0, math.max(0.0, f * 100.0)).toDouble();
  }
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
    this.downJitterMs,
    this.audioDownConcealPct,
    this.remoteTrackCount = 0,
    this.connectionQuality,
    this.reconnecting = false,
    this.reconnects = 0,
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

  /// Alınan seslerde en yüksek titreme (ms).
  final num? downJitterMs;

  /// Alınan seslerde en yüksek duyulur kesilme (gizleme) yüzdesi — "ses takılıyor"un doğrudan ölçüsü.
  final double? audioDownConcealPct;
  final int? remoteTrackCount;

  /// LiveKit sunucusunun kendi bağlantımız için verdiği kalite (excellent/good/poor/lost; bilinmiyorsa null).
  final String? connectionQuality;

  /// Şu an yeniden bağlanılıyor mu.
  final bool reconnecting;

  /// Bu oturumdaki tam yeniden bağlanma sayısı.
  final int reconnects;

  final DateTime updatedAt;

  /// Kaba genel sağlık: paket kaybı, RTT, duyulur ses kesilmesi, kalite kısıtı ve bağlantı durumu.
  /// Eşikler (kayıp 3/8 %, RTT 250/400 ms, kesilme 3/8 %) yol göstericidir; cihazda doğrulanmadı.
  MediaHealth get health {
    final loss = [audioUpLossPct, videoUpLossPct, downLossPct].whereType<double>();
    final worst = loss.isEmpty ? 0.0 : loss.reduce((a, b) => a > b ? a : b);
    final limited = videoUpLimitation != null && videoUpLimitation != 'none';
    final conceal = audioDownConcealPct ?? 0;
    if (reconnecting || connectionQuality == 'lost') return MediaHealth.poor;
    if (worst >= 8 || conceal >= 8 || (audioUpRttMs != null && audioUpRttMs! >= 400)) return MediaHealth.poor;
    if (worst >= 3 || conceal >= 3 || limited || (audioUpRttMs != null && audioUpRttMs! >= 250)) return MediaHealth.fair;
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
        ? ' | İndir ${_kbps(downBitrate)} kayıp ${_pct(downLossPct)}'
            '${audioDownConcealPct != null ? ' kesilme ${_pct(audioDownConcealPct)}' : ''} ($remoteTrackCount iz)'
        : '';
    final conn = reconnecting ? ' | yeniden bağlanıyor' : (connectionQuality != null ? ' | bağlantı $connectionQuality' : '');
    return '$up$down$conn';
  }
}

enum MediaHealth { good, fair, poor }

/// Oturum boyunca biriken özet (yalnız sayılar). Bellek sınırlı: RTT için en fazla [maxRtt] örnek tutulur.
class MediaSession {
  MediaSession({DateTime? start}) : start = start ?? DateTime.now();
  static const maxRtt = 450; // son ~15 dk (2 sn'de bir); dolunca en eski örneğin yerine yazılır (sabit bellek)

  final DateTime start;
  int samples = 0, fair = 0, poor = 0, reconnects = 0, resumes = 0;
  double worstUpLoss = 0, worstDownLoss = 0, worstConceal = 0;
  int concealBad = 0; // ses kesilmesi %3 ve üstü olan ölçüm sayısı
  final List<double> _rtt = [];
  int _rttNext = 0;

  void add(MediaStatsSnapshot s) {
    samples++;
    switch (s.health) {
      case MediaHealth.poor:
        poor++;
      case MediaHealth.fair:
        fair++;
      case MediaHealth.good:
        break;
    }
    worstUpLoss = math.max(worstUpLoss, math.max(s.audioUpLossPct ?? 0, s.videoUpLossPct ?? 0));
    worstDownLoss = math.max(worstDownLoss, s.downLossPct ?? 0);
    worstConceal = math.max(worstConceal, s.audioDownConcealPct ?? 0);
    if ((s.audioDownConcealPct ?? 0) >= 3) concealBad++;
    final r = s.audioUpRttMs;
    if (r != null) {
      if (_rtt.length < maxRtt) {
        _rtt.add(r.toDouble());
      } else {
        _rtt[_rttNext] = r.toDouble();
        _rttNext = (_rttNext + 1) % maxRtt;
      }
    }
  }

  double? _q(double q) {
    if (_rtt.isEmpty) return null;
    final v = [..._rtt]..sort();
    return v[((v.length - 1) * q).round()];
  }

  double? get rttP50 => _q(0.5);
  double? get rttP95 => _q(0.95);

  /// Kayda değer sorun oldu mu: en az ~6 sn zayıf ölçüm, tam yeniden bağlanma ya da en az 3 ölçümde %3+ ses
  /// kesilmesi. Tek ölçümlük sıçrama (odaya giriş, birinin mikrofonu kapatması) sorun sayılmaz.
  bool get troubled => poor >= 3 || reconnects > 0 || concealBad >= 3;

  String get summary {
    String p(double v) => v.toStringAsFixed(1);
    final dur = DateTime.now().difference(start).inSeconds;
    final p50 = rttP50, p95 = rttP95;
    return 'süre ${dur}s · ölçüm $samples (orta $fair, zayıf $poor) · yeniden bağlanma $reconnects (yumuşak $resumes)'
        ' · kayıp yük %${p(worstUpLoss)} indir %${p(worstDownLoss)} · ses kesilmesi en kötü %${p(worstConceal)} ($concealBad ölçüm)'
        ' · RTT p50 ${p50?.round() ?? '—'} ms p95 ${p95?.round() ?? '—'} ms';
  }
}
