import 'dart:async';
import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:livekit_client/livekit_client.dart' as lk;

/// Odadaki **tüm** sesin tek sahibi.
///
/// ## Çözdüğü iki sorun
///
/// Bir sesli odada iki ayrı ses yolu vardı:
///
/// * **Görüşme yolu** — LiveKit/WebRTC mikrofonu ve odadaki konuşmaları buradan taşır. Android'de
///   bu `voiceCommunication` kullanımıdır; Bluetooth kulaklıkta SCO (görüşme) bağlantısı açılır.
/// * **Medya yolu** — oda müziği ve hediye sesleri `just_audio` ile buradan çalıyordu
///   (`usage: media`). Bluetooth kulaklıkta bu A2DP (müzik) bağlantısıdır.
///
/// Çoğu telefon SCO ile A2DP'yi **aynı anda** kullanamaz. İkisi birden istenince biri susar:
/// kullanıcı "kulaklıkta uygulama sesi gelmiyor" der. (1. sorun)
///
/// Daha kötüsü: yankı gidericinin (AEC) iptal edebilmesi için sesin **referans olarak görünmesi**
/// gerekir. Yankı giderici yalnızca görüşme yolundan çıkan sesi bilir. Medya yolundan çıkan müzik
/// ve hediye sesi hoparlörden çıkıp mikrofona geri girdiğinde AEC onu tanımaz ve **iptal edemez**:
/// karşı taraf odanın müziğini yankı olarak duyar. (2. sorun)
///
/// ## Çözüm
///
/// Oda açıkken uygulamanın bütün sesi görüşme yoluna alınır. Böylece:
/// tek Bluetooth bağlantısı kullanılır (kulaklık sorunu biter) ve müzik/hediye sesi yankı
/// gidericinin referansına girer (yankı biter).
///
/// **Bedeli dürüstçe:** Bluetooth kulaklıkta görüşme bağlantısı dar bantlıdır; müzik hoparlördeki
/// kadar "hi-fi" duyulmaz. Sesli sohbet uygulamasında doğru takas budur — karşı tarafa yankı
/// gitmesindense müzik biraz daha tok duyulur. Kablolu kulaklık ve hoparlör için "fark yoktur" denemez:
/// görüşme kullanımında (voiceCommunication / speech) Android, üreticiye göre konuşmaya yönelik son işleme,
/// tek kanala (mono) indirme ve görüşme ses düzeyi uygulayabilir. Bu, gerçek cihazda ÖLÇÜLMEDİ
///
/// Sorun çıkarsa panelden `voiceAudioPath` kapatılır; uygulama eski davranışa (medya yolu) döner.
/// Bunun için yeni APK gerekmez.
class RoomAudio {
  RoomAudio._();

  /// Oda açıkken sesin görüşme yolundan çalınıp çalınmadığı. Çalarlar (müzik, hediye) bunu dinler:
  /// değer değişince yeni ses yolunu kullanmak için kendilerini yeniden kurarlar.
  static final ValueNotifier<bool> voicePath = ValueNotifier<bool>(false);

  /// Sunucudan gelen ayar (panel → Uygulama ayarları). Oda açılmadan önce yazılır.
  static bool enabled = true;

  /// Telefonun ses seviyesi en altta mı (oda açıkken). Odada ses görüşme kanalından çalar ve Android bu kanalı çoğu
  /// telefonda sıfıra indirmez (en düşük seviye hâlâ duyulur). Kullanıcı sesi sonuna kadar kısınca konuşmalar, oda
  /// müziği ve hediye sesleri uygulama tarafından tamamen susturulur; bir kademe açınca geri gelir.
  static final ValueNotifier<bool> systemSilent = ValueNotifier<bool>(false);
  static StreamSubscription<dynamic>? _volSub;
  static const _volume = EventChannel('trlive/call_volume');

  static void _watchVolume(bool on) {
    if (!on) {
      _volSub?.cancel();
      _volSub = null;
      systemSilent.value = false;
      return;
    }
    if (_volSub != null || kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    try {
      _volSub = _volume.receiveBroadcastStream().listen((v) => systemSilent.value = v == true, onError: (_) {});
    } catch (_) {/* eski APK: kanal yok */}
  }

  /// Odada şu an biri konuşuyor mu (ses sunucusunun "konuşanlar" bildirimi). Konuşma varken yalnız HEDİYE/ARAÇ
  /// efekt sesleri kısılır ([effectVolume]); konuşma bitince [_duckHold] kadar sonra geri açılır.
  /// ODA MÜZİĞİ KISILMAZ (ürün kararı, 2.163.7 denetimi): müzik düzeyini yalnız kullanıcı ve DJ belirler.
  static final ValueNotifier<bool> speaking = ValueNotifier<bool>(false);
  static Timer? _duckTimer;
  static const _duckHold = Duration(milliseconds: 900);

  static void setSpeaking(bool v) {
    if (v) {
      _duckTimer?.cancel();
      _duckTimer = null;
      speaking.value = true;
      return;
    }
    if (!speaking.value || _duckTimer != null) return;
    _duckTimer = Timer(_duckHold, () {
      _duckTimer = null;
      speaking.value = false;
    });
  }

  /// Hediye / araç sesi düzeyi: normalde ve konuşma varken. Hediye videolarının sesi çoğu zaman çok yüksek
  /// kaydedilmiş; tam düzeyde çalınca konuşmaları bastırıyordu.
  static double get effectVolume => speaking.value ? 0.3 : 0.6;

  static int _rooms = 0;

  /// Şu an sesli/görüntülü odada mıyız (küçültülmüş oda dahil). Arka plan indirmeleri odadayken yavaşlar.
  static bool get inRoom => _rooms > 0;
  static AudioSession? _session;

  static Future<AudioSession> _ensure() async => _session ??= await AudioSession.instance;

  /// Oturum adımları sırayla çalışır: eski odanın kapanışı ile yeni odanın açılışı iç içe geçip birbirini ezmesin.
  /// Takılan bir adım ses sunucusuna bağlanmayı en çok 5 sn bekletir.
  static Future<void> _chain = Future<void>.value();
  @visibleForTesting
  static void debugReset() => _chain = Future<void>.value(); // her test kendi (sahte) saatinde başlar
  static Future<void> _inOrder(Future<void> Function() step) =>
      _chain = _chain.then((_) => step()).timeout(const Duration(seconds: 5), onTimeout: () {}).catchError((_) {});

  /// Oda açılınca çağrılır (ses sunucusuna bağlanmadan ÖNCE, oda ekranı başına BİR kez).
  /// Oda değiştirirken yeni oda, eskisi kapanmadan açılabilir: sayaçla korunur.
  static Future<void> enter() {
    _rooms++;
    _watchVolume(true);
    return _inOrder(() async {
      if (_rooms == 0) return; // beklerken odadan çıkıldı
      if (!_configured || voicePath.value != enabled) await _configure(enabled);
      await _openCall();
    });
  }

  /// Oda kapanınca çağrılır. Son oda da kapandıysa ses medya moduna döner
  /// (uygulamanın geri kalanında müzik/video normal kalitede çalsın).
  static Future<void> leave() async {
    if (_rooms > 0) _rooms--;
    if (_rooms > 0) return;
    _watchVolume(false);
    _duckTimer?.cancel();
    _duckTimer = null;
    speaking.value = false;
    await _inOrder(() async {
      if (_rooms > 0) return; // beklerken yeni oda açıldı: oturum onun
      await _closeCall();
      await _configure(false);
      _configured = false;
      try {
        await (await _ensure()).setActive(false);
      } catch (_) {/* desteklenmeyen cihaz */}
    });
  }

  static bool _configured = false;

  /// Android görüşme oturumu (ses kipi, hoparlör/kulaklık yönlendirmesi, ses odağı) oda boyunca BİZDEDİR.
  ///
  /// LiveKit'te bu oturum uygulama genelinde tektir ama sayaçsız yönetilir: `Room.connect` açar; HER `Room.disconnect`,
  /// `Room.dispose` ve başarısız `connect` kapatır. İkinci bir oda bağlantısı (görüntülü PK'da rakip yayın), başarısız ilk
  /// deneme ya da geç kapanan eski oda, süren odanın oturumunu da kapatıyordu: ses birden kısılıp boğuklaşıyor
  /// (ahize yolu), Bluetooth kulaklığın mikrofonu gidiyor ve kullanıcı odadan çıkıp girene kadar düzelmiyordu.
  /// [lk.AudioManager.setAudioSessionOptions] "elle yönetim"e geçirir: LiveKit oturuma artık dokunmaz, ayarlar aynıdır.
  static bool get _ownsCall => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<void> _openCall() async {
    if (!_ownsCall) return;
    // ignore: experimental_member_use
    await lk.AudioManager.instance.setAudioSessionOptions(const lk.AudioSessionOptions.communication());
  }

  static Future<void> _closeCall() async {
    if (!_ownsCall) return;
    // ignore: experimental_member_use
    await lk.AudioManager.instance.deactivateAudioSession();
  }

  static Future<void> _configure(bool voice) async {
    try {
      final s = await _ensure();
      await s.configure(voice ? _voiceConfig : _mediaConfig);
      await s.setActive(true);
      voicePath.value = voice;
      _configured = true;
    } catch (_) {
      // Ses oturumu kurulamadı (desteklenmeyen cihaz): oda yine çalışır, eski davranış sürer.
      voicePath.value = false;
    }
  }

  /// Görüşme yolu: ses, mikrofonla aynı hattan çıkar. Yankı giderici bu sesi referans olarak görür.
  static const _voiceConfig = AudioSessionConfiguration(
    avAudioSessionCategory: AVAudioSessionCategory.playAndRecord,
    avAudioSessionCategoryOptions: AVAudioSessionCategoryOptions.allowBluetooth,
    avAudioSessionMode: AVAudioSessionMode.voiceChat,
    androidAudioAttributes: AndroidAudioAttributes(
      contentType: AndroidAudioContentType.speech,
      usage: AndroidAudioUsage.voiceCommunication,
    ),
    // Arama gelince ses tamamen susar (kısılmaz): arama sinyalini CallGuard böyle yakalar.
    androidAudioFocusGainType: AndroidAudioFocusGainType.gain,
    androidWillPauseWhenDucked: false,
  );

  /// Medya yolu: oda kapalıyken (ve ayar kapalıyken) eski davranış.
  static const _mediaConfig = AudioSessionConfiguration(
    androidAudioAttributes: AndroidAudioAttributes(
      contentType: AndroidAudioContentType.music,
      usage: AndroidAudioUsage.media,
    ),
    androidAudioFocusGainType: AndroidAudioFocusGainType.gain,
    androidWillPauseWhenDucked: false,
  );

  /// Ses oturumu kesinti akışı (arama algılama). CallGuard kullanır.
  static Future<Stream<AudioInterruptionEvent>> interruptions() async => (await _ensure()).interruptionEventStream;
}
