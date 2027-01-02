import 'dart:async';
import '../l10n/l10n.dart';
import 'package:flutter/material.dart';
import '../services/api.dart';
import '../services/effect_prefs.dart';
import '../services/fx_load.dart';
import '../services/fx_place.dart';
import '../services/gift_series.dart';
import '../services/error_log.dart';
import '../services/room_dock.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import 'anim_asset.dart';
import 'gift_fusion.dart';
import 'common.dart';
import 'fig.dart';
import 'ornaments.dart';
import 'room_rocket.dart';
import 'style_collections.dart';
import 'style_cosmetics.dart';
import 'global_gift_strip.dart';
import 'wip_items.dart';

/// Hediye şeridi ve giriş efektleri için üst katman.
/// [roomId] verilirse o odanın hediyeleri ve girişleri, verilmezse yalnızca global şeritler gösterilir.
class GiftRibbonOverlay extends StatefulWidget {
  final Widget child;
  final String? roomId;

  /// Tam ekran efektlerin bu odadaki alanı (görüntülü yayında yüz açık kalır). Boşsa ekranın tamamı.
  final FxStageOf? stage;
  const GiftRibbonOverlay({super.key, required this.child, this.roomId, this.stage});

  @override
  State<GiftRibbonOverlay> createState() => _GiftRibbonOverlayState();
}

class _GiftRibbonOverlayState extends State<GiftRibbonOverlay> {
  final List<Map<String, dynamic>> _queue = [];
  Map<String, dynamic>? _current;
  int _currentSeq = 0; // şerit kimliği: combo güncellemesinde şerit yeniden kaymaz, yalnızca süresi uzar
  int _bump = 0;
  Map<String, dynamic>? _entrance;
  StreamSubscription? _sub;
  Timer? _timer;
  Timer? _entranceTimer;
  Timer? _labelTimer;
  // Tam ekran hediye animasyonu (şeffaf mp4 = Tencent VAP, lottie, webp/gif). Sırayla, tek tek oynar.
  // Bir gönderim TEK kez oynar: adedi (10'lu, 99'lu) ve alıcı sayısı görseli çoğaltmaz. Art arda dokunarak atılan seri de
  // (combo) tek görseldir; adet şeritteki sayaçta görünür ([GiftSeries]).
  final List<Map<String, dynamic>> _anims = []; // sırada bekleyenler
  final List<Map<String, dynamic>> _active = []; // şu an ekranda oynayanlar
  final Map<int, Timer> _animTimers = {};
  int _animSeq = 0;
  final GiftSeries _series = GiftSeries();
  Timer? _pumpTimer;
  static const _maxLayers = 1;

  @override
  void initState() {
    super.initState();
    _sub = SocketService.instance.events.listen(_onEvent);
    EffectPrefs.version.addListener(_onPrefs);
    FxLoad.pressure.addListener(_onMemoryPressure);
  }

  /// Bellek azaldı: sırada bekleyen tam ekran animasyonlar atılır, oynayan kaldırılır (şeritler sürer).
  void _onMemoryPressure() {
    if (!mounted) return;
    for (final t in _animTimers.values) {
      t.cancel();
    }
    _animTimers.clear();
    _pumpTimer?.cancel();
    setState(() {
      _anims.clear();
      _active.clear();
    });
  }

  /// "Ses ve efektler"de bir görsel kapatılınca o an oynayan da hemen kalkar.
  void _onPrefs() {
    if (!mounted) return;
    setState(() {
      if (!EffectPrefs.giftAnim) {
        for (final t in _animTimers.values) {
          t.cancel();
        }
        _animTimers.clear();
        _anims.clear();
        _active.clear();
      }
      if (!EffectPrefs.entranceFx && _entrance != null) {
        final effect = mapOf(_entrance!['effect']);
        final swip = effect?['kind'] == 'wip_vehicle' && (wipLevelOf(effect?['level']) ?? 0) >= 11;
        if (!swip) {
          _entranceTimer?.cancel();
          _entrance = null;
        }
      }
      if (!EffectPrefs.giftRibbon) _queue.removeWhere((q) => q['type'] != 'lucky_bag_claimed');
    });
  }

  @override
  void dispose() {
    EffectPrefs.version.removeListener(_onPrefs);
    FxLoad.pressure.removeListener(_onMemoryPressure);
    _sub?.cancel();
    _timer?.cancel();
    _entranceTimer?.cancel();
    _labelTimer?.cancel();
    _pumpTimer?.cancel();
    for (final t in _animTimers.values) {
      t.cancel();
    }
    _gTimer?.cancel();
    for (final t in _repeatTimers) {
      t.cancel();
    }
    super.dispose();
  }

  void _onEvent(Map<String, dynamic> e) {
    // Her efekt türü "Efekt ve Ses" ayarlarından ayrı ayrı kapatılabilir (EffectPrefs).
    final type = e['type'];
    if (type == 'lucky_bag_global' || type == 'lucky_gift_win' || type == 'global_gift_ribbon' || type == 'rocket_boom_global') {
      if (!EffectPrefs.globalNotice) return;
      // Süper şanslı çanta duyurusu: ilk atıldığında geçer, 30 saniye sonra bir kez daha geçer.
      if (type == 'lucky_bag_global' && e['repeat'] != true) {
        late final Timer t;
        t = Timer(const Duration(seconds: 30), () {
          _repeatTimers.remove(t);
          if (mounted) _onEvent({...e, 'repeat': true});
        });
        _repeatTimers.add(t);
      }
      // Global duyurular (büyük hediye, süper çanta, büyük şanslı kazanç): yalnızca açık odalarda (hediyenin atıldığı
      // oda dahil), odanın üstünden geçen ayrı şeritte. Ana ekranda ve oda küçültülmüşken gösterilmez.
      if (widget.roomId == null || RoomDock.minimized.value) return;
      if (e['roomId'] == widget.roomId) {
        // Hediyenin atıldığı oda: önce yalnızca ortadaki oda şeridi geçer; o bitince yarım saniye sonra üst şerit bir kez geçer
        // (ikisi aynı anda görünmesin).
        _afterRoomRibbon(() => _enqueueGlobal(e));
      } else {
        _enqueueGlobal(e);
      }
    } else if (type == 'room_gift' && widget.roomId != null && e['roomId'] == widget.roomId) {
      // Önce ikon koltuğa uçar (oda ekranı), sonra tam ekran animasyon başlar.
      final g = mapOf(e['gift']);
      // Mikte oynayan hediyeler (yumurta, domates) tam ekran oynamaz; oda ekranı alıcının dairesinde oynatır.
      if (EffectPrefs.giftAnim && g?['playMode'] != 'seat') {
        final fusion = GiftFusionInfo.fromEvent(e, Api.absoluteUrl);
        Future.delayed(const Duration(milliseconds: 1300), () {
          if (mounted) _enqueueAnim(e, fusion: fusion);
        });
      }
      if (EffectPrefs.giftRibbon && !_mergeCombo(e)) _enqueue(e);
    } else if (type == 'lucky_bag_claimed' && widget.roomId != null && e['roomId'] == widget.roomId && e['user'] != null) {
      _enqueue(e); // çantadan kim ne kadar aldı: sohbetten geçen kısa şerit
    } else if ((type == 'room_member_joined' || type == 'local_entrance') && widget.roomId != null && e['roomId'] == widget.roomId) {
      final effect = mapOf(e['entranceEffect']);
      // SWIP araçları kapatılamaz (Yoho'daki gibi en üst kademe her zaman görünür).
      final swip = effect?['kind'] == 'wip_vehicle' && (wipLevelOf(effect?['level']) ?? 0) >= 11;
      if (effect != null && (EffectPrefs.entranceFx || swip)) _showEntrance(e, effect);
    }
  }

  void _enqueueAnim(Map<String, dynamic> e, {GiftFusionInfo? fusion}) {
    final gift = mapOf(e['gift']);
    // Oda küçültülmüşken ya da bellek sıkışıkken tam ekran hediye animasyonları birikmesin.
    if (widget.roomId != null && RoomDock.minimized.value) return;
    if (!FxLoad.canDecorate) return;
    final url = Api.absoluteUrl(gift?['animationUrl'] as String?);
    if (gift == null) return;
    if (url == null) {
      if (gift['category'] == 'lucky') return; // şanslı hediyenin tam ekran animasyonu zorunlu değil
      // Kullanıcıya teknik mesaj gösterilmez; yalnızca yetkililere ve hata kaydına düşer.
      ErrorLog.add('Hediye animasyonu yok', '"${gift['name']}" için animasyon dosyası tanımlı değil');
      if (mounted && Session.isStaff) toast(context, tx('"{v1}" hediyesinde animasyon dosyası yok (Yönetim → Katalog).', {'v1': gift['name']}), error: true);
      return;
    }
    final key = GiftSeries.keyOf(e);
    if (_series.isRepeat(e) || _anims.any((x) => x['key'] == key)) return;
    // Sıra çok uzamasın (art arda yüzlerce hediye): en fazla 30 hediye bekler (düşük bellekli telefonda 12).
    if (_anims.length >= (FxLoad.tier == 0 ? 12 : 30)) return;
    // Hediyenin simgesi yedek olarak taşınıyor: animasyon açılamazsa ekran boş
    // kalmasın, kullanıcı en azından ne gönderildiğini görsün.
    _anims.add({
      'key': key,
      'url': url,
      'format': (gift['animationFormat'] ?? '').toString(),
      'icon': (gift['iconUrl'] ?? '').toString(),
      'sound': true,
      'fusion': fusion,
    });
    _series.shown(e);
    _pump();
  }

  /// Sıradaki hediyeyi başlatır: oynayan yoksa (önceki bittiyse) hemen.
  void _pump() {
    _pumpTimer?.cancel();
    if (!mounted || _anims.isEmpty) return;
    if (_active.length >= _maxLayers) return; // oynayan bitince _animDone yeniden çağırır
    // MP4 hediye video çözücü ister: çözücüler (giriş aracı vb.) doluysa sıra bekler, boşalınca oynar.
    final head = _anims.first;
    final isMp4 = AnimAsset.extOf(head['url'] as String) == 'mp4' || head['format'] == 'mp4';
    if (isMp4 && !FxLoad.mp4Available()) {
      _pumpTimer = Timer(const Duration(milliseconds: 400), _pump);
      return;
    }
    final a = {..._anims.removeAt(0), 'seq': ++_animSeq};
    setState(() => _active.add(a));
    final seq = a['seq'] as int;
    // Dosya bu sürede inip başlamazsa sıra ilerler; başlayınca süre baştan sayılır ([_animShown]).
    _animTimers[seq] = Timer(const Duration(seconds: 20), () => _animDone(seq));
  }

  /// Güvenlik süresi: oynatıcı bitiş bildirmese de katman ekranda kalmasın. İlk kareden sayılır; eskiden indirme süresi
  /// de içindeydi ve yavaş bağlantıda uzun hediye yarıda kesiliyordu.
  void _animShown(int seq, bool still) {
    if (!mounted || !_animTimers.containsKey(seq)) return;
    _animTimers.remove(seq)?.cancel();
    _animTimers[seq] = Timer(Duration(seconds: still ? 4 : 20), () => _animDone(seq));
  }

  FxStage _stageFor(Size screen) => widget.stage?.call(screen) ?? const FxStage();

  void _animDone(int seq) {
    _animTimers.remove(seq)?.cancel();
    if (!mounted) return;
    setState(() => _active.removeWhere((x) => x['seq'] == seq));
    _pump();
  }

  Widget _buildAnim(Map<String, dynamic> a) {
    final seq = a['seq'] as int;
    return Positioned.fill(
      key: ValueKey('anim-$seq'),
      child: IgnorePointer(
        child: AnimAsset(
          url: a['url'] as String,
          format: a['format'] as String,
          fallbackUrl: a['icon'] as String?,
          key: ValueKey(seq),
          sound: a['sound'] == true,
          fusion: a['fusion'] as GiftFusionInfo?,
          stage: _stageFor,
          onShow: (_) => _animShown(seq, !AnimAsset.reportsEnd(a['url'] as String, a['format'] as String)),
          onDone: () => _animDone(seq),
          onFail: (m) {
            ErrorLog.add('Hediye animasyonu oynatılamadı', '$m ${a['url']}');
            if (mounted && Session.isStaff) toast(context, tx('Animasyon oynatılamadı: {v1}', {'v1': m}), error: true);
          },
        ),
      ),
    );
  }

  /// Combo: ekranda (ya da sırada) aynı serinin şeridi varsa yeni şerit açılmaz; sayaç güncellenir, süre uzar.
  bool _mergeCombo(Map<String, dynamic> e) {
    if (GiftSeries.comboOf(e) < 2) return false;
    final key = GiftSeries.keyOf(e);
    final cur = _current;
    if (cur != null && cur['type'] == 'room_gift' && GiftSeries.keyOf(cur) == key) {
      _timer?.cancel();
      // Şerit beklemeye baştan döner (kalan ~4,4 sn); sıradaki şerit boşluk kalmadan gelsin.
      _timer = Timer(const Duration(milliseconds: 4600), _next);
      setState(() {
        _current = e;
        _bump++;
      });
      return true;
    }
    for (var i = 0; i < _queue.length; i++) {
      final q = _queue[i];
      if (q['type'] == 'room_gift' && GiftSeries.keyOf(q) == key) {
        _queue[i] = e;
        return true;
      }
    }
    return false;
  }

  // Global şerit kanalı (oda şeridinden bağımsız sıra).
  final List<Map<String, dynamic>> _gQueue = [];
  Map<String, dynamic>? _gCurrent;
  int _gSeq = 0;
  Timer? _gTimer;

  /// Ortadaki oda şeridi (ve sırada bekleyenler) bitince yarım saniye sonra [run] çalışır (en fazla 15 sn beklenir).
  void _afterRoomRibbon(VoidCallback run) {
    var waited = 0;
    void check() {
      if (!mounted) return;
      if ((_current != null || _queue.isNotEmpty) && waited < 15000) {
        waited += 300;
        Future.delayed(const Duration(milliseconds: 300), check);
        return;
      }
      Future.delayed(const Duration(milliseconds: 500), () {
        if (mounted) run();
      });
    }
    // Oda şeridi aynı anda gelen olayla kuyruğa girsin diye kısa bir an beklenir.
    Future.delayed(const Duration(milliseconds: 400), check);
  }

  // Son gösterilen global duyurular: aynı duyuru iki kez gelirse (ör. iki bağlantıdan) bir kez gösterilir.
  final Map<String, DateTime> _gSeen = {};
  final List<Timer> _repeatTimers = [];

  void _enqueueGlobal(Map<String, dynamic> e) {
    final now = DateTime.now();
    _gSeen.removeWhere((_, t) => now.difference(t).inSeconds > 30);
    final key = (e['repeat'] == true ? 'r|' : '') +
        (e['eventId'] ??
            '${e['type']}|${mapOf(e['sender'])?['id']}|${mapOf(e['gift'])?['id']}|${e['quantity']}|${e['totalCoins']}|${e['bagId']}|${e['win']}')
            .toString();
    if (_gSeen.containsKey(key)) return;
    _gSeen[key] = now;
    if (_gQueue.length < 8) _gQueue.add(e);
    if (_gCurrent == null) _nextGlobal();
  }

  void _nextGlobal() {
    _gTimer?.cancel();
    if (!mounted) return;
    if (_gQueue.isEmpty) {
      setState(() => _gCurrent = null);
      return;
    }
    if (_gQueue.first['type'] == 'lucky_bag_global' && _current?['type'] == 'lucky_bag_claimed') {
      if (_gCurrent != null) setState(() => _gCurrent = null);
      _gTimer = Timer(const Duration(milliseconds: 300), _nextGlobal);
      return;
    }
    final e = _gQueue.removeAt(0);
    setState(() {
      _gCurrent = e;
      _gSeq++;
    });
    _gTimer = Timer(Duration(milliseconds: _gMs(e) + 200), _nextGlobal);
  }

  /// Global şeridin süresi: 1 milyon üstü hediye şeridi daha uzun kalır.
  int _gMs(Map<String, dynamic> e) => e['type'] == 'global_gift_ribbon' ? globalGiftStripMs(e) : 5000;

  void _enqueue(Map<String, dynamic> e) {
    if (_queue.length < 10) _queue.add(e);
    if (_current == null) _next();
  }

  void _next() {
    _timer?.cancel();
    if (_queue.isEmpty) {
      if (mounted) setState(() => _current = null);
      return;
    }
    // Süper çanta duyurusu aynı satırdan geçer: o bitene kadar pay alanların şeridi bekler.
    if (_queue.first['type'] == 'lucky_bag_claimed' && _gCurrent?['type'] == 'lucky_bag_global') {
      if (mounted && _current != null) setState(() => _current = null);
      _timer = Timer(const Duration(milliseconds: 300), _next);
      return;
    }
    final e = _queue.removeAt(0);
    if (mounted) {
      setState(() {
        _current = e;
        _currentSeq++;
      });
    }
    _timer = Timer(Duration(milliseconds: _stripMs(e) + 200), _next);
  }

  /// Çanta payı şeritleri kısa (art arda çok gelir), hediye şeritleri uzun.
  int _stripMs(Map<String, dynamic> e) => e['type'] == 'lucky_bag_claimed' ? 2800 : 5000;

  int _entranceSeq = 0;

  /// Duran görselli araç: kodla sağdan sola sürülür (dosyanın kendisi oynamaz).
  static bool _drivenPicture(Map<String, dynamic> effect) =>
      (effect['kind'] == 'vehicle' || effect['kind'] == 'wip_vehicle') && const {'png', 'jpg', 'jpeg', 'webp'}.contains(AnimAsset.extOf('${effect['animationUrl'] ?? ''}'));

  static int _entranceMs(Map<String, dynamic> effect) => ((effect['durationMs'] as num?)?.toInt() ?? 4000).clamp(1000, 10000);

  void _showEntrance(Map<String, dynamic> e, Map<String, dynamic> effect) {
    // Oda küçültülmüşken giriş aracı / efekti oynatılmaz.
    if (widget.roomId != null && RoomDock.minimized.value) return;
    _entranceTimer?.cancel();
    _labelTimer?.cancel();
    final seq = ++_entranceSeq;
    // Dosyadan oynayan efekt: süre ilk karede başlar ([_entranceShown]); inmezse bu sürede kapanır. Eskiden süre olay
    // geldiği anda başlıyordu: indirme süresi efektten kesiliyor, uzun efekt yarıda kalıyordu.
    // Kodla çizilen giriş (style:entry_* / style:ride_*) dosya beklemez.
    final file = Api.absoluteUrl(effect['animationUrl'] as String?) != null && !_drivenPicture(effect) && !isStyleUrl(effect['animationUrl'] as String?);
    // Animasyon hemen gelmezse kimin girdiği yine de yazılır; ad animasyonun içinde yazıyorsa sonradan kalkar.
    setState(() => _entrance = {'user': e['user'], 'effect': effect, 'seq': seq, 'label': !file});
    if (file) {
      _labelTimer = Timer(const Duration(milliseconds: 900), () {
        if (mounted && _entrance?['seq'] == seq && _entrance?['shown'] == null) setState(() => _entrance!['label'] = true);
      });
    }
    _entranceTimer = Timer(Duration(milliseconds: file ? 15000 : _entranceMs(effect)), () => _closeEntrance(seq));
  }

  /// Giriş efektinin ilk karesi ekranda. [named]: girenin adı animasyonun içinde yazıyor, alttaki yazı gerekmez.
  void _entranceShown(int seq, bool named) {
    if (!mounted || _entrance?['seq'] != seq) return;
    final effect = mapOf(_entrance!['effect']) ?? {};
    final ends = AnimAsset.reportsEnd('${effect['animationUrl']}');
    _entranceTimer?.cancel();
    _entranceTimer = Timer(Duration(milliseconds: ends ? 20000 : _entranceMs(effect)), () => _closeEntrance(seq));
    setState(() {
      _entrance!['shown'] = DateTime.now();
      _entrance!['label'] = !named;
    });
  }

  /// Animasyon bitti: gösterim kapanır; çok kısa animasyonda (ya da açılamayan dosyada) alttaki yazı okunacak kadar kalır.
  void _endEntrance(int seq) {
    if (!mounted || _entrance?['seq'] != seq) return;
    _entranceTimer?.cancel();
    final shown = _entrance!['shown'] as DateTime?;
    final left = 2500 - (shown == null ? 0 : DateTime.now().difference(shown).inMilliseconds);
    if (left <= 0 || _entrance!['label'] != true && shown != null) return _closeEntrance(seq);
    setState(() => _entrance!['label'] = true);
    _entranceTimer = Timer(Duration(milliseconds: left), () => _closeEntrance(seq));
  }

  /// Bu arada yeni bir giriş başladıysa ona dokunulmaz.
  void _closeEntrance(int seq) {
    if (mounted && _entrance?['seq'] == seq) setState(() => _entrance = null);
  }

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.of(context).padding.top + 8;
    return Stack(children: [
      widget.child,
      for (final a in _active) _buildAnim(a),
      if (_entrance != null) _buildEntrance(),
      if (_current != null || _gCurrent != null) Positioned.fill(child: LayoutBuilder(builder: (context, box) => _strips(context, box.biggest, top))),
    ]);
  }

  /// Odada hediye şeridi koltukların altından, ana sayfada en üstten geçer. Şanslı çanta şeritleri sohbetten, öteki global
  /// duyurular en üstten (durum çubuğunun hemen altından) geçer.
  Widget _strips(BuildContext context, Size screen, double top) {
    final stage = _stageFor(screen), cur = _current, g = _gCurrent;
    return Stack(children: [
      if (cur != null)
        Positioned(
          top: widget.roomId == null ? top : (cur['type'] == 'lucky_bag_claimed' ? stage.bagTop(screen) : screen.height * 0.42),
          left: 0,
          right: 0,
          child: _SlideStrip(key: ValueKey(_currentSeq), bump: _bump, durationMs: _stripMs(cur), child: _buildRibbon(cur)),
        ),
      if (g != null)
        Positioned(
          top: g['type'] == 'lucky_bag_global' && stage.chatTop > 0 ? stage.bagTop(screen) - 20 : MediaQuery.of(context).padding.top,
          left: 0,
          right: 0,
          child: _SlideStrip(key: ValueKey('g$_gSeq'), durationMs: _gMs(g), child: _buildRibbon(g)),
        ),
    ]);
  }

  /// Çantadan pay alan kişi: kadife kırmızı şerit, ince altın kenarlar, kese ve Coin.
  Widget _buildBagClaimRibbon(Map<String, dynamic> e) {
    final u = mapOf(e['user']);
    return IgnorePointer(
      child: Material(
        color: Colors.transparent,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
          decoration: const BoxDecoration(
            gradient: LinearGradient(colors: [Color(0x00A3122F), Color(0xF2C61F3F), Color(0xF28E0B2B), Color(0x008E0B2B)]),
          ),
          foregroundDecoration: const _GoldHairlines(),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            const Fig('kese', width: 34, height: 34),
            const SizedBox(width: 6),
            UserAvatar(user: u, radius: 13),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                tx('{v1} çantadan aldı', {'v1': u?['displayName'] ?? tx('Biri')}),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.white, fontSize: 13.5, shadows: [Shadow(color: Colors.black45, blurRadius: 3)]),
              ),
            ),
            const SizedBox(width: 6),
            const Fig('para', width: 19, height: 19),
            const SizedBox(width: 3),
            Text(fmtNumber(e['amount']), style: const TextStyle(fontWeight: FontWeight.w900, color: Color(0xFFFFE082), fontSize: 15)),
          ]),
        ),
      ),
    );
  }

  Widget _buildBagRibbon(Map<String, dynamic> e) => IgnorePointer(child: _BagGlobalStrip(e: e));

  /// Büyük şanslı hediye kazancı (Yoho "çan" duyurusu).
  Widget _buildLuckyRibbon(Map<String, dynamic> e) {
    final sender = mapOf(e['sender']);
    final gift = mapOf(e['gift']);
    return IgnorePointer(
      child: Material(
        color: Colors.transparent,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: const BoxDecoration(
            gradient: LinearGradient(colors: [Color(0x0000C853), Color(0xFF00C853), Color(0xFFFFD54F), Color(0xFF00C853), Color(0x0000C853)]),
            boxShadow: [BoxShadow(color: Color(0xAA00E676), blurRadius: 14)],
          ),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            const Text('🔔', style: TextStyle(fontSize: 22)),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                tx('{v1} {v2} ile x{v3} vurdu! +{v4} Coin', {'v1': sender?['displayName'] ?? tx('Biri'), 'v2': gift?['name'] ?? tx('şanslı hediye'), 'v3': e['multiplier'], 'v4': fmtNumber(e['win'])}),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: const TextStyle(fontWeight: FontWeight.w900, color: Colors.white, fontSize: 13, shadows: [Shadow(color: Colors.black54, blurRadius: 3)]),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  /// Roket patladı: oda sahibi ve patlatanın adıyla tüm açık odalara düşen şerit (seviye renginde, roket görselli).
  Widget _buildRocketRibbon(Map<String, dynamic> e) {
    final lv = (e['level'] as num?)?.toInt() ?? 1;
    final t = rocketTheme(lv);
    final names = {'who': '${e['ownerName'] ?? ''}', 'by': '${e['exploderName'] ?? ''}'};
    // Şablon çevrilir, adlar vurgulu yazılır.
    final tpl = tx('{who} adlı kullanıcının odasında {by} tarafından Roket Patlatıldı! Eğlenceyi kaçırma');
    final spans = <InlineSpan>[];
    final re = RegExp(r'\{(who|by)\}');
    var i = 0;
    for (final m in re.allMatches(tpl)) {
      if (m.start > i) spans.add(TextSpan(text: tpl.substring(i, m.start)));
      spans.add(TextSpan(text: names[m.group(1)], style: TextStyle(color: t.bar.first, fontWeight: FontWeight.w900)));
      i = m.end;
    }
    if (i < tpl.length) spans.add(TextSpan(text: tpl.substring(i)));
    return IgnorePointer(
      child: Material(
        color: Colors.transparent,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10),
          child: Stack(clipBehavior: Clip.none, alignment: Alignment.centerLeft, children: [
            Container(
              margin: const EdgeInsets.only(left: 22),
              padding: const EdgeInsets.fromLTRB(42, 9, 14, 9),
              decoration: BoxDecoration(
                gradient: LinearGradient(colors: [t.panel.first, t.glow.withValues(alpha: 0.85), t.panel.first]),
                borderRadius: BorderRadius.circular(30),
                border: Border.all(color: t.accent, width: 1.2),
                boxShadow: [BoxShadow(color: t.glow.withValues(alpha: 0.45), blurRadius: 14)],
              ),
              child: Text.rich(
                TextSpan(children: spans),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontWeight: FontWeight.w700, color: Colors.white, fontSize: 13, height: 1.25, shadows: [Shadow(color: Colors.black54, blurRadius: 3)]),
              ),
            ),
            RocketArt(level: lv, size: 58, glow: true),
          ]),
        ),
      ),
    );
  }

  Widget _buildRibbon(Map<String, dynamic> e) {
    if (e['type'] == 'lucky_bag_global') return _buildBagRibbon(e);
    if (e['type'] == 'lucky_gift_win') return _buildLuckyRibbon(e);
    if (e['type'] == 'rocket_boom_global') return _buildRocketRibbon(e);
    if (e['type'] == 'lucky_bag_claimed') return _buildBagClaimRibbon(e);
    if (e['type'] == 'global_gift_ribbon') return GlobalGiftStrip(e: e);
    final gift = mapOf(e['gift']) ?? {};
    final sender = mapOf(e['sender']);
    final receivers = e['receivers'] is List ? (e['receivers'] as List) : const [];
    final names = receivers
        .map((r) => (r is Map && r['user'] is Map ? (r['user'] as Map)['displayName'] : (r is Map ? r['displayName'] : null)))
        .whereType<String>()
        .toList();
    final icon = Api.absoluteUrl(gift['iconUrl'] as String?);
    final combo = (e['combo'] as num?)?.toInt() ?? 1;
    final qty = (e['quantity'] as num?)?.toInt() ?? 1;
    // Şanslı hediyede en yüksek çarpan şeritte gösterilir (x2 ve üzeri).
    final lucky = mapOf(e['lucky']);
    final luckyBest = (lucky?['best'] as num?)?.toInt() ?? 0;
    Map<String, dynamic>? firstReceiver;
    if (receivers.isNotEmpty) {
      final r = receivers.first;
      firstReceiver = r is Map && r['user'] is Map ? Map<String, dynamic>.from(r['user'] as Map) : (r is Map ? Map<String, dynamic>.from(r) : null);
    }
    return IgnorePointer(
      child: Material(
        color: Colors.transparent,
        child: LayoutBuilder(builder: (context, box) {
          // Ekran genişliğine göre kendini ölçekler; isimler uzunsa kısaltılır, şerit içeriği kadar genişler.
          final sw = box.maxWidth.isFinite ? box.maxWidth : MediaQuery.sizeOf(context).width;
          final k = (sw / 400).clamp(0.82, 1.2).toDouble();
          final h = 46 * k;
          final giftSize = 58 * k;
          return Align(
            alignment: Alignment.centerLeft,
            child: Padding(
              padding: EdgeInsets.only(left: 6 * k),
              child: ConstrainedBox(
                constraints: BoxConstraints(maxWidth: sw * 0.94),
                child: SizedBox(
                  height: giftSize,
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Flexible(
                      child: Container(
                        height: h,
                        padding: EdgeInsets.fromLTRB(3 * k, 3 * k, 14 * k, 3 * k),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(h / 2),
                          gradient: const LinearGradient(colors: [Color(0xF26A11CB), Color(0xE6C2185B), Color(0x99FF6FA8), Color(0x00FF6FA8)], stops: [0, 0.45, 0.8, 1]),
                          border: const Border(top: BorderSide(color: Color(0x88FFFFFF), width: 0.8)),
                          boxShadow: const [BoxShadow(color: Color(0x66E040FB), blurRadius: 12)],
                        ),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          // Gönderen: altın halkalı fotoğraf
                          Container(
                            padding: EdgeInsets.all(1.6 * k),
                            decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Color(0xFFFFF1A8), Color(0xFFFFB300), Color(0xFFFF8F00)])),
                            child: UserAvatar(user: sender, radius: (h - 9 * k) / 2),
                          ),
                          SizedBox(width: 7 * k),
                          Flexible(
                            child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(
                                '${sender?['displayName'] ?? tx('Biri')}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 13.5 * k, height: 1.1, shadows: const [Shadow(color: Colors.black45, blurRadius: 3)]),
                              ),
                              Text.rich(
                                TextSpan(children: [
                                  TextSpan(text: tx('gönderdi '), style: TextStyle(color: Colors.white70, fontSize: 11 * k)),
                                  TextSpan(
                                    text: names.isEmpty ? tx('herkese') : (names.length == 1 ? names.first : '${names.first} +${names.length - 1}'),
                                    style: TextStyle(color: const Color(0xFFFFE082), fontSize: 11.5 * k, fontWeight: FontWeight.w800),
                                  ),
                                ]),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(height: 1.15),
                              ),
                            ]),
                          ),
                          if (firstReceiver != null) ...[
                            SizedBox(width: 6 * k),
                            Container(
                              padding: EdgeInsets.all(1.2 * k),
                              decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xFFFF80AB)),
                              child: UserAvatar(user: firstReceiver, radius: 12 * k),
                            ),
                          ],
                        ]),
                      ),
                    ),
                    // Hediye: şeridin ucuna taşan, arkası parlayan büyük ikon
                    Transform.translate(
                      offset: Offset(-10 * k, 0),
                      child: Container(
                        width: giftSize,
                        height: giftSize,
                        alignment: Alignment.center,
                        decoration: const BoxDecoration(
                          shape: BoxShape.circle,
                          gradient: RadialGradient(colors: [Color(0xAAFFE082), Color(0x33FF4081), Color(0x00FF4081)]),
                        ),
                        child: icon != null
                            ? NetImg(icon, width: giftSize * 0.86, height: giftSize * 0.86, errorBuilder: (_, __, ___) => Icon(Icons.card_giftcard, color: Colors.white, size: 30 * k))
                            : Icon(Icons.card_giftcard, color: Colors.white, size: 30 * k),
                      ),
                    ),
                    if (luckyBest >= 2)
                      Container(
                        margin: EdgeInsets.only(right: 4 * k),
                        padding: EdgeInsets.symmetric(horizontal: 5 * k, vertical: 1),
                        decoration: BoxDecoration(color: const Color(0xFF00C853), borderRadius: BorderRadius.circular(8)),
                        child: Text('🔔 x$luckyBest', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 11 * k)),
                      ),
                    // Adet / combo: her artışta büyüyüp yerine oturur.
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 260),
                      transitionBuilder: (child, anim) => ScaleTransition(scale: Tween<double>(begin: 1.8, end: 1).animate(anim), child: child),
                      child: Text(
                        'x${combo > 1 ? combo : qty}',
                        key: ValueKey('$combo-$qty'),
                        style: TextStyle(
                          fontSize: 28 * k,
                          fontWeight: FontWeight.w900,
                          fontStyle: FontStyle.italic,
                          color: const Color(0xFFFFE082),
                          shadows: const [Shadow(color: Color(0xFFFF6D00), blurRadius: 8), Shadow(color: Color(0xFF6A11CB), offset: Offset(1.5, 1.5))],
                        ),
                      ),
                    ),
                  ]),
                ),
              ),
            ),
          );
        }),
      ),
    );
  }

  /// Giriş aracı / özel giriş efekti. Araç sabit bir görselse (png/webp/jpg) odanın ortasından sağdan sola geçer;
  /// animasyonsa (svga, Lottie, şeffaf mp4, gif) hediyeler gibi yerleşir, basık dosya sohbetin üstünde şerittir.
  /// Altında "X, Araç ile geldi" yazar; dosyada ad yeri varsa girenin adı ve fotoğrafı animasyonun içine yazılır.
  Widget _buildEntrance() {
    final user = mapOf(_entrance!['user']);
    final seq = _entrance!['seq'] as int;
    final effect = mapOf(_entrance!['effect']) ?? {};
    final url = Api.absoluteUrl(effect['animationUrl'] as String?);
    final wipVehicle = effect['kind'] == 'wip_vehicle';
    final wipLevel = wipVehicle ? wipLevelOf(effect['level']) : null;
    final vehicle = effect['kind'] == 'vehicle' || wipVehicle;
    final ms = _entranceMs(effect);
    final name = (user?['displayName'] ?? tx('Biri')).toString();
    // WIP 8+ aracı sunucudan araçlı hediyenin animasyonuyla gelir (adı da hediyenin adı).
    final itemName = wipVehicle && url == null ? tx(WipStyle.of(wipLevel)?.vehicleName ?? '') : (effect['itemName'] ?? tx(WipStyle.of(wipLevel)?.vehicleName ?? '')).toString();
    return Positioned.fill(
      child: IgnorePointer(
        child: Stack(alignment: Alignment.center, children: [
          // WIP aracı: kodla çizilir (dosya gerekmez).
          if (wipVehicle && wipLevel != null && url == null)
            WipVehicleDrive(key: ValueKey('wipveh-$seq'), level: wipLevel, durationMs: ms)
          else if (isStyleUrl(url))
            Positioned.fill(child: StyleEntrance(key: ValueKey('ent-$seq'), url: url!, durationMs: ms))
          else if (url != null && _drivenPicture(effect))
            _VehicleDrive(key: ValueKey('veh-$seq'), url: url, durationMs: ms)
          else if (url != null)
            // Hediyeler gibi telefona indirilip oynatılır (takılmasın); ses de dosyadan, görüntüyle aynı anda başlar.
            Positioned.fill(
              child: AnimAsset(
                key: ValueKey('ent-$seq'),
                url: url,
                sound: true,
                stage: (s) => _stageFor(s).forEntrance(),
                fusion: GiftFusionInfo.fromEntrance(user, Api.absoluteUrl, action: tx('odaya girdi'), sentence: (n) => tx('{v1} odaya girdi', {'v1': n})),
                onShow: (named) => _entranceShown(seq, named),
                onDone: () => _endEntrance(seq),
                onFail: (m) => ErrorLog.add('Giriş efekti oynatılamadı', '$m $url'),
              ),
            ),
          Positioned(
            bottom: 140,
            child: AnimatedOpacity(
              opacity: _entrance!['label'] == true ? 1 : 0,
              duration: const Duration(milliseconds: 200),
              child: Material(
                type: MaterialType.transparency,
                child: CustomPaint(
                  painter: const GemCapsulePainter(colors: [Color(0xF21A2F6B), Color(0xF20C1740)]),
                  child: Padding(
                  padding: const EdgeInsets.fromLTRB(5, 5, 18, 5),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Container(
                      padding: const EdgeInsets.all(1.6),
                      decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF6C2), Color(0xFFF2B92A), Color(0xFFA8680F)])),
                      child: UserAvatar(user: user, radius: 15),
                    ),
                    const SizedBox(width: 9),
                    ConstrainedBox(
                      constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.62),
                      child: Text(
                        vehicle && itemName.isNotEmpty ? tx('{v1}, {v2} ile geldi', {'v1': name, 'v2': itemName}) : tx('{v1} odaya girdi', {'v1': name}),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Color(0xFFFFF1C9), fontWeight: FontWeight.w800),
                      ),
                    ),
                  ]),
                ),
                ),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Sabit görselli giriş aracı: sağdan gelir, ortada kısa süre durur (hafifçe sallanarak), soldan çıkar.
class _VehicleDrive extends StatefulWidget {
  final String url;
  final int durationMs;
  const _VehicleDrive({super.key, required this.url, required this.durationMs});

  @override
  State<_VehicleDrive> createState() => _VehicleDriveState();
}

class _VehicleDriveState extends State<_VehicleDrive> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, animationBehavior: AnimationBehavior.preserve, duration: Duration(milliseconds: widget.durationMs))..forward();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final w = MediaQuery.sizeOf(context).width;
    final size = w * 0.62;
    // Kendi katmanında: araç kayarken yalnızca konumu değişir, görsel ve oda yeniden çizilmez.
    return RepaintBoundary(
      child: AnimatedBuilder(
      animation: _c,
      builder: (context, child) {
        final t = _c.value;
        const inEnd = 0.25, outStart = 0.75;
        double dx;
        if (t < inEnd) {
          dx = (1 - Curves.easeOutCubic.transform(t / inEnd)) * w;
        } else if (t > outStart) {
          dx = -Curves.easeInCubic.transform((t - outStart) / (1 - outStart)) * w;
        } else {
          dx = 0;
        }
        final bob = (t * widget.durationMs / 120) % 2 < 1 ? 1.5 : -1.5;
        return Transform.translate(offset: Offset(dx, bob), child: child);
      },
      child: RepaintBoundary(
        child: SizedBox(
          width: size,
          height: size,
          child: NetImg(widget.url, fit: BoxFit.contain, errorBuilder: (_, __, ___) => const SizedBox.shrink()),
        ),
      ),
      ),
    );
  }
}

/// Şeridi sağdan sola kaydırarak geçirir (giriş → bekleme → çıkış).
class _SlideStrip extends StatefulWidget {
  final Widget child;
  /// Değişince (combo) şerit ekranda kalır ve bekleme süresi baştan başlar.
  final int bump;
  final int durationMs;
  const _SlideStrip({super.key, required this.child, this.bump = 0, this.durationMs = 5000});
  @override
  State<_SlideStrip> createState() => _SlideStripState();
}

class _SlideStripState extends State<_SlideStrip> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, animationBehavior: AnimationBehavior.preserve, duration: Duration(milliseconds: widget.durationMs))..forward();

  @override
  void didUpdateWidget(covariant _SlideStrip oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.bump != widget.bump && _c.value > 0.12) _c.forward(from: 0.12);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final w = MediaQuery.sizeOf(context).width;
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, child) {
          final t = _c.value;
          double dx = 0;
          if (t < 0.12) {
            dx = (1 - Curves.easeOutCubic.transform(t / 0.12)) * w;
          } else if (t > 0.88) {
            dx = -Curves.easeInCubic.transform((t - 0.88) / 0.12) * w;
          }
          return Transform.translate(offset: Offset(dx, 0), child: child);
        },
        child: RepaintBoundary(child: widget.child),
      ),
    );
  }
}

/// Şeridin üstünde ve altında uçlara doğru sönen ince altın çizgi.
class _GoldHairlines extends Decoration {
  const _GoldHairlines();
  @override
  BoxPainter createBoxPainter([VoidCallback? onChanged]) => _GoldHairlinePainter();
}

class _GoldHairlinePainter extends BoxPainter {
  @override
  void paint(Canvas canvas, Offset offset, ImageConfiguration configuration) {
    final r = offset & configuration.size!;
    final paint = Paint()..shader = const LinearGradient(colors: [Color(0x00F2B92A), Color(0xFFFFE9A6), Color(0xFFF2B92A), Color(0x00F2B92A)]).createShader(r);
    canvas.drawRect(Rect.fromLTWH(r.left, r.top, r.width, 1.2), paint);
    canvas.drawRect(Rect.fromLTWH(r.left, r.bottom - 1.2, r.width, 1.2), paint);
  }
}

/// Süper şanslı çanta global şeridi: kadife kırmızı kapsül, altın kenar; üstte kanatlı yıldız madalyası, altta yıldız süsü,
/// sağ uçta ışık huzmesi içinde kese.
class _BagGlobalStrip extends StatefulWidget {
  final Map<String, dynamic> e;
  const _BagGlobalStrip({required this.e});
  @override
  State<_BagGlobalStrip> createState() => _BagGlobalStripState();
}

class _BagGlobalStripState extends State<_BagGlobalStrip> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, animationBehavior: AnimationBehavior.preserve, duration: const Duration(milliseconds: 1800))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final e = widget.e;
    final sender = mapOf(e['sender']);
    final sw = MediaQuery.sizeOf(context).width;
    final k = (sw / 400).clamp(0.82, 1.15).toDouble();
    final h = 52 * k;
    final top = 27 * k; // üstteki madalyanın payı
    final end = 30 * k; // kapsülün sağ ucu kesenin arkasında kalır
    const cream = Color(0xFFFFF1C9);
    const shadow = [Shadow(color: Colors.black54, blurRadius: 3)];
    return Material(
      type: MaterialType.transparency,
      child: Center(
        child: SizedBox(
          width: sw * 0.955,
          height: top + h + 10 * k,
          child: Stack(clipBehavior: Clip.none, children: [
            Positioned(
              left: 0,
              right: end,
              top: top,
              height: h,
              child: Stack(clipBehavior: Clip.none, children: [
                const Positioned.fill(child: CustomPaint(painter: GemCapsulePainter(colors: [Color(0xFF6E0820), Color(0xFFB9163A), Color(0xFFD92B4E), Color(0xFF9C1034)]))),
                // Üzerinden geçen parıltı ve kenarda dolaşan ışık
                Positioned.fill(
                  child: AnimatedBuilder(
                    animation: _c,
                    builder: (_, _) => CustomPaint(
                      foregroundPainter: CapsuleFlowPainter(_c.value, const [Color(0xFFFFE9A6), Color(0xFFFFFFFF), Color(0xFFFFE9A6)]),
                      child: ClipRRect(borderRadius: BorderRadius.circular(h / 2), child: CapsuleShine(t: _c.value, width: 60 * k)),
                    ),
                  ),
                ),
                Padding(
                  padding: EdgeInsets.fromLTRB(5 * k, 5 * k, 40 * k, 5 * k),
                  child: Row(children: [
                    Container(
                      padding: EdgeInsets.all(1.8 * k),
                      decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFFFFF), Color(0xFFFFE9A6), Color(0xFFF2B92A)])),
                      child: UserAvatar(user: sender, radius: (h - 13.6 * k) / 2),
                    ),
                    SizedBox(width: 8 * k),
                    Expanded(
                      child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text.rich(
                          TextSpan(children: [
                            TextSpan(text: '${sender?['displayName'] ?? tx('Biri')}', style: TextStyle(color: const Color(0xFFFFE27A), fontWeight: FontWeight.w900, fontSize: 14 * k)),
                            if ('${e['roomName'] ?? ''}'.isNotEmpty)
                              TextSpan(text: '  •  ${e['roomName']}', style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontWeight: FontWeight.w600, fontSize: 11 * k)),
                          ]),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(height: 1.2, shadows: shadow),
                        ),
                        SizedBox(height: 1.5 * k),
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(tx('Süper Şanslı Çanta gönderdi!'), maxLines: 1, style: TextStyle(color: Colors.white, height: 1.2, fontWeight: FontWeight.w700, fontSize: 12 * k, shadows: shadow)),
                        ),
                      ]),
                    ),
                    SizedBox(width: 6 * k),
                    Fig('para', width: 19 * k, height: 19 * k),
                    SizedBox(width: 3 * k),
                    Text(fmtNumber(e['totalCoins']), style: TextStyle(color: cream, height: 1.1, fontWeight: FontWeight.w900, fontSize: 16 * k, shadows: shadow)),
                  ]),
                ),
              ]),
            ),
            // Üstte kanatlı madalya, altta yıldız süsü (metnin üstüne binmez).
            Positioned(left: 0, right: end, top: top - 27 * k, child: Center(child: Fig('bant_ust', width: 82 * k, height: 41 * k))),
            Positioned(left: 0, right: end, top: top + h - 11 * k, child: Center(child: Fig('bant_alt', width: 60 * k, height: 20 * k))),
            // En sağda kese: şeridin ucundan taşar, arkasında ışık döner, hafifçe sallanır.
            Positioned(
              right: -8 * k,
              top: top + h / 2 - 41 * k,
              width: 82 * k,
              height: 82 * k,
              child: AnimatedBuilder(
                animation: _c,
                builder: (_, child) => CustomPaint(
                  painter: RayBurstPainter(color: const Color(0xCCFFE082), count: 12, angle: _c.value * 3.141592653589793 * 2 / 12),
                  child: Transform.rotate(angle: 0.07 * (1 - 2 * ((_c.value * 2) % 1 - 0.5).abs() * 2), child: child),
                ),
                child: Center(child: Fig('kese', width: 62 * k, height: 62 * k)),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}
