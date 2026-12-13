#!/usr/bin/env bash
# Yerel geliştirme kurulumu.
# Android: mobile/android klasörü DEPODA KALICIDIR (v2.178); üretilmez, değiştirilmez. Ayarların yerinde olduğu
#          tools/android_ayar_denetimi.py ile denetlenir.
# iOS: ios/ klasörü depoda yok; yoksa üretilir ve izin açıklamaları eklenir (iOS derlemesi bu aşamada engelli).
set -euo pipefail
cd "$(dirname "$0")"
command -v flutter >/dev/null || { echo "Flutter bulunamadı."; exit 1; }
python3 tools/android_ayar_denetimi.py
[ -d ios ] || flutter create --platforms=ios --org com.trlive --project-name tr_live .

python3 - <<'PY'
import pathlib
# ---- iOS izinleri ----
p = pathlib.Path('ios/Runner/Info.plist')
if p.exists():
    s = p.read_text()
    keys = {
      'NSMicrophoneUsageDescription': 'Odalarda konuşabilmeniz için mikrofon gerekir.',
      'NSCameraUsageDescription': 'Görüntülü odalarda yayın yapabilmeniz için kamera gerekir.',
      'NSPhotoLibraryUsageDescription': 'Profil fotoğrafı seçebilmeniz için galeri erişimi gerekir.',
    }
    add = ''.join(f'\t<key>{k}</key>\n\t<string>{v}</string>\n' for k, v in keys.items() if k not in s)
    if 'UIBackgroundModes' not in s:
        add += '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>\n'
    if add:
        i = s.rfind('</dict>')
        s = s[:i] + add + s[i:]
        p.write_text(s)
    print('iOS izinleri tamam.')
PY
echo "Bitti. iOS platform sürümünü (13.0) SETUP.md'ye göre kontrol edin."
