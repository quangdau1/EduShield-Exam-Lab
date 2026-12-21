package vn.edushield.lab.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.Paint
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class EvidenceCameraManager(private val context: Context) {
    private val busy = AtomicBoolean(false)
    private var thread: HandlerThread? = null
    private var camHandler: Handler? = null

    private fun ensureThread(): Handler {
        if (thread == null || thread?.isAlive != true) {
            thread = HandlerThread("EduShieldCamThread").apply { start() }
            camHandler = Handler(thread!!.looper)
        }
        return camHandler!!
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun captureFrontGrayscaleBase64(onCaptured: (String) -> Unit) {
        if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return
        if (!busy.compareAndSet(false, true)) return

        val handler = ensureThread()
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val frontId = try {
            cm.cameraIdList.firstOrNull {
                cm.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
            }
        } catch (_: Exception) { null }

        if (frontId == null) {
            busy.set(false)
            return
        }

        val sensorOrientation = try {
            cm.getCameraCharacteristics(frontId).get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 270
        } catch (_: Exception) { 270 }

        val reader = ImageReader.newInstance(320, 240, ImageFormat.JPEG, 3)
        var openedCam: CameraDevice? = null
        val closed = AtomicBoolean(false)
        val frameCounter = AtomicInteger(0)

        fun cleanup() {
            if (closed.compareAndSet(false, true)) {
                try { openedCam?.close() } catch (_: Exception) {}
                try { reader.close() } catch (_: Exception) {}
                busy.set(false)
            }
        }

        // Watchdog 6 giay chong treo tai nguyen camera tren Android 14/15
        handler.postDelayed({ cleanup() }, 6000L)

        try {
            cm.openCamera(frontId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    openedCam = camera
                    reader.setOnImageAvailableListener({ r ->
                        val img = try { r.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
                        val idx = frameCounter.incrementAndGet()
                        // Bo 2 frame dau de AE/AWB can bang sang -> chong anh den kit
                        if (idx < 3) {
                            img.close()
                            return@setOnImageAvailableListener
                        }
                        try {
                            val buf = img.planes[0].buffer
                            val raw = ByteArray(buf.remaining()).also { buf.get(it) }
                            img.close()
                            val b64 = encodeGrayscaleUpright(raw, sensorOrientation)
                            cleanup()
                            if (b64 != null) onCaptured(b64)
                        } catch (_: Exception) {
                            try { img.close() } catch (_: Exception) {}
                            cleanup()
                        }
                    }, handler)

                    try {
                        camera.createCaptureSession(listOf(reader.surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(session: CameraCaptureSession) {
                                try {
                                    val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                                        addTarget(reader.surface)
                                    }.build()
                                    // Chup 3 frame cach nhau 180ms de warmup sang tu dong
                                    session.capture(req, null, handler)
                                    handler.postDelayed({
                                        if (!closed.get()) try { session.capture(req, null, handler) } catch (_: Exception) {}
                                    }, 180L)
                                    handler.postDelayed({
                                        if (!closed.get()) try { session.capture(req, null, handler) } catch (_: Exception) {}
                                    }, 360L)
                                } catch (_: Exception) { cleanup() }
                            }
                            override fun onConfigureFailed(session: CameraCaptureSession) { cleanup() }
                        }, handler)
                    } catch (_: Exception) { cleanup() }
                }
                override fun onDisconnected(camera: CameraDevice) { cleanup() }
                override fun onError(camera: CameraDevice, error: Int) { cleanup() }
            }, handler)
        } catch (_: Exception) {
            cleanup()
        }
    }

    private fun encodeGrayscaleUpright(rawBytes: ByteArray, rotationDeg: Int): String? {
        val src = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size) ?: return null
        val matrix = Matrix().apply { postRotate(rotationDeg.toFloat()) }
        val rotated = Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, true)
        if (rotated !== src) src.recycle()

        val gray = Bitmap.createBitmap(rotated.width, rotated.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(gray)
        val paint = Paint().apply {
            colorFilter = ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(0f) })
        }
        canvas.drawBitmap(rotated, 0f, 0f, paint)
        rotated.recycle()

        val out = ByteArrayOutputStream()
        gray.compress(Bitmap.CompressFormat.JPEG, 52, out)
        gray.recycle()
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    fun release() {
        try { thread?.quitSafely() } catch (_: Exception) {}
        thread = null
        camHandler = null
    }
}
