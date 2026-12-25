#!/usr/bin/env bash
# JNI köprüsü + eklentinin Java mantığı: masaüstü JVM testi (gerçek libtrlive_voice, taklit Android/WebRTC sınıfları).
# Gerçek cihaz testi YERİNE GEÇMEZ. Kullanım: tests/jni/run.sh <tv_core derleme dizini> <rnnoise02_default.bin>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
plugin="$(cd "$here/../../.." && pwd)"
build="$(cd "$1" && pwd)"
model="$2"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
jh="${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")}"
cc="${CC:-cc}"
"$cc" -shared -fPIC -O2 -Wall -Wextra -Werror -I"$jh/include" -I"$jh/include/linux" -I"$plugin/native" \
  -o "$out/libtrlive_voice.so" "$plugin/android/src/main/cpp/tv_jni.c" "$build/libtv_core.a" -lm
src="$plugin/android/src/main/java/com/trlive/trlive_voice"
javac -nowarn -d "$out/classes" $(find "$here/stubs" -name '*.java') \
  "$src/VoiceEngine.java" "$src/SpatialPlayer.java" "$src/WebRtcLookup.java" "$src/FrameGrabber.java" "$here/SpatialJniTest.java" "$here/FrameGrabberTest.java"
java -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -cp "$out/classes" com.trlive.trlive_voice.FrameGrabberTest
java -Xcheck:jni -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Djava.library.path="$out" -cp "$out/classes" com.trlive.trlive_voice.SpatialJniTest "$model"
