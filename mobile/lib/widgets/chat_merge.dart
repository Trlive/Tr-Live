/// Oda sohbeti: sunucudan yeniden yüklenen geçmişi ekrandaki listeyle birleştirir.
///
/// Ekrandaki listede sunucu mesajlarının arasında yalnızca bu telefonda oluşan yerel satırlar da vardır ("odaya girdi",
/// takip kartı, sistem bildirimi; [isLocalChatLine]). Bunların sunucuda kaydı olmadığı için yeniden yüklemede yerleri,
/// hemen öncesindeki sunucu mesajına göre korunur. Öncesindeki mesaj artık geçmişte yoksa (eski mesajlar budandı) ya da
/// hiç yoksa satır listenin başına konur. Sunucuda olup ekranda olmayan mesajlar (arada gelenler) sunucu sırasıyla girer.
bool isLocalChatLine(Map<String, dynamic> m) => m['join'] == true || m['follow'] == true || m['system'] == true;

List<Map<String, dynamic>> mergeChatHistory(List<Map<String, dynamic>> current, List<Map<String, dynamic>> server) {
  final anchored = <String?, List<Map<String, dynamic>>>{};
  String? last;
  for (final m in current) {
    if (isLocalChatLine(m)) {
      (anchored[last] ??= <Map<String, dynamic>>[]).add(m);
    } else {
      last = '${m['id']}';
    }
  }
  final serverIds = {for (final m in server) '${m['id']}'};
  final out = <Map<String, dynamic>>[];
  for (final e in anchored.entries) {
    if (e.key == null || !serverIds.contains(e.key)) out.addAll(e.value);
  }
  for (final m in server) {
    out.add(m);
    final after = anchored['${m['id']}'];
    if (after != null) out.addAll(after);
  }
  return out;
}

/// Özel sohbet yenilenince (bağlantı geri geldi) son sayfa, ekrandaki listeyle birleşir: yukarı kaydırılarak yüklenmiş
/// eski mesajlar kalır, arada gelenler eklenir, gönderilmeyi bekleyenler sonda durur.
/// [serverMore]: sunucuda bu sayfadan eski mesaj var. Yoksa gelen sayfa sohbetin tamamıdır, listedeki fazlalık silinmiştir.
/// [keptOlder]: eski mesajlar korundu (daha eskisi var mı bilgisi değişmez).
({List<Map<String, dynamic>> messages, bool keptOlder}) mergeDmHistory(
    List<Map<String, dynamic>> current, List<Map<String, dynamic>> server, {required bool serverMore}) {
  bool waiting(Map<String, dynamic> m) => m['pending'] == true || m['failed'] == true;
  DateTime? at(Map<String, dynamic> m) => DateTime.tryParse('${m['createdAt']}');
  final local = current.where(waiting).toList();
  if (server.isEmpty) return (messages: local, keptOlder: false);
  final ids = {for (final m in server) '${m['id']}'};
  final confirmed = current.where((m) => !waiting(m)).toList();
  final first = at(server.first);
  final last = at(server.last);
  // Ortak mesaj yoksa arada 50'den çok mesaj birikmiştir: eskiler korunursa ortada görünmeyen bir boşluk kalır.
  final keep = serverMore && confirmed.any((m) => ids.contains('${m['id']}'));
  final older = <Map<String, dynamic>>[];
  final newer = <Map<String, dynamic>>[]; // istek sürerken soketten gelenler
  for (final m in confirmed) {
    final t = at(m);
    if (ids.contains('${m['id']}') || t == null) continue;
    if (keep && first != null && t.isBefore(first)) older.add(m);
    if (last != null && t.isAfter(last)) newer.add(m);
  }
  return (messages: [...older, ...server, ...newer, ...local], keptOlder: older.isNotEmpty);
}
