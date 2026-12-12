import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../widgets/app_theme.dart';
import 'gc_home.dart';
import 'gc_models.dart';

/// Oyun ayrıntı sayfasının görünümü (yalnız çizer; istek ve onay `game_center_screen.dart` içindedir).
/// Büyük kapak, bilgi çipleri, oyun modu kartları, giriş seçimi, odada oynananlar ve altta sabit "Oyna" düğmesi.
class GcDetailView extends StatelessWidget {
  final GcGame game;
  final String mode; // room | lobby | solo
  final String? entry;
  final String coins;
  final bool favorite;
  final bool busy;
  final int playing;
  final List<GcLiveRoom> rooms;
  final ValueChanged<String>? onMode;
  final ValueChanged<String>? onEntry;
  final VoidCallback? onPlay;
  final VoidCallback? onBack;
  final VoidCallback? onFavorite;
  final ValueChanged<GcLiveRoom>? onRoom;

  const GcDetailView({
    super.key, required this.game, required this.mode, this.entry, this.coins = '0', this.favorite = false, this.busy = false,
    this.playing = 0, this.rooms = const [], this.onMode, this.onEntry, this.onPlay, this.onBack, this.onFavorite, this.onRoom,
  });

  /// Oyunun desteklediği modlar (gösterim sırası: oda, eşleşme, tek kişi).
  static List<String> modesOf(GcGame g) => [if (g.canRoom) 'room', if (g.canLobby) 'lobby', if (g.canSolo) 'solo'];

  static String playLabel(GcGame g, String mode, String? entry) {
    if (mode == 'room') return tx('Odanda masa kur');
    if (g.paid && entry != null) return tx('{c} Coin ile oyna', {'c': gcCoins(entry)});
    return mode == 'solo' ? tx('Tek kişi oyna') : tx('Eşleş ve oyna');
  }

  @override
  Widget build(BuildContext context) {
    final g = game;
    final modes = modesOf(g);
    final top = MediaQuery.paddingOf(context).top;
    final showEntry = g.paid && mode != 'room' && g.entryOptions.isNotEmpty;
    return Container(
      color: GcPal.bottom,
      child: Column(children: [
        Expanded(
          child: CustomScrollView(slivers: [
            SliverToBoxAdapter(
              child: SizedBox(
                height: 300 + top,
                child: Stack(fit: StackFit.expand, children: [
                  GcCover(game: g),
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        stops: [0, 0.25, 0.7, 1],
                        colors: [Color(0x99000000), Color(0x00000000), Color(0x660C0818), GcPal.bottom],
                      ),
                    ),
                  ),
                  Positioned(
                    top: top + 6,
                    left: 8,
                    right: 8,
                    child: Row(children: [
                      _roundBtn(Icons.arrow_back_ios_new, tx('Geri'), onBack),
                      const Spacer(),
                      _roundBtn(favorite ? Icons.favorite : Icons.favorite_border, tx('Favori'), onFavorite, color: favorite ? GcPal.live : Colors.white),
                    ]),
                  ),
                ]),
              ),
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
              sliver: SliverList.list(children: [
                Text(g.title, style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w900)),
                if (g.subtitle.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(g.subtitle, style: const TextStyle(color: Colors.white70, fontSize: 14)),
                ],
                const SizedBox(height: 10),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  if (g.maxPlayers > 1 && !g.canDirect) _info(Icons.groups_rounded, '${g.minPlayers}–${g.maxPlayers} ${tx('oyuncu')}'),
                  if (playing > 0) _info(Icons.circle, tx('{n} oynuyor', {'n': playing}), color: Pal.green, small: true),
                ]),
                if (g.maintenance) ...[
                  const SizedBox(height: 12),
                  _maintenanceNote(g),
                ],
                if (modes.isNotEmpty) ...[
                  GcSectionTitle(tx('Oyun modu')),
                  Row(children: [
                    for (var i = 0; i < modes.length; i++) ...[
                      if (i > 0) const SizedBox(width: 10),
                      Expanded(child: _modeCard(modes[i])),
                    ],
                  ]),
                ],
                if (showEntry) ...[
                  GcSectionTitle(tx('Giriş'), trailing: '${tx('Bakiyen')}: ${gcCoins(coins)}'),
                  Wrap(spacing: 8, runSpacing: 8, children: [for (final e in g.entryOptions) _entryPill(e)]),
                  const SizedBox(height: 10),
                  _prizeLine(),
                ],
                if (mode == 'room') ...[
                  const SizedBox(height: 14),
                  _roomHint(),
                  GcSectionTitle(tx('Şu an oynanan odalar'), live: true, trailing: rooms.isEmpty ? null : tx('{n} oda', {'n': rooms.length})),
                  if (rooms.isEmpty)
                    Text(tx('Şu an bu oyunun açık masası yok. İlk masayı sen kur!'), style: const TextStyle(color: Colors.white54, fontSize: 13))
                  else
                    for (final r in rooms) GcLiveRoomCard(room: r, gameTitle: g.title, onTap: onRoom == null ? null : () => onRoom!(r)),
                ],
                if (g.description.isNotEmpty) ...[
                  GcSectionTitle(tx('Nasıl oynanır')),
                  Text(g.description, style: const TextStyle(color: Colors.white70, fontSize: 13.5, height: 1.45)),
                ],
              ]),
            ),
          ]),
        ),
        _bottomBar(context, modes.isNotEmpty && !g.maintenance),
      ]),
    );
  }

  Widget _roundBtn(IconData icon, String label, VoidCallback? onTap, {Color color = Colors.white}) => Semantics(
        button: true,
        label: label,
        child: GestureDetector(
          onTap: onTap,
          child: Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(color: Colors.black.withValues(alpha: 0.45), shape: BoxShape.circle, border: Border.all(color: Colors.white24)),
            child: Icon(icon, color: color, size: 19),
          ),
        ),
      );

  Widget _info(IconData icon, String text, {Color color = Colors.white, bool small = false}) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: GcPal.line)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: small ? 8 : 15, color: color),
          const SizedBox(width: 5),
          Text(text, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700)),
        ]),
      );

  static const _modeInfo = {
    'room': (Icons.meeting_room_rounded, 'Odada', 'Arkadaşlarınla odada'),
    'lobby': (Icons.bolt_rounded, 'Eşleşme', 'Hızlı rakip bul'),
    'solo': (Icons.person_rounded, 'Tek kişi', 'Kendi başına'),
  };

  Widget _modeCard(String m) {
    final info = _modeInfo[m]!;
    final sel = m == mode;
    return Semantics(
      button: true,
      selected: sel,
      label: tx(info.$2),
      child: GestureDetector(
        onTap: onMode == null ? null : () => onMode!(m),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          height: 104,
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            gradient: sel ? const LinearGradient(colors: [Color(0xFF3B2A6E), Color(0xFF2A1D4D)], begin: Alignment.topLeft, end: Alignment.bottomRight) : null,
            color: sel ? null : GcPal.card,
            border: Border.all(color: sel ? GcPal.gold : GcPal.line, width: sel ? 2 : 1),
            boxShadow: sel ? [BoxShadow(color: GcPal.gold.withValues(alpha: 0.25), blurRadius: 14)] : null,
          ),
          child: Stack(children: [
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: sel ? const LinearGradient(colors: [Color(0xFFFFE07A), GcPal.goldDeep]) : null,
                  color: sel ? null : Colors.white.withValues(alpha: 0.08),
                ),
                child: Icon(info.$1, color: sel ? Pal.onBright : Colors.white70, size: 21),
              ),
              const Spacer(),
              Text(tx(info.$2), style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w900)),
              Text(tx(info.$3), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white54, fontSize: 11)),
            ]),
            if (sel) const Positioned(right: 0, top: 0, child: Icon(Icons.check_circle, color: GcPal.gold, size: 20)),
          ]),
        ),
      ),
    );
  }

  Widget _entryPill(String e) {
    final sel = e == entry;
    return GestureDetector(
      onTap: onEntry == null ? null : () => onEntry!(e),
      child: Container(
        padding: const EdgeInsets.fromLTRB(8, 7, 14, 7),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          gradient: sel ? const LinearGradient(colors: [Color(0xFFFFE07A), GcPal.gold, GcPal.goldDeep], begin: Alignment.topCenter, end: Alignment.bottomCenter) : null,
          color: sel ? null : GcPal.card,
          border: Border.all(color: sel ? Colors.transparent : GcPal.line),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Image.asset('assets/images/lucky_coin.png', width: 20, height: 20),
          const SizedBox(width: 6),
          Text(gcCoins(e), style: TextStyle(color: sel ? Pal.onBright : Colors.white, fontSize: 14, fontWeight: FontWeight.w900)),
        ]),
      ),
    );
  }

  Widget _prizeLine() {
    final pool = game.economy == 'pool' && entry != null;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: GcPal.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: GcPal.line)),
      child: Row(children: [
        Icon(pool ? Icons.emoji_events_rounded : Icons.info_outline_rounded, color: pool ? GcPal.gold : Colors.white54, size: 22),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            pool
                ? tx('Ödül havuzu: birinci yaklaşık {p} Coin alır (tam masa, sonuç sunucuda doğrulanır).', {'p': gcCoins(gcTopPrize(game, entry!))})
                : tx('Katılım ücretidir; Coin ödülü yoktur. Oyun başlamadan iptal olursa iade edilir.'),
            style: const TextStyle(color: Colors.white70, fontSize: 12.5, height: 1.35),
          ),
        ),
      ]),
    );
  }

  /// Bakım modu: yönetim oyunu geçici olarak kapattı. Açık masalar ve süren oyunlar etkilenmez; yeni masa açılmaz.
  Widget _maintenanceNote(GcGame g) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          color: const Color(0xFFFFB020).withValues(alpha: 0.14),
          border: Border.all(color: const Color(0xFFFFB020).withValues(alpha: 0.5)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.build_circle_rounded, color: Color(0xFFFFB020), size: 22),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              g.maintenanceNote.isNotEmpty ? g.maintenanceNote : tx('Bu oyun kısa bir bakımda. Yeni masa şu an açılamıyor; süren oyunlar etkilenmez.'),
              style: const TextStyle(color: Colors.white, fontSize: 12.5, height: 1.35),
            ),
          ),
        ]),
      );

  Widget _roomHint() => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          gradient: LinearGradient(colors: [GcPal.friendsA.withValues(alpha: 0.35), GcPal.friendsB.withValues(alpha: 0.25)]),
          border: Border.all(color: GcPal.line),
        ),
        child: Row(children: [
          const Icon(Icons.chair_rounded, color: Colors.white, size: 24),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              tx('Bu oyun odada oynanır: odanı aç, Ludo/TEK simgesinden masayı kur, odandakiler koltuklara otursun.'),
              style: const TextStyle(color: Colors.white, fontSize: 12.5, height: 1.35),
            ),
          ),
        ]),
      );

  Widget _bottomBar(BuildContext context, bool canPlay) => Container(
        padding: EdgeInsets.fromLTRB(16, 10, 16, 10 + MediaQuery.paddingOf(context).bottom),
        decoration: const BoxDecoration(color: GcPal.bottom, border: Border(top: BorderSide(color: GcPal.line))),
        child: GestureDetector(
          onTap: busy || !canPlay ? null : onPlay,
          child: Opacity(
            opacity: busy || !canPlay ? 0.5 : 1,
            child: Container(
              height: 54,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(27),
                gradient: const LinearGradient(colors: [Color(0xFFFFE07A), GcPal.gold, GcPal.goldDeep], begin: Alignment.topCenter, end: Alignment.bottomCenter),
                boxShadow: [const BoxShadow(color: Color(0xFFB86A00), offset: Offset(0, 3)), BoxShadow(color: GcPal.gold.withValues(alpha: 0.35), blurRadius: 16, offset: const Offset(0, 6))],
              ),
              child: busy
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Pal.onBright))
                  : Text(game.maintenance ? tx('Bakımda') : playLabel(game, mode, entry), style: const TextStyle(color: Pal.onBright, fontSize: 17, fontWeight: FontWeight.w900)),
            ),
          ),
        ),
      );
}
