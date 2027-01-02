import 'package:flutter/material.dart';

import '../l10n/l10n.dart';

/// Yazıya emoji ekleme penceresi (oda sohbeti ve özel mesaj). Pencere açık kalır: arka arkaya birkaç emoji seçilir, üstteki
/// satır yazının son hâlini gösterir, silme tuşu sondaki harfi ya da emojiyi siler.
Future<void> showTextEmojiSheet(BuildContext context, TextEditingController text, {int maxLength = 300, VoidCallback? onChanged}) => showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF14111C),
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.5),
      builder: (_) => TextEmojiPicker(text: text, maxLength: maxLength, onChanged: onChanged),
    );

class TextEmojiPicker extends StatefulWidget {
  final TextEditingController text;
  final int maxLength;
  final VoidCallback? onChanged;
  const TextEmojiPicker({super.key, required this.text, this.maxLength = 300, this.onChanged});

  static const groups = [
    ('😀', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖'),
    ('👍', '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 💪 💅 🤳 💃 🕺 🙈 🙉 🙊'),
    ('❤️', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 💋 💌 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌟 🌙 ☀️ 🌈 ⚡ ❄️'),
    ('🎉', '🎉 🎊 🎁 🎂 🎈 🎤 🎧 🎵 🎶 🎸 🎹 🥁 🎮 🎲 🎯 🏆 🥇 🥈 🥉 🏅 👑 💎 💍 💰 💵 🚀 🏎️ 🚗 🏍️ ✈️ 🛥️ ⚽ 🏀 🏐 🥊'),
    ('🌹', '🌹 🌷 🌸 🌺 🌻 🌼 💐 🍀 🌿 🦁 🐯 🦅 🐺 🦊 🐻 🐼 🐨 🐰 🐱 🐶 🦄 🐴 🦋 🐝 🐥 🐬 ☕ 🍵 🥤 🍻 🥂 🍕 🍔 🍟 🌭 🍰 🍫 🍓 🍉 🍒 🍇'),
    ('🇹🇷', '🇹🇷 🇦🇿 🇰🇿 🇺🇿 🇹🇲 🇰🇬 🇩🇪 🇳🇱 🇫🇷 🇧🇪 🇦🇹 🇨🇭 🇸🇪 🇬🇧 🇺🇸 🇸🇦 🇦🇪 🇶🇦 🇪🇬 🇲🇦 🇮🇶 🇸🇾 🇵🇸 🇵🇰 🇮🇳 🇮🇩 🇷🇺 🇺🇦 🇪🇸 🇮🇹 🇵🇹 🇧🇷'),
  ];

  @override
  State<TextEmojiPicker> createState() => _TextEmojiPickerState();
}

class _TextEmojiPickerState extends State<TextEmojiPicker> {
  int _tab = 0;

  void _set(String v) {
    widget.text.value = TextEditingValue(text: v, selection: TextSelection.collapsed(offset: v.length));
    widget.onChanged?.call();
  }

  void _add(String e) {
    final v = widget.text.text + e;
    if (v.length <= widget.maxLength) _set(v);
  }

  @override
  Widget build(BuildContext context) {
    final items = TextEmojiPicker.groups[_tab].$2.split(' ');
    return SafeArea(
      top: false,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 8, 6),
          child: Row(children: [
            Expanded(
              child: ValueListenableBuilder<TextEditingValue>(
                valueListenable: widget.text,
                // reverse: uzun yazıda sondaki kısım görünür.
                builder: (_, v, __) => SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  reverse: true,
                  child: Text(v.text.isEmpty ? tx('Emoji seçin') : v.text.replaceAll('\n', ' '),
                      maxLines: 1, style: TextStyle(fontSize: 17, color: v.text.isEmpty ? Colors.white38 : Colors.white)),
                ),
              ),
            ),
            IconButton(
              tooltip: tx('Sil'),
              onPressed: () => _set(widget.text.text.characters.skipLast(1).toString()),
              icon: const Icon(Icons.backspace_outlined, size: 20, color: Colors.white70),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context),
              style: TextButton.styleFrom(foregroundColor: const Color(0xFFFFE9A3)),
              child: Text(tx('Tamam'), style: const TextStyle(fontWeight: FontWeight.w800)),
            ),
          ]),
        ),
        Flexible(
          child: GridView.builder(
            key: ValueKey(_tab),
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 8),
            itemCount: items.length,
            itemBuilder: (_, i) => InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => _add(items[i]),
              child: Center(child: Text(items[i], style: const TextStyle(fontSize: 27))),
            ),
          ),
        ),
        Row(children: [
          for (var i = 0; i < TextEmojiPicker.groups.length; i++)
            Expanded(
              child: InkWell(
                onTap: () => setState(() => _tab = i),
                child: Container(
                  height: 44,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(border: Border(top: BorderSide(width: 2, color: i == _tab ? const Color(0xFFE6B13A) : Colors.white10))),
                  child: Opacity(opacity: i == _tab ? 1 : 0.55, child: Text(TextEmojiPicker.groups[i].$1, style: const TextStyle(fontSize: 20))),
                ),
              ),
            ),
        ]),
      ]),
    );
  }
}
