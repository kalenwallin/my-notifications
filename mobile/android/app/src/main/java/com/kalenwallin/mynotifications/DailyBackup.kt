package com.kalenwallin.mynotifications

import android.app.backup.BackupAgent
import android.app.backup.BackupDataInput
import android.app.backup.BackupDataOutput
import android.app.backup.BackupManager
import android.database.sqlite.SQLiteDatabase
import android.os.ParcelFileDescriptor
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Sends rules, history and recent images to the phone's Google backup.
 *
 * This is a key/value agent because Android runs those at least daily. Its file backup can wait a
 * week between runs, and skips this app because the notification listener counts as foreground.
 * Android allows 5 MB for one zip. The newest images that fit are added, and if the history alone
 * is ever too large its oldest half is left out. The Mac keeps everything.
 */
class DailyBackup : BackupAgent() {
    private val images get() = File(filesDir, "images")

    private fun pack(limit: Long): ByteArray {
        val copy = File(noBackupFilesDir, "inbox.copy.db")
        try {
            copy.delete()
            // The listener may be writing. VACUUM INTO copies one consistent moment.
            openOrCreateDatabase("inbox.db", 0, null).use { it.execSQL("VACUUM INTO ?", arrayOf(copy.path)) }
            var history = zip { add("databases/inbox.db", copy) }
            while (history.size > limit) {
                SQLiteDatabase.openDatabase(copy.path, null, SQLiteDatabase.OPEN_READWRITE).use {
                    it.execSQL("DELETE FROM events WHERE time < (SELECT time FROM events ORDER BY time LIMIT 1 OFFSET (SELECT count(*)/2 FROM events))")
                    it.execSQL("VACUUM")
                }
                val smaller = zip { add("databases/inbox.db", copy) }
                check(smaller.size < history.size) { "History does not fit in a backup" }
                history = smaller
            }
            var room = limit - history.size
            return zip {
                add("databases/inbox.db", copy)
                val theme = File(dataDir, "shared_prefs/appearance.xml")
                if (theme.exists()) add("shared_prefs/appearance.xml", theme)
                for (image in images.listFiles().orEmpty().sortedByDescending { it.lastModified() }) {
                    if (image.name.endsWith(".tmp")) continue
                    room -= image.length() + 512
                    if (room < 0) break
                    add("files/images/" + image.name, image)
                }
            }
        } finally { copy.delete() }
    }

    private fun zip(fill: ZipOutputStream.() -> Unit) =
        ByteArrayOutputStream().also { ZipOutputStream(it).use(fill) }.toByteArray()

    private fun ZipOutputStream.add(name: String, file: File) {
        // A fixed time keeps the zip identical while the files are.
        putNextEntry(ZipEntry(name).apply { time = 0 })
        file.inputStream().use { it.copyTo(this) }
        closeEntry()
    }

    override fun onBackup(old: ParcelFileDescriptor?, data: BackupDataOutput, new: ParcelFileDescriptor) {
        // Queue the next pass now, so backups continue even if the app is never opened.
        BackupManager(this).dataChanged()
        // Only upload when Android can encrypt the data with the screen lock.
        if (data.transportFlags and FLAG_CLIENT_SIDE_ENCRYPTION_ENABLED == 0) return
        val packed = pack((data.quota - 100_000).coerceAtMost(4_900_000))
        val hash = sha(packed)
        val last = old?.let { FileInputStream(it.fileDescriptor).readBytes() }
        if (last == null || !last.contentEquals(hash)) {
            data.writeEntityHeader(KEY, packed.size)
            data.writeEntityData(packed, packed.size)
        }
        FileOutputStream(new.fileDescriptor).write(hash)
    }

    override fun onRestore(data: BackupDataInput, appVersionCode: Int, new: ParcelFileDescriptor) {
        while (data.readNextHeader()) {
            if (data.key != KEY) { data.skipEntityData(); continue }
            val packed = ByteArray(data.dataSize)
            var read = 0
            while (read < packed.size) {
                val n = data.readEntityData(packed, read, packed.size - read)
                check(n > 0) { "Backup ended early" }
                read += n
            }
            ZipInputStream(packed.inputStream()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val file = File(dataDir, entry.name)
                    check(file.canonicalPath.startsWith(dataDir.canonicalPath + "/"))
                    file.parentFile!!.mkdirs()
                    file.outputStream().use { zip.copyTo(it) }
                }
            }
            forgetMissingImages()
            FileOutputStream(new.fileDescriptor).write(sha(packed))
        }
    }

    /** Sync reads every image still queued for the Mac, so drop the ones that were not backed up. */
    private fun forgetMissingImages() = openOrCreateDatabase("inbox.db", 0, null).use { db ->
        val queued = db.rawQuery("SELECT id FROM images WHERE pending<>0", null).use {
            buildList { while (it.moveToNext()) add(it.getString(0)) }
        }
        for (id in queued) if (!File(images, id).exists()) db.execSQL("DELETE FROM images WHERE id=?", arrayOf(id))
    }

    private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
    private companion object { const val KEY = "files" }
}
