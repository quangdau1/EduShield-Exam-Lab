package vn.edushield.lab.mobile

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.bluetooth.BluetoothManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.hardware.display.DisplayManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityManager

data class PrecheckResult(
    val btEnabled: Boolean,
    val btAudioOrHidConnected: Boolean,
    val highRiskA11yNames: List<String>,
    val systemA11yNames: List<String>,
    val otherA11yNames: List<String>,
    val hasExternalDisplay: Boolean,
    val adbEnabled: Boolean,
    val isEmulator: Boolean,
    val isMultiWindow: Boolean,
    val isKioskOwner: Boolean,
    val blockingReasons: List<String>,
    val warningReasons: List<String>
) {
    val passedAssessmentGate: Boolean get() = blockingReasons.isEmpty()
}

class AntiCheatGuard(
    private val activity: Activity,
    private val onInstantAway: (String) -> Unit,
    private val onHardViolation: (String) -> Unit,
    private val onSoftWarning: (String) -> Unit
) {
    private val displayManager = activity.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
    private val uiHandler = Handler(Looper.getMainLooper())

    @Volatile private var monitoring = false
    @Volatile private var currentMeta = SessionMeta()
    @Volatile private var exemptAccessibility = false

    private var awayStartElapsedMs = 0L
    var totalAwayMs: Long = 0L
        private set
    var leaveCount: Int = 0
        private set

    private var screenCaptureCallback: Any? = null

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) {
            if (monitoring && displayId != Display.DEFAULT_DISPLAY) {
                onHardViolation("Phát hiện kết nối màn hình ngoài / chiếu không dây")
            }
        }
        override fun onDisplayRemoved(displayId: Int) {}
        override fun onDisplayChanged(displayId: Int) {}
    }

    fun updatePolicy(meta: SessionMeta, exemptA11y: Boolean = false) {
        currentMeta = meta
        exemptAccessibility = exemptA11y
    }

    fun startMonitoring(meta: SessionMeta, exemptA11y: Boolean = false) {
        currentMeta = meta
        exemptAccessibility = exemptA11y
        if (monitoring) return
        monitoring = true
        clearClipboard()
        displayManager.registerDisplayListener(displayListener, uiHandler)
        registerScreenCaptureGuard()
    }

    fun stopMonitoring() {
        if (!monitoring) return
        monitoring = false
        try { displayManager.unregisterDisplayListener(displayListener) } catch (_: Exception) {}
        unregisterScreenCaptureGuard()
    }

    fun runPrecheck(meta: SessionMeta, exemptA11y: Boolean = false): PrecheckResult {
        val btOn = isBluetoothEnabled()
        val btActiveDevice = isBluetoothAudioOrExternalKeyboardConnected()
        val (sysA11y, otherA11y, highRiskA11y) = inspectAccessibilityServices()
        val extDisplay = hasExternalDisplay()
        val adbOn = isAdbEnabled()
        val emu = isLikelyEmulator()
        val multiWin = isInMultiWindow()
        val kiosk = isKioskOwner()

        val blocking = mutableListOf<String>()
        val warnings = mutableListOf<String>()

        if (meta.isAssessment) {
            if (btOn) blocking.add("Bluetooth đang bật (cần tắt trước khi vào phòng thi)")
            if (highRiskA11y.isNotEmpty() && !exemptA11y) {
                blocking.add("Dịch vụ đọc màn hình bên thứ 3 đang bật: ${highRiskA11y.joinToString(", ")}")
            }
            if (extDisplay) blocking.add("Đang kết nối màn hình ngoài / Cast / Scrcpy")
            if (multiWin) blocking.add("Đang mở chế độ chia đôi màn hình / cửa sổ nổi")
            if (adbOn) blocking.add("Đang bật USB Debugging (ADB)")
            if (emu) warnings.add("Thiết bị có dấu hiệu trình giả lập Android")
            if (sysA11y.isNotEmpty()) warnings.add("Trợ năng hệ thống: ${sysA11y.joinToString(", ")}")
            if (otherA11y.isNotEmpty()) warnings.add("Tiện ích trợ năng ngoài: ${otherA11y.joinToString(", ")}")
        } else {
            if (btActiveDevice) warnings.add("Đang kết nối tai nghe/bàn phím Bluetooth")
            if (highRiskA11y.isNotEmpty()) warnings.add("Có app trợ năng đọc màn hình: ${highRiskA11y.joinToString(", ")}")
            if (extDisplay) warnings.add("Đang chiếu màn hình ngoài")
        }

        return PrecheckResult(
            btEnabled = btOn,
            btAudioOrHidConnected = btActiveDevice,
            highRiskA11yNames = highRiskA11y,
            systemA11yNames = sysA11y,
            otherA11yNames = otherA11y,
            hasExternalDisplay = extDisplay,
            adbEnabled = adbOn,
            isEmulator = emu,
            isMultiWindow = multiWin,
            isKioskOwner = kiosk,
            blockingReasons = blocking,
            warningReasons = warnings
        )
    }

    fun checkRuntimeEnvironment() {
        if (!monitoring) return
        if (hasExternalDisplay()) {
            onHardViolation("Phát hiện bật chiếu màn hình / màn hình ảo trong giờ thi")
            return
        }
        if (isInMultiWindow()) {
            onHardViolation("Phát hiện chia đôi màn hình / Pop-up trong giờ thi")
            return
        }
        val btOn = isBluetoothEnabled()
        val btConnected = isBluetoothAudioOrExternalKeyboardConnected()
        if (btConnected) {
            onHardViolation("Phát hiện kết nối tai nghe / bàn phím Bluetooth trong giờ thi")
            return
        }
        if (btOn) {
            if (currentMeta.isAssessment || currentMeta.btPolicy == "strict") {
                onHardViolation("Phát hiện bật lại Bluetooth trong giờ thi đánh giá")
                return
            } else {
                onSoftWarning("Bluetooth đang bật (chưa kết nối thiết bị)")
            }
        }
        val (_, _, highRiskA11y) = inspectAccessibilityServices()
        if (highRiskA11y.isNotEmpty() && !exemptAccessibility) {
            if (currentMeta.isAssessment) {
                onHardViolation("Kích hoạt app đọc màn hình trong giờ thi: ${highRiskA11y.first()}")
            } else {
                onSoftWarning("Phát hiện trợ năng bên thứ 3: ${highRiskA11y.first()}")
            }
        }
    }

    fun onActivityPaused() {
        if (!monitoring) return
        if (awayStartElapsedMs == 0L) {
            awayStartElapsedMs = SystemClock.elapsedRealtime()
            onInstantAway("Rời màn hình ứng dụng")
        }
    }

    fun onActivityResumed() {
        if (!monitoring) return
        clearClipboard()
        if (awayStartElapsedMs > 0L) {
            val deltaMs = (SystemClock.elapsedRealtime() - awayStartElapsedMs).coerceAtLeast(0L)
            awayStartElapsedMs = 0L
            totalAwayMs += deltaMs
            leaveCount++
            val budgetMs = currentMeta.graceBudgetSec * 1000L
            val maxLeaves = if (currentMeta.isAssessment) 2 else 5
            if (totalAwayMs >= budgetMs || leaveCount > maxLeaves) {
                onHardViolation("Vượt quỹ rời màn hình (${totalAwayMs / 1000}s / $leaveCount lần)")
            } else if (deltaMs >= 800L) {
                onSoftWarning("Rời màn hình ngắn ${deltaMs / 1000.0}s (lần $leaveCount)")
            }
        }
    }

    fun onFocusChanged(hasFocus: Boolean) {
        if (!monitoring) return
        if (!hasFocus && awayStartElapsedMs == 0L) {
            awayStartElapsedMs = SystemClock.elapsedRealtime()
            onInstantAway("Mất tiêu điểm cửa sổ (kéo thanh thông báo / cửa sổ nổi)")
        } else if (hasFocus && awayStartElapsedMs > 0L) {
            onActivityResumed()
        }
    }

    fun onMultiWindowOrPipChanged(inMultiOrPip: Boolean) {
        if (monitoring && inMultiOrPip) {
            onHardViolation("Mở cửa sổ nổi / chia đôi màn hình / PiP")
        }
    }

    fun inspectTouchEvent(ev: MotionEvent): Boolean {
        if (!monitoring) return false
        val obscured = (ev.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0
        val partial = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            (ev.flags and MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED) != 0
        if (obscured || partial) {
            onHardViolation("Phát hiện lớp phủ / bong bóng chat che khuất màn hình thi")
            return true
        }
        return false
    }

    fun clearClipboard() {
        try {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                cm.clearPrimaryClip()
            } else {
                cm.setPrimaryClip(ClipData.newPlainText("", ""))
            }
        } catch (_: Exception) {}
    }

    fun isBluetoothEnabled(): Boolean {
        return try {
            val bm = activity.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            bm?.adapter?.isEnabled == true
        } catch (_: Exception) {
            false
        }
    }

    fun isBluetoothAudioOrExternalKeyboardConnected(): Boolean {
        try {
            val am = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            val outs = am?.getDevices(AudioManager.GET_DEVICES_OUTPUTS) ?: emptyArray()
            for (d in outs) {
                val t = d.type
                if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && t == AudioDeviceInfo.TYPE_BLE_HEADSET) return true
            }
        } catch (_: Exception) {}
        try {
            for (id in InputDevice.getDeviceIds()) {
                val dev = InputDevice.getDevice(id) ?: continue
                if (dev.isVirtual) continue
                val isKb = (dev.sources and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD &&
                    dev.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
                val isExt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) dev.isExternal else true
                if (isKb && isExt) return true
            }
        } catch (_: Exception) {}
        return false
    }

    fun inspectAccessibilityServices(): Triple<List<String>, List<String>, List<String>> {
        val sys = mutableListOf<String>()
        val other = mutableListOf<String>()
        val highRisk = mutableListOf<String>()
        try {
            val am = activity.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
            val list = am?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK) ?: emptyList()
            val pm = activity.packageManager
            for (svc in list) {
                val si = svc.resolveInfo?.serviceInfo
                val appInfo = si?.applicationInfo
                val label = si?.loadLabel(pm)?.toString()?.takeIf { it.isNotBlank() } ?: svc.id
                val isSystem = appInfo != null && (
                    (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 ||
                    (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
                )
                val canRead = (svc.capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_RETRIEVE_WINDOW_CONTENT) != 0
                when {
                    isSystem -> sys.add(label)
                    canRead -> highRisk.add(label)
                    else -> other.add(label)
                }
            }
        } catch (_: Exception) {}
        return Triple(sys, other, highRisk)
    }

    fun hasExternalDisplay(): Boolean {
        return try {
            displayManager.displays.any { it.displayId != Display.DEFAULT_DISPLAY }
        } catch (_: Exception) {
            false
        }
    }

    fun isInMultiWindow(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                activity.isInMultiWindowMode || activity.isInPictureInPictureMode
            } else false
        } catch (_: Exception) {
            false
        }
    }

    fun isAdbEnabled(): Boolean {
        return try {
            Settings.Global.getInt(activity.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
        } catch (_: Exception) {
            false
        }
    }

    fun isLikelyEmulator(): Boolean {
        val fp = Build.FINGERPRINT.lowercase()
        val model = Build.MODEL.lowercase()
        val prod = Build.PRODUCT.lowercase()
        val hw = Build.HARDWARE.lowercase()
        return fp.contains("generic") || fp.contains("vbox") || fp.contains("test-keys") ||
            model.contains("emulator") || model.contains("android sdk built for") ||
            prod.contains("sdk") || hw.contains("goldfish") || hw.contains("ranchu")
    }

    fun isKioskOwner(): Boolean {
        return try {
            val dpm = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            dpm.isDeviceOwnerApp(activity.packageName)
        } catch (_: Exception) {
            false
        }
    }

    private fun registerScreenCaptureGuard() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                val cb = Activity.ScreenCaptureCallback {
                    if (monitoring) {
                        onHardViolation("Phát hiện thao tác chụp màn hình (Android 14+)")
                    }
                }
                screenCaptureCallback = cb
                activity.registerScreenCaptureCallback(activity.mainExecutor, cb)
            } catch (_: Exception) {}
        }
    }

    private fun unregisterScreenCaptureGuard() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                val cb = screenCaptureCallback as? Activity.ScreenCaptureCallback ?: return
                activity.unregisterScreenCaptureCallback(cb)
                screenCaptureCallback = null
            } catch (_: Exception) {}
        }
    }
}
