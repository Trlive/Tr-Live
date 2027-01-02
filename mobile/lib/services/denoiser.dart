import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' show AudioProcessingException; // ignore: experimental_member_use
import 'package:trlive_voice/trlive_voice.dart';

import 'app_visibility.dart';
import 'fx_load.dart';
import 'headset_audio.dart';
import 'music_service.dart';

/// Yapay zekâ gürültü engelleme (RNNoise 0.2, yerel eklenti `yerel/trlive_voice`) ve akıllı müzik koruma.
///
/// ## Kullanıcı arayüzü
/// Tek anahtar: **Gürültü engelleme: AÇIK / KAPALI** (kalıcı tercih [AudioProfiles] içinde; varsayılan KAPALI).
/// WebRTC gürültü bastırması HER ZAMAN kendiliğinden açıktır (v2.163.6 zinciri). Anahtar yalnız yapay zekâyı açar:
/// AÇIK = RNNoise + otomatik sahne analizi, WebRTC NS'nin YERİNE geçer (iki NS üst üste çalışmaz). KAPALI = zincire
/// hiç dokunulmaz. Geçiş mikrofon izini yeniden başlatmaz (ses kesilmez). Sunucu bayrağı yoktur.
///
/// ## Nerede çalışır (Android)
/// LiveKit'in kullandığı flutter_webrtc örneğinin mikrofon "işleme sonrası" kancasında: WebRTC ses işleme modülünün
/// (AEC3, AGC, düşük frekans süzgeci) çıktısı Opus kodlayıcıya gitmeden hemen önce RNNoise'tan geçer. İkinci bir
/// mikrofon yakalama, ikinci bir WebRTC oturumu ya da ikinci bir yankı giderici yoktur. Uzaktan gelen ses (çalma yolu)
/// ve oda müziği (just_audio medya yolu) bu bastırıcıdan GEÇMEZ.
///
/// ## Tek gürültü bastırıcı (gizli zincir yok)
/// - Yapay zekâ etkin: WebRTC NS KAPALI + WebRTC'nin denetleyebildiği yerleşik NS efekti KAPALI (setPlatformNs).
///   Uygulamanın açtığı tek NS RNNoise'tur (üreticinin ses katmanı için aşağıdaki sınıra bakın).
/// - AÇIK ama yapay zekâ çalışamıyor (yükleme hatası, cihaz yetişemedi, doğrulanıyor): WebRTC'nin kendi NS'si (cihaz
///   destekliyorsa yerleşik, değilse yazılım — WebRTC ikisinden birini seçer). Önceki "Dengeli" davranışı.
/// - KAPALI: yapay zekâ yok; WebRTC NS (standart) açık, zincir v2.163.6 ile aynı.
///
/// ## Sınır: telefonun kendi ses işlemesi
/// Uygulama yalnız WebRTC'nin gördüğü Android NoiseSuppressor efektini kapatabilir. WebRTC (m150, WebRtcAudioEffects)
/// AOSP'nin yazılım NS'sini "desteklenmiyor" sayar ve hiç oluşturmaz; üreticinin ses donanım katmanının (HAL) görüşme
/// kaydına (VOICE_COMMUNICATION) kendiliğinden uyguladığı işleme de uygulamalara gösterilmez. Bu yüzden "telefonda hiçbir
/// NS yok" GARANTİ EDİLMEZ: `setPlatformNs` sonucundaki `supported=false` / `active=false` yalnız WebRTC'nin gördüğü
/// efekti anlatır. Kayıt yolu anahtarla DEĞİŞMEZ (v2.172.0; bkz. AudioProcessing): her zaman tek kanallı standart
/// sesli iletişim yolu ve AEC. Gerçek durum ancak cihazda dinlenerek doğrulanır.
/// - [AiNoiseController] NS'yi ancak kancadan gerçekten mikrofon sesi geçtiği doğrulandıktan sonra kapatır; herhangi
///   bir hata/gecikmede RNNoise bırakılır ve WebRTC NS geri açılır; mikrofon kesilmez.
///
/// ## Kullanıcıya gösterilen durum ([status])
/// Anahtarın altında tek satır: yapay zekâ çalışıyor / başlatılıyor / yedek WebRTC NS (motor hatası, desteklenmeyen
/// ses biçimi, cihaz yetişemedi) / kapalı. Yedek motor gizlenmez. Ses ya da konuşma içeriği tutulmaz.
///
/// ## Akıllı müzik koruma (kendiliğinden; yalnız yapay zekâ açıkken)
/// Yapay zekâ çalışırken yerel sahne sınıflandırıcı müzik/karma sahnede RNNoise bant kazancına alt sınır koyar (müzik daha az
/// bastırılır). Otomatik kısma (ducking) YOKTUR; oyuncu ses düzeyine dokunulmaz. Oda müziği hoparlörden çalıyorsa
/// (kulaklık yok) mikrofona sızan müzik korunmaz — yankı gibi geri dönmesin diye bastırma tam çalışır.
///
/// ## Derleme anahtarları (acil durum; varsayılan açık)
/// `--dart-define=TRLIVE_AI_NOISE_SUPPRESSION=false`: yapay zekâ motoru hiç başlatılmaz (AÇIK = WebRTC NS).
/// `--dart-define=TRLIVE_SMART_MUSIC_PRESERVATION=false`: müzik koruma kapalı.
/// Gürültü engellemenin gerçek durumu (kullanıcıya gösterilir).
enum NsStatus {
  /// Anahtar KAPALI: yapay zekâ kapalı, standart gürültü bastırma (WebRTC) açık.
  off,

  /// Yapay zekâ (RNNoise) çalışıyor; WebRTC NS kapalı.
  aiActive,

  /// Yapay zekâ başlatılıyor / doğrulanıyor; bu sırada WebRTC NS açık.
  aiStarting,

  /// Yapay zekâ çalışamadı (yükleme, kanca, hata); WebRTC NS açık.
  webRtcFallback,

  /// Mikrofon sesi yapay zekânın işleyemediği biçimde (ör. iki kanal); WebRTC NS açık.
  unsupportedFormat,

  /// Cihaz gerçek zamanda yetişemedi; WebRTC NS açık.
  devicePerformance,
}

class Denoiser {
  Denoiser._();

  static const bool compiledIn = bool.fromEnvironment('TRLIVE_AI_NOISE_SUPPRESSION', defaultValue: true);
  static const bool musicCompiledIn = bool.fromEnvironment('TRLIVE_SMART_MUSIC_PRESERVATION', defaultValue: true);

  /// Programatik kapatma (testler / tanı). Kalıcı kullanıcı tercihi [AudioProfiles]'tadır.
  static bool enabled = true;
  static int _users = 0; // açık oda sayısı (küçültülmüş oda + yeni oda geçişi)
  // Kullanıcının "Gürültü engelleme" anahtarı: yalnız yapay zekâyı açar. KAPALI iken (varsayılan) ses zincirine hiç
  // dokunulmaz; standart WebRTC gürültü bastırması yakalama ayarıyla zaten açıktır (v2.163.6 zinciri).
  static bool _profileAllows = false;
  static bool _chainTouched = false; // bu oda oturumunda işleme ayarı / yerleşik NS en az bir kez değiştirildi mi
  static ApplyWebRtcProcessing? _apply;
  static AiNoiseController? _ctl;
  static int _deadlineStrikes = 0; // bu oturumda cihazın gerçek zamanda yetişemediği deneme sayısı
  static MethodChannelVoiceEngine _ch = MethodChannelVoiceEngine();
  static bool? _musicSent, _bleedSent;
  static bool _listening = false;

  /// Yedeğe düşen yapay zekâ kendiliğinden yeniden denenir. Eskiden bir kez düşünce (başka uygulamadayken telefon uygulamayı
  /// yavaşlatınca, mikrofonu bir an kaybedince) odadan çıkıp girene kadar bir daha denenmiyordu: anahtar AÇIK görünüyor ama
  /// yapay zekâ çalışmıyordu. Bir odada en çok üç kez; uygulamaya her dönüşte sayım baştan başlar.
  static const List<Duration> retryAfter = [Duration(seconds: 4), Duration(seconds: 20), Duration(seconds: 60)];
  static int _retries = 0;
  static Timer? _retryTimer;
  static bool _slowInBackground = false; // "yetişemedi" kararı uygulama arkadayken verildi: cihazın gerçek gücünü göstermez

  /// Yalnız Android (ve derleme anahtarı açıkken): yerel motor bu cihazda var.
  static bool get supported => compiledIn && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Yapay zekâ gürültü engelleme bu cihazda kullanılabilir mi (yerel motor var). Sunucu bayrağı yoktur.
  static bool get aiAllowed => supported;

  /// WebRTC NS şu an RNNoise lehine kapalı mı? Mikrofon izi yeniden oluşturulurken yakalama ayarı buna göre seçilir.
  static bool get webRtcNsReplaced => _ctl?.webRtcNsReplaced ?? false;

  /// Tanı: denetleyici durumu, son geri dönüş nedeni ve son yerel sayaçlar (sahne, müzik alt sınırı...).
  static AiNoiseState get state => _ctl?.state.value ?? AiNoiseState.off;
  static String? get lastReason => _ctl?.lastReason;
  static VoiceEngineStats get lastStats => _ctl?.lastStats ?? VoiceEngineStats.none;

  /// Kullanıcıya gösterilecek durum; null = gösterilmez (Android dışı / derleme anahtarı kapalı / oda yok).
  static final ValueNotifier<NsStatus?> status = ValueNotifier<NsStatus?>(null);

  /// Mikrofon izine işleme ayarı uygulanırken alınan son hata(lar) (kısa kod; ör. "invalidCombination+restart").
  /// Ses ya da kişisel veri içermez; yalnız yedeğe düşülen durumda tanı için gösterilir.
  static String? applyError;

  /// Hata nesnesinden kısa kod (karartılmış derlemede sınıf adı kullanılmaz).
  static String shortError(Object e) {
    if (e is AudioProcessingException) return e.reason.name; // ignore: experimental_member_use
    if (e is TimeoutException) return 'timeout';
    final s = e.toString();
    return s.length > 32 ? s.substring(0, 32) : s;
  }

  /// Yedek motor durumlarında satırın sonuna eklenen kısa tanı kodu (neden + uygulama hatası); diğer durumlarda null.
  static String? statusCode(NsStatus s) {
    if (s == NsStatus.aiActive || s == NsStatus.aiStarting || s == NsStatus.off) return null;
    final parts = <String>[
      if ((_ctl?.lastReason ?? '').isNotEmpty) _ctl!.lastReason!,
      if ((applyError ?? '').isNotEmpty) applyError!,
    ];
    if (parts.isEmpty) return null;
    final c = parts.join(' / ');
    return c.length > 60 ? c.substring(0, 60) : c;
  }

  /// Durum satırı metni (Türkçe kaynak; arayüz tx() ile çevirir).
  static String statusText(NsStatus s) {
    switch (s) {
      case NsStatus.off:
        return 'Durum: standart gürültü engelleme (WebRTC) açık';
      case NsStatus.aiActive:
        return 'Durum: yapay zekâ gürültü engelleme çalışıyor';
      case NsStatus.aiStarting:
        return 'Durum: yapay zekâ başlatılıyor (bu sırada standart gürültü engelleme açık)';
      case NsStatus.webRtcFallback:
        return 'Durum: yapay zekâ çalışmıyor, standart gürültü engelleme (WebRTC) açık';
      case NsStatus.unsupportedFormat:
        return 'Durum: ses biçimi desteklenmiyor, standart gürültü engelleme (WebRTC) açık';
      case NsStatus.devicePerformance:
        return 'Durum: cihaz yetişemedi, standart gürültü engelleme (WebRTC) açık';
    }
  }

  /// Şu anki gerçek durum (saf hesap; [status] bununla güncellenir).
  @visibleForTesting
  static NsStatus? computeStatus() {
    if (!aiAllowed || _users == 0) return null;
    if (!_profileAllows) return NsStatus.off;
    if (_deadlineStrikes >= 2) return NsStatus.devicePerformance;
    final c = _ctl;
    if (!enabled || c == null) return NsStatus.webRtcFallback;
    switch (c.state.value) {
      case AiNoiseState.active:
        return NsStatus.aiActive;
      case AiNoiseState.off:
      case AiNoiseState.starting:
      case AiNoiseState.verifying:
        return NsStatus.aiStarting;
      case AiNoiseState.fallback:
        final r = c.lastReason ?? '';
        if (r == 'deadline') return NsStatus.devicePerformance;
        if (r == 'format') return NsStatus.unsupportedFormat;
        return NsStatus.webRtcFallback;
    }
  }

  static void _refreshStatus() => status.value = computeStatus();

  /// Denetleyicinin durumu değişti: satır tazelenir; yedeğe düşüldüyse yeniden deneme planlanır.
  static void _onState() {
    _refreshStatus();
    final c = _ctl;
    if (c == null || c.state.value != AiNoiseState.fallback) return;
    if (c.lastReason == 'deadline' && !AppVisibility.isForeground) _slowInBackground = true;
    _planRetry();
  }

  static void _planRetry() {
    if (_retryTimer != null || _retries >= retryAfter.length || _users == 0 || !_profileAllows) return;
    if (_ctl?.lastReason == 'format') return; // telefonun ses biçimi uymuyor: yeniden denemek sonucu değiştirmez
    _retryTimer = Timer(retryAfter[_retries], () {
      _retryTimer = null;
      _retries++;
      // Uygulama arkadayken denenmez (yine yavaşlatılır); dönüşte [appResumed] dener.
      if (_users > 0 && _profileAllows && AppVisibility.isForeground) unawaited(_revive());
    });
  }

  static Future<void> _revive() async {
    await _sync(retry: true);
    await applyNow();
  }

  /// Uygulama başka bir uygulamadan dönüp öne geldi: anahtar AÇIK ise yapay zekâ gerçekten çalışır hâle getirilir; çalışıyorsa
  /// işleme ayarı mikrofona yeniden uygulanır (başka uygulama telefonun ses zincirini değiştirmiş olabilir).
  static Future<void> appResumed() async {
    if (!aiAllowed || _users == 0 || !_profileAllows) return;
    _retryTimer?.cancel();
    _retryTimer = null;
    _retries = 0;
    await _revive();
  }

  /// Lisans kaydı (kütüphane APK içinde).
  static void registerLicenses() => registerTrliveVoiceLicenses();

  /// Test: yerel kanal yerine sahte kanal.
  @visibleForTesting
  static set channel(MethodChannelVoiceEngine c) => _ch = c;

  /// Test: her deneme temiz başlar (denetleyicinin sırası önceki denemenin sahte saatine bağlı kalmaz).
  @visibleForTesting
  static void debugReset() {
    _retryTimer?.cancel();
    _retryTimer = null;
    _ctl = null;
    _apply = null;
    _users = _retries = _deadlineStrikes = 0;
    _profileAllows = _chainTouched = _slowInBackground = false;
    _musicSent = _bleedSent = null;
  }

  /// Oda ses bağlantısı kurulunca çağrılır. [applyProcessing] o odanın mikrofon izine WebRTC işleme ayarını uygular;
  /// [profileAllows] "Gürültü engelleme" anahtarı (yapay zekâ) AÇIK mı.
  static Future<void> roomStarted({ApplyWebRtcProcessing? applyProcessing, bool profileAllows = false}) async {
    _users++;
    if (applyProcessing != null) _apply = applyProcessing;
    _profileAllows = profileAllows;
    if (!aiAllowed) {
      _refreshStatus();
      return;
    }
    _listen(true);
    if (!_profileAllows) {
      // Yapay zekâ KAPALI: v2.163.6 zinciri. İz standart yakalama ayarıyla (WebRTC NS açık) başladı; hiçbir şey uygulanmaz.
      _refreshStatus();
      return;
    }
    await _sync(retry: true); // yeni oda: önceki odada geri dönülmüş olsa da bir kez yeniden denenir
    await applyNow();
    _refreshStatus();
  }

  /// Oda kapanınca çağrılır.
  static Future<void> roomStopped() async {
    if (_users > 0) _users--;
    if (_users == 0) {
      _retryTimer?.cancel();
      _retryTimer = null;
      _retries = 0;
    }
    await _sync();
    if (_users == 0) {
      _apply = null;
      _chainTouched = false;
      _listen(false);
    }
    _refreshStatus();
  }

  static Future<void> setEnabled(bool v) async {
    enabled = v;
    await _sync();
  }

  /// "Gürültü engelleme" anahtarı değişti (AÇIK = yapay zekâ; KAPALI = yalnız standart WebRTC NS). Ardından [applyNow].
  static Future<void> profileChanged({required bool profileAllows}) async {
    _profileAllows = profileAllows;
    await _sync();
  }

  /// Geçerli durumu (AÇIK/KAPALI + yapay zekâ etkin mi) yayındaki mikrofon izine ve telefonun yerleşik NS'sine
  /// çalışma anında uygular. İz yeniden başlatılmaz.
  static Future<void> applyNow() async {
    if (!aiAllowed || _users == 0) return;
    // Yapay zekâ hiç açılmadıysa zincir başlangıçtaki gibidir: dokunulmaz (v2.163.6 ile birebir).
    if (!_profileAllows && !_chainTouched) return;
    await _applyCurrent(webRtcNsReplaced);
  }

  /// Mikrofon izi yeniden oluşturuldu (koltuğa yeniden oturma / yeniden yayın): yeni iz [_audioOptions] ile başlar;
  /// yapay zekâ etkinse WebRTC NS ve telefonun NS'si yeniden kapatılır. Değilse yeni iz zaten standart ayardadır.
  static Future<void> trackRecreated() async {
    if (!aiAllowed) return;
    final c = _ctl;
    if (c != null && c.webRtcNsReplaced) await c.reassert();
  }

  static Future<bool> _applyCurrent(bool aiActive) async {
    final f = _apply;
    if (f == null) return true; // oda yok: sonraki iz yakalama ayarıyla başlar
    _chainTouched = true;
    final ok = await f(aiActive);
    // Telefonun yerleşik NS'si: yapay zekâ etkin değilken açık (standart zincir); etkinken kapalı (tek NS).
    await _platformNs(!aiActive);
    return ok;
  }

  static Future<void> _platformNs(bool on) async {
    if (!aiAllowed || _users == 0) return;
    try {
      await _ch.setPlatformNs(on).timeout(const Duration(seconds: 3));
    } catch (_) {/* eski yerel köprü / WebRTC hazır değil: sonraki iz yakalama ayarıyla başlar */}
  }

  static String _model() => (_deadlineStrikes == 0 && FxLoad.tier >= 2) ? 'default' : 'little';

  static Future<void> _sync({bool retry = false}) async {
    if (!supported) return;
    try {
      await _syncInner(retry: retry);
    } finally {
      _refreshStatus();
    }
  }

  static Future<void> _syncInner({required bool retry}) async {
    final want = aiAllowed && enabled && _profileAllows && _users > 0 && _deadlineStrikes < 2;
    unawaited(_syncMusic());
    var c = _ctl;
    if (!want) {
      if (c != null) await c.disable();
      return;
    }
    if (c != null && c.state.value == AiNoiseState.fallback && c.lastReason == 'deadline') {
      // Cihaz bu modelle yetişemedi: bir sonraki denemede daha hafif model (ikinci kez olursa bu oturumda denenmez).
      // Uygulama arkadayken olduysa sayılmaz: Android arkadaki uygulamayı yavaşlatır, telefon aslında yetişiyordur.
      if (!_slowInBackground) _deadlineStrikes++;
      _slowInBackground = false;
      _ctl = null;
      await c.dispose();
      c = null;
      if (_deadlineStrikes >= 2) return;
    }
    if (c == null) {
      c = _ctl = AiNoiseController(
        platform: _ch,
        applyProcessing: _applyCurrent,
        model: _model(),
      );
      c.state.addListener(_onState); // doğrulama -> etkin / geri dönüş anında satır güncellenir, gerekirse yeniden denenir
    }
    final st = c.state.value;
    if (st == AiNoiseState.off || (retry && st == AiNoiseState.fallback)) await c.enable();
  }

  // ---------------- akıllı müzik koruma ----------------

  /// Mikrofona hoparlörden oda müziği sızıyor mu: müzik çalıyor, bu cihazda sesi açık ve kulaklık yok.
  /// (Oda müziği just_audio medya yolundan çalar; WebRTC yankı gidericinin referansında YOKTUR.)
  static bool musicBleeds({required bool playing, required bool muted, required double volume, required bool headset}) =>
      playing && !muted && volume > 0.01 && !headset;

  /// Müzik koruma istenen durum (kendiliğinden): yapay zekâ anahtarı AÇIK + oda açık. Sunucu bayrağı yoktur.
  static bool get musicWanted => aiAllowed && musicCompiledIn && _profileAllows && _users > 0;

  static Future<void> _syncMusic() async {
    // Yapay zekâ kapalıyken yerel motora hiç çağrı gitmez; daha önce bir şey gönderilmişse kapatılır.
    if (!supported || (!_profileAllows && _musicSent != true && _bleedSent != true)) return;
    final want = musicWanted;
    final ms = MusicService.instance;
    final bleed = aiAllowed && _profileAllows && musicBleeds(
      playing: ms.state.value?['status'] == 'playing',
      muted: ms.muted.value,
      volume: ms.volume.value,
      headset: HeadsetAudio.instance.connected.value,
    );
    try {
      if (_bleedSent != bleed) {
        _bleedSent = bleed;
        await _ch.setMusicBleed(bleed).timeout(const Duration(seconds: 3));
      }
      if (_musicSent != want) {
        _musicSent = want;
        await _ch.setMusicMode(want).timeout(const Duration(seconds: 3));
      }
    } catch (_) {
      _musicSent = _bleedSent = null; // bir sonraki değişiklikte yeniden denenir
    }
  }

  static void _onChange() => unawaited(_syncMusic());

  static void _listen(bool on) {
    if (on == _listening || !supported) return;
    _listening = on;
    final ms = MusicService.instance;
    final ls = <Listenable>[ms.state, ms.muted, ms.volume, HeadsetAudio.instance.connected];
    for (final l in ls) {
      if (on) {
        l.addListener(_onChange);
      } else {
        l.removeListener(_onChange);
      }
    }
    if (!on) unawaited(_syncMusic()); // oda kapandı: koruma kapalı
  }
}
