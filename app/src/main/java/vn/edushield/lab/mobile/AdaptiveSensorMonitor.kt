package vn.edushield.lab.mobile

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

class AdaptiveSensorMonitor(
    context: Context,
    private val onSecondPhoneSuspected: (String) -> Unit
) : SensorEventListener {

    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private var running = false

    private var emaMag = -1f
    private var emaLux = -1f
    private var proximityMaxRange = 5f

    private var flatDeskSinceMs = 0L
    private var lastGyroMotionMs = 0L
    private var lastMagSpikeMs = 0L
    private var lastLuxDropMs = 0L
    private var lastProximityNearMs = 0L
    private var lastTriggerMs = 0L

    fun start() {
        if (running) return
        running = true
        register(Sensor.TYPE_ACCELEROMETER)
        register(Sensor.TYPE_MAGNETIC_FIELD)
        register(Sensor.TYPE_LIGHT)
        register(Sensor.TYPE_GYROSCOPE)
        sm.getDefaultSensor(Sensor.TYPE_PROXIMITY)?.let {
            proximityMaxRange = it.maximumRange
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    fun stop() {
        if (!running) return
        running = false
        sm.unregisterListener(this)
    }

    fun isFlatAndStill(): Boolean {
        val now = SystemClock.elapsedRealtime()
        return flatDeskSinceMs > 0L && (now - flatDeskSinceMs > 6000L) && (now - lastGyroMotionMs > 4000L)
    }

    private fun register(type: Int) {
        sm.getDefaultSensor(type)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onSensorChanged(event: SensorEvent?) {
        if (!running) return
        val e = event ?: return
        val now = SystemClock.elapsedRealtime()

        when (e.sensor.type) {
            Sensor.TYPE_ACCELEROMETER -> {
                val g = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
                val isFlat = g > 0.1f && abs(e.values[2] / g) > 0.96f
                if (isFlat) {
                    if (flatDeskSinceMs == 0L) flatDeskSinceMs = now
                } else {
                    flatDeskSinceMs = 0L
                }
            }
            Sensor.TYPE_GYROSCOPE -> {
                val omega = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
                if (omega > 0.22f) lastGyroMotionMs = now
            }
            Sensor.TYPE_MAGNETIC_FIELD -> {
                val mag = sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2])
                if (emaMag < 0f) {
                    emaMag = mag
                } else if (abs(mag - emaMag) > 36f) {
                    lastMagSpikeMs = now
                    evaluateFusion(now)
                } else {
                    emaMag = emaMag * 0.96f + mag * 0.04f
                }
            }
            Sensor.TYPE_LIGHT -> {
                val lux = e.values[0]
                if (emaLux < 0f) {
                    emaLux = lux
                } else if (emaLux > 25f && lux < emaLux * 0.40f) {
                    lastLuxDropMs = now
                    evaluateFusion(now)
                } else {
                    emaLux = emaLux * 0.95f + lux * 0.05f
                }
            }
            Sensor.TYPE_PROXIMITY -> {
                val dist = e.values[0]
                val nearThreshold = min(proximityMaxRange, 4f)
                if (dist < nearThreshold) {
                    lastProximityNearMs = now
                    evaluateFusion(now)
                }
            }
        }
    }

    private fun evaluateFusion(now: Long) {
        if (now - lastTriggerMs < 20000L) return
        if (!isFlatAndStill()) return
        val hasMag = (now - lastMagSpikeMs) < 5000L
        val hasShadow = (now - lastLuxDropMs) < 5000L
        val hasProx = (now - lastProximityNearMs) < 5000L
        val cues = (if (hasMag) 1 else 0) + (if (hasShadow) 1 else 0) + (if (hasProx) 1 else 0)
        if (cues >= 2) {
            lastTriggerMs = now
            flatDeskSinceMs = now
            val tags = mutableListOf("Đặt phẳng tĩnh")
            if (hasMag) tags.add("Xung từ trường")
            if (hasShadow) tags.add("Che bóng đột ngột")
            if (hasProx) tags.add("Vật áp sát màn hình")
            onSecondPhoneSuspected(tags.joinToString(" + "))
        }
    }
}
