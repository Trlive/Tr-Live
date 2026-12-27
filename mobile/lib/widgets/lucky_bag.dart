import 'dart:async';
import 'dart:math' as math;
import '../l10n/l10n.dart';
import 'package:flutter/material.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import 'common.dart';
import 'fig.dart';
import 'level_badge.dart';
import 'id_badge.dart';
import 'ornaments.dart';
import 'style_cosmetics.dart';

/// Şanslı çanta kademeleri (sunucudaki ayarla aynı; sunucu doğrular).
const _tiers = [
  ('n3', false, 3000, 10),
  ('n6', false, 6000, 20),
  ('n9', false, 9000, 30),
  ('s30', true, 30000, 50),
  ('s60', true, 60000, 50),
  ('s90', true, 90000, 50),
];

const _wineText = Color(0xFF7A0F26);
const _cream = Color(0xFFFFF1C9);
const _goldRim = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFA8680F), Color(0xFFFFD976)]);
const _wine = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF6B0C24), Color(0xFF3A0716), Color(0xFF1C050D)]);

/// Altın düğme (Tamam / Gönder).
Widget _goldButton(String text, VoidCallback? onTap, {double height = 44, Widget? child}) => GestureDetector(
      onTap: onTap,
      child: Container(
        height: height,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(height / 2),
          gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF7CF), Color(0xFFFFD658), Color(0xFFF0A42A)], stops: [0, 0.5, 1]),
          border: Border.all(color: const Color(0xFFFFFBE8), width: 1.2),
          boxShadow: const [BoxShadow(color: Color(0x73F2A92A), blurRadius: 12, offset: Offset(0, 3)), BoxShadow(color: Color(0x59000000), blurRadius: 4, offset: Offset(0, 2))],
        ),
        child: child ?? Text(text, style: const TextStyle(color: _wineText, fontWeight: FontWeight.w900, fontSize: 16)),
      ),
    );

/// Altın kenarlı koyu kadife kart (açma ve kurallar pencereleri).
Widget _velvetCard({required Widget child, EdgeInsets padding = EdgeInsets.zero, double radius = 24}) => DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(radius),
        gradient: _goldRim,
        boxShadow: const [BoxShadow(color: Color(0x99000000), blurRadius: 22, offset: Offset(0, 8)), BoxShadow(color: Color(0x40F2B92A), blurRadius: 18)],
      ),
      child: Padding(
        padding: const EdgeInsets.all(2),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(radius - 2),
          child: DecoratedBox(decoration: const BoxDecoration(gradient: _wine), child: Padding(padding: padding, child: child)),
        ),
      ),
    );

/// Kesenin sahnesi: kadife zemin, dönen ışınlar, uçuşan paralar ve ortada [child] (kese ya da kazanılan para).
class _BagScene extends StatefulWidget {
  final double height;

  /// Işınların ve [child]'ın merkezi (sahnenin yüksekliğine oran).
  final double center;
  final Widget child;
  const _BagScene({required this.height, required this.child, this.center = 0.5});

  @override
  State<_BagScene> createState() => _BagSceneState();
}

class _BagSceneState extends StyleLoopState<_BagScene> {
  // Paraların yeri (genişlik ve yüksekliğe oran), boyu (yüksekliğe oran) ve görseli.
  static const _coins = [
    (0.11, 0.45, 0.19, 'para_e1'),
    (0.89, 0.40, 0.18, 'para_e2'),
    (0.24, 0.64, 0.14, 'para_e3'),
    (0.77, 0.60, 0.14, 'para_e3'),
    (0.10, 0.83, 0.15, 'para_e2'),
    (0.89, 0.80, 0.20, 'para_e1'),
  ];

  @override
  Duration get period => const Duration(milliseconds: 9000);

  @override
  Widget build(BuildContext context) {
    final h = widget.height;
    return SizedBox(
      height: h,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(center: Alignment(0, widget.center * 2 - 1), radius: 0.85, colors: const [Color(0xFFFF6A72), Color(0xFFD01E44), Color(0xFF7A0C28), Color(0xFF4A0718)], stops: const [0, 0.34, 0.78, 1]),
        ),
        child: LayoutBuilder(builder: (_, box) {
          final w = box.maxWidth;
          return Stack(clipBehavior: Clip.hardEdge, children: [
            Positioned.fill(
              child: RepaintBoundary(
                child: AnimatedBuilder(
                  animation: loop,
                  builder: (_, _) {
                    final t = loop.value * math.pi * 2;
                    return Stack(children: [
                      Positioned(
                        left: w / 2 - w * 0.75,
                        top: h * widget.center - w * 0.75,
                        width: w * 1.5,
                        height: w * 1.5,
                        child: CustomPaint(painter: RayBurstPainter(color: const Color(0x73FFE9A6), count: 14, angle: t / 14)),
                      ),
                      for (final (i, c) in _coins.indexed)
                        Positioned(
                          left: w * c.$1 - h * c.$3 / 2,
                          top: h * c.$2 - h * c.$3 / 2 + h * 0.022 * math.sin(t * 2 + i * 1.7),
                          child: Transform.rotate(angle: 0.12 * math.sin(t * 2 + i * 2.3), child: Fig(c.$4, width: h * c.$3, height: h * c.$3)),
                        ),
                      Positioned.fill(child: CustomPaint(painter: _SparkPainter(loop.value))),
                    ]);
                  },
                ),
              ),
            ),
            Align(alignment: Alignment(0, widget.center * 2 - 1), child: widget.child),
            // Sahnenin alt kenarı: uçlara doğru sönen ince altın çizgi.
            const Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: 1.4,
              child: DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(colors: [Color(0x33F2B92A), Color(0xFFFFE9A6), Color(0xFFF2B92A), Color(0x33F2B92A)]))),
            ),
          ]);
        }),
      ),
    );
  }
}

/// Sahnede sırayla parlayan küçük yıldızlar.
class _SparkPainter extends CustomPainter {
  final double t;
  _SparkPainter(this.t);
  static const _spots = [Offset(0.18, 0.14), Offset(0.9, 0.44), Offset(0.34, 0.34), Offset(0.66, 0.28), Offset(0.07, 0.6), Offset(0.62, 0.8), Offset(0.95, 0.8), Offset(0.42, 0.08)];

  @override
  void paint(Canvas canvas, Size size) {
    for (var i = 0; i < _spots.length; i++) {
      final k = math.sin((t * 4 + i * 0.37) % 1 * math.pi);
      styleSparkle(canvas, Offset(_spots[i].dx * size.width, _spots[i].dy * size.height), size.height * (0.03 + 0.012 * (i % 3)) * k * k, const Color(0xFFFFF6D6).withValues(alpha: 0.9 * k));
    }
  }

  @override
  bool shouldRepaint(_SparkPainter o) => o.t != t;
}

/// Şanslı çanta kuralları (Figma metni).
void _bagRules(BuildContext context) {
  showDialog<void>(
    context: context,
    builder: (c) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: 30),
      child: _velvetCard(
        padding: const EdgeInsets.fromLTRB(18, 18, 18, 18),
        child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
          goldText(tx('Şanslı çanta kuralları'), 19),
          const SizedBox(height: 14),
          Text(
            tx('1- Bir şanslı çanta gönderdiğinizde, seçtiğiniz miktarda Coin bakiyenizden harcanır. Şanslı çanta atıldığında '
            'oda içerisindeki kullanıcılar şanslı çantadan Coin alır.\n\n2- Şanslı çantayı açtığınızda rastgele miktarda Coin alırsınız.\n\n3- Süresi dolunca açılmamış Coinler gönderen kullanıcıya iade edilir.\n\n4- Şanslı çanta göndermek EXP değerinize etki etmez.\n\n5- Herhangi bir reklam içeriği yasaktır, aksi taktirde sonsuza dek yasaklanırsınız!'),
            style: const TextStyle(color: _cream, fontSize: 13.5, height: 1.4),
          ),
          const SizedBox(height: 18),
          _goldButton(tx('Tamam'), () => Navigator.pop(c), height: 42),
        ])),
      ),
    ),
  );
}

/// Çanta gönderme penceresi: koyu kadife zemin, Şanslı / Süper sekmesi, kademe büyüdükçe büyüyen keseler (seçilende ışınlar
/// ve altın kenar), Coin ve kişi sayısı, altın Gönder düğmesi.
Future<void> showBagSend(BuildContext context, String roomId) async {
  final noteCtl = TextEditingController();
  var picked = 'n3';
  var slots = 50; // süper çantada kişi sayısı
  var sending = false;
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (c) => StatefulBuilder(
      builder: (c, setS) {
        final t = _tiers.firstWhere((x) => x.$1 == picked);
        final isSuper = t.$2;
        final list = _tiers.where((x) => x.$2 == isSuper).toList();

        Widget tab(String label, bool sup) {
          final sel = isSuper == sup;
          return Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setS(() => picked = sup ? 's30' : 'n3'),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 150),
                height: 36,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  gradient: sel ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF1B8), Color(0xFFF2B233)]) : null,
                  borderRadius: BorderRadius.circular(18),
                ),
                child: FittedBox(fit: BoxFit.scaleDown, child: Text(label, style: TextStyle(color: sel ? _wineText : _cream, fontWeight: FontWeight.w800, fontSize: 14))),
              ),
            ),
          );
        }

        Widget card((String, bool, int, int) x, int step) {
          final sel = picked == x.$1;
          final art = 62.0 + step * 9; // kademe büyüdükçe kese büyür
          return GestureDetector(
            onTap: () => setS(() => picked = x.$1),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              padding: const EdgeInsets.fromLTRB(4, 6, 4, 10),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(16),
                gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: sel ? const [Color(0xFFC81F45), Color(0xFF7A0F2A)] : const [Color(0x33FFFFFF), Color(0x14FFFFFF)]),
                border: Border.all(color: sel ? const Color(0xFFFFD976) : const Color(0x33FFE9A6), width: sel ? 1.8 : 1),
                boxShadow: sel ? const [BoxShadow(color: Color(0x80F2B92A), blurRadius: 14)] : null,
              ),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                SizedBox(
                  height: 84,
                  child: Stack(alignment: Alignment.center, clipBehavior: Clip.none, children: [
                    if (sel) const Positioned(left: -4, right: -4, top: -8, bottom: -8, child: IgnorePointer(child: CustomPaint(painter: RayBurstPainter(color: Color(0xB3FFE9A6), count: 12)))),
                    Fig('kese', width: art, height: art),
                  ]),
                ),
                const SizedBox(height: 2),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    const Fig('para', width: 17, height: 17),
                    const SizedBox(width: 4),
                    Text(fmtNumber(x.$3), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Colors.white)),
                  ]),
                ),
                const SizedBox(height: 2),
                Text(x.$2 ? tx('{slots} kişi', {'slots': slots}) : tx('{v1} kişi', {'v1': x.$4}), style: const TextStyle(fontSize: 11.5, color: Color(0xFFFFE9A6), fontWeight: FontWeight.w600)),
              ]),
            ),
          );
        }

        return Container(
          padding: EdgeInsets.fromLTRB(16, 10, 16, MediaQuery.viewInsetsOf(c).bottom + 14),
          decoration: const BoxDecoration(
            borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
            gradient: _wine,
            border: Border(top: BorderSide(color: Color(0xFFF2B92A), width: 1.6)),
          ),
          child: SafeArea(
            top: false,
            child: SingleChildScrollView(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Container(width: 38, height: 4, decoration: BoxDecoration(color: const Color(0x80FFE9A6), borderRadius: BorderRadius.circular(2))),
                SizedBox(
                  height: 48,
                  width: double.infinity,
                  child: Stack(alignment: Alignment.center, children: [
                    goldText(isSuper ? tx('Süper Şanslı Çanta') : tx('Şanslı Çanta'), 20),
                    Positioned(
                      right: 0,
                      child: IconButton(tooltip: tx('Kurallar'), onPressed: () => _bagRules(c), icon: const Icon(Icons.help_outline, color: Color(0xFFFFE9A6))),
                    ),
                  ]),
                ),
                Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(color: const Color(0x40000000), borderRadius: BorderRadius.circular(21), border: Border.all(color: const Color(0x4DF2B92A))),
                  child: Row(children: [tab(tx('Şanslı Çanta'), false), const SizedBox(width: 4), tab(tx('Süper Şanslı Çanta'), true)]),
                ),
                const SizedBox(height: 16),
                Row(children: [
                  for (var i = 0; i < list.length; i++) ...[
                    if (i > 0) const SizedBox(width: 10),
                    Expanded(child: card(list[i], i)),
                  ],
                ]),
                if (isSuper) ...[
                  const SizedBox(height: 16),
                  Align(alignment: Alignment.centerLeft, child: Text(tx('Kaç kişi açabilsin?'), style: const TextStyle(color: _cream, fontSize: 13, fontWeight: FontWeight.w700))),
                  const SizedBox(height: 6),
                  Row(children: [
                    for (final n in const [50, 100, 150, 200])
                      Expanded(
                        child: GestureDetector(
                          onTap: () => setS(() => slots = n),
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 150),
                            margin: const EdgeInsets.symmetric(horizontal: 3),
                            padding: const EdgeInsets.symmetric(vertical: 7),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(16),
                              gradient: slots == n ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF1B8), Color(0xFFF2B233)]) : null,
                              color: slots == n ? null : const Color(0x24FFFFFF),
                              border: Border.all(color: slots == n ? const Color(0xFFFFFBE8) : const Color(0x33FFE9A6)),
                            ),
                            child: Text('$n', style: TextStyle(color: slots == n ? _wineText : _cream, fontWeight: FontWeight.w800, fontSize: 13)),
                          ),
                        ),
                      ),
                  ]),
                  const SizedBox(height: 10),
                  TextField(
                    controller: noteCtl,
                    maxLength: 100,
                    style: const TextStyle(color: Colors.white),
                    decoration: InputDecoration(
                      hintText: tx('Çanta notu (açmak isteyenler sohbete yazar)'),
                      hintStyle: const TextStyle(color: Colors.white70, fontSize: 13),
                      filled: true,
                      fillColor: const Color(0x33000000),
                      isDense: true,
                      counterStyle: const TextStyle(color: Colors.white70),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
                      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Color(0x40FFE9A6))),
                      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Color(0xFFF2B92A), width: 1.4)),
                    ),
                  ),
                  Text(tx('Süper çanta tüm odalarda duyurulur; geri sayım bitince açılır.'), style: const TextStyle(color: Color(0xFFFFE9A6), fontSize: 12)),
                ],
                const SizedBox(height: 18),
                _goldButton(
                  '',
                  sending
                      ? null
                      : () async {
                          setS(() => sending = true);
                          final r = await guard(c, () => Api.postOnce('/api/rooms/$roomId/lucky-bags', {'tier': picked, if (isSuper) 'note': noteCtl.text.trim(), if (isSuper) 'slots': slots}));
                          _applyBalance(r);
                          if (!c.mounted) return;
                          setS(() => sending = false);
                          if (r != null) Navigator.pop(c);
                        },
                  height: 48,
                  child: sending
                      ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: _wineText))
                      : Row(mainAxisSize: MainAxisSize.min, children: [
                          Text(tx('Gönder  '), style: const TextStyle(color: _wineText, fontWeight: FontWeight.w900, fontSize: 17)),
                          const Fig('para', width: 20, height: 20),
                          const SizedBox(width: 4),
                          Text(fmtNumber(t.$3), style: const TextStyle(color: _wineText, fontWeight: FontWeight.w900, fontSize: 17)),
                        ]),
                ),
              ]),
            ),
          ),
        );
      },
    ),
  );
  disposeAfterDialog(noteCtl);
}

/// Gönderme / açma yanıtındaki yeni Coin bakiyesi ekrana yazılır (eskiden sayı, sayfa yenilenene kadar eski kalıyordu).
void _applyBalance(Map<String, dynamic>? r) {
  if (r == null) return;
  final b = r['balance'];
  if (b != null) {
    Session.setCoins('$b');
  } else {
    unawaited(Session.refresh().catchError((_) {})); // eski sunucu
  }
}

/// Çantayı açma penceresi: altın kenarlı kadife kart; üstte ışınlar ve uçuşan paralarla kese, sahnenin alt kenarında büyük
/// altın para düğme (geri sayım → AÇ), altında tutar, açan kişi sayısı ve süper çantanın notu.
Future<void> showBagClaim(BuildContext context, String roomId, Map<String, dynamic> bag) {
  return showDialog<void>(context: context, barrierColor: Colors.black54, builder: (c) => _ClaimDialog(roomId: roomId, bag: bag));
}

class _ClaimDialog extends StatefulWidget {
  final String roomId;
  final Map<String, dynamic> bag;
  const _ClaimDialog({required this.roomId, required this.bag});
  @override
  State<_ClaimDialog> createState() => _ClaimDialogState();
}

class _ClaimDialogState extends State<_ClaimDialog> {
  /// Bu oturumda notu gönderilen süper çantalar (pencere kapanıp açılınca yeniden istenmez).
  static final Set<String> _notedBags = {};
  Timer? _t;
  StreamSubscription? _sub;
  List<Map<String, dynamic>> _claims = [];
  int _toOpen = 0; // açılmasına kalan saniye (süper çanta geri sayımı)
  int _left = 1 << 30; // kapanmasına kalan saniye
  bool _noteSent = false;
  bool _busy = false;
  String? _won;
  String? _failed;

  Map<String, dynamic> get _b => widget.bag;
  bool get _super => _b['kind'] == 'super';

  @override
  void initState() {
    super.initState();
    _won = _b['mine']?.toString();
    // Sunucu bilgisi varsa o esas; yoksa bu oturumda gönderilmiş olması yeter.
    _noteSent = _b['noteSaid'] is bool ? _b['noteSaid'] == true : _notedBags.contains('${_b['id']}');
    _claims = _sorted(listOf(_b['claims']));
    _tick();
    _t = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
    // Çantadan yeni pay alan olursa kazanç şeridine eklenir.
    _sub = SocketService.instance.events.listen((e) {
      if (e['type'] != 'lucky_bag_claimed' || '${e['bagId']}' != '${_b['id']}' || !mounted) return;
      final u = mapOf(e['user']);
      if (u == null) return;
      setState(() {
        _b['claimed'] = e['claimed'] ?? _b['claimed'];
        if (!_claims.any((c) => '${mapOf(c['user'])?['id']}' == '${u['id']}')) {
          _claims = _sorted([..._claims, {'user': u, 'amount': '${e['amount']}'}]);
        }
      });
    });
    _refresh();
  }

  /// En çok alan önce.
  static List<Map<String, dynamic>> _sorted(List<Map<String, dynamic>> l) =>
      [...l]..sort((a, b) => (num.tryParse('${b['amount']}') ?? 0).compareTo(num.tryParse('${a['amount']}') ?? 0));

  /// Güncel durum (notu daha önce yazdı mı, kim ne aldı) sunucudan alınır.
  Future<void> _refresh() async {
    try {
      final r = await Api.get('/api/rooms/${widget.roomId}/lucky-bags');
      final fresh = listOf(r['bags']).where((x) => '${x['id']}' == '${_b['id']}').firstOrNull;
      if (fresh == null || !mounted) return;
      setState(() {
        if (fresh['noteSaid'] is bool) _noteSent = fresh['noteSaid'] == true || (_noteSent && _notedBags.contains('${_b['id']}'));
        _b['claimed'] = fresh['claimed'] ?? _b['claimed'];
        if (_won == null && fresh['mine'] != null) _won = '${fresh['mine']}';
        final l = listOf(fresh['claims']);
        if (l.isNotEmpty) _claims = _sorted(l);
      });
    } catch (_) {/* eldeki bilgiyle devam */}
  }

  int _secsTo(dynamic iso) {
    final d = DateTime.tryParse((iso ?? '').toString())?.toLocal();
    return d == null ? 0 : d.difference(DateTime.now()).inSeconds;
  }

  void _tick() {
    if (!mounted) return;
    setState(() {
      _toOpen = _super ? _secsTo(_b['opensAt']).clamp(0, 3600) : 0;
      _left = _secsTo(_b['expiresAt']);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _sendNote() async {
    setState(() => _busy = true);
    final r = await guard(context, () => Api.post('/api/rooms/${widget.roomId}/messages', {'text': (_b['note'] ?? '').toString()}));
    if (r != null) _notedBags.add('${_b['id']}');
    if (mounted) setState(() { _busy = false; if (r != null) _noteSent = true; });
  }

  Future<void> _open() async {
    setState(() => _busy = true);
    Map<String, dynamic>? r;
    String? fail;
    try {
      r = await Api.post('/api/lucky-bags/${_b['id']}/claim');
    } catch (e) {
      fail = errorText(e);
    }
    _applyBalance(r);
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (r != null) {
        _won = r['amount'].toString();
        _b['mine'] = _won;
        final l = listOf(r['claims']);
        if (l.isNotEmpty) _claims = _sorted(l);
      } else {
        // Figma: "Üzgünüm, bu şanslı çanta zaten açılmış..." (süresi dolan / tükenen çanta).
        _failed = fail ?? tx('Üzgünüm, bu şanslı çanta zaten açılmış...');
      }
    });
    _t?.cancel();
  }

  String _mmss(int s) => '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';

  Widget _okButton() => _goldButton(tx('Tamam'), () => Navigator.of(context).maybePop(), height: 44);

  /// Gönderen: altın halkalı fotoğraf, adı, rozetleri ve "gönderdi" satırı.
  Widget _senderRow(Map<String, dynamic>? sender, String name) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
          padding: const EdgeInsets.all(2),
          decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFFFFF), Color(0xFFFFE9A6), Color(0xFFF2B92A)])),
          child: UserAvatar(user: sender, radius: 21),
        ),
        const SizedBox(width: 9),
        Flexible(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(mainAxisSize: MainAxisSize.min, children: [
              Flexible(child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Color(0xFFFFE27A), fontWeight: FontWeight.w900, fontSize: 16.5, height: 1.2, shadows: _soft))),
              const SizedBox(width: 6),
              if (sender?['isHidden'] == true)
                HiddenIdPill(alias: sender?['hiddenId']?.toString() ?? '', height: 15)
              else ...[
                LevelPill(level: sender?['coinLevel'] ?? 1, send: true, height: 15),
                const SizedBox(width: 3),
                LevelPill(level: sender?['giftLevel'] ?? 1, send: false, height: 15),
              ],
            ]),
            const SizedBox(height: 2),
            Text(_super ? tx('Süper şanslı çanta gönderdi') : tx('Şanslı çanta gönderdi'), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 13, height: 1.2, fontWeight: FontWeight.w600, shadows: _soft)),
          ]),
        ),
      ]);
  static const _soft = [Shadow(color: Color(0x99000000), blurRadius: 4)];

  /// Büyük altın para: üstünde "AÇ" ya da geri sayım. Açılabilir olunca parlar; basınca büzülür.
  Widget _coinButton({required bool counting, required bool canOpen}) => GestureDetector(
        onTap: canOpen ? _open : null,
        child: Container(
          width: _coinSize,
          height: _coinSize,
          decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: [
            if (canOpen) const BoxShadow(color: Color(0xCCFFD24A), blurRadius: 26, spreadRadius: 3) else const BoxShadow(color: Color(0x99000000), blurRadius: 12, offset: Offset(0, 4)),
          ]),
          child: Stack(alignment: Alignment.center, children: [
            const Fig('para_duz', width: _coinSize, height: _coinSize),
            if (_busy)
              const SizedBox(width: 30, height: 30, child: CircularProgressIndicator(strokeWidth: 3.2, color: _wineText))
            else
              SizedBox(
                width: _coinSize * 0.66,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    counting ? _mmss(_toOpen) : tx('AÇ'),
                    maxLines: 1,
                    style: TextStyle(
                      color: _wineText,
                      fontWeight: FontWeight.w900,
                      fontSize: counting ? 25 : 34,
                      height: 1.1,
                      letterSpacing: counting ? 0 : 1,
                      // Paranın yüzüne kabartma gibi oturur.
                      shadows: const [Shadow(color: Color(0xCCFFF6D0), offset: Offset(0, 1.2))],
                    ),
                  ),
                ),
              ),
          ]),
        ),
      );
  static const _coinSize = 104.0;

  @override
  Widget build(BuildContext context) {
    final sender = mapOf(_b['sender']);
    final expired = _left <= 0;
    final counting = _super && _toOpen > 0 && _won == null;
    final needNote = _super && !_noteSent && _won == null && !expired;
    final showNote = _super && _won == null && !expired && '${_b['note'] ?? ''}'.isNotEmpty;
    final canOpen = _won == null && _failed == null && !expired && !counting && !needNote && !_busy;
    final name = '${sender?['displayName'] ?? ''}';
    final width = (MediaQuery.sizeOf(context).width * 0.82).clamp(270.0, 340.0);
    final hero = width * 0.68;
    Widget card;
    if (_won != null) {
      // Kazanç: ışınların önünde büyüyerek gelen altın para, tutar, Tebrikler!
      card = Column(mainAxisSize: MainAxisSize.min, children: [
        _BagScene(
          height: hero,
          center: 0.52,
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0.4, end: 1),
            duration: const Duration(milliseconds: 520),
            curve: Curves.elasticOut,
            builder: (_, k, child) => Transform.scale(scale: k, child: child),
            child: Fig('para', width: hero * 0.54, height: hero * 0.54),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 18),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            FittedBox(fit: BoxFit.scaleDown, child: goldText('+${fmtNumber(_won)}', 36)),
            const SizedBox(height: 2),
            Text(tx('Tebrikler!'), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 20)),
            const SizedBox(height: 6),
            Text(tx('{name} takip et ve bir sonrakini kaçırma!', {'name': name}), textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: _cream, fontWeight: FontWeight.w600, fontSize: 14)),
            // Alanların geçiş şeridi artık çantanın içinde değil, odada uçan yazı gibi kayar (room_screen).
            const SizedBox(height: 14),
            _okButton(),
          ]),
        ),
      ]);
    } else if (_failed != null || (expired && _won == null)) {
      card = Padding(
        padding: const EdgeInsets.fromLTRB(20, 24, 20, 18),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Fig('bag_sad', width: 84, height: 84),
          const SizedBox(height: 14),
          Text(
            _failed == null || _failed!.contains('tükendi') || _failed!.contains('doldu') ? tx('Üzgünüm, bu şanslı çanta zaten açılmış...') : _failed!,
            textAlign: TextAlign.center,
            style: const TextStyle(color: _cream, fontWeight: FontWeight.w600, fontSize: 16),
          ),
          const SizedBox(height: 18),
          _okButton(),
        ]),
      );
    } else {
      card = Stack(alignment: Alignment.topCenter, children: [
        Column(mainAxisSize: MainAxisSize.min, children: [
          Stack(alignment: Alignment.topCenter, children: [
            _BagScene(height: hero, center: 0.56, child: Fig('kese', width: hero * 0.62, height: hero * 0.62)),
            Positioned(left: 14, right: 40, top: 12, child: Align(alignment: Alignment.centerLeft, child: _senderRow(sender, name))),
          ]),
          SizedBox(height: _coinSize * 0.62),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Row(mainAxisSize: MainAxisSize.min, children: [
                const Fig('para', width: 26, height: 26),
                const SizedBox(width: 6),
                goldText(fmtNumber(_b['totalCoins']), 25),
              ]),
              const SizedBox(height: 2),
              Text(tx('{claimed}/{slots} kişi açtı', {'claimed': _b['claimed'], 'slots': _b['slots']}), style: const TextStyle(color: Color(0xCCFFF1C9), fontSize: 13)),
              if (showNote) ...[
                const SizedBox(height: 10),
                // Not bir kez gönderilir; gönderilince gri olur ve yeniden dokunulamaz.
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.fromLTRB(12, 9, 12, 10),
                  decoration: BoxDecoration(color: const Color(0x33000000), borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0x40FFE9A6))),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Text('"${_b['note']}"', textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: needNote ? Colors.white : Colors.white54, fontWeight: FontWeight.w700, fontSize: 14.5)),
                    const SizedBox(height: 7),
                    GestureDetector(
                      onTap: _busy || !needNote ? null : _sendNote,
                      child: Container(
                        height: 34,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(17),
                          gradient: needNote ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF1B8), Color(0xFFF2B233)]) : null,
                          color: needNote ? null : const Color(0x33FFFFFF),
                        ),
                        child: Text(needNote ? tx('Notu sohbete gönder') : tx('Not gönderildi ✓'), style: TextStyle(color: needNote ? _wineText : Colors.white70, fontSize: 14, fontWeight: FontWeight.w800)),
                      ),
                    ),
                  ]),
                ),
              ],
            ]),
          ),
        ]),
        Positioned(top: hero - _coinSize * 0.5, child: _coinButton(counting: counting, canOpen: canOpen)),
      ]);
    }
    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(vertical: 12),
      child: MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.15,
        child: SizedBox(
          width: width + 12,
          child: Stack(clipBehavior: Clip.none, children: [
            Padding(padding: const EdgeInsets.fromLTRB(6, 6, 6, 0), child: _velvetCard(child: SingleChildScrollView(child: card))),
            Positioned(
              right: 14,
              top: 14,
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => Navigator.pop(context),
                child: Container(
                  width: 28,
                  height: 28,
                  decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0x73000000), border: Border.all(color: const Color(0x66FFE9A6))),
                  child: const Icon(Icons.close, size: 17, color: Colors.white),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Odada çanta varken görünen kese. Süper çantada arkasında ışınlar durur; altındaki altın kapsül açılışa kalan süreyi, açılınca
/// "AÇ" yazar. Birden çok çanta varsa köşede sayısı görünür.
class BagEnvelope extends StatefulWidget {
  final int count;

  /// Dokununca açılacak çanta (geri sayım bundan okunur).
  final Map<String, dynamic>? bag;
  final bool isSuper;
  final VoidCallback? onTap;
  final double size;
  const BagEnvelope({super.key, required this.count, this.bag, this.isSuper = false, this.onTap, this.size = 44});

  @override
  State<BagEnvelope> createState() => _BagEnvelopeState();
}

class _BagEnvelopeState extends State<BagEnvelope> {
  Timer? _t;
  int _n = 0;

  int get _toOpen {
    if (widget.bag?['kind'] != 'super') return 0;
    final at = DateTime.tryParse('${widget.bag?['opensAt'] ?? ''}');
    return at == null ? 0 : at.difference(DateTime.now()).inSeconds.clamp(0, 3600);
  }

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _n++);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.size;
    final left = _toOpen;
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: widget.onTap,
      child: RepaintBoundary(
        child: SizedBox(
          width: s * 1.36,
          height: s * 1.46,
          child: Stack(clipBehavior: Clip.none, alignment: Alignment.topCenter, children: [
            if (widget.isSuper) Positioned(top: -s * 0.12, width: s * 1.36, height: s * 1.36, child: const CustomPaint(painter: RayBurstPainter(color: Color(0xCCFFE082), count: 12))),
            // Üç saniyede bir kısa sallanma: dikkat çeker, sürekli çizim yapmaz.
            AnimatedRotation(
              turns: still || _n % 3 != 0 ? 0 : (_n.isEven ? 0.018 : -0.018),
              duration: const Duration(milliseconds: 260),
              curve: Curves.easeOut,
              child: Fig('kese', width: s * 1.16, height: s * 1.16),
            ),
            Positioned(
              bottom: 0,
              child: CustomPaint(
                painter: const GemCapsulePainter(colors: [Color(0xFFB9163A), Color(0xFF6E0820)]),
                child: Container(
                  height: s * 0.4,
                  constraints: BoxConstraints(minWidth: s * 0.92),
                  padding: EdgeInsets.symmetric(horizontal: s * 0.16),
                  alignment: Alignment.center,
                  child: Text(
                    left > 0 ? '${left ~/ 60}:${(left % 60).toString().padLeft(2, '0')}' : tx('AÇ'),
                    maxLines: 1,
                    textScaler: TextScaler.noScaling,
                    style: TextStyle(fontSize: s * 0.27, height: 1.1, fontWeight: FontWeight.w900, color: const Color(0xFFFFF1C9), fontFeatures: const [FontFeature.tabularFigures()]),
                  ),
                ),
              ),
            ),
            if (widget.count > 1)
              Positioned(
                right: 0,
                top: 0,
                child: Container(
                  constraints: const BoxConstraints(minWidth: 18),
                  height: 18,
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: const Color(0xFFE5193B), borderRadius: BorderRadius.circular(9), border: Border.all(color: Colors.white, width: 1.4)),
                  child: Text('${widget.count}', textScaler: TextScaler.noScaling, style: const TextStyle(fontSize: 10.5, height: 1.1, fontWeight: FontWeight.w900, color: Colors.white)),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}
