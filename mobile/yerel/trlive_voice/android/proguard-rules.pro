# JNI: libtrlive_voice.so içindeki Java_com_trlive_trlive_1voice_VoiceEngine_* işlevleri sınıf/metot adına bağlıdır.
-keep class com.trlive.trlive_voice.** { *; }
-keepclasseswithmembernames class * { native <methods>; }
