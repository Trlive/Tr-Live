import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// ---- Kalıcı imza (v2.178; ayrıntı: docs/ANDROID_IMZA_VE_DERLEME.md) ----
// android/key.properties ve anahtar dosyası depoda YOKTUR (android/.gitignore). Yalnız CI'da, şifreli
// .github/signing/upload.jks.enc dosyası ile KEYSTORE_PASSWORD gizli değerinden o derleme için oluşturulur ve sonda silinir.
// Dağıtım derlemeleri (apk_build.yml, apk_imzali.yml) TRLIVE_IMZA_ZORUNLU=1 verir: anahtar yoksa derleme DURUR, debug
// anahtarına düşülmez. Yerel geliştirmede (değişken yok, key.properties yok) release derlemesi debug anahtarıyla imzalanır;
// böyle bir APK dağıtılmaz.
val imzaAyarDosyasi = rootProject.file("key.properties")
val imzaAyari = Properties()
if (imzaAyarDosyasi.exists()) {
    imzaAyarDosyasi.inputStream().use { imzaAyari.load(it) }
}
val imzaZorunlu = System.getenv("TRLIVE_IMZA_ZORUNLU") == "1"
if (imzaZorunlu && !imzaAyarDosyasi.exists()) {
    throw GradleException(
        "TRLIVE_IMZA_ZORUNLU=1 ama android/key.properties yok: kalıcı imza anahtarı hazırlanmadı. " +
            "Debug anahtarıyla dağıtım APK'sı üretilmez (docs/ANDROID_IMZA_VE_DERLEME.md).",
    )
}
fun imzaDegeri(ad: String): String =
    imzaAyari.getProperty(ad)?.takeIf { it.isNotEmpty() }
        ?: throw GradleException("android/key.properties içinde '$ad' yok")

// Yalnız test: apk_build.yml "allow_http" kutusu TRLIVE_ALLOW_HTTP=true verir; release derlemesine http (cleartext) izni
// ekleyen küçük manifest katmanı (src/http_test) devreye girer. Varsayılan derlemede bu katman YOKTUR.
val httpTestIzni = System.getenv("TRLIVE_ALLOW_HTTP") == "true"

// Doğrudan APK'da yalnız istenen işlemci mimarileri kalır (ör. "arm64-v8a"). `--target-platform` yalnız Flutter'ın kendi
// kütüphanelerini süzer; eklentilerin (WebRTC vb.) 32 bit ve x86 kütüphaneleri pakete yine girer. Böyle bir APK 32 bit
// telefona kurulur ama Flutter motoru olmadığı için açılışta çöker. Play paketi (AAB) bu değişkeni VERMEZ: Play her
// telefona kendi mimarisini yollar.
val apkAbileri = System.getenv("TRLIVE_APK_ABILER").orEmpty().split(",").map { it.trim() }.filter { it.isNotEmpty() }

android {
    namespace = "com.trlive.tr_live"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        // Telefon bildirimi eklentisi (flutter_local_notifications) "core library desugaring" ister.
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.trlive.tr_live"
        minSdk = 24
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (imzaAyarDosyasi.exists()) {
            create("release") {
                storeFile = file(imzaDegeri("storeFile"))
                storePassword = imzaDegeri("storePassword")
                keyAlias = imzaDegeri("keyAlias")
                keyPassword = imzaDegeri("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig =
                if (imzaAyarDosyasi.exists()) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    if (apkAbileri.isNotEmpty()) {
        packaging {
            jniLibs.excludes += listOf("armeabi-v7a", "arm64-v8a", "x86", "x86_64").filterNot { it in apkAbileri }.map { "lib/$it/**" }
        }
    }

    if (httpTestIzni) {
        sourceSets.getByName("release").manifest.srcFile("src/http_test/AndroidManifest.xml")
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
    // Değiştirilmiş kopyayı Google'ın onayıyla tanımak için (AppCheck.kt).
    implementation("com.google.android.play:integrity:1.7.0")
}
