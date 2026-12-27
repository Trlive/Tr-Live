import 'dart:async';

import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import 'app_theme.dart';
import 'common.dart';
import 'fig.dart';

/// Saatlik sıralama bileşenleri: rozet, geri sayım, ödül şeridi, geçen saat sonuçları ve ödül geçmişi.
/// Veriler sunucudan gelir; ödül kozmetiktir (Coin/Elmas yok).

/// Saat sınırları sunucuda UTC; burada telefonun yerel saatiyle gösterilir.
String hourLabel(String? iso) {
  final d = DateTime.tryParse(iso ?? '')?.toLocal();
  if (d == null) return '';
  String two(int v) => v.toString().padLeft(2, '0');
  final end = d.add(const Duration(hours: 1));
  return '${two(d.day)}.${two(d.month)} ${two(d.hour)}:00–${two(end.hour)}:00';
}

class HourlyBadgeStyle {
  final List<Color> colors;
  final Color text;
  const HourlyBadgeStyle(this.colors, this.text);
}

HourlyBadgeStyle hourlyBadgeStyle(int rank) {
  if (rank == 1) return const HourlyBadgeStyle([Color(0xFFFFF1A8), Color(0xFFF5C22C), Color(0xFFB57A06)], Color(0xFF3A2500));
  if (rank == 2) return const HourlyBadgeStyle([Color(0xFFFFFFFF), Color(0xFFC9D1DA), Color(0xFF8A95A3)], Color(0xFF1F2A36));
  if (rank == 3) return const HourlyBadgeStyle([Color(0xFFF0B27A), Color(0xFFB86B34), Color(0xFF7A3F17)], Colors.white);
  return const HourlyBadgeStyle([Color(0xFFB07CFF), Color(0xFF7C3AED), Color(0xFF4C1D95)], Colors.white);
}

String hourlyBadgeLabel(int rank, String? kind) {
  final who = kind == 'senders' ? tx('Destekçi') : tx('Yayıncı');
  if (rank <= 3) return tx('Saatin {r}. {w}', {'r': '$rank', 'w': who});
  return tx('Saatlik İlk 10 {w}', {'w': who});
}

/// Profil / üye listesi rozeti. [badge]: sunucudaki `hourlyBadge` ({rank, kind, until}); süresi bitince sunucu null döner.
class HourlyBadgeChip extends StatelessWidget {
  final Map<String, dynamic>? badge;
  final double height;
  const HourlyBadgeChip({super.key, required this.badge, this.height = 18});

  @override
  Widget build(BuildContext context) {
    final rank = (badge?['rank'] as num?)?.toInt();
    if (rank == null || rank < 1) return const SizedBox.shrink();
    final s = hourlyBadgeStyle(rank);
    final h = height;
    return Container(
      height: h,
      padding: EdgeInsets.only(left: h * 0.08, right: h * 0.46),
      decoration: BoxDecoration(
        gradient: LinearGradient(colors: s.colors, begin: Alignment.topCenter, end: Alignment.bottomCenter),
        borderRadius: BorderRadius.circular(h / 2),
        border: Border.all(color: rank <= 3 ? const Color(0xFFFFF3C4) : const Color(0xFFE3CCFF), width: 0.9),
        boxShadow: [BoxShadow(color: s.colors[1].withValues(alpha: 0.45), blurRadius: 5)],
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        SizedBox.square(dimension: h * 0.94, child: OverflowBox(maxWidth: h * 1.24, maxHeight: h * 1.24, child: Fig('rozet_saat', width: h * 1.2, height: h * 1.2))),
        SizedBox(width: h * 0.2),
        Text(hourlyBadgeLabel(rank, badge?['kind']?.toString()), style: TextStyle(fontSize: h * 0.54, height: 1.0, fontWeight: FontWeight.w900, color: s.text)),
      ]),
    );
  }
}

/// Saatin bitişine kalan süre (dakika:saniye). Kendi zamanlayıcısıyla yalnız kendini yeniler (liste her saniye çizilmez).
/// Telefon saati kayık olabilir: sunucu saatiyle aradaki fark düzeltilir. Süre dolunca [onDone] bir kez çağrılır.
class HourlyCountdown extends StatefulWidget {
  final String endsAt;
  final String? serverTime;
  final VoidCallback? onDone;
  final TextStyle? style;
  const HourlyCountdown({super.key, required this.endsAt, this.serverTime, this.onDone, this.style});

  @override
  State<HourlyCountdown> createState() => _HourlyCountdownState();
}

class _HourlyCountdownState extends State<HourlyCountdown> {
  Timer? _t;
  Duration _skew = Duration.zero;
  bool _fired = false;

  @override
  void initState() {
    super.initState();
    _sync();
    _t = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  @override
  void didUpdateWidget(covariant HourlyCountdown old) {
    super.didUpdateWidget(old);
    if (old.endsAt != widget.endsAt) {
      _fired = false;
      _sync();
    }
  }

  void _sync() {
    final srv = DateTime.tryParse(widget.serverTime ?? '');
    _skew = srv == null ? Duration.zero : srv.difference(DateTime.now());
  }

  Duration get left {
    final end = DateTime.tryParse(widget.endsAt);
    if (end == null) return Duration.zero;
    final d = end.difference(DateTime.now().add(_skew));
    return d.isNegative ? Duration.zero : d;
  }

  void _tick() {
    if (!mounted) return;
    setState(() {});
    if (!_fired && left == Duration.zero) {
      _fired = true;
      widget.onDone?.call();
    }
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = left;
    final m = l.inMinutes.toString().padLeft(2, '0');
    final s = (l.inSeconds % 60).toString().padLeft(2, '0');
    return Text('$m:$s', style: widget.style ?? const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 16, fontFeatures: [FontFeature.tabularFigures()]));
  }
}

String _tierRange(Map<String, dynamic> t) {
  final from = t['from'];
  final to = t['to'];
  return from == to ? '$from.' : '$from–$to.';
}

String tierRewardText(Map<String, dynamic> t) {
  final parts = <String>[];
  final h = (t['badgeHours'] as num?)?.toInt() ?? 0;
  if (h > 0) parts.add(tx('{h} sa rozet', {'h': '$h'}));
  for (final it in listOf(t['items'])) {
    parts.add(tx('{v1} · {v2} sa', {'v1': it['name'] ?? it['kindLabel'] ?? '', 'v2': it['hours']}));
  }
  return parts.isEmpty ? tx('Sıralamada yer') : parts.join(' + ');
}

/// Saatlik başlık kartı: geri sayım + ödül kademeleri + "Geçen saat" / "Ödüllerim".
class HourlyHeader extends StatelessWidget {
  final Map<String, dynamic> data;
  final Color accent;
  final VoidCallback onHourEnd;
  const HourlyHeader({super.key, required this.data, required this.accent, required this.onHourEnd});

  @override
  Widget build(BuildContext context) {
    final tiers = listOf(data['tiers']);
    final on = data['rewardsEnabled'] != false;
    return Container(
      margin: const EdgeInsets.fromLTRB(14, 10, 14, 0),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.28),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: Colors.white24),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.timer_outlined, color: Colors.white, size: 18),
          const SizedBox(width: 6),
          // Dar ekranda (ödül düğmeleriyle birlikte) taşmasın: yazı kısalır, geri sayım ve düğmeler her zaman görünür.
          Flexible(
            child: Text(tx('Kalan süre'), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w600, fontSize: 13)),
          ),
          const SizedBox(width: 6),
          HourlyCountdown(
            key: ValueKey(data['endsAt']),
            endsAt: '${data['endsAt']}',
            serverTime: data['serverTime']?.toString(),
            onDone: onHourEnd,
          ),
          const Spacer(),
          const SizedBox(width: 6),
          _pill(context, Icons.history_rounded, tx('Geçen saat'), () => showHourlyResults(context, kind: '${data['kind']}', accent: accent)),
        ]),
        // Ödül kapalıyken (varsayılan: yalnız görüntü) ödül düğmesi ve kademeler gösterilmez.
        if (on) ...[
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            _pill(context, Icons.card_giftcard_rounded, tx('Ödüllerim'), () => showMyHourlyRewards(context, accent: accent)),
            for (final t in tiers)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  gradient: LinearGradient(colors: hourlyBadgeStyle((t['from'] as num?)?.toInt() ?? 4).colors.take(2).toList()),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text('${_tierRange(t)} ${tierRewardText(t)}', style: TextStyle(color: hourlyBadgeStyle((t['from'] as num?)?.toInt() ?? 4).text, fontWeight: FontWeight.w800, fontSize: 11)),
              ),
          ]),
        ],
      ]),
    );
  }

  Widget _pill(BuildContext context, IconData icon, String label, VoidCallback onTap) => GestureDetector(
        onTap: onTap,
        child: Container(
          height: 26,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.18), borderRadius: BorderRadius.circular(13)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, color: Colors.white, size: 14),
            const SizedBox(width: 3),
            Text(label, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 11)),
          ]),
        ),
      );
}

Widget _sheetFrame(BuildContext context, String title, Widget child) => SafeArea(
      top: false,
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.72,
        child: Column(children: [
          const SizedBox(height: 8),
          Container(width: 36, height: 4, decoration: BoxDecoration(color: Colors.white24, borderRadius: BorderRadius.circular(2))),
          Padding(padding: const EdgeInsets.all(12), child: Text(title, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w800, fontSize: 16))),
          Expanded(child: child),
        ]),
      ),
    );

/// Geçmiş saatlerin sonuçları (son 24 kapanan saat seçilebilir).
Future<void> showHourlyResults(BuildContext context, {required String kind, required Color accent}) => showModalBottomSheet<void>(
      context: context,
      backgroundColor: Pal.surface,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => _HourlyResultsSheet(kind: kind, accent: accent),
    );

class _HourlyResultsSheet extends StatefulWidget {
  final String kind;
  final Color accent;
  const _HourlyResultsSheet({required this.kind, required this.accent});

  @override
  State<_HourlyResultsSheet> createState() => _HourlyResultsSheetState();
}

class _HourlyResultsSheetState extends State<_HourlyResultsSheet> {
  String? _hour;

  @override
  Widget build(BuildContext context) {
    final title = widget.kind == 'senders' ? tx('Saatin Destekçileri') : tx('Saatin Yayıncıları');
    return _sheetFrame(
      context,
      title,
      AsyncBody<Map<String, dynamic>>(
        version: _hour,
        load: () => Api.get('/api/leaderboards/hourly/results', query: {'kind': widget.kind, 'hour': ?_hour}),
        builder: (context, d, _) {
          final hours = (d['hours'] as List? ?? const []).map((e) => '$e').toList();
          final entries = listOf(d['entries']);
          final cur = d['hour']?.toString();
          return Column(children: [
            if (hours.isNotEmpty)
              SizedBox(
                height: 34,
                child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 12), children: [
                  for (final h in hours)
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: ChoiceChip(
                        label: Text(hourLabel(h).split(' ').last, style: const TextStyle(fontSize: 12)),
                        selected: h == cur,
                        selectedColor: widget.accent,
                        onSelected: (_) => setState(() => _hour = h),
                      ),
                    ),
                ]),
              ),
            const SizedBox(height: 6),
            if (cur != null) Text(hourLabel(cur), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
            Expanded(
              child: entries.isEmpty
                  ? Center(child: Text(tx('Bu saatte sıralama oluşmadı.'), style: const TextStyle(color: Pal.textDim)))
                  : ListView(padding: const EdgeInsets.fromLTRB(12, 8, 12, 16), children: [
                      for (final e in entries)
                        Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                          decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(10)),
                          child: Row(children: [
                            HourlyRankDot((e['rank'] as num).toInt()),
                            const SizedBox(width: 10),
                            UserAvatar(user: mapOf(e['user']), radius: 18),
                            const SizedBox(width: 10),
                            Expanded(child: Text('${mapOf(e['user'])?['displayName'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700))),
                          ]),
                        ),
                    ]),
            ),
          ]);
        },
      ),
    );
  }
}

/// Sıra madalyası: ilk üçte altın / gümüş / bronz, sonrakilerde mor; ince ışıklı halka.
class HourlyRankDot extends StatelessWidget {
  final int rank;
  const HourlyRankDot(this.rank, {super.key});

  @override
  Widget build(BuildContext context) {
    final s = hourlyBadgeStyle(rank);
    return Container(
      width: 28,
      height: 28,
      padding: const EdgeInsets.all(2.2),
      decoration: BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [s.colors.first, s.colors.last, s.colors[1]])),
      child: DecoratedBox(
        decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(center: const Alignment(-0.35, -0.5), radius: 1.1, colors: s.colors)),
        child: Center(child: Text('$rank', style: TextStyle(color: s.text, height: 1.0, fontWeight: FontWeight.w900, fontSize: rank > 9 ? 11.5 : 13.5))),
      ),
    );
  }
}

/// Benim saatlik ödül geçmişim.
Future<void> showMyHourlyRewards(BuildContext context, {required Color accent}) => showModalBottomSheet<void>(
      context: context,
      backgroundColor: Pal.surface,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (ctx) => _sheetFrame(
        ctx,
        tx('Saatlik ödüllerim'),
        AsyncBody<Map<String, dynamic>>(
          load: () => Api.get('/api/leaderboards/hourly/my-rewards'),
          builder: (context, d, _) {
            final list = listOf(d['rewards']);
            if (list.isEmpty) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(tx('Henüz saatlik sıralamaya girmedin. Bir saatte ilk 10\'a gir, rozetini kazan.'), textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                ),
              );
            }
            return ListView(padding: const EdgeInsets.fromLTRB(12, 0, 12, 16), children: [
              for (final r in list)
                Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(10)),
                  child: Row(children: [
                    HourlyRankDot((r['rank'] as num).toInt()),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(hourlyBadgeLabel((r['rank'] as num).toInt(), r['kind']?.toString()), style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w800)),
                        Text(hourLabel(r['hour']?.toString()), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                        if (listOf(r['items']).isNotEmpty)
                          Text(listOf(r['items']).map((it) => tx('{v1} · {v2} sa', {'v1': it['name'], 'v2': it['hours']})).join(', '), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                        if ((int.tryParse('${r['coins'] ?? 0}') ?? 0) > 0)
                          Text('+${fmtNumber(r['coins'])} Coin', style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w800, fontSize: 12)),
                      ]),
                    ),
                    if (r['badgeActive'] == true)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(color: Pal.green.withValues(alpha: 0.2), borderRadius: BorderRadius.circular(10)),
                        child: Text(tx('Rozet aktif'), style: const TextStyle(color: Pal.green, fontWeight: FontWeight.w700, fontSize: 11)),
                      ),
                  ]),
                ),
            ]);
          },
        ),
      ),
    );
