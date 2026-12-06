import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/error_log.dart';
import 'app_theme.dart';
import 'common.dart';

/// Seviye renkleri: uygulama paletinden (siyah-altın), sade. LV1 yeşil → LV5 altın.
const List<Color> kRocketColors = [Pal.green, Pal.amber, Pal.orange, Pal.red, Pal.gold];
Color rocketColor(int level) => kRocketColors[(level - 1).clamp(0, 4).toInt()];

/// Basit roket çizimi (gövde, pencere, kanatlar, alev). Görsel dosyası gerekmez.
class RocketIcon extends StatelessWidget {
  final double size;
  final Color color;
  final bool flame;
  const RocketIcon({super.key, this.size = 32, this.color = Pal.gold, this.flame = true});

  @override
  Widget build(BuildContext context) => SizedBox(width: size, height: size, child: CustomPaint(painter: _RocketPainter(color, flame)));
}

class _RocketPainter extends CustomPainter {
  final Color color;
  final bool flame;
  const _RocketPainter(this.color, this.flame);

  @override
  void paint(Canvas canvas, Size s) {
    final w = s.width;
    final h = s.height;
    final cx = w / 2;
    // Alev
    if (flame) {
      final f = Path()
        ..moveTo(cx - w * 0.12, h * 0.78)
        ..quadraticBezierTo(cx, h * 1.08, cx + w * 0.12, h * 0.78)
        ..close();
      canvas.drawPath(f, Paint()..color = Pal.orange);
    }
    // Kanatlar
    final fin = Paint()..color = color.withValues(alpha: 0.75);
    canvas.drawPath(
      Path()
        ..moveTo(cx - w * 0.16, h * 0.55)
        ..lineTo(cx - w * 0.36, h * 0.82)
        ..lineTo(cx - w * 0.14, h * 0.76)
        ..close(),
      fin,
    );
    canvas.drawPath(
      Path()
        ..moveTo(cx + w * 0.16, h * 0.55)
        ..lineTo(cx + w * 0.36, h * 0.82)
        ..lineTo(cx + w * 0.14, h * 0.76)
        ..close(),
      fin,
    );
    // Gövde
    final body = Path()
      ..moveTo(cx, h * 0.04)
      ..cubicTo(cx + w * 0.30, h * 0.22, cx + w * 0.22, h * 0.62, cx + w * 0.15, h * 0.8)
      ..lineTo(cx - w * 0.15, h * 0.8)
      ..cubicTo(cx - w * 0.22, h * 0.62, cx - w * 0.30, h * 0.22, cx, h * 0.04)
      ..close();
    canvas.drawPath(body, Paint()..color = color);
    canvas.drawPath(body, Paint()..color = Pal.onBright.withValues(alpha: 0.35)..style = PaintingStyle.stroke..strokeWidth = math.max(1, w * 0.04));
    // Pencere
    canvas.drawCircle(Offset(cx, h * 0.34), w * 0.09, Paint()..color = Pal.bg);
    canvas.drawCircle(Offset(cx, h * 0.34), w * 0.09, Paint()..color = Pal.text.withValues(alpha: 0.5)..style = PaintingStyle.stroke..strokeWidth = math.max(1, w * 0.03));
  }

  @override
  bool shouldRepaint(_RocketPainter old) => old.color != color || old.flame != flame;
}

BigInt _big(dynamic v) => BigInt.tryParse('${v ?? 0}') ?? BigInt.zero;

double _ratio(dynamic fuel, dynamic target) {
  final t = _big(target);
  if (t <= BigInt.zero) return 0;
  return (_big(fuel).toDouble() / t.toDouble()).clamp(0.0, 1.0).toDouble();
}

/// Odanın sağ altında duran küçük roket: simge + ilerleme çubuğu. Dokununca [showRocketSheet] açılır.
/// Soket olayları oda ekranından [onEvent] ile verilir (`room_rocket`, `room_rocket_boom`).
class RoomRocketDock extends StatefulWidget {
  final String roomId;
  const RoomRocketDock({super.key, required this.roomId});

  @override
  State<RoomRocketDock> createState() => RoomRocketDockState();
}

class RoomRocketDockState extends State<RoomRocketDock> {
  Map<String, dynamic>? _r;
  String? _boom;
  Timer? _boomTimer;
  Timer? _buffTimer;

  @override
  void initState() {
    super.initState();
    refresh();
  }

  @override
  void dispose() {
    _boomTimer?.cancel();
    _buffTimer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    try {
      final res = await Api.get('/api/rooms/${widget.roomId}/rocket');
      final r = mapOf(res['rocket']);
      if (mounted && r != null) _apply(r);
    } catch (e) {
      ErrorLog.add('Roket · yükleme', e);
    }
  }

  void _apply(Map<String, dynamic> r) {
    setState(() => _r = {...?_r, ...r});
    _buffTimer?.cancel();
    final until = (r['buffUntil'] as num?)?.toInt();
    if (until != null) {
      final ms = until - DateTime.now().millisecondsSinceEpoch;
      if (ms > 0) _buffTimer = Timer(Duration(milliseconds: ms + 200), () {
        if (mounted) setState(() {});
      });
    }
  }

  void onEvent(Map<String, dynamic> e) {
    if (!mounted) return;
    if (e['type'] == 'room_rocket') {
      _apply(e);
    } else if (e['type'] == 'room_rocket_boom') {
      final lv = (e['level'] as num?)?.toInt() ?? 1;
      final mvp = mapOf(e['mvp'])?['displayName'];
      setState(() => _boom = mvp == null ? tx('LV{n} roketi patladı!', {'n': lv}) : tx('LV{n} roketi patladı! MVP: {name}', {'n': lv, 'name': mvp}));
      _boomTimer?.cancel();
      _boomTimer = Timer(const Duration(seconds: 6), () {
        if (mounted) setState(() => _boom = null);
      });
      refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    if (r == null || r['enabled'] == false) return const SizedBox.shrink();
    final level = (r['level'] as num?)?.toInt() ?? 1;
    final done = r['done'] == true;
    final pct = done ? 1.0 : _ratio(r['fuel'], r['target']);
    final until = (r['buffUntil'] as num?)?.toInt() ?? 0;
    final buff = until > DateTime.now().millisecondsSinceEpoch;
    final color = rocketColor(level);
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
      if (_boom != null)
        Container(
          margin: const EdgeInsets.only(bottom: 6),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          constraints: const BoxConstraints(maxWidth: 220),
          decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(Rad.md), border: Border.all(color: Pal.gold)),
          child: Text(_boom!, style: const TextStyle(color: Pal.text, fontSize: 12, fontWeight: FontWeight.w800)),
        ),
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => showRocketSheet(context, widget.roomId),
        child: Container(
          width: 52,
          padding: const EdgeInsets.fromLTRB(6, 6, 6, 5),
          decoration: BoxDecoration(
            color: Pal.surface.withValues(alpha: 0.92),
            borderRadius: BorderRadius.circular(Rad.md),
            border: Border.all(color: buff ? Pal.orange : Pal.outline, width: buff ? 2 : 1),
          ),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Stack(clipBehavior: Clip.none, children: [
              RocketIcon(size: 30, color: color),
              if (buff)
                const Positioned(
                  right: -8,
                  top: -4,
                  child: Text('x2', style: TextStyle(color: Pal.orange, fontSize: 10, fontWeight: FontWeight.w900)),
                ),
            ]),
            const SizedBox(height: 3),
            ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: LinearProgressIndicator(value: pct, minHeight: 4, backgroundColor: Pal.bg, valueColor: AlwaysStoppedAnimation<Color>(color)),
            ),
            const SizedBox(height: 2),
            Text(done ? 'MAX' : '${(pct * 100).floor()}%', style: const TextStyle(color: Pal.textDim, fontSize: 9, fontWeight: FontWeight.w800)),
          ]),
        ),
      ),
    ]);
  }
}

Future<void> showRocketSheet(BuildContext context, String roomId) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Pal.surface,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Rad.lg))),
    builder: (_) => _RocketSheet(roomId: roomId),
  );
}

class _RocketSheet extends StatefulWidget {
  final String roomId;
  const _RocketSheet({required this.roomId});

  @override
  State<_RocketSheet> createState() => _RocketSheetState();
}

class _RocketSheetState extends State<_RocketSheet> {
  Map<String, dynamic>? _r;
  List<String> _rules = const [];
  String? _error;
  int? _sel;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _load();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      final until = (_r?['buffUntil'] as num?)?.toInt() ?? 0;
      if (mounted && until > 0) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final res = await Api.get('/api/rooms/${widget.roomId}/rocket');
      if (!mounted) return;
      setState(() {
        _r = mapOf(res['rocket']);
        _rules = (res['rules'] is List ? res['rules'] as List : const []).map((x) => '$x').toList();
        _error = null;
      });
    } catch (e) {
      ErrorLog.add('Roket · sayfa', e);
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  void _showRules() {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tx('Kurallar')),
        content: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            for (var i = 0; i < _rules.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('${i + 1}. ${tx(_rules[i])}', style: const TextStyle(color: Pal.text, fontSize: 13, height: 1.35)),
              ),
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tx('Tamam')))],
      ),
    );
  }

  String _left(int ms) {
    final s = (ms / 1000).ceil().clamp(0, 359999).toInt();
    final m = s ~/ 60;
    return '${m.toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    final maxH = MediaQuery.sizeOf(context).height * 0.88;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxH),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
            child: Row(children: [
              IconButton(icon: const Icon(Icons.help_outline, color: Pal.textDim), tooltip: tx('Kurallar'), onPressed: _rules.isEmpty ? null : _showRules),
              Expanded(child: Center(child: Text(tx('Roket Patlaması'), style: const TextStyle(color: Pal.text, fontSize: 17, fontWeight: FontWeight.w900)))),
              IconButton(icon: const Icon(Icons.close, color: Pal.textDim), onPressed: () => Navigator.pop(context)),
            ]),
          ),
          Flexible(child: _body(r)),
        ]),
      ),
    );
  }

  Widget _body(Map<String, dynamic>? r) {
    if (_error != null) {
      return Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(_error!, style: const TextStyle(color: Pal.textDim)),
          TextButton(onPressed: _load, child: Text(tx('Tekrar dene'))),
        ]),
      );
    }
    if (r == null) return const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()));
    final levels = listOf(r['levels']);
    final cur = (r['level'] as num?)?.toInt() ?? 1;
    final sel = _sel ?? cur;
    final lv = levels.firstWhere((x) => x['level'] == sel, orElse: () => levels.first);
    final state = '${lv['state']}';
    final color = rocketColor(sel);
    final pct = _ratio(lv['fuel'], lv['target']);
    final until = (r['buffUntil'] as num?)?.toInt() ?? 0;
    final buffMs = until - DateTime.now().millisecondsSinceEpoch;
    final top = listOf(r['top']);
    final rewards = mapOf(lv['rewards']) ?? const {};
    final mvp = listOf(rewards['mvp']);
    final pool = listOf(rewards['pool']);
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final l in levels)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text('LV${l['level']}'),
                  selected: l['level'] == sel,
                  selectedColor: rocketColor((l['level'] as num).toInt()),
                  labelStyle: TextStyle(color: l['level'] == sel ? Pal.onBright : Pal.textDim, fontWeight: FontWeight.w900),
                  backgroundColor: Pal.bg,
                  side: const BorderSide(color: Pal.outline),
                  onSelected: (_) => setState(() => _sel = (l['level'] as num).toInt()),
                ),
              ),
          ]),
        ),
        const SizedBox(height: 16),
        Center(child: Opacity(opacity: state == 'locked' ? 0.45 : 1, child: RocketIcon(size: 110, color: color, flame: state == 'active'))),
        const SizedBox(height: 10),
        Text(
          state == 'done' ? tx('Bu seviyenin roketi patladı') : state == 'locked' ? tx('Önceki seviye patlayınca açılır') : tx('Roketi patlatmak için hediyeler gönderin'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(value: pct, minHeight: 10, backgroundColor: Pal.bg, valueColor: AlwaysStoppedAnimation<Color>(color)),
        ),
        const SizedBox(height: 6),
        Text('${fmtNumber(lv['fuel'])}/${fmtNumber(lv['target'])}', textAlign: TextAlign.center, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w800)),
        if (buffMs > 0) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 6),
            decoration: BoxDecoration(color: Pal.orange.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(Rad.sm), border: Border.all(color: Pal.orange)),
            child: Text('${tx('BUFF aktif: yakıt 2 kat')} · ${_left(buffMs)}', textAlign: TextAlign.center, style: const TextStyle(color: Pal.orange, fontWeight: FontWeight.w900, fontSize: 12)),
          ),
        ],
        if (state == 'active') ...[
          const SizedBox(height: 12),
          Text('${tx('Senin katkın')}: ${fmtNumber(r['myFuel'])}', style: const TextStyle(color: Pal.textDim, fontSize: 12)),
          if (top.isNotEmpty) ...[
            const SizedBox(height: 6),
            for (final t in top)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(children: [
                  Text('${t['rank']}.', style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w900)),
                  const SizedBox(width: 8),
                  UserAvatar(user: mapOf(t['user']), radius: 12),
                  const SizedBox(width: 8),
                  Expanded(child: Text('${mapOf(t['user'])?['displayName'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.text, fontSize: 13))),
                  Text(fmtNumber(t['fuel']), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                ]),
              ),
          ],
        ],
        const SizedBox(height: 14),
        Text(tx('Ödüller'), style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w900)),
        const SizedBox(height: 8),
        if (mvp.isEmpty && pool.isEmpty)
          Text(tx('Bu seviye için ödül tanımlanmadı.'), style: const TextStyle(color: Pal.textDim, fontSize: 12))
        else
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final it in mvp) _RewardTile(item: it, mvp: true),
            for (final it in pool) _RewardTile(item: it, mvp: false),
          ]),
      ]),
    );
  }
}

class _RewardTile extends StatelessWidget {
  final Map<String, dynamic> item;
  final bool mvp;
  const _RewardTile({required this.item, required this.mvp});

  @override
  Widget build(BuildContext context) {
    final url = Api.absoluteUrl(item['imageUrl'] as String?);
    return Container(
      width: 78,
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(color: Pal.bg, borderRadius: BorderRadius.circular(Rad.sm), border: Border.all(color: mvp ? Pal.gold : Pal.outline)),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (mvp) const Text('MVP', style: TextStyle(color: Pal.gold, fontSize: 10, fontWeight: FontWeight.w900)),
        SizedBox(
          width: 44,
          height: 44,
          child: url == null
              ? const Icon(Icons.card_giftcard, color: Pal.textDim)
              : Image.network(url, fit: BoxFit.contain, errorBuilder: (_, __, ___) => const Icon(Icons.card_giftcard, color: Pal.textDim)),
        ),
        const SizedBox(height: 4),
        Text('${item['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.text, fontSize: 10)),
        Text(tx('{n} gün', {'n': item['days']}), style: const TextStyle(color: Pal.textDim, fontSize: 10)),
      ]),
    );
  }
}
