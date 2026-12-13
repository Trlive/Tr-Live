#!/usr/bin/env python3
"""CI: derlenen APK'da trlive_voice paketlemesini denetler; sorun varsa çıkış kodu 1.

- Her ABI'de libtrlive_voice.so var.
- Her ABI'de TEK WebRTC kütüphanesi (libjingle_peerconnection_so.so) var; adında jingle/webrtc geçen başka .so yok
  (ikinci bir WebRTC kopyası paketlenmemiş).
- Model dosyaları assets/trlive_voice/ altında ve SHA-256'ları MODEL_SHA256SUMS ile aynı.
- libtrlive_voice.so VoiceEngine (11) ve SpatialPlayer (10) JNI sembollerini dışa açıyor (Java'daki native
  bildirimlerle aynı ad).
- ELF LOAD bölümleri 16 KB hizalı (Android 15+ 16 KB sayfa cihazları).
- VoiceEngine, SpatialPlayer ve TrliveVoicePlugin sınıfları dex içinde.
Kullanım: inspect_apk.py <apk> <MODEL_SHA256SUMS> <llvm-readelf>
"""
import hashlib
import pathlib
import re
import subprocess
import sys
import tempfile
import zipfile

apk, sums, readelf = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
JNI = ["VoiceEngine_" + n for n in (
    "nativeCreate", "nativeDestroy", "nativeSelfTest", "nativeSetEnabled", "nativeSetBudget", "nativeClearAutoDisable",
    "nativeSetChannels", "nativeProcess", "nativeStats", "nativeSetMusicMode", "nativeSetMusicBleed")] + \
      ["SpatialPlayer_" + n for n in (
          "nativeSpCreate", "nativeSpDestroy", "nativeSpSetMode", "nativeSpAttach", "nativeSpDetach", "nativeSpSetSource",
          "nativeSpSetActive", "nativeSpPush", "nativeSpRender", "nativeSpStats")]
problems: list[str] = []
lines = [f"#### {pathlib.Path(apk).name}"]

z = zipfile.ZipFile(apk)


def data_offset(info: zipfile.ZipInfo) -> int:
    """Dosya verisinin APK içindeki gerçek konumu (yerel başlıktaki ad + ek alan uzunluğundan)."""
    with open(apk, "rb") as f:
        f.seek(info.header_offset)
        h = f.read(30)
    return info.header_offset + 30 + int.from_bytes(h[26:28], "little") + int.from_bytes(h[28:30], "little")


names = z.namelist()
abis = sorted({n.split("/")[1] for n in names if n.startswith("lib/") and n.count("/") == 2})
lines.append(f"- ABI: {', '.join(abis) or 'YOK'}")
if not abis:
    problems.append("APK'da yerel kütüphane yok")

with tempfile.TemporaryDirectory() as tmp:
    for abi in abis:
        sos = [n.split("/")[2] for n in names if n.startswith(f"lib/{abi}/") and n.endswith(".so")]
        webrtc = [s for s in sos if re.search(r"jingle|webrtc", s, re.I)]
        ok_tv = "libtrlive_voice.so" in sos
        if not ok_tv:
            problems.append(f"{abi}: libtrlive_voice.so yok")
        if webrtc != ["libjingle_peerconnection_so.so"]:
            problems.append(f"{abi}: WebRTC kütüphaneleri beklenenden farklı: {webrtc}")
        detail = ""
        if ok_tv:
            info = z.getinfo(f"lib/{abi}/libtrlive_voice.so")
            path = pathlib.Path(tmp) / f"{abi}.so"
            path.write_bytes(z.read(info))
            syms = subprocess.run([readelf, "--dyn-syms", "-W", str(path)], capture_output=True, text=True).stdout
            missing = [j for j in JNI if f"Java_com_trlive_trlive_1voice_{j}" not in syms]
            if missing:
                problems.append(f"{abi}: eksik JNI sembolü: {missing}")
            seg = subprocess.run([readelf, "-lW", str(path)], capture_output=True, text=True).stdout
            aligns = {int(a, 16) for a in re.findall(r"^\s*LOAD\s.*\s(0x[0-9a-f]+)\s*$", seg, re.M)}
            if not aligns or min(aligns) < 0x4000:
                problems.append(f"{abi}: ELF LOAD hizalaması 16 KB değil: {sorted(hex(a) for a in aligns)}")
            stored = info.compress_type == zipfile.ZIP_STORED
            zalign = data_offset(info) % 16384 == 0 if stored else None
            jg = z.getinfo(f"lib/{abi}/libjingle_peerconnection_so.so") if webrtc else None
            jalign = data_offset(jg) % 16384 == 0 if jg is not None and jg.compress_type == zipfile.ZIP_STORED else None
            detail = (f" · {info.file_size // 1024} KB · JNI {len(JNI) - len(missing)}/{len(JNI)} · ELF hizalama "
                      f"{', '.join(hex(a) for a in sorted(aligns))} · zip: {'sıkıştırmasız' if stored else 'sıkıştırılmış'}"
                      + (f", 16 KB hizalı={zalign} (karşılaştırma: WebRTC .so {jalign})" if stored else ""))
        lines.append(f"- {abi}: libtrlive_voice.so={'var' if ok_tv else 'YOK'} · WebRTC: {webrtc}{detail}")

for line in sums.read_text().split("\n"):
    if not line.strip():
        continue
    want, fname = line.split()
    entry = f"assets/trlive_voice/{fname}"
    if entry not in names:
        problems.append(f"model yok: {entry}")
        lines.append(f"- {fname}: YOK")
        continue
    got = hashlib.sha256(z.read(entry)).hexdigest()
    if got != want:
        problems.append(f"model SHA-256 farklı: {fname}")
    lines.append(f"- {fname}: SHA-256 {'aynı' if got == want else 'FARKLI'} ({got[:16]}…)")

dex = b"".join(z.read(n) for n in names if re.fullmatch(r"classes\d*\.dex", n))
for cls in (b"Lcom/trlive/trlive_voice/VoiceEngine;", b"Lcom/trlive/trlive_voice/SpatialPlayer;",
            b"Lcom/trlive/trlive_voice/TrliveVoicePlugin;"):
    found = cls in dex
    if not found:
        problems.append(f"dex içinde yok: {cls.decode()}")
    lines.append(f"- {cls.decode()}: {'var' if found else 'YOK'}")

lines.append(f"- Sonuç: {'GEÇTİ' if not problems else 'KALDI'}")
for p in problems:
    lines.append(f"  - ❌ {p}")
print("\n".join(lines) + "\n")
sys.exit(1 if problems else 0)
