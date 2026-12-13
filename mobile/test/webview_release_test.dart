import 'package:flutter_test/flutter_test.dart';
import 'package:tr_live/hybrid/webview/webview_release.dart';
import 'package:webview_flutter/webview_flutter.dart';

/// Yerel WebView olmadan denetleyici çağrılarını kaydeden sahte.
class _FakeController implements WebViewController {
  _FakeController({this.fail = false});
  final bool fail;
  final List<String> calls = [];

  @override
  Future<void> removeJavaScriptChannel(String javaScriptChannelName) async {
    calls.add('remove:$javaScriptChannelName');
    if (fail) throw StateError('görünüm kapandı');
  }

  @override
  Future<void> loadHtmlString(String html, {String? baseUrl}) async {
    calls.add('blank');
    if (fail) throw StateError('görünüm kapandı');
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  test('kapanışta önce köprü kanalları kaldırılır, sonra boş belge yüklenir', () async {
    final c = _FakeController();
    await releaseWebView(c, channels: const ['TRLive', 'TRGameCenter']);
    expect(c.calls, ['remove:TRLive', 'remove:TRGameCenter', 'blank']);
  });

  test('kanal verilmezse yalnız sayfa boşaltılır', () async {
    final c = _FakeController();
    await releaseWebView(c);
    expect(c.calls, ['blank']);
  });

  test('denetleyici yoksa hiçbir şey yapılmaz', () async {
    await expectLater(releaseWebView(null, channels: const ['TRLive']), completes);
  });

  test('yerel görünüm zaten kapanmışsa hata dışarı taşmaz ve bütün adımlar denenir', () async {
    final c = _FakeController(fail: true);
    await expectLater(releaseWebView(c, channels: const ['A', 'B']), completes);
    expect(c.calls, ['remove:A', 'remove:B', 'blank']);
  });

  test('boşaltma belgesi betik, kaynak ya da ses içermez', () {
    final p = kBlankWebViewPage.toLowerCase();
    for (final bad in ['<script', 'src=', '<audio', '<video', '<iframe', 'http']) {
      expect(p.contains(bad), isFalse, reason: bad);
    }
  });
}
