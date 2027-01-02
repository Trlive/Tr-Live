// Giriş onayı, metin sayfaları, Ajans Kur, sözleşme penceresi, Ajans Mesajı ve Telefon bağla ekran görüntüleri (yalnız SHOTS verilince).
// Metinler sunucudaki gerçek dosyalardan okunur.
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tr_live/screens/agency_create_screen.dart';
import 'package:tr_live/screens/agency_invites_screen.dart';
import 'package:tr_live/screens/inbox_screens.dart';
import 'package:tr_live/screens/contract_screen.dart';
import 'package:tr_live/screens/legal_screens.dart';
import 'package:tr_live/screens/login_screen.dart';
import 'package:tr_live/screens/profile_screen.dart';
import 'package:tr_live/screens/usd_wallet_screen.dart';
import 'package:tr_live/screens/verify_screens.dart';
import 'package:tr_live/services/api.dart';
import 'package:tr_live/services/session.dart';
import 'shot.dart';

/// Yerel deneme sunucusunun /api/legal/<metin>.json yanıtları bu klasöre yazılmış olmalı (LEGAL tanımı).
const _legal = String.fromEnvironment('LEGAL');

http.Response _json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json'});

Map<String, dynamic> _invite(String id, String state, String at, String agency) => {
      'id': id, 'state': state, 'createdAt': at, 'transfer': false,
      'inviter': {'id': 'k', 'displayName': 'Yıldız Ajans', 'publicId': '10482231'},
      'agency': {'id': 'a', 'name': agency, 'logoUrl': null, 'agencyCode': '48213377', 'hosts': 24},
    };

final _me = {
  'id': 'u1', 'displayName': 'Deniz', 'publicId': '10482231', 'coins': '2175', 'diamonds': '860', 'following': 12, 'followers': 2308, 'visitorCount': 7118, 'friends': 70, 'countryCode': 'TR',
};

void main() {
  final contract = File('../backend/src/modules/contracts/texts/agency.tr.md').readAsStringSync();
  final hostContract = File('../backend/src/modules/contracts/texts/broadcaster.tr.md').readAsStringSync();
  var me = Map<String, dynamic>.from(_me);

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    me = Map<String, dynamic>.from(_me);
    Api.client = MockClient((r) async {
      final p = r.url.path;
      if (p.startsWith('/api/legal/')) {
        final f = File('$_legal/${r.url.pathSegments.last}');
        return f.existsSync() ? _json(jsonDecode(f.readAsStringSync()) as Object) : _json({'message': 'yok'}, 404);
      }
      if (p == '/api/contracts/agency') return _json({'kind': 'agency', 'title': 'TR Live Ajansı Katılım Hizmet Sözleşmesi', 'version': '27.1', 'text': contract, 'sha256': 'a' * 64});
      if (p == '/api/contracts/broadcaster') return _json({'kind': 'broadcaster', 'title': 'Canlı Yayıncı Katılım Hizmet Sözleşmesi', 'version': '27.1', 'text': hostContract, 'sha256': 'b' * 64});
      if (p == '/api/agencies/create-info') {
        return _json({'mode': 'auto', 'canCreate': true, 'phoneRequired': true, 'owned': null, 'application': null, 'welcomePacks': 20, 'nameMin': 2, 'nameMax': 10, 'countryCode': 'TR', 'email': 'ajans@example.com'});
      }
      if (p == '/api/broadcaster/invites') {
        return _json({'phoneRequired': true, 'inviteDays': 7, 'invites': [_invite('2', 'pending', DateTime.now().toUtc().toIso8601String(), 'Yıldız'), _invite('1', 'expired', '2026-12-12T18:04:00Z', 'Güneş')]});
      }
      if (p == '/api/inbox-summary') return _json({'agency': 1, 'team': 1, 'agencyChat': {'role': 'host', 'state': 'pending', 'at': DateTime.now().toUtc().toIso8601String(), 'agency': 'Yıldız'}});
      if (p == '/api/messages/conversations') {
        Map<String, dynamic> conv(String id, String name, String text, Duration ago, int unread) =>
            {'peer': {'id': id, 'displayName': name}, 'lastMessage': text, 'lastMessageAt': DateTime.now().subtract(ago).toUtc().toIso8601String(), 'unread': unread};
        return _json({'conversations': [conv('1', 'Lara', 'Akşam yayında görüşürüz 🎤', const Duration(minutes: 12), 2), conv('2', 'Poyraz', 'Teşekkür ederim!', const Duration(hours: 26), 0), conv('3', 'Defne', 'Odaya gelir misin?', const Duration(days: 4), 0)]});
      }
      if (p == '/api/me') return _json({'user': me});
      if (p == '/api/auth/providers') return _json({'google': true, 'facebook': true, 'phone': true});
      if (p == '/api/dealer/me') return _json({'message': 'yok'}, 404);
      return _json({'invites': []});
    });
  });

  Future<void> wait(WidgetTester t, [int n = 14]) async {
    for (var i = 0; i < n; i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 15)));
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('giris', (t) async {
    await shot(t, 'giris', const LoginScreen(), before: () => wait(t));
  }, skip: !shotsOn);
  testWidgets('giris_onayli', (t) async {
    await shot(t, 'giris_onayli', const LoginScreen(), before: () async {
      await wait(t);
      await t.tap(find.descendant(of: find.byType(LegalConsent), matching: find.byType(Icon)).first);
      await t.pump();
    });
  }, skip: !shotsOn);
  for (final (name, page) in const [('metin_sartlar', 'terms.html'), ('metin_gizlilik', 'privacy.html'), ('metin_cocuk', 'child-safety.html')]) {
    testWidgets(name, (t) async => shot(t, name, LegalTextScreen(page: page), before: () => wait(t)), skip: !shotsOn);
  }
  testWidgets('ajans_kur', (t) async => shot(t, 'ajans_kur', const AgencyCreateScreen(), before: () => wait(t)), skip: !shotsOn);
  testWidgets('ajans_sozlesme', (t) async {
    await shot(t, 'ajans_sozlesme_ust', const AgencyCreateScreen(), before: () async {
      await wait(t);
      await t.tap(find.text('TR Live Ajansı Kurulum Sözleşmesi'));
      await wait(t);
    });
    await t.drag(find.byType(SingleChildScrollView).last, const Offset(0, -60000));
    await wait(t);
    await shot(t, 'ajans_sozlesme_son_ara', const AgencyCreateScreen(), before: () async {
      await wait(t);
      if (find.byType(GoldPill).evaluate().length < 2) {
        await t.tap(find.text('TR Live Ajansı Kurulum Sözleşmesi'));
        await wait(t);
      }
      await t.drag(find.byType(SingleChildScrollView).last, const Offset(0, -60000));
      await wait(t);
    });
  }, skip: !shotsOn);
  testWidgets('ajans_form', (t) async {
    await shot(t, 'ajans_form', const AgencyCreateScreen(), before: () async {
      await wait(t);
      await t.tap(find.text('Ajans Oluştur'));
      await wait(t);
      await t.drag(find.byType(SingleChildScrollView).last, const Offset(0, -60000));
      await wait(t);
      await t.tap(find.text('Şartları kabul edin'));
      await wait(t);
      await t.enterText(find.byType(TextField).at(0), 'Yıldız');
      FocusManager.instance.primaryFocus?.unfocus();
      await wait(t);
    });
  }, skip: !shotsOn);
  testWidgets('mesajlar', (t) async => shot(t, 'mesajlar', const Scaffold(body: SafeArea(child: MessagesHome())), before: () => wait(t)), skip: !shotsOn);
  testWidgets('ajans_mesaji', (t) async => shot(t, 'ajans_mesaji', const AgencyInvitesScreen(), before: () => wait(t)), skip: !shotsOn);
  testWidgets('ajans_ipucu', (t) async {
    await shot(t, 'ajans_ipucu', const AgencyInvitesScreen(), before: () async {
      await wait(t);
      await t.tap(find.text('Kabul Et'));
      await wait(t);
    });
  }, skip: !shotsOn);
  for (final end in const [false, true]) {
    testWidgets('yayinci_sozlesme_${end ? 'son' : 'ust'}', (t) async {
      await shot(t, 'yayinci_sozlesme_${end ? 'son' : 'ust'}', const AgencyInvitesScreen(), before: () async {
        await wait(t);
        await t.tap(find.text('《Yayıncı Kayıt Anlaşması》').last);
        await wait(t);
        if (!end) return;
        await t.drag(find.byType(SingleChildScrollView).last, const Offset(0, -90000));
        await wait(t);
      });
    }, skip: !shotsOn);
  }
  testWidgets('telefon_bagla', (t) async => shot(t, 'telefon_bagla', const PhoneEntryScreen(title: 'Telefon bağla')), skip: !shotsOn);
  for (final other in const [false, true]) {
    testWidgets('yukleme_${other ? 'diger' : 'kendi'}', (t) async {
      Session.me.value = me;
      await shot(t, 'yukleme_${other ? 'diger' : 'kendi'}', BeanTopUpScreen(balance: 4900, min: 100, selfRate: 10000, otherRate: 10000, toOther: other), before: () async {
        await wait(t, 4);
        if (!other) {
          await t.enterText(find.byType(TextField).first, '12,5');
          FocusManager.instance.primaryFocus?.unfocus();
        }
        await wait(t, 4);
      });
    }, skip: !shotsOn);
  }
  testWidgets('profil_uye', (t) async {
    Session.me.value = me;
    await shot(t, 'profil_uye', const Scaffold(body: SafeArea(child: ProfileScreen())), before: () => wait(t));
  }, skip: !shotsOn);
  testWidgets('profil_ajans', (t) async {
    me = {...me, 'broadcasterStatus': 'approved', 'agencyOwned': {'id': 'a', 'name': 'Yıldız', 'status': 'active'}};
    Session.me.value = me;
    await shot(t, 'profil_ajans', const Scaffold(body: SafeArea(child: ProfileScreen())), before: () => wait(t));
  }, skip: !shotsOn);
}
