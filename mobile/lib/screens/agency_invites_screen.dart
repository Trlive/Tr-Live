import 'package:flutter/material.dart';
import '../l10n/l10n.dart';
import '../services/api.dart';
import '../services/inbox_service.dart';
import '../widgets/app_theme.dart';
import '../widgets/common.dart';
import 'contract_screen.dart';
import 'inbox_screens.dart' show yohoTime;
import 'publisher_guard.dart';
import 'verify_screens.dart';

/// Ajans Mesajı: yayıncılık ve asistanlık davetleri sohbet kartı olarak (en yenisi en altta).
///
/// Davet 7 gün geçerlidir; süresi dolan ya da yanıtlanan davet sohbette kalır. Telefonu doğrulanmamış kişi önce telefonunu
/// bağlar. Kabul Et, Yayıncı Kayıt Anlaşması'nın da kabulüdür: sunucu sözleşme kaydını davetle aynı işlemde yazar.
class AgencyInvitesScreen extends StatefulWidget {
  const AgencyInvitesScreen({super.key});

  @override
  State<AgencyInvitesScreen> createState() => _AgencyInvitesScreenState();
}

class _AgencyInvitesScreenState extends State<AgencyInvitesScreen> {
  int _v = 0;
  bool _phoneRequired = false;
  final Set<String> _busy = {};

  Future<List<Map<String, dynamic>>> _load() async {
    final res = await Future.wait([
      Api.get('/api/broadcaster/invites'),
      Api.get('/api/agency-assistant/invites').catchError((_) => <String, dynamic>{'invites': []}),
    ]);
    _phoneRequired = res[0]['phoneRequired'] == true;
    final all = [
      ...listOf(res[0]['invites']),
      for (final a in listOf(res[1]['invites'])) {...a, 'state': 'pending', 'assistant': true},
    ];
    all.sort((a, b) => '${b['createdAt']}'.compareTo('${a['createdAt']}')); // liste alttan yukarı çizilir
    return all;
  }

  /// "İpuçları" penceresi → Telefon bağla. Telefon doğrulandıysa true.
  Future<bool> _bindPhone() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(tx('İpuçları'), textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800)),
        content: Text(tx('Hesabınızın güvenliğini sağlamak için, bir ajansa katılmadan önce telefon numaranızı bağlayın.')),
        actionsPadding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        actions: [
          Row(children: [
            Expanded(
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(foregroundColor: Pal.text, shape: const StadiumBorder()),
                onPressed: () => Navigator.pop(c, false),
                child: Text(tx('İptal et').toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: FilledButton(
                style: FilledButton.styleFrom(shape: const StadiumBorder()),
                onPressed: () => Navigator.pop(c, true),
                child: Text(tx('Onayla').toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
            ),
          ]),
        ],
      ),
    );
    if (ok != true || !mounted) return false;
    final done = await linkPhone(context);
    if (done) _phoneRequired = false;
    return done && mounted;
  }

  Future<void> _respond(Map<String, dynamic> invite, bool accept) async {
    final id = '${invite['id']}';
    if (_busy.contains(id)) return;
    final assistant = invite['assistant'] == true;
    if (accept && !assistant && _phoneRequired && !await _bindPhone()) return;
    setState(() => _busy.add(id));
    Map<String, dynamic>? r;
    var phone = false;
    try {
      r = assistant
          ? await Api.post('/api/agency-assistant/invites/$id/respond', {'accept': accept})
          : await Api.post('/api/agency-requests/$id/respond', {
              'accept': accept,
              if (accept) ...{'contract': true, ...await PublisherGuard.evidence('application')},
            });
    } on ApiException catch (e) {
      if (!mounted) return;
      phone = e.code == 'phone_required';
      if (!phone) await guard(context, () async => throw e); // ileti ya da yayıncı güvenliği penceresi
    } catch (e) {
      if (mounted) toast(context, errorText(e), error: true);
    }
    if (!mounted) return;
    setState(() => _busy.remove(id));
    if (phone) {
      _phoneRequired = true;
      if (await _bindPhone()) await _respond(invite, accept);
      return;
    }
    if (r != null) {
      toast(
        context,
        !accept
            ? tx('Davet reddedildi.')
            : assistant
                ? tx('Artık ajans asistanısın! Profil → Ajans Merkezi 🎉')
                : r['transfer'] == 'pending'
                    ? tx('Transfer isteğin gönderildi; mevcut ajansın onaylayınca yeni ajansa geçersin.')
                    : tx('Ajansa katıldın, artık yayıncısın! 🎉'),
      );
    }
    Inbox.refresh();
    setState(() => _v++); // süresi dolmuş davette de güncel durum görünsün
  }

  Widget _card(Map<String, dynamic> x) {
    final assistant = x['assistant'] == true;
    final id = '${x['id']}';
    final busy = _busy.contains(id);
    final state = '${x['state']}';
    final inviter = mapOf(x['inviter']) ?? const {};
    final agency = mapOf(x['agency']) ?? const {};
    final logo = Api.absoluteUrl(agency['logoUrl'] as String?);
    final share = ((x['shareBps'] as num?) ?? 0) / 100;
    const dim = TextStyle(color: Pal.textDim, fontSize: 12);
    final closed = switch (state) {
      'pending' => null,
      'expired' => tx('Süresi doldu'),
      'joined' => tx('Kabul edildi'),
      'rejected' => tx('Reddedildi'),
      'transfer' => tx('Transfer onayı bekleniyor'),
      _ => tx('İptal edildi'),
    };
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 6, 12, 14),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: Pal.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.outline.withValues(alpha: 0.7))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          UserAvatar(user: Map<String, dynamic>.from(inviter), radius: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${inviter['displayName'] ?? tx('Ajans sahibi')}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              if (inviter['publicId'] != null) Text('ID:${inviter['publicId']}', style: dim),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(14)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(assistant ? tx('Ajans asistanı olmaya davetlisiniz.') : tx('Ajansa katılmaya davetlisiniz.'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: Pal.bg, borderRadius: BorderRadius.circular(12)),
              child: Row(children: [
                CircleAvatar(
                  radius: 20,
                  backgroundColor: Pal.surface,
                  backgroundImage: logo == null ? null : NetImage(logo, targetW: 120, targetH: 120),
                  child: logo == null ? const Icon(Icons.business_center_rounded, color: Pal.cyan, size: 20) : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${agency['name'] ?? tx('Ajans')}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 2),
                    Row(children: [
                      if (agency['agencyCode'] != null) Flexible(child: Text('ID:${agency['agencyCode']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: dim)),
                      if (agency['hosts'] != null) ...[
                        const SizedBox(width: 10),
                        const Icon(Icons.groups_rounded, size: 15, color: Pal.textDim),
                        const SizedBox(width: 3),
                        Text('${agency['hosts']}', style: dim),
                      ],
                    ]),
                  ]),
                ),
              ]),
            ),
          ]),
        ),
        if (assistant || (state == 'pending' && x['transfer'] == true))
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              assistant
                  ? tx('Yayıncı davet edebilir, ajans istatistiklerini görebilirsin; davet ettiğin yayıncıların ajans priminden %{v} pay alırsın.', {'v': share.toStringAsFixed(share % 1 == 0 ? 0 : 1)})
                  : tx('Şu an başka bir ajanstasın: kabul edersen mevcut ajansına transfer isteği gider (onay ya da süre dolunca geçersin).'),
              style: const TextStyle(color: Pal.amber, fontSize: 12, height: 1.35),
            ),
          ),
        const SizedBox(height: 12),
        if (closed != null)
          Container(
            height: 42,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: Pal.surfaceHi, borderRadius: BorderRadius.circular(21)),
            child: Text(closed, style: const TextStyle(color: Pal.textDim, fontWeight: FontWeight.w700)),
          )
        else
          Row(children: [
            Expanded(
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(foregroundColor: Pal.text, side: const BorderSide(color: Pal.outline), shape: const StadiumBorder(), minimumSize: const Size.fromHeight(44)),
                onPressed: busy ? null : () => _respond(x, false),
                child: Text(tx('Reddet')),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton(
                style: FilledButton.styleFrom(shape: const StadiumBorder(), minimumSize: const Size.fromHeight(44)),
                onPressed: busy ? null : () => _respond(x, true),
                child: busy
                    ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Pal.onBright))
                    : Text(tx('Kabul Et'), style: const TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
          ]),
        if (!assistant)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Wrap(alignment: WrapAlignment.center, children: [
              Text('${tx('Okuduğumu ve kabul ettiğimi onaylıyorum:')} ', textAlign: TextAlign.center, style: const TextStyle(color: Pal.textDim, fontSize: 12)),
              GestureDetector(
                onTap: () => openContract(context, 'broadcaster', readOnly: true),
                child: Text('《${tx('Yayıncı Kayıt Anlaşması')}》', style: const TextStyle(color: Pal.cyan, fontSize: 12, fontWeight: FontWeight.w700)),
              ),
            ]),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(centerTitle: true, title: Text(tx('Ajans Mesajı'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17))),
      body: AsyncBody<List<Map<String, dynamic>>>(
        version: _v,
        load: _load,
        builder: (context, list, reload) => list.isEmpty
            ? Center(child: Text(tx('Bekleyen ajans daveti yok.'), style: const TextStyle(color: Pal.textDim, fontSize: 15)))
            : SafeArea(
                top: false,
                child: Align(
                  alignment: Alignment.topCenter,
                  child: ListView.builder(
                    reverse: true, // açılınca en yeni davet görünür
                    shrinkWrap: true,
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    itemCount: list.length,
                    itemBuilder: (_, i) => Column(mainAxisSize: MainAxisSize.min, children: [
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(yohoTime(list[i]['createdAt']), style: const TextStyle(color: Pal.textDim, fontSize: 12)),
                      ),
                      _card(list[i]),
                    ]),
                  ),
                ),
              ),
      ),
    );
  }
}
