import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/screen_guard.dart';
import '../services/api.dart';
import '../services/follow_state.dart';
import '../services/session.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/image_pick.dart';
import '../widgets/level_badge.dart';
import 'user_screens.dart';

String timeAgo(dynamic iso) {
  final t = DateTime.tryParse('$iso')?.toLocal();
  if (t == null) return '';
  final d = DateTime.now().difference(t);
  if (d.inMinutes < 1) return tx('az önce');
  if (d.inMinutes < 60) return tx('{v1} dk önce', {'v1': d.inMinutes});
  if (d.inHours < 24) return tx('{v1} sa. önce', {'v1': d.inHours});
  if (d.inDays < 7) return tx('{v1} gün önce', {'v1': d.inDays});
  return '${t.day.toString().padLeft(2, '0')}.${t.month.toString().padLeft(2, '0')}.${t.year}';
}

/// Keşfet sekmesi: "Takip Edilen | Genel" gönderi akışı ve gönderi paylaşma.
class FeedScreen extends StatefulWidget {
  const FeedScreen({super.key});

  @override
  State<FeedScreen> createState() => _FeedScreenState();
}

class _FeedScreenState extends State<FeedScreen> {
  bool _following = false;
  int _version = 0;

  Future<void> _compose() async {
    final ok = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const ComposePostScreen()));
    if (ok == true && mounted) setState(() => _version++);
  }

  Widget _seg(String label, bool sel, VoidCallback onTap) => Expanded(
        child: GestureDetector(
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 9),
            decoration: BoxDecoration(color: sel ? Pal.cyan : Colors.transparent, borderRadius: BorderRadius.circular(20)),
            child: Center(child: FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1, style: TextStyle(fontWeight: FontWeight.w800, color: sel ? Pal.onBright : Pal.textDim)))),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => ScreenTag(screen: 'feed', child: _guardedBuild(context));

  Widget _guardedBuild(BuildContext context) {
    return Scaffold(
      floatingActionButton: FloatingActionButton(onPressed: _compose, tooltip: tx('Paylaş'), child: const Icon(Icons.add_a_photo)),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(children: [
            Expanded(child: Text(tx('Akış'), style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Pal.text))),
            Container(
              width: 220,
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(24), border: Border.all(color: Pal.outline)),
              child: Row(children: [
                _seg(tx('Takip Edilen'), _following, () => setState(() => _following = true)),
                _seg(tx('Genel'), !_following, () => setState(() => _following = false)),
              ]),
            ),
          ]),
        ),
        Expanded(child: FeedList(key: ValueKey('$_following-$_version'), scope: _following ? 'following' : 'all')),
      ]),
    );
  }
}

/// Sayfalı gönderi listesi. [userId] verilirse yalnızca o kullanıcının gönderileri gösterilir.
class FeedList extends StatefulWidget {
  final String scope;
  final String? userId;
  final bool shrink;
  const FeedList({super.key, this.scope = 'all', this.userId, this.shrink = false});

  @override
  State<FeedList> createState() => _FeedListState();
}

class _FeedListState extends State<FeedList> {
  final List<Map<String, dynamic>> _posts = [];
  bool _loading = true;
  bool _more = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    followChange.addListener(_onFollowChange);
    _load(reset: true);
  }

  void _onFollowChange() {
    final c = followChange.value;
    if (!mounted || c == null) return;
    setState(() {
      for (final post in _posts) {
        if (mapOf(post['user'])?['id'] == c.userId) post['following'] = c.following;
      }
    });
  }

  // Profil sayfasındaki liste ([FeedList.shrink]) kendi kaymaz; bütün satırları (sondaki "yükleniyor" dahil) hemen
  // çizilir. Sonraki sayfa çizimden istenirse kişinin BÜTÜN gönderileri ve fotoğrafları art arda iner. Bu yüzden
  // sonraki sayfa, sayfanın kendisi sona yaklaşınca istenir.
  ScrollPosition? _outer;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!widget.shrink) return;
    final p = Scrollable.maybeOf(context)?.position;
    if (identical(p, _outer)) return;
    _outer?.removeListener(_nearEnd);
    _outer = p?..addListener(_nearEnd);
  }

  void _nearEnd() {
    final p = _outer;
    if (!mounted || !_more || _busy || _error != null || p == null || !p.hasContentDimensions) return;
    if (p.extentAfter < 600) _load();
  }

  @override
  void dispose() {
    followChange.removeListener(_onFollowChange);
    _outer?.removeListener(_nearEnd);
    super.dispose();
  }

  Future<void> _load({bool reset = false}) async {
    if (_busy) return;
    _busy = true;
    try {
      final before = reset || _posts.isEmpty ? null : _posts.last['createdAt'].toString();
      final r = await Api.get('/api/posts', query: {'scope': widget.scope, if (widget.userId != null) 'userId': widget.userId!, if (before != null) 'before': before});
      if (!mounted) return;
      setState(() {
        if (reset) _posts.clear();
        _posts.addAll(listOf(r['posts']));
        _more = r['hasMore'] == true;
        _error = null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = errorText(e);
        _loading = false;
      });
    } finally {
      _busy = false;
      // Gelen sayfa kısaysa ve hâlâ sondaysak kaydırmayı beklemeden sürer.
      if (widget.shrink) WidgetsBinding.instance.addPostFrameCallback((_) => _nearEnd());
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator()));
    if (_error != null && _posts.isEmpty) return LoadError(message: _error!, onRetry: () => _load(reset: true));
    if (_posts.isEmpty) {
      return RefreshIndicator(
        onRefresh: () => _load(reset: true),
        child: ListView(shrinkWrap: widget.shrink, physics: widget.shrink ? const NeverScrollableScrollPhysics() : null, children: [
          const SizedBox(height: 80),
          Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(widget.scope == 'following' ? tx('Takip ettiklerinin henüz gönderisi yok.') : tx('Henüz gönderi yok. İlk paylaşımı sen yap!'), textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim)))),
        ]),
      );
    }
    return RefreshIndicator(
      onRefresh: () => _load(reset: true),
      child: ListView.builder(
        shrinkWrap: widget.shrink,
        physics: widget.shrink ? const NeverScrollableScrollPhysics() : const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(bottom: 96),
        itemCount: _posts.length + (_more ? 1 : 0),
        itemBuilder: (_, i) {
          if (i == _posts.length) {
            // Sonraki sayfa yüklenemediyse sonsuz istek döngüsüne girmesin; kullanıcı tekrar denesin.
            if (_error != null) {
              return Padding(
                padding: const EdgeInsets.all(12),
                child: Center(child: TextButton.icon(onPressed: () => setState(() { _error = null; _load(); }), icon: const Icon(Icons.refresh), label: Text(tx('Yüklenemedi, tekrar dene')))),
              );
            }
            if (!widget.shrink) _load();
            return const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()));
          }
          final id = _posts[i]['id'];
          return PostCard(
            key: ValueKey(id),
            post: _posts[i],
            // Silme isteği sürerken liste yenilenmiş olabilir: sıra numarasıyla değil kimlikle kaldır.
            onDeleted: () {
              if (mounted) setState(() => _posts.removeWhere((p) => p['id'] == id)); // sayfadan çıkılmış olabilir
            },
          );
        },
      ),
    );
  }
}

class PostCard extends StatefulWidget {
  final Map<String, dynamic> post;
  final VoidCallback onDeleted;
  const PostCard({super.key, required this.post, required this.onDeleted});

  @override
  State<PostCard> createState() => _PostCardState();
}

class _PostCardState extends State<PostCard> {
  // Beğeni, takip ve sayılar gönderinin kendisinde durur: kart listeden kayıp geri gelince (yeniden kurulur) ya da liste
  // yenilenince son hâli görünür. Eskiden kartta kopyası tutuluyordu; kaydırıp dönünce beğeni silinmiş gibi duruyordu.
  bool get _liked => widget.post['liked'] == true;
  int get _likes => (widget.post['likeCount'] as num?)?.toInt() ?? 0;
  int get _comments => (widget.post['commentCount'] as num?)?.toInt() ?? 0;
  bool get _following => widget.post['following'] == true;

  Map<String, dynamic>? get _user => mapOf(widget.post['user']);

  void _redraw() {
    if (mounted) setState(() {});
  }

  Future<void> _like() async {
    final post = widget.post;
    final was = _liked;
    void put(bool liked, int likes) {
      post['liked'] = liked;
      post['likeCount'] = likes;
      _redraw();
    }

    put(!was, _likes + (was ? -1 : 1));
    try {
      final r = was ? await Api.delete('/api/posts/${post['id']}/like') : await Api.post('/api/posts/${post['id']}/like');
      put(!was, (r['likeCount'] as num).toInt());
    } catch (e) {
      put(was, ((post['likeCount'] as num?)?.toInt() ?? 0) + (was ? 1 : -1));
      if (mounted) toast(context, errorText(e), error: true);
    }
  }

  Future<void> _follow() async {
    final post = widget.post;
    final id = _user?['id'];
    final r = await guard<bool>(context, () async {
      await Api.post('/api/users/$id/follow');
      return true;
    });
    if (r != true) return;
    post['following'] = true;
    _redraw();
    if (id is String) followChange.value = (userId: id, following: true);
  }

  Future<void> _delete() async {
    if (!await confirm(context, tx('Bu gönderi silinsin mi?'), action: tx('Sil'))) return;
    if (!mounted) return;
    final r = await guard(context, () => Api.delete('/api/posts/${widget.post['id']}'));
    if (r != null) widget.onDeleted();
  }

  Future<void> _openComments() async {
    final post = widget.post;
    final added = await showModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      builder: (_) => CommentsSheet(postId: widget.post['id'].toString()),
    );
    if (added == null) return;
    post['commentCount'] = ((post['commentCount'] as num?)?.toInt() ?? 0) + added;
    _redraw();
  }

  /// Görsele dokununca tam ekran (yakınlaştırılabilir) açılır.
  void _viewImage(String url) {
    showDialog<void>(
      context: context,
      barrierColor: Colors.black,
      builder: (c) => GestureDetector(
        onTap: () => Navigator.pop(c),
        child: InteractiveViewer(
          minScale: 1,
          maxScale: 4,
          child: Center(child: NetImg(url, fit: BoxFit.contain, errorBuilder: (_, __, ___) => const Icon(Icons.broken_image, color: Colors.white54))),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final u = _user;
    final img = Api.absoluteUrl(widget.post['imageUrl'] as String?);
    final text = (widget.post['text'] ?? '').toString();
    final mine = widget.post['mine'] == true;
    final staff = Session.isStaff;
    final gift = (u?['giftLevel'] as num?)?.toInt() ?? 1;
    void openProfile() {
      // Gizli kullanıcının profili açılmaz.
      if (u == null || u['isHidden'] == true) return;
      Navigator.push(context, MaterialPageRoute(builder: (_) => UserProfileScreen(userId: u['id'] as String)));
    }

    // Düzen: solda fotoğraf; sağda ad + rozetler, yazı, küçük görsel (ekranı kaplamaz), zaman ve düğmeler.
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 12, 8, 4),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Pal.outline, width: 0.5))),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        GestureDetector(onTap: openProfile, child: UserAvatar(user: u, radius: 21)),
        const SizedBox(width: 10),
        Expanded(
          child: LayoutBuilder(builder: (context, box) {
            final imgW = (box.maxWidth * 0.62).clamp(120.0, 260.0).toDouble();
            return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: GestureDetector(
                    onTap: openProfile,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      WipNameText(
                        (u?['displayName'] ?? '').toString(),
                        level: (u?['wipLevel'] as num?)?.toInt(),
                        color: parseColor(u?['nameColor'] as String?),
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                      ),
                      const SizedBox(height: 3),
                      Wrap(spacing: 4, runSpacing: 3, crossAxisAlignment: WrapCrossAlignment.center, children: [
                        if (wipLevelOf(u?['wipBadge'] ?? u?['wipLevel']) != null)
                          WipChip(level: u?['wipBadge'] ?? u?['wipLevel'], colorHex: u?['nameColor'] as String?, height: 16),
                        // Gizli kullanıcıda seviye gösterilmez.
                        if (u?['isHidden'] != true) LevelPill(level: u?['coinLevel'] ?? 1, send: true, height: 16),
                        if (gift > 1 && u?['isHidden'] != true) LevelPill(level: gift, send: false, height: 16),
                      ]),
                    ]),
                  ),
                ),
                if (!mine && u?['isHidden'] != true)
                  Padding(
                    padding: const EdgeInsets.only(left: 6, right: 4),
                    child: Material(
                      color: _following ? Pal.surface : const Color(0x2622C55E),
                      borderRadius: BorderRadius.circular(18),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(18),
                        // Takibi bırakmak profilden yapılır: akışta yanlışlıkla dokunmayla bırakılmasın.
                        onTap: _following ? null : _follow,
                        child: Padding(
                          padding: EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Icon(_following ? Icons.check : Icons.add, size: 16, color: _following ? Pal.textDim : const Color(0xFF22C55E)),
                            SizedBox(width: 2),
                            Text(_following ? tx('Takip ediliyor') : tx('Takip et'), style: TextStyle(color: _following ? Pal.textDim : const Color(0xFF22C55E), fontWeight: FontWeight.w700, fontSize: 13.5)),
                          ]),
                        ),
                      ),
                    ),
                  ),
              ]),
              if (text.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(text, style: const TextStyle(fontSize: 14.5, height: 1.35))),
              if (img != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: GestureDetector(
                    onTap: () => _viewImage(img),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: NetImg(
                        img,
                        width: imgW,
                        height: imgW * 4 / 3,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => SizedBox(width: imgW, height: 100, child: const Center(child: Icon(Icons.broken_image, color: Pal.textDim))),
                      ),
                    ),
                  ),
                ),
              Padding(padding: const EdgeInsets.only(top: 8), child: Text(timeAgo(widget.post['createdAt']), style: const TextStyle(color: Pal.textDim, fontSize: 12))),
              Row(children: [
                TextButton.icon(
                  onPressed: _like,
                  style: TextButton.styleFrom(foregroundColor: _liked ? Pal.pink : Pal.textDim, padding: const EdgeInsets.symmetric(horizontal: 6), minimumSize: const Size(0, 36)),
                  icon: Icon(_liked ? Icons.favorite : Icons.favorite_border, size: 19),
                  label: Text('$_likes'),
                ),
                const SizedBox(width: 10),
                TextButton.icon(
                  onPressed: _openComments,
                  style: TextButton.styleFrom(foregroundColor: Pal.textDim, padding: const EdgeInsets.symmetric(horizontal: 6), minimumSize: const Size(0, 36)),
                  icon: const Icon(Icons.mode_comment_outlined, size: 19),
                  label: Text('$_comments'),
                ),
                const Spacer(),
                if (mine || staff) IconButton(tooltip: tx('Sil'), visualDensity: VisualDensity.compact, icon: const Icon(Icons.delete_outline, color: Pal.textDim, size: 20), onPressed: _delete),
              ]),
            ]);
          }),
        ),
      ]),
    );
  }
}

class CommentsSheet extends StatefulWidget {
  final String postId;
  const CommentsSheet({super.key, required this.postId});

  @override
  State<CommentsSheet> createState() => _CommentsSheetState();
}

class _CommentsSheetState extends State<CommentsSheet> {
  List<Map<String, dynamic>> _items = [];
  final _ctl = TextEditingController();
  bool _loading = true;
  bool _sending = false;
  int _added = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _ctl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/api/posts/${widget.postId}/comments');
      if (!mounted) return;
      setState(() {
        _items = listOf(r['comments']);
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = errorText(e);
        _loading = false;
      });
    }
  }

  Future<void> _send() async {
    final t = _ctl.text.trim();
    if (t.isEmpty || _sending) return;
    setState(() => _sending = true);
    final r = await guard(context, () => Api.post('/api/posts/${widget.postId}/comments', {'text': t}));
    if (!mounted) return;
    setState(() => _sending = false);
    if (r != null) {
      _ctl.clear();
      _added++;
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final h = MediaQuery.sizeOf(context).height;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.pop(context, _added);
      },
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: SizedBox(
          height: h * 0.7,
          child: Column(children: [
            const SizedBox(height: 12),
            Text(tx('Yorumlar'), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
            const Divider(),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? LoadError(message: _error!, onRetry: _load)
                      : _items.isEmpty
                          ? Center(child: Text(tx('İlk yorumu sen yaz.'), style: TextStyle(color: Pal.textDim)))
                          : ListView(children: [
                              for (final c in _items)
                                ListTile(
                                  leading: UserAvatar(user: mapOf(c['user']), radius: 18),
                                  title: UserName(user: mapOf(c['user']), style: const TextStyle(fontWeight: FontWeight.w700)),
                                  subtitle: Text('${c['text']}'),
                                  trailing: Text(timeAgo(c['createdAt']), style: const TextStyle(color: Pal.textDim, fontSize: 11)),
                                ),
                            ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 8, 12),
              child: Row(children: [
                Expanded(child: TextField(controller: _ctl, maxLength: 300, buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null, decoration: InputDecoration(hintText: tx('Yorum yaz…'), isDense: true), onSubmitted: (_) => _send())),
                IconButton(onPressed: _sending ? null : _send, icon: const Icon(Icons.send, color: Pal.cyan)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class ComposePostScreen extends StatefulWidget {
  const ComposePostScreen({super.key});

  @override
  State<ComposePostScreen> createState() => _ComposePostScreenState();
}

class _ComposePostScreenState extends State<ComposePostScreen> {
  final _text = TextEditingController();
  PickedImage? _image;
  bool _busy = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final p = await pickImage(context);
    if (p != null && mounted) setState(() => _image = p);
  }

  Future<void> _publish() async {
    final t = _text.text.trim();
    if (t.isEmpty && _image == null) return toast(context, tx('Bir metin yazın veya görsel ekleyin.'), error: true);
    setState(() => _busy = true);
    final ok = await guard<bool>(context, () async {
      String? url;
      if (_image != null) url = (await Api.putBytes('/api/posts/image', _image!.bytes, _image!.mime))['url'] as String?;
      await Api.post('/api/posts', {'text': t, if (url != null) 'imageUrl': url});
      return true;
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok == true) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(tx('Yeni gönderi')),
        actions: [TextButton(onPressed: _busy ? null : _publish, child: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tx('Paylaş'), style: TextStyle(fontWeight: FontWeight.w800)))],
      ),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _text, maxLines: 6, maxLength: 1000, decoration: InputDecoration(hintText: tx('Ne düşünüyorsun?'))),
        const SizedBox(height: 12),
        if (_image != null)
          Stack(children: [
            ClipRRect(borderRadius: BorderRadius.circular(14), child: Image.memory(_image!.bytes, width: double.infinity, fit: BoxFit.cover)),
            Positioned(top: 6, right: 6, child: IconButton.filled(onPressed: () => setState(() => _image = null), icon: const Icon(Icons.close))),
          ])
        else
          OutlinedButton.icon(onPressed: _pick, icon: const Icon(Icons.photo_library_outlined), label: Text(tx('Görsel ekle'))),
      ]),
    );
  }
}
