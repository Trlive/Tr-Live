import 'dart:async';
import '../l10n/l10n.dart';
import 'package:flutter/material.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../widgets/anim_asset.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/id_badge.dart';
import '../widgets/ornaments.dart';
import '../widgets/room_card.dart';
import '../widgets/style_collections.dart';
import '../widgets/style_cosmetics.dart';
import '../widgets/wip_items.dart';

/// Kategoriler: [anahtar, Mağaza adı, Görünüm adı]
const _cats = [
  ['frame', 'Profil Çerçevesi', 'Profil Çerçevesi'],
  ['live_frame', 'Yayın Çerçevesi', 'Yayın Çerçevesi'],
  ['room_card', 'Oda Kartı', 'Oda Kartı'],
  ['chat_bubble', 'Sohbet Balonu', 'Sohbet Balonu'],
  ['entrance_effect', 'Özel Giriş', 'Giriş Etkisi'],
  ['mini_card', 'Profil Kartı', 'Profil Kartı'],
  ['mic_wave', 'Mikrofon Dalgası', 'Mikrofon Dalgası'],
  ['vehicle', 'Araç', 'Araç'],
];

/// Çerçeve türleri karışmasın: her birinin uygulamada nerede göründüğü.
const _where = {
  'frame': 'Profil fotoğrafının çevresinde görünür.',
  'live_frame': 'Görüntülü odada ve konuk penceresinde görüntünün çevresinde görünür.',
  'room_card': 'Ana sayfada odanın kartında görünür.',
  'room_cover': 'Odanın kapak fotoğrafı olarak görünür. Süre bitince kendi fotoğrafın geri gelir.',
};

Widget _whereLine(String category) {
  final text = _where[category];
  if (text == null) return const SizedBox.shrink();
  return Padding(
    padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
    child: Row(children: [
      const Icon(Icons.info_outline_rounded, size: 15, color: Pal.textDim),
      const SizedBox(width: 6),
      Expanded(child: Text(tx(text), style: const TextStyle(fontSize: 12, height: 1.25, color: Pal.textDim))),
    ]),
  );
}

/// Eşyanın uygulamadaki gerçek yeri (önizleme penceresi): oda kartı ana sayfa kartında, yayın çerçevesi görüntülü karede.
Widget? _inPlace(String category, {String? url, int? wip}) {
  final me = Session.me.value;
  switch (category) {
    // Kodla çizilen eşyalar: odada / profilde göründüğü gibi, kendi fotoğrafınla.
    case 'frame' when isStyleUrl(url):
      return IgnorePointer(child: SizedBox.square(dimension: 250, child: Stack(alignment: Alignment.center, children: [UserAvatar(user: me, radius: 78), FrameBox(url: url!, avatarRadius: 78)])));
    case 'entrance_effect' || 'vehicle' when isStyleEntrance(url):
      return IgnorePointer(child: ClipRRect(borderRadius: BorderRadius.circular(14), child: SizedBox(width: 260, height: 260, child: StyleEntrance(url: url!, repeat: true))));
    case 'room_card':
      return IgnorePointer(
        child: SizedBox(
          width: 206,
          height: 250,
          child: RoomCard(
            onTap: () {},
            room: {
              'name': (me?['displayName'] ?? '').toString(),
              'roomType': 'audio',
              'memberCount': 24,
              'owner': {'avatarUrl': me?['avatarUrl'], 'roomCardUrl': url},
            },
          ),
        ),
      );
    case 'room_cover':
      return IgnorePointer(
        child: SizedBox(
          width: 206,
          height: 250,
          child: RoomCard(onTap: () {}, room: {'name': (me?['displayName'] ?? '').toString(), 'roomType': 'audio', 'memberCount': 24, 'coverUrl': url, 'owner': {'avatarUrl': me?['avatarUrl']}}),
        ),
      );
    case 'live_frame':
      final user = {...?me, 'isHidden': false, 'liveFrameUrl': url, 'wipLiveFrame': wip ?? 0};
      const size = Size(186, 248);
      return IgnorePointer(child: SizedBox.fromSize(size: size, child: SquareProfile(user: user, size: size, content: CameraOff(user: user, radius: 44, alignment: const Alignment(0, -0.2)))));
  }
  return null;
}

String _fmtDate(dynamic iso) {
  final d = DateTime.tryParse((iso ?? '').toString())?.toLocal();
  if (d == null) return '';
  String two(int n) => n.toString().padLeft(2, '0');
  return '${d.year}/${two(d.month)}/${two(d.day)} ${two(d.hour)}:${two(d.minute)}:${two(d.second)}';
}

/// Kategori seçici (üst satır): yatay kaydırmalı hap düğmeler.
Widget _catBar(List<List<String>> cats, String sel, int labelIndex, ValueChanged<String> onSel) {
  return SizedBox(
    height: 46,
    child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6), children: [
      for (final c in cats)
        Padding(
          padding: const EdgeInsets.only(right: 6),
          child: InkWell(
            borderRadius: BorderRadius.circular(18),
            onTap: () => onSel(c[0]),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: sel == c[0] ? Pal.cyan : Colors.transparent, borderRadius: BorderRadius.circular(18)),
              child: Text(tx(c[labelIndex]), style: TextStyle(fontWeight: FontWeight.w700, color: sel == c[0] ? Pal.onBright : Pal.textDim)),
            ),
          ),
        ),
    ]),
  );
}

/// Ürün görseli: çerçeve/efekt animasyonlu olabilir.
Widget _itemImage(String? url, String category) {
  final u = Api.absoluteUrl(url);
  if (u == null) return const Icon(Icons.image_not_supported_outlined, color: Colors.white38, size: 40);
  if (category == 'room_card') return FrameSample.room(RoomOrnament.of(u));
  if (category == 'live_frame') return FrameSample.live(LiveFrame.ofItem(u));
  if (category == 'room_cover') return ClipRRect(borderRadius: BorderRadius.circular(10), child: AspectRatio(aspectRatio: 1, child: NetImg(u, fit: BoxFit.cover)));
  return AnimAsset(url: u, repeat: true, cache: false);
}

/// Önizleme: çerçeve ise kendi avatarının üstünde göster.
void _preview(BuildContext context, String category, String name, String? url, {Widget? art}) {
  final u = Api.absoluteUrl(url);
  showDialog<void>(
    context: context,
    builder: (c) => Dialog(
      backgroundColor: const Color(0xFF1B1B1F),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
          const SizedBox(height: 14),
          SizedBox(
            width: 260,
            height: 260,
            child: art != null
                ? Center(child: art)
                : category == 'frame'
                ? Stack(alignment: Alignment.center, children: [
                    // Avatar, çerçevenin kendi oranına göre (odada / profilde göründüğü gibi).
                    UserAvatar(user: Session.me.value, radius: 130 / frameScaleOf(u)),
                    if (u != null) AnimAsset(url: u, repeat: true, cache: false),
                  ])
                : (u == null ? const SizedBox.shrink() : AnimAsset(url: u, repeat: true, cache: false)),
          ),
          const SizedBox(height: 10),
          FilledButton(onPressed: () => Navigator.pop(c), child: Text(tx('Kapat'))),
        ]),
      ),
    ),
  );
}

class _Tile extends StatelessWidget {
  final String category;
  final String? url;
  final String name;
  final String topLeft;
  final Widget middle;
  final Widget buttons;
  /// Kodla çizilen görsel (WIP öğeleri); varsa dosya görseli yerine kullanılır.
  final Widget? art;
  /// Önizleme penceresinde gösterilecek büyük hâli.
  final Widget? previewArt;
  const _Tile({required this.category, required this.url, required this.name, required this.topLeft, required this.middle, required this.buttons, this.art, this.previewArt});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: Pal.outline)),
      padding: const EdgeInsets.fromLTRB(6, 6, 6, 8),
      child: Column(children: [
        Row(children: [
          const Icon(Icons.schedule, size: 11, color: Pal.textDim),
          const SizedBox(width: 2),
          // Büyük yazı ayarında "30 gün" yerine "3…" görünüyordu: sığmazsa küçülür.
          Expanded(child: FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: Text(topLeft, maxLines: 1, style: const TextStyle(fontSize: 10, color: Pal.textDim)))),
          const SizedBox(width: 4),
          InkWell(onTap: () => _preview(context, category, name, url, art: previewArt ?? _inPlace(category, url: url)), child: Text(tx('Önizleme'), style: TextStyle(fontSize: 10, color: Colors.greenAccent, fontWeight: FontWeight.w700))),
        ]),
        Expanded(child: Padding(padding: const EdgeInsets.all(4), child: art ?? _itemImage(url, category))),
        if (name.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 3),
            // Ad tek satır da olsa iki satırlık yer: görseller her kutuda aynı boyda.
            child: Stack(alignment: Alignment.center, children: [
              const ExcludeSemantics(child: Text('\n', style: TextStyle(fontSize: 11, height: 1.15))),
              Text(tx(name), maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, height: 1.15, fontWeight: FontWeight.w700)),
            ]),
          ),
        middle,
        const SizedBox(height: 6),
        buttons,
      ]),
    );
  }
}

Widget _greenBtn(String label, VoidCallback? onTap, {Color color = const Color(0xFF12C84A), bool outline = false}) => Expanded(
      child: SizedBox(
        height: 32, // dokunma hedefi büyütüldü (26 dp çok küçüktü)
        child: outline
            ? OutlinedButton(style: OutlinedButton.styleFrom(padding: EdgeInsets.zero, foregroundColor: color, side: BorderSide(color: color), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(4))), onPressed: onTap, child: FittedBox(child: Text(label, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700))))
            : FilledButton(style: FilledButton.styleFrom(padding: EdgeInsets.zero, backgroundColor: color, foregroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(4))), onPressed: onTap, child: FittedBox(child: Text(label, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)))),
      ),
    );

SliverGridDelegate get _gridDelegate => const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 3, mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 0.58);

/// Mağaza (AVM): kategori çubuğu, Coins Mağazası, Satın al / Gönder.
class StoreScreen extends StatefulWidget {
  const StoreScreen({super.key});

  @override
  State<StoreScreen> createState() => _StoreScreenState();
}

class _StoreScreenState extends State<StoreScreen> {
  String _cat = 'frame';
  bool _points = false;
  int _version = 0;

  Future<void> _buy(Map<String, dynamic> item, {String? toUserId, String? toName}) async {
    final price = fmtNumber(item['priceCoins']);
    final who = toName == null ? '' : tx('\n{v1} adlı arkadaşına hediye edilecek.', {'v1': toName});
    if (!await confirm(context, tx('"{v1}" {v2} gün için {v3} coin karşılığında alınsın mı?{v4}', {'v1': item['name'], 'v2': item['durationDays'], 'v3': price, 'v4': who}), action: toUserId == null ? tx('Satın al') : tx('Gönder'))) return;
    if (!mounted) return;
    final r = await guard(context, () => Api.postOnce('/api/store/buy', {'itemId': item['id'], if (toUserId != null) 'toUserId': toUserId}));
    if (r == null || !mounted) return;
    toast(context, toUserId == null ? tx('Satın alındı. Görünüm sayfasından etkinleştirebilirsin.') : tx('Hediye gönderildi.'));
    // Yeni bakiye yanıtta gelir (tüm profili yeniden okumaya gerek yok).
    if (r['balance'] != null) {
      Session.setCoins(r['balance'].toString());
    } else {
      unawaited(Session.refresh().catchError((_) {}));
    }
    if (mounted) setState(() => _version++);
  }

  Future<void> _send(Map<String, dynamic> item) async {
    final friends = await guard(context, () => Api.get('/api/friends'));
    if (friends == null || !mounted) return;
    final list = listOf(friends['users']);
    if (list.isEmpty) return toast(context, tx('Önce arkadaş eklemelisin.'), error: true);
    final picked = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (c) => SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.6,
        child: Column(children: [
          Padding(padding: EdgeInsets.all(8), child: Text(tx('Kime gönderilsin?'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
          Expanded(
            child: ListView(children: [
              for (final u in list) ListTile(leading: UserAvatar(user: u), title: UserName(user: u), onTap: () => Navigator.pop(c, u)),
            ]),
          ),
        ]),
      ),
    );
    if (picked == null || !mounted) return;
    await _buy(item, toUserId: picked['id'] as String, toName: (picked['displayName'] ?? '').toString());
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(tx('Mağaza')),
        actions: [
          ValueListenableBuilder<Map<String, dynamic>?>(
            valueListenable: Session.me,
            builder: (_, __, ___) => Padding(
              padding: const EdgeInsets.only(right: 12),
              child: Center(child: Row(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.monetization_on, color: Colors.amber, size: 18), const SizedBox(width: 4), Text(fmtNumber(Session.coins), style: const TextStyle(fontWeight: FontWeight.w800))])),
            ),
          ),
        ],
      ),
      body: Column(children: [
        _catBar([for (final c in _cats) [c[0], c[1]]], _cat, 1, (v) => setState(() => _cat = v)),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
          child: Row(children: [
            _toggle(tx('Coins Mağazası'), !_points, () => setState(() => _points = false)),
            const SizedBox(width: 10),
            _toggle(tx('Puan Mağazası'), _points, () => setState(() => _points = true)),
          ]),
        ),
        if (!_points) _whereLine(_cat),
        Expanded(
          child: _points
              ? Center(child: Text(tx('Puan Mağazası çok yakında.'), style: TextStyle(color: Pal.textDim)))
              : AsyncBody<List<Map<String, dynamic>>>(
                  key: ValueKey('$_cat-$_version'),
                  load: () async => listOf((await Api.get('/api/store/items', query: {'category': _cat}))['items']),
                  builder: (context, items, reload) => items.isEmpty
                      ? Center(child: Padding(padding: EdgeInsets.all(24), child: Text(tx('Bu kategoride henüz ürün yok.'), style: TextStyle(color: Pal.textDim))))
                      : RefreshIndicator(
                          onRefresh: reload,
                          child: GridView.builder(
                            padding: const EdgeInsets.fromLTRB(12, 0, 12, 24),
                            gridDelegate: _gridDelegate,
                            itemCount: items.length,
                            itemBuilder: (_, i) {
                              final it = items[i];
                              return _Tile(
                                category: _cat,
                                url: it['imageUrl'] as String?,
                                name: (it['name'] ?? '').toString(),
                                topLeft: tx('{n} gün', {'n': it['durationDays']}),
                                middle: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                                  const Icon(Icons.monetization_on, color: Colors.amber, size: 15),
                                  const SizedBox(width: 3),
                                  Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: Text(fmtNumber(it['priceCoins']), style: const TextStyle(fontWeight: FontWeight.w800)))),
                                ]),
                                buttons: Row(children: [_greenBtn(tx('Satın al'), () => _buy(it)), const SizedBox(width: 4), _greenBtn(tx('Gönder'), () => _send(it), outline: true)]),
                              );
                            },
                          ),
                        ),
                ),
        ),
      ]),
    );
  }

  Widget _toggle(String label, bool on, VoidCallback onTap) => Expanded(
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          child: Container(
            height: 44,
            alignment: Alignment.center,
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), gradient: on ? const LinearGradient(colors: kGoldDeep) : null, color: on ? null : Colors.white12),
            child: Text(label, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: on ? Colors.white : Colors.white70)),
          ),
        ),
      );
}

/// Görünüm (eski envanter): satın alınan / hediye edilen ürünler; Etkinleştir / Kaldır.
class AppearanceScreen extends StatefulWidget {
  const AppearanceScreen({super.key});

  @override
  State<AppearanceScreen> createState() => _AppearanceScreenState();
}

class _AppearanceScreenState extends State<AppearanceScreen> {
  String _cat = 'frame';
  int _version = 0;

  final Set<Object?> _busy = {};

  /// Etkinleştir / Kaldır düğmesi anında değişir; liste arkada sessizce tazelenir (aynı türdeki diğer ürünün
  /// kalkması dahil). Hata olursa eski haline döner. Art arda dokunuş tek istek gönderir.
  Future<void> _toggle(Map<String, dynamic> item, List<Map<String, dynamic>> sameType) async {
    if (!_busy.add(item['id'])) return;
    final equipped = item['equipped'] == true;
    final before = [for (final x in sameType) x['equipped'] == true];
    setState(() {
      // Bir türden yalnız biri takılıdır.
      for (final x in sameType) {
        x['equipped'] = !equipped && identical(x, item);
      }
    });
    final r = await guard<bool>(context, () async {
      await Api.post(equipped ? '/api/inventory/unequip' : '/api/inventory/equip', {'itemId': item['id']});
      return true;
    });
    _busy.remove(item['id']);
    if (!mounted) return;
    if (r != true) {
      for (final (i, x) in sameType.indexed) {
        x['equipped'] = before[i];
      }
    } else {
      unawaited(Session.refresh().catchError((_) {})); // profil fotoğrafının çevresi vb. hemen yeni eşyayla çizilsin
    }
    setState(() => _version++);
  }

  @override
  Widget build(BuildContext context) {
    final order = ['frame', 'live_frame', 'room_card', 'vehicle', 'chat_bubble', 'entrance_effect', 'badge', 'colored_id', 'mic_wave', 'mini_card', 'room_cover'];
    // Rozet, renkli ID ve hareketli oda profili mağazada satılmaz (yalnızca WIP / yönetim); Görünüm'de ayrı sekme.
    const extra = [
      ['badge', 'Rozet', 'Rozet'],
      ['colored_id', 'Renkli ID', 'Renkli ID'],
      ['room_cover', 'Hareketli Oda Profili', 'Hareketli Oda Profili'],
    ];
    final myId = (Session.me.value?['publicId'] ?? '12345678').toString();
    final cats = [for (final k in order) [..._cats, ...extra].firstWhere((c) => c[0] == k)];
    return Scaffold(
      appBar: AppBar(
        title: Text(tx('Görünüm')),
        actions: [IconButton(tooltip: tx('Mağaza'), icon: const Icon(Icons.storefront), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const StoreScreen())))],
      ),
      body: Column(children: [
        _catBar([for (final c in cats) [c[0], c[2]]], _cat, 1, (v) => setState(() => _cat = v)),
        _whereLine(_cat),
        Expanded(
          child: AsyncBody<List<Map<String, dynamic>>>(
            version: _version,
            load: () async => listOf((await Api.get('/api/inventory'))['items']),
            builder: (context, all, reload) {
              final items = all.where((i) => i['itemType'] == _cat).toList();
              if (items.isEmpty) {
                return Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Text(
                          switch (_cat) {
                            'colored_id' => tx('Renkli ID\'n yok. Renkli ID yönetim tarafından verilir.'),
                            'room_cover' => tx('Hareketli oda profilin yok. Ödül olarak verilir; WIP 10 ve 11 kendi hareketli fotoğrafını oda bilgilerinden koyar.'),
                            _ => tx('Bu kategoride ürünün yok.'),
                          },
                          textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)),
                      if (!extra.any((c) => c[0] == _cat)) ...[
                        const SizedBox(height: 10),
                        FilledButton.icon(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const StoreScreen())), icon: const Icon(Icons.storefront), label: Text(tx('Mağazaya git'))),
                      ],
                    ]),
                  ),
                );
              }
              return RefreshIndicator(
                onRefresh: reload,
                child: GridView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
                  gridDelegate: _gridDelegate,
                  itemCount: items.length,
                  itemBuilder: (_, i) {
                    final it = items[i];
                    final on = it['equipped'] == true;
                    // WIP öğeleri (üyelikten ya da ayrıca verilmiş) ve renkli ID dosyasızdır: kodla çizilir.
                    final wipLvl = wipLevelOf(it['wipLevel']);
                    final idTier = _cat == 'colored_id' ? it['itemKey'].toString().split(':').last : null;
                    final vehUrl = _cat == 'vehicle' && wipLvl != null ? Api.absoluteUrl(it['assetUrl'] as String?) : null;
                    return Stack(children: [
                      Positioned.fill(
                        child: _Tile(
                          category: _cat,
                          url: it['assetUrl'] as String?,
                          art: idTier != null
                              ? Center(child: FittedBox(child: Padding(padding: const EdgeInsets.all(4), child: ColoredIdText(text: 'ID: $myId', tier: idTier, fontSize: 14))))
                              : wipLvl == null
                                  ? null
                                  : LayoutBuilder(builder: (_, box) => Center(child: FittedBox(child: wipItemArt(_cat, wipLvl, box.biggest.shortestSide.clamp(40, 160).toDouble())))),
                          previewArt: idTier != null
                              ? Padding(padding: const EdgeInsets.all(16), child: ColoredIdText(text: 'ID: $myId', tier: idTier, fontSize: 26))
                              : wipLvl == null
                              ? null
                              : _cat == 'vehicle'
                                  // WIP 8+ aracı: araçlı hediyenin animasyonu (sunucu adresini verir).
                                  ? (vehUrl != null
                                      ? SizedBox(width: 260, height: 400, child: AnimAsset(key: UniqueKey(), url: vehUrl, repeat: true))
                                      : ClipRect(child: SizedBox(width: 260, height: 260, child: WipVehicleDrive(key: UniqueKey(), level: wipLvl))))
                                  : _inPlace(_cat, wip: wipLvl) ?? FittedBox(child: wipItemArt(_cat, wipLvl, 200)),
                          name: (it['itemName'] ?? '').toString(),
                          topLeft: it['membership'] == true ? tx('WIP üyeliği') : it['prize'] == true ? tx('Ödül') : (it['expiresAt'] == null ? tx('Süresiz') : tx('Son tarih')),
                          middle: Text(it['expiresAt'] == null ? '' : _fmtDate(it['expiresAt']), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 9.5, color: Pal.textDim)),
                          buttons: Row(children: [_greenBtn(on ? tx('Kaldır') : tx('Etkinleştir'), () => _toggle(it, items), color: on ? Colors.black : const Color(0xFF12C84A))]),
                        ),
                      ),
                      if (on) const Positioned(left: 6, top: 22, child: Icon(Icons.check_circle, color: Colors.greenAccent, size: 18)),
                    ]);
                  },
                ),
              );
            },
          ),
        ),
      ]),
    );
  }
}
