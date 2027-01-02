import 'dart:async';
import '../l10n/l10n.dart';
import 'package:flutter/material.dart';
import '../hybrid/sdui/v2/sdui_screen_view.dart';
import '../services/api.dart';
import '../services/inbox_service.dart';
import '../services/push_service.dart';
import '../services/room_dock.dart';
import 'home_screen.dart' show openRoom;
import '../services/session.dart';
import '../services/socket_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/app_webview_modal.dart';
import 'agency_invites_screen.dart';
import 'family_screen.dart';
import 'inbox_screens.dart';
import 'user_screens.dart';

/// Mesajlar → Bildirimler: beğeni, yorum, takipçi, arkadaşlık, aile bildirimi / daveti, arkadaşın oda açması.
class NotificationsPage extends StatefulWidget {
  const NotificationsPage({super.key});

  @override
  State<NotificationsPage> createState() => _NotificationsPageState();
}

class _NotificationsPageState extends State<NotificationsPage> {
  List<Map<String, dynamic>>? _items;
  String? _error;
  StreamSubscription? _sub;

  @override
  void initState() {
    super.initState();
    _load();
    _sub = SocketService.instance.events.listen((e) {
      if (e['type'] == 'notify' && mounted) _load();
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/me/notifications');
      if (!mounted) return;
      // Son 7 gün; en yeni en üstte.
      final list = listOf(r['notifications'])
        ..sort((a, b) => (int.tryParse('${b['id']}') ?? 0).compareTo(int.tryParse('${a['id']}') ?? 0));
      setState(() {
        _items = list;
        _error = null;
      });
      // Okundu işareti BEKLENİR, sonra rozet yenilenir (eskiden sayfa kapanınca rozet okundu işaretinden önce
      // yenilendiği için okunan bildirim rozette kalıyordu).
      await _markSeen();
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _markSeen() async {
    try {
      await Api.post('/api/me/notifications/seen');
    } catch (_) {}
    unawaited(PushService.clearSocial());
    await Inbox.refresh();
  }

  IconData _icon(String kind) => switch (kind) {
        'post_like' => Icons.favorite_rounded,
        'post_comment' => Icons.mode_comment_rounded,
        'follow' => Icons.person_add_alt_1_rounded,
        'friend_request' || 'friend_accept' => Icons.waving_hand_rounded,
        'room_open' => Icons.mic_rounded,
        'family_notice' || 'family_join' || 'family_request' => Icons.groups_rounded,
        'guardian' => Icons.shield_rounded,
        'relation_request' => Icons.favorite_border_rounded,
        'agency_notice' => Icons.campaign_rounded,
        'agency_transfer' => Icons.swap_horiz_rounded,
        'agency_assistant' || 'agency_invite' => Icons.support_agent,
        'team_message' => Icons.verified_rounded,
        'room_cover' => Icons.gif_box_rounded,
        'agency_salary' => Icons.payments_rounded,
        'dealer_credit' => Icons.monetization_on_rounded,
        _ => Icons.notifications_rounded,
      };

  Color _color(String kind) => switch (kind) {
        'post_like' || 'relation_request' => Pal.pink,
        'post_comment' => Pal.cyan,
        'follow' || 'friend_request' || 'friend_accept' || 'room_cover' => Pal.amber,
        'room_open' => Pal.green,
        'family_notice' || 'family_join' || 'family_request' => Pal.purple,
        'agency_notice' || 'agency_assistant' || 'agency_invite' => const Color(0xFF38BDF8),
        'agency_transfer' => const Color(0xFFF472B6),
        'agency_salary' => Pal.green,
        _ => Pal.cyan,
      };

  void _open(Map<String, dynamic> n) {
    final kind = (n['kind'] ?? '').toString();
    final d = mapOf(n['data']) ?? {};
    final roomId = d['roomId']?.toString();
    if (roomId != null) {
      openRoom(context, RoomRequest(roomId: roomId, name: (d['roomName'] ?? tx('Oda')).toString()));
      return;
    }
    Widget? page;
    if (kind == 'friend_request') {
      page = const FriendRequestsScreen();
    } else if (kind.startsWith('family')) {
      page = const FamilyScreen();
    } else if (kind.startsWith('post_')) {
      page = UserProfileScreen(userId: Session.id);
    } else if (kind == 'agency_invite' || (kind == 'agency_assistant' && d['inviteId'] != null)) {
      page = const AgencyInvitesScreen();
    } else if (kind == 'team_message') {
      page = const OfficialChannelScreen(kind: 'team');
    } else if (kind == 'agency_salary') {
      page = hostCenterPage(tab: 'history');
    } else if (kind == 'agency_notice' || kind == 'agency_transfer') {
      // Ajans sahibi / asistan Ajans Merkezi'ni, yayıncı Yayıncı Merkezi'ni açar.
      page = d['transferId'] != null || d['agencyId'] == null ? const _AgencyOrHost() : hostCenterPage();
    } else if (d['userId'] != null) {
      page = UserProfileScreen(userId: d['userId'].toString());
    }
    if (page != null) Navigator.push(context, MaterialPageRoute(builder: (_) => page!));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(backgroundColor: Pal.bg, title: Text(tx('Bildirimler'))),
      // SDUI v2: bu listenin düzeni sunucudan gelebilir (başlık, sıralama, boş durum
      // metni APK çıkmadan değişir). Yayın yoksa, sürüm yetmiyorsa ya da kullanıcı
      // kademeli açılış diliminde değilse AŞAĞIDAKİ yerleşik liste çizilir.
      body: SduiScreenView(screenId: 'inbox', fallback: _builtIn),
    );
  }

  Widget _builtIn(BuildContext context) {
    final items = _items;
    return _error != null && items == null
          ? LoadError(message: _error!, onRetry: _load)
          : items == null
              ? const Center(child: CircularProgressIndicator())
              : items.isEmpty
                  ? Center(child: Text(tx('Son 7 günde bildirimin yok.'), style: TextStyle(color: Pal.textDim)))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        itemCount: items.length + 1,
                        separatorBuilder: (_, i) => i == 0 ? const SizedBox.shrink() : const Divider(height: 1, indent: 72, color: Color(0x1FFFFFFF)),
                        itemBuilder: (_, idx) {
                          if (idx == 0) {
                            return Padding(
                              padding: EdgeInsets.fromLTRB(16, 4, 16, 6),
                              child: Text(tx('Son 7 gün'), style: TextStyle(color: Pal.textDim, fontSize: 12, fontWeight: FontWeight.w600)),
                            );
                          }
                          final n = items[idx - 1];
                          final kind = (n['kind'] ?? '').toString();
                          return ListTile(
                            onTap: () => _open(n),
                            leading: CircleAvatar(
                              radius: 22,
                              backgroundColor: _color(kind).withValues(alpha: 0.18),
                              child: Icon(_icon(kind), color: _color(kind), size: 22),
                            ),
                            title: Text((n['title'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700, color: Pal.text)),
                            subtitle: Text((n['body'] ?? '').toString(), maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Pal.textDim)),
                            trailing: Text(yohoTime(n['createdAt']), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                          );
                        },
                      ),
                    );
  }
}

/// Aile sohbeti: ailenin tüm üyeleri kendi aralarında yazışır.
class FamilyChatPage extends StatefulWidget {
  final String familyId;
  final String familyName;
  const FamilyChatPage({super.key, required this.familyId, required this.familyName});

  @override
  State<FamilyChatPage> createState() => _FamilyChatPageState();
}

class _FamilyChatPageState extends State<FamilyChatPage> {
  final _ctl = TextEditingController();
  final _scroll = ScrollController();
  final List<Map<String, dynamic>> _msgs = [];
  bool _loading = true;
  bool _sending = false;
  String? _error;
  StreamSubscription? _sub;

  String get _base => '/api/families/${widget.familyId}/chat';

  /// Okundu işaretlenir, ardından sekme rozeti yenilenir (sıra önemli: önce işaret, sonra sayım).
  Future<void> _seen() async {
    try {
      await Api.post('$_base/seen');
    } catch (_) {}
    await Inbox.refresh();
  }

  @override
  void initState() {
    super.initState();
    _load();
    _sub = SocketService.instance.events.listen((e) {
      if (e['type'] != 'family_chat' || e['familyId'] != widget.familyId || !mounted) return;
      final m = mapOf(e['message']);
      if (m == null || _msgs.any((x) => x['id'] == m['id'])) return;
      setState(() => _msgs.add(m));
      _toEnd();
      _seen();
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    _ctl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get(_base);
      if (!mounted) return;
      setState(() {
        _msgs
          ..clear()
          ..addAll(listOf(r['messages']));
        _loading = false;
        _error = null;
      });
      _toEnd();
      await _seen();
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = errorText(e);
        });
      }
    }
  }

  void _toEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _send() async {
    final text = _ctl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    final r = await guard(context, () => Api.post(_base, {'text': text}));
    if (!mounted) return;
    setState(() => _sending = false);
    final m = mapOf(r?['message']);
    if (m != null) {
      _ctl.clear();
      if (!_msgs.any((x) => x['id'] == m['id'])) setState(() => _msgs.add(m));
      _toEnd();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Pal.bg,
      appBar: AppBar(
        backgroundColor: Pal.bg,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(widget.familyName, style: const TextStyle(fontWeight: FontWeight.w700)),
          Text(tx('Aile sohbeti'), style: TextStyle(fontSize: 12, color: Pal.textDim)),
        ]),
      ),
      body: Column(children: [
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? LoadError(message: _error!, onRetry: _load)
                  : _msgs.isEmpty
                      ? Center(child: Text(tx('Aile sohbetine ilk mesajı sen yaz!'), style: TextStyle(color: Pal.textDim)))
                      : ListView.builder(
                          controller: _scroll,
                          padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
                          itemCount: _msgs.length,
                          itemBuilder: (_, i) {
                            final m = _msgs[i];
                            final u = mapOf(m['user']);
                            final mine = u?['id'] == Session.id;
                            final stamp = i == 0 || needsStamp(_msgs[i - 1]['createdAt'], m['createdAt']);
                            return Column(children: [
                              if (stamp) TimeStamp(m['createdAt']),
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: 4),
                                child: Row(
                                  mainAxisAlignment: mine ? MainAxisAlignment.end : MainAxisAlignment.start,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    if (!mine) ...[
                                      GestureDetector(
                                        onTap: () {
                                          final id = u?['id']?.toString();
                                          if (id != null && u?['isHidden'] != true) {
                                            Navigator.push(context, MaterialPageRoute(builder: (_) => UserProfileScreen(userId: id)));
                                          }
                                        },
                                        child: UserAvatar(user: u, radius: 18),
                                      ),
                                      const SizedBox(width: 8),
                                    ],
                                    Flexible(
                                      child: Column(crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
                                        if (!mine) Padding(padding: const EdgeInsets.only(bottom: 3), child: UserName(user: u, style: const TextStyle(fontSize: 12.5))),
                                        Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                                          decoration: BoxDecoration(
                                            color: mine ? null : Pal.surfaceHi,
                                            gradient: mine ? const LinearGradient(colors: kGoldDeep) : null,
                                            borderRadius: BorderRadius.circular(16),
                                          ),
                                          child: Text((m['text'] ?? '').toString(), style: const TextStyle(color: Colors.white, fontSize: 15)),
                                        ),
                                      ]),
                                    ),
                                  ],
                                ),
                              ),
                            ]);
                          },
                        ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _ctl,
                  maxLength: 500,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  style: const TextStyle(color: Pal.text),
                  decoration: InputDecoration(
                    counterText: '',
                    hintText: tx('Ailene yaz...'),
                    filled: true,
                    fillColor: Pal.surface,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide.none),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded)),
            ]),
          ),
        ),
      ]),
    );
  }
}


/// Ajans sahibi / asistan için Ajans Merkezi, diğerleri için Yayıncı Merkezi (ikisi de sunucudan).
class _AgencyOrHost extends StatelessWidget {
  const _AgencyOrHost();

  @override
  Widget build(BuildContext context) {
    return AsyncBody<Map<String, dynamic>>(
      load: () => Api.get('/api/agency-center/me'),
      shell: (context, child) => Scaffold(appBar: AppBar(), body: child),
      builder: (context, me, reload) {
        final owned = mapOf(me['owned']);
        if ((owned != null && owned['status'] == 'active') || mapOf(me['assistant']) != null) return agencyCenterPage();
        return hostCenterPage();
      },
    );
  }
}
