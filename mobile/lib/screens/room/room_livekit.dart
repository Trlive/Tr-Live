part of '../room_screen.dart';

/// Ses/görüntü (LiveKit): bağlanma, yeniden deneme, yayın izni, konuşma göstergesi, kamera, gürültü engelleme.
extension _RoomLivekit on _RoomScreenState {
  /// Ses bağlantısı yoksa ve kurulmuyorsa yeniden kurmayı başlatır (her sinyalde ve soket yeniden bağlanınca çağrılır).
  /// Böylece ses, kullanıcı "Tekrar"a dokunmasa da kendiliğinden geri gelir.
  void _ensureAudio() {
    if (!mounted || _closing || !_joined) return;
    if (_lk == null && !_lkConnecting && !(_lkRetryTimer?.isActive ?? false)) _connectLivekit();
  }

  void _pauseVideo() {
    final room = _lk;
    if (_videoPaused || !_isVideo) return;
    _videoPaused = true;
    if (room == null) return;
    _unsubscribeRemoteVideo(room);
    final lp = room.localParticipant;
    if (lp != null && lp.isCameraEnabled()) _quiet(lp.setCameraEnabled(false));
    if (_syncing) _syncAgain = true; // kamera tam o anda açılıyorsa: açılınca son durum (kapalı) uygulanır
  }

  /// Başkalarının görüntüsü arka planda indirilmez (ekranda görünmüyor; internet ve pil boşa gitmesin).
  void _unsubscribeRemoteVideo(lk.Room room) {
    for (final p in room.remoteParticipants.values.toList()) {
      for (final pub in p.videoTrackPublications.toList()) {
        if (pub.subscribed && _unsubbed.add(pub)) _quiet(pub.unsubscribe());
      }
    }
  }

  void _resumeVideo() {
    if (!_videoPaused) return;
    _videoPaused = false;
    _unsubbed.clear();
    final room = _lk;
    if (room == null) return;
    for (final p in room.remoteParticipants.values.toList()) {
      for (final pub in p.videoTrackPublications.toList()) {
        if (!pub.subscribed) _quiet(pub.subscribe());
      }
    }
    _syncPublish();
  }

  /// Ekranda LiveKit'ten gösterilen her şeyin özeti; değişmediyse oda yeniden çizilmez.
  String _lkSignature() {
    final r = _lk;
    if (r == null) return '-';
    final b = StringBuffer(r.connectionState.name);
    void add(lk.Participant p) {
      b
        ..write('|')
        ..write(p.identity)
        ..write(p.isSpeaking ? '+' : '-');
      for (final pub in p.videoTrackPublications) {
        b
          ..write(pub.sid)
          ..write(pub.muted ? 'm' : '')
          ..write(pub.track != null ? 't${identityHashCode(pub.track)}' : '');
      }
    }

    final local = r.localParticipant;
    if (local != null) add(local);
    for (final p in r.remoteParticipants.values) {
      add(p);
    }
    return b.toString();
  }

  /// Ses bağlantısını yeniden denemeyi planlar (tek zamanlayıcı: üst üste binen denemeler olmaz).
  void _scheduleLkRetry(Duration wait) {
    _lkRetryTimer?.cancel();
    _lkRetryTimer = Timer(wait, () {
      if (mounted && !_closing && _joined && _lk == null) _connectLivekit();
    });
  }

  /// "Tekrar" düğmesi: beklemeden yeniden dener.
  void _retryAudioNow() {
    _lkRetries = 0;
    _lkRetryTimer?.cancel();
    if (mounted) _set(() => _lkError = null);
    _connectLivekit();
  }

  /// Ses bağlantısını sunucudan alınan yeni anahtarla baştan kurar (ör. yayın izni uyuşmazlığında).
  void _refreshLivekit() {
    final r = _lk;
    _lkGen++;
    _lk = null;
    _lkPrevState = null;
    _lkCanPublish = null;
    if (r != null) {
      r.removeListener(_onLkChanged);
      _disposeLkListener();
      r.disconnect().whenComplete(() => r.dispose()).catchError((_) {});
    }
    _scheduleLkRetry(const Duration(milliseconds: 700));
  }

  /// Ses sunucusu bağlantısı koptu: sebebe göre davranılır. (Yeniden bağlanmayı [_onLkChanged] planlar.)
  void _onLkDisconnected(int gen, String? reason) {
    if (gen != _lkGen || !mounted || _closing) return;
    final why = reason ?? 'unknown';
    if (why != 'clientInitiated') ErrorLog.add('Bağlantı · ses sunucusu', 'koptu ($why)');
    if (why == 'duplicateIdentity') {
      // Aynı hesap başka bir cihazda bu odaya bağlandı. İki cihaz birbirini sürekli düşürmesin diye bu ekran kapanır
      // (üyelik diğer cihazda sürdüğü için sunucuya "çıktım" denmez).
      _lkRetryTimer?.cancel();
      _exit(tx('Hesabın başka bir cihazda bu odaya bağlandı.'));
      return;
    }
    // Sunucu bizi çıkardı / oda silindi: 60 sn'lik sinyal beklenmeden üyelik doğrulanır (oda kapandıysa ekran kapanır,
    // üyelik düştüyse yeniden katılınır).
    if (why == 'participantRemoved' || why == 'roomDeleted') _beatOnce(retry: false);
  }

  Future<void> _connectLivekit() async {
    if (_lk != null || _lkConnecting || _closing) return;
    _lkConnecting = true;
    _lkRetryTimer?.cancel();
    final gen = ++_lkGen;
    lk.Room? room;
    // Beklerken odadan çıkıldı ya da bağlantı yenileme istendi: bu deneme biter (yenilemede yenisi hemen planlanır; yoksa
    // ses bir sonraki sinyale kadar gelmezdi). Her beklemeden sonra bakılır: eskiden yalnız bağlandıktan sonra bakıldığı
    // için, yavaş internette odadan çıkan biri çıktıktan sonra ses sunucusuna bağlanıyor, uygulama kapanana kadar da
    // "odada" sayılıyordu (görüşme kipi açık, hediye dosyaları yavaş iniyor).
    bool stale() {
      if (mounted && !_closing && gen == _lkGen) return false;
      if (mounted && !_closing) _scheduleLkRetry(const Duration(milliseconds: 300));
      return true;
    }

    try {
      final t = await Api.post('/api/rooms/${widget.roomId}/livekit-token');
      if (stale()) return;
      final url = t['url'] as String?;
      final token = t['token'] as String?;
      if (url == null || url.isEmpty || token == null) throw ApiException(tx('Ses sunucusu yapılandırılmamış.'));
      await _loadNoisePref();
      if (stale()) return;
      await HeadsetAudio.instance.start(); // kulaklık izlenir; ses her zaman görüşme modunda, kulaklığa otomatik yönlenir
      if (stale()) return;
      // Uygulamanın kendi sesleri de (oda müziği, hediye sesleri) görüşme yoluna alınır: tek Bluetooth
      // bağlantısı kullanılır ve bu sesler yankı gidericinin referansına girer. Görüşme oturumu da burada açılır ve odadan
      // çıkana kadar açık kalır. Ekran başına bir kez: her yeniden bağlanmada sayılırsa çıkışta sıfırlanmıyordu.
      if (!_audioEntered) {
        _audioEntered = true;
        await RoomAudio.enter();
        if (stale()) return;
      }
      final saver = EffectPrefs.powerSave.value;
      final video = _videoSetup();
      room = newLiveKitRoom(roomOptions: lk.RoomOptions(
        adaptiveStream: true,
        dynacast: true,
        defaultAudioCaptureOptions: _RoomScreenState._audioOptions,
        // Ses: 64 kbps (LiveKit'in konuşma için önerdiği üst sınır; şarkı ve tiz sesler belirgin şekilde daha net.
        // 48'den 64'e çıkış yayıncı başına 16 kbps ek yük getirir — DTX sayesinde yalnızca konuşurken).
        // Şarj tüketimi modunda 32 kbps.
        // Sessizken neredeyse hiç veri gitmez (DTX).
        // "red" (yedekli ses) bilerek BELİRTİLMEDİ: bu SDK'nın eski sürümlerinde ayar ters çalışıyor (red: true yedekli
        // sesi kapatıyor; LiveKit Flutter hata kaydı #1271). Düzeltmeyi içeren sürümde varsayılan değer yedekli sesi
        // kendiliğinden açar; burada elle verilirse o sürümde tersine döner.
        defaultAudioPublishOptions: lk.AudioPublishOptions(encoding: lk.AudioEncoding(maxBitrate: saver ? 32000 : 64000), dtx: true),
        defaultCameraCaptureOptions: video.capture,
        defaultVideoPublishOptions: video.publish,
      ));
      final created = room;
      created.addListener(_onLkChanged);
      _disposeLkListener(); // önceki denemeden kalan dinleyici varsa bırakılır
      // Kopma sebebi (tanı kaydı; aynı hesap başka cihazda / sunucudan çıkarılma durumlarına özel davranış).
      final listener = created.createListener();
      listener.on<lk.RoomDisconnectedEvent>((e) => _onLkDisconnected(gen, e.reason?.name));
      // Oda sesi kapalıyken odaya giren biri mikrofona oturduğunda sesi bir an duyuluyordu: yeni iz
      // sunucudan geldiği anda çalmaya başlıyor, susturma ise Room'un genel "değişti" bildirimiyle
      // (iz hazır olduktan sonra) uygulanıyordu. Aradaki boşluk kadar ses sızıyordu.
      // Abonelik olayı izin kendisini verir: susturma artık ilk örnek çalmadan uygulanır.
      listener.on<lk.TrackSubscribedEvent>((e) {
        if (e.track is! lk.AudioTrack) return;
        SpatialAudio.poke(); // 3D ses: yeni iz konuşmacının koltuğuna yerleşir (kapalıyken etkisiz)
        if (!_roomSilent && !_localMuted.contains(e.participant.identity)) return;
        // LiveKit bu olaydan hemen sonra izi kendisi açar (RemoteTrack.start → enable): bir kez kapatmak yetmez. Oda sesi kapalıyken
        // çalma çıkışı da kapalıdır (RoomAudio.muteOutput); tek kişiyi susturmada iz, açıldıktan sonra yeniden kapatılır.
        for (final ms in const [0, 60, 250]) {
          Timer(Duration(milliseconds: ms), () {
            if (mounted && gen == _lkGen) _applyRoomSound();
          });
        }
        try {
          e.track.mediaStreamTrack.enabled = false;
        } catch (_) {/* iz o anda kapanmış */}
      });
      listener.on<lk.TrackUnsubscribedEvent>((e) {
        if (e.track is lk.AudioTrack) SpatialAudio.poke();
      });
      // Yapay zekâ gürültü azaltma etkinken yeni mikrofon izi (koltuğa yeniden oturma) profilin NS ayarıyla
      // başlayabilir: WebRTC NS hemen yeniden kapatılır (iki NS üst üste binmesin). Yapay zekâ kapalıyken etkisiz.
      listener.on<lk.LocalTrackPublishedEvent>((e) {
        if (gen == _lkGen && e.publication.source == lk.TrackSource.microphone) unawaited(Denoiser.trackRecreated());
      });
      // Konuşma varken hediye/araç efekt sesleri kısılır (RoomAudio.speaking). Oda müziği kısılmaz.
      listener.on<lk.ActiveSpeakersChangedEvent>((e) {
        if (gen == _lkGen) RoomAudio.setSpeaking(e.speakers.isNotEmpty);
      });
      // Kendi bağlantımız zayıfladı: YoHo / Mico gibi kullanıcı uyarılır (sesi takılıyorsa sebebi bilsin). Dakikada en çok bir.
      listener.on<lk.ParticipantConnectionQualityUpdatedEvent>((e) {
        if (gen != _lkGen || !mounted || e.participant is! lk.LocalParticipant) return;
        if (e.connectionQuality != lk.ConnectionQuality.poor && e.connectionQuality != lk.ConnectionQuality.lost) return;
        final now = DateTime.now();
        if (_weakNetAt != null && now.difference(_weakNetAt!) < const Duration(minutes: 1)) return;
        _weakNetAt = now;
        toast(context, tx('İnternet bağlantınız zayıf; ses/görüntü takılabilir.'), error: true);
      });
      _lkListener = listener;
      unawaited(RoomAudio.muteOutput(_roomSilent)); // yeniden bağlanırken oda sesi kapalıysa hiçbir ses sızmaz
      // Sürekli ICE toplama: Wi-Fi ↔ mobil veri geçişinde ses yeni ağdan hemen devam eder (services/rtc_config.dart).
      await created.connect(url, token, connectOptions: trConnectOptions);
      if (stale()) {
        created.removeListener(_onLkChanged);
        _disposeLkListener();
        // Beklenmez: sunucu yanıtı 10 sn sürebilir, yeni deneme o kadar geciktirilmez.
        created.disconnect().whenComplete(() => created.dispose()).catchError((_) {});
        return;
      }
      _lk = created;
      if (_roomSilent || _localMuted.isNotEmpty) _applyRoomSound(); // ses altyapısı ilk bağlantıda kurulur: şimdi kesin uygulanır
      _mediaStats.attach(created); // ses/video kalite ölçümü (yalnızca okuma; yayını etkilemez)
      if (_isVideo) _liveGuard.start(widget.roomId, () => _lk); // kamera açıkken kare denetimi (yayını etkilemez)
      _lkRetries = 0;
      _lkPrevState = created.connectionState;
      _lkCanPublish = created.localParticipant?.permissions.canPublish;
      if (_lkError != null) _set(() => _lkError = null);
      await _syncPublish();
      // Yapay zekâ gürültü azaltma: ses altyapısı artık hazır (bkz. Denoiser). Bu ekran için bir kez.
      if (!_denoiseStarted) {
        _denoiseStarted = true;
        unawaited(Denoiser.roomStarted(
          applyProcessing: _applyAiProcessing,
          profileAllows: _RoomScreenState.aiNoise,
        ));
        // 3D uzamsal ses: kendiliğinden (yalnız sesli oda ve kablolu/USB kulaklık; anahtar ve bayrak yok).
        SpatialAudio.bind(_spatialScene);
      }
    } catch (e) {
      final failed = room;
      if (failed != null) {
        failed.removeListener(_onLkChanged);
        _disposeLkListener();
        failed.disconnect().whenComplete(() => failed.dispose()).catchError((_) {});
      }
      if (stale()) return;
      final code = e is ApiException ? e.statusCode : null;
      if (code == 404) {
        _exit(tx('Oda kapandı.')); // ses anahtarı istenirken oda kapanmış
        return;
      }
      // Yayıncı güvenliği bu telefondan yayına izin vermedi: koltuktan inilir (dinlemeye devam edilir), neden ve doğrulama gösterilir.
      final guarded = e is ApiException && PublisherGuard.handles(e);
      if (guarded) {
        if (_onSeat) unawaited(_leaveMic());
        unawaited(PublisherGuard.show(context, e));
      }
      // Sunucu bizi odanın üyesi saymıyor (üyelik düşmüş): yeniden katılınır; ses ardından yeniden denenir.
      if (code == 403 && !guarded) _rejoin();
      // İlk denemeler sessizdir: 2, 4, 8 sn sonra yeniden denenir. Üçü de olmazsa uyarı çıkar ("Tekrar" ile elle denenir)
      // ama arka planda 15 sn'de bir denemeye devam edilir: bağlantı gelince ses kendiliğinden döner. (Eskiden üç
      // denemeden sonra vazgeçiliyor, kullanıcı "Tekrar"a dokunana kadar ses gelmiyordu.)
      final n = _lkRetries++;
      if (n >= 2) {
        final raw = errorText(e);
        final msg = raw.contains('Timeout') ? tx('Ses sunucusuna ulaşılamadı. İnternetinizi kontrol edip Tekrar\'a dokunun.') : raw;
        if (_lkError != msg) _set(() => _lkError = msg);
        if (n == 2) ErrorLog.add('Bağlantı · ses sunucusu', 'bağlanılamadı: $raw');
      }
      _scheduleLkRetry(Duration(seconds: n < 3 ? (2 << n) : 15));
    } finally {
      _lkConnecting = false;
      if (mounted) _set(() {});
    }
  }

  /// Sonucu beklenmeyen ses işlemi: hata verse de sessizce geçilir.
  void _quiet(Future<Object?> f) => f.then((_) {}, onError: (_) {});

  /// Koltuktaysak mikrofonu (görüntülü odada kamerayı) yayına aç, değilsek kapat.
  /// Aynı anda tek eşitleme çalışır: üst üste gelen istekler (koltuk değişimi + izin + yeniden bağlanma) birbirini
  /// ezmez; süren eşitleme bitince son durum bir kez daha uygulanır.
  Future<void> _syncPublish() async {
    if (_syncing) {
      _syncAgain = true;
      return;
    }
    _syncing = true;
    try {
      do {
        _syncAgain = false;
        await _syncPublishOnce();
      } while (_syncAgain && mounted && !_closing);
    } finally {
      _syncing = false;
    }
  }

  /// İzin kalıcı olarak kapalıysa (Android artık sormuyor) telefon ayarlarını açmayı önerir; izin açılıp dönülünce mikrofon
  /// kendiliğinden yayına girer ([_retryAfterPermission]). Bir oda oturumunda bir kez sorulur, sonrakinde yalnız kısa uyarı
  /// çıkar. true: soruldu, ayrıca uyarı gerekmez.
  Future<bool> _offerPermissionSettings({required bool cam}) async {
    if (_permissionAsked) return false;
    final mic = await AppPermission.blocked('mic');
    if (!mic && !(cam && await AppPermission.blocked('camera'))) return false;
    if (!mounted || _closing || !_onSeat) return false;
    _permissionAsked = true;
    _permissionWait = mic ? 'mic' : 'camera';
    final open = confirm(
      context,
      mic ? tx('Mikrofon izni kapalı. Konuşabilmek için telefon ayarlarından izin ver.') : tx('Kamera izni kapalı. Görüntü açabilmek için telefon ayarlarından izin ver.'),
      action: tx('Ayarları aç'),
    );
    // Yanıt beklenmez: soru açıkken koltuk / bağlantı eşitlemesi durmasın.
    unawaited(open.then((ok) => ok ? AppPermission.openSettings() : null));
    return true;
  }

  /// Uygulama öne geldi: kapalı görülen izin telefon ayarlarından açıldıysa mikrofon / kamera yayına girer. İzin hâlâ
  /// kapalıysa denenmez (her deneme Android'in izin penceresini açıp kapatır, uygulama yeniden "öne gelir").
  Future<void> _retryAfterPermission() async {
    final wait = _permissionWait;
    if (wait == null || await AppPermission.blocked(wait) || !mounted || _closing) return;
    _permissionWait = null;
    if (_onSeat) await _syncPublish();
  }

  Future<void> _syncPublishOnce() async {
    final room = _lk;
    final lp = room?.localParticipant;
    if (room == null || lp == null) return;
    bool wantMic() => _onSeat && _micOn && !_seatMuted && !CallGuard.instance.inCall.value;
    bool wantCam() => _isVideo && _onSeat && _camOn && !_videoPaused;
    // Yayın izni, koltuğa oturduktan birkaç yüz ms sonra sunucudan gelir. İzin gelmeden yayın denenirse ses sunucusu hemen
    // reddeder ama SDK bu yanıtı görmeyip 10 sn bekler; üç denemede kullanıcı 33 sn boyunca duyulmuyordu. İzin kısa süre
    // beklenir, gelmezse yeni anahtarla bağlanılır (aşağıda).
    for (var i = 0; i < 15 && !lp.permissions.canPublish && (wantMic() || wantCam()); i++) {
      await Future.delayed(const Duration(milliseconds: 100));
      if (!mounted || _closing || !identical(room, _lk)) return;
    }
    final allowed = lp.permissions.canPublish || !(wantMic() || wantCam());
    for (var attempt = 0; allowed && attempt < 3; attempt++) {
      if (!identical(room, _lk)) return; // bağlantı bu arada yenilendi: yeni bağlantı kendi eşitlemesini yapar
      try {
        await lp.setMicrophoneEnabled(
          wantMic(),
          // Yalnız yapay zekâ gürültü azaltma WebRTC NS'nin yerini aldıysa güncel (NS kapalı) ayar verilir;
          // aksi hâlde null = odanın varsayılanı (önceki davranışla birebir aynı).
          audioCaptureOptions: Denoiser.webRtcNsReplaced ? _RoomScreenState._audioOptions : null,
        );
        if (_isVideo) {
          await _setCamera(lp, wantCam());
          // Kayıtlı güzellik ayarları yayındaki kameraya uygulanır (kamera her açıldığında yeni takip gelir).
          if (wantCam()) unawaited(Beauty.attachParticipant(lp));
        }
        BackgroundService.instance.micChanged(_onSeat); // izin verildikten sonra servis "mikrofon" türüne geçer
        return;
      } catch (e) {
        // Mikrofon/kamera izni verilmedi: hemen yeniden denenirse Android aynı soruyu ikinci kez sorar; ikinci "hayır"dan
        // sonra bir daha hiç sormaz ve izin yalnız telefon ayarlarından açılabilir.
        if (e.toString().contains('NotAllowedError')) {
          if (await _offerPermissionSettings(cam: wantCam())) return;
          break;
        }
        await Future.delayed(const Duration(milliseconds: 800));
      }
    }
    if (!mounted || _closing || !_onSeat || !identical(room, _lk)) return;
    // Koltuktayız ama ses sunucusu yayın izni vermiyor (izin güncellemesi bağlantı kopukken gitmiş olabilir): güncel
    // izni taşıyan yeni anahtarla bağlantı bir kez yenilenir (30 sn'de en fazla bir). Eskiden yalnızca hata gösteriliyor,
    // kullanıcı odadan çıkıp girene kadar mikrofonu açılmıyordu.
    final last = _lkPermFixAt;
    final now = DateTime.now();
    if (!lp.permissions.canPublish && (last == null || now.difference(last) > const Duration(seconds: 30))) {
      _lkPermFixAt = now;
      ErrorLog.add('Bağlantı · ses sunucusu', 'yayın izni yok; bağlantı yeni anahtarla yenileniyor');
      _refreshLivekit();
      return;
    }
    // Yayın izni gelmediyse sorun telefonun izni değildir: kullanıcı boşuna ayarlara yollanmaz. İzin gelince eşitleme sürer.
    toast(
      context,
      lp.permissions.canPublish ? tx('Mikrofon açılamadı. Mikrofon/kamera iznini kontrol edin.') : tx('Mikrofon henüz açılamadı. Bağlantı hazır olunca kendiliğinden açılacak.'),
      error: true,
    );
  }

  /// Kamera ve görüntü yayını ayarları tek yerden (bağlanırken, kamera yeniden açılırken, HD anahtarı değişince).
  ///
  /// Kamera 540p (varsayılan 720p): güzellik filtresi her kareyi telefonda işlediği için 720p orta sınıf telefonda
  /// kare düşürür; 540p'de görüntü akıcı kalır. Canlı yayında güçlü telefonda (FxLoad.tier 2) 720p (Mico gibi),
  /// HD açıksa 1080p (yalnızca güçlü cihaz + canlı + kullanıcı onayı; varsayılan kapalı). Şarj modunda 360p.
  /// (Katman seçimi: _RoomScreenState._camParams.) Kamera yönü kullanıcının son seçtiği yöndür.
  ///
  /// Canlı (tek yayıncı, tam ekran) yayında aynı çözünürlükte daha yüksek bit hızı: hareketli görüntüde bulanıklık
  /// ve kareleşme azalır. İzleyicinin interneti zayıfsa sunucu düşük katmanı gönderir (simulcast + dynacast).
  /// HD (1080p) açıkken 3000 kbps @30 fps (preset önerisi); 720p'de 2000, 540p'de 1300 kbps @25 fps.
  ({lk.CameraCaptureOptions capture, lk.VideoPublishOptions publish}) _videoSetup() {
    final saver = EffectPrefs.powerSave.value;
    final hd = _isLive && !saver && FxLoad.tier == 2 && EffectPrefs.hdVideo;
    return (
      capture: lk.CameraCaptureOptions(
        cameraPosition: _camPos,
        params: _RoomScreenState._camParams(saver: saver, live: _isLive, hd: hd),
      ),
      publish: _isLive && !saver
          ? lk.VideoPublishOptions(
              videoEncoding: hd
                  ? const lk.VideoEncoding(maxBitrate: 3000 * 1000, maxFramerate: 30)
                  : lk.VideoEncoding(maxBitrate: (FxLoad.tier == 2 ? 2000 : 1300) * 1000, maxFramerate: 25))
          : const lk.VideoPublishOptions(),
    );
  }

  /// Kamerayı açar / kapatır. Yayında kamera izi yoksa GÜNCEL ayarlarla açılır: odanın varsayılanları bağlantı anında donar,
  /// sonradan çevrilen kamera ve HD tercihi orada yoktur (koltuktan inip oturunca ön kamera kendiliğinden açılıyordu).
  Future<void> _setCamera(lk.LocalParticipant lp, bool on) async {
    if (!on || lp.getTrackPublicationBySource(lk.TrackSource.camera) != null) {
      await lp.setCameraEnabled(on);
      return;
    }
    final v = _videoSetup();
    final track = await lk.LocalVideoTrack.createCameraTrack(v.capture);
    try {
      await lp.publishVideoTrack(track, publishOptions: v.publish);
    } catch (_) {
      await track.stop(); // yayın kabul edilmedi: kamera açık kalmasın
      rethrow;
    }
  }

  bool _isSpeaking(String userId) {
    final room = _lk;
    if (room == null) return false;
    // Kimliğe göre doğrudan erişim (her karede çağrılır; yüzlerce kişilik odada listeyi taramak pahalıydı).
    return room.getParticipantByIdentity(userId)?.isSpeaking ?? false;
  }

  /// Konuşanın ses seviyesi (0..1; LiveKit konuşmacı güncellemesiyle gelir): mikrofon dalgasının gücü.
  double _audioLevel(String userId) {
    final room = _lk;
    if (room == null) return 0;
    return room.getParticipantByIdentity(userId)?.audioLevel ?? 0;
  }

  Widget? _videoFor(String userId, {bool cover = false}) {
    // Küçültülmüş oda ekranda görünmez: görüntü çizilmezse ses sunucusundan indirilmesi de 1-2 sn içinde durur (SDK,
    // ekranda çizilen boyuta göre ister). Eskiden tam ekran görüntü arka planda inmeye ve çözülmeye devam ediyordu.
    if (RoomDock.minimized.value) return null;
    final room = _lk;
    if (room == null) return null;
    final lk.Participant? participant = room.getParticipantByIdentity(userId);
    if (participant == null) return null;
    for (final pub in participant.videoTrackPublications) {
      final track = pub.track;
      if (track != null && !pub.muted) return lk.VideoTrackRenderer(track as lk.VideoTrack, fit: cover ? lk.VideoViewFit.cover : lk.VideoViewFit.contain);
    }
    return null;
  }

  /// Güzellik / filtre penceresi (kendi kameramız açıkken).
  Future<void> _openBeauty() async {
    await Beauty.attachParticipant(_lk?.localParticipant);
    if (mounted) await showBeautySheet(context);
  }

  /// Görüntülü odada ön/arka kamera geçişi.
  Future<void> _flipCamera() async {
    final local = _lk?.localParticipant;
    if (local == null) return;
    for (final pub in local.videoTrackPublications) {
      final t = pub.track;
      if (t == null) continue;
      final next = _camPos == lk.CameraPosition.front ? lk.CameraPosition.back : lk.CameraPosition.front;
      try {
        await t.setCameraPosition(next);
        _camPos = next;
        unawaited(Beauty.attach(t)); // kamera çevrilince takip yenilenir
      } catch (e) {
        if (mounted) toast(context, tx('Kamera çevrilemedi: {v1}', {'v1': errorText(e)}), error: true);
      }
      return;
    }
  }

  /// Ses sunucusu olay dinleyicisini bırakır (oda her kapandığında / yeniden kurulduğunda).
  void _disposeLkListener() {
    _mediaStats.detach(); // oda dinleyicisiyle birlikte kalite ölçüm dinleyicileri de bırakılır
    final l = _lkListener;
    _lkListener = null;
    // dispose() bu SDK sürümünde Future döndürüyor olabilir; her iki durumda da derlenmesi için try/catch.
    try {
      l?.dispose();
    } catch (_) {/* zaten bırakılmış */}
  }

  static Future<void> _loadNoisePref() async {
    if (_RoomScreenState._noiseLoaded) return;
    _RoomScreenState._noiseLoaded = true;
    _RoomScreenState.aiNoise = await AudioProfiles.loadAi();
  }

  /// Gürültü engelleme anahtarı (AÇIK / KAPALI) = yapay zekâ. Tercihi kaydeder ve yayındaki mikrofona uygular.
  ///
  /// WebRTC gürültü bastırması her zaman açıktır; anahtar yalnız yapay zekâyı (RNNoise) açar/kapatır. Mikrofon izi
  /// YENİDEN BAŞLATILMAZ (ses kesilmez): WebRTC işleme ayarı çalışma anında değişir ([_applyAiProcessing]).
  /// Yerel motoru olmayan cihazda anahtar gösterilmez (bkz. room_admin); burada yalnız tercih kaydedilir.
  Future<void> _setNoiseSuppression(bool on) async {
    _RoomScreenState.aiNoise = on;
    await AudioProfiles.saveAi(on);
    if (!Denoiser.aiAllowed) return;
    await Denoiser.profileChanged(profileAllows: on);
    await Denoiser.applyNow();
  }

  /// Başka uygulamadan dönüldü ya da telefon araması bitti: odanın sesi girişteki hâline getirilir.
  /// - Görüşme oturumu bozulduysa yeniden kurulur; o zaman (ya da telefonun yankı gidericisi düştüyse) mikrofon da yenilenir:
  ///   yankı giderici kayıtla birlikte açılır, süren kayda sonradan takılmaz. Her şey yerindeyse hiçbir şeye dokunulmaz.
  /// - Gürültü engelleme anahtarı açıksa yapay zekâ gerçekten çalışır hâle getirilir.
  Future<void> _restoreAudio() async {
    if (!_audioEntered || _closing || CallGuard.instance.inCall.value) return;
    final reopened = await RoomAudio.resume();
    if (!mounted || _closing) return;
    final pub = _lk?.localParticipant?.getTrackPublicationBySource(lk.TrackSource.microphone);
    final mic = pub?.track;
    if (mic is lk.LocalAudioTrack && !pub!.muted && (reopened || await RoomAudio.echoCancellerLost())) {
      try {
        await mic.restartTrack(_RoomScreenState._audioOptions);
      } catch (_) {/* iz o anda kapandı: sonraki açılışta temiz başlar */}
    }
    if (!mounted || _closing) return;
    _applyRoomSound();
    await Denoiser.appResumed();
  }

  /// 3D uzamsal ses için anlık sahne (bkz. SpatialAudio). Video odasında, kapanırken ve telefon araması sürerken null:
  /// uzamsal ses kapalı, WebRTC'nin kendi çıkışı. Duyulurluk [_applyRoomSound] ile aynı kuraldır.
  SpatialScene? _spatialScene() {
    final room = _lk;
    if (room == null || _isVideo || _closing || CallGuard.instance.inCall.value) return null;
    final on = !_roomSilent;
    final remotes = <SpatialRemote>[];
    for (final p in room.remoteParticipants.values) {
      for (final pub in p.audioTrackPublications) {
        if (!pub.subscribed || pub.source != lk.TrackSource.microphone) continue;
        final t = pub.track;
        if (t == null) continue;
        String? id;
        try {
          id = t.mediaStreamTrack.id;
        } catch (_) {
          continue; // iz bırakılmış
        }
        if (id == null || id.isEmpty) continue;
        remotes.add(SpatialRemote(trackId: id, identity: p.identity, audible: on && !_localMuted.contains(p.identity)));
      }
    }
    final spec = seatLayoutFor(_seatCount, skin: _micSkin);
    return SpatialScene(
      seatCount: _seatCount,
      skin: _micSkin,
      seatOrder: _pkStage && spec.rows.length == 3 ? kPkSeatOrder : null,
      seatOf: {
        for (final m in _members)
          if (m['seatIndex'] != null && m['userId'] != null) m['userId'].toString(): (m['seatIndex'] as num).toInt(),
      },
      mySeat: _mySeatIndex,
      remotes: remotes,
    );
  }

  /// Yapay zekâ gürültü azaltma (Denoiser) için WebRTC işleme ayarını yayındaki mikrofon izine uygular:
  /// [aiActive] = true → yalnız WebRTC gürültü bastırma kapanır (AEC/AGC/süzgeç aynı kalır);
  /// false → v2.163.6 ayarı (WebRTC NS açık). İz yeniden başlatılmaz (ses kesilmez). Yayında mikrofon yoksa yapılacak bir şey
  /// yoktur: bir sonraki iz [_RoomScreenState._audioOptions] ile doğru ayarla başlar.
  Future<bool> _applyAiProcessing(bool aiActive) async {
    final track = _lk?.localParticipant?.getTrackPublicationBySource(lk.TrackSource.microphone)?.track;
    if (track is! lk.LocalAudioTrack) return true;
    final o = AudioProfiles.capture(aiDenoise: aiActive);
    final errs = <String>[];
    // 1) Deneysel API (livekit_client 2.14.0): çalışma anında işleme ayarı, yakalama yeniden başlatılmadan.
    // 2) Yerleşik (donanım) NS'si olan telefonlarda otomatik kipteki NS değişikliği reddedilebiliyor (emülatörde bu
    //    yol hiç yok): aynı istek NS yazılım kipinde bir kez daha denenir. Yankı giderme ve diğer ayarlar aynı kalır.
    // ignore: experimental_member_use
    for (final p in [o, o.copyWith(noiseSuppressionMode: lk.AudioProcessingMode.software)]) {
      try {
        await track.setAudioProcessingOptions(p.processing); // ignore: experimental_member_use
        Denoiser.applyError = errs.isEmpty ? null : errs.join('+');
        return true;
      } catch (e) {
        errs.add(Denoiser.shortError(e));
      }
    }
    // 3) Son çare: mikrofon izi aynı ayarla bir kez yeniden başlatılır (bir an kesilir). Yalnız çalışma anındaki değişiklik
    //    bu telefonda reddedildiğinde olur; yoksa yapay zekâ hiç devreye giremez ya da yapay zekâ dururken NS açılamazdı.
    try {
      await track.restartTrack(o);
      errs.add('restart');
      Denoiser.applyError = errs.join('+');
      return true;
    } catch (e) {
      errs.add(Denoiser.shortError(e));
      Denoiser.applyError = errs.join('+');
      return false;
    }
  }

  /// HD (1080p) tercihini kaydeder; yayındaki kamera varsa yeni ayarla yeniden yayınlar (görüntü kısa bir an kesilir).
  /// Yayında kamera yoksa bir sonraki açılışta geçerli olur.
  ///
  /// Kodlayıcı ayarları (katman boyutları ve bit hızları) yayın açılırken belirlenir, sonradan değişmez. Yalnız kamerayı
  /// yeniden başlatmak 1080p görüntüyü 720p'nin bit hızıyla gönderiyordu: HD açılınca görüntü daha bulanık oluyordu.
  Future<void> _setHdVideo(bool v) async {
    await EffectPrefs.setHdVideo(v);
    if (!_isVideo) return;
    final lp = _lk?.localParticipant;
    final pub = lp?.getTrackPublicationBySource(lk.TrackSource.camera);
    if (lp == null || pub == null) return;
    try {
      await lp.removePublishedTrack(pub.sid);
    } catch (_) {/* bağlantı o anda kopmuş: yeni bağlantı güncel ayarla kurulur */}
    await _syncPublish();
  }
}
