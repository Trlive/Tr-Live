import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/fx_load.dart';
import 'common.dart';
import 'net_image.dart';

/// Mikrofon (koltuk) emojisi: ilk üçü uygulamanın kendi hareketli görselleri; diğerleri Google'ın hareketli Noto
/// emojileri (CC BY 4.0; ışığı ve boyutu düzenlendi), sunucudan bir kez indirilip telefonda saklanır.
/// [mirror]: aynalanmış (ör. sağa öpücük). Panelden eklenen emojiler: [MicEmojis].
class MicEmojiDef {
  final String? asset;
  final String? noto;
  final String char;
  final bool mirror;
  const MicEmojiDef.asset(this.asset, this.char)
      : noto = null,
        mirror = false;
  const MicEmojiDef.noto(this.noto, this.char, {this.mirror = false}) : asset = null;
}

/// Sıra önemli: numara (1'den başlar) sunucuya gönderilir; sunucudaki MIC_EMOJI_COUNT (emoji.service.js) bu listenin uzunluğudur.
const List<MicEmojiDef> kMicEmojis = [
  MicEmojiDef.asset('assets/images/mic_emoji_1.webp', '😄'),
  MicEmojiDef.asset('assets/images/mic_emoji_2.webp', '😆'),
  MicEmojiDef.asset('assets/images/mic_emoji_3.webp', '😏'),
  MicEmojiDef.noto('1f618', '😘'),
  MicEmojiDef.noto('1f618', '😘', mirror: true), // öbür yöne öpücük
  MicEmojiDef.noto('1f60d', '😍'),
  MicEmojiDef.noto('1f970', '🥰'),
  MicEmojiDef.noto('1f602', '😂'),
  MicEmojiDef.noto('1f923', '🤣'),
  MicEmojiDef.noto('1f60e', '😎'),
  MicEmojiDef.noto('1f929', '🤩'),
  MicEmojiDef.noto('1f973', '🥳'),
  MicEmojiDef.noto('1f61c', '😜'),
  MicEmojiDef.noto('1f914', '🤔'),
  MicEmojiDef.noto('1f62d', '😭'),
  MicEmojiDef.noto('1f621', '😡'),
  MicEmojiDef.noto('1f631', '😱'),
  MicEmojiDef.noto('1f634', '😴'),
  MicEmojiDef.noto('1f44f', '👏'),
  MicEmojiDef.noto('1f64f', '🙏'),
  MicEmojiDef.noto('1f44b', '👋'),
  MicEmojiDef.noto('2764_fe0f', '❤️'),
  MicEmojiDef.noto('1f525', '🔥'),
  MicEmojiDef.noto('1f4af', '💯'),
  MicEmojiDef.noto('1f606', '😆'),
  MicEmojiDef.noto('1f605', '😅'),
  MicEmojiDef.noto('1f917', '🤗'),
  MicEmojiDef.noto('1f92d', '🤭'),
  MicEmojiDef.noto('1f979', '🥹'),
  MicEmojiDef.noto('1f62e', '😮'),
  MicEmojiDef.noto('1f633', '😳'),
  MicEmojiDef.noto('1f92f', '🤯'),
  MicEmojiDef.noto('1f92a', '🤪'),
  MicEmojiDef.noto('1f644', '🙄'),
  MicEmojiDef.noto('1f622', '😢'),
  MicEmojiDef.noto('1f624', '😤'),
  MicEmojiDef.noto('1f607', '😇'),
  MicEmojiDef.noto('1f608', '😈'),
  MicEmojiDef.noto('1f44d', '👍'),
  MicEmojiDef.noto('1f44c', '👌'),
  MicEmojiDef.noto('1f4aa', '💪'),
  MicEmojiDef.noto('1f64c', '🙌'),
  MicEmojiDef.noto('1f495', '💕'),
  MicEmojiDef.noto('1f494', '💔'),
  MicEmojiDef.noto('1f48b', '💋'),
  MicEmojiDef.noto('1f339', '🌹'),
  MicEmojiDef.noto('1f389', '🎉'),
  MicEmojiDef.noto('1f451', '👑'),
];

int get kMicEmojiCount => kMicEmojis.length;

/// Seçim penceresindeki bölümler (numaralar [kMicEmojis] sırasıdır).
const _faces = [1, 2, 3, 8, 9, 25, 26, 13, 33, 6, 7, 4, 5, 11, 12, 10, 37, 38, 27, 28, 14, 34, 30, 31, 32, 17, 18, 29, 35, 15, 36, 16];
const _hands = [19, 42, 39, 40, 41, 20, 21, 22, 43, 44, 45, 46, 47, 48, 23, 24];

/// Görselin kenar boşluğu: koltuk dairesini tam kaplaması için çizim boyutu bu oranla büyütülür. Panelden eklenen emoji daireye sığar.
double micEmojiScale(int id) => id > kMicEmojis.length ? 1.0 : (id >= 1 && kMicEmojis[id - 1].asset != null ? 1.06 : 1.14);

/// Panelden eklenen bir emoji. [minWip]: 0 herkes, 1–10 o WIP ve üstü, 11 yalnız SWIP.
class CustomMicEmoji {
  final int id;
  final String name;
  final String url;
  final int minWip;
  const CustomMicEmoji(this.id, this.name, this.url, this.minWip);
}

/// Panelden eklenen emojiler, kişinin WIP seviyesi ve son kullandıkları.
class MicEmojis extends ChangeNotifier {
  MicEmojis._();
  static final MicEmojis instance = MicEmojis._();
  static const firstCustom = 1001;
  static const _recentKey = 'mic_emoji_recent';

  List<CustomMicEmoji> custom = const [];
  int wipLevel = 0;
  List<int> recent = const [];
  final Map<int, String> _urls = {}; // odada oynayan, listede henüz olmayan emojiler de burada
  DateTime? _loadedAt;
  Future<void>? _loading;

  bool isPlayable(int id) => (id >= 1 && id <= kMicEmojis.length) || _urls.containsKey(id);
  String? urlOf(int id) => _urls[id];
  bool lockedFor(CustomMicEmoji e) => wipLevel < e.minWip;

  /// Odadan gelen olaydaki adres: uygulama listeyi beklemeden gösterir.
  void remember(int id, String? url) {
    if (id >= firstCustom && url != null && url.isNotEmpty) _urls[id] = url;
  }

  /// Listeyi okur (en çok dakikada bir). Okunamazsa uygulamayla gelen emojiler yine kullanılır.
  Future<void> load() => _loading ??= _load().whenComplete(() => _loading = null);
  Future<void> _load() async {
    try {
      if (recent.isEmpty) recent = ((await SharedPreferences.getInstance()).getStringList(_recentKey) ?? const []).map(int.tryParse).whereType<int>().toList();
    } catch (_) {/* son kullanılanlar yalnız kolaylıktır */}
    final at = _loadedAt;
    if (at == null || DateTime.now().difference(at) > const Duration(minutes: 1)) {
      try {
        apply(await Api.get('/api/emoji/mic'));
        _loadedAt = DateTime.now();
      } catch (_) {/* eski sunucu ya da bağlantı yok: özel emojiler bu sefer görünmez */}
    }
    notifyListeners();
  }

  @visibleForTesting
  void apply(Map<String, dynamic> r) {
    custom = [
      for (final e in (r['custom'] as List? ?? const []).whereType<Map>())
        if (e['id'] is num && e['url'] is String)
          CustomMicEmoji((e['id'] as num).toInt(), (e['name'] ?? '').toString(), e['url'] as String, (e['minWip'] as num? ?? 0).toInt()),
    ];
    wipLevel = (r['wipLevel'] as num? ?? 0).toInt();
    for (final e in custom) {
      _urls[e.id] = e.url;
    }
  }

  Future<void> used(int id) async {
    recent = [id, ...recent.where((x) => x != id)].take(5).toList();
    try {
      await (await SharedPreferences.getInstance()).setStringList(_recentKey, [for (final x in recent) '$x']);
    } catch (_) {/* saklanamazsa bu oturumda yine görünür */}
  }

  @visibleForTesting
  void debugReset() {
    custom = const [];
    recent = const [];
    wipLevel = 0;
    _urls.clear();
    _loadedAt = null;
  }
}

/// Emojinin hareketli görseli (bulunamazsa düz emoji karakteri). [still]: tek kare; sunucu en iyi kareyi ayrı dosya olarak verir.
class MicEmojiImage extends StatelessWidget {
  final int id;
  final bool still;
  const MicEmojiImage({super.key, required this.id, this.still = false});

  @override
  Widget build(BuildContext context) {
    final custom = MicEmojis.instance.urlOf(id);
    if (custom == null && (id < 1 || id > kMicEmojis.length)) return const SizedBox.shrink();
    final d = custom == null ? kMicEmojis[id - 1] : null;
    Widget fallback(BuildContext _, Object __, StackTrace? ___) =>
        d == null ? const SizedBox.shrink() : FittedBox(child: Text(d.char, style: const TextStyle(fontSize: 64)));
    Widget img;
    if (d?.asset != null) {
      img = Image.asset(d!.asset!, fit: BoxFit.contain, gaplessPlayback: false, errorBuilder: fallback);
    } else {
      // v=2: düzenlenmiş görseller (eski kopya telefonda 30 gün saklanıyordu).
      final url = Api.absoluteUrl(custom ?? '/api/emoji/noto/${d!.noto}?v=2${still ? '&still=1' : ''}');
      img = url == null ? fallback(context, '', null) : NetImg(url, fit: BoxFit.contain, box: const Size(64, 64), errorBuilder: fallback);
    }
    if (d?.mirror ?? false) img = Transform.flip(flipX: true, child: img);
    return still ? TickerMode(enabled: false, child: img) : img;
  }
}

/// Koltukta oynayan emoji: küçükten zıplayarak açılır, süresi bitince küçülerek kaybolur. Avatarın üstünü örter.
class SeatMicEmoji extends StatefulWidget {
  final int id;
  final double radius;
  final Duration duration;
  const SeatMicEmoji({super.key, required this.id, required this.radius, required this.duration});

  @override
  State<SeatMicEmoji> createState() => _SeatMicEmojiState();
}

class _SeatMicEmojiState extends State<SeatMicEmoji> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 420), reverseDuration: const Duration(milliseconds: 200));
  Timer? _out;

  @override
  void initState() {
    super.initState();
    _c.forward();
    _out = Timer(widget.duration - const Duration(milliseconds: 220), () => mounted ? _c.reverse() : null);
  }

  @override
  void dispose() {
    _out?.cancel();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.radius * 2;
    final size = d * micEmojiScale(widget.id);
    return IgnorePointer(
      child: Center(
        child: SizedBox(
          width: d,
          height: d,
          child: Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [
            FadeTransition(
              opacity: CurvedAnimation(parent: _c, curve: const Interval(0, 0.35)),
              child: const DecoratedBox(
                decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [Color(0xFF3A2F5C), Color(0xFF1C1630)])),
                child: SizedBox.expand(),
              ),
            ),
            OverflowBox(
              maxWidth: size,
              maxHeight: size,
              child: ScaleTransition(
                scale: CurvedAnimation(parent: _c, curve: Curves.easeOutBack, reverseCurve: Curves.easeIn),
                child: SizedBox(width: size, height: size, child: MicEmojiImage(id: widget.id)),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Mikrofon emojisi seçim penceresi. [onPick] seçilen numarayla çağrılır; [onText] verilirse altta "Sohbete emoji yaz" görünür.
Future<void> showMicEmojiSheet(BuildContext context, {required void Function(int id) onPick, VoidCallback? onText}) {
  unawaited(MicEmojis.instance.load());
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    backgroundColor: const Color(0xFF14111C),
    constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.56),
    builder: (_) => MicEmojiPicker(onPick: onPick, onText: onText),
  );
}

class MicEmojiPicker extends StatelessWidget {
  final void Function(int id) onPick;
  final VoidCallback? onText;
  const MicEmojiPicker({super.key, required this.onPick, this.onText});

  @override
  Widget build(BuildContext context) {
    final data = MicEmojis.instance;
    return SafeArea(
      top: false,
      child: ListenableBuilder(
        listenable: data,
        builder: (context, _) {
          final recent = data.recent.where(data.isPlayable).toList();
          // Zayıf telefonda pencerede tek kare durur (onlarca hareketli görsel aynı anda çözülmesin); koltukta yine oynar.
          final still = FxLoad.tier == 0 || FxLoad.cooling;
          return Column(mainAxisSize: MainAxisSize.min, children: [
            Flexible(
              child: CustomScrollView(shrinkWrap: true, slivers: [
                if (recent.isNotEmpty) ..._section(tx('Son kullandıkların'), [for (final id in recent) _Cell(id: id, still: still, onTap: () => _pick(context, id))]),
                if (data.custom.isNotEmpty)
                  ..._section(tx('Özel emojiler'), [
                    for (final e in data.custom)
                      _Cell(
                        id: e.id,
                        still: still,
                        name: e.name,
                        lock: data.lockedFor(e) ? e.minWip : 0,
                        onTap: () => data.lockedFor(e)
                            ? toast(context, e.minWip >= 11 ? tx('Bu emojiyi yalnız SWIP üyeleri kullanabilir.') : tx('Bu emoji WIP {n} ve üstü üyelere açık.', {'n': e.minWip}))
                            : _pick(context, e.id),
                      ),
                  ]),
                ..._section(tx('Yüzler'), [for (final id in _faces) _Cell(id: id, still: still, onTap: () => _pick(context, id))]),
                ..._section(tx('Eller ve kalpler'), [for (final id in _hands) _Cell(id: id, still: still, onTap: () => _pick(context, id))]),
                const SliverToBoxAdapter(child: SizedBox(height: 10)),
              ]),
            ),
            if (onText != null)
              TextButton.icon(
                onPressed: () {
                  Navigator.pop(context);
                  onText!();
                },
                style: TextButton.styleFrom(foregroundColor: const Color(0xFFFFE9A3)),
                icon: const Icon(Icons.chat_bubble_outline, size: 18),
                label: Text(tx('Sohbete emoji yaz')),
              ),
          ]);
        },
      ),
    );
  }

  void _pick(BuildContext context, int id) {
    Navigator.pop(context);
    unawaited(MicEmojis.instance.used(id));
    onPick(id);
  }

  List<Widget> _section(String title, List<Widget> cells) => [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(18, 2, 18, 8),
          sliver: SliverToBoxAdapter(child: Text(title, style: const TextStyle(color: Color(0xFFE6C877), fontWeight: FontWeight.w700, fontSize: 13))),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
          sliver: SliverGrid(
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 5, mainAxisSpacing: 8, crossAxisSpacing: 8),
            delegate: SliverChildListDelegate.fixed(cells),
          ),
        ),
      ];
}

class _Cell extends StatelessWidget {
  final int id;
  final bool still;
  final String? name;
  final int lock;
  final VoidCallback onTap;
  const _Cell({required this.id, required this.still, required this.onTap, this.name, this.lock = 0});

  @override
  Widget build(BuildContext context) {
    final img = MicEmojiImage(id: id, still: still || lock > 0);
    return Semantics(
      button: true,
      label: name ?? (id <= kMicEmojis.length ? kMicEmojis[id - 1].char : null),
      child: Material(
        color: const Color(0xFF221D2F),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Color(0x14FFFFFF))),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Stack(fit: StackFit.expand, children: [
            Padding(padding: const EdgeInsets.all(5), child: lock > 0 ? Opacity(opacity: 0.35, child: img) : img),
            if (lock > 0)
              Align(
                alignment: Alignment.bottomCenter,
                child: Container(
                  margin: const EdgeInsets.only(bottom: 5),
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(color: const Color(0xE614111C), borderRadius: BorderRadius.circular(8), border: Border.all(color: const Color(0xFFCC9419), width: 0.8)),
                  child: Text(lock >= 11 ? 'SWIP' : 'WIP $lock', style: const TextStyle(color: Color(0xFFFFE9A3), fontSize: 9.5, fontWeight: FontWeight.w800)),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}
