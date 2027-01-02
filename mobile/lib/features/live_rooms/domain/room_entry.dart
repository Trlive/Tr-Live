import '../../../services/api.dart' show listOf, mapOf;

/// Odaya giriş bilgileri: sunucunun tek yanıtta verdiği parçalar (`GET /api/rooms/:id/entry`).
///
/// Yanıt beklenirken gelen soket olayı, yanıttaki aynı bilgiden yenidir: o parça kullanılmaz (`part` null döner) ve ekran onu
/// tek başına yeniden ister. Sunucunun alamadığı parça da null'dır.
class RoomEntry {
  final Map<String, dynamic> _data;
  final Set<String> _stale;
  RoomEntry._(this._data, this._stale);

  /// Yanıt beklenen biçimde değilse null (oda eski uçlarla açılır). [events]: istek sürerken gelen olay adları.
  static RoomEntry? of(Map<String, dynamic> data, Iterable<String> events) =>
      mapOf(data['members'])?['members'] is List && data['messages'] is List ? RoomEntry._(data, {for (final e in events) ?_partOf(e)}) : null;

  Map<String, dynamic> get members => mapOf(_data['members'])!;
  List<Map<String, dynamic>> get messages => listOf(_data['messages']);

  /// Kişi listesi yanıt beklenirken değişti: ekran listeyi gösterir, ardından bir kez yeniler.
  bool get membersStale => _stale.contains('members');

  Map<String, dynamic>? part(String name) => _stale.contains(name) ? null : mapOf(_data[name]);

  static String? _partOf(String event) => switch (event) {
        'room_pk_tick' || 'pk_tick' => null, // yalnız saat: her saniye gelir, sonraki tik zaten düzeltir
        'room_scoreboard' || 'scoreboard_session' => 'scoreboard',
        'room_mic_queue' => 'micQueue',
        'room_music_state' => 'music',
        'room_tek_state' || 'room_game_state' => 'game',
        'room_host_rank' => 'standing',
        'room_member_joined' || 'room_member_left' || 'room_member_updated' || 'room_seat_changed' || 'room_role_changed' => 'members',
        _ when event.startsWith('room_rocket') => 'rocket',
        _ when event.startsWith('room_pk') => 'roomPk',
        _ when event.startsWith('pk_') => 'pk',
        _ when event.startsWith('lucky_bag') => 'luckyBags',
        _ => null,
      };
}
