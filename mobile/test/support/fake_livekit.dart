// Oda ekranını gerçek LiveKit SDK'sıyla denemek için taklit ses sunucusu ve telefon. SDK'nın bağlantı, yayın ve yeniden
// bağlanma kodu gerçekten çalışır; yalnız ağ (sinyal soketi, PeerConnection) ile kamera / mikrofon taklittir.
// Ses ve görüntünün kendisi burada ÖLÇÜLMEZ: "yayına girdi mi, kapandı mı, kaç kez bağlandı" sorularına bakılır.
// SDK'nın kendi testleri gibi iç katmanlar taklit edilir (sürüm pubspec.lock ile sabittir).
// ignore_for_file: implementation_imports, invalid_use_of_internal_member
import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:livekit_client/src/core/engine.dart';
import 'package:livekit_client/src/core/signal_client.dart';
import 'package:livekit_client/src/proto/livekit_models.pb.dart' as pm;
import 'package:livekit_client/src/proto/livekit_rtc.pb.dart' as pr;
import 'package:livekit_client/src/support/native.dart';
import 'package:livekit_client/src/support/websocket.dart';
import 'package:tr_live/services/api.dart';

final _messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

class _Channel extends rtc.RTCDataChannel {
  _Channel(this.id, this.label) {
    stateChangeStream = const Stream.empty();
  }
  @override
  final int? id;
  @override
  final String? label;
  @override
  rtc.RTCDataChannelState? state = rtc.RTCDataChannelState.RTCDataChannelOpen;
  @override
  int? get bufferedAmount => 0;
  @override
  Future<int> getBufferedAmount() async => 0;
  @override
  Future<void> send(rtc.RTCDataChannelMessage message) async {}
  @override
  Future<void> close() async => state = rtc.RTCDataChannelState.RTCDataChannelClosed;
}

class _Sender implements rtc.RTCRtpSender {
  _Sender(this.track);
  @override
  rtc.MediaStreamTrack? track;
  @override
  rtc.RTCRtpParameters get parameters => rtc.RTCRtpParameters(encodings: [for (final r in ['q', 'h', 'f']) rtc.RTCRtpEncoding(rid: r)]);
  @override
  Future<bool> setParameters(rtc.RTCRtpParameters p) async => true;
  @override
  Future<void> replaceTrack(rtc.MediaStreamTrack? t) async => track = t;
  @override
  Future<List<rtc.StatsReport>> getStats() async => [];
  @override
  String get senderId => 'gonderici';
  @override
  dynamic noSuchMethod(Invocation i) => null;
}

class _Transceiver implements rtc.RTCRtpTransceiver {
  _Transceiver(this.sender);
  @override
  final rtc.RTCRtpSender sender;
  @override
  Future<void> setCodecPreferences(List<rtc.RTCRtpCodecCapability> c) async {}
  @override
  dynamic noSuchMethod(Invocation i) => null;
}

class _Peer extends rtc.RTCPeerConnection {
  static Future<rtc.RTCPeerConnection> make(Map<String, dynamic> c, [Map<String, dynamic>? k]) async => _Peer();
  bool _closed = false;
  rtc.RTCSessionDescription? _local, _remote;

  void _described() {
    if (_local == null || _remote == null) return;
    iceConnectionState = rtc.RTCIceConnectionState.RTCIceConnectionStateCompleted;
    connectionState = rtc.RTCPeerConnectionState.RTCPeerConnectionStateConnected;
    onIceConnectionState?.call(iceConnectionState!);
    onConnectionState?.call(connectionState!);
    onDataChannel?.call(_Channel(1, '_reliable'));
  }

  @override
  rtc.RTCPeerConnectionState? connectionState = rtc.RTCPeerConnectionState.RTCPeerConnectionStateNew;
  @override
  rtc.RTCIceConnectionState? iceConnectionState = rtc.RTCIceConnectionState.RTCIceConnectionStateNew;
  @override
  rtc.RTCSignalingState? get signalingState => _closed
      ? rtc.RTCSignalingState.RTCSignalingStateClosed
      : (_local == null) == (_remote == null)
          ? rtc.RTCSignalingState.RTCSignalingStateStable
          : _local != null
              ? rtc.RTCSignalingState.RTCSignalingStateHaveLocalOffer
              : rtc.RTCSignalingState.RTCSignalingStateHaveRemoteOffer;
  @override
  Future<rtc.RTCSessionDescription?> getLocalDescription() async => _local;
  @override
  Future<rtc.RTCSessionDescription?> getRemoteDescription() async => _remote;
  @override
  Future<void> setLocalDescription(rtc.RTCSessionDescription d) async {
    _local = d;
    _described();
  }

  @override
  Future<void> setRemoteDescription(rtc.RTCSessionDescription d) async {
    _remote = d;
    _described();
  }

  static const _sdp = 'v=0\r\no=a 1 1 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\nm=audio 9 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n';
  @override
  Future<rtc.RTCSessionDescription> createOffer([Map<String, dynamic>? c]) async => rtc.RTCSessionDescription(_sdp, 'offer');
  @override
  Future<rtc.RTCSessionDescription> createAnswer([Map<String, dynamic>? c]) async => rtc.RTCSessionDescription(_sdp, 'answer');
  @override
  Future<rtc.RTCDataChannel> createDataChannel(String label, rtc.RTCDataChannelInit init) async => _Channel(init.id, label);
  @override
  Future<rtc.RTCRtpTransceiver> addTransceiver({rtc.MediaStreamTrack? track, rtc.RTCRtpMediaType? kind, rtc.RTCRtpTransceiverInit? init}) async =>
      _Transceiver(_Sender(track));
  @override
  Future<void> addCandidate(rtc.RTCIceCandidate c) async {}
  @override
  Future<void> setConfiguration(Map<String, dynamic> c) async {}
  @override
  Future<bool> removeTrack(rtc.RTCRtpSender s) async => true;
  @override
  Future<List<rtc.RTCRtpSender>> getSenders() async => [];
  @override
  Future<List<rtc.RTCRtpReceiver>> getReceivers() async => [];
  @override
  Future<List<rtc.RTCRtpTransceiver>> getTransceivers() async => [];
  @override
  Future<List<rtc.StatsReport>> getStats([rtc.MediaStreamTrack? t]) async => [];
  @override
  Future<void> close() async => _closed = true;
  @override
  Future<void> dispose() async => _closed = true;
  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}

class _Socket extends LiveKitWebSocket {
  _Socket(this.onSend);
  final void Function(List<int>) onSend;
  @override
  void send(List<int> data) => onSend(data);
}

/// Taklit ses sunucusu. [canPublish] kapalıyken gelen yayın isteği yanıtsız kalır (gerçek sunucu da öyle yapar).
class FakeSfu {
  FakeSfu({this.canPublish = true});
  bool canPublish;
  final rooms = <lk.Room>[];

  /// Ağ koptu: "odadan çıkıyorum" iletisine yanıt gelmez (SDK 10 sn bekler).
  bool dead = false;

  /// Sunucunun kabul ettiği yayınlar: 'AUDIO' ya da 'VIDEO 1920x1080'.
  final published = <String>[];
  void Function(pr.SignalResponse)? _send;
  int _sid = 0, _version = 1;

  lk.LocalParticipant? get me => rooms.lastOrNull?.localParticipant;
  bool get micLive => me?.isMicrophoneEnabled() ?? false;
  bool get camLive => me?.isCameraEnabled() ?? false;

  pm.ParticipantInfo _me() => pm.ParticipantInfo(
        sid: 'PA_ben',
        identity: 'u1',
        version: _version,
        state: pm.ParticipantInfo_State.ACTIVE,
        permission: pm.ParticipantPermission(canSubscribe: true, canPublish: canPublish, canPublishData: true),
      );

  /// Sunucu yayın iznini verir ve bağlı istemciye bildirir.
  void allowPublish() {
    canPublish = true;
    _version++;
    if (rooms.last.connectionState == lk.ConnectionState.connected) _send?.call(pr.SignalResponse(update: pr.ParticipantUpdate(participants: [_me()])));
  }

  lk.Room room({lk.RoomOptions roomOptions = const lk.RoomOptions()}) {
    WebSocketEventHandlers? handlers;
    var closed = false;
    void send(pr.SignalResponse r) {
      if (!closed) handlers?.onData?.call(r.writeToBuffer());
    }

    void later(int ms, void Function() f) => Timer(Duration(milliseconds: ms), f);
    void onRequest(List<int> data) {
      final r = pr.SignalRequest.fromBuffer(data);
      if (r.hasAddTrack() && canPublish) {
        final a = r.addTrack;
        published.add(a.type == pm.TrackType.VIDEO ? 'VIDEO ${a.width}x${a.height}' : 'AUDIO');
        later(20, () => send(pr.SignalResponse(trackPublished: pr.TrackPublishedResponse(cid: a.cid, track: pm.TrackInfo(sid: 'TR_${++_sid}', type: a.type, source: a.source, name: a.name)))));
      } else if (r.hasOffer()) {
        later(5, () => send(pr.SignalResponse(answer: pr.SessionDescription(type: 'answer', sdp: _Peer._sdp, id: r.offer.id))));
      } else if (r.hasLeave() && !dead) {
        later(60, () {
          send(pr.SignalResponse(leave: pr.LeaveRequest(action: pr.LeaveRequest_Action.DISCONNECT, reason: pm.DisconnectReason.CLIENT_INITIATED)));
          closed = true;
          handlers?.onDispose?.call();
        });
      }
    }

    Future<LiveKitWebSocket> connect(Uri uri, {WebSocketEventHandlers? options, Map<String, String>? headers, Object? networkOptions}) async {
      handlers = options;
      _send = send;
      later(5, () {
        send(pr.SignalResponse(
            join: pr.JoinResponse(room: pm.Room(name: 'r1', sid: 'RM'), participant: _me(), subscriberPrimary: true, serverVersion: '1.8.0', serverInfo: pm.ServerInfo(version: '1.8.0'))));
        later(300, () => send(pr.SignalResponse(offer: pr.SessionDescription(sdp: _Peer._sdp, type: 'offer'))));
      });
      return _Socket(onRequest);
    }

    final engine = Engine(connectOptions: const lk.ConnectOptions(), roomOptions: roomOptions, signalClient: SignalClient(connect), peerConnectionCreate: _Peer.make);
    final r = lk.Room(engine: engine, roomOptions: roomOptions);
    rooms.add(r);
    return r;
  }
}

/// Taklit telefon: kamera, mikrofon ve izinler.
class FakePhone {
  /// İzin kalıcı olarak kapalı (Android artık sormuyor).
  bool denied = false;
  final open = <String>{}; // açık kamera / mikrofonlar
  final asked = <String>[]; // istenen yakalamalar
  int settingsOpened = 0;
  int _n = 0;

  void install() {
    _messenger.setMockMethodCallHandler(const MethodChannel('FlutterWebRTC.Method'), (c) async {
      final a = c.arguments is Map ? c.arguments as Map : const {};
      switch (c.method) {
        case 'getUserMedia':
          final video = (a['constraints'] as Map)['video'];
          final cam = video != null && video != false;
          asked.add(cam ? 'cam' : 'mic');
          await Future<void>.delayed(const Duration(milliseconds: 20));
          if (denied) throw PlatformException(code: 'getUserMedia', message: 'getUserMedia(): DOMException, NotAllowedError');
          final id = '${cam ? 'cam' : 'mic'}-${++_n}';
          open.add(id);
          final t = {'id': id, 'label': id, 'kind': cam ? 'video' : 'audio', 'enabled': true, 'settings': cam ? {'width': 540, 'height': 960} : <String, dynamic>{}};
          return {'streamId': 's$_n', 'audioTracks': cam ? [] : [t], 'videoTracks': cam ? [t] : []};
        case 'trackDispose' || 'trackStop':
          open.remove(a['trackId']);
        case 'getRtpSenderCapabilities' || 'getRtpReceiverCapabilities':
          return {'codecs': [{'mimeType': 'video/VP8', 'clockRate': 90000}], 'headerExtensions': [], 'fecMechanisms': []};
      }
      return null;
    });
    for (final n in ['FlutterWebRTC.Event', 'trlive/phone_call', 'trlive/headset', 'trlive/call_volume']) {
      _messenger.setMockStreamHandler(EventChannel(n), MockStreamHandler.inline(onListen: (_, _) {}));
    }
    _messenger.setMockMethodCallHandler(Native.channel, (c) async => c.method == 'configureNativeAudio' ? true : null);
    for (final n in ['com.ryanheise.audio_session', 'com.ryanheise.android_audio_manager']) {
      _messenger.setMockMethodCallHandler(MethodChannel(n), (c) async => c.method == 'requestAudioFocus' ? true : null);
    }
    _messenger.setMockMethodCallHandler(const MethodChannel('trlive/device'), (c) async {
      switch (c.method) {
        case 'permissionBlocked':
          return denied;
        case 'hasMicPermission':
          return !denied;
        case 'headsetConnected':
          return false;
        case 'openAppSettings':
          settingsOpened++;
          return true;
      }
      return null;
    });
  }
}

/// Taklit uygulama sunucusu: tek oda ('r1'), kullanıcı 'u1'.
class FakeRoomApi {
  FakeRoomApi({this.type = 'audio', this.layout = 'grid', this.seat, this.role = 'user', this.others = 0, this.rocket = false, this.scoreboard, this.roomPk, this.locked = const [], this.roomGif, this.entry = 200, this.entryDelay = Duration.zero, this.entryBroken = const {}});
  final String type, layout, role;
  int? seat;

  /// Koltuktaki diğer kişi sayısı (1. koltuktan başlar).
  final int others;

  /// Köşede roket görünsün mü.
  final bool rocket;

  /// Sayı tahtası yanıtı (GET /scoreboard) ve oda içi PK; yoksa boş yanıt.
  final Map<String, dynamic>? scoreboard, roomPk;
  final List<int> locked;

  /// Sunucunun oda bilgisi penceresine verdiği GIF kapak hakkı ({until}); hakkı yoksa null.
  final Map<String, dynamic>? roomGif;

  /// Tek istekli giriş ucunun (GET /entry) durum kodu (404: eski sunucu), yanıt süresi ve sunucunun alamadığı (null) parçalar.
  final int entry;
  final Duration entryDelay;
  final Set<String> entryBroken;

  /// Uygulamanın odayla ilgili okuma istekleri.
  final List<String> reads = [];

  /// Uygulamanın gönderdiği istekler (okuma dışında): yol ve gövde.
  final List<(String, Map<String, dynamic>)> sent = [];

  void install() {
    late final Future<http.Response> Function(http.Request r) answer;
    Future<http.Response> entryAnswer(http.Request q) async {
      Future<Object?> part(String path) async => jsonDecode((await answer(http.Request('GET', q.url.replace(path: path)))).body);
      final parts = <String, Object?>{
        'members': await part('/api/rooms/r1/members'),
        'messages': [
          {'id': 'm1', 'text': 'Merhaba oda', 'createdAt': DateTime.now().toIso8601String(), 'user': {'id': 'k9', 'displayName': 'Yazan'}},
        ],
        for (final (name, path) in const [
          ('scoreboard', 'scoreboard'), ('pk', 'pk'), ('roomPk', 'room-pk'), ('luckyBags', 'lucky-bags'), ('micQueue', 'mic/queue'), ('rocket', 'rocket'), ('game', 'game'), //
        ])
          name: await part('/api/rooms/r1/$path'),
        'music': {'state': {'status': 'stopped', 'track': null, 'queue': <Object>[]}},
        'config': await part('/api/app/config'),
        'standing': <String, dynamic>{},
        'activities': <String, dynamic>{},
        'favorite': {'favorite': true},
      };
      for (final b in entryBroken) {
        parts[b] = null;
      }
      reads.clear();
      await Future<void>.delayed(entryDelay);
      reads.add('/api/rooms/r1/entry');
      return http.Response(jsonEncode(parts), 200, headers: {'content-type': 'application/json'});
    }

    answer = (r) async {
      if (r.method == 'GET') reads.add(r.url.path);
      if (r.method == 'GET' && r.url.path.endsWith('/entry')) return entry == 200 ? entryAnswer(r) : http.Response('{"message":"Adres bulunamadı."}', entry, headers: {'content-type': 'application/json; charset=utf-8'});
      http.Response j(Object o) => http.Response(jsonEncode(o), 200, headers: {'content-type': 'application/json'});
      final p = r.url.path;
      if (r.method != 'GET') {
        Object? body;
        try {
          body = jsonDecode(r.body);
        } catch (_) {} // gövdesiz istek
        sent.add(('${r.method} $p', body is Map<String, dynamic> ? body : {}));
      }
      if (p.endsWith('/livekit-token')) return j({'url': 'ws://ses.example', 'token': 'x'});
      if (p.endsWith('/managers')) return j({'managers': <Object>[], 'roomGif': roomGif});
      if (r.method == 'PUT' && p.endsWith('/cover')) return j({'url': '/media/benim.gif', 'animated': true});
      if (r.method == 'POST' && p.endsWith('/mic/take')) {
        seat = (sent.last.$2['seatIndex'] as num?)?.toInt() ?? 1;
        return j({'ok': true, 'seatIndex': seat});
      }
      if (scoreboard != null && p.endsWith('/scoreboard')) return j(scoreboard!);
      if (roomPk != null && p.endsWith('/room-pk')) return j({'pk': roomPk});
      if (rocket && p.endsWith('/rocket')) {
        return j({
          'rocket': {'enabled': true, 'level': 2, 'fuel': '1250000', 'target': '4000000', 'myFuel': '0', 'levels': [], 'top': []},
        });
      }
      if (p.endsWith('/join')) {
        return j({
          'room': {'id': 'r1', 'name': 'Oda', 'type': type, 'roomType': type, 'seatCount': layout == 'live' ? 4 : 8, 'ownerId': role == 'owner' ? 'u1' : 'o1', 'lockedSeats': locked, if (type == 'video') 'layout': layout},
          'me': {'role': role, 'seatIndex': seat, 'microphone': seat != null},
        });
      }
      if (p.endsWith('/members')) {
        return j({
          'members': [
            {'userId': 'u1', 'role': role, 'seatIndex': seat, 'microphone': seat != null, 'user': {'id': 'u1', 'displayName': 'Ben'}},
            for (var i = 1; i <= others; i++) {'userId': 'k$i', 'role': 'user', 'seatIndex': i, 'microphone': true, 'user': {'id': 'k$i', 'displayName': 'Konuk $i'}},
          ],
          'seats': [],
        });
      }
      // Koltuktaki kişinin profil kartı: bütün rozetleri, ilişkileri ve madalyası olan biri (en kalabalık hâli).
      if (p.startsWith('/api/cp/wall/')) {
        Map<String, dynamic> who(int i) => {'user': {'id': 'k$i', 'displayName': 'Konuk $i'}};
        return j({'cp': who(2), 'friend': {'items': [who(3), who(4)]}, 'kanka': {'items': [who(5)]}});
      }
      if (r.method == 'GET' && p.startsWith('/api/users/k')) {
        if (p.endsWith('/card')) return j({'medals': [{'name': 'Saatin 1.', 'assetUrl': 'style:badge_champ_blue'}]});
        return j({
          'profile': {
            'id': p.split('/').last, 'displayName': 'Konuk 1', 'publicId': '51234567', 'gender': 'female', 'age': 24, 'city': 'Izmir', 'country': 'Turkiye',
            'bio': 'Her aksam canli muzik ve sohbet, herkes davetlidir.', 'followers': 12840, 'following': 96, 'friends': 41, 'isFollowing': false,
            'hostBadge': 'altin', 'family': {'name': 'Anadolu Kartallari'},
          },
        });
      }
      return j({});
    };
    Api.client = MockClient((r) => answer(r));
  }
}
