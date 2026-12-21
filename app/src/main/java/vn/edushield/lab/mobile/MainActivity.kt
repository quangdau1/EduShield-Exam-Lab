package vn.edushield.lab.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.assist.AssistContent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.net.Uri
import android.os.Bundle
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.max
import kotlin.random.Random

class MainActivity : Activity() {

    private lateinit var prefs: SharedPreferences
    private lateinit var api: FirebaseRestClient
    private lateinit var antiCheat: AntiCheatGuard
    private lateinit var sensorMonitor: AdaptiveSensorMonitor
    private lateinit var evidenceCam: EvidenceCameraManager
    private val ui = Handler(Looper.getMainLooper())

    private var sessionId = ""
    private var studentSbd = ""
    private var studentKey = ""
    private var studentName = ""
    private var deviceId = ""
    private var deviceShort = ""

    private var currentMeta = SessionMeta()
    private var currentContent = SessionContent()
    private var loadedExamVersion = ""
    private var bridgeNonce = UUID.randomUUID().toString()
    private var bridgeAttached = false

    private var inExam = false
    private var isLocked = false
    private var isSubmitted = false
    private var isAway = false
    private var examRendered = false
    private var exemptAccessibility = false
    private var sseUsingFallback = false

    private var violations = 0
    private var sensorFlags = 0
    private var evidenceCount = 0
    private var lastEvidenceAtMs = 0L
    private var lastUnlockToken = 0
    private var rqPassed = 0
    private var rqTotal = 0
    private var fastHardCount = 0
    private var lastFlagReason = ""
    private var currentExamTitle = ""
    private var scoreSummary = ""
    private var extraAnomaly = ""
    private var rawAnswersJson = "{}"
    private var adbOrEmuFlag = false
    private var btRiskFlag = false

    private var examEndElapsedMs = 0L
    private var activeRqDialog: AlertDialog? = null
    private var activeRqTimer: CountDownTimer? = null
    private var backCallback: Any? = null

    private lateinit var rootFrame: FrameLayout
    private lateinit var joinScroll: ScrollView
    private lateinit var edtSession: EditText
    private lateinit var edtSbd: EditText
    private lateinit var edtName: EditText
    private lateinit var precheckText: TextView
    private lateinit var precheckActions: LinearLayout
    private lateinit var btnJoin: Button

    private lateinit var examLayout: LinearLayout
    private lateinit var statusLabel: TextView
    private lateinit var timerLabel: TextView
    private lateinit var btnExams: Button
    private lateinit var warningBanner: TextView
    private lateinit var webView: WebView

    private lateinit var lockOverlay: LinearLayout
    private lateinit var lockReasonText: TextView
    private lateinit var submittedScroll: ScrollView
    private lateinit var submittedInfoText: TextView
    private lateinit var submittedSyncText: TextView
    private lateinit var submittedQrImage: ImageView
    private lateinit var submittedReceiptText: TextView

    private val tickerRunnable = object : Runnable {
        override fun run() {
            if (!inExam || isSubmitted) return
            antiCheat.checkRuntimeEnvironment()
            updateCountdownHud()
            api.flushRetryQueue()
            pollStudentAndFallbackMeta()
            sendHeartbeat()
            val delay = if (sseUsingFallback) Random.nextLong(5500L, 7500L) else 5000L
            ui.postDelayed(this, delay)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WebView.setWebContentsDebuggingEnabled(false)

        prefs = getSharedPreferences("edushield_exam_lab_prefs", Context.MODE_PRIVATE)
        deviceId = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
            ?: prefs.getString("fallback_dev_id", null)
            ?: ("dev_" + UUID.randomUUID().toString().take(10)).also {
                prefs.edit().putString("fallback_dev_id", it).apply()
            }
        deviceShort = deviceId.takeLast(4).uppercase()

        api = FirebaseRestClient()
        evidenceCam = EvidenceCameraManager(this)
        antiCheat = AntiCheatGuard(
            activity = this,
            onInstantAway = { reason ->
                if (inExam && !isSubmitted && currentMeta.status == "running") {
                    isAway = true
                    lastFlagReason = reason
                    sendHeartbeat("away")
                }
            },
            onHardViolation = { reason ->
                if (inExam && !isSubmitted && currentMeta.status == "running") {
                    if (reason.contains("Bluetooth", ignoreCase = true)) btRiskFlag = true
                    triggerHardLock(reason)
                }
            },
            onSoftWarning = { msg ->
                if (inExam && !isSubmitted) {
                    if (msg.contains("Bluetooth", ignoreCase = true)) btRiskFlag = true
                    lastFlagReason = msg
                    showWarningBanner("⚠️ $msg")
                    sendHeartbeat()
                }
            }
        )
        sensorMonitor = AdaptiveSensorMonitor(this) { reason ->
            if (!inExam || isSubmitted || currentMeta.status != "running") return@AdaptiveSensorMonitor
            sensorFlags++
            lastFlagReason = reason
            sendHeartbeat()
            val now = SystemClock.elapsedRealtime()
            if (currentMeta.enableEvidenceCam && evidenceCount < 3 && (now - lastEvidenceAtMs) > 45000L) {
                lastEvidenceAtMs = now
                evidenceCam.captureFrontGrayscaleBase64 { b64 ->
                    api.uploadEvidenceWithJitter(sessionId, studentKey, b64, reason) {
                        evidenceCount++
                        sendHeartbeat()
                    }
                }
            }
            if (currentMeta.examMode == "link" && currentContent.checkpoints.isNotEmpty()) {
                ui.post { showNativeReverseQuery(currentContent.checkpoints.random()) }
            }
        }

        rootFrame = FrameLayout(this).apply {
            filterTouchesWhenObscured = true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            }
        }
        buildJoinUI()
        buildExamUI()
        buildLockOverlay()
        buildSubmittedOverlay()
        setContentView(rootFrame)
        registerModernBackGuard()

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), 101)
        }
        refreshPrecheckCard(SessionMeta(examProfile = "assessment"))
    }

    private fun buildJoinUI() {
        joinScroll = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#EEF2F6")) }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(52, 64, 52, 64)
        }
        val title = TextView(this).apply {
            text = "🛡️ EDUSHIELD EXAM"
            textSize = 24f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#1F3A52"))
            gravity = Gravity.CENTER
        }
        val sub = TextView(this).apply {
            text = "Ứng dụng Thi Trực Tuyến Chống Gian Lận (Lab)"
            textSize = 13f
            setTextColor(Color.parseColor("#64748B"))
            gravity = Gravity.CENTER
            setPadding(0, 6, 0, 26)
        }
        edtSession = EditText(this).apply {
            hint = "Mã ca thi (VD: TOAN8A)"
            setText(prefs.getString("last_session", "TOAN8A"))
            isSingleLine = true
        }
        edtSbd = EditText(this).apply {
            hint = "Số báo danh / STT (VD: 01, 02...)"
            setText(prefs.getString("last_sbd", ""))
            isSingleLine = true
        }
        edtName = EditText(this).apply {
            hint = "Họ và tên (tự điền nếu GV đã nạp DS lớp)"
            setText(prefs.getString("last_name", ""))
            isSingleLine = true
        }
        precheckText = TextView(this).apply {
            textSize = 13f
            setPadding(24, 20, 24, 20)
            setBackgroundColor(Color.WHITE)
            setTextColor(Color.parseColor("#1E293B"))
        }
        precheckActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, 10, 0, 14)
        }
        val btnBt = Button(this).apply {
            text = "Cài đặt BT"
            textSize = 12f
            setOnClickListener { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
        }
        val btnA11y = Button(this).apply {
            text = "Trợ năng"
            textSize = 12f
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        }
        val btnRecheck = Button(this).apply {
            text = "Kiểm tra lại"
            textSize = 12f
            setOnClickListener { refreshPrecheckCard(currentMeta) }
        }
        precheckActions.addView(btnBt)
        precheckActions.addView(btnA11y)
        precheckActions.addView(btnRecheck)

        btnJoin = Button(this).apply {
            text = "KIỂM TRA & VÀO PHÒNG THI"
            setBackgroundColor(Color.parseColor("#1F3A52"))
            setTextColor(Color.WHITE)
            setPadding(20, 28, 20, 28)
            setOnClickListener { attemptJoinSession() }
        }

        val updateBanner = TextView(this).apply {
            visibility = View.GONE
            textSize = 13f
            setPadding(24, 18, 24, 18)
            setBackgroundColor(Color.parseColor("#FEF3C7"))
            setTextColor(Color.parseColor("#92400E"))
        }
        api.fetchLatestVersion("https://quangdau1.github.io/EduShield-Exam-Lab/version.json") { code, vName, dlUrl ->
            if (code > BuildConfig.VERSION_CODE && dlUrl.isNotBlank()) {
                ui.post {
                    updateBanner.text = "🔔 Đã có bản mới $vName — Chạm vào đây để tự cập nhật ứng dụng →"
                    updateBanner.visibility = View.VISIBLE
                    updateBanner.setOnClickListener {
                        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(dlUrl))) } catch (_: Exception) {}
                    }
                }
            }
        }
        val sessRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        edtSession.layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        val btnScanQr = Button(this).apply {
            text = "📷 Quét QR"
            textSize = 12.5f
            setBackgroundColor(Color.parseColor("#0F766E"))
            setTextColor(Color.WHITE)
            setPadding(22, 16, 22, 16)
            setOnClickListener {
                @Suppress("DEPRECATION")
                startActivityForResult(Intent(this@MainActivity, QrScanActivity::class.java), 2027)
            }
        }
        sessRow.addView(edtSession)
        sessRow.addView(btnScanQr)

        box.addView(title)
        box.addView(sub)
        box.addView(updateBanner)
        box.addView(sessRow)
        box.addView(edtSbd)
        box.addView(edtName)
        box.addView(precheckText)
        box.addView(precheckActions)
        box.addView(btnJoin)
        joinScroll.addView(box)
        rootFrame.addView(joinScroll)
    }

    private val REQ_QR_SCAN_V45 = 2027

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_QR_SCAN_V45 && resultCode == RESULT_OK && data != null) {
            val code = data.getStringExtra(QrScanActivity.EXTRA_SESSION_CODE)?.trim()?.uppercase() ?: ""
            if (code.isNotEmpty()) {
                edtSession.setText(code)
                prefs.edit().putString("last_session", code).apply()
                edtSbd.requestFocus()
                Toast.makeText(this, "✅ Đã quét mã phòng: $code", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun refreshPrecheckCard(meta: SessionMeta): PrecheckResult {
        val res = antiCheat.runPrecheck(meta, exemptAccessibility)
        adbOrEmuFlag = res.adbEnabled || res.isEmulator
        val sb = StringBuilder()
        sb.append(if (meta.isAssessment) "🔒 TIỀN KIỂM THI ĐÁNH GIÁ:\n" else "📘 TIỀN KIỂM LUYỆN TẬP:\n")
        sb.append(if (!res.btEnabled) "✅ Bluetooth: Đã tắt\n" else "❌ Bluetooth: Đang bật\n")
        sb.append(if (res.highRiskA11yNames.isEmpty()) "✅ Trợ năng đọc màn hình: Sạch\n" else "❌ Trợ năng ngoài: ${res.highRiskA11yNames.joinToString(", ")}\n")
        sb.append(if (!res.hasExternalDisplay && !res.isMultiWindow) "✅ Màn hình: Chuẩn toàn màn hình\n" else "❌ Màn hình: Chia đôi / Chiếu ngoài\n")
        if (res.adbEnabled) sb.append("❌ USB Debugging (ADB): Đang bật\n")
        if (res.warningReasons.isNotEmpty()) sb.append("⚠️ Lưu ý: ${res.warningReasons.joinToString("; ")}\n")
        if (res.passedAssessmentGate) sb.append("\n🟢 Thiết bị đạt chuẩn vào phòng thi.")
        else sb.append("\n🔴 Cần tắt mục đỏ bên trên (chưa tính vi phạm).")
        precheckText.text = sb.toString()
        return res
    }

    private fun attemptJoinSession() {
        val rawSid = edtSession.text.toString().trim().uppercase().replace(Regex("[^A-Z0-9_-]"), "")
        val rawSbd = edtSbd.text.toString().trim().uppercase().replace(Regex("[^A-Z0-9_-]"), "")
        val rawName = edtName.text.toString().trim()
        if (rawSid.isEmpty() || rawSbd.isEmpty()) {
            Toast.makeText(this, "Vui lòng nhập đủ Mã ca thi và Số báo danh (SBD)!", Toast.LENGTH_SHORT).show()
            return
        }
        btnJoin.isEnabled = false
        btnJoin.text = "⏳ Đang kiểm tra ca thi & SBD..."
        sessionId = rawSid
        studentSbd = rawSbd
        studentKey = "sbd_$studentSbd"

        api.fetchMetaOrLegacyInfo(sessionId) { meta, legacyContent ->
            if (meta == null) {
                ui.post {
                    btnJoin.isEnabled = true
                    btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                    Toast.makeText(this, "Không tìm thấy ca thi [$sessionId] trên máy chủ!", Toast.LENGTH_LONG).show()
                }
                return@fetchMetaOrLegacyInfo
            }
            currentMeta = meta
            if (legacyContent != null) {
                currentContent = legacyContent
                loadedExamVersion = legacyContent.examVersion
            }

            api.fetchRosterDetailed(sessionId) { roster ->
                val matched = if (roster.isNotEmpty()) {
                    roster[studentSbd] ?: roster["SBD_$studentSbd"]
                } else null

                val resolvedName = if (roster.isNotEmpty()) {
                    if (matched == null || matched.name.isBlank()) {
                        ui.post {
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                            Toast.makeText(this, "SBD [$studentSbd] không có trong danh sách phòng!", Toast.LENGTH_LONG).show()
                        }
                        return@fetchRosterDetailed
                    }
                    matched.name
                } else {
                    if (rawName.isEmpty()) {
                        ui.post {
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                            Toast.makeText(this, "Vui lòng nhập Họ và tên học sinh!", Toast.LENGTH_SHORT).show()
                        }
                        return@fetchRosterDetailed
                    }
                    rawName
                }
                studentName = resolvedName

                val infoLines = StringBuilder()
                infoLines.append("• Mã phòng: ").append(sessionId).append("\n")
                infoLines.append("• Số báo danh: ").append(studentSbd).append("\n")
                infoLines.append("• Họ và tên: ").append(resolvedName)
                if (!matched?.dob.isNullOrBlank()) infoLines.append("\n• Ngày sinh: ").append(matched!!.dob)
                if (!matched?.className.isNullOrBlank()) infoLines.append("\n• Lớp: ").append(matched!!.className)
                infoLines.append("\n\nKiểm tra kỹ tránh gõ nhầm SBD của bạn ngồi cạnh!")

                ui.post {
                    AlertDialog.Builder(this)
                        .setTitle("Xác nhận danh tính thí sinh")
                        .setMessage(infoLines.toString())
                        .setCancelable(false)
                        .setPositiveButton("Đúng là em — Vào phòng") { _, _ ->
                            api.fetchStudentState(sessionId, studentKey) { remote ->
                    ui.post {
                        if (remote.exists && remote.state == "submitted") {
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                            Toast.makeText(this, "SBD [$studentSbd] đã nộp bài ở ca thi này!", Toast.LENGTH_LONG).show()
                            return@post
                        }
                        if (remote.exists && remote.deviceLock.isNotBlank() && remote.deviceLock != deviceId) {
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                            Toast.makeText(this, "SBD [$studentSbd] đang thi trên thiết bị khác! Báo GV bấm 'Đổi máy'.", Toast.LENGTH_LONG).show()
                            return@post
                        }

                        exemptAccessibility = remote.exemptAccessibility
                        val pre = refreshPrecheckCard(currentMeta)
                        if (currentMeta.isAssessment && !pre.passedAssessmentGate) {
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                            AlertDialog.Builder(this)
                                .setTitle("🔒 Chưa đạt điều kiện Thi đánh giá")
                                .setMessage("Vui lòng khắc phục trước khi vào phòng (không bị tính vi phạm):\n\n• " + pre.blockingReasons.joinToString("\n• "))
                                .setPositiveButton("Đã hiểu", null)
                                .show()
                            return@post
                        }

                        if (remote.exists) {
                            violations = max(violations, remote.violations)
                            sensorFlags = max(sensorFlags, remote.sensorFlags)
                            evidenceCount = max(evidenceCount, remote.evidenceCount)
                            rqPassed = max(rqPassed, remote.rqPassed)
                            rqTotal = max(rqTotal, remote.rqTotal)
                            lastUnlockToken = remote.unlockToken
                        }

                        prefs.edit()
                            .putString("last_session", sessionId)
                            .putString("last_sbd", studentSbd)
                            .putString("last_name", studentName)
                            .apply()

                        enterExamRoom(startLocked = remote.exists && (remote.forceLocked || remote.state == "locked"))
                    }
                }
                        }
                        .setNegativeButton("Nhập lại") { _, _ ->
                            btnJoin.isEnabled = true
                            btnJoin.text = "KIỂM TRA & VÀO PHÒNG THI"
                        }
                        .show()
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildExamUI() {
        examLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#1F3A52"))
            setPadding(18, 12, 18, 12)
            gravity = Gravity.CENTER_VERTICAL
        }
        statusLabel = TextView(this).apply {
            text = "🟡 Phòng chờ..."
            setTextColor(Color.WHITE)
            textSize = 13f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        timerLabel = TextView(this).apply {
            text = "--:--"
            setTextColor(Color.parseColor("#FDE68A"))
            setTypeface(null, Typeface.BOLD)
            textSize = 14f
            setPadding(10, 0, 12, 0)
        }
        btnExams = Button(this).apply {
            text = "📋 Đề"
            visibility = View.GONE
            setOnClickListener { showExamPicker() }
        }
        val btnFinish = Button(this).apply {
            text = "Nộp bài"
            setOnClickListener { confirmFinishExam() }
        }
        topBar.addView(statusLabel)
        topBar.addView(timerLabel)
        topBar.addView(btnExams)
        topBar.addView(btnFinish)

        warningBanner = TextView(this).apply {
            setBackgroundColor(Color.parseColor("#FEF3C7"))
            setTextColor(Color.parseColor("#92400E"))
            textSize = 12f
            setPadding(20, 10, 20, 10)
            visibility = View.GONE
        }

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
            filterTouchesWhenObscured = true
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return true
                    val scheme = uri.scheme?.lowercase() ?: ""
                    if (scheme != "http" && scheme != "https") return true
                    val host = uri.host?.lowercase() ?: return true
                    if (currentMeta.examMode == "docx") {
                        return host != "exam.edushield-lab.local"
                    }
                    val ok = currentContent.allowedHosts.any { d -> host == d || host.endsWith(".$d") }
                    if (!ok) {
                        showWarningBanner("⛔ Đã chặn truy cập ngoài danh sách: $host")
                        return true
                    }
                    return false
                }
            }
        }

        examLayout.addView(topBar)
        examLayout.addView(warningBanner)
        examLayout.addView(webView)
        rootFrame.addView(examLayout)
    }

    private fun buildLockOverlay() {
        lockOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#B91C1C"))
            setPadding(56, 56, 56, 56)
            visibility = View.GONE
            isClickable = true
            isFocusable = true
        }
        val title = TextView(this).apply {
            text = "🚨 MÀN HÌNH ĐÃ BỊ KHÓA!"
            setTextColor(Color.WHITE)
            textSize = 22f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 20)
        }
        lockReasonText = TextView(this).apply {
            text = "Hệ thống phát hiện vi phạm quy chế phòng thi.\nVui lòng báo Giáo viên mở khóa từ xa hoặc nhập mã PIN."
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 36)
        }
        val btnPin = Button(this).apply {
            text = "🔑 Nhập Mã PIN Mở Khóa"
            setOnClickListener { promptPinToUnlock() }
        }
        lockOverlay.addView(title)
        lockOverlay.addView(lockReasonText)
        lockOverlay.addView(btnPin)
        rootFrame.addView(lockOverlay)
    }

    private fun buildSubmittedOverlay() {
        submittedScroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#F8FAFC"))
            visibility = View.GONE
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(48, 56, 48, 56)
        }
        val header = TextView(this).apply {
            text = "✅ ĐÃ NỘP BÀI THÀNH CÔNG"
            textSize = 21f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#15803D"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 14)
        }
        submittedInfoText = TextView(this).apply {
            textSize = 15f
            setTextColor(Color.parseColor("#1E293B"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 10)
        }
        submittedSyncText = TextView(this).apply {
            textSize = 13f
            setTextColor(Color.parseColor("#0369A1"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 18)
        }
        submittedQrImage = ImageView(this).apply {
            layoutParams = LinearLayout.LayoutParams(520, 520)
            setPadding(10, 10, 10, 10)
            setBackgroundColor(Color.WHITE)
        }
        submittedReceiptText = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 12, 0, 24)
        }
        val btnClose = Button(this).apply {
            text = "ĐÓNG ỨNG DỤNG"
            setBackgroundColor(Color.parseColor("#1F3A52"))
            setTextColor(Color.WHITE)
            setOnClickListener { finish() }
        }
        box.addView(header)
        box.addView(submittedInfoText)
        box.addView(submittedSyncText)
        box.addView(submittedQrImage)
        box.addView(submittedReceiptText)
        box.addView(btnClose)
        submittedScroll.addView(box)
        rootFrame.addView(submittedScroll)
    }

    private fun enterExamRoom(startLocked: Boolean) {
        inExam = true
        isSubmitted = false
        examRendered = false
        joinScroll.visibility = View.GONE
        examLayout.visibility = View.VISIBLE

        antiCheat.startMonitoring(currentMeta, exemptAccessibility)
        sensorMonitor.start()
        try { startLockTask() } catch (_: Exception) {}

        if (startLocked) {
            isLocked = true
            lockReasonText.text = "Bài thi đã bị khóa trước đó (Số vi phạm: $violations).\nVui lòng báo Giáo viên mở khóa từ xa hoặc nhập mã PIN."
            lockOverlay.visibility = View.VISIBLE
        }

        applyMetaUpdate(currentMeta)
        sseUsingFallback = false
        api.startMetaStream(
            sessionId = sessionId,
            onMeta = { meta -> ui.post { applyMetaUpdate(meta) } },
            onFallbackNeeded = { sseUsingFallback = true }
        )
        ui.removeCallbacks(tickerRunnable)
        ui.post(tickerRunnable)
    }

    private fun pollStudentAndFallbackMeta() {
        api.fetchStudentState(sessionId, studentKey) { remote ->
            if (!remote.exists || isSubmitted) return@fetchStudentState
            exemptAccessibility = remote.exemptAccessibility
            antiCheat.updatePolicy(currentMeta, exemptAccessibility)
            if (remote.forceLocked && !isLocked) {
                ui.post {
                    isLocked = true
                    lockReasonText.text = "🔒 Giáo viên đã khóa màn hình làm bài từ Trạm Chỉ Huy.\nVui lòng chờ Giáo viên mở khóa hoặc nhập mã PIN."
                    lockOverlay.visibility = View.VISIBLE
                }
            } else if (isLocked && !remote.forceLocked && remote.unlockToken > lastUnlockToken) {
                lastUnlockToken = remote.unlockToken
                ui.post { unlockLocal() }
            }
        }
        if (sseUsingFallback) {
            api.fetchMetaOrLegacyInfo(sessionId) { meta, legacyContent ->
                if (meta != null) {
                    if (legacyContent != null && legacyContent.examVersion != loadedExamVersion) {
                        currentContent = legacyContent
                        loadedExamVersion = legacyContent.examVersion
                    }
                    ui.post { applyMetaUpdate(meta) }
                }
            }
        }
    }

    private fun applyMetaUpdate(meta: SessionMeta) {
        if (isSubmitted) return
        currentMeta = meta
        antiCheat.updatePolicy(meta, exemptAccessibility)
        btnExams.visibility = if (meta.examMode == "link") View.VISIBLE else View.GONE

        when (meta.status) {
            "waiting" -> {
                statusLabel.text = "🟡 [$studentSbd] Phòng chờ [$sessionId]"
            }
            "running" -> {
                if (examRendered) syncHardwareCountdown(meta, meta.durationMin)
                val needContent = !examRendered || (meta.examVersion.isNotBlank() && meta.examVersion != loadedExamVersion)
                if (needContent) {
                    statusLabel.text = "⏳ Đang tải đề thi..."
                    api.fetchExamContent(sessionId, meta) { content ->
                        if (content == null) return@fetchExamContent
                        currentContent = content
                        loadedExamVersion = meta.examVersion.ifBlank { content.examVersion }
                        ui.post { renderActiveExam() }
                    }
                }
            }
            "ended" -> {
                if (!isSubmitted) {
                    statusLabel.text = "🏁 Ca thi đã kết thúc"
                    if (currentMeta.examMode == "docx" && examRendered) {
                        webView.evaluateJavascript("if(window.computeScore) computeScore();", null)
                    } else {
                        finalizeSubmission()
                    }
                }
            }
        }
    }

    private fun renderActiveExam() {
        if (isSubmitted) return
        examRendered = true
        if (currentMeta.examMode == "docx" && currentContent.docxExamJson != null) {
            val docx = currentContent.docxExamJson!!
            currentExamTitle = docx.optString("title", "Đề kiểm tra")
            val profTag = if (currentMeta.isAssessment) "🔒 Đánh giá" else "📘 Luyện tập"
            statusLabel.text = "🟢 [$studentSbd] $profTag"
            syncHardwareCountdown(currentMeta, docx.optInt("duration_min", 45))

            bridgeNonce = UUID.randomUUID().toString()
            if (bridgeAttached) webView.removeJavascriptInterface("AndroidBridge")
            webView.addJavascriptInterface(WebAppBridge(), "AndroidBridge")
            bridgeAttached = true

            val savedDraft = prefs.getString(draftPrefKey(), "{}") ?: "{}"
            val html = ExamWebRenderer.buildDocxHtml(
                context = this,
                meta = currentMeta,
                examJson = docx,
                sessionId = sessionId,
                studentSbd = studentSbd,
                studentName = studentName,
                deviceShort = deviceShort,
                bridgeNonce = bridgeNonce,
                savedDraftJson = savedDraft
            )
            webView.loadDataWithBaseURL("https://exam.edushield-lab.local/", html, "text/html", "UTF-8", null)
        } else {
            // Che do link ngoai: GO BO HOAN TOAN AndroidBridge de trang ngoai khong goi duoc
            if (bridgeAttached) {
                webView.removeJavascriptInterface("AndroidBridge")
                bridgeAttached = false
            }
            val first = currentContent.exams.firstOrNull { it.unlocked }
            if (first != null) {
                startHardwareCountdown(currentMeta.linkDurationMin * 60)
                loadLinkExam(first)
            }
        }
    }

    private fun loadLinkExam(ex: ExamItem) {
        currentExamTitle = ex.title
        statusLabel.text = "🟢 [$studentSbd] ${ex.title}"
        webView.loadUrl(ex.url)
    }

    private fun startHardwareCountdown(totalSec: Int) {
        if (examEndElapsedMs > 0L) return
        examEndElapsedMs = SystemClock.elapsedRealtime() + totalSec * 1000L
        updateCountdownHud()
    }

    private fun syncHardwareCountdown(meta: SessionMeta, fallbackDurationMin: Int) {
        val durMin = if (meta.durationMin > 0) meta.durationMin else fallbackDurationMin.coerceAtLeast(1)
        val effEndAt = when {
            meta.endAt > 0L -> meta.endAt
            meta.startedAt > 0L -> meta.startedAt + durMin * 60_000L
            else -> 0L
        }
        if (effEndAt > 0L) {
            val remMs = (effEndAt - api.serverNowMs()).coerceAtLeast(0L)
            examEndElapsedMs = SystemClock.elapsedRealtime() + remMs
            updateCountdownHud()
        } else if (examEndElapsedMs <= 0L) {
            startHardwareCountdown(durMin * 60)
        }
    }

    private fun updateCountdownHud() {
        if (examEndElapsedMs <= 0L) return
        val remSec = ((examEndElapsedMs - SystemClock.elapsedRealtime()) / 1000L).coerceAtLeast(0L)
        val m = remSec / 60
        val s = remSec % 60
        timerLabel.text = "%02d:%02d".format(m, s)
        if (remSec == 0L && !isSubmitted) {
            if (currentMeta.examMode == "docx" && examRendered) {
                webView.evaluateJavascript("if(window.computeScore) computeScore();", null)
            } else {
                finalizeSubmission()
            }
        }
    }

    inner class WebAppBridge {
        @JavascriptInterface
        fun saveDraft(nonce: String, answersJson: String) {
            if (nonce != bridgeNonce || isSubmitted) return
            rawAnswersJson = answersJson
            prefs.edit().putString(draftPrefKey(), answersJson).apply()
        }

        @JavascriptInterface
        fun reportFastHard(nonce: String, qId: String, secSpent: Int) {
            if (nonce != bridgeNonce || isSubmitted) return
            fastHardCount++
            lastFlagReason = "Khoanh siêu nhanh câu khó ($qId trong ${secSpent}s)"
            sendHeartbeat()
        }

        @JavascriptInterface
        fun requestReverseQuery(nonce: String, qId: String, rqJsonStr: String) {
            if (nonce != bridgeNonce || isSubmitted) return
            try {
                val obj = JSONObject(rqJsonStr)
                val optsArr = obj.optJSONArray("opts") ?: JSONArray()
                val opts = (0 until optsArr.length()).map { optsArr.optString(it) }
                val cp = CheckpointItem(qId, obj.optString("q", ""), opts, obj.optInt("ans", 0))
                ui.post { showNativeReverseQuery(cp) }
            } catch (_: Exception) {}
        }

        @JavascriptInterface
        fun requestConfirmSubmit(nonce: String) {
            if (nonce != bridgeNonce || isSubmitted) return
            ui.post { confirmFinishExam() }
        }

        @JavascriptInterface
        fun onSubmitted(nonce: String, summary: String, anomaly: String, answersJson: String, fastHard: Int) {
            if (nonce != bridgeNonce || isSubmitted) return
            scoreSummary = summary
            extraAnomaly = anomaly
            rawAnswersJson = answersJson
            fastHardCount = max(fastHardCount, fastHard)
            ui.post { finalizeSubmission() }
        }
    }

    private fun showNativeReverseQuery(cp: CheckpointItem) {
        if (isSubmitted || isLocked || activeRqDialog?.isShowing == true) return
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(44, 24, 44, 16)
        }
        val timerTv = TextView(this).apply {
            text = "⏱ Còn lại: 15s"
            setTextColor(Color.parseColor("#C0392B"))
            setTypeface(null, Typeface.BOLD)
            textSize = 15f
            setPadding(0, 0, 0, 12)
        }
        val qTv = TextView(this).apply {
            text = cp.q
            textSize = 15f
            setTextColor(Color.parseColor("#1E293B"))
            setPadding(0, 0, 0, 18)
        }
        container.addView(timerTv)
        container.addView(qTv)

        val indices = cp.opts.indices.shuffled()
        var answered = false
        val finishRq: (Boolean) -> Unit = { passed ->
            if (!answered) {
                answered = true
                activeRqTimer?.cancel()
                activeRqDialog?.dismiss()
                rqTotal++
                if (passed) rqPassed++
                sendHeartbeat()
            }
        }

        for (origIdx in indices) {
            val btn = Button(this).apply {
                text = cp.opts[origIdx]
                isAllCaps = false
                setOnClickListener { finishRq(origIdx == cp.ans) }
            }
            container.addView(btn)
        }

        val dlg = AlertDialog.Builder(this)
            .setTitle("🔄 Truy vấn ngược kiểm chứng")
            .setView(container)
            .setCancelable(false)
            .create()
        activeRqDialog = dlg
        dlg.show()

        activeRqTimer = object : CountDownTimer(15000L, 1000L) {
            override fun onTick(ms: Long) { timerTv.text = "⏱ Còn lại: ${(ms / 1000L) + 1}s" }
            override fun onFinish() { finishRq(false) }
        }.start()
    }

    private fun showExamPicker() {
        val unlocked = currentContent.exams.filter { it.unlocked }
        if (unlocked.isEmpty()) return
        AlertDialog.Builder(this)
            .setTitle("Chọn đề làm bài")
            .setItems(unlocked.map { it.title }.toTypedArray()) { _, idx -> loadLinkExam(unlocked[idx]) }
            .show()
    }

    private fun showSubmitConfirmDialog(msg: String) {
        AlertDialog.Builder(this)
            .setTitle("Xác nhận nộp bài")
            .setMessage(msg)
            .setPositiveButton("Nộp bài") { _, _ ->
                if (currentMeta.examMode == "docx" && examRendered) {
                    webView.evaluateJavascript("if(window.computeScore) computeScore();", null)
                } else {
                    finalizeSubmission()
                }
            }
            .setNegativeButton("Làm tiếp", null)
            .show()
    }

    private fun confirmFinishExam() {
        if (isSubmitted) return
        val baseMsg = "Sau khi nộp bài, hệ thống sẽ chốt điểm, xuất mã QR dự phòng và ngắt giám sát. Em chắc chắn nộp bài chứ?"
        if (currentMeta.examMode == "docx" && examRendered) {
            webView.evaluateJavascript("window.getUnansweredSummary ? window.getUnansweredSummary() : ''") { raw ->
                var msg = baseMsg
                try {
                    if (!raw.isNullOrBlank() && raw != "null" && raw != "\"\"") {
                        val unwrapped = if (raw.startsWith("\"")) JSONArray("[$raw]").getString(0) else raw
                        val obj = JSONObject(unwrapped)
                        val arr = obj.optJSONArray("missing")
                        val tot = obj.optInt("total", 0)
                        if (arr != null && arr.length() > 0) {
                            val nums = (0 until arr.length()).map { arr.get(it).toString() }.joinToString(", ")
                            msg = "⚠️ Em còn ${arr.length()}/$tot câu chưa làm đủ (gồm cả câu Đúng/Sai thiếu ý a–d):\n👉 Câu: $nums\n\n$baseMsg"
                        } else if (tot > 0) {
                            msg = "✅ Em đã làm đủ $tot/$tot câu.\n\n$baseMsg"
                        }
                    }
                } catch (_: Exception) {}
                showSubmitConfirmDialog(msg)
            }
        } else {
            showSubmitConfirmDialog(baseMsg)
        }
    }

    private fun finalizeSubmission() {
        if (isSubmitted) return
        isSubmitted = true
        inExam = false
        ui.removeCallbacks(tickerRunnable)
        activeRqTimer?.cancel()
        activeRqDialog?.dismiss()
        antiCheat.stopMonitoring()
        sensorMonitor.stop()
        api.stopMetaStream()
        try { stopLockTask() } catch (_: Exception) {}

        if (scoreSummary.isBlank()) scoreSummary = "Đã hoàn thành ($currentExamTitle)"
        val payload = buildStudentPayload("submitted", includeRawAnswers = true)
        prefs.edit().putString("pending_submit_${sessionId}_${studentSbd}", payload.toString()).apply()

        val tsBucket = System.currentTimeMillis() / 1000L
        val sig = CryptoUtils.computeAppIntegrityHmac(this, sessionId, studentKey, deviceId, tsBucket).take(12)
        val receipt = if (currentMeta.zeroAnswerLeak && rawAnswersJson.isNotBlank() && rawAnswersJson.length <= 1600) {
            val b64Ans = android.util.Base64.encodeToString(rawAnswersJson.toByteArray(Charsets.UTF_8), android.util.Base64.NO_WRAP)
            "ESLAB2|$sessionId|$studentSbd|V$violations|R${payload.optInt("risk_score")}|$tsBucket|$b64Ans|$sig"
        } else {
            "ESLAB|$sessionId|$studentSbd|$scoreSummary|V$violations|R${payload.optInt("risk_score")}|$tsBucket|$sig"
        }
        val qrBmp = ExamWebRenderer.generateQrBitmap(receipt, 520)

        lockOverlay.visibility = View.GONE
        examLayout.visibility = View.GONE
        submittedScroll.visibility = View.VISIBLE
        submittedInfoText.text = "Thí sinh: [$studentSbd] $studentName\nKết quả: $scoreSummary"
        submittedSyncText.text = "⏳ Đang gửi bài lên máy chủ..."
        if (qrBmp != null) submittedQrImage.setImageBitmap(qrBmp)
        submittedReceiptText.text = "Mã biên nhận ký số offline (giữ màn hình nếu phòng mất Wi-Fi):\n$receipt"

        api.patchStudent(sessionId, studentKey, payload, enqueueOnFail = true) { ok ->
            ui.post {
                if (ok) {
                    prefs.edit().remove(draftPrefKey()).remove("pending_submit_${sessionId}_${studentSbd}").apply()
                    submittedSyncText.text = "🟢 Đã đồng bộ bài làm lên Trạm Chỉ Huy thành công!"
                    if (currentMeta.zeroAnswerLeak || currentMeta.twoTierScore) {
                        submittedSyncText.text = "🟢 Đã nộp bài! Đang chờ Trạm Hội đồng chấm Điểm tạm thời..."
                        startTwoTierResultPolling(0)
                    }
                } else {
                    submittedSyncText.text = "🟠 Mất Wi-Fi! Bài đã khóa an toàn trên máy — hãy đưa mã QR cho Giáo viên quét hoặc chờ có sóng."
                    scheduleOfflineRetry()
                }
            }
        }
    }

    private fun startTwoTierResultPolling(attempt: Int) {
        if (isFinishing || isDestroyed || attempt > 120) return
        val delayMs = if (attempt == 0) 1500L else 5000L
        ui.postDelayed({
            if (isFinishing || isDestroyed) return@postDelayed
            api.fetchTwoTierResult(sessionId, studentKey) { prov, off ->
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    if (off != null && !off.isNull("official_score")) {
                        val sc = off.optDouble("official_score", 0.0)
                        val trk = off.optString("track_text", "")
                        val pen = off.optInt("penalty_pct", 0)
                        val sb = StringBuilder()
                        sb.append("Thí sinh: [$studentSbd] $studentName\n")
                        sb.append("✅ ĐIỂM CHÍNH THỨC: ").append("%.2f".format(sc)).append(" đ")
                        if (trk.isNotBlank()) sb.append("\nPhân môn: ").append(trk)
                        if (pen > 0) sb.append("\n⚠️ Xử lý quy chế: -").append(pen).append("%")
                        submittedInfoText.text = sb.toString()
                        submittedSyncText.text = "🟢 Hội đồng thi đã chốt & công bố Điểm Chính Thức!"
                        return@post
                    }
                    if (prov != null && !prov.isNull("score_10")) {
                        val sc = prov.optDouble("score_10", 0.0)
                        val trk = prov.optString("track_text", "")
                        val sb = StringBuilder()
                        sb.append("Thí sinh: [$studentSbd] $studentName\n")
                        sb.append("⏳ ĐIỂM TẠM THỜI: ").append("%.2f".format(sc)).append(" đ")
                        if (trk.isNotBlank()) sb.append("\nPhân môn: ").append(trk)
                        sb.append("\n(Chờ Hội đồng thi chốt Điểm chính thức)")
                        submittedInfoText.text = sb.toString()
                        submittedSyncText.text = "🟡 Đã nhận Điểm tạm thời — tự cập nhật khi Hội đồng công bố Điểm chính thức."
                    }
                    startTwoTierResultPolling(attempt + 1)
                }
            }
        }, delayMs)
    }

    private fun scheduleOfflineRetry() {
        ui.postDelayed({
            val saved = prefs.getString("pending_submit_${sessionId}_${studentSbd}", null) ?: return@postDelayed
            api.patchStudent(sessionId, studentKey, JSONObject(saved), enqueueOnFail = false) { ok ->
                ui.post {
                    if (ok) {
                        prefs.edit().remove(draftPrefKey()).remove("pending_submit_${sessionId}_${studentSbd}").apply()
                        submittedSyncText.text = "🟢 Đã đồng bộ lại thành công lên Trạm Chỉ Huy!"
                    } else {
                        scheduleOfflineRetry()
                    }
                }
            }
        }, 6000L)
    }

    private fun triggerHardLock(reason: String) {
        if (isLocked || isSubmitted) return
        violations++
        lastFlagReason = reason
        isLocked = true
        isAway = false
        ui.post {
            lockReasonText.text = "Lý do: $reason\n(Tổng số vi phạm: $violations)\n\nVui lòng báo Giáo viên mở khóa từ xa hoặc nhập mã PIN."
            lockOverlay.visibility = View.VISIBLE
        }
        sendHeartbeat("locked")
    }

    private fun unlockLocal() {
        isLocked = false
        isAway = false
        lockOverlay.visibility = View.GONE
        if (!isSubmitted) sendHeartbeat("online")
    }

    private fun promptPinToUnlock() {
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        AlertDialog.Builder(this)
            .setTitle("Nhập Mã PIN Mở Khóa")
            .setView(input)
            .setPositiveButton("Xác nhận") { _, _ ->
                if (CryptoUtils.verifyPin(sessionId, input.text.toString(), currentMeta)) {
                    val patch = JSONObject().apply {
                        put("force_locked", false)
                        put("state", "online")
                    }
                    api.patchStudent(sessionId, studentKey, patch)
                    unlockLocal()
                } else {
                    Toast.makeText(this, "Sai mã PIN!", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("Hủy", null)
            .show()
    }

    private fun showWarningBanner(msg: String) {
        ui.post {
            warningBanner.text = msg
            warningBanner.visibility = View.VISIBLE
            ui.postDelayed({ warningBanner.visibility = View.GONE }, 8000L)
        }
    }

    private fun buildStudentPayload(forcedState: String? = null, includeRawAnswers: Boolean = false): JSONObject {
        val state = forcedState ?: when {
            isSubmitted -> "submitted"
            isLocked -> "locked"
            isAway -> "away"
            else -> "online"
        }
        val (riskScore, riskNotes) = RiskScorer.compute(
            violations = violations,
            sensorFlags = sensorFlags,
            totalAwaySec = (antiCheat.totalAwayMs / 1000L).toInt(),
            rqPassed = rqPassed,
            rqTotal = rqTotal,
            adbOrEmuRisk = adbOrEmuFlag,
            btRisk = btRiskFlag,
            fastHardCount = fastHardCount
        )
        val combinedAnomaly = listOf(extraAnomaly, riskNotes).filter { it.isNotBlank() }.joinToString(" | ")
        val tsBucket = System.currentTimeMillis() / 60000L
        val hmac = CryptoUtils.computeAppIntegrityHmac(this, sessionId, studentKey, deviceId, tsBucket)

        return JSONObject().apply {
            put("sbd", studentSbd)
            put("name", studentName)
            put("device_lock", deviceId)
            put("client_type", "android_app")
            put("shield_level", "hard")
            put("shield_label", "EduShield Exam")
            put("app_version", BuildConfig.VERSION_NAME)
            put("app_sig_hmac", hmac)
            put("device_type", if (isTablet()) "Tablet" else "Phone")
            put("mode", if (antiCheat.isKioskOwner()) "kiosk" else "personal")
            put("state", state)
            put("violations", violations)
            put("sensor_flags", sensorFlags)
            put("away_sec", (antiCheat.totalAwayMs / 1000L).toInt())
            put("risk_score", riskScore)
            put("last_flag_reason", lastFlagReason)
            put("anomaly_note", combinedAnomaly)
            put("evidence_count", evidenceCount)
            put("rq_passed", rqPassed)
            put("rq_total", rqTotal)
            put("score_summary", scoreSummary)
            put("current_exam", currentExamTitle)
            if (includeRawAnswers) {
                put("force_locked", false)
                put("raw_answers", try { JSONObject(rawAnswersJson) } catch (_: Exception) { rawAnswersJson })
            }
            put("last_seen", System.currentTimeMillis())
        }
    }

    private fun sendHeartbeat(forcedState: String? = null) {
        if (sessionId.isBlank() || studentKey.isBlank()) return
        if (isSubmitted && forcedState != "submitted") return
        api.patchStudent(sessionId, studentKey, buildStudentPayload(forcedState))
    }

    private fun draftPrefKey(): String = "draft_${sessionId}_${studentSbd}"

    private fun isTablet(): Boolean =
        (resources.configuration.screenLayout and Configuration.SCREENLAYOUT_SIZE_MASK) >= Configuration.SCREENLAYOUT_SIZE_LARGE

    private fun registerModernBackGuard() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val cb = OnBackInvokedCallback { handleBackAction() }
            backCallback = cb
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
        }
    }

    private fun handleBackAction() {
        if (!inExam) {
            finish()
            return
        }
        if (isLocked) return
        if (currentMeta.examMode == "link" && webView.canGoBack()) {
            webView.goBack()
        } else {
            Toast.makeText(this, "Không thể thoát khi đang trong phòng thi!", Toast.LENGTH_SHORT).show()
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        handleBackAction()
    }

    override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
        if (ev != null && antiCheat.inspectTouchEvent(ev)) return true
        return super.dispatchTouchEvent(ev)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (currentMeta.status == "running") antiCheat.onFocusChanged(hasFocus)
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (inExam && !isSubmitted && currentMeta.status == "running") {
            antiCheat.onActivityPaused()
        }
    }

    override fun onPause() {
        super.onPause()
        if (inExam && !isSubmitted && currentMeta.status == "running") {
            antiCheat.onActivityPaused()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!inExam && !isSubmitted) {
            refreshPrecheckCard(currentMeta)
        } else if (inExam && !isSubmitted && currentMeta.status == "running") {
            isAway = false
            antiCheat.onActivityResumed()
            sendHeartbeat()
        }
    }

    @Suppress("DEPRECATION")
    override fun onMultiWindowModeChanged(isInMultiWindowMode: Boolean) {
        super.onMultiWindowModeChanged(isInMultiWindowMode)
        antiCheat.onMultiWindowOrPipChanged(isInMultiWindowMode)
    }

    @Suppress("DEPRECATION")
    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode)
        antiCheat.onMultiWindowOrPipChanged(isInPictureInPictureMode)
    }

    override fun onProvideAssistData(data: Bundle?) {
        // Chan tro ly man hinh / Circle to Search doc ngu canh de thi
        data?.clear()
    }

    override fun onProvideAssistContent(outContent: AssistContent?) {
        if (outContent != null) {
            outContent.structuredData = "{}"
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        inExam = false
        ui.removeCallbacks(tickerRunnable)
        activeRqTimer?.cancel()
        antiCheat.stopMonitoring()
        sensorMonitor.stop()
        evidenceCam.release()
        api.shutdown()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            (backCallback as? OnBackInvokedCallback)?.let {
                try { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) } catch (_: Exception) {}
            }
        }
    }
}
