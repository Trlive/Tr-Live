import 'api.dart';

/// Hediye serisi (combo): aynı gönderen → aynı alıcılar, aynı hediye, birkaç saniye arayla. Seriyi sunucu sayar (x2, x3 …).
/// Bir seri ekranda TEK görsel oynatır; adet sayaçta görünür.
class GiftSeries {
  final Set<String> _shown = {};

  static String keyOf(Map<String, dynamic> e) {
    final receivers = e['receivers'] is List ? (e['receivers'] as List) : const [];
    final ids = [for (final r in receivers) if (r is Map && r['user'] is Map) '${(r['user'] as Map)['id']}']..sort();
    return '${mapOf(e['sender'])?['id']}|${mapOf(e['gift'])?['id']}|${ids.join(',')}';
  }

  static int comboOf(Map<String, dynamic> e) => (e['combo'] as num?)?.toInt() ?? 1;

  /// Serinin devamı ve görseli daha önce oynadı. Oynamadıysa (oda küçüktü, odaya yeni girildi) devamı da oynar.
  bool isRepeat(Map<String, dynamic> e) => comboOf(e) >= 2 && _shown.contains(keyOf(e));

  void shown(Map<String, dynamic> e) {
    if (_shown.length > 100) _shown.clear();
    _shown.add(keyOf(e));
  }
}
