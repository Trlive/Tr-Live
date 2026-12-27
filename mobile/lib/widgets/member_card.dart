import 'package:flutter/material.dart';
import '../features/live_rooms/presentation/widgets/room_chrome.dart' show pill;
import '../l10n/l10n.dart';
import '../services/api.dart';
import 'app_theme.dart';
import 'common.dart';
import 'cosmetics.dart';
import 'cp_widgets.dart';
import 'hourly_rank.dart';
import 'id_badge.dart';
import 'level_badge.dart';
import 'net_image.dart';

/// Karttaki düğme. [color]: yönetim düğmesinin yuvarlak zemini.
typedef CardAction = ({IconData icon, String label, VoidCallback onTap, Color color});

/// Odada birine dokununca açılan profil kartı. Yalnız çizer; yetkiler ve işlemler oda ekranındadır.
/// Fotoğraf, ad, kimlik ve alttaki düğmeler sabittir; aradaki bölüm yalnız ekrana sığmazsa kayar, fotoğrafın altına girmez.
/// Takipçi sayıları ve yakınlık burada yoktur: fotoğrafa dokununca açılan tam profildedir.
class MemberCard extends StatelessWidget {
  /// Oda listesindeki kullanıcı; kart bununla hemen açılır.
  final Map<String, dynamic>? user;

  /// Sonradan gelen bilgiler (yüklenirken ve gizli kullanıcıda null).
  final Map<String, dynamic>? profile;
  final List<Map<String, dynamic>> medals;
  final Map<String, dynamic>? cp;
  final List<(String, Map<String, dynamic>)> relations;
  final bool loading;

  /// Gizli kullanıcı: kimliği ve profili gösterilmez.
  final bool secret;
  final String? role;
  final int? seat;
  final List<CardAction> manage;
  final List<CardAction> actions;
  final VoidCallback? onOpen;
  final void Function(Map<String, dynamic> user) onUser;
  final VoidCallback? onReport;
  final VoidCallback onClose;

  const MemberCard({
    super.key,
    required this.user,
    this.profile,
    this.medals = const [],
    this.cp,
    this.relations = const [],
    this.loading = false,
    this.secret = false,
    this.role,
    this.seat,
    this.manage = const [],
    required this.actions,
    this.onOpen,
    required this.onUser,
    this.onReport,
    required this.onClose,
  });

  static const double avatarRadius = 38;
  static const double _badge = 18; // bütün rozetler aynı boyda

  /// Profil geldiyse oradaki, yoksa listedeki değer.
  dynamic _v(String key) => profile?[key] ?? user?[key];

  @override
  Widget build(BuildContext context) {
    const r = avatarRadius;
    final body = _details();
    return Stack(alignment: Alignment.topCenter, children: [
      Container(
        margin: const EdgeInsets.only(top: r),
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.78),
        clipBehavior: Clip.antiAlias,
        decoration: const BoxDecoration(color: Color(0xFF26262B), borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
        child: Stack(children: [
          // Takılı profil kartı (mağaza) varsa kartın arka planı olur.
          Positioned.fill(child: CardBackdrop(url: Api.absoluteUrl(user?['profileCardUrl'] as String?))),
          Column(mainAxisSize: MainAxisSize.min, children: [
            const SizedBox(height: r + 6),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: _name()),
            const SizedBox(height: 3),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: _identity()),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                // Profil gelince kart zıplamadan büyür.
                child: AnimatedSize(
                  duration: const Duration(milliseconds: 160),
                  alignment: Alignment.topCenter,
                  child: SizedBox(
                    width: double.infinity,
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      for (final (i, w) in body.indexed) Padding(padding: EdgeInsets.only(top: i == 0 ? 0 : 10), child: w),
                    ]),
                  ),
                ),
              ),
            ),
            const Divider(height: 1, thickness: 1, color: Colors.white10),
            SafeArea(
              top: false,
              minimum: const EdgeInsets.symmetric(horizontal: 8),
              child: Row(children: [for (final a in actions) _action(a)]),
            ),
          ]),
        ]),
      ),
      GestureDetector(onTap: onOpen, child: UserAvatar(user: user, radius: r)),
      if (onReport != null) Positioned(top: r + 4, left: 6, child: _corner(Icons.error_outline, tx('Şikâyet / engelle'), onReport!, color: Pal.amber)),
      Positioned(top: r + 4, right: 6, child: _corner(Icons.close, tx('Kapat'), onClose)),
    ]);
  }

  /// Ad ve hemen yanında cinsiyet / yaş.
  Widget _name() {
    final female = profile?['gender'] == 'female';
    return Row(mainAxisAlignment: MainAxisAlignment.center, children: [
      Flexible(
        child: Text(
          (user?['displayName'] ?? '').toString(),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
        ),
      ),
      if (female || profile?['gender'] == 'male')
        Container(
          height: 16,
          margin: const EdgeInsets.only(left: 6),
          padding: const EdgeInsets.symmetric(horizontal: 5),
          decoration: BoxDecoration(color: female ? const Color(0xFFFF4FA8) : const Color(0xFF3B9BFF), borderRadius: BorderRadius.circular(8)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(female ? Icons.female : Icons.male, size: 12, color: Colors.white),
            if (profile?['age'] != null)
              Text('${profile!['age']}', style: const TextStyle(fontSize: 10.5, height: 1, fontWeight: FontWeight.w800, color: Colors.white)),
          ]),
        ),
    ]);
  }

  /// Kimlik numarası (dokununca kopyalanır) ve konum tek satırda.
  Widget _identity() {
    final place = [profile?['city'], profile?['country']].where((x) => '${x ?? ''}'.isNotEmpty).join(', ');
    return Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
      IdBadge(user: {...?user, for (final k in const ['publicId', 'specialId', 'idColor']) k: _v(k)}, fontSize: 12),
      if (place.isNotEmpty)
        Row(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.place, size: 13, color: Colors.white54),
          const SizedBox(width: 2),
          Flexible(child: Text(place, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 12))),
        ]),
    ]);
  }

  List<Widget> _details() {
    final bio = '${profile?['bio'] ?? ''}'.trim();
    return [
      _badges(),
      if (secret)
        Text(
          tx('Bu kullanıcı kimliğini gizliyor; profili görüntülenemez.'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.white54, fontSize: 12),
        ),
      if (bio.isNotEmpty)
        Text(bio, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white60, fontSize: 12, height: 1.3)),
      if (loading)
        const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
      else if (cp != null || relations.isNotEmpty || medals.isNotEmpty)
        _people(),
      if (manage.isNotEmpty)
        Container(
          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
          decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.05), borderRadius: BorderRadius.circular(14)),
          child: Row(children: [for (final a in manage) _action(a, round: true)]),
        ),
    ];
  }

  Widget _badges() {
    final wip = user?['wipBadge'] ?? user?['wipLevel'];
    final hourly = mapOf(_v('hourlyBadge'));
    final family = mapOf(profile?['family']);
    // Koruyucu ayrıcalığı: en yüksek puanlı koruyucu kartta görünür.
    final guardian = mapOf(mapOf(profile?['guardian'])?['user']);
    return Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 5, runSpacing: 5, children: [
      if (user?['isHidden'] != true) ...[
        LevelPill(level: user?['coinLevel'] ?? 1, send: true, height: _badge),
        LevelPill(level: user?['giftLevel'] ?? 1, send: false, height: _badge),
      ],
      if (wipLevelOf(wip) != null) WipChip(level: wip, colorHex: user?['nameColor'] as String?, height: _badge),
      if (role != null) pill(role!, Pal.cyan, height: _badge),
      if (seat != null) pill(tx('{v1}. koltuk', {'v1': seat! + 1}), Colors.white24, height: _badge),
      if (family != null) pill('${family['name']}', Pal.red, height: _badge),
      if (_v('hostBadge') != null) HostBadgeChip(badge: _v('hostBadge').toString(), height: _badge),
      if (hourly != null) HourlyBadgeChip(badge: hourly, height: _badge),
      if (guardian != null)
        Container(
          height: _badge,
          padding: const EdgeInsets.fromLTRB(2, 2, 8, 2),
          decoration: BoxDecoration(color: const Color(0xFFFF4FA8), borderRadius: BorderRadius.circular(_badge / 2)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            UserAvatar(user: guardian, radius: _badge / 2 - 2),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                '${tx('Koruyucu')}: ${guardian['displayName'] ?? ''}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.white, fontSize: 10.5, height: 1, fontWeight: FontWeight.w800),
              ),
            ),
          ]),
        ),
    ]);
  }

  /// İlişkiler (önce CP, sonra En İyi Arkadaş ve Kanka) ve madalyalar tek satırda; sığmazsa yana kayar.
  Widget _people() {
    Widget person(Map<String, dynamic> u, String kind, Widget photo) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: 5),
          child: GestureDetector(
            onTap: () => onUser(u),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              SizedBox(height: 46, child: Center(child: photo)),
              const SizedBox(height: 3),
              RelationTag(kind),
            ]),
          ),
        );
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none, // yana kayarken kartın kenarına kadar görünür
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (cp != null) person(cp!, 'cp', HeartAvatar(user: cp, size: 46)),
        for (final (kind, u) in relations) person(u, kind, RelationAvatar(user: u, kind: kind, radius: 18)),
        for (final m in medals)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Tooltip(message: (m['name'] ?? '').toString(), child: _medal(Api.absoluteUrl(m['assetUrl'] as String?))),
          ),
      ]),
    );
  }

  Widget _medal(String? url) {
    const none = Icon(Icons.military_tech, color: Pal.amber, size: 34);
    return url == null ? none : NetImg(url, width: 40, height: 40, errorBuilder: (_, __, ___) => none);
  }

  /// Alt çubuk düğmesi; [round]: yönetim düğmesi (yuvarlak zeminli).
  Widget _action(CardAction a, {bool round = false}) => Expanded(
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: a.onTap,
          child: Padding(
            padding: EdgeInsets.symmetric(horizontal: 2, vertical: round ? 0 : 9),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              if (round)
                CircleAvatar(radius: 18, backgroundColor: a.color, child: Icon(a.icon, color: Colors.black87, size: 19))
              else
                Icon(a.icon, color: a.color, size: 24),
              const SizedBox(height: 3),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(a.label, maxLines: 1, style: TextStyle(fontSize: round ? 11 : 11.5, fontWeight: FontWeight.w600)),
              ),
            ]),
          ),
        ),
      );

  /// Köşedeki küçük düğme (dokunma alanı 44).
  Widget _corner(IconData icon, String tip, VoidCallback onTap, {Color color = Colors.white}) => IconButton(
        tooltip: tip,
        onPressed: onTap,
        constraints: const BoxConstraints.tightFor(width: 44, height: 44),
        padding: EdgeInsets.zero,
        icon: CircleAvatar(radius: 15, backgroundColor: Colors.white12, child: Icon(icon, color: color, size: 18)),
      );
}
