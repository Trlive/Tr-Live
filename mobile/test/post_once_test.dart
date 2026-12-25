import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tr_live/services/api.dart';

/// Para istekleri (Api.postOnce): sonucu öğrenilemeyen işlem ikinci kez ödetmemeli.
void main() {
  final keys = <String?>[];
  late List<Object> script; // sıradaki yanıt: http.Response ya da atılacak hata

  http.Response json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

  setUp(() {
    keys.clear();
    Api.client = MockClient((req) async {
      keys.add(req.headers['Idempotency-Key'] ?? req.headers['idempotency-key']);
      final next = script.removeAt(0);
      if (next is http.Response) return next;
      throw next;
    });
  });

  // postOnce bekleme (1-2 sn) içerir: sahte saatle ilerletilir.
  Future<Object> run(WidgetTester t, String path, Map<String, dynamic> body, {String? key}) async {
    Object? out;
    Api.postOnce(path, body, key: key).then<void>((r) => out = r, onError: (Object e) => out = e);
    for (var i = 0; i < 40 && out == null; i++) {
      await t.pump(const Duration(milliseconds: 500));
    }
    return out!;
  }

  testWidgets('yanıt gelmedi: aynı anahtarla kendiliğinden bir kez daha sorulur', (t) async {
    script = [http.ClientException('koptu'), json({'ok': true})];
    final r = await run(t, '/api/store/buy', {'itemId': 'a1'});
    expect(r, {'ok': true});
    expect(keys, hasLength(2));
    expect(keys[0], keys[1]);
  });

  testWidgets('"sürüyor" yanıtı uygulama diline çevrilmiş olsa da beklenir (kod alanı)', (t) async {
    final running = json({'message': 'This action is still in progress.', 'code': 'idempotency_running'}, 409);
    script = [http.ClientException('koptu'), running, running, json({'ok': true})];
    expect(await run(t, '/api/store/buy', {'itemId': 'a2'}), {'ok': true});
    expect(keys.toSet(), hasLength(1));
  });

  testWidgets('kod göndermeyen eski sunucu: Türkçe metinden anlaşılır', (t) async {
    script = [http.ClientException('koptu'), json({'message': 'Bu işlem hâlâ sürüyor veya sonucu alınamadı.'}, 409), json({'ok': true})];
    expect(await run(t, '/api/store/buy', {'itemId': 'a3'}), {'ok': true});
  });

  testWidgets('iki denemede de yanıt yok: kullanıcı tekrar dokununca AYNI anahtar gider; sonuç alınınca yeni işlem yeni anahtardır', (t) async {
    const body = {'planId': 'p1'};
    script = [http.ClientException('koptu'), http.ClientException('koptu')];
    expect(await run(t, '/api/wip/purchase', body), isA<ApiException>());
    script = [json({'balance': '5'})];
    expect(await run(t, '/api/wip/purchase', body), {'balance': '5'});
    expect(keys.toSet(), hasLength(1), reason: 'ilk istek işlendiyse ikinci kez ödenmesin');
    script = [json({'balance': '4'})];
    await run(t, '/api/wip/purchase', body);
    expect(keys.last, isNot(keys.first), reason: 'sonucu belli olan işlemden sonra yeni satın alma');
  });

  testWidgets('sunucu yeniden başlıyor (502): aynı anahtarla sorulur, düzelmezse anahtar saklanır', (t) async {
    const body = {'itemId': 'b1'};
    script = [http.Response('Bad Gateway', 502), http.Response('Bad Gateway', 502)];
    expect(await run(t, '/api/store/buy', body), isA<ApiException>());
    script = [json({'ok': true})];
    expect(await run(t, '/api/store/buy', body), {'ok': true});
    expect(keys, hasLength(3));
    expect(keys.toSet(), hasLength(1));
  });

  testWidgets('kesin ret (4xx): bir kez sorulur, sonraki dokunuş yeni anahtardır', (t) async {
    const body = {'itemId': 'c1'};
    script = [json({'message': 'Yetersiz Coin.'}, 400), json({'ok': true})];
    final e = await run(t, '/api/store/buy', body);
    expect((e as ApiException).message, 'Yetersiz Coin.');
    expect(keys, hasLength(1));
    await run(t, '/api/store/buy', body);
    expect(keys[1], isNot(keys[0]));
  });

  testWidgets('yanıtı kaybolan işlemin tekrarı sınıra takılırsa (429) anahtar bırakılmaz: sonraki dokunuş ikinci kez ödetmez', (t) async {
    for (final gate in [429, 401, 403]) {
      final body = {'itemId': 'g$gate'};
      keys.clear();
      script = [http.ClientException('koptu'), json({'message': 'Çok hızlı işlem yapıyorsunuz.'}, gate)];
      expect(await run(t, '/api/store/buy', body), isA<ApiException>());
      script = [json({'ok': true})];
      expect(await run(t, '/api/store/buy', body), {'ok': true});
      expect(keys, hasLength(3));
      expect(keys.toSet(), hasLength(1), reason: '$gate, ilk isteğin sonucunu bildirmez');
    }
  });

  testWidgets('başka gövde başka işlemdir; verilen anahtar olduğu gibi kullanılır', (t) async {
    script = [http.ClientException('koptu'), http.ClientException('koptu')];
    await run(t, '/api/store/buy', {'itemId': 'd1'});
    script = [json({'ok': true})];
    await run(t, '/api/store/buy', {'itemId': 'd2'});
    expect(keys.last, isNot(keys.first));
    script = [json({'ok': true})];
    await run(t, '/api/store/buy', {'itemId': 'd1'}, key: 'ekranin-kendi-anahtari');
    expect(keys.last, 'ekranin-kendi-anahtari');
  });
}
