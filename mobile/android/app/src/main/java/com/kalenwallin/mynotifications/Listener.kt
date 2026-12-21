package com.kalenwallin.mynotifications

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.provider.Settings
import android.app.NotificationManager
import android.content.Intent
import com.facebook.react.*
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.*
import java.net.*
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object Inbox {
    private lateinit var db: SQLiteDatabase
    private lateinit var config: JSONObject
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
        db.execSQL("INSERT INTO state SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM state)")
        worker.scheduleWithFixedDelay({ sync() },0,30,TimeUnit.SECONDS)
    }

    fun rows(sql:String, args:Array<String> = emptyArray()) = JSONArray().apply {
        db.rawQuery(sql,args).use { while(it.moveToNext()) put(JSONObject(it.getString(0))) }
    }
    fun rules() = rows("SELECT data FROM rules WHERE json_extract(data,'$.deleted') IS NULL")
    fun count() = android.database.DatabaseUtils.queryNumEntries(db,"events")
    fun save(r:JSONObject) {
        db.execSQL("INSERT OR REPLACE INTO rules VALUES(?,?,1)", arrayOf(r.getString("id"),r.toString()))
        refresh()
    }
    fun add(e:JSONObject, pending:Int) {
        db.execSQL("INSERT OR IGNORE INTO events VALUES(?,?,?,?)",arrayOf(e.getString("id"),e.getLong("time"),e.toString(),pending))
    }
    fun refresh() { worker.execute { sync() } }
    private fun sync() {
        try {
            do {
                val cursor = android.database.DatabaseUtils.longForQuery(db,"SELECT cursor FROM state",null)
                val changes=rows("SELECT data FROM rules WHERE pending=1")
                val events=rows("SELECT data FROM events WHERE pending=1 LIMIT 100")
                val input=JSONObject().put("cursor",cursor).put("changes",changes).put("events",events)
                val conn=URL("http://"+config.getString("host")+":3018/api").openConnection() as HttpURLConnection
                conn.connectTimeout=5000
                conn.readTimeout=15000
                conn.instanceFollowRedirects=false
                conn.setRequestProperty("Authorization","Bearer "+config.getString("key"))
                conn.setRequestProperty("Content-Type","application/json")
                conn.doOutput=true
                conn.outputStream.use { it.write(input.toString().toByteArray()) }
                val result=JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                db.beginTransaction()
                try {
                    for(i in 0 until events.length()) db.execSQL("UPDATE events SET pending=0 WHERE id=?",arrayOf(events.getJSONObject(i).getString("id")))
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
            } while(result.getBoolean("more") || events.length()==100)
        } catch(e:Exception) {
            status="Offline · saved locally"
            android.util.Log.w("MyNotifications",e.javaClass.simpleName)
        }
    }
}

class Listener: NotificationListenerService() {
    override fun onListenerConnected() {
        Inbox.init(this)
        Inbox.connected=true
    }
    override fun onListenerDisconnected() { Inbox.connected=false }
    override fun onNotificationPosted(s:StatusBarNotification) {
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
        Inbox.add(event,1)
    }
}

class InboxModule(val c:ReactApplicationContext):ReactContextBaseJavaModule(c) {
    init { Inbox.init(c) }
    override fun getName()="Inbox"
    private val appearance = c.getSharedPreferences("appearance", 0)
    override fun getConstants(): Map<String, Any> = mapOf("theme" to (appearance.getString("mode", "system") ?: "system"))
    @ReactMethod fun saveTheme(mode: String) {
        appearance.edit().putString("mode", mode).apply()
    }
    @ReactMethod fun access() { c.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    @ReactMethod fun sync() { Inbox.refresh() }
    @ReactMethod fun save(data:String) { Inbox.save(JSONObject(data)) }
    @ReactMethod fun load(q:String,filtered:Boolean,offset:Int,p:Promise) {
        val events=Inbox.rows("SELECT data FROM events WHERE instr(lower(data),lower(?))>0 AND (?='0' OR json_extract(data,'$.matched') IS NOT NULL) ORDER BY time DESC LIMIT 60 OFFSET ?",arrayOf(q,if(filtered)"1" else "0",offset.toString()))
        p.resolve(JSONObject().put("events",events).put("rules",Inbox.rules()).put("status",Inbox.status).put("connected",Inbox.connected).put("total",Inbox.count()).toString())
    }
}

class InboxPackage:ReactPackage {
    override fun createNativeModules(c:ReactApplicationContext):List<NativeModule> = listOf(InboxModule(c))
    override fun createViewManagers(c:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
