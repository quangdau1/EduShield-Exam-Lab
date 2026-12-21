package vn.edushield.lab.mobile

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.random.Random

class FirebaseRestClient(
    private val dbBase: String = "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app"
) {
    private val controlPool = Executors.newFixedThreadPool(2)
    private val mediaPool = Executors.newSingleThreadExecutor()
    private val ssePool = Executors.newSingleThreadExecutor()
    private val sseActive = AtomicBoolean(false)
    @Volatile private var sseConn: HttpURLConnection? = null

    private data class QueuedPatch(val path: String, val body: String)
    private val retryQueue = ConcurrentLinkedQueue<QueuedPatch>()

    private val defaultAllowedHosts = setOf(
        "accounts.google.com",
        "gstatic.com",
        "googleapis.com",
        "googleusercontent.com",
        "login.microsoftonline.com",
        "cdn.jsdelivr.net"
    )

    fun startMetaStream(
        sessionId: String,
        onMeta: (SessionMeta) -> Unit,
        onFallbackNeeded: () -> Unit
    ) {
        stopMetaStream()
        sseActive.set(true)
        ssePool.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("$dbBase/mobile_sessions/$sessionId/meta.json")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "text/event-stream")
                    setRequestProperty("Cache-Control", "no-cache")
                    connectTimeout = 5000
                    readTimeout = 35000
                }
                sseConn = conn
                if (conn.responseCode != 200) {
                    onFallbackNeeded()
                    return@execute
                }
                BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                    var currentEvent = ""
                    while (sseActive.get()) {
                        val line = reader.readLine() ?: break
                        if (line.startsWith("event:")) {
                            currentEvent = line.substring(6).trim()
                        } else if (line.startsWith("data:")) {
                            val dataStr = line.substring(5).trim()
                            if (currentEvent == "put" || currentEvent == "patch") {
                                val envelope = JSONObject(dataStr)
                                val path = envelope.optString("path", "/")
                                val dataObj = envelope.opt("data")
                                if (path == "/" && (dataObj == null || dataObj == JSONObject.NULL)) {
                                    // Ca thi chua tach /meta (v2 legacy) -> lui ve polling /info
                                    onFallbackNeeded()
                                    break
                                } else if (path == "/" && dataObj is JSONObject) {
                                    onMeta(SessionMeta.fromJson(dataObj))
                                } else {
                                    // Patch 1 truong le -> tai lai nhanh /meta nhe ~400B
                                    val fresh = getJson("$dbBase/mobile_sessions/$sessionId/meta.json")
                                    if (fresh != null) onMeta(SessionMeta.fromJson(fresh))
                                }
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                if (sseActive.get()) onFallbackNeeded()
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
                sseConn = null
            }
        }
    }

    fun stopMetaStream() {
        sseActive.set(false)
        try { sseConn?.disconnect() } catch (_: Exception) {}
        sseConn = null
    }

    fun fetchMetaOrLegacyInfo(
        sessionId: String,
        onResult: (SessionMeta?, SessionContent?) -> Unit
    ) {
        controlPool.execute {
            val metaJson = getJson("$dbBase/mobile_sessions/$sessionId/meta.json")
            if (metaJson != null) {
                onResult(SessionMeta.fromJson(metaJson), null)
                return@execute
            }
            val legacyInfo = getJson("$dbBase/mobile_sessions/$sessionId/info.json")
            if (legacyInfo != null) {
                val meta = SessionMeta.fromJson(legacyInfo)
                val content = parseContent(legacyInfo, meta)
                onResult(meta, content)
            } else {
                onResult(null, null)
            }
        }
    }

    @Volatile
    private var serverTimeOffsetMs: Long = 0L

    fun serverNowMs(): Long = System.currentTimeMillis() + serverTimeOffsetMs

    fun fetchTwoTierResult(
        sessionId: String,
        studentKey: String,
        onResult: (JSONObject?, JSONObject?) -> Unit
    ) {
        controlPool.execute {
            val prov = getJson("$dbBase/mobile_sessions/$sessionId/provisional_results/$studentKey.json")
            val off = getJson("$dbBase/mobile_sessions/$sessionId/official_results/$studentKey.json")
            onResult(prov, off)
        }
    }

    fun fetchExamContent(
        sessionId: String,
        meta: SessionMeta,
        onResult: (SessionContent?) -> Unit
    ) {
        controlPool.execute {
            val contentJson = getJson("$dbBase/mobile_sessions/$sessionId/exam_content.json")
                ?: getJson("$dbBase/mobile_sessions/$sessionId/info.json")
            if (contentJson != null) {
                onResult(parseContent(contentJson, meta))
            } else {
                onResult(null)
            }
        }
    }

    data class RosterProfile(
        val sbd: String,
        val name: String,
        val dob: String = "",
        val className: String = ""
    )

    fun fetchRosterDetailed(sessionId: String, onResult: (Map<String, RosterProfile>) -> Unit) {
        controlPool.execute {
            val obj = getJson("$dbBase/mobile_sessions/$sessionId/roster.json")
                ?: getJson("$dbBase/mobile_sessions/$sessionId/info/roster.json")
            val map = mutableMapOf<String, RosterProfile>()
            if (obj != null) {
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = obj.opt(k)
                    val cleanSbd = k.uppercase().removePrefix("SBD_")
                    val prof = if (v is JSONObject) {
                        val s = v.optString("sbd", cleanSbd).ifBlank { cleanSbd }
                        val n = v.optString("name", "").trim()
                        val d = v.optString("dob", "").trim()
                        val c = v.optString("class_name", v.optString("className", "")).trim()
                        RosterProfile(s, n, d, c)
                    } else {
                        RosterProfile(cleanSbd, obj.optString(k, "").trim(), "", "")
                    }
                    if (prof.name.isNotEmpty()) {
                        map[k.uppercase()] = prof
                        map[cleanSbd] = prof
                        map["SBD_$cleanSbd"] = prof
                    }
                }
            }
            onResult(map)
        }
    }

    fun fetchLatestVersion(urlStr: String, onResult: (Int, String, String) -> Unit) {
        controlPool.execute {
            val obj = getJson(urlStr)
            if (obj != null) {
                onResult(
                    obj.optInt("versionCode", 0),
                    obj.optString("versionName", ""),
                    obj.optString("downloadUrl", "")
                )
            }
        }
    }

    fun fetchRoster(sessionId: String, onResult: (Map<String, String>) -> Unit) {
        controlPool.execute {
            val obj = getJson("$dbBase/mobile_sessions/$sessionId/roster.json")
                ?: getJson("$dbBase/mobile_sessions/$sessionId/info/roster.json")
            val map = mutableMapOf<String, String>()
            if (obj != null) {
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    map[k.uppercase()] = obj.optString(k, "")
                }
            }
            onResult(map)
        }
    }

    fun fetchStudentState(
        sessionId: String,
        studentKey: String,
        onResult: (StudentRemoteState) -> Unit
    ) {
        controlPool.execute {
            val obj = getJson("$dbBase/mobile_sessions/$sessionId/students/$studentKey.json")
            onResult(StudentRemoteState.fromJson(obj))
        }
    }

    fun patchStudent(
        sessionId: String,
        studentKey: String,
        payload: JSONObject,
        enqueueOnFail: Boolean = false,
        onDone: ((Boolean) -> Unit)? = null
    ) {
        val path = "/mobile_sessions/$sessionId/students/$studentKey.json"
        val body = payload.toString()
        controlPool.execute {
            val ok = sendPatch(path, body)
            if (!ok && enqueueOnFail) {
                retryQueue.add(QueuedPatch(path, body))
            }
            onDone?.invoke(ok)
        }
    }

    fun flushRetryQueue() {
        if (retryQueue.isEmpty()) return
        controlPool.execute {
            var guard = 0
            while (retryQueue.isNotEmpty() && guard < 10) {
                guard++
                val item = retryQueue.peek() ?: break
                if (sendPatch(item.path, item.body)) {
                    retryQueue.poll()
                } else {
                    break
                }
            }
        }
    }

    fun uploadEvidenceWithJitter(
        sessionId: String,
        studentKey: String,
        b64: String,
        reason: String,
        onUploaded: () -> Unit
    ) {
        mediaPool.execute {
            try {
                Thread.sleep(Random.nextLong(500L, 3500L))
                val photoId = "ev_${System.currentTimeMillis()}"
                val url = URL("$dbBase/mobile_evidence/$sessionId/$studentKey/$photoId.json")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "PUT"
                    doOutput = true
                    connectTimeout = 6000
                    readTimeout = 12000
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                }
                val payload = JSONObject().apply {
                    put("ts", System.currentTimeMillis())
                    put("reason", reason)
                    put("image_b64", b64)
                }
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                conn.disconnect()
                if (code in 200..299) onUploaded()
            } catch (_: Exception) {}
        }
    }

    private fun parseContent(obj: JSONObject, meta: SessionMeta): SessionContent {
        val hosts = defaultAllowedHosts.toMutableSet()
        val extra = obj.optJSONArray("allowed_domains")
        if (extra != null) {
            for (i in 0 until extra.length()) {
                val d = extra.optString(i).trim().lowercase()
                if (d.isNotEmpty() && d != "google.com" && d != "edu.vn") hosts.add(d)
            }
        }
        val examList = mutableListOf<ExamItem>()
        val arr = obj.optJSONArray("exams")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                val u = e.optString("url").trim()
                Uri.parse(u).host?.lowercase()?.let { h ->
                    if (h.isNotEmpty()) hosts.add(h)
                }
                examList.add(ExamItem(e.optString("id"), e.optString("title"), u, e.optBoolean("unlocked", true)))
            }
        }
        val cpList = mutableListOf<CheckpointItem>()
        val cpArr = obj.optJSONArray("checkpoints")
        if (cpArr != null) {
            for (i in 0 until cpArr.length()) {
                val c = cpArr.optJSONObject(i) ?: continue
                val optsArr = c.optJSONArray("opts") ?: JSONArray()
                val opts = (0 until optsArr.length()).map { optsArr.optString(it) }
                cpList.add(CheckpointItem(c.optString("id"), c.optString("q"), opts, c.optInt("ans", 0)))
            }
        }
        val rawDocx = obj.optJSONObject("docx_exam")
        val enrichedDocx = rawDocx?.let { LevelResolver.enrichDocxExamJson(it, meta.fallbackLevelPolicy) }
        return SessionContent(
            examVersion = obj.optString("exam_version", meta.examVersion),
            docxExamJson = enrichedDocx,
            exams = examList,
            checkpoints = cpList,
            allowedHosts = hosts
        )
    }

    private fun getJson(urlStr: String): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 8000
            }
            if (conn.responseCode !in 200..299) return null
            val srvDate = conn.date
            if (srvDate > 1700000000000L) {
                serverTimeOffsetMs = srvDate - System.currentTimeMillis()
            }
            val txt = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.trim()
            if (txt.isEmpty() || txt == "null") null else JSONObject(txt)
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun sendPatch(path: String, body: String): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$dbBase$path").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("X-HTTP-Method-Override", "PATCH")
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                doOutput = true
                connectTimeout = 5000
                readTimeout = 8000
            }
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            conn.responseCode in 200..299
        } catch (_: Exception) {
            false
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    fun shutdown() {
        stopMetaStream()
        controlPool.shutdownNow()
        mediaPool.shutdownNow()
        ssePool.shutdownNow()
    }
}
