package com.kalenwallin.mynotifications

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.provider.Settings
import android.util.Base64
import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.util.LruCache
import com.facebook.react.*
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.*
import java.io.File
import java.net.*
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

object Inbox {
    private lateinit var db: SQLiteDatabase
    private lateinit var config: JSONObject
    lateinit var images: File
    private val worker = Executors.newSingleThreadScheduledExecutor()
    @Volatile var status = "Waiting for Mac"
    @Volatile var connected = false

    @Synchronized fun init(c: Context) {
        if (::db.isInitialized) return
        config = JSONObject(c.assets.open("pair.json").bufferedReader().use { it.readText() })
        db = c.openOrCreateDatabase("inbox.db", 0, null)
        db.execSQL("CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,time INTEGER,data TEXT,pending INTEGER)")
        db.execSQL("CREATE INDEX IF NOT EXISTS recent ON events(time DESC)")
        db.execSQL("CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY,data TEXT,pending INTEGER)")
        db.execSQL("CREATE TABLE IF NOT EXISTS state(cursor INTEGER)")
        // Image bytes live in files. pending holds a version so a replacement during sync is still sent.
        db.execSQL("CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,pending INTEGER)")
        images=File(c.filesDir,"images").apply { mkdirs() }
        db.execSQL("INSERT INTO state SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM state)")
        db.execSQL("CREATE INDEX IF NOT EXISTS activeKey ON events(json_extract(data,'$.activeKey'))")
        // Older builds recorded every Samsung charging tick. Keep the raw rows for export.
        db.execSQL("DROP VIEW IF EXISTS history")
        db.execSQL("""CREATE VIEW history AS
 SELECT * FROM events WHERE id NOT IN (
   SELECT id FROM (
     SELECT id,time,json_extract(data,'$.tracked') AS tracked,
            lead(time) OVER (ORDER BY time,json_extract(data,'$.tracked'),id) AS nextTime
     FROM events WHERE id NOT LIKE 'fb-%'
       AND json_extract(data,'$.pkg')='com.android.systemui'
       AND json_extract(data,'$.channel')='CHR'
       AND json_extract(data,'$.matched') IS NULL
   ) WHERE tracked IS NULL AND nextTime-time <= 120000
 )
 -- System UI posts this for the media player. Android never shows it as a notification.
 AND NOT (json_extract(data,'$.pkg') IS 'com.android.systemui'
   AND json_extract(data,'$.channel') IS 'MediaOngoingActivity')
 AND id NOT IN (
   -- Gmail's group header copies its only email. Keep the email, which is the one that alerts.
   SELECT id FROM (
     SELECT id,time,alert,rank,
            max(rank) OVER (PARTITION BY title,body,channel ORDER BY time
              RANGE BETWEEN 1000 PRECEDING AND 1000 FOLLOWING) AS best,
            -- The header can copy an older email again once the others are gone.
            max(CASE WHEN alert THEN ended END) OVER (PARTITION BY title,body,channel ORDER BY time) AS shownUntil
     FROM (
       SELECT id,time,
              json_extract(data,'$.title') AS title,
              json_extract(data,'$.body') AS body,
              json_extract(data,'$.channel') AS channel,
              json_extract(data,'$.alert') IS NOT NULL AS alert,
              CASE WHEN json_extract(data,'$.activeKey') IS NULL
                THEN coalesce(json_extract(data,'$.ended'),time) ELSE 9e15 END AS ended,
              (json_extract(data,'$.alert') IS NOT NULL)||(json_extract(data,'$.activeKey') IS NOT NULL)
                ||(json_extract(data,'$.matched') IS NOT NULL)||id AS rank
       FROM events WHERE json_extract(data,'$.pkg')='com.google.android.gm'
     )
   ) WHERE NOT alert AND (rank<best OR time<=shownUntil)
 )""")
        worker.scheduleWithFixedDelay({ sync() },0,30,TimeUnit.SECONDS)
        Thread({ watchDismissals() },"dismissals").apply { isDaemon=true }.start()
    }

    fun rows(sql:String, args:Array<String> = emptyArray()) = JSONArray().apply {
        db.rawQuery(sql,args).use { while(it.moveToNext()) put(JSONObject(it.getString(0))) }
    }
    fun rules() = rows("SELECT data FROM rules WHERE json_extract(data,'$.deleted') IS NULL ORDER BY rowid ASC")
    fun count() = android.database.DatabaseUtils.queryNumEntries(db,"history")
    fun save(r:JSONObject) {
        // Sync inserts rules in display order. Update in place so edits keep that order.
        db.execSQL("""
            INSERT INTO rules(id,data,pending) VALUES(?,?,1)
            ON CONFLICT(id) DO UPDATE SET data=excluded.data, pending=1
        """, arrayOf(r.getString("id"),r.toString()))
        refresh()
    }
    fun add(e:JSONObject, pending:Int) {
        db.execSQL("INSERT OR IGNORE INTO events VALUES(?,?,?,?)",arrayOf(e.getString("id"),e.getLong("time"),e.toString(),pending))
    }
    fun current(key:String): JSONObject? =
        rows("SELECT data FROM events WHERE json_extract(data,'$.activeKey')=?",arrayOf(key)).optJSONObject(0)

    fun event(id:String): JSONObject? = rows("SELECT data FROM events WHERE id=?",arrayOf(id)).optJSONObject(0)

    fun store(event:JSONObject) {
        db.execSQL("INSERT OR REPLACE INTO events VALUES(?,?,?,1)",
            arrayOf(event.getString("id"),event.getLong("time"),event.toString()))
    }

    /** Records the rule that is about to dismiss an active notification. Archiving keeps it. */
    fun match(id:String, rule:String) {
        val event=event(id) ?: return
        if(event.has("activeKey")) store(event.put("matched",rule))
    }

    fun archive(event:JSONObject) {
        event.remove("activeKey")
        event.put("ended",System.currentTimeMillis())
        store(event)
    }

    fun reconcile(keys:Set<String>) {
        val active=rows("SELECT data FROM events WHERE json_extract(data,'$.activeKey') IS NOT NULL")
        for(i in 0 until active.length()) {
            val event=active.getJSONObject(i)
            if(event.getString("activeKey") !in keys) archive(event)
        }
    }

    fun saveImage(id:String, bytes:ByteArray) {
        val file=File(images,id)
        if(file.exists() && file.readBytes().contentEquals(bytes)) return
        val temp=File(images,id+".tmp")
        temp.writeBytes(bytes)
        check(temp.renameTo(file))
        db.execSQL("INSERT OR REPLACE INTO images VALUES(?,?)",arrayOf<Any>(id,System.nanoTime() or 1L))
    }

    fun packages() = db.rawQuery("SELECT DISTINCT json_extract(data,'$.pkg') FROM events",null).use {
        buildList { while(it.moveToNext()) it.getString(0)?.let(::add) }
    }

    private fun pendingImages() = db.rawQuery("SELECT id,pending FROM images WHERE pending<>0 LIMIT 10",null).use {
        buildList { while(it.moveToNext()) add(it.getString(0) to it.getLong(1)) }
    }

    private val queued = AtomicBoolean()
    fun refresh() {
        if(queued.compareAndSet(false,true)) worker.execute { queued.set(false); sync() }
    }

    private fun post(path:String, input:JSONObject, timeout:Int):JSONObject {
        val conn=URL("http://"+config.getString("host")+":3028"+path).openConnection() as HttpURLConnection
        conn.connectTimeout=5000
        conn.readTimeout=timeout
        conn.instanceFollowRedirects=false
        conn.setRequestProperty("Authorization","Bearer "+config.getString("key"))
        conn.setRequestProperty("Content-Type","application/json")
        conn.doOutput=true
        conn.outputStream.use { it.write(input.toString().toByteArray()) }
        return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
    }

    /** Keeps a request open to the Mac, which answers when a notification is dismissed there. */
    private fun watchDismissals() {
        var done=JSONArray()
        while(true) try {
            if(Listener.live==null) { Thread.sleep(1000); continue }
            // The Mac answers within 50 seconds even when there is nothing to dismiss.
            val result=post("/dismissals",JSONObject().put("done",done),65000)
            val ids=result.getJSONArray("ids")
            val snooze=result.optJSONArray("snooze") ?: JSONArray()
            val snoozed=(0 until snooze.length()).map { snooze.getString(it) }
            // Rules that caused a dismissal, by notification ID. Older servers leave this out.
            val rules=result.optJSONObject("rules") ?: JSONObject()
            done=JSONArray()
            // Android may have reconnected the listener during the wait. Unconfirmed IDs are sent again.
            val listener=Listener.live ?: continue
            for(i in 0 until ids.length()) {
                listener.dismiss(ids.getString(i),ids.getString(i) in snoozed,rules.optString(ids.getString(i)))
                done.put(ids.getString(i))
            }
        } catch(e:Exception) {
            android.util.Log.w("MyNotifications","Dismissals: "+e.javaClass.simpleName)
            Thread.sleep(15000)
        }
    }
    private fun sync() {
        try {
            do {
                val cursor = android.database.DatabaseUtils.longForQuery(db,"SELECT cursor FROM state",null)
                val changes=rows("SELECT data FROM rules WHERE pending=1")
                val events=rows("SELECT data FROM events WHERE pending=1 LIMIT 100")
                // Read after events so every image they mention is already listed.
                val images=pendingImages()
                val files=JSONArray()
                images.forEach { (id) ->
                    files.put(JSONObject().put("id",id).put("data",Base64.encodeToString(File(this.images,id).readBytes(),Base64.NO_WRAP)))
                }
                val input=JSONObject().put("cursor",cursor).put("changes",changes).put("events",events).put("images",files)
                val result=post("/api",input,15000)
                // Older servers ignore images. Keep them queued until one confirms.
                val imagesSaved=result.optBoolean("imagesSaved")
                db.beginTransaction()
                try {
                    for(i in 0 until events.length()) db.execSQL("UPDATE events SET pending=0 WHERE id=? AND data=?",arrayOf(events.getJSONObject(i).getString("id"),events.getJSONObject(i).toString()))
                    if(imagesSaved) images.forEach { (id,version) -> db.execSQL("UPDATE images SET pending=0 WHERE id=? AND pending=?",arrayOf<Any>(id,version)) }
                    for(i in 0 until changes.length()) db.execSQL("DELETE FROM rules WHERE pending=1 AND data=?",arrayOf(changes.getJSONObject(i).toString()))
                    db.execSQL("DELETE FROM rules WHERE pending=0")
                    val rules=result.getJSONArray("rules")
                    for(i in 0 until rules.length()) {
                        val r=rules.getJSONObject(i)
                        db.execSQL("INSERT OR IGNORE INTO rules VALUES(?,?,0)",arrayOf(r.getString("id"),r.toString()))
                    }
                    val batch=result.getJSONArray("events")
                    for(i in 0 until batch.length()) add(batch.getJSONObject(i),0)
                    db.execSQL("UPDATE state SET cursor=?",arrayOf(result.getLong("cursor")))
                    db.setTransactionSuccessful()
                } finally { db.endTransaction() }
                status="Synced · "+count()+" notifications"
            } while(result.getBoolean("more") || events.length()==100 || (imagesSaved && images.size==10))
        } catch(e:Exception) {
            status="Offline · saved locally"
            android.util.Log.w("MyNotifications",e.javaClass.simpleName)
        }
    }
}

class Listener: NotificationListenerService() {
    // Image work stays off the main thread. One thread keeps posts and removals in order.
    companion object {
        private val worker = Executors.newSingleThreadExecutor()
        @Volatile var live: Listener? = null
            private set
        // Android cannot save these to disk. They work after a notification is gone, until this process ends.
        private val taps = LruCache<String,PendingIntent>(200)

        /** Does what tapping the notification does. Returns false if that is no longer possible. */
        fun open(c:Context, id:String):Boolean {
            val tap=taps.get(id) ?: return false
            val options=ActivityOptions.makeBasic()
            // Android 14 needs the sender to allow the other app to come to the front.
            if(Build.VERSION.SDK_INT>=34) options.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
            try { tap.send(c,0,null,null,null,null,options.toBundle()) }
            catch(e:PendingIntent.CanceledException) { taps.remove(id); return false }
            live?.opened(id)
            return true
        }
    }

    /** Android leaves it to whoever sends the tap to clear notifications that ask for it. */
    private fun opened(id:String) {
        val key=Inbox.event(id)?.optString("activeKey").orEmpty()
        val target=activeNotifications.orEmpty().find { it.key==key } ?: return
        if(target.notification.flags and Notification.FLAG_AUTO_CANCEL != 0) dismiss(id,false,"")
    }

    override fun onListenerConnected() {
        Inbox.init(this)
        Inbox.connected=true
        live=this
        // A reconnect reports current state, not a new post. Never replay dismissal actions.
        val snapshot=activeNotifications ?: return
        worker.execute {
            Inbox.reconcile(snapshot.map { it.key }.toSet())
            snapshot.forEach { record(it, false) }
            Inbox.packages().forEach { Images.saveAppIcon(this,it) }
            Inbox.refresh()
        }
    }
    override fun onListenerDisconnected() {
        // A late disconnect must not hide a newer connection.
        if(live===this) { live=null; Inbox.connected=false }
    }

    /**
     * Removes a notification that was dismissed on the Mac or that a new rule is based on.
     * A newer message under its key stays. Android only lets ongoing ones be snoozed.
     * rule is the new rule's ID, or empty for a plain dismissal.
     */
    fun dismiss(id:String, snooze:Boolean, rule:String) {
        val key=Inbox.event(id)?.optString("activeKey").orEmpty()
        val active=activeNotifications.orEmpty()
        val target=active.find { it.key==key } ?: return
        if(target.isOngoing && !snooze) return
        // Queued before the removal, which the same worker archives.
        if(rule.isNotEmpty()) worker.execute { Inbox.match(id,rule) }
        if(target.isOngoing) {
            snoozeNotification(key, 86400000L)
            return
        }
        cancelNotification(key)
        // Android keeps an app's group header after its last child is removed this way.
        val rest=active.filter { it.groupKey==target.groupKey && it.key!=key }
        if(rest.all { it.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0 })
            rest.forEach { cancelNotification(it.key) }
    }
    override fun onNotificationRemoved(s:StatusBarNotification) {
        worker.execute { Inbox.current(s.key)?.let {
            Inbox.archive(it)
            if(it.has("alert")) Inbox.refresh()
        } }
    }
    override fun onNotificationPosted(s:StatusBarNotification) { worker.execute { record(s,true) } }

    private fun record(s:StatusBarNotification, applyRules:Boolean) {
        val n=s.notification
        val pkg=s.packageName
        val fields=mapOf("android.title" to n.extras.getCharSequence("android.title")?.toString().orEmpty(),
            "android.text" to n.extras.getCharSequence("android.text")?.toString().orEmpty(),
            "android.bigText" to n.extras.getCharSequence("android.bigText")?.toString().orEmpty(),
            "filterbox.field.CHANNEL_ID" to n.channelId.orEmpty())
        val text=fields.values.take(3).joinToString("\n")
        val app=runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg,0)).toString() }.getOrDefault(pkg)
        val event=JSONObject().put("id",UUID.randomUUID().toString()).put("time",s.postTime)
            .put("pkg",pkg).put("app",app).put("title",fields["android.title"])
            .put("body",fields["android.bigText"].orEmpty().ifBlank { fields["android.text"].orEmpty() })
            .put("channel",n.channelId)
        event.put("activeKey",s.key).put("tracked",true)
        if(s.isOngoing) event.put("ongoing",true)
        // Copy images before a rule dismisses the notification and revokes access to them.
        Images.saveAppIcon(this,pkg)
        event.put("avatar",Images.avatar(this,n)).put("image",Images.picture(this,n))
        val previous=Inbox.current(s.key)
        if (previous != null) {
            val unchanged=listOf("title","body","channel").all { previous.optString(it)==event.optString(it) }
            val charging=pkg=="com.android.systemui" && s.tag=="charging_state"
            // Retain distinct messages even when the app reuses its notification ID.
            if (unchanged || charging) {
                event.put("id",previous.getString("id")).put("time",previous.getLong("time"))
                if(previous.has("matched")) event.put("matched",previous.getString("matched"))
                // An app refreshing the same content is not a new alert.
                for(k in listOf("alert","silent")) if(previous.has(k)) event.put(k,true)
                for(k in listOf("avatar","image"))
                    if(!event.has(k) && previous.has(k)) event.put(k,previous.getString(k))
                if(unchanged && !applyRules) {
                    n.contentIntent?.let { taps.put(event.getString("id"),it) }
                    if(!same(previous,event)) Inbox.store(event)
                    return
                }
            } else Inbox.archive(previous)
        }
        n.contentIntent?.let { taps.put(event.getString("id"),it) }
        if (applyRules) {
            applyFilters(s,event,text,fields)
            if(event.getString("id")!=previous?.getString("id") && alerts(s)) {
                event.put("alert",true)
                if(silent(s)) event.put("silent",true)
            }
            if(event.has("matched")) event.remove("alert")
        }
        if (previous==null || !same(previous,event)) Inbox.store(event)
        // Tell the Mac now if its alerts change. Everything else waits for the next poll.
        if (event.has("alert") || previous?.has("alert")==true) Inbox.refresh()
    }

    /** Whether the Mac should show this. Progress, media, calls in progress and group headers stay on the phone. */
    private fun alerts(s:StatusBarNotification):Boolean {
        val skip=Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_LOCAL_ONLY or Notification.FLAG_GROUP_SUMMARY
        return s.isClearable && s.notification.flags and skip == 0
    }

    private fun silent(s:StatusBarNotification):Boolean {
        val ranking=Ranking()
        return currentRanking.getRanking(s.key,ranking) && ranking.importance<NotificationManager.IMPORTANCE_DEFAULT
    }

    private fun same(a:JSONObject,b:JSONObject) =
        a.length()==b.length() && a.keys().asSequence().all { a.get(it)==b.opt(it) }

    private fun applyFilters(s:StatusBarNotification,event:JSONObject,text:String,fields:Map<String,String>) {
        val pkg=s.packageName
        val rules=Inbox.rules()
        for(i in 0 until rules.length()) {
            val r=rules.getJSONObject(i)
            if(!r.optBoolean("enabled") || r.optString("pkg").let { it.isNotEmpty() && it!=pkg } || (s.isOngoing && !r.optBoolean("ongoing"))) continue
            val words=r.getJSONArray("words")
            val hits=(0 until words.length()).map { text.contains(words.getString(it),r.optBoolean("ignoreCase",true)) }
            val match=when(r.optString("mode")) {
                "app" -> r.optString("pkg").isNotBlank()
                "any" -> hits.any { it }
                "all" -> hits.isNotEmpty() && hits.all { it }
                "none" -> hits.isNotEmpty() && hits.none { it }
                "advanced" -> runCatching {
                    val nodes=r.getJSONArray("advanced")
                    nodes.length()>0 && (0 until nodes.length()).all {
                        val node=nodes.getJSONObject(it)
                        Regex(node.getString("regex")).containsMatchIn(fields.getValue(node.getString("field")))
                    }
                }.getOrDefault(false)
                else -> false
            }
            if(match) {
                event.put("matched",r.getString("id"))
                if(s.isOngoing) snoozeNotification(s.key, 86400000L) else cancelNotification(s.key)
                break
            }
        }
    }
}

class InboxModule(val c:ReactApplicationContext):ReactContextBaseJavaModule(c) {
    init { Inbox.init(c) }
    override fun getName()="Inbox"
    private val appearance = c.getSharedPreferences("appearance", 0)
    override fun getConstants(): Map<String, Any> = mapOf("images" to "file://"+Inbox.images.path+"/", "theme" to (appearance.getString("mode", "system") ?: "system"))
    @ReactMethod fun saveTheme(mode: String) {
        appearance.edit().putString("mode", mode).apply()
    }
    @ReactMethod fun access() { c.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    @ReactMethod fun sync() { Inbox.refresh() }
    @ReactMethod fun save(data:String) { Inbox.save(JSONObject(data)) }
    @ReactMethod fun dismiss(id:String,snooze:Boolean,rule:String) { Listener.live?.dismiss(id,snooze,rule) }
    /** Opens what the notification links to, or its app when that link is gone. Resolves false if neither works. */
    @ReactMethod fun open(id:String,p:Promise) {
        p.resolve(runCatching {
            Listener.open(c,id) || Inbox.event(id)?.optString("pkg")?.let(c.packageManager::getLaunchIntentForPackage)?.let {
                c.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            } ?: false
        }.getOrDefault(false))
    }
    @ReactMethod fun load(q:String,filtered:Boolean,activeOnly:Boolean,offset:Int,p:Promise) {
        val events=Inbox.rows("""
            SELECT data FROM history
            WHERE instr(lower(json_remove(data,'$.avatar','$.image')),lower(?))>0
              AND (?='0' OR json_extract(data,'$.matched') IS NOT NULL)
              AND (?='0' OR json_extract(data,'$.activeKey') IS NOT NULL)
            ORDER BY (json_extract(data,'$.activeKey') IS NOT NULL) DESC,time DESC,id
            LIMIT 60 OFFSET ?
        """,arrayOf(q,if(filtered)"1" else "0",if(activeOnly)"1" else "0",offset.toString()))
        p.resolve(JSONObject().put("events",events).put("rules",Inbox.rules()).put("status",Inbox.status).put("connected",Inbox.connected).put("total",Inbox.count()).toString())
    }
}

class InboxPackage:ReactPackage {
    override fun createNativeModules(c:ReactApplicationContext):List<NativeModule> = listOf(InboxModule(c))
    override fun createViewManagers(c:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
