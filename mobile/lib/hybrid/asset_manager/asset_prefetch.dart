import '../../services/api.dart';
import '../../services/media_cache.dart';
import 'asset_manifest.dart';

/// Varlıkların önceden indirilmesini listeye göre yürütür.
///
/// Sunucudaki varlık listesi (`/api/assets/manifest`) kullanılır. Liste alınamazsa, boşsa ya da inen dosyaların
/// neredeyse hepsi başarısız olursa eski yola (`MediaCache.warmGifts`) ya da önceki listeye dönülür; bayrak yoktur,
/// geri dönüş kodun kendisindedir.
class AssetPrefetch {
  AssetPrefetch._();

  static bool _done = false;
  static int _failed = 0;
  static int _tried = 0;

  /// Uygulama açıldıktan kısa süre sonra ve odaya girilince çağrılır.
  ///
  /// Ölçülü bağlantıda (mobil veri) **hiçbir şey indirilmez**: kullanıcının kotasını önceden
  /// indirmeyle harcamak, en iyi ihtimalle rahatsız edicidir. O dosyalar gerektiğinde iner.
  static Future<void> run({bool force = false}) async {
    if (_done && !force && !MediaCache.takeDropped()) return;

    if (!await MediaCache.unmetered()) return;
    await AssetManifest.refresh();
    if (AssetManifest.entries.isEmpty) {
      // Liste alınamadı: eski yola düş. Varlıksız kalmaktansa eski, kaba yöntem iyidir.
      await MediaCache.warmGifts(force: force);
      return;
    }
    _done = true;
    _tried = _failed = 0; // mobil veri yüzünden yarım kalıp yeniden başlarsa sayım baştan

    // Önce odada her an gerekebilecekler (giriş efektleri, ucuz hediyeler), sonra gerisi.
    final urgent = AssetManifest.upTo(1);
    final rest = [for (final e in AssetManifest.entries) if (e.priority > 1) e];
    _pull(urgent);
    _pull(rest.take(120).toList());
  }

  /// Dosyalar [MediaCache] sırasından iner. Eskiden hepsi (120+ dosya) aynı anda isteniyordu: odaya girilen ilk
  /// dakikada Wi-Fi hattı doluyor, konuşmalar kesiliyordu.
  static void _pull(List<AssetEntry> list) {
    final items = <PrefetchItem>[];
    for (final e in list) {
      final url = Api.absoluteUrl(e.url);
      if (url == null || url.isEmpty) continue;
      _tried++;
      items.add((url: url, bytes: e.bytes, onFail: _noteFailure));
    }
    MediaCache.enqueue(items);
  }

  /// Yeni liste baştan sona başarısızsa (bozuk yükleme, yanlış CDN adresi) eski sürüme dönülür.
  ///
  /// Eşik bilerek yüksek: tek tük hata normaldir (telefon uykuya geçer, ağ kesilir). Geri alma
  /// yalnızca **listenin kendisi** bozuk olduğunda anlamlı — yani neredeyse hiçbir dosya inmiyorsa.
  static Future<void> _noteFailure() async {
    _failed++;
    if (_tried < 20 || _failed < _tried * 0.9) return;
    if (await AssetManifest.rollback()) {
      _failed = 0;
      _tried = 0;
      _done = false;
    }
  }
}
