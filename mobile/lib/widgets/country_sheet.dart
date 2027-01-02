import 'package:flutter/material.dart';
import '../data/countries.dart';
import '../l10n/l10n.dart';
import 'app_theme.dart';

/// Ülke seçtirir (kayıt, telefon bağlama, ajans kurma). Vazgeçilirse null.
Future<Country?> pickCountry(BuildContext context) => showModalBottomSheet<Country>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Pal.bg,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (_) => const _CountrySheet(),
    );

/// Ülke seçimi: arama + bayrak + telefon kodu.
class _CountrySheet extends StatefulWidget {
  const _CountrySheet();

  @override
  State<_CountrySheet> createState() => _CountrySheetState();
}

class _CountrySheetState extends State<_CountrySheet> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final q = _q.trim().toLowerCase();
    final list = q.isEmpty
        ? kCountries
        : kCountries.where((c) => c.name.toLowerCase().contains(q) || c.label.toLowerCase().contains(q) || c.code.toLowerCase() == q || c.dial.contains(q)).toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.8 - MediaQuery.viewInsetsOf(context).bottom * 0.5,
        child: Column(children: [
        const SizedBox(height: 8),
        Container(width: 38, height: 4, decoration: BoxDecoration(color: Pal.outline, borderRadius: BorderRadius.circular(2))),
        Padding(
          padding: EdgeInsets.fromLTRB(20, 14, 20, 8),
          child: Align(alignment: Alignment.centerLeft, child: Text(tx('Ülke seç'), style: TextStyle(color: Pal.text, fontSize: 20, fontWeight: FontWeight.w900))),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: TextField(
            onChanged: (v) => setState(() => _q = v),
            style: const TextStyle(color: Pal.text),
            decoration: InputDecoration(
              hintText: tx('Ülke ara'),
              hintStyle: const TextStyle(color: Pal.textDim),
              prefixIcon: const Icon(Icons.search, color: Pal.textDim),
              filled: true,
              fillColor: Pal.surface,
              isDense: true,
              enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: const BorderSide(color: Pal.outline)),
              focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: const BorderSide(color: Pal.cyan)),
            ),
          ),
        ),
        Expanded(
          child: ListView.builder(
            itemCount: list.length,
            itemBuilder: (_, i) {
              final c = list[i];
              return ListTile(
                leading: Text(c.flag, style: const TextStyle(fontSize: 26)),
                title: Text(c.label, style: const TextStyle(color: Pal.text, fontWeight: FontWeight.w600)),
                trailing: Text(c.dial, style: const TextStyle(color: Pal.gold, fontWeight: FontWeight.w700)),
                onTap: () => Navigator.pop(context, c),
              );
            },
          ),
        ),
        ]),
      ),
    );
  }
}
