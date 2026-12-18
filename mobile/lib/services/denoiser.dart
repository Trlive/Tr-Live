import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:livekit_client/livekit_client.dart' show AudioProcessingException; // ignore: experimental_member_use
import 'package:trlive_voice/trlive_voice.dart';

import '../hybrid/feature_flags/feature_flags.dart';
import 'fx_load.dart';
import 'headset_audio.dart';
import 'music_service.dart';

/// Yapay zekâ gürültü engelleme (RNNoise 0.2, yerel eklenti `yerel/trlive_voice`) ve akıllı müzik koruma.
///
/// ## Kullanıcı arayüzü
/// Tek anahtar: **Gürültü engelleme: AÇIK / KAPALI** (kalıcı tercih [AudioProfiles] içinde; oda değişse ve uygulama
/// kapanıp açılsa da korunur). AÇIK = yapay zekâ motoru + otomatik sahne analizi; KAPALI = yapay zekâ kapalı, WebRTC
/// gürültü bastırması kapalı, WebRTC'nin denetleyebildiği yerleşik NS efekti kapalı; yankı giderme (AEC) ve otomatik
/// ses düzeyi (AGC) açık. Geçiş mikrofon izini yeniden başlatmaz (ses kesilmez).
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
/// - KAPALI: uygulamanın açtığı hiçbir NS yok (üreticinin ses katmanı için aşağıdaki sınıra bakın).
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
/// ## Akıllı müzik koruma (sunucu bayrağı `trlive_smart_music_preservation`, varsayılan KAPALI)
/// Açıkken yerel sahne sınıflandırıcı müzik/karma sahnede RNNoise bant kazancına alt sınır koyar (müzik daha az
/// bastırılır). Otomatik kısma (ducking) YOKTUR; oyuncu ses düzeyine dokunulmaz. Oda müziği hoparlörden çalıyorsa
/// (kulaklık yok) mikrofona sızan müzik korunmaz — yankı gibi geri dönmesin diye bastırma tam çalışır.
///
/// ## Derleme anahtarları (acil durum; varsayılan açık)
/// `--dart-define=TRLIVE_AI_NOISE_SUPPRESSION=false`: yapay zekâ motoru hiç başlatılmaz (AÇIK = WebRTC NS).
/// `--dart-define=TRLIVE_SMART_MUSIC_PRESERVATION=false`: müzik koruma sunucu bayrağından bağımsız kapalı.
/// Gürültü engellemenin gerçek durumu (kullanıcıya gösterilir).
enum NsStatus {
  /// Anahtar KAPALI: uygulamanın denetleyebildiği NS'lerin hepsi kapalı.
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

  /// Sunucu bayrağı (migration 143; varsayılan kapalı, %0).
  static const musicFlag = 'trlive_smart_music_preservation';

  /// Yapay zekâ gürültü engelleme sunucu bayrağı (v2.179.0). VARSAYILAN KAPALI: sunucuda bu anahtar yoksa ya da kapalıysa
  /// yapay zekâ motoru hiç başlatılmaz, mikrofon kancası takılmaz, WebRTC işleme ayarına ve telefonun yerleşik NS'sine
  /// dokunulmaz — ses zinciri v2.163.6 (gürültü engelleme çalışmalarından önceki son sürüm) ile BİREBİR aynıdır.
  /// Açmak için yönetim panelinde (Özellik bayrakları) bu anahtar oluşturulur; önce seçili test hesaplarıyla
  /// (allow_user_ids) cihazda dinlenerek denenmelidir. Gerekçe: docs/SES_KALITESI_GERI_YUKLEME.md.
  static const aiFlag = 'trlive_ai_noise_suppression';

  /// Programatik kapatma (testler / tanı). Kalıcı kullanıcı tercihi [AudioProfiles]'tadır.
  static bool enabled = true;
  static int _users = 0; // açık oda sayısı (küçültülmüş oda + yeni oda geçişi)
  static bool _profileAllows = true; // gürültü engelleme AÇIK mı
  static ApplyWebRtcProcessing? _apply;
  static AiNoiseController? _ctl;
  static int _deadlineStrikes = 0; // bu oturumda cihazın gerçek zamanda yetişemediği deneme sayısı
  static MethodChannelVoiceEngine _ch = MethodChannelVoiceEngine();
  static bool? _musicSent, _bleedSent;
  static bool _listening = false;

  /// Yalnız Android (ve derleme anahtarı açıkken): yerel motor bu cihazda var.
  static bool get supported => compiledIn && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Test: sunucu bayrağı yerine sabit değer (null = gerçek bayrak).
  @visibleForTesting
  static bool? aiFlagOverride;

  /// Yapay zekâ gürültü engelleme bu oturumda kullanılabilir mi: yerel motor var VE sunucu bayrağı açık.
  /// false iken bu sınıf ses zincirine hiçbir şekilde dokunmaz (bkz. [aiFlag]).
  static bool get aiAllowed => supported && (aiFlagOverride ?? Flags.on(aiFlag));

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
        return 'Durum: gürültü engelleme kapalı';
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

  /// Lisans kaydı (kütüphane APK içinde).
  static void registerLicenses() => registerTrliveVoiceLicenses();

  /// Test: yerel kanal yerine sahte kanal.
  @visibleForTesting
  static set channel(MethodChannelVoiceEngine c) => _ch = c;

  /// Oda ses bağlantısı kurulunca çağrılır. [applyProcessing] o odanın mikrofon izine WebRTC işleme ayarını uygular;
  /// [profileAllows] gürültü engellemenin AÇIK olup olmadığı.
  static Future<void> roomStarted({ApplyWebRtcProcessing? applyProcessing, bool profileAllows = true}) async {
    _users++;
    if (applyProcessing != null) _apply = applyProcessing;
    _profileAllows = profileAllows;
    if (!aiAllowed) {
      // Bayrak kapalı: v2.163.6 zinciri. İz, oda ayarındaki yakalama seçenekleriyle başladı; burada hiçbir şey uygulanmaz.
      _refreshStatus();
      return;
    }
    _listen(true);
    await _sync(retry: true); // yeni oda: önceki odada geri dönülmüş olsa da bir kez yeniden denenir
    await applyNow();
    _refreshStatus();
  }

  /// Oda kapanınca çağrılır.
  static Future<void> roomStopped() async {
    if (_users > 0) _users--;
    await _sync();
    if (_users == 0) {
      _apply = null;
      _listen(false);
    }
    _refreshStatus();
  }

  static Future<void> setEnabled(bool v) async {
    enabled = v;
    await _sync();
  }

  /// Gürültü engelleme anahtarı değişti (KAPALI'da yapay zekâ ve tüm NS kapalı). Ardından [applyNow] çağrılmalı.
  static Future<void> profileChanged({required bool profileAllows}) async {
    _profileAllows = profileAllows;
    await _sync();
  }

  /// Geçerli durumu (AÇIK/KAPALI + yapay zekâ etkin mi) yayındaki mikrofon izine ve telefonun yerleşik NS'sine
  /// çalışma anında uygular. İz yeniden başlatılmaz.
  static Future<void> applyNow() async {
    if (!aiAllowed || _users == 0) return;
    await _applyCurrent(webRtcNsReplaced);
  }

  /// Mikrofon izi yeniden oluşturuldu (koltuğa yeniden oturma / yeniden yayın): yeni iz [_audioOptions] ile başlar;
  /// yapay zekâ etkinse WebRTC NS ve telefonun NS'si yeniden kapatılır.
  static Future<void> trackRecreated() async {
    if (!aiAllowed) return;
    final c = _ctl;
    if (c != null && c.webRtcNsReplaced) {
      await c.reassert();
    } else {
      await _platformNs(_profileAllows && !webRtcNsReplaced);
    }
  }

  static Future<bool> _applyCurrent(bool aiActive) async {
    final f = _apply;
    if (f == null) return true; // oda yok: sonraki iz yakalama ayarıyla başlar
    final ok = await f(aiActive);
    // Telefonun yerleşik NS'si: yalnız AÇIK ve yapay zekâ etkin DEĞİLKEN (WebRTC'nin kendi NS seçimi) açık kalabilir.
    await _platformNs(_profileAllows && !aiActive);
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
      _deadlineStrikes++;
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
      c.state.addListener(_refreshStatus); // doğrulama -> etkin / geri dönüş anında satır güncellenir
    }
    final st = c.state.value;
    if (st == AiNoiseState.off || (retry && st == AiNoiseState.fallback)) await c.enable();
  }

  // ---------------- akıllı müzik koruma ----------------

  /// Mikrofona hoparlörden oda müziği sızıyor mu: müzik çalıyor, bu cihazda sesi açık ve kulaklık yok.
  /// (Oda müziği just_audio medya yolundan çalar; WebRTC yankı gidericinin referansında YOKTUR.)
  static bool musicBleeds({required bool playing, required bool muted, required double volume, required bool headset}) =>
      playing && !muted && volume > 0.01 && !headset;

  /// Müzik koruma istenen durum: derleme anahtarı + sunucu bayrağı + gürültü engelleme AÇIK + oda açık.
  static bool get musicWanted => aiAllowed && musicCompiledIn && Flags.on(musicFlag) && _profileAllows && _users > 0;

  static Future<void> _syncMusic() async {
    // Yapay zekâ kapalıyken (bayrak) yerel motora hiç çağrı gitmez; daha önce bir şey gönderilmişse kapatılır.
    if (!supported || (!aiAllowed && _musicSent != true && _bleedSent != true)) return;
    final want = musicWanted;
    final ms = MusicService.instance;
    final bleed = aiAllowed && musicBleeds(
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
    final ls = <Listenable>[ms.state, ms.muted, ms.volume, HeadsetAudio.instance.connected, Flags.revision];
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
