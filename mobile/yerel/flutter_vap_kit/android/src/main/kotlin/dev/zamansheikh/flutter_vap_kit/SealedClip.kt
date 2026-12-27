package dev.zamansheikh.flutter_vap_kit

import android.media.MediaDataSource
import android.media.MediaExtractor
import com.tencent.qgame.animplayer.file.IFileContainer
import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile

/**
 * TR Live: reads a clip that is kept sealed on disk: a 32 byte header, then the MP4 under ChaCha20 (RFC 8439, zero
 * nonce, counter from 1). Any part can be read on its own, so the clip is opened in memory while it plays and is never
 * written out in the clear. The same format: backend media_seal.service.js, tools/asset_cipher/lib/media_seal.dart.
 */
internal class SealedReader(file: File, key: ByteArray) : Closeable {
    private val raf = RandomAccessFile(file, "r")
    private val cipher = ChaCha20(key)

    /** Size of the MP4 inside. */
    val size: Long = raf.length() - HEADER

    /** Reads up to [count] bytes at [position]; -1 past the end. */
    @Synchronized
    fun read(position: Long, buffer: ByteArray, offset: Int, count: Int): Int {
        if (position < 0 || position >= size) return -1
        raf.seek(HEADER + position)
        val n = raf.read(buffer, offset, count)
        if (n > 0) cipher.xor(position, buffer, offset, n)
        return n
    }

    @Synchronized
    override fun close() = raf.close()

    private companion object {
        const val HEADER = 32L
    }
}

/** The clip as the system's extractor and frame grabber read it. */
internal class SealedSource(file: File, key: ByteArray) : MediaDataSource() {
    private val reader = SealedReader(file, key)

    override fun getSize(): Long = reader.size

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int =
        if (size == 0) 0 else reader.read(position, buffer, offset, size)

    override fun close() = reader.close()
}

/** The clip as the VAP player reads it. The player may start the same container again, so each use opens the file anew. */
internal class SealedContainer(private val file: File, private val key: ByteArray) : IFileContainer {
    private var reader: SealedReader? = null
    private var at = 0L

    override fun setDataSource(extractor: MediaExtractor) {
        val source = SealedSource(file, key)
        try {
            extractor.setDataSource(source) // the extractor closes it when it is released
        } catch (e: Throwable) {
            source.close()
            throw e
        }
    }

    override fun startRandomRead() {
        closeRandomRead()
        reader = SealedReader(file, key)
        at = 0
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        val n = reader?.read(at, b, off, len) ?: -1
        if (n > 0) at += n
        return n
    }

    override fun skip(pos: Long) {
        if (pos > 0) at += pos
    }

    override fun closeRandomRead() {
        reader?.close()
        reader = null
    }

    override fun close() {}
}

/** ChaCha20 key stream that can start anywhere. Not thread safe. */
internal class ChaCha20(key: ByteArray) {
    private val k = IntArray(8)
    private val b = IntArray(16)

    init {
        require(key.size == 32) { "key must be 32 bytes" }
        for (i in 0 until 8) {
            k[i] = (key[i * 4].toInt() and 255) or ((key[i * 4 + 1].toInt() and 255) shl 8) or
                ((key[i * 4 + 2].toInt() and 255) shl 16) or ((key[i * 4 + 3].toInt() and 255) shl 24)
        }
    }

    /**
     * XORs [count] bytes, the first of which is byte [position] of the stream. One loop over local variables: Android
     * compiles it to machine code while it runs, so a clip does not wait for slow interpreted code.
     */
    fun xor(position: Long, buffer: ByteArray, offset: Int, count: Int) {
        val k0 = k[0]; val k1 = k[1]; val k2 = k[2]; val k3 = k[3]
        val k4 = k[4]; val k5 = k[5]; val k6 = k[6]; val k7 = k[7]
        val b = b
        var counter = 1 + (position ushr 6).toInt()
        var skip = (position and 63).toInt()
        var at = offset
        val end = offset + count
        while (at < end) {
            var x0 = C0
            var x1 = C1
            var x2 = C2
            var x3 = C3
            var x4 = k0
            var x5 = k1
            var x6 = k2
            var x7 = k3
            var x8 = k4
            var x9 = k5
            var x10 = k6
            var x11 = k7
            var x12 = counter
            var x13 = 0
            var x14 = 0
            var x15 = 0
            var round = 0
            while (round < 10) {
                x0 += x4; x12 = (x12 xor x0).rotateLeft(16)
                x8 += x12; x4 = (x4 xor x8).rotateLeft(12)
                x0 += x4; x12 = (x12 xor x0).rotateLeft(8)
                x8 += x12; x4 = (x4 xor x8).rotateLeft(7)
                x1 += x5; x13 = (x13 xor x1).rotateLeft(16)
                x9 += x13; x5 = (x5 xor x9).rotateLeft(12)
                x1 += x5; x13 = (x13 xor x1).rotateLeft(8)
                x9 += x13; x5 = (x5 xor x9).rotateLeft(7)
                x2 += x6; x14 = (x14 xor x2).rotateLeft(16)
                x10 += x14; x6 = (x6 xor x10).rotateLeft(12)
                x2 += x6; x14 = (x14 xor x2).rotateLeft(8)
                x10 += x14; x6 = (x6 xor x10).rotateLeft(7)
                x3 += x7; x15 = (x15 xor x3).rotateLeft(16)
                x11 += x15; x7 = (x7 xor x11).rotateLeft(12)
                x3 += x7; x15 = (x15 xor x3).rotateLeft(8)
                x11 += x15; x7 = (x7 xor x11).rotateLeft(7)
                x0 += x5; x15 = (x15 xor x0).rotateLeft(16)
                x10 += x15; x5 = (x5 xor x10).rotateLeft(12)
                x0 += x5; x15 = (x15 xor x0).rotateLeft(8)
                x10 += x15; x5 = (x5 xor x10).rotateLeft(7)
                x1 += x6; x12 = (x12 xor x1).rotateLeft(16)
                x11 += x12; x6 = (x6 xor x11).rotateLeft(12)
                x1 += x6; x12 = (x12 xor x1).rotateLeft(8)
                x11 += x12; x6 = (x6 xor x11).rotateLeft(7)
                x2 += x7; x13 = (x13 xor x2).rotateLeft(16)
                x8 += x13; x7 = (x7 xor x8).rotateLeft(12)
                x2 += x7; x13 = (x13 xor x2).rotateLeft(8)
                x8 += x13; x7 = (x7 xor x8).rotateLeft(7)
                x3 += x4; x14 = (x14 xor x3).rotateLeft(16)
                x9 += x14; x4 = (x4 xor x9).rotateLeft(12)
                x3 += x4; x14 = (x14 xor x3).rotateLeft(8)
                x9 += x14; x4 = (x4 xor x9).rotateLeft(7)
                round++
            }
            b[0] = x0 + C0
            b[1] = x1 + C1
            b[2] = x2 + C2
            b[3] = x3 + C3
            b[4] = x4 + k0
            b[5] = x5 + k1
            b[6] = x6 + k2
            b[7] = x7 + k3
            b[8] = x8 + k4
            b[9] = x9 + k5
            b[10] = x10 + k6
            b[11] = x11 + k7
            b[12] = x12 + counter
            b[13] = x13
            b[14] = x14
            b[15] = x15
            while (skip < 64 && at < end) {
                buffer[at] = (buffer[at].toInt() xor (b[skip shr 2] ushr ((skip and 3) shl 3))).toByte()
                at++
                skip++
            }
            skip = 0
            counter++
        }
    }

    private companion object {
        const val C0 = 0x61707865
        const val C1 = 0x3320646e
        const val C2 = 0x79622d32
        const val C3 = 0x6b206574
    }
}
