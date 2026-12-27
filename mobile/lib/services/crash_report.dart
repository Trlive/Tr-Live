import 'dart:async';
import 'package:flutter/services.dart';
import '../version.dart';
import 'error_log.dart';
import 'room_audio.dart';

/// Uygulamanın önceki kapanışlarının nedenini (çökme, bellek yetersizliği, donma) Android'den okur ve
/// Yönetim > Hata kayıtları'na gönderir. "Uygulama durdu" penceresiyle kapanmalar Dart hatası olmadığı için
/// başka türlü kayda düşmez. Eski derlemelerde (yöntem yok) sessizce geçer.
class CrashReport {
  CrashReport._();
  static bool _done = false;

  /// Bellek dökümü dakikada bir sisteme bırakılır; uygulama kapanırsa Android bunu kapanış nedeniyle birlikte geri verir
  /// ("not=…"): hangi sürüm, odada mıydı, belleği ne doldurmuştu. Diske yazılmaz, sunucuya gitmez.
  static void _note() => const MethodChannel('trlive/device')
      .invokeMethod<void>('memNote', '$kAppVersion ${RoomAudio.inRoom ? 'oda' : 'ana'}')
      .catchError((Object _) {});

  static Future<void> collect() async {
    if (_done) return;
    _done = true;
    Timer(const Duration(seconds: 15), _note);
    Timer.periodic(const Duration(minutes: 1), (_) => _note());
    try {
      final list = await const MethodChannel('trlive/device').invokeMethod<List<dynamic>>('lastExits').timeout(const Duration(seconds: 5));
      for (final x in list ?? const []) {
        if (x is! Map) continue;
        final at = (x['at'] as num?)?.toInt() ?? 0;
        final when = at > 0 ? DateTime.fromMillisecondsSinceEpoch(at).toLocal() : null;
        final stamp = when == null
            ? ''
            : ' · ${when.day.toString().padLeft(2, '0')}.${when.month.toString().padLeft(2, '0')} '
                '${when.hour.toString().padLeft(2, '0')}:${when.minute.toString().padLeft(2, '0')}';
        final reason = '${x['reason'] ?? 'Bilinmiyor'}';
        final detail = '${x['detail'] ?? ''}';
        ErrorLog.add('Uygulama kapandı', '$reason$stamp\n$detail');
      }
    } catch (_) {/* eski derleme ya da okunamadı */}
  }
}
