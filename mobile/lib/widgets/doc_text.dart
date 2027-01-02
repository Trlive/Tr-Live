import 'package:flutter/material.dart';

final _letter = RegExp('[A-Za-z\u00C0-\u024F]|[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]');

/// Metnin kendi yönü (ilk harfinden): Arapça arayüzde Türkçe ve İngilizce sözleşme soldan sağa okunur.
TextDirection? textDirectionOf(String text) {
  final c = _letter.firstMatch(text)?[0]?.codeUnitAt(0);
  return c == null ? null : (c >= 0x0590 ? TextDirection.rtl : TextDirection.ltr);
}

/// Sözleşme ve yasal metinlerin basit biçimi: "# / ##" başlık, **kalın**, "- " madde, "---" çizgi.
/// Metin olduğu gibi okunur, hiçbir satır atlanmaz. Koyu zemin içindir: gövde krem, başlıklar altın.
class DocText extends StatelessWidget {
  final String text;
  static const gold = Color(0xFFF3CC73);
  final Color color;
  final double size;
  final bool justify;
  const DocText(this.text, {super.key, this.color = const Color(0xFFE9E1CF), this.size = 14, this.justify = false});

  static final _heading = RegExp(r'^#{1,6}\s+');
  static final _bold = RegExp(r'\*\*(.+?)\*\*');
  TextSpan _spans(String line, TextStyle style) {
    final out = <InlineSpan>[];
    var at = 0;
    for (final m in _bold.allMatches(line)) {
      if (m.start > at) out.add(TextSpan(text: line.substring(at, m.start)));
      out.add(TextSpan(text: m[1], style: const TextStyle(fontWeight: FontWeight.w800)));
      at = m.end;
    }
    if (at < line.length) out.add(TextSpan(text: line.substring(at)));
    return TextSpan(style: style, children: out);
  }

  @override
  Widget build(BuildContext context) {
    final body = TextStyle(color: color, fontSize: size, height: 1.5);
    final head = TextStyle(color: gold, fontSize: size + 2, height: 1.35, fontWeight: FontWeight.w800);
    final align = justify ? TextAlign.justify : TextAlign.start;
    final lines = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final raw in text.split('\n'))
        if (raw.trim().isEmpty)
          SizedBox(height: size * 0.55)
        else if (raw.trim() == '---')
          Divider(height: 24, color: color.withValues(alpha: 0.25))
        else if (_heading.hasMatch(raw))
          Padding(padding: const EdgeInsets.only(top: 8), child: Text.rich(_spans(raw.replaceFirst(_heading, ''), head)))
        else if (raw.startsWith('- '))
          Padding(
            padding: const EdgeInsetsDirectional.only(start: 4, bottom: 2),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('•  ', style: body),
              Expanded(child: Text.rich(_spans(raw.substring(2), body), textAlign: align)),
            ]),
          )
        else
          Text.rich(_spans(raw.replaceFirst(RegExp(r'^>\s?'), '').replaceAll('`', ''), body), textAlign: align),
    ]);
    final direction = textDirectionOf(text);
    return direction == null ? lines : Directionality(textDirection: direction, child: lines);
  }
}

/// İçerik sonuna kadar kaydırılınca (ya da zaten tamamı görünüyorsa) [footer] `done: true` ile çizilir.
class ReadToEnd extends StatefulWidget {
  final Widget child;
  final EdgeInsets padding;
  final Widget Function(BuildContext context, bool done) footer;
  const ReadToEnd({super.key, required this.child, required this.footer, this.padding = const EdgeInsets.fromLTRB(18, 8, 18, 18)});

  @override
  State<ReadToEnd> createState() => _ReadToEndState();
}

class _ReadToEndState extends State<ReadToEnd> {
  bool _done = false;

  bool _seen(Notification n) {
    final m = n is ScrollNotification ? n.metrics : (n is ScrollMetricsNotification ? n.metrics : null);
    if (!_done && m != null && m.axis == Axis.vertical && m.hasContentDimensions && m.extentAfter < 24) setState(() => _done = true);
    return false;
  }

  @override
  Widget build(BuildContext context) => Column(children: [
        Expanded(
          child: NotificationListener<Notification>(
            onNotification: _seen,
            child: Scrollbar(child: SingleChildScrollView(primary: true, padding: widget.padding, child: widget.child)),
          ),
        ),
        widget.footer(context, _done),
      ]);
}
