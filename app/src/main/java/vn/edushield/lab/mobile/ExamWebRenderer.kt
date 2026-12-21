package vn.edushield.lab.mobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import org.json.JSONObject

object ExamWebRenderer {
    fun buildDocxHtml(
        context: Context,
        meta: SessionMeta,
        examJson: JSONObject,
        sessionId: String,
        studentSbd: String,
        studentName: String,
        deviceShort: String,
        bridgeNonce: String,
        savedDraftJson: String
    ): String {
        val template = context.assets.open("exam_template.html")
            .bufferedReader(Charsets.UTF_8)
            .use { it.readText() }

        val draftObj = try {
            if (savedDraftJson.isNotBlank()) JSONObject(savedDraftJson) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }

        val bootstrap = JSONObject().apply {
            put("sessionId", sessionId)
            put("studentSbd", studentSbd)
            put("studentName", studentName)
            put("deviceShort", deviceShort)
            put("bridgeNonce", bridgeNonce)
            put("examProfile", meta.examProfile)
            put("isAssessment", meta.isAssessment)
            put("maskMode", if (meta.enableMask) meta.maskMode else "off")
            put("enablePov", meta.enablePov)
            put("enableOcrTrap", meta.enableOcrTrap)
            put("perQuestionTimer", meta.perQuestionTimer)
            put("lockBackNavigation", meta.lockBackNavigation)
            put("rqMinLevel", meta.rqMinLevel)
            put("shuffleQuestions", meta.shuffleQuestions)
            put("shuffleOptions", meta.shuffleOptions)
            put("exam", examJson)
            put("draft", draftObj)
        }

        // Chong pha the </script> neu de Tin hoc co ma HTML
        val safeJson = bootstrap.toString().replace("</", "<\\/")
        return template.replace("/*__EXAM_BOOTSTRAP_JSON__*/", safeJson)
    }

    fun generateQrBitmap(content: String, sizePx: Int = 520): Bitmap? {
        return try {
            val hints = mapOf(
                EncodeHintType.CHARACTER_SET to "UTF-8",
                EncodeHintType.MARGIN to 1
            )
            val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
            val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
            for (y in 0 until sizePx) {
                for (x in 0 until sizePx) {
                    bmp.setPixel(x, y, if (matrix.get(x, y)) Color.BLACK else Color.WHITE)
                }
            }
            bmp
        } catch (_: Exception) {
            null
        }
    }
}
