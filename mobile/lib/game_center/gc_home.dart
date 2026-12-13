import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'gc_models.dart';

/// Game Center ana ekranının görsel parçaları. Hepsi yalnız veri alır ve çizer (ağ isteği yok), bu yüzden ekran
/// görüntüsü testinde sahte veriyle de çizilebilir. Veri ve gezinme `game_center_screen.dart` içindedir.

/// Game Center'ın kendi bölge rengi: koyu gece moru; vurgular uygulamanın altını.
class GcPal {
  GcPal._();
  static const top = Color(0xFF241347);
  static const bottom = Color(0xFF0C0818);
  static const card = Color(0xFF1C1336);
  static const cardHi = Color(0xFF2A1D4D);
  static const line = Color(0x1FFFFFFF);
  static const live = Color(0xFFFF3B5C);
  static const friendsA = Color(0xFF8E2DE2);
  static const friendsB = Color(0xFFFF4E8A);
  static const gold = Color(0xFFFFC93C);
  static const goldDeep = Color(0xFFFF9500);
}

const _goldGradient = LinearGradient(colors: [Color(0xFFFFE07A), GcPal.gold, GcPal.goldDeep], begin: Alignment.topCenter, end: Alignment.bottomCenter);

String gcEngineTitle(String engine) => switch (engine) { 'ludo' => 'Ludo', 'tek' => 'TEK', _ => engine.toUpperCase() };

/// Oyunun kapağı: sunucunun kapak adresi > uygulamayla gelen kapak > simgeli renkli zemin.
class GcCover extends StatelessWidget {
  final GcGame game;
  const GcCover({super.key, required this.game});

  @override
  Widget build(BuildContext context) {
    if (game.cover.startsWith('https://')) return NetImg(game.cover, fit: BoxFit.cover);
    final asset = gcCoverAsset(game.engine);
    if (asset != null) return Image.asset(asset, fit: BoxFit.cover);
    return DecoratedBox(
      decoration: const BoxDecoration(gradient: LinearGradient(colors: [GcPal.cardHi, GcPal.friendsA], begin: Alignment.topLeft, end: Alignment.bottomRight)),
      child: Center(
        child: game.icon.startsWith('https://')
            ? ClipRRect(borderRadius: BorderRadius.circular(18), child: NetImg(game.icon, width: 72, height: 72, fit: BoxFit.cover))
            : const Icon(Icons.sports_esports, color: Colors.white70, size: 56),
      ),
    );
  }
}

/// Üst bölüm: geri, avatar + ad + kimlik, Coin bakiyesi ve yükleme (+) düğmesi.
class GcProfileHeader extends StatelessWidget {
  final Map<String, dynamic>? user;
  final String coins;
  final VoidCallback? onBack;
  final VoidCallback? onTopUp;
  const GcProfileHeader({super.key, required this.user, required this.coins, this.onBack, this.onTopUp});

  @override
  Widget build(BuildContext context) {
    final name = '${user?['displayName'] ?? ''}';
    final pid = '${user?['publicId'] ?? ''}';
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 12, 4),
      child: Row(children: [
        IconButton(onPressed: onBack, tooltip: tx('Geri'), icon: const Icon(Icons.arrow_back_ios_new, color: Colors.white, size: 20)),
        Container(
          padding: const EdgeInsets.all(2),
          decoration: const BoxDecoration(shape: BoxShape.circle, gradient: _goldGradient),
          child: UserAvatar(user: user, radius: 19),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w800)),
            if (pid.isNotEmpty) Text('ID: $pid', style: const TextStyle(color: Colors.white54, fontSize: 11)),
          ]),
        ),
        Semantics(
          button: true,
          label: tx('Coin yükle'),
          child: GestureDetector(
            onTap: onTopUp,
            child: Container(
              padding: const EdgeInsets.fromLTRB(4, 3, 3, 3),
              decoration: BoxDecoration(
                color: Colors.black.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: GcPal.gold.withValues(alpha: 0.45)),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Image.asset('assets/images/lucky_coin.png', width: 22, height: 22),
                const SizedBox(width: 5),
                Text(gcCoins(coins), style: const TextStyle(color: GcPal.gold, fontSize: 14, fontWeight: FontWeight.w800)),
                const SizedBox(width: 6),
                Container(
                  width: 22,
                  height: 22,
                  decoration: const BoxDecoration(shape: BoxShape.circle, gradient: _goldGradient),
                  child: const Icon(Icons.add, size: 17, color: Pal.onBright),
                ),
              ]),
            ),
          ),
        ),
      ]),
    );
  }
}

/// Büyük vitrin görseli: solda oyun sahnesi, sağda başlık.
class GcBanner extends StatelessWidget {
  final int playing;
  const GcBanner({super.key, this.playing = 0});

  @override
  Widget build(BuildContext context) {
    return AspectRatio(
      aspectRatio: 2.05,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white.withValues(alpha: 0.10)),
        ),
        child: Stack(fit: StackFit.expand, children: [
          Image.asset('assets/images/gc_banner.webp', fit: BoxFit.cover, alignment: Alignment.centerLeft),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.centerLeft,
                end: Alignment.centerRight,
                stops: [0.35, 0.62, 1],
                colors: [Color(0x00120A30), Color(0x99120A30), Color(0xE6120A30)],
              ),
            ),
          ),
          Positioned(
            right: 16,
            top: 0,
            bottom: 0,
            width: 180,
            child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(tx('OYUN MERKEZİ'), style: const TextStyle(color: GcPal.gold, fontSize: 11, fontWeight: FontWeight.w900, letterSpacing: 2)),
              const SizedBox(height: 6),
              Text(
                tx('Masaya otur,\nbirlikte eğlen!'),
                textAlign: TextAlign.right,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.white, fontSize: 21, height: 1.15, fontWeight: FontWeight.w900, shadows: [Shadow(color: Colors.black54, blurRadius: 8)]),
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(20), border: Border.all(color: Colors.white24)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Container(width: 7, height: 7, decoration: const BoxDecoration(color: Pal.green, shape: BoxShape.circle)),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      playing > 0 ? tx('{n} kişi şu an oynuyor', {'n': playing}) : tx('Ludo · TEK ve daha fazlası'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700),
                    ),
                  ),
                ]),
              ),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// "Arkadaşlarınla oyna": kendi odanı açıp masayı kurduğun yol.
class GcFriendsCard extends StatelessWidget {
  final List<String> avatars;
  final VoidCallback? onTap;
  const GcFriendsCard({super.key, this.avatars = const [], this.onTap});

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            gradient: const LinearGradient(colors: [GcPal.friendsA, GcPal.friendsB], begin: Alignment.centerLeft, end: Alignment.centerRight),
            boxShadow: [BoxShadow(color: GcPal.friendsB.withValues(alpha: 0.3), blurRadius: 14, offset: const Offset(0, 5))],
          ),
          child: Stack(children: [
            // Arkada büyük, soluk zar: kartı düz renkten kurtarır.
            Positioned(right: -18, bottom: -26, child: Icon(Icons.casino, size: 96, color: Colors.white.withValues(alpha: 0.12))),
            Container(
              constraints: const BoxConstraints(minHeight: 92),
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Row(children: [
                _avatarStack(),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(tx('Arkadaşlarınla oyna'), maxLines: 2, style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900)),
                    const SizedBox(height: 3),
                    Text(
                      tx('Odanı aç, masayı kur, arkadaşlarını çağır'),
                      maxLines: 2,
                      style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontSize: 12, height: 1.25),
                    ),
                  ]),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                  decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20)),
                  child: Text(tx('Oda aç'), style: const TextStyle(color: GcPal.friendsA, fontSize: 13, fontWeight: FontWeight.w900)),
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _avatarStack() {
    final shown = avatars.take(3).toList();
    if (shown.isEmpty) {
      return Container(
        width: 52,
        height: 52,
        decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.18), border: Border.all(color: Colors.white54, width: 1.5)),
        child: const Icon(Icons.groups_rounded, color: Colors.white, size: 30),
      );
    }
    return SizedBox(
      width: 30.0 + shown.length * 18,
      height: 48,
      child: Stack(children: [
        for (var i = 0; i < shown.length; i++)
          Positioned(
            left: i * 18.0,
            top: 0,
            child: Container(
              padding: const EdgeInsets.all(1.5),
              decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
              child: CircleAvatar(radius: 21, backgroundColor: GcPal.cardHi, backgroundImage: NetImage(shown[i])),
            ),
          ),
      ]),
    );
  }
}

/// Küçük kısayol kutusu (Sıralama, Geçmiş).
class GcShortcut extends StatelessWidget {
  final Widget leading;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;
  const GcShortcut({super.key, required this.leading, required this.title, required this.subtitle, this.onTap});

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Ink(
          height: 64,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(16), border: Border.all(color: GcPal.line)),
          child: Row(children: [
            SizedBox(width: 42, height: 42, child: leading),
            const SizedBox(width: 8),
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w800)),
                Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white54, fontSize: 11)),
              ]),
            ),
            const Icon(Icons.chevron_right, color: Colors.white38, size: 20),
          ]),
        ),
      ),
    );
  }
}

class GcSectionTitle extends StatelessWidget {
  final String title;
  final String? trailing;
  final bool live;
  const GcSectionTitle(this.title, {super.key, this.trailing, this.live = false});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(2, 18, 2, 10),
      child: Row(children: [
        if (live) ...[
          Container(width: 8, height: 8, decoration: BoxDecoration(color: GcPal.live, shape: BoxShape.circle, boxShadow: [BoxShadow(color: GcPal.live.withValues(alpha: 0.6), blurRadius: 6)])),
          const SizedBox(width: 7),
        ] else ...[
          Container(width: 4, height: 16, decoration: BoxDecoration(gradient: _goldGradient, borderRadius: BorderRadius.circular(2))),
          const SizedBox(width: 8),
        ],
        Expanded(child: Text(title, style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900))),
        if (trailing != null) Text(trailing!, style: const TextStyle(color: Colors.white54, fontSize: 12)),
      ]),
    );
  }
}

/// Oyun kapağı kartı: tam görsel, üstte "oynuyor" ve etiket, altta ad, oynama biçimi ve "Oyna".
class GcCoverCard extends StatelessWidget {
  final GcGame game;
  final int playing;
  final VoidCallback? onTap;
  const GcCoverCard({super.key, required this.game, this.playing = 0, this.onTap});

  @override
  Widget build(BuildContext context) {
    final g = game;
    final tag = g.tags.contains('popular') ? tx('POPÜLER') : g.tags.contains('new') ? tx('YENİ') : (g.featured ? tx('ÖNE ÇIKAN') : null);
    // Masasız oyunlarda (King, Kedi) oyuncu sayısı gösterilmez: masa yoktur, herkes kendi başına oynar.
    final info = g.canDirect
        ? (g.outcome && g.spendMin.isNotEmpty ? '${gcCoins(g.spendMin)}–${gcCoins(g.spendMax)} Coin' : '')
        : g.maxPlayers > 1 ? '${g.minPlayers}–${g.maxPlayers} ${tx('oyuncu')}' : tx('Tek kişi');
    return Semantics(
      button: true,
      label: g.title,
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: Colors.white.withValues(alpha: 0.10)),
            boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 10, offset: Offset(0, 4))],
          ),
          child: Stack(fit: StackFit.expand, children: [
            GcCover(game: g),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: [0, 0.22, 0.55, 1],
                  colors: [Color(0x66000000), Color(0x00000000), Color(0x00000000), Color(0xE6080512)],
                ),
              ),
            ),
            if (playing > 0)
              Positioned(
                left: 8,
                top: 8,
                child: _pill(
                  color: Colors.black.withValues(alpha: 0.5),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Container(width: 6, height: 6, decoration: const BoxDecoration(color: Pal.green, shape: BoxShape.circle)),
                    const SizedBox(width: 4),
                    Text(tx('{n} oynuyor', {'n': playing}), style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700)),
                  ]),
                ),
              ),
            if (tag != null)
              Positioned(
                right: 8,
                top: 8,
                child: _pill(
                  gradient: const LinearGradient(colors: [GcPal.live, Color(0xFFFF7A45)]),
                  child: Text(tag, style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w900, letterSpacing: 0.6)),
                ),
              ),
            Positioned(
              left: 10,
              right: 10,
              bottom: 10,
              child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                    Text(
                      g.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w900, shadows: [Shadow(color: Colors.black, blurRadius: 6)]),
                    ),
                    if (info.isNotEmpty) Text(info, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 10.5)),
                  ]),
                ),
                const SizedBox(width: 6),
                if (g.maintenance)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(color: Colors.black.withValues(alpha: 0.55), borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0xFFFFB020))),
                    child: Text(tx('Bakımda'), style: const TextStyle(color: Color(0xFFFFB020), fontSize: 11, fontWeight: FontWeight.w900)),
                  )
                else
                  Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(gradient: _goldGradient, borderRadius: BorderRadius.circular(14)),
                  child: Text(tx('Oyna'), style: const TextStyle(color: Pal.onBright, fontSize: 12, fontWeight: FontWeight.w900)),
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  static Widget _pill({required Widget child, Color? color, Gradient? gradient}) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(color: color, gradient: gradient, borderRadius: BorderRadius.circular(10)),
        child: child,
      );
}

/// Şu an oyun oynanan oda satırı.
class GcLiveRoomCard extends StatelessWidget {
  final GcLiveRoom room;
  final String gameTitle;
  final VoidCallback? onTap;
  const GcLiveRoomCard({super.key, required this.room, required this.gameTitle, this.onTap});

  @override
  Widget build(BuildContext context) {
    final r = room;
    final owner = '${r.owner['displayName'] ?? ''}';
    final ownerAvatar = '${r.owner['avatarUrl'] ?? ''}';
    final img = r.cover.startsWith('https://') ? r.cover : (ownerAvatar.startsWith('https://') ? ownerAvatar : '');
    final statusColor = r.waiting ? Pal.green : const Color(0xFFFF9F43);
    final status = r.waiting ? tx('Oyuncu bekleniyor {n}/{m}', {'n': r.players, 'm': r.maxPlayers}) : tx('Oynanıyor {n}/{m}', {'n': r.players, 'm': r.maxPlayers});
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(18),
          child: Ink(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(18), border: Border.all(color: GcPal.line)),
            child: Row(children: [
              SizedBox(
                width: 66,
                height: 66,
                child: Stack(clipBehavior: Clip.none, children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: SizedBox(
                      width: 66,
                      height: 66,
                      child: img.isNotEmpty ? NetImg(img, fit: BoxFit.cover) : Image.asset(gcCoverAsset(r.engine) ?? 'assets/images/game_ludo.webp', fit: BoxFit.cover),
                    ),
                  ),
                  Positioned(
                    right: -4,
                    bottom: -4,
                    child: Container(
                      padding: const EdgeInsets.all(1.5),
                      decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(9)),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: Image.asset(r.engine == 'tek' ? 'assets/images/game_tek.webp' : 'assets/images/game_ludo.webp', width: 26, height: 26),
                      ),
                    ),
                  ),
                ]),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    if (r.locked) const Padding(padding: EdgeInsets.only(right: 4), child: Icon(Icons.lock, size: 14, color: GcPal.gold)),
                    Expanded(child: Text(r.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w800))),
                  ]),
                  const SizedBox(height: 2),
                  Text(owner, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white54, fontSize: 12)),
                  const SizedBox(height: 6),
                  Wrap(spacing: 6, runSpacing: 4, children: [
                    _chip(gameTitle, Colors.white.withValues(alpha: 0.10), Colors.white),
                    _chip(status, statusColor.withValues(alpha: 0.16), statusColor),
                  ]),
                ]),
              ),
              const SizedBox(width: 8),
              Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.person, size: 14, color: Colors.white54),
                  const SizedBox(width: 2),
                  Text('${r.memberCount}', style: const TextStyle(color: Colors.white70, fontSize: 12, fontWeight: FontWeight.w700)),
                ]),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    gradient: r.hasSeat ? _goldGradient : null,
                    color: r.hasSeat ? null : Colors.white.withValues(alpha: 0.10),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    r.hasSeat ? tx('Katıl') : tx('İzle'),
                    style: TextStyle(color: r.hasSeat ? Pal.onBright : Colors.white, fontSize: 12, fontWeight: FontWeight.w900),
                  ),
                ),
              ]),
            ]),
          ),
        ),
      ),
    );
  }

  static Widget _chip(String t, Color bg, Color fg) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
        child: Text(t, style: TextStyle(color: fg, fontSize: 10.5, fontWeight: FontWeight.w700)),
      );
}

/// Oyun oynanan oda yokken: ilk masayı kurmaya çağrı.
class GcLiveEmpty extends StatelessWidget {
  final VoidCallback? onCreate;
  const GcLiveEmpty({super.key, this.onCreate});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 16),
      decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(18), border: Border.all(color: GcPal.line)),
      child: Column(children: [
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          for (final a in ['assets/images/game_ludo.webp', 'assets/images/game_tek.webp'])
            Padding(padding: const EdgeInsets.symmetric(horizontal: 4), child: ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.asset(a, width: 48, height: 48))),
        ]),
        const SizedBox(height: 10),
        Text(tx('Şu an oyun oynanan oda yok'), style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w800)),
        const SizedBox(height: 4),
        Text(tx('İlk masayı sen kur, odandakiler hemen katılsın.'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white54, fontSize: 12)),
        const SizedBox(height: 12),
        GestureDetector(
          onTap: onCreate,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 9),
            decoration: BoxDecoration(gradient: _goldGradient, borderRadius: BorderRadius.circular(20)),
            child: Text(tx('Masa kur'), style: const TextStyle(color: Pal.onBright, fontSize: 13, fontWeight: FontWeight.w900)),
          ),
        ),
      ]),
    );
  }
}

/// Ana ekranın tamamı (veri hazır). [onGame]/[onRoom] vb. gezinmeyi çağıran taraf verir.
class GcHomeView extends StatelessWidget {
  final Map<String, dynamic>? user;
  final String coins;
  final List<GcCategory> categories;
  final List<GcGame> games;
  final GcLive live;
  final String category;
  final ValueChanged<String>? onCategory;
  final ValueChanged<GcGame>? onGame;
  final ValueChanged<GcLiveRoom>? onRoom;
  final VoidCallback? onBack;
  final VoidCallback? onTopUp;
  final VoidCallback? onFriends;
  final VoidCallback? onRanking;
  final VoidCallback? onHistory;
  final Future<void> Function()? onRefresh;

  /// Vitrinin üstünde gösterilen bildirim (ör. bekleyen masa davetleri). Yoksa hiçbir şey çizilmez.
  final Widget? notice;

  const GcHomeView({
    super.key, required this.user, required this.coins, required this.games, this.categories = const [], this.live = const GcLive(),
    this.category = '', this.onCategory, this.onGame, this.onRoom, this.onBack, this.onTopUp, this.onFriends, this.onRanking,
    this.onHistory, this.onRefresh, this.notice,
  });

  @override
  Widget build(BuildContext context) {
    final shown = category.isEmpty ? games : games.where((g) => g.category == category).toList();
    final titles = {for (final g in games) g.engine: g.title};
    final totalPlaying = games.fold<int>(0, (a, g) => a + live.playing(g));
    final avatars = [
      for (final r in live.rooms)
        if ('${r.owner['avatarUrl'] ?? ''}'.startsWith('https://')) '${r.owner['avatarUrl']}',
    ];
    final list = CustomScrollView(slivers: [
      SliverToBoxAdapter(child: SafeArea(bottom: false, child: GcProfileHeader(user: user, coins: coins, onBack: onBack, onTopUp: onTopUp))),
      SliverPadding(
        padding: const EdgeInsets.fromLTRB(14, 6, 14, 24),
        sliver: SliverList.list(children: [
          if (notice != null) ...[notice!, const SizedBox(height: 12)],
          GcBanner(playing: totalPlaying),
          const SizedBox(height: 14),
          GcFriendsCard(avatars: avatars, onTap: onFriends),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: GcShortcut(
                leading: Image.asset('assets/images/gc_level_badge.webp'),
                title: tx('Sıralama'),
                subtitle: tx('En çok galibiyet'),
                onTap: onRanking,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: GcShortcut(
                leading: Container(
                  decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Color(0xFF3A8DFF), Color(0xFF6A5BFF)])),
                  child: const Icon(Icons.history_rounded, color: Colors.white, size: 24),
                ),
                title: tx('Geçmiş'),
                subtitle: tx('Oyunların'),
                onTap: onHistory,
              ),
            ),
          ]),
          GcSectionTitle(tx('Oyunlar'), trailing: tx('{n} oyun', {'n': shown.length})),
          if (categories.length > 1) ...[
            SizedBox(
              height: 34,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                _cat(context, '', tx('Hepsi')),
                for (final c in categories) _cat(context, c.id, c.name),
              ]),
            ),
            const SizedBox(height: 10),
          ],
          if (shown.isEmpty)
            Padding(padding: const EdgeInsets.symmetric(vertical: 24), child: Center(child: Text(tx('Şu an oyun yok.'), style: const TextStyle(color: Colors.white54))))
          else
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              padding: EdgeInsets.zero,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 0.8,
              children: [for (final g in shown) GcCoverCard(game: g, playing: live.playing(g), onTap: onGame == null ? null : () => onGame!(g))],
            ),
          GcSectionTitle(tx('Canlı oyun odaları'), live: true, trailing: live.rooms.isEmpty ? null : tx('{n} oda', {'n': live.rooms.length})),
          if (live.rooms.isEmpty)
            GcLiveEmpty(onCreate: onFriends)
          else
            for (final r in live.rooms)
              GcLiveRoomCard(room: r, gameTitle: titles[r.engine] ?? gcEngineTitle(r.engine), onTap: onRoom == null ? null : () => onRoom!(r)),
        ]),
      ),
    ]);
    return DecoratedBox(
      decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [GcPal.top, GcPal.bottom], stops: [0, 0.55])),
      child: onRefresh == null ? list : RefreshIndicator(onRefresh: onRefresh!, child: list),
    );
  }

  Widget _cat(BuildContext context, String id, String label) {
    final sel = category == id;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: GestureDetector(
        onTap: onCategory == null ? null : () => onCategory!(id),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
          decoration: BoxDecoration(
            gradient: sel ? _goldGradient : null,
            color: sel ? null : GcPal.card,
            borderRadius: BorderRadius.circular(17),
            border: Border.all(color: sel ? Colors.transparent : GcPal.line),
          ),
          child: Text(label, style: TextStyle(color: sel ? Pal.onBright : Colors.white70, fontSize: 12, fontWeight: FontWeight.w800)),
        ),
      ),
    );
  }
}
