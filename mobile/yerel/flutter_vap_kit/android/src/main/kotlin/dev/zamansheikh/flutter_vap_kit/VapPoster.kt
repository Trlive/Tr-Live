package dev.zamansheikh.flutter_vap_kit

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer

/**
 * Renders the first frame of a VAP clip as a transparent PNG.
 *
 * A VAP file is an ordinary MP4 whose picture holds the colour image and its
 * alpha mask side by side. Where each one sits is described by a JSON `vapc`
 * box inside the file. This reads that box, grabs the first video frame and
 * merges the two regions into one image with real transparency.
 */
internal object VapPoster {

    /** Returns PNG bytes, or null when the file carries no `vapc` layout. [key]: the clip is sealed on disk. */
    fun render(file: File, key: ByteArray?): ByteArray? {
        val info = readInfo(file, key) ?: return null
        val width = info.optInt("w")
        val height = info.optInt("h")
        val rgb = info.optJSONArray("rgbFrame") ?: return null
        val alpha = info.optJSONArray("aFrame") ?: return null
        if (width <= 0 || height <= 0 || rgb.length() < 4 || alpha.length() < 4) return null

        val retriever = MediaMetadataRetriever()
        val sealed = key?.let { SealedSource(file, it) }
        val frame: Bitmap = try {
            if (sealed == null) retriever.setDataSource(file.path) else retriever.setDataSource(sealed)
            retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        } finally {
            retriever.release()
            sealed?.close()
        } ?: return null

        val source = if (frame.config == Bitmap.Config.ARGB_8888) frame
        else frame.copy(Bitmap.Config.ARGB_8888, false)
        val sw = source.width
        val sh = source.height

        // The decoder may hand back a frame scaled from the coded size; map the
        // layout rectangles through that scale.
        val scaleX = sw.toFloat() / info.optInt("videoW", sw).coerceAtLeast(1)
        val scaleY = sh.toFloat() / info.optInt("videoH", sh).coerceAtLeast(1)

        val rx = rgb.getInt(0) * scaleX
        val ry = rgb.getInt(1) * scaleY
        val rw = rgb.getInt(2) * scaleX
        val rh = rgb.getInt(3) * scaleY
        val ax = alpha.getInt(0) * scaleX
        val ay = alpha.getInt(1) * scaleY
        val aw = alpha.getInt(2) * scaleX
        val ah = alpha.getInt(3) * scaleY

        val pixels = IntArray(sw * sh)
        source.getPixels(pixels, 0, sw, 0, 0, sw, sh)

        val out = IntArray(width * height)
        for (y in 0 until height) {
            val cy = (ry + (y + 0.5f) * rh / height).toInt().coerceIn(0, sh - 1)
            val my = (ay + (y + 0.5f) * ah / height).toInt().coerceIn(0, sh - 1)
            for (x in 0 until width) {
                val cx = (rx + (x + 0.5f) * rw / width).toInt().coerceIn(0, sw - 1)
                val mx = (ax + (x + 0.5f) * aw / width).toInt().coerceIn(0, sw - 1)
                val colour = pixels[cy * sw + cx]
                // The mask is greyscale; any channel carries the alpha value.
                val a = (pixels[my * sw + mx] shr 16) and 0xFF
                // TR Live: the colour half is premultiplied (that is how the player composites it), while a Bitmap
                // takes straight colour. Without dividing, the still had darker soft edges than the moving clip.
                out[y * width + x] =
                    if (a == 0) 0
                    else (a shl 24) or
                        (straight((colour shr 16) and 0xFF, a) shl 16) or
                        (straight((colour shr 8) and 0xFF, a) shl 8) or
                        straight(colour and 0xFF, a)
            }
        }

        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.setPixels(out, 0, width, 0, 0, width, height)
        val bytes = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)
        bitmap.recycle()
        if (source !== frame) source.recycle()
        frame.recycle()
        return bytes.toByteArray()
    }

    private fun straight(channel: Int, alpha: Int): Int = minOf(255, (channel * 255 + alpha / 2) / alpha)

    /** The `info` object of the file's `vapc` box, or null if there is none. */
    private fun readInfo(file: File, key: ByteArray?): JSONObject? {
        if (!file.exists()) return null
        if (key != null) {
            return SealedReader(file, key).use { r -> findInfo(r.size) { at, into -> r.read(at, into, 0, into.size) == into.size } }
        }
        return RandomAccessFile(file, "r").use { raf ->
            findInfo(raf.length()) { at, into ->
                raf.seek(at)
                raf.read(into) == into.size
            }
        }
    }

    /** [fill] reads as many bytes as the buffer holds at an offset; false when the file ends before that. */
    private fun findInfo(length: Long, fill: (Long, ByteArray) -> Boolean): JSONObject? {
        val head = ByteArray(8)
        var offset = 0L
        // Top-level MP4 boxes: [4-byte size][4-byte type][payload].
        while (offset + 8 <= length) {
            if (!fill(offset, head)) return null
            val box = ByteBuffer.wrap(head)
            var size = box.int.toLong() and 0xFFFFFFFFL
            val type = String(head, 4, 4, Charsets.ISO_8859_1)
            var header = 8L
            if (size == 1L) {
                if (!fill(offset + 8, head)) return null
                size = ByteBuffer.wrap(head).long
                header = 16L
            } else if (size == 0L) {
                size = length - offset
            }
            if (size < header) return null

            if (type == "vapc") {
                val payload = size - header
                if (payload <= 0 || payload > 4 * 1024 * 1024) return null
                val json = ByteArray(payload.toInt())
                return if (fill(offset + header, json)) JSONObject(String(json, Charsets.UTF_8)).optJSONObject("info") else null
            }
            offset += size
        }
        return null
    }
}
