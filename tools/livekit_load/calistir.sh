#!/usr/bin/env bash
# Kullanım: AUD=10 ./calistir.sh <dinleyici> <süre>   (ör. AUD=10 ./calistir.sh 300 60s)
# Önce: yerel livekit-server (aynı sürüm, v1.13.11) test.yaml ile çalışıyor olmalı; trload derlenmiş olmalı (README).
set -euo pipefail
cd "$(dirname "$0")"
P=$(pgrep -f "livekit-server --config" | head -1)
( while sleep 5; do ps -o %cpu=,rss= -p "$P"; done ) > "mon_$1.txt" & M=$!
LK_API_KEY=${LK_API_KEY:-devkey} LK_API_SECRET=${LK_API_SECRET:?test sunucusunun sırrı} \
  timeout 900 ./trload -audio "${AUD:-10}" -subs "$1" -dur "$2" > "load_$1.txt" 2> "err_$1.txt" || true
kill $M
sed 's/\x1b\[[0-9;]*m//g' "load_$1.txt" | grep -E "Total" | tail -1
sort -n "mon_$1.txt" | awk '{c[NR]=$1; r=$2>r?$2:r} END{print "sunucu CPU% medyan:",c[int(NR/2)+1]," en yüksek:",c[NR]," RSS en yüksek MB:",int(r/1024)}'
