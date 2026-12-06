#!/usr/bin/env python3
"""device_measure.sh çıktısından rapor üretir (report.md + summary.json).

Girdi klasörü: device.json, samples.csv, probe_log.txt (logcat -v epoch), isteğe bağlı routes.txt.
Fazlar sonda günlüğündeki "phase" satırlarından çıkarılır: baseline (RNNoise KAPALI), soak (RNNoise AÇIK).
Yalnız ölçülen değerler yazılır; ölçülemeyen alan "ölçülemedi" olarak kalır. Emülatör ise rapor bunu başlıkta belirtir.
Kullanım: device_report.py <klasör>
"""
import csv
import json
import pathlib
import re
import statistics
import sys

out = pathlib.Path(sys.argv[1])
dev = json.loads((out / "device.json").read_text())
LINE = re.compile(r"^\s*(\d+)\.\d+.*TRLIVE_PROBE (\S+) (.*)$")

events = []  # (epoch, key, value)
for line in (out / "probe_log.txt").read_text(errors="replace").splitlines():
    m = LINE.match(line)
    if not m:
        continue
    try:
        val = json.loads(m.group(3))
    except json.JSONDecodeError:
        val = m.group(3)
    events.append((int(m.group(1)), m.group(2), val))


def phase_time(name):
    for t, k, v in events:
        if k == "phase" and isinstance(v, dict) and v.get("name") == name:
            return t
    return None


samples = []
with open(out / "samples.csv") as f:
    for r in csv.DictReader(f):
        samples.append(r)


def num(r, k):
    try:
        return float(r[k])
    except (KeyError, TypeError, ValueError):
        return None


def window(t0, t1, key):
    if t0 is None or t1 is None:
        return []
    return [v for r in samples if t0 <= int(r["epoch"]) <= t1 and (v := num(r, key)) is not None]


def stat(vals):
    if not vals:
        return None
    return {"ort": round(statistics.mean(vals), 2), "en_az": round(min(vals), 2), "en_cok": round(max(vals), 2), "n": len(vals)}


b0, b1 = phase_time("baseline_start"), phase_time("baseline_end")
s0, s1 = phase_time("soak_start"), phase_time("soak_end")
# Isınma: fazların ilk 15 s'si CPU ortalamasına katılmaz.
cpu_base = stat(window(b0 + 15 if b0 else None, b1, "cpu_pct_of_one_core"))
cpu_ai = stat(window(s0 + 15 if s0 else None, s1, "cpu_pct_of_one_core"))
summary = {
    "cihaz": dev,
    "etiket": ("SENTETİK TEST VERİSİ — ölçüm değildir" if dev.get("synthetic")
               else "EMÜLATÖR — gerçek cihaz değildir" if dev.get("emulator") else "GERÇEK CİHAZ"),
    "cpu_tek_cekirdek_yuzde": {"rnnoise_kapali": cpu_base, "rnnoise_acik": cpu_ai,
                               "fark_ort": round(cpu_ai["ort"] - cpu_base["ort"], 2) if cpu_base and cpu_ai else None},
    "rss_kb": {"rnnoise_kapali": stat(window(b0, b1, "rss_kb")), "rnnoise_acik": stat(window(s0, s1, "rss_kb"))},
    "pil_sicakligi_c": {"rnnoise_kapali": stat(window(b0, b1, "battery_temp_c")), "rnnoise_acik": stat(window(s0, s1, "battery_temp_c"))},
    "pil_akimi_ua": {"rnnoise_kapali": stat(window(b0, b1, "battery_current_ua")), "rnnoise_acik": stat(window(s0, s1, "battery_current_ua"))},
    "pil_seviyesi": {"bas": num(samples[0], "battery_level") if samples else None,
                     "son": num(samples[-1], "battery_level") if samples else None},
    "sarj_oluyordu": sorted({r.get("charging") for r in samples if r.get("charging")}),
    "termal_durum": sorted({r.get("thermal_status") for r in samples if r.get("thermal_status")}),
}

checks = [v for _, k, v in events if k == "check"]
done = [v for _, k, v in events if k == "done"]
perf = [v for _, k, v in events if k == "perf_emulator"]
soak = [v for _, k, v in events if k == "soak"]
soak_sum = [v for _, k, v in events if k == "soak_summary"]
start_rate = [v for _, k, v in events if k == "stats_after_mic"]
summary["sonda"] = {
    "sonuc": done[-1].get("result") if done else "TAMAMLANMADI",
    "basarisiz": done[-1].get("failures") if done else None,
    "kontroller": f"{sum(1 for c in checks if c.get('ok'))}/{len(checks)}",
    "kanca_bicimi": {k: start_rate[-1].get(k) for k in ("sampleRate", "channels")} if start_rate else None,
    "cerceve_islem_suresi_us_20s": {k: perf[-1].get(k) for k in ("avgUs", "maxUs", "overruns", "frames")} if perf else None,
    "uzun_sure": soak_sum[-1] if soak_sum else None,
}
# Algoritmik gecikme: RNNoise 10 ms çerçeve (480 örnek @ 48 kHz) + işlem süresi; 16/32 kHz kanca yolunda yeniden
# örnekleyici gecikmesi eklenir. Ağızdan kulağa uçtan uca gecikme bu kitle ÖLÇÜLMEZ (döngü donanımı gerekir).
sr = (start_rate[-1] or {}).get("sampleRate") if start_rate else None
summary["gecikme_ms"] = {
    "rnnoise_cerceve": 10.0,
    "islem_ort": round(perf[-1]["avgUs"] / 1000, 3) if perf else None,
    "not": "uçtan uca (ağızdan kulağa) gecikme ölçülmedi" + ("" if sr == 48000 else f"; kanca {sr} Hz: yeniden örnekleyici gecikmesi eklenir"),
}

routes = []
rp = out / "routes.txt"
if rp.exists():
    marks = [ln.split() for ln in rp.read_text().splitlines() if ln.strip()]
    for i, (t, _, name) in enumerate(marks):
        if name == "bitis":
            continue
        t0 = int(t) + 10
        t1 = int(marks[i + 1][0]) if i + 1 < len(marks) else t0 + 80
        win = [v for e, k, v in events if k == "soak" and t0 <= e <= t1]
        routes.append({
            "yol": name,
            "ornek": len(win),
            "kanca_hizlari": sorted({w.get("sampleRate") for w in win}),
            "durumlar": sorted({w.get("state") for w in win}),
            "bicim_disi_artis": (win[-1]["badFormat"] - win[0]["badFormat"]) if len(win) > 1 else None,
            "asim_artis": (win[-1]["overruns"] - win[0]["overruns"]) if len(win) > 1 else None,
            "geri_donus_nedeni": sorted({w.get("reason") for w in win if w.get("reason")}),
        })
summary["ses_yollari"] = routes or "ölçülmedi (--routes kullanılmadı)"
(out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1))


def fmt(s):
    return "ölçülemedi" if not s else f"ort {s['ort']} · en az {s['en_az']} · en çok {s['en_cok']} (n={s['n']})"


md = [f"# RNNoise cihaz ölçümü — {summary['etiket']}", "",
      f"- Cihaz: {dev['manufacturer']} {dev['model']} · Android {dev['android']} (API {dev['sdk']}) · {dev['abi']} · SoC {dev['soc']}",
      f"- Tarih: {dev['date']} · temel faz {dev['baseline_sec']} s · uzun süreli oda {dev['soak_sec']} s · zorlanan hız: {dev['rate'] or 'yok (cihaz varsayılanı)'}",
      f"- Sonda: **{summary['sonda']['sonuc']}** · kontroller {summary['sonda']['kontroller']}"
      + (f" · başarısız: {summary['sonda']['basarisiz']}" if summary['sonda']['basarisiz'] else ""),
      f"- Kancanın gördüğü biçim: {summary['sonda']['kanca_bicimi']}", "",
      "| Ölçüm | RNNoise KAPALI | RNNoise AÇIK |", "|---|---|---|",
      f"| CPU (% tek çekirdek, süreç) | {fmt(cpu_base)} | {fmt(cpu_ai)} |",
      f"| RSS (kB) | {fmt(summary['rss_kb']['rnnoise_kapali'])} | {fmt(summary['rss_kb']['rnnoise_acik'])} |",
      f"| Pil sıcaklığı (°C) | {fmt(summary['pil_sicakligi_c']['rnnoise_kapali'])} | {fmt(summary['pil_sicakligi_c']['rnnoise_acik'])} |",
      f"| Pil akımı (µA, işaret cihaza göre) | {fmt(summary['pil_akimi_ua']['rnnoise_kapali'])} | {fmt(summary['pil_akimi_ua']['rnnoise_acik'])} |",
      "", f"- CPU farkı (ortalama): {summary['cpu_tek_cekirdek_yuzde']['fark_ort']}",
      f"- Pil seviyesi: {summary['pil_seviyesi']['bas']} → {summary['pil_seviyesi']['son']} · şarj oluyordu: {summary['sarj_oluyordu']}"
      " (USB ile şarj olurken akım/pil değerleri gerçek tüketimi göstermez; pil ölçümü için adb tcpip ile kablosuz çalıştırın)",
      f"- Termal durum(lar): {summary['termal_durum']}",
      f"- Çerçeve işlem süresi (20 s): {summary['sonda']['cerceve_islem_suresi_us_20s']}",
      f"- Uzun süreli oda: {summary['sonda']['uzun_sure']}",
      f"- Gecikme: RNNoise çerçevesi {summary['gecikme_ms']['rnnoise_cerceve']} ms + işlem ort. {summary['gecikme_ms']['islem_ort']} ms; {summary['gecikme_ms']['not']}",
      "", "## Ses yolları", ""]
if routes:
    md += ["| Yol | Örnek | Kanca hızı | Durum | Biçim dışı artış | Aşım artışı | Geri dönüş nedeni |", "|---|---|---|---|---|---|---|"]
    md += [f"| {r['yol']} | {r['ornek']} | {r['kanca_hizlari']} | {r['durumlar']} | {r['bicim_disi_artis']} | {r['asim_artis']} | {r['geri_donus_nedeni']} |" for r in routes]
else:
    md.append("Ölçülmedi (--routes kullanılmadı).")
md += ["", "Dinleme kalitesi (doğallık, kelime kaybı) bu kitle ÖLÇÜLMEZ; ses kaydedilmez."]
(out / "report.md").write_text("\n".join(md) + "\n")
print("\n".join(md))
