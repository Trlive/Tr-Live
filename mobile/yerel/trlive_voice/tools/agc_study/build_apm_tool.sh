#!/usr/bin/env bash
# Gerçek WebRTC APM ile kontrollü ölçüm aracını derler (Linux x86_64).
# 1) LiveKit'in yayımladığı libwebrtc (etiket webrtc-a545de4, linux-x64-release) indirilir, SHA-256 doğrulanır.
# 2) libwebrtc.a içindeki "WebRTC source stamp" Android'de kullanılan io.github.webrtc-sdk:android:150.7871.04
#    AAR'ıyla AYNI olmalı (2026-06-01T04:07:44); değilse durur (m150 dışı bir APM ile ölçüm yapılmaz).
# 3) tv_core (RNNoise motoru, cihazdakiyle aynı C kodu) native/ CMake ile derlenir ve araca bağlanır.
# Gerekenler: curl, unzip, cmake, clang++ >= 20 (Chromium libc++ başlıkları için). Kullanım: build_apm_tool.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; NATIVE="$(cd "$HERE/../../native" && pwd)"; B="$HERE/build"; mkdir -p "$B"
TAG=webrtc-a545de4; ZIP=webrtc-linux-x64-release.zip
ZIP_SHA=2ece73b9a72a2cacd73d0c62ac3a414e202f37885c3c8f49dddb43c1443ac0bd
STAMP_EXPECTED="WebRTC source stamp 2026-06-01T04:07:44"
CXX="${CXX:-$(command -v clang++-20 || command -v clang++)}"; CC="${CC:-$(command -v clang-20 || command -v clang)}"
cd "$B"
[ -f "$ZIP" ] || curl -fsSL -o "$ZIP" "https://github.com/livekit/rust-sdks/releases/download/$TAG/$ZIP"
echo "$ZIP_SHA  $ZIP" | sha256sum -c -
[ -d libwebrtc ] || { unzip -q "$ZIP" -d libwebrtc; }
X="$B/libwebrtc/linux-x64-release"; I="$X/include"
STAMP="$(strings "$X/lib/libwebrtc.a" | grep -m1 "WebRTC source stamp" || true)"
[ "$STAMP" = "$STAMP_EXPECTED" ] || { echo "HATA: kaynak damgası '$STAMP' (beklenen '$STAMP_EXPECTED')"; exit 1; }
echo "libwebrtc: $STAMP (Android m150 AAR ile aynı)"
cmake -S "$NATIVE" -B tv -DCMAKE_C_COMPILER="$CC" -DCMAKE_BUILD_TYPE=Release >/dev/null && cmake --build tv --target tv_core -j >/dev/null
DEFS=$(head -1 "$X/webrtc.ninja" | grep -oE -- "-D[A-Za-z0-9_]+(=[^ ]+)?" | grep -v "CR_CLANG_REVISION\|_FORTIFY_SOURCE" | tr '\n' ' ')
# shellcheck disable=SC2086
"$CXX" -O2 -std=c++20 -w -nostdinc++ -isystem"$I/third_party/libc++/src/include" -isystem"$I/third_party/libc++abi/src/include" \
  -I"$I/buildtools/third_party/libc++" -I"$I" -I"$I/third_party/abseil-cpp" -I"$NATIVE" $DEFS -c "$HERE/apm_m150_tool.cc" -o apm_m150_tool.o
"$CXX" -fuse-ld=lld -nostdlib++ apm_m150_tool.o tv/libtv_core.a "$X/lib/libwebrtc.a" -lpthread -ldl -lm -o apm_m150_tool
echo "derlendi: $B/apm_m150_tool"
