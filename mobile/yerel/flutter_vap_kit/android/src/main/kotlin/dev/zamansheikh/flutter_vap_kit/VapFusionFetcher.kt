package dev.zamansheikh.flutter_vap_kit

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import com.tencent.qgame.animplayer.inter.IFetchResource
import com.tencent.qgame.animplayer.mix.Resource
import java.util.Locale

/**
 * Supplies pictures and text for a clip's fusion slots (Tencent VAP "mix").
 *
 * VAP asks for every slot on its decoder thread while the clip is being
 * prepared and then blocks with `Object.wait()` — no timeout — until each
 * request is answered. So every request here is answered at once, from
 * memory: the content arrives with the play call, already downloaded by
 * Dart. A slot with no content, or a picture that cannot be decoded, is
 * answered with `null`; VAP then draws that slot empty and plays on.
 */
internal class VapFusionFetcher : IFetchResource {

    /** Content of one play request. Keys are normalised tags (see [norm]). */
    class Content(
        val images: Map<String, ByteArray>,
        val texts: Map<String, String>,
        val round: Boolean,
    ) {
        companion object {
            private const val MAX_ENTRIES = 8
            private const val MAX_IMAGE_BYTES = 512 * 1024
            private const val MAX_TEXT = 64

            /** Reads the `fusion` play argument; null when there is nothing usable. */
            fun from(arg: Map<String, Any?>?): Content? {
                if (arg == null) return null
                val images = HashMap<String, ByteArray>()
                (arg["images"] as? Map<*, *>)?.forEach { (k, v) ->
                    if (images.size >= MAX_ENTRIES) return@forEach
                    val key = (k as? String)?.let(::norm) ?: return@forEach
                    val bytes = v as? ByteArray ?: return@forEach
                    if (key.isNotEmpty() && bytes.isNotEmpty() && bytes.size <= MAX_IMAGE_BYTES) images[key] = bytes
                }
                val texts = HashMap<String, String>()
                (arg["texts"] as? Map<*, *>)?.forEach { (k, v) ->
                    if (texts.size >= MAX_ENTRIES) return@forEach
                    val key = (k as? String)?.let(::norm) ?: return@forEach
                    val text = (v as? String)?.take(MAX_TEXT) ?: return@forEach
                    if (key.isNotEmpty() && text.isNotEmpty()) texts[key] = text
                }
                if (images.isEmpty() && texts.isEmpty()) return null
                return Content(images, texts, arg["round"] as? Boolean ?: true)
            }
        }
    }

    /** Set on the main thread before `startPlay`, read on the decoder thread. */
    @Volatile
    var content: Content? = null

    override fun fetchImage(resource: Resource, result: (Bitmap?) -> Unit) {
        val c = content
        val bytes = c?.images?.get(norm(resource.tag))
        val bitmap = if (bytes == null) {
            null
        } else {
            try {
                decode(bytes, c.round)
            } catch (_: Throwable) {
                // Out of memory or a broken file: the slot stays empty, the clip plays.
                null
            }
        }
        result(bitmap)
    }

    override fun fetchText(resource: Resource, result: (String?) -> Unit) {
        result(content?.texts?.get(norm(resource.tag)))
    }

    override fun releaseResource(resources: List<Resource>) {
        // The bitmaps were made for this clip only (decode() returns a fresh one each time).
        resources.forEach { r ->
            try {
                r.bitmap?.let { if (!it.isRecycled) it.recycle() }
            } catch (_: Throwable) {
            }
        }
    }

    companion object {
        private const val MAX_SIDE = 256

        /** `[sImg1]` → `simg1`, `Sender-Avatar` → `senderavatar` (same rule as the Dart side). */
        fun norm(tag: String): String =
            tag.lowercase(Locale.ROOT).filterNot { it == '[' || it == ']' || it == '_' || it == '-' || it.isWhitespace() }

        /** Decodes at most [MAX_SIDE] px on the longest side, ARGB_8888 (VAP rejects ALPHA_8). */
        private fun decode(bytes: ByteArray, round: Boolean): Bitmap? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= MAX_SIDE && bounds.outHeight / (sample * 2) >= MAX_SIDE) sample *= 2
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val src = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
            if (!round) return src
            val side = minOf(src.width, src.height)
            val out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
            val shader = BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            // Centre-crop the square, then draw it through a circle.
            val m = android.graphics.Matrix()
            m.setTranslate(-(src.width - side) / 2f, -(src.height - side) / 2f)
            shader.setLocalMatrix(m)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader }
            Canvas(out).drawCircle(side / 2f, side / 2f, side / 2f, paint)
            src.recycle()
            return out
        }
    }
}
