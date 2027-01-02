part of '../room_screen.dart';

/// Üye kartı ve yönetim işlemleri: rol, susturma, şikâyet, yetkili yaptırımları.
extension _RoomMembers on _RoomScreenState {
  /// Koltuktaki ya da üye listesindeki kişiye dokununca açılan profil kartı.
  void _memberSheet(Map<String, dynamic> m) {
    final userId = m['userId'].toString();
    final user = mapOf(m['user']);
    final name = (user?['displayName'] ?? '').toString();
    final isSelf = userId == Session.id;
    final role = (m['role'] ?? 'user').toString();
    final seat = (m['seatIndex'] as num?)?.toInt();
    // Yetkiler: kendi rolüm hedefin rolünden yüksek olmalı (oda sahibine dokunulamaz).
    final canMod = !isSelf && _canModerate(role);
    final canRole = !isSelf && (_myRole == 'owner' || _myRole == 'cohost') && role != 'owner' && (_myRole == 'owner' || role != 'cohost');
    // Gizli kullanıcı (Yoho gizemli kişi): profili, ilişkileri, seviyesi gösterilmez; dokununca profil açılmaz.
    // Hediye, etiketleme, şikâyet ve oda yönetimi çalışır.
    final secret = !isSelf && user?['isHidden'] == true;
    Future<Map<String, dynamic>?> load(String path) => Api.get(path).then<Map<String, dynamic>?>((r) => r).catchError((_) => null);
    final info = secret ? null : Future.wait([load('/api/users/$userId'), load('/api/users/$userId/card'), load('/api/cp/wall/$userId')]);
    bool? followed; // düğmeye basınca değişir; o ana kadar profildeki değer geçerlidir
    var followBusy = false; // çift dokunuş iki istek gönderip düğmeyi yanlış yazıda bırakıyordu
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheet) {
        void run(VoidCallback f) {
          Navigator.pop(sheet);
          f();
        }

        void open(String id) => run(() => Navigator.push(context, MaterialPageRoute(builder: (_) => UserProfileScreen(userId: id))));
        CardAction act(IconData icon, String label, VoidCallback onTap, {Color color = Pal.amber}) => (icon: icon, label: label, onTap: onTap, color: color);

        return StatefulBuilder(
          builder: (_, setS) => FutureBuilder(
            future: info,
            builder: (_, snap) {
              final profile = mapOf(snap.data?[0]?['profile']);
              final wall = snap.data?[2];
              final following = followed ?? profile?['isFollowing'] == true;
              Future<void> follow() async {
                if (followBusy) return;
                followBusy = true;
                final path = '/api/users/$userId/follow';
                final ok = await guard<bool>(context, () async {
                  await (following ? Api.delete(path) : Api.post(path));
                  return true;
                });
                followBusy = false;
                if (ok == true) followChange.value = (userId: userId, following: !following);
                if (ok == true && sheet.mounted) setS(() => followed = !following); // kart kapanmış olabilir
              }

              return MemberCard(
                user: user,
                profile: profile,
                medals: listOf(snap.data?[1]?['medals']),
                cp: mapOf(mapOf(wall?['cp'])?['user']),
                relations: [
                  for (final kind in const ['friend', 'kanka'])
                    for (final it in listOf(mapOf(wall?[kind])?['items']))
                      if (mapOf(it['user']) case final u?) (kind, u),
                ],
                loading: info != null && snap.connectionState != ConnectionState.done,
                secret: secret,
                role: role == 'user' ? null : _roleLabels[role] ?? role,
                seat: seat,
                onOpen: secret ? null : () => open(userId),
                onUser: (u) {
                  final id = u['id']?.toString();
                  if (id != null && u['isHidden'] != true) open(id);
                },
                onReport: isSelf ? null : () => run(() => _reportMenu(userId, name.isEmpty ? tx('Kullanıcı') : name, canMod)),
                onClose: () => Navigator.pop(sheet),
                // Yönetim düğmeleri: yalnızca yetkili olana görünür.
                manage: [
                  if (canRole) act(Icons.manage_accounts, tx('Yönetici'), () => run(() => _roleChoice(userId, role))),
                  if (canMod)
                    if (seat == null)
                      act(Icons.mic, tx('Mic Aç'), () => run(() => _moderate(userId, 'mic-invite', body: {})))
                    else if (_mutedSeats.contains(seat))
                      act(Icons.mic, tx('Sesi Aç'), () => run(() => _muteSeat(seat, false)))
                    else
                      act(Icons.mic_off, tx('Sustur'), () => run(() => _muteSeat(seat, true)), color: Colors.white70),
                  if (canMod) act(Icons.comments_disabled, tx('Sohbet'), () => run(() => _muteChoice(userId))),
                  if (canMod && seat != null)
                    act(Icons.event_seat, tx('Koltuk'), () => run(() {
                      _moderate(userId, 'mic-off');
                      _lockSeat(seat, true);
                    })),
                  if (canMod)
                    act(Icons.exit_to_app, tx('Odadan At'), () async {
                      Navigator.pop(sheet);
                      final ask = tx('{displayName} odadan atılsın mı?', {'displayName': name.isEmpty ? tx('Kullanıcı') : name});
                      if (await confirm(context, ask, action: tx('At'))) _moderate(userId, 'kick');
                    }),
                ],
                actions: [
                  act(Icons.alternate_email, tx('Etiketle'), () {
                    Navigator.pop(sheet);
                    if (_chatOpen) {
                      _chatCtl.text = '${_chatCtl.text}@$name ';
                      _chatCtl.selection = TextSelection.collapsed(offset: _chatCtl.text.length);
                    }
                    _openInput();
                  }),
                  act(Icons.card_giftcard, tx('Hediye Gönder'), () => run(() => _openGifts(userId))),
                  if (isSelf)
                    act(Icons.person, tx('Profilim'), () => open(userId))
                  else if (!secret)
                    act(following ? Icons.check : Icons.add, following ? tx('Takipte') : tx('Takip Et'), follow),
                  // Koltuktaki kişinin sesini yalnız bende kapatır (karşı taraf bilmez).
                  if (!isSelf && seat != null)
                    _localMuted.contains(userId)
                        ? act(Icons.volume_up, tx('Bende sesi aç'), () => run(() => _toggleLocalMute(userId)))
                        : act(Icons.volume_off, tx('Bende sustur'), () => run(() => _toggleLocalMute(userId))),
                ],
              );
            },
          ),
        );
      },
    );
  }

  void _roleChoice(String userId, String role) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (role != 'moderator') ListTile(leading: const Icon(Icons.shield), title: Text(tx('Moderatör yap')), onTap: () { Navigator.pop(c); _moderate(userId, 'role', body: {'role': 'moderator'}); }),
          if (_myRole == 'owner' && role != 'cohost') ListTile(leading: const Icon(Icons.stars), title: Text(tx('Yardımcı sahip yap')), onTap: () { Navigator.pop(c); _moderate(userId, 'role', body: {'role': 'cohost'}); }),
          if (role != 'user') ListTile(leading: const Icon(Icons.remove_moderator), title: Text(tx('Yetkiyi al')), onTap: () { Navigator.pop(c); _moderate(userId, 'role', body: {'role': 'user'}); }),
        ]),
      ),
    );
  }

  void _muteChoice(String userId) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          for (final mins in const [10, 60, 1440])
            ListTile(
              leading: const Icon(Icons.comments_disabled),
              title: Text(tx('Sohbette sustur ({t})', {'t': mins == 1440 ? tx('1 gün') : (mins == 60 ? tx('1 saat') : tx('{n} dk', {'n': mins}))})),
              onTap: () { Navigator.pop(c); _moderate(userId, 'chat-mute', body: {'minutes': mins}); },
            ),
          ListTile(leading: const Icon(Icons.chat), title: Text(tx('Susturmayı kaldır')), onTap: () { Navigator.pop(c); _moderate(userId, 'chat-mute', body: {'minutes': 0}); }),
        ]),
      ),
    );
  }

  void _reportMenu(String userId, String name, bool canRoomBlock) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.flag_outlined), title: Text(tx('Şikâyet et')), onTap: () { Navigator.pop(c); reportDialog(context, kind: 'user', targetUserId: userId, roomId: widget.roomId); }),
          ListTile(leading: const Icon(Icons.person_off_outlined), title: Text(tx('Kullanıcıyı engelle')), onTap: () { Navigator.pop(c); blockUserDialog(context, userId, name); }),
          if (canRoomBlock) ...[
            ListTile(
              leading: const Icon(Icons.block, color: Colors.orangeAccent),
              title: Text(tx('Odadan banla')),
              subtitle: Text(tx('Bu odaya bir daha giremez')),
              onTap: () async {
                Navigator.pop(c);
                if (await confirm(context, tx('{name} bu odadan banlansın mı?', {'name': name}), action: tx('Banla'), destructive: true)) _moderate(userId, 'block');
              },
            ),
            ListTile(
              leading: const Icon(Icons.exit_to_app),
              title: Text(tx('Odadan at')),
              subtitle: Text(tx('24 saat bu odaya giremez')),
              onTap: () async {
                Navigator.pop(c);
                if (await confirm(context, tx('{name} odadan atılsın mı? 24 saat bu odaya giremez.', {'name': name}), action: tx('At'))) _moderate(userId, 'kick');
              },
            ),
            ListTile(leading: const Icon(Icons.comments_disabled), title: Text(tx('Sohbette sustur')), onTap: () { Navigator.pop(c); _muteChoice(userId); }),
          ],
          // Uygulama yöneticisi / yardımcı admin kısayolları (yetkiyi sunucu ayrıca denetler).
          if (Session.isStaff) ...[
            const Divider(height: 1),
            Padding(
              padding: EdgeInsets.fromLTRB(16, 10, 16, 2),
              child: Align(alignment: Alignment.centerLeft, child: Text(tx('Yönetici kısayolları'), style: TextStyle(color: Colors.redAccent, fontWeight: FontWeight.w800, fontSize: 13))),
            ),
            ListTile(
              leading: const Icon(Icons.gavel, color: Colors.redAccent),
              title: Text(tx('Kullanıcıyı banla'), style: TextStyle(color: Colors.redAccent, fontWeight: FontWeight.w700)),
              onTap: () { Navigator.pop(c); _staffBan(userId, name); },
            ),
            if (Session.isAdmin)
              ListTile(
                leading: const Icon(Icons.speaker_notes_off_outlined),
                title: Text(tx('Uygulamada sohbet yasağı')),
                onTap: () { Navigator.pop(c); _staffChatBan(userId, name); },
              ),
            ListTile(
              leading: const Icon(Icons.drive_file_rename_outline),
              title: Text(tx('Adını değiştir')),
              onTap: () { Navigator.pop(c); _staffRename(userId, name); },
            ),
            ListTile(
              leading: const Icon(Icons.no_photography_outlined),
              title: Text(tx('Profil fotoğrafını kaldır')),
              onTap: () { Navigator.pop(c); _staffRemoveAvatar(userId, name); },
            ),
          ],
        ]),
        ),
      ),
    );
  }

  /// Yönetici kısayolu: süre seçilir, neden (isteğe bağlı) yazılır, onaylanınca hesap banlanır.
  Future<void> _staffBan(String userId, String name) async {
    final options = <(String, int?)>[(tx('1 saat'), 1), (tx('1 gün'), 24), (tx('7 gün'), 168), (tx('30 gün'), 720), (tx('Süresiz'), null)];
    final picked = await showModalBottomSheet<(String, int?)>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(tx('{name} · ban süresi', {'name': name}), style: const TextStyle(fontWeight: FontWeight.w800))),
          for (final o in options)
            ListTile(leading: Icon(o.$2 == null ? Icons.block : Icons.timer_outlined, color: Colors.redAccent), title: Text(o.$1), onTap: () => Navigator.pop(c, o)),
        ]),
      ),
    );
    if (picked == null || !mounted) return;
    final reasonField = tx('Neden');
    final f = await formDialog(context, tx('Ban nedeni (isteğe bağlı)'), [reasonField]);
    if (f == null || !mounted) return;
    if (!await confirm(context, tx('{name} {v1} banlansın mı? Tüm oturumları kapanır ve odalardan çıkarılır.', {'name': name, 'v1': picked.$2 == null ? tx('süresiz') : picked.$1}), action: tx('Banla'), destructive: true)) return;
    if (!mounted) return;
    final r = await guard(context, () => Api.post('/api/admin/users/$userId/ban', {if (picked.$2 != null) 'hours': picked.$2, 'reason': (f[reasonField] ?? '').trim()}));
    if (r != null && mounted) toast(context, tx('{name} banlandı ({v1}).', {'name': name, 'v1': picked.$1}));
  }

  Future<void> _staffChatBan(String userId, String name) async {
    final options = <(String, int)>[(tx('1 saat'), 60), (tx('1 gün'), 1440), (tx('7 gün'), 10080), (tx('Yasağı kaldır'), 0)];
    final picked = await showModalBottomSheet<(String, int)>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(tx('{name} · sohbet yasağı', {'name': name}), style: const TextStyle(fontWeight: FontWeight.w800))),
          for (final o in options)
            ListTile(leading: Icon(o.$2 == 0 ? Icons.chat : Icons.speaker_notes_off_outlined), title: Text(o.$1), onTap: () => Navigator.pop(c, o)),
        ]),
      ),
    );
    if (picked == null || !mounted) return;
    final r = await guard(context, () => Api.post('/api/admin/users/$userId/chat-restriction', {'minutes': picked.$2}));
    if (r != null && mounted) toast(context, picked.$2 == 0 ? tx('Sohbet yasağı kaldırıldı.') : tx('{name} {t} sohbet edemeyecek.', {'name': name, 't': picked.$1}));
  }

  Future<void> _staffRename(String userId, String name) async {
    final nameField = tx('Yeni ad');
    final f = await formDialog(context, tx('Görünen adı değiştir'), [nameField], initial: {nameField: name});
    if (f == null || !mounted) return;
    final r = await guard(context, () => Api.post('/api/admin/users/$userId/display-name', {'displayName': (f[nameField] ?? '').trim()}));
    if (r != null && mounted) toast(context, tx('Ad değiştirildi.'));
  }

  Future<void> _staffRemoveAvatar(String userId, String name) async {
    if (!await confirm(context, tx('{name} adlı kullanıcının profil fotoğrafı kaldırılsın mı?', {'name': name}), action: tx('Kaldır'), destructive: true)) return;
    if (!mounted) return;
    final r = await guard(context, () => Api.post('/api/admin/users/$userId/avatar', {'avatarUrl': null}));
    if (r != null && mounted) toast(context, tx('Profil fotoğrafı kaldırıldı.'));
  }

  void _membersSheet() => showViewers(context, _members, _memberSheet);
}
