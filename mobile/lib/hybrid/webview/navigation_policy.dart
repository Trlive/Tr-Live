import '../../services/api.dart';

/// Bir adresin WebView'de açılıp açılmayacağına karar veren **tek** yer.
///
/// ## Niçin tek yer
///
/// Karar üç ayrı dosyada üç farklı şekilde veriliyordu: oda etkinliği penceresi aynı köken
/// şartı arıyordu, dış pencere `http`'ye bile izin veriyordu, oyun rıhtımının kendi kuralı vardı.
/// Üç kuralı birden doğru tutmak mümkün değil; birini sıkılaştırınca diğerleri gevşek kalıyor.
/// Modül standardımız da bunu yasaklıyor: *"aynı iş mantığının farklı modüllerde kopyalanması"*.
///
/// ## Tehdit
///
/// WebView'de adres çubuğu yok. Kullanıcı neye baktığını adresten anlayamaz. Yönetici panelden
/// yanlış bir adres yapıştırılırsa (`trlve.app` gibi bir harf hatası ya da ele geçirilmiş hesap),
/// kullanıcı **uygulamanın içinde**, uygulama penceresi gibi görünen yabancı bir sayfaya gider.
/// Bu pencereye bir JavaScript kanalı da bağlı.
///
/// ## Kurallar
///
/// 1. **Kendi kökenimiz** her zaman açılır — oturum bileti yalnızca buraya verilir. Panelden yüklenen
///    oyun dosyaları (`/g/`, `/games/`) kendi kökenimizde dursa da bu kapsamda değildir.
/// 2. **Dış adresler** `https` olmak zorundadır. Düz `http`, araya girenin sayfaya kod
///    sokabilmesi demek; kanal bağlı bir pencerede bu kabul edilemez.
/// 3. İzin listesi doluysa dış adres listede olmalıdır.
/// 4. `http(s)` dışındaki şemalar (`tel:`, `intent:`, `market:`) WebView'de **açılmaz**;
///    telefonun kendi uygulamasına devredilir.
class WebViewPolicy {
  WebViewPolicy._();

  /// Sunucudan gelen izin listesi (`/api/app/config` → `webviewAllowlist`).
  /// Boşken kısıt yok — bugünkü davranış. Panelden doldurulduğu anda devreye girer.
  static List<String> allowlist = const [];

  /// Oyun dosyalarının ayrı kökeni (`/api/app/config` → `gameOrigin`, v2.174.0), ör. `https://oyun.alanadi`.
  /// Oyun penceresinde açılır ama **kendi kökenimiz sayılmaz**: oturum bileti ve uygulama komutları verilmez.
  static String? gameOrigin;

  static void applyConfig(Map<String, dynamic>? config) {
    final g = config?['gameOrigin'];
    if (config != null && config.containsKey('gameOrigin')) {
      final u = g is String ? Uri.tryParse(g) : null;
      gameOrigin = (u != null && u.scheme == 'https' && u.host.isNotEmpty) ? '${u.scheme}://${u.host}${u.hasPort ? ':${u.port}' : ''}' : null;
    }
    final raw = config?['webviewAllowlist'];
    if (raw is! List) return;
    allowlist = [for (final h in raw) if (h is String && h.isNotEmpty) h.toLowerCase()];
  }

  static Uri? get _base => Uri.tryParse(Api.baseUrl);

  /// Adres bizim sunucumuz mu (şema + ana makine + port birebir).
  static bool isOwnOrigin(String url) {
    final u = Uri.tryParse(url);
    final b = _base;
    if (u == null || b == null) return false;
    return u.scheme == b.scheme && u.host == b.host && u.port == b.port;
  }

  /// Adres ayrı oyun kökeni mi (yalnızca https; şema + ana makine + port birebir).
  static bool isGameOrigin(String url) {
    final g = gameOrigin == null ? null : Uri.tryParse(gameOrigin!);
    final u = Uri.tryParse(url);
    if (g == null || u == null || u.scheme != 'https') return false;
    return u.scheme == g.scheme && u.host == g.host && u.port == g.port;
  }

  /// Panelden yüklenen oyun dosyası mı (`/g/...`, `/games/...`). Bu dosyalar kendi sunucumuzdan sunulsa bile
  /// **bizim yazmadığımız** koddur: kendi kökenimiz sayılmaz, oturum bileti alamaz.
  static bool isGameContent(String url) {
    final u = Uri.tryParse(url);
    if (u == null) return false;
    return u.path.startsWith('/g/') || u.path.startsWith('/games/');
  }

  /// Kendi sayfamız mı: kendi kökenimiz ve oyun dosyası değil. Oturum bileti yalnızca bunlara verilir.
  static bool isTrustedPage(String url) => isOwnOrigin(url) && !isGameContent(url);

  /// Dış adres izin listesine uyuyor mu.
  ///
  /// `*.alanadi.com` alt alan adlarını kapsar, **kökü kapsamaz** — ikisini isteyen ikisini yazar.
  /// Eşleşme tam etiket sınırında: `*.alanadi.com`, `kotualanadi.com`'u kapsamaz.
  static bool hostAllowed(String url) {
    if (allowlist.isEmpty) return true;
    final u = Uri.tryParse(url);
    if (u == null || u.scheme != 'https') return false;
    final host = u.host.toLowerCase();
    for (final e in allowlist) {
      if (e.startsWith('*.')) {
        final suffix = e.substring(1);
        if (host.endsWith(suffix) && host.length > suffix.length) return true;
      } else if (host == e) {
        return true;
      }
    }
    return false;
  }

  /// Oturum bileti verilen pencere (oda etkinlikleri, bayi sayfası…): yalnızca kendi sayfalarımız.
  /// Oyun dosyaları burada açılmaz; onlar oyun penceresinde (bilet yok) açılır.
  static bool canLoadInternal(String url) => isTrustedPage(url);

  /// Dış / oyun penceresi: https + izin listesi. Kendi kökenimiz ve oyun kökenimiz de geçerlidir
  /// (oyun kökeni izin listesine yazılmak zorunda değil: o adresi kurulum betiği kendisi açar).
  static bool canLoadExternal(String url) {
    if (isOwnOrigin(url) || isGameOrigin(url)) return true;
    final u = Uri.tryParse(url);
    if (u == null) return false;
    // `about:blank` ve `data:`/`blob:` sayfanın kendi içindeki çerçevelerdir, gezinme değil.
    if (u.scheme == 'about' || u.scheme == 'data' || u.scheme == 'blob') return true;
    if (u.scheme != 'https') return false; // düz http hiçbir koşulda yüklenmez
    return hostAllowed(url);
  }

  /// Adresin kökeni (`https://ana-makine[:port]`); geçersizse null.
  static String? originOf(String url) {
    final u = Uri.tryParse(url);
    if (u == null || u.scheme.isEmpty || u.host.isEmpty) return null;
    return '${u.scheme}://${u.host.toLowerCase()}${u.hasPort ? ':${u.port}' : ''}';
  }

  /// Oyun penceresinde üst sayfa (ana çerçeve) bu adrese geçebilir mi (v2.174.0).
  ///
  /// [sessionOrigins]: bu pencerede açılan oyunun kendi kökenleri (sunucunun verdiği açılış adresi ve onun ilk
  /// yüklenirken geçtiği yönlendirmeler). Bunların, kendi kökenimizin ve oyun kökenimizin dışındaki bir adrese
  /// geçmek, izin listesi boşken uygulama içinde DEĞİL telefonun tarayıcısında olur: oyun sayfası, kullanıcıyı
  /// adres çubuğu olmayan pencerede başka bir siteye götüremez. İzin listesi doluysa listedeki adresler de açılır.
  static bool canNavigateGameWindow(String url, Set<String> sessionOrigins) {
    if (!canLoadExternal(url)) return false; // http, izin listesi dışı
    final u = Uri.tryParse(url);
    if (u == null) return false;
    if (u.scheme == 'about' || u.scheme == 'data' || u.scheme == 'blob') return true;
    if (isOwnOrigin(url) || isGameOrigin(url)) return true;
    if (sessionOrigins.contains(originOf(url))) return true;
    return allowlist.isNotEmpty; // dolu liste: hostAllowed canLoadExternal içinde zaten denetlendi
  }

  /// WebView'de açılamayan ama telefonun kendi uygulamasına devredilebilecek adres mi.
  static bool shouldHandOff(String url) {
    final u = Uri.tryParse(url);
    if (u == null) return false;
    return u.scheme.isNotEmpty && u.scheme != 'https' && u.scheme != 'http' &&
        u.scheme != 'about' && u.scheme != 'data' && u.scheme != 'blob';
  }
}
