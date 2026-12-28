package com.trlive.tr_live

import android.annotation.TargetApi
import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Debug

/**
 * Yerel (C / C++) çökmenin dökümü: Android 12+ bunu protobuf olarak verir (AOSP debuggerd/proto/tombstone.proto). Yalnız
 * hata türü, iletisi ve çöken iş parçacığının ilk satırları alınır; bellek içeriği ve kayıtçılar okunmaz.
 */
internal object NativeTrace {
    private const val FRAMES = 10

    private class Field(val no: Int, val num: Long, val from: Int, val to: Int)

    /** [from, to) aralığındaki alanlar. Bozuk veride okunabilen kadarı. */
    private fun fields(b: ByteArray, from: Int, to: Int): List<Field> {
        val out = ArrayList<Field>()
        var at = from
        fun varint(): Long {
            var v = 0L
            var shift = 0
            while (at < to && shift < 64) {
                val c = b[at++].toInt()
                v = v or ((c and 127).toLong() shl shift)
                if (c and 128 == 0) return v
                shift += 7
            }
            at = to + 1
            return 0
        }
        while (at < to) {
            val tag = varint()
            if (at > to) break
            val no = (tag ushr 3).toInt()
            when ((tag and 7).toInt()) {
                0 -> { val v = varint(); if (at <= to) out.add(Field(no, v, 0, 0)) }
                1 -> at += 8
                2 -> {
                    val n = varint()
                    if (at > to || n < 0 || n > to - at) return out
                    out.add(Field(no, 0, at, at + n.toInt()))
                    at += n.toInt()
                }
                5 -> at += 4
                else -> return out
            }
        }
        return out
    }

    fun text(b: ByteArray): String? {
        fun str(f: Field?) = if (f == null) "" else String(b, f.from, f.to - f.from)
        val top = fields(b, 0, b.size)
        val tid = top.firstOrNull { it.no == 6 }?.num ?: return null
        val signal = top.firstOrNull { it.no == 10 }?.let { fields(b, it.from, it.to) } ?: emptyList()
        val out = StringBuilder()
        out.append(str(signal.firstOrNull { it.no == 2 })).append(' ').append(str(signal.firstOrNull { it.no == 4 }))
        top.firstOrNull { it.no == 14 }?.let { out.append("\n").append(str(it).take(160)) }
        for (entry in top) {
            if (entry.no != 16) continue
            val pair = fields(b, entry.from, entry.to)
            if (pair.firstOrNull { it.no == 1 }?.num != tid) continue
            val thread = pair.firstOrNull { it.no == 2 } ?: continue
            val body = fields(b, thread.from, thread.to)
            out.append("\niş parçacığı ").append(str(body.firstOrNull { it.no == 2 }))
            for (f in body.filter { it.no == 4 }.take(FRAMES)) {
                val frame = fields(b, f.from, f.to)
                val lib = str(frame.firstOrNull { it.no == 6 }).substringAfterLast('/')
                val pc = java.lang.Long.toHexString(frame.firstOrNull { it.no == 1 }?.num ?: 0)
                out.append("\n").append(lib).append('+').append(pc).append(' ').append(str(frame.firstOrNull { it.no == 4 }).take(60))
            }
            break
        }
        return out.toString().trim()
    }
}

/** Uygulamanın bellek dökümü (MB), sistemin kapanış kaydına eklenir: en çok 128 bayt, yalnız Android 11+. */
internal object MemNote {
    @Volatile private var busy = false

    fun write(ctx: Context, head: String) {
        if (Build.VERSION.SDK_INT < 30 || busy) return
        busy = true
        Thread {
            try {
                put(ctx, head)
            } catch (e: Throwable) {
            } finally {
                busy = false
            }
        }.start()
    }

    @TargetApi(30)
    private fun put(ctx: Context, head: String) {
        val m = Debug.MemoryInfo()
        Debug.getMemoryInfo(m)
        fun mb(name: String) = (m.getMemoryStat("summary.$name")?.toIntOrNull() ?: 0) / 1024
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return
        val free = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val text = head + " java" + mb("java-heap") + " yerel" + mb("native-heap") + " grafik" + mb("graphics") + " kod" + mb("code") +
            " diger" + mb("private-other") + " toplam" + mb("total-pss") + " bos" + free.availMem / 1048576 + "/" + free.totalMem / 1048576
        am.setProcessStateSummary(text.toByteArray().let { if (it.size > 128) it.copyOf(128) else it })
    }
}
