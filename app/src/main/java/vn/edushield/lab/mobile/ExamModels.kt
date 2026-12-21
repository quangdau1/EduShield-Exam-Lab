package vn.edushield.lab.mobile

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.math.max
import kotlin.math.roundToInt

data class ExamItem(
    val id: String,
    val title: String,
    val url: String,
    val unlocked: Boolean
)

data class CheckpointItem(
    val id: String,
    val q: String,
    val opts: List<String>,
    val ans: Int
)

data class SessionMeta(
    val status: String = "waiting",
    val examProfile: String = "assessment",
    val examMode: String = "docx",
    val examVersion: String = "",
    val pinCode: String = "",
    val pinHash: String = "",
    val requireHardLock: Boolean = true,
    val graceBudgetSec: Int = 2,
    val maskMode: String = "spotlight",
    val btPolicy: String = "smart",
    val perQuestionTimer: Boolean = false,
    val lockBackNavigation: Boolean = false,
    val rqMinLevel: String = "VDC",
    val fallbackLevelPolicy: String = "auto",
    val shuffleQuestions: Boolean = true,
    val shuffleOptions: Boolean = true,
    val enablePov: Boolean = true,
    val enableMask: Boolean = true,
    val enableEvidenceCam: Boolean = true,
    val enableOcrTrap: Boolean = false,
    val linkDurationMin: Int = 45,
    val updatedAt: Long = 0L,
    val durationMin: Int = 45,
    val startedAt: Long = 0L,
    val endAt: Long = 0L,
    val extraMin: Int = 0,
    val zeroAnswerLeak: Boolean = false,
    val twoTierScore: Boolean = false,
    val officialPublished: Boolean = false
) {
    val isAssessment: Boolean get() = examProfile != "practice"

    companion object {
        fun fromJson(obj: JSONObject): SessionMeta {
            val profile = obj.optString("exam_profile", "assessment").lowercase().let {
                if (it == "practice") "practice" else "assessment"
            }
            val defaultGrace = if (profile == "assessment") 2 else 12
            val rawGrace = if (obj.has("grace_budget_sec")) obj.optInt("grace_budget_sec", defaultGrace)
            else obj.optInt("grace_seconds", defaultGrace)
            val enableMask = obj.optBoolean("enable_mask", true)
            val defaultMask = if (!enableMask) "off" else if (profile == "assessment") "spotlight" else "off"
            val maskMode = obj.optString("mask_mode", defaultMask).lowercase()
            val btPolicy = obj.optString("bt_policy", if (profile == "assessment") "strict" else "smart").lowercase()
            return SessionMeta(
                status = obj.optString("status", "waiting"),
                examProfile = profile,
                examMode = obj.optString("exam_mode", "docx"),
                examVersion = obj.optString("exam_version", obj.optLong("updated_at", 0L).toString()),
                pinCode = obj.optString("pin_code", ""),
                pinHash = obj.optString("pin_hash", ""),
                requireHardLock = obj.optBoolean("require_hard_lock", profile == "assessment"),
                graceBudgetSec = rawGrace.coerceIn(0, 30),
                maskMode = maskMode,
                btPolicy = btPolicy,
                perQuestionTimer = obj.optBoolean("per_question_timer", false),
                lockBackNavigation = obj.optBoolean("lock_back_navigation", false),
                rqMinLevel = obj.optString("rq_min_level", "VDC").uppercase(),
                fallbackLevelPolicy = obj.optString("fallback_level_policy", "auto").uppercase(),
                shuffleQuestions = obj.optBoolean("shuffle_questions", true),
                shuffleOptions = obj.optBoolean("shuffle_options", true),
                enablePov = obj.optBoolean("enable_pov", profile == "assessment"),
                enableMask = enableMask,
                enableEvidenceCam = obj.optBoolean("enable_evidence_cam", profile == "assessment"),
                enableOcrTrap = obj.optBoolean("enable_ocr_trap", profile == "assessment"),
                linkDurationMin = obj.optInt("link_duration_min", 45).coerceIn(5, 180),
                updatedAt = obj.optLong("updated_at", 0L),
                durationMin = obj.optInt("duration_min", obj.optInt("link_duration_min", 45)),
                startedAt = obj.optLong("started_at", 0L),
                endAt = obj.optLong("end_at", 0L),
                extraMin = obj.optInt("extra_min", 0),
                zeroAnswerLeak = obj.optBoolean("zero_answer_leak", false),
                twoTierScore = obj.optBoolean("two_tier_score", false),
                officialPublished = obj.optBoolean("official_published", false)
            )
        }
    }
}

data class SessionContent(
    val examVersion: String = "",
    val docxExamJson: JSONObject? = null,
    val exams: List<ExamItem> = emptyList(),
    val checkpoints: List<CheckpointItem> = emptyList(),
    val allowedHosts: Set<String> = emptySet()
)

data class StudentRemoteState(
    val exists: Boolean = false,
    val sbd: String = "",
    val name: String = "",
    val deviceLock: String = "",
    val state: String = "online",
    val forceLocked: Boolean = false,
    val unlockToken: Int = 0,
    val violations: Int = 0,
    val sensorFlags: Int = 0,
    val evidenceCount: Int = 0,
    val rqPassed: Int = 0,
    val rqTotal: Int = 0,
    val exemptAccessibility: Boolean = false
) {
    companion object {
        fun fromJson(obj: JSONObject?): StudentRemoteState {
            if (obj == null) return StudentRemoteState(exists = false)
            val exempt = obj.optJSONObject("exempt_flags")
            return StudentRemoteState(
                exists = true,
                sbd = obj.optString("sbd", ""),
                name = obj.optString("name", ""),
                deviceLock = obj.optString("device_lock", ""),
                state = obj.optString("state", "online"),
                forceLocked = obj.optBoolean("force_locked", false),
                unlockToken = obj.optInt("unlock_token", 0),
                violations = obj.optInt("violations", 0),
                sensorFlags = obj.optInt("sensor_flags", 0),
                evidenceCount = obj.optInt("evidence_count", 0),
                rqPassed = obj.optInt("rq_passed", 0),
                rqTotal = obj.optInt("rq_total", 0),
                exemptAccessibility = exempt?.optBoolean("accessibility", false) ?: false
            )
        }
    }
}

object LevelResolver {
    val LEVEL_ORDER = mapOf(
        "NB" to 1, "TH" to 2, "VD" to 3, "VDC" to 4,
        "PT" to 5, "TOH" to 6, "ĐG" to 7, "ST" to 8
    )

    fun enrichDocxExamJson(rawExam: JSONObject, fallbackPolicy: String): JSONObject {
        val copy = JSONObject(rawExam.toString())
        val qs = copy.optJSONArray("questions") ?: return copy
        val totalSec = (copy.optInt("duration_min", 45).coerceIn(5, 180)) * 60
        val policy = fallbackPolicy.trim().uppercase()
        val weights = DoubleArray(qs.length()) { 1.0 }
        var untaggedCount = 0

        for (i in 0 until qs.length()) {
            val q = qs.optJSONObject(i) ?: continue
            val existingSource = q.optString("level_source", "")
            val rawTagCandidate = if (q.has("raw_level")) q.optString("raw_level", "")
            else if (existingSource == "auto") "" else q.optString("level", "")
            val cleanTag = rawTagCandidate.trim().uppercase()

            val effectiveLevel: String
            val levelSource: String
            val rawLevel: String

            if (cleanTag in LEVEL_ORDER && existingSource != "auto") {
                rawLevel = cleanTag
                effectiveLevel = cleanTag
                levelSource = "tag"
            } else {
                untaggedCount++
                rawLevel = ""
                if (policy in LEVEL_ORDER) {
                    effectiveLevel = policy
                    levelSource = "policy"
                } else {
                    effectiveLevel = inferByStructure(q)
                    levelSource = "auto"
                }
            }

            val ord = LEVEL_ORDER[effectiveLevel] ?: 2
            val tier = when {
                ord <= 2 -> 1
                ord == 3 -> 2
                else -> 3
            }
            val hasRq = q.optJSONObject("reverse_query") != null
            weights[i] = when (tier) {
                1 -> 1.0
                2 -> 1.5
                else -> 2.0
            }
            q.put("raw_level", rawLevel)
            q.put("level_source", levelSource)
            q.put("effective_level", effectiveLevel)
            q.put("difficulty_tier", tier)
            q.put("rq_eligible", tier >= 2 || hasRq)
        }

        val wSum = weights.sum().coerceAtLeast(1.0)
        for (i in 0 until qs.length()) {
            val q = qs.optJSONObject(i) ?: continue
            val sec = max(20, ((weights[i] / wSum) * totalSec).roundToInt())
            q.put("time_budget_sec", sec)
        }
        copy.put("untagged_count", untaggedCount)
        return copy
    }

    private fun inferByStructure(q: JSONObject): String {
        val type = q.optString("type", "mc").lowercase()
        val text = q.optString("text", "")
        var score = when (type) {
            "tf" -> 4
            "fill" -> 3
            else -> 1
        }
        if (text.contains("<img", ignoreCase = true) || text.contains("<table", ignoreCase = true)) score += 2
        val mathCount = Regex("\\$[^$]+\\$|\\\\\\(").findAll(text).count()
        if (mathCount >= 2) score += 2 else if (mathCount == 1) score += 1
        val plain = text.replace(Regex("<[^>]+>"), " ").trim()
        val words = if (plain.isEmpty()) 0 else plain.split(Regex("\\s+")).size
        if (words > 80) score += 2 else if (words > 40) score += 1
        if (q.optJSONObject("reverse_query") != null) score += 2
        return when {
            score <= 2 -> "NB"
            score <= 4 -> "TH"
            score <= 6 -> "VD"
            else -> "VDC"
        }
    }
}

object RiskScorer {
    fun compute(
        violations: Int,
        sensorFlags: Int,
        totalAwaySec: Int,
        rqPassed: Int,
        rqTotal: Int,
        adbOrEmuRisk: Boolean,
        btRisk: Boolean,
        fastHardCount: Int
    ): Pair<Int, String> {
        var score = 0
        val notes = mutableListOf<String>()
        if (violations > 0) {
            score += (violations * 28).coerceAtMost(56)
            notes.add("Vi phạm khóa cứng ($violations)")
        }
        if (sensorFlags > 0) {
            score += (sensorFlags * 14).coerceAtMost(35)
            notes.add("Cảm biến máy 2 ($sensorFlags)")
        }
        if (totalAwaySec >= 3) {
            score += (totalAwaySec * 2).coerceAtMost(20)
            notes.add("Rời app ${totalAwaySec}s")
        }
        if (rqTotal > 0 && rqPassed < rqTotal) {
            val failed = rqTotal - rqPassed
            score += (failed * 18).coerceAtMost(36)
            notes.add("Trượt truy vấn ngược ($failed/$rqTotal)")
        }
        if (fastHardCount > 0) {
            score += (fastHardCount * 15).coerceAtMost(30)
            notes.add("Khoanh siêu nhanh câu khó ($fastHardCount)")
        }
        if (adbOrEmuRisk) {
            score += 20
            notes.add("ADB/Giả lập")
        }
        if (btRisk) {
            score += 15
            notes.add("Bluetooth rủi ro")
        }
        return score.coerceIn(0, 100) to notes.joinToString(" • ")
    }
}

object CryptoUtils {
    private var cachedCertHash: String? = null

    fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun verifyPin(sessionId: String, inputPin: String, meta: SessionMeta): Boolean {
        val pin = inputPin.trim()
        if (pin.isEmpty()) return false
        if (meta.pinHash.isNotBlank()) {
            val target = meta.pinHash.trim().lowercase()
            return sha256Hex("$sessionId:$pin") == target || sha256Hex(pin) == target
        }
        val expected = meta.pinCode.ifBlank { "1234" }
        return pin == expected
    }

    @Suppress("DEPRECATION")
    fun getApkCertSha256(context: Context): String {
        cachedCertHash?.let { return it }
        return try {
            val pm = context.packageManager
            val certBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val pi = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                pi.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
            } else {
                val pi = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
                pi.signatures?.firstOrNull()?.toByteArray()
            }
            val hex = if (certBytes != null) {
                MessageDigest.getInstance("SHA-256").digest(certBytes).joinToString("") { "%02x".format(it) }
            } else "unsigned"
            cachedCertHash = hex
            hex
        } catch (_: Exception) {
            "unknown"
        }
    }

    fun computeAppIntegrityHmac(
        context: Context,
        sessionId: String,
        studentKey: String,
        deviceId: String,
        tsBucket: Long
    ): String {
        return try {
            val keyStr = "EDUSHIELD_LAB_EXAM_V2:" + getApkCertSha256(context)
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(keyStr.toByteArray(Charsets.UTF_8), "HmacSHA256"))
            val msg = "$sessionId|$studentKey|$deviceId|$tsBucket"
            mac.doFinal(msg.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }.take(32)
        } catch (_: Exception) {
            ""
        }
    }
}
