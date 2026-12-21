/// Oda ekranının biçimlendirme kuralları — saf mantık.
///
/// `_RoomScreenState` içinden çıkarıldı: hiçbiri örnek durumuna dokunmuyordu, yalnızca orada
/// durdukları için test edilemiyorlardı.
library;

import 'package:flutter/material.dart';

/// İlk harfi büyütür.
///
/// Türkçe'ye özel: `i` → `İ`, `ı` → `I`. `toUpperCase()` tek başına `i`'yi `I` yapar ve
/// "istanbul" → "Istanbul" olur; doğrusu "İstanbul".
String capitalizeFirst(String t) {
  if (t.isEmpty) return t;
  final f = t[0];
  final up = f == 'i' ? 'İ' : f == 'ı' ? 'I' : f.toUpperCase();
  return up + t.substring(1);
}

/// Sohbet balonunun arka plan rengi — seviyeye göre.
///
/// Renkler **şeffaf**: oda arka planı balonun altından görünmeye devam eder, seviye yalnızca
/// hafif bir ton verir. Opak renkler oda temasını örtüyordu.
Color bubbleColorForLevel(int level) {
  if (level >= 60) return const Color(0x33F2B92A); // altın
  if (level >= 45) return const Color(0x33BE185D);
  if (level >= 30) return const Color(0x336D28D9);
  if (level >= 20) return const Color(0x331D4ED8);
  if (level >= 10) return const Color(0x330F766E);
  return const Color(0x30000000);
}

/// Kullanıcı nesnesinden balon rengi. Seviye okunamazsa 1 kabul edilir (en düşük ton).
Color bubbleColorOf(Map<String, dynamic>? user) =>
    bubbleColorForLevel((user?['coinLevel'] as num?)?.toInt() ?? 1);
