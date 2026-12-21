package vn.edushield.lab.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.graphics.drawable.GradientDrawable
import android.hardware.camera2.*
import android.media.ImageReader
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.EnumMap
import java.util.concurrent.atomic.AtomicBoolean

class QrScanActivity : Activity() {
    companion object {
        const val EXTRA_SESSION_CODE = "extra_session_code"
        const val EXTRA_RAW_TEXT = "extra_raw_text"
        private const val REQ_CAM = 2026

        fun extractSessionCode(rawText: String): String {
            val s = rawText.trim()
            if (s.isEmpty()) return ""
            if (s.startsWith("http://", true) || s.startsWith("https://", true) || s.contains("session=")) {
                try {
                    val u = Uri.parse(s)
                    val q = u.getQueryParameter("session") ?: u.getQueryParameter("room") ?: u.getQueryParameter("code")
                    if (!q.isNullOrBlank()) return q.trim()
                } catch (_: Exception) {}
                val m = Regex("[?&](?:session|room|code)=([^&#]+)", RegexOption.IGNORE_CASE).find(s)
                if (m != null) return Uri.decode(m.groupValues[1]).trim()
            }
            return s.replace(Regex("[^A-Za-z0-9_-]"), "")
        }
    }

    private lateinit var textureView: TextureView
    private lateinit var statusTv: TextView
    private var bgThread: HandlerThread? = null
    private var bgHandler: Handler? = null
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private val foundFlag = AtomicBoolean(false)
    private var lastDecodeMs = 0L

    private val qrReader = MultiFormatReader().apply {
        val hints = EnumMap<DecodeHintType, Any>(DecodeHintType::class.java)
        hints[DecodeHintType.POSSIBLE_FORMATS] = listOf(BarcodeFormat.QR_CODE)
        hints[DecodeHintType.TRY_HARDER] = true
        setHints(hints)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = resources.displayMetrics.density
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        textureView = TextureView(this)
        root.addView(textureView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))

        val guideSize = (240 * dp).toInt()
        val guideBox = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                setColor(Color.TRANSPARENT)
                setStroke((3 * dp).toInt(), Color.parseColor("#22C55E"))
                cornerRadius = 14 * dp
            }
        }
        root.addView(guideBox, FrameLayout.LayoutParams(guideSize, guideSize, Gravity.CENTER))

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#B30F172A"))
            setPadding((16 * dp).toInt(), (18 * dp).toInt(), (16 * dp).toInt(), (14 * dp).toInt())
        }
        statusTv = TextView(this).apply {
            text = "📷 Đưa mã QR Phòng thi của Giám thị vào khung xanh"
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
        }
        topBar.addView(statusTv)
        root.addView(topBar, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ))

        val cancelBtn = Button(this).apply {
            text = "← Quay lại nhập tay"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#334155"))
            setOnClickListener { setResult(RESULT_CANCELED); finish() }
        }
        val btnLp = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        ).apply { bottomMargin = (28 * dp).toInt() }
        root.addView(cancelBtn, btnLp)
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        startBgThread()
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAM)
            return
        }
        if (textureView.isAvailable) openBackCamera()
        else textureView.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) { openBackCamera() }
            override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) {}
            override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean = true
            override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
        }
    }

    override fun onRequestPermissionsResult(req: Int, perms: Array<out String>, res: IntArray) {
        if (req == REQ_CAM && res.isNotEmpty() && res[0] == PackageManager.PERMISSION_GRANTED) {
            if (textureView.isAvailable) openBackCamera()
        } else {
            statusTv.text = "⚠️ Chưa cấp quyền Camera — hãy quay lại nhập mã phòng thủ công."
        }
    }

    override fun onPause() {
        closeCamera()
        stopBgThread()
        super.onPause()
    }

    private fun startBgThread() {
        bgThread = HandlerThread("QrCamBg").also { it.start() }
        bgHandler = Handler(bgThread!!.looper)
    }

    private fun stopBgThread() {
        bgThread?.quitSafely()
        try { bgThread?.join(400) } catch (_: Exception) {}
        bgThread = null; bgHandler = null
    }

    @SuppressLint("MissingPermission")
    private fun openBackCamera() {
        try {
            val mgr = getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val camId = mgr.cameraIdList.firstOrNull { id ->
                mgr.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: mgr.cameraIdList.firstOrNull() ?: return

            mgr.openCamera(camId, object : CameraDevice.StateCallback() {
                override fun onOpened(cam: CameraDevice) {
                    cameraDevice = cam
                    startPreviewSession(cam)
                }
                override fun onDisconnected(cam: CameraDevice) { cam.close(); cameraDevice = null }
                override fun onError(cam: CameraDevice, err: Int) {
                    cam.close(); cameraDevice = null
                    runOnUiThread { statusTv.text = "❌ Không mở được Camera (lỗi $err)." }
                }
            }, bgHandler)
        } catch (e: Exception) {
            statusTv.text = "❌ Lỗi Camera: ${e.message}"
        }
    }

    private fun startPreviewSession(cam: CameraDevice) {
        try {
            val st = textureView.surfaceTexture ?: return
            st.setDefaultBufferSize(1280, 720)
            val previewSurface = Surface(st)

            imageReader = ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 2).apply {
                setOnImageAvailableListener({ reader ->
                    val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                    try {
                        val now = System.currentTimeMillis()
                        if (foundFlag.get() || now - lastDecodeMs < 140L) return@setOnImageAvailableListener
                        lastDecodeMs = now
                        val yPlane = img.planes[0]
                        val buf = yPlane.buffer
                        val rowStride = yPlane.rowStride
                        val w = img.width; val h = img.height
                        val yData = ByteArray(w * h)
                        if (rowStride == w) {
                            buf.get(yData, 0, w * h)
                        } else {
                            for (r in 0 until h) {
                                buf.position(r * rowStride)
                                buf.get(yData, r * w, w)
                            }
                        }
                        val src = PlanarYUVLuminanceSource(yData, w, h, 0, 0, w, h, false)
                        val res = qrReader.decodeWithState(BinaryBitmap(HybridBinarizer(src)))
                        val raw = res.text ?: ""
                        val code = extractSessionCode(raw)
                        if (code.isNotEmpty() && foundFlag.compareAndSet(false, true)) {
                            runOnUiThread {
                                val data = Intent().putExtra(EXTRA_SESSION_CODE, code).putExtra(EXTRA_RAW_TEXT, raw)
                                setResult(RESULT_OK, data)
                                finish()
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        try { qrReader.reset() } catch (_: Exception) {}
                        img.close()
                    }
                }, bgHandler)
            }

            val req = cam.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(previewSurface)
                addTarget(imageReader!!.surface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            }
            @Suppress("DEPRECATION")
            cam.createCaptureSession(listOf(previewSurface, imageReader!!.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    captureSession = s
                    try { s.setRepeatingRequest(req.build(), null, bgHandler) } catch (_: Exception) {}
                }
                override fun onConfigureFailed(s: CameraCaptureSession) {
                    runOnUiThread { statusTv.text = "❌ Không cấu hình được luồng Camera." }
                }
            }, bgHandler)
        } catch (e: Exception) {
            runOnUiThread { statusTv.text = "❌ Lỗi khởi tạo Camera: ${e.message}" }
        }
    }

    private fun closeCamera() {
        try { captureSession?.close() } catch (_: Exception) {}
        try { cameraDevice?.close() } catch (_: Exception) {}
        try { imageReader?.close() } catch (_: Exception) {}
        captureSession = null; cameraDevice = null; imageReader = null
    }
}