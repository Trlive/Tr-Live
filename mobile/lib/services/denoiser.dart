import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:trlive_voice/trlive_voice.dart';

import 'fx_load.dart';

/// Yapay zekâ gürültü azaltma (RNNoise 0.2, yerel eklenti `yerel/trlive_voice`).
///
/// ## Nerede çalışır
/// LiveKit'in kullandığı flutter_webrtc örneğinin mikrofon "işleme sonrası" kancasında: WebRTC ses işleme modülünün
/// (yankı giderme AEC, otomatik ses düzeyi AGC, düşük frekans süzgeci) çıktısı gönderilmeden hemen önce RNNoise'tan
/// geçer. İkinci bir mikrofon yakalama, ikinci bir WebRTC oturumu ya da ikinci bir yankı giderici yoktur.
///
/// ## Güvenli geçiş (bkz. [AiNoiseController])
/// - RNNoise açıkken WebRTC gürültü bastırması (NS) KAPALI; RNNoise kapalıyken profilin NS ayarı aynen geçerlidir.
///   İki NS aynı anda çalışmaz. AEC ve AGC profilde ne ise o kalır.
/// - NS, ancak kancadan gerçekten mikrofon sesi geçtiği doğrulandıktan sonra kapatılır.
/// - Kütüphane/model yüklenemezse, biçim desteklenmezse, cihaz gerçek zamanda yetişemezse ya da herhangi bir hata
///   olursa RNNoise bırakılır ve WebRTC NS geri açılır; mikrofon kesilmez.
///
/// ## Özellik bayrağı
/// Varsayılan olarak AÇIKTIR (2.164.1): Android'de, "Hafif" dışındaki ses profillerinde kendiliğinden çalışır; kullanıcı
/// oda ayarlarından kapatabilir. Derlemede `--dart-define=TRLIVE_RNNOISE=false` verilirse tamamen kapanır ve davranış
/// eskisiyle birebir aynı olur (ayar anahtarı görünmez, NS profil ayarındadır).
/// Cihazda yetişemezse ya da hata olursa kendiliğinden bırakılır (yukarıdaki "Güvenli geçiş").
class Denoiser {
  Denoiser._();
  static const _key = 'ai_denoise';

  /// Derleme zamanı özellik bayrağı (varsayılan açık; `TRLIVE_RNNOISE=false` ile kapatılır).
  static const bool featureFlag = bool.fromEnvironment('TRLIVE_RNNOISE', defaultValue: true);

  static bool enabled = true;
  static bool _loaded = false;
  static int _users = 0; // açık oda sayısı (küçültülmüş oda + yeni oda geçişi)
  static bool _profileAllows = true;
  static ApplyWebRtcProcessing? _apply;
  static AiNoiseController? _ctl;
  static int _deadlineStrikes = 0; // bu oturumda cihazın gerçek zamanda yetişemediği deneme sayısı

  /// Yalnız Android ve özellik bayrağı açık derlemede.
  static bool get supported => featureFlag && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// WebRTC NS şu an RNNoise lehine kapalı mı? Mikrofon izi yeniden oluşturulurken yakalama ayarı buna göre seçilir.
  static bool get webRtcNsReplaced => _ctl?.webRtcNsReplaced ?? false;

  /// Tanı: denetleyici durumu ve son geri dönüş nedeni.
  static AiNoiseState get state => _ctl?.state.value ?? AiNoiseState.off;
  static String? get lastReason => _ctl?.lastReason;

  /// Lisans kaydı (kütüphane APK içinde olduğu için bayraktan bağımsız).
  static void registerLicenses() => registerTrliveVoiceLicenses();

  static Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      enabled = (await SharedPreferences.getInstance()).getBool(_key) ?? true;
    } catch (_) {}
  }

  /// Oda ses bağlantısı kurulunca çağrılır. [applyProcessing] o odanın mikrofon izine WebRTC işleme ayarını uygular;
  /// [profileAllows] seçili ses profilinin yapay zekâ bastırmaya izin verip vermediği (Hafif: hayır).
  static Future<void> roomStarted({ApplyWebRtcProcessing? applyProcessing, bool profileAllows = true}) async {
    _users++;
    if (applyProcessing != null) _apply = applyProcessing;
    _profileAllows = profileAllows;
    await _sync(retry: true); // yeni oda: önceki odada geri dönülmüş olsa da bir kez yeniden denenir
  }

  /// Oda kapanınca çağrılır.
  static Future<void> roomStopped() async {
    if (_users > 0) _users--;
    await _sync();
    if (_users == 0) _apply = null;
  }

  static Future<void> setEnabled(bool v) async {
    enabled = v;
    try {
      await (await SharedPreferences.getInstance()).setBool(_key, v);
    } catch (_) {}
    await _sync();
  }

  /// Ses profili değişti (Hafif'te yapay zekâ bastırma kapalı).
  static Future<void> profileChanged({required bool profileAllows}) async {
    _profileAllows = profileAllows;
    await _sync();
  }

  /// Mikrofon izi yeniden oluşturuldu (profil değişimi / yeniden yayın): yeni iz profilin ayarıyla başladığı için
  /// geçerli duruma uygun WebRTC işleme yeniden uygulanır.
  static Future<void> trackRecreated() async {
    final c = _ctl;
    if (c != null && c.webRtcNsReplaced) await c.reassert();
  }

  static Future<bool> _applyCurrent(bool aiActive) async {
    final f = _apply;
    if (f == null) return true; // oda yok: sonraki iz yakalama ayarıyla başlar
    return f(aiActive);
  }

  static String _model() => (_deadlineStrikes == 0 && FxLoad.tier >= 2) ? 'default' : 'little';

  static Future<void> _sync({bool retry = false}) async {
    if (!supported) return;
    await load();
    final want = enabled && _profileAllows && _users > 0 && _deadlineStrikes < 2;
    var c = _ctl;
    if (!want) {
      if (c != null) await c.disable();
      return;
    }
    if (c != null && c.state.value == AiNoiseState.fallback && c.lastReason == 'deadline') {
      // Cihaz bu modelle yetişemedi: bir sonraki denemede daha hafif model (ikinci kez olursa bu oturumda denenmez).
      _deadlineStrikes++;
      await c.dispose();
      _ctl = c = null;
      if (_deadlineStrikes >= 2) return;
    }
    c ??= _ctl = AiNoiseController(
      platform: MethodChannelVoiceEngine(),
      applyProcessing: _applyCurrent,
      model: _model(),
    );
    final st = c.state.value;
    if (st == AiNoiseState.off || (retry && st == AiNoiseState.fallback)) await c.enable();
  }
}
