#!/usr/bin/env python3
"""device_report.py birim testi: SENTETİK girdi üretir (ölçüm DEĞİLDİR), raporun doğru ayrıştırdığını ve sentetik
etiketini taşıdığını denetler. Kullanım: test_device_report.py"""
import json, pathlib, subprocess, sys, tempfile

here = pathlib.Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d)
    (d / "device.json").write_text(json.dumps({"synthetic": True, "manufacturer": "SENTETIK", "model": "TEST", "android": "0",
        "sdk": "0", "abi": "arm64-v8a", "soc": "-", "emulator": False, "baseline_sec": 60, "soak_sec": 120, "rate": 0,
        "routes": True, "date": "test"}))
    T = 1_000_000
    rows = ["t,epoch,pid,cpu_pct_of_one_core,rss_kb,battery_level,battery_temp_c,battery_current_ua,charging,thermal_status"]
    for i in range(0, 200, 5):
        cpu = 10.0 if i < 70 else 13.0
        rows.append(f"{i},{T + i},123,{cpu},{200000 + i},80,{30 + i / 100},-300000,hayir,0")
    (d / "samples.csv").write_text("\n".join(rows) + "\n")
    log = lambda t, k, v: f"{T + t}.000  123  123 I flutter : TRLIVE_PROBE {k} {json.dumps(v)}"
    lines = [log(1, "stats_after_mic", {"sampleRate": 48000, "channels": 1}),
             log(2, "phase", {"name": "baseline_start"}), log(62, "phase", {"name": "baseline_end"}),
             log(65, "check", {"ok": True, "what": "a"}), log(66, "check", {"ok": False, "what": "b"}),
             log(90, "perf_emulator", {"avgUs": 400, "maxUs": 2000, "overruns": 0, "frames": 2000}),
             log(91, "phase", {"name": "soak_start"})]
    for t in range(101, 191, 10):
        lines.append(log(t, "soak", {"sampleRate": 48000 if t < 150 else 16000, "state": "active", "reason": None,
                                      "badFormat": 0, "overruns": 0}))
    lines += [log(192, "phase", {"name": "soak_end"}), log(193, "soak_summary", {"growthMb": 1.0}),
              log(199, "done", {"result": "FAIL", "failures": ["b"]})]
    (d / "probe_log.txt").write_text("\n".join(lines) + "\n")
    (d / "routes.txt").write_text(f"{T + 95} route_start hoparlor\n{T + 140} route_start bluetooth\n{T + 185} route_start bitis\n")
    subprocess.run([sys.executable, str(here / "device_report.py"), str(d)], check=True, capture_output=True)
    s = json.loads((d / "summary.json").read_text())
    md = (d / "report.md").read_text()
    assert s["etiket"].startswith("SENTETİK"), s["etiket"]
    assert "SENTETİK TEST VERİSİ" in md
    assert s["cpu_tek_cekirdek_yuzde"]["rnnoise_kapali"]["ort"] == 10.0, s["cpu_tek_cekirdek_yuzde"]
    assert s["cpu_tek_cekirdek_yuzde"]["rnnoise_acik"]["ort"] == 13.0
    assert s["cpu_tek_cekirdek_yuzde"]["fark_ort"] == 3.0
    assert s["sonda"]["kontroller"] == "1/2" and s["sonda"]["sonuc"] == "FAIL"
    assert s["sonda"]["kanca_bicimi"] == {"sampleRate": 48000, "channels": 1}
    r = {x["yol"]: x for x in s["ses_yollari"]}
    assert r["hoparlor"]["kanca_hizlari"] == [48000] and r["bluetooth"]["kanca_hizlari"] == [16000], r
    assert "uçtan uca" in s["gecikme_ms"]["not"]
print("device_report testi: GEÇTİ (sentetik girdi)")
