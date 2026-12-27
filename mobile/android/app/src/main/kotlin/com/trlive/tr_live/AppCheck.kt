package com.trlive.tr_live

import android.content.Context
import android.os.Build
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityException
import com.google.android.play.core.integrity.StandardIntegrityManager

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
