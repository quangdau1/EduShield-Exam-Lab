// EduShield v9.0 — Blind Vault Guard, Incident Recovery & A4 QR Essay Sheet Manifest
import crypto from "node:crypto";

export function evaluateBlindVaultAccess({ vaultStatus, approvalsCount = 0, breakGlassReason = "" }) {
  const st = String(vaultStatus || "SEALED").toUpperCase();
  if (st === "RELEASED" && approvalsCount >= 2) return { allowed: true, mode: "DUAL_APPROVED" };
  const reason = String(breakGlassReason || "").trim();
  if (reason.length >= 8) return { allowed: true, mode: "BREAK_GLASS_AUDITED", reason };
  return { allowed: false, error: "STRICT_BLIND_VAULT_LOCKED", required_reason_min_len: 8 };
}

export function computeIncidentRecovery({ action, currentDeadlineMs = 0, extensionSec = 0, nowMs = Date.now() }) {
  const act = String(action || "").trim().toUpperCase();
  const ext = Number(extensionSec || 0);
  if (!["PAUSE_INCIDENT", "RESUME_WITH_EXTENSION", "FORCE_SUBMIT_RECOVERY"].includes(act)) {
    throw new Error("INVALID_RECOVERY_ACTION");
  }
  if (!Number.isFinite(ext) || ext < 0 || ext > 7200) throw new Error("INVALID_EXTENSION_SEC");
  const baseMs = Math.max(Number(currentDeadlineMs || 0), Number(nowMs));
  if (act === "PAUSE_INCIDENT") {
    return { action: act, state: "PAUSED", next_deadline_ms: baseMs, extended_sec: 0 };
  }
  if (act === "RESUME_WITH_EXTENSION") {
    return { action: act, state: "ACTIVE", next_deadline_ms: baseMs + ext * 1000, extended_sec: ext };
  }
  return { action: act, state: "SUBMITTED_RECOVERY", next_deadline_ms: Number(nowMs), extended_sec: 0 };
}

export function buildQrSheetManifest({ schoolId, examId, sheets = [], secret = "edushield-qr" }) {
  if (!schoolId || !examId) throw new Error("SCHOOL_AND_EXAM_REQUIRED");
  if (!Array.isArray(sheets) || sheets.length === 0) throw new Error("SHEETS_REQUIRED");
  const items = sheets.map((s, idx) => {
    const studentCode = String(s.student_code || s.student_id || "").trim().toUpperCase();
    const sheetNo = Number(s.sheet_no || idx + 1);
    if (!studentCode) throw new Error("STUDENT_CODE_REQUIRED_ROW_" + (idx + 1));
    const payload = `${schoolId}|${examId}|${studentCode}|${sheetNo}`;
    const sig = crypto.createHmac("sha256", String(secret)).update(payload).digest("hex").slice(0, 16);
    return { student_code: studentCode, sheet_no: sheetNo, qr_payload: payload, sig, color_bands: ["AI_MATCH", "REVIEW_NEEDED", "MANUAL_OVERRIDE"] };
  });
  return { school_id: schoolId, exam_id: examId, total_sheets: items.length, items };
}
