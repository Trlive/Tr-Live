package com.trlive.tr_live

import android.content.Context
import android.os.Build
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityException
import com.google.android.play.core.integrity.StandardIntegrityManager
import java.io.File

/** Uygulama özgünlük denetiminin telefon tarafı. Kararı Dart (services/app_integrity.dart) ve sunucu verir. */
internal object AppCheck {
    /** Paket adı ve uygulamayı kuran program (Google Play: com.android.vending; elle kurulduysa tarayıcı, dosya yöneticisi ya da null). */
    fun source(ctx: Context): Map<String, String?> {
        val by = try {
            if (Build.VERSION.SDK_INT >= 30) {
                ctx.packageManager.getInstallSourceInfo(ctx.packageName).installingPackageName
            } else {
                @Suppress("DEPRECATION")
                ctx.packageManager.getInstallerPackageName(ctx.packageName)
            }
        } catch (e: Exception) {
            null
        }
        return mapOf("pkg" to ctx.packageName, "installer" to by)
    }

    /**
     * Android'in yalnız bu uygulamaya (bu imza anahtarına) verdiği kimliğin özeti. Donanım kimliği değildir: IMEI, seri numarası,
     * MAC ve reklam kimliği okunmaz. Uygulama silinip kurulunca aynı kalır, fabrika ayarına dönünce değişir. Kendisi telefondan çıkmaz.
     */
    @android.annotation.SuppressLint("HardwareIds")
    fun deviceKey(ctx: Context): String? {
        val id = try {
            android.provider.Settings.Secure.getString(ctx.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
        } catch (e: Exception) {
            null
        }
        if (id.isNullOrBlank()) return null
        return java.security.MessageDigest.getInstance("SHA-256").digest("trlive-device:$id".toByteArray()).joinToString("") { "%02x".format(it) }
    }

    private val hookFile = Regex("frida|xposed|lsposed|lspd|lspatch|edxp|libgadget", RegexOption.IGNORE_CASE)

    /** Android'in klasörlere verdiği rastgele adlar ("~~Xy3lspd…=="): içlerinde benzer harfler geçebilir, bakılmaz. */
    private val randomName = Regex("[^/@]*==")

    /**
     * Çalışan uygulamanın içine girip dosya ve anahtarları okuyan bir araç (Frida, Xposed türü) bağlı mı.
     * Yalnız kendi sürecimize yüklenen dosyaların ve iş parçacıklarının adına bakılır; adını gizleyen araç görülmez.
     */
    fun watched(proc: File = File("/proc/self")): Boolean {
        fun sure(look: () -> Boolean) = try { look() } catch (e: Exception) { false } // okunamadı: yok sayılır
        return sure { File(proc, "maps").useLines { l -> l.any { '/' in it && hookFile.containsMatchIn(it.replace(randomName, "")) } } } ||
            File(proc, "task").listFiles().orEmpty().any { t ->
                sure { File(t, "comm").readText().trim().let { it == "gum-js-loop" || it.startsWith("frida") || it.startsWith("pool-frida") } }
            }
    }

    /**
     * Google'ın imzaladığı özgünlük belgesi (Play Integrity): imzayı telefondaki Google Play okur, kopya bunu taklit edemez.
     * [bind] belgeyi bu hesaba bağlar; Google'a yalnız özeti gider. Belge alınamazsa hata kodu döner, uygulama sürer
     * (Google hizmeti olmayan telefon, ağ yok, Play Console'da proje bağlı değil).
     */
    fun token(ctx: Context, project: Long, bind: String, done: (token: String?, error: String?) -> Unit) {
        fun failed(e: Throwable) =
            done(null, if (e is StandardIntegrityException) e.errorCode.toString() else e.javaClass.simpleName)
        try {
            val hash = java.security.MessageDigest.getInstance("SHA-256").digest(bind.toByteArray()).joinToString("") { "%02x".format(it) }
            IntegrityManagerFactory.createStandard(ctx.applicationContext)
                .prepareIntegrityToken(StandardIntegrityManager.PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(project).build())
                .addOnFailureListener { failed(it) }
                .addOnSuccessListener { provider ->
                    try {
                        provider.request(StandardIntegrityManager.StandardIntegrityTokenRequest.builder().setRequestHash(hash).build())
                            .addOnFailureListener { failed(it) }
                            .addOnSuccessListener { done(it.token(), null) }
                    } catch (e: Throwable) { // dinleyicinin içindeki hata uygulamayı kapatırdı
                        failed(e)
                    }
                }
        } catch (e: Throwable) {
            failed(e)
        }
    }
}
