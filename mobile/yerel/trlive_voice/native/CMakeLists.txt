# TR Live Voice Engine — ortak C çekirdeği.
# Android: android/build.gradle bu dosyayı externalNativeBuild ile derler (libtrlive_voice.so).
# Masaüstü: `cmake -S . -B build -DTV_BUILD_TESTS=ON && cmake --build build && ctest --test-dir build`
cmake_minimum_required(VERSION 3.10)
project(trlive_voice C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

set(RN ${CMAKE_CURRENT_SOURCE_DIR}/rnnoise)
set(RN_SOURCES
  ${RN}/src/denoise.c
  ${RN}/src/rnn.c
  ${RN}/src/pitch.c
  ${RN}/src/kiss_fft.c
  ${RN}/src/celt_lpc.c
  ${RN}/src/nnet.c
  ${RN}/src/nnet_default.c
  ${RN}/src/rnnoise_tables.c
  ${RN}/src/parse_lpcnet_weights.c
  ${RN}/src/rnnoise_data_init.c)

add_library(tv_core STATIC tv_engine.c tv_resample.c tv_scene.c tv_spatial.c ${RN_SOURCES})
target_include_directories(tv_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR} ${RN}/include PRIVATE ${RN}/src)
# USE_WEIGHTS_FILE: model koda gömülmez; ikili model dosyası (assets) çalışma anında yüklenir.
target_compile_definitions(tv_core PRIVATE USE_WEIGHTS_FILE=1 RNNOISE_BUILD=1)
set_target_properties(tv_core PROPERTIES POSITION_INDEPENDENT_CODE ON)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
  target_compile_options(tv_core PRIVATE -O2 -fvisibility=hidden -Wno-unused-function -Wno-cpp)
endif()
# libm: Linux ve Android NDK'da her zaman var (find_library çapraz derlemede bulamayabiliyor).
if(UNIX)
  target_link_libraries(tv_core PUBLIC m)
endif()

if(ANDROID)
  add_library(trlive_voice SHARED ${CMAKE_CURRENT_SOURCE_DIR}/../android/src/main/cpp/tv_jni.c)
  target_link_libraries(trlive_voice tv_core log)
  # 16 KB sayfa boyutlu Android 15+ cihazlar için hizalama (Google Play şartı).
  target_link_options(trlive_voice PRIVATE "-Wl,-z,max-page-size=16384")
endif()

option(TV_BUILD_TESTS "Masaüstü birim testleri ve araçlar" OFF)
if(TV_BUILD_TESTS)
  enable_testing()
  add_executable(tv_tests tests/test_engine.c)
  target_link_libraries(tv_tests tv_core)
  # Sahne sınıflandırıcı + akıllı müzik koruma
  add_executable(tv_scene_tests tests/test_scene.c)
  target_link_libraries(tv_scene_tests tv_core)
  # 3D uzamsal ses (pthread: üretici/tüketici eşzamanlılık testi)
  find_package(Threads REQUIRED)
  add_executable(tv_spatial_tests tests/test_spatial.c)
  target_link_libraries(tv_spatial_tests tv_core Threads::Threads)
  add_executable(tv_eval tests/tv_eval.c)
  target_link_libraries(tv_eval tv_core)
  add_executable(tv_cli tests/tv_cli.c)
  target_link_libraries(tv_cli tv_core)
  set(TV_ASSETS ${CMAKE_CURRENT_SOURCE_DIR}/../android/src/main/assets/trlive_voice)
  add_test(NAME tv_engine COMMAND tv_tests ${TV_ASSETS}/rnnoise02_default.bin ${TV_ASSETS}/rnnoise02_little.bin)
  # Gerileme: ayrılan bellek sıfır DEĞİLKEN (Android scudo gibi) de çalışmalı. glibc MALLOC_PERTURB_ yeni ayrılan
  # belleği çöple doldurur; başlatılmamış alan kullanan kod burada çöker (bkz. rnnoise/patches/0002).
  add_test(NAME tv_engine_dirty_malloc COMMAND tv_tests ${TV_ASSETS}/rnnoise02_default.bin ${TV_ASSETS}/rnnoise02_little.bin)
  set_tests_properties(tv_engine_dirty_malloc PROPERTIES ENVIRONMENT "MALLOC_PERTURB_=165")
  add_test(NAME tv_scene COMMAND tv_scene_tests ${TV_ASSETS}/rnnoise02_default.bin)
  add_test(NAME tv_scene_dirty_malloc COMMAND tv_scene_tests ${TV_ASSETS}/rnnoise02_default.bin)
  set_tests_properties(tv_scene_dirty_malloc PROPERTIES ENVIRONMENT "MALLOC_PERTURB_=165")
  add_test(NAME tv_spatial COMMAND tv_spatial_tests)
  add_test(NAME tv_spatial_dirty_malloc COMMAND tv_spatial_tests)
  set_tests_properties(tv_spatial_dirty_malloc PROPERTIES ENVIRONMENT "MALLOC_PERTURB_=165")
endif()
