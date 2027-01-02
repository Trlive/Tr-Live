import 'dart:async';
import '../services/screen_guard.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/inbox_service.dart';
import '../services/presence_service.dart';
import '../services/push_service.dart';
import '../services/session.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/chat_merge.dart';
import '../widgets/common.dart';
import '../widgets/image_pick.dart';
import '../widgets/presence_widgets.dart';
import '../widgets/safety_actions.dart';
import 'inbox_screens.dart';
import 'relations_screens.dart';
import 'user_screens.dart';

/// Mesajlar sekmesi (Yoho düzeni): kategori kartları + sohbet listesi. İçerik [MessagesHome]'dadır; oda içindeki
/// "Sohbet" penceresi de aynı içeriği kullanır.
class MessagesScreen extends StatelessWidget {
  const MessagesScreen({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(body: MessagesHome());
}

/// Özel sohbet (Yoho düzeni): ortada ad, sağda karşı tarafın fotoğrafı; tarih ayraçları; gelen mesajlar solda gri,
/// giden mesajlar sağda yeşil baloncuk; altta fotoğraf · yazı kutusu · emoji · gönder.
class ChatScreen extends StatefulWidget {
  final Map<String, dynamic> peer;
  const ChatScreen({super.key, required this.peer});

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> with WidgetsBindingObserver {
  static const _mineColor = Color(0xFF22C55E);
  static const _emojis = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😘', '😭', '😡', '👍', '👏', '🙏', '🔥', '💯', '🎉', '❤️', '💎', '🌹', '🎁', '👑', '🎤', '🎶', '😴', '🤔', '😅', '🥳', '😇', '🤗', '😜', '🙌', '💪', '✨'];

  final _ctl = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  bool _hasText = false;
  String? _error;
  StreamSubscription? _sub;

  /// Bu kişiye nasıl yazabilirim (sunucudan): arkadaşsa ücretsiz; değilse mesaj başına Coin ve kalan hak. null = eski sunucu.
  Map<String, dynamic>? _access;
  bool _costAgreed = false; // ücret bu sohbette bir kez onaylandı
  bool _requesting = false;
  // "Yazıyor...": karşı taraf yazarken 4 sn gösterilir; ben yazarken en fazla 2,5 sn'de bir bildirilir.
  bool _peerTyping = false;
  Timer? _typingTimer;
  DateTime _lastTypingSent = DateTime.fromMillisecondsSinceEpoch(0);

  String get _peerId => widget.peer['id'].toString();

  void _onInput(String text) {
    final has = text.trim().isNotEmpty;
    if (has != _hasText) setState(() => _hasText = has);
    if (!has) return;
    final now = DateTime.now();
    if (now.difference(_lastTypingSent) < const Duration(milliseconds: 2500)) return;
    _lastTypingSent = now;
    SocketService.instance.send({'type': 'typing', 'to': _peerId});
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_onScroll);
    _load();
    PresenceService.watch([_peerId]);
    unawaited(PushService.clearDm(_peerId));
    _sub = SocketService.instance.events.listen((e) {
      if ((e['type'] == 'connected' || e['type'] == 'friend_update') && mounted) {
        _load(); // bağlantı koptuysa arada gelen mesajları al; istek kabul edildiyse ücret kalkar
        return;
      }
      // Karşı taraf mesajlarımı okudu: "Görüldü".
      if (e['type'] == 'dm_read' && e['userId']?.toString() == _peerId) {
        if (!mounted) return;
        final at = e['at'] ?? DateTime.now().toUtc().toIso8601String();
        setState(() {
          for (final m in _messages) {
            if (m['senderId'] == Session.id && m['readAt'] == null) m['readAt'] = at;
          }
        });
        return;
      }
      if (e['type'] == 'typing' && e['userId']?.toString() == _peerId) {
        if (!mounted) return;
        _typingTimer?.cancel();
        setState(() => _peerTyping = true);
        _typingTimer = Timer(const Duration(seconds: 4), () {
          if (mounted) setState(() => _peerTyping = false);
        });
        return;
      }
      if (e['type'] != 'dm') return;
      final m = mapOf(e['message']);
      if (m == null || m['senderId'] != _peerId) return;
      // Mesaj geldi: "yazıyor" biter.
      _typingTimer?.cancel();
      if (_peerTyping && mounted) setState(() => _peerTyping = false);
      if (!mounted || _messages.any((x) => x['id'] == m['id'])) return; // aynı mesaj iki kez eklenmesin
      setState(() => _messages.add(m));
      _toEnd();
      // Sohbet açıkken gelen mesaj hemen okundu sayılır (tüm geçmiş yeniden indirilmez), sonra rozet yenilenir.
      Api.post('/api/messages/with/$_peerId/read').then((_) => Inbox.refresh()).catchError((_) {
        return Api.get('/api/messages/with/$_peerId').then((_) => Inbox.refresh()); // eski sunucu
      });
    });
  }

  /// Klavye açılırken liste kısalır ama kaydırma yeri aynı kalır: son mesajlar klavyenin altında kalıyordu. En sondaysa
  /// sonda tutulur; eski mesajları okuyan kişi yerinden oynatılmaz.
  @override
  void didChangeMetrics() {
    if (_scroll.hasClients && _scroll.position.hasContentDimensions && _scroll.position.extentAfter < 80) _toEnd();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _sub?.cancel();
    _typingTimer?.cancel();
    _ctl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _toEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/messages/with/$_peerId');
      if (!mounted) return;
      final more = r['more'] == true;
      // Bağlantı her geri geldiğinde de çalışır: yukarı kaydırıp eski mesajları okuyan kişi yerinden oynatılmaz, yüklediği
      // eski sayfalar silinmez (eskiden liste son 50 mesaja iner ve en alta atlardı).
      final atEnd = _loading || !_scroll.hasClients || _scroll.position.extentAfter < 80;
      final merged = mergeDmHistory(_messages, listOf(r['messages']), serverMore: more);
      setState(() {
        _messages = merged.messages;
        _access = mapOf(r['access']);
        if (!merged.keptOlder) _more = more;
        _loading = false;
        _error = null;
      });
      if (atEnd) _toEnd();
      await Inbox.refresh();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        // Sohbet ekrandayken yenileme başarısızsa mesajlar yerinde kalır; bağlantı gelince yeniden denenir.
        if (_messages.isEmpty) _error = errorText(e);
      });
    }
  }

  Future<void> _post(Map<String, dynamic> body) async {
    final r = await guard(context, () => Api.postOnce('/api/messages/with/$_peerId', body));
    final m = mapOf(r?['message']);
    if (m != null && mounted && !_messages.any((x) => x['id'] == m['id'])) {
      setState(() => _messages.add(m));
      _toEnd();
    }
  }

  /// Yazı mesajı: WhatsApp gibi ANINDA listede görünür ("gönderiliyor" saati), kutu hemen boşalır, art arda yazılabilir.
  /// Gönderilemezse balonun altında "Gönderilemedi · tekrar dene" çıkar (eskiden yazı hata olsa da siliniyordu).
  int _localSeq = 0;

  bool get _stranger => _access != null && _access!['friends'] != true;
  int get _cost => (_access?['cost'] as num?)?.toInt() ?? 0;
  int get _left => (_access?['left'] as num?)?.toInt() ?? 0;

  /// Yoldaki ücretli mesajlar da haktan düşülmüş sayılır: art arda basan kişi fazladan deneme yapmasın.
  int get _openLeft => _left - _messages.where((m) => m['pending'] == true && m['pay'] != null).length;

  /// Arkadaş olmayana ilk mesajdan önce ücreti açıkça sorar. Onay bu sohbet ekranı kapanana kadar geçerlidir.
  Future<bool> _agreeCost() async {
    if (!_stranger || _costAgreed) return true;
    final ok = await confirm(context, tx('Arkadaş olmadığınız için bu kişiye göndereceğin her mesaj {cost} Coin. En çok {max} mesaj gönderebilirsin.', {'cost': fmtNumber(_cost), 'max': _access!['max']}), action: tx('Gönder'));
    if (ok) _costAgreed = true;
    return ok;
  }

  Future<void> _send() async {
    final text = _ctl.text.trim();
    if (text.isEmpty || (_stranger && _openLeft <= 0)) return;
    if (!await _agreeCost() || !mounted || _ctl.text.trim() != text) return;
    final local = <String, dynamic>{
      'id': 'local-${++_localSeq}',
      'senderId': Session.id,
      'text': text,
      'createdAt': DateTime.now().toUtc().toIso8601String(),
      'pending': true,
      'key': Api.newIdempotencyKey(), // "tekrar dene" aynı anahtarla gider: sunucu yazdıysa ikinci kez yazmaz
      if (_stranger) 'pay': _cost, // ekranda gösterilen ücret: sunucu yalnız aynı tutarı düşer
    };
    _ctl.clear();
    setState(() {
      _hasText = false;
      _messages.add(local);
    });
    _toEnd();
    await _deliver(local);
  }

  Future<void> _deliver(Map<String, dynamic> local) async {
    try {
      final r = await Api.postOnce('/api/messages/with/$_peerId', {'text': local['text'], if (local['pay'] != null) 'payCoins': local['pay']}, key: local['key'] as String?);
      final m = mapOf(r['message']);
      if (r['balance'] != null) Session.setCoins('${r['balance']}');
      if (!mounted) return;
      setState(() {
        final access = mapOf(r['access']);
        if (access != null && !(_stranger && ((access['left'] as num?)?.toInt() ?? 0) > _left)) _access = access; // geç gelen eski yanıt hakkı geri artırmasın
        final i = _messages.indexWhere((x) => identical(x, local));
        if (i >= 0) {
          if (m == null) {
            local.remove('pending');
          } else if (_messages.any((x) => x['id'] == m['id'])) {
            _messages.removeAt(i); // bağlantı yenilenince geçmişle birlikte zaten gelmiş
          } else {
            _messages[i] = m;
          }
        }
      });
    } catch (e) {
      // Sunucu bu anahtarı yarıda kalmış sayıyor (o an yeniden başlamış): sonraki deneme yeni anahtarla gider.
      if (e is ApiException && e.code == 'idempotency_running') local['key'] = Api.newIdempotencyKey();
      if (!mounted) return;
      setState(() {
        local.remove('pending');
        local['failed'] = true;
      });
      toast(context, errorText(e), error: true);
      // Arkadaşlık ya da hak bu arada değişmiş: ekrandaki bilgi tazelenir, mesaj yeni kurala göre yeniden gönderilebilir.
      if (e is ApiException && (e.code ?? '').startsWith('dm_')) {
        await _load();
        if (!mounted) return;
        final pay = _stranger ? _cost : null;
        if (local['pay'] != pay) {
          local['pay'] = pay;
          local['key'] = Api.newIdempotencyKey();
        }
      }
    }
  }

  /// Arkadaşlık isteği gönderir ya da bu kişinin bekleyen isteğini kabul eder.
  Future<void> _askFriend() async {
    if (_requesting) return;
    setState(() => _requesting = true);
    final accept = _access?['request'] == 'received';
    final r = await guard(context, () => Api.post('/api/friends/${accept ? 'accept' : 'request'}/$_peerId'));
    if (r != null) await _load();
    if (mounted) setState(() => _requesting = false);
  }

  Future<void> _retry(Map<String, dynamic> m) async {
    if (m['failed'] != true) return;
    if (_stranger && m['pay'] != null && !await _agreeCost()) return;
    if (!mounted || m['failed'] != true) return;
    setState(() {
      m.remove('failed');
      m['pending'] = true;
    });
    _deliver(m);
  }

  // ---------- Eski mesajlar (yukarı kaydırınca) ----------
  bool _more = false;
  bool _loadingOlder = false;

  void _onScroll() {
    if (!_more || _loadingOlder || !_scroll.hasClients) return;
    if (_scroll.position.pixels < 120) _loadOlder();
  }

  Future<void> _loadOlder() async {
    final oldest = _messages.where((m) => m['pending'] != true && m['failed'] != true).firstOrNull;
    final at = oldest?['createdAt']?.toString();
    if (at == null) return;
    _loadingOlder = true;
    try {
      final r = await Api.get('/api/messages/with/$_peerId', query: {'before': at});
      final older = listOf(r['messages']).where((m) => !_messages.any((x) => x['id'] == m['id'])).toList();
      if (!mounted) return;
      // Ekrandaki mesaj yerinde kalsın: eklenen yükseklik kadar kaydırma korunur.
      final before = _scroll.hasClients ? _scroll.position.maxScrollExtent : 0.0;
      setState(() {
        _messages.insertAll(0, older);
        _more = r['more'] == true;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!_scroll.hasClients) return;
        _scroll.jumpTo(_scroll.position.pixels + (_scroll.position.maxScrollExtent - before));
      });
    } catch (_) {/* sonraki kaydırmada yeniden denenir */} finally {
      _loadingOlder = false;
    }
  }

  /// Galeriden fotoğraf: önce yüklenir, sonra mesaj olarak gönderilir.
  Future<void> _sendImage() async {
    if (_sending) return;
    final img = await pickImage(context);
    if (img == null || !mounted) return;
    setState(() => _sending = true);
    final up = await guard(context, () => Api.putBytes('/api/messages/image', img.bytes, img.mime));
    final url = up?['url'] as String?;
    if (url != null && mounted) await _post({'imageUrl': url});
    if (mounted) setState(() => _sending = false);
  }

  void _emojiSheet() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: GridView.count(
            shrinkWrap: true,
            crossAxisCount: 8,
            children: [
              for (final e in _emojis)
                InkWell(
                  onTap: () {
                    Navigator.pop(c);
                    _ctl.text += e;
                    _ctl.selection = TextSelection.collapsed(offset: _ctl.text.length);
                    _onInput(_ctl.text);
                  },
                  child: Center(child: Text(e, style: const TextStyle(fontSize: 26))),
                ),
            ],
          ),
        ),
      ),
    );
  }

  void _messageMenu(Map<String, dynamic> m) {
    final mine = m['senderId'] == Session.id;
    final text = (m['text'] ?? '').toString();
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (text.isNotEmpty)
            ListTile(
              leading: const Icon(Icons.copy),
              title: Text(tx('Kopyala')),
              onTap: () {
                Navigator.pop(c);
                Clipboard.setData(ClipboardData(text: text));
                toast(context, tx('Kopyalandı.'));
              },
            ),
          if (!mine)
            ListTile(
              leading: const Icon(Icons.flag_outlined),
              title: Text(tx('Mesajı şikâyet et')),
              onTap: () {
                Navigator.pop(c);
                reportDialog(context, kind: 'dm', targetUserId: _peerId, messageId: m['id'] as String?);
              },
            ),
        ]),
      ),
    );
  }

  void _openImage(String url) {
    Navigator.of(context).push(MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black),
        body: Center(child: InteractiveViewer(maxScale: 5, child: NetImg(url, fullRes: true, errorBuilder: (_, __, ___) => const Icon(Icons.broken_image, color: Colors.white38)))),
      ),
    ));
  }

  Widget _bubble(Map<String, dynamic> m, bool mine, double w) {
    final img = Api.absoluteUrl(m['imageUrl'] as String?);
    final text = (m['text'] ?? '').toString();
    if (img != null && text.isEmpty) {
      return GestureDetector(
        onTap: () => _openImage(img),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: w * 0.5, maxHeight: w * 0.7, minWidth: 60, minHeight: 60),
            child: NetImg(img, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox(width: 120, height: 120, child: ColoredBox(color: Pal.surfaceHi, child: Icon(Icons.broken_image, color: Pal.textDim)))),
          ),
        ),
      );
    }
    return Container(
      constraints: BoxConstraints(maxWidth: w * 0.66),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(color: mine ? _mineColor : Pal.surfaceHi, borderRadius: BorderRadius.circular(16)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        if (img != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: GestureDetector(onTap: () => _openImage(img), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: NetImg(img, width: w * 0.5, fit: BoxFit.cover))),
          ),
        Text(text, style: TextStyle(fontSize: 15, height: 1.3, color: mine ? Colors.white : Pal.text)),
      ]),
    );
  }

  Widget _messageRow(int i, double w) {
    final m = _messages[i];
    final mine = m['senderId'] == Session.id;
    // "Görüldü" yalnızca okunan son mesajımın altında gösterilir.
    final seen = mine && m['readAt'] != null && !_messages.skip(i + 1).any((x) => x['senderId'] == Session.id && x['readAt'] != null);
    final avatar = UserAvatar(user: mine ? Session.me.value : widget.peer, radius: 17);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (i == 0 || needsStamp(_messages[i - 1]['createdAt'], m['createdAt'])) TimeStamp(m['createdAt']),
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(
          mainAxisAlignment: mine ? MainAxisAlignment.end : MainAxisAlignment.start,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!mine) ...[
              GestureDetector(onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => UserProfileScreen(userId: _peerId))), child: avatar),
              const SizedBox(width: 8),
            ],
            Flexible(
              child: Column(crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
                GestureDetector(
                  onTap: m['failed'] == true ? () => _retry(m) : null,
                  onLongPress: m['pending'] == true || m['failed'] == true ? null : () => _messageMenu(m),
                  child: Opacity(opacity: m['pending'] == true ? 0.6 : 1, child: _bubble(m, mine, w)),
                ),
                if (m['pending'] == true)
                  const Padding(padding: EdgeInsets.only(top: 3), child: Icon(Icons.schedule, size: 12, color: Pal.textDim)),
                if (m['failed'] == true)
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: GestureDetector(
                      onTap: () => _retry(m),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        const Icon(Icons.error_outline, size: 13, color: Colors.redAccent),
                        const SizedBox(width: 3),
                        Flexible(child: Text(tx('Gönderilemedi · tekrar dene'), style: const TextStyle(fontSize: 11, color: Colors.redAccent))),
                      ]),
                    ),
                  ),
                if (seen) Padding(padding: const EdgeInsets.only(top: 3), child: Text(tx('Görüldü'), style: const TextStyle(fontSize: 11, color: Pal.textDim))),
              ]),
            ),
            if (mine) ...[const SizedBox(width: 8), avatar],
          ],
        ),
      ),
    ]);
  }

  /// Arkadaş değilken yazı kutusunun üstündeki açıklama: ücret, kalan hak ve arkadaşlık isteği düğmesi.
  Widget _strangerBar() {
    final left = _openLeft < 0 ? 0 : _openLeft;
    final request = _access!['request'];
    final text = _access!['closed'] == true
        ? tx('Bu kullanıcı yalnızca arkadaşlarından mesaj alıyor.')
        : left == 0
            ? tx('Mesaj hakkın bitti. Devam etmek için arkadaşlık isteğinin kabul edilmesi gerekiyor.')
            : tx('Arkadaş değilsiniz: mesaj başına {cost} Coin · kalan {left}/{max}', {'cost': fmtNumber(_cost), 'left': left, 'max': _access!['max']});
    return Container(
      width: double.infinity,
      color: const Color(0xFF241B0C),
      padding: const EdgeInsets.fromLTRB(14, 8, 10, 8),
      child: Row(children: [
        const Icon(Icons.lock_outline_rounded, size: 18, color: Pal.cyan),
        const SizedBox(width: 8),
        Expanded(child: Text(text, style: const TextStyle(fontSize: 12.5, height: 1.3, color: Pal.text))),
        const SizedBox(width: 8),
        FilledButton(
          onPressed: request == 'sent' || _requesting ? null : _askFriend,
          style: FilledButton.styleFrom(visualDensity: VisualDensity.compact, padding: const EdgeInsets.symmetric(horizontal: 14), textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
          child: Text(request == 'sent' ? tx('İstek gönderildi') : request == 'received' ? tx('Kabul Et') : tx('Arkadaş ekle')),
        ),
      ]),
    );
  }

  Widget _inputBar(double w) {
    final locked = _stranger && _openLeft <= 0;
    Widget icon(IconData i, String tip, VoidCallback? onTap, {Color color = Pal.text}) => IconButton(
          tooltip: tip,
          onPressed: onTap,
          visualDensity: VisualDensity.compact,
          icon: Icon(i, color: onTap == null ? Pal.textDim : color, size: 27),
        );
    return Container(
      decoration: const BoxDecoration(color: Pal.surface, border: Border(top: BorderSide(color: Color(0x1FFFFFFF), width: 0.8))),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(4, 8, 6, 8),
          child: Row(children: [
            if (!_stranger) icon(Icons.image_outlined, tx('Fotoğraf gönder'), _sending ? null : _sendImage),
            if (_stranger) const SizedBox(width: 8),
            Expanded(
              child: Container(
                padding: const EdgeInsets.only(left: 16, right: 4),
                decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(24)),
                child: Row(children: [
                  Expanded(
                    child: TextField(
                      controller: _ctl,
                      enabled: !locked,
                      minLines: 1,
                      maxLines: 4,
                      maxLength: 1000,
                      onChanged: _onInput,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _send(),
                      decoration: InputDecoration(
                        isDense: true,
                        filled: false,
                        counterText: '',
                        hintText: _stranger && !locked ? tx('Mesaj yaz · {cost} Coin', {'cost': fmtNumber(_cost)}) : tx('Bir şey söyle...'),
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        contentPadding: EdgeInsets.symmetric(vertical: 11),
                      ),
                    ),
                  ),
                  icon(Icons.sentiment_satisfied_alt_outlined, 'Emoji', locked ? null : _emojiSheet),
                ]),
              ),
            ),
            const SizedBox(width: 4),
            icon(Icons.send_rounded, tx('Gönder'), _hasText && !_sending && !locked ? _send : null, color: _mineColor),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ScreenTag(screen: 'chat', userId: widget.peer['id']?.toString(), child: _guardedBuild(context));

  Widget _guardedBuild(BuildContext context) {
    final peer = widget.peer;
    final w = MediaQuery.sizeOf(context).width;
    final nameColor = parseColor(peer['nameColor'] as String?);
    return Scaffold(
      appBar: AppBar(
        centerTitle: true,
        title: Column(mainAxisSize: MainAxisSize.min, children: [
          WipNameText(
            (peer['displayName'] ?? '').toString(),
            level: (peer['wipLevel'] as num?)?.toInt(),
            color: nameColor ?? const Color(0xFFFF4F6E),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
          ),
          if (_peerTyping)
            Text(tx('yazıyor...'), style: TextStyle(fontSize: 11, color: Pal.green, fontStyle: FontStyle.italic))
          else
            PresenceLine(userId: _peerId, fontSize: 11),
        ]),
        actions: [
          // Yakınlık: seviye, görevler ve ilişki daveti (CP / En İyi Arkadaş / Kanka).
          IconButton(
            tooltip: tx('Yakınlık'),
            onPressed: () => showIntimacySheet(context, _peerId),
            icon: const Icon(Icons.favorite, color: Color(0xFFFF6FB5), size: 28),
          ),
          GestureDetector(
            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => UserProfileScreen(userId: _peerId))),
            child: PresenceAvatar(userId: _peerId, dotSize: 10, child: UserAvatar(user: peer, radius: 17)),
          ),
          PopupMenuButton<String>(
            tooltip: tx('Diğer'),
            onSelected: (a) async {
              if (a == 'block') {
                if (await blockUserDialog(context, _peerId, (peer['displayName'] ?? tx('Kullanıcı')).toString()) && context.mounted) Navigator.pop(context);
              }
              if (a == 'report' && _messages.isNotEmpty) {
                final last = _messages.lastWhere((m) => m['senderId'] == _peerId, orElse: () => _messages.last);
                if (context.mounted) reportDialog(context, kind: 'dm', targetUserId: _peerId, messageId: last['id'] as String?);
              }
            },
            itemBuilder: (_) => [
              PopupMenuItem(value: 'report', child: Text(tx('Şikâyet et'))),
              PopupMenuItem(value: 'block', child: Text(tx('Engelle'))),
            ],
          ),
        ],
      ),
      body: Column(children: [
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? LoadError(message: _error!, onRetry: _load)
                  : _messages.isEmpty
                      ? Center(child: Text(tx('Sohbeti başlatmak için bir mesaj yaz.'), style: TextStyle(color: Pal.textDim)))
                      : ListView.builder(
                          controller: _scroll,
                          padding: EdgeInsets.fromLTRB(homeMargin(w), 4, homeMargin(w), 12),
                          itemCount: _messages.length,
                          itemBuilder: (_, i) => _messageRow(i, w),
                        ),
        ),
        if (_stranger && !_loading) _strangerBar(),
        _inputBar(w),
      ]),
    );
  }
}
