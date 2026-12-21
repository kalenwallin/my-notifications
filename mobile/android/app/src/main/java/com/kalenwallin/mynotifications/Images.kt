package com.kalenwallin.mynotifications

import android.app.Notification
import android.app.Person
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlin.math.max
import kotlin.math.roundToInt

/** Copies notification artwork before it disappears with the notification. */
object Images {
    private const val ICON = 128
    private const val AVATAR = 192
    private const val PICTURE = 1024

    fun saveAppIcon(c: Context, pkg: String) = attempt {
        Inbox.saveImage("app-" + pkg, encode(c.packageManager.getApplicationIcon(pkg), ICON))
    }

    /** The photo or album art shown beside the text. */
    fun avatar(c: Context, n: Notification): String? {
        val extras = n.extras
        val icon = n.getLargeIcon()
            ?: extras.get("android.conversationIcon") as? Icon
            ?: lastMessage(extras)?.let { message ->
                if (Build.VERSION.SDK_INT >= 28) (message.get("sender_person") as? Person)?.icon else null
            }
        return icon?.let { save(c, it, AVATAR) }
    }

    /** An expanded picture, or an image sent in the latest message. */
    fun picture(c: Context, n: Notification): String? {
        val extras = n.extras
        val source = extras.get("android.picture") ?: extras.get("android.pictureIcon")
            ?: lastMessage(extras)?.takeIf { it.getString("type").orEmpty().startsWith("image/") }?.get("uri")
        return source?.let { save(c, it, PICTURE) }
    }

    private fun lastMessage(extras: Bundle) =
        extras.getParcelableArray("android.messages")?.lastOrNull() as? Bundle

    private fun save(c: Context, source: Any, size: Int): String? = attempt {
        val drawable = when (source) {
            is Bitmap -> BitmapDrawable(c.resources, source)
            is Icon -> source.loadDrawable(c)
            is Uri -> Icon.createWithContentUri(source).loadDrawable(c)
            else -> null
        }
        drawable?.let {
            val bytes = encode(it, size)
            val id = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { b -> "%02x".format(b) }
            Inbox.saveImage(id, bytes)
            id
        }
    }

    private fun encode(drawable: Drawable, size: Int): ByteArray {
        val source = (drawable as? BitmapDrawable)?.bitmap
        val width = (source?.width ?: drawable.intrinsicWidth).let { if (it > 0) it else size }
        val height = (source?.height ?: drawable.intrinsicHeight).let { if (it > 0) it else size }
        val scale = minOf(1f, size.toFloat() / max(width, height))
        val w = max(1, (width * scale).roundToInt())
        val h = max(1, (height * scale).roundToInt())
        val target = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        // Hardware bitmaps cannot be drawn on a software canvas.
        val soft = if (Build.VERSION.SDK_INT >= 26 && source?.config == Bitmap.Config.HARDWARE)
            BitmapDrawable(null, source.copy(Bitmap.Config.ARGB_8888, false)) else drawable
        soft.isFilterBitmap = true
        soft.setBounds(0, 0, w, h)
        soft.draw(Canvas(target))
        @Suppress("DEPRECATION")
        return ByteArrayOutputStream().also { target.compress(Bitmap.CompressFormat.WEBP, 85, it) }.toByteArray()
    }

    // Artwork is optional. A revoked URI or an oversized image must not lose the notification.
    private fun <T> attempt(block: () -> T): T? = try {
        block()
    } catch (e: Throwable) {
        android.util.Log.w("MyNotifications", "Image skipped: " + e.javaClass.simpleName)
        null
    }
}
