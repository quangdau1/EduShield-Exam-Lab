// EduShield v9.0 — Student Bank HTTP Routes (/v1/students/*)
import { readJsonBody, hasScope } from "../../middleware/guards.js";

function mapErr(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("ALREADY_RESTORED") || msg.includes("EXPIRED")) return 409;
  if (msg.startsWith("INVALID_") || msg.startsWith("EMPTY_") || msg.startsWith("DUPLICATE_") || msg.includes("SAME_YEAR") || msg.includes("SOURCE_YEAR_EMPTY")) return 422;
  return 400;
}

async function safeAudit(store, ctx, action, target, meta) {
  if (!store || typeof store.appendAudit !== "function" || !ctx.school_id) return;
  try { await store.appendAudit(ctx, action, target, meta || {}); } catch (_) {}
}

async function evaluateStudentQuota(saasService, studentBankService, schoolId, academicYearId, mode, incomingRows) {
  if (!saasService || typeof saasService.getTenantSubscription !== "function") return null;
  const sub = await saasService.getTenantSubscription(schoolId);
  const maxStudents = Number(sub && sub.max_students ? sub.max_students : 0);
  if (!Number.isFinite(maxStudents) || maxStudents <= 0) return null;
  const existing = await studentBankService.listEnrollments(schoolId, academicYearId, { status: "ACTIVE" });
  const normMode = String(mode || "MERGE").trim().toUpperCase();
  const rows = Array.isArray(incomingRows) ? incomingRows : [];
  const getKey = (r, idx) => String((r && (r.student_code || r.permanent_student_id || r.code || r.id)) || `row_${idx}`).trim().toUpperCase();
  const incomingSet = new Set(rows.map((r, i) => getKey(r, i)));
  let projected = incomingSet.size;
  if (normMode !== "REPLACE") {
    const merged = new Set(existing.map((r, i) => getKey(r, i)));
    for (const k of incomingSet) merged.add(k);
    projected = merged.size;
  }
  return {
    max_students: maxStudents,
    current_students: existing.length,
    projected_students: projected,
    plan_code: sub.plan_code || "",
    exceeded: projected > maxStudents
  };
}

export async function handleStudentBankRoutes({ req, m, p, url, ctx, sendJson, studentBankService, saasService, store }) {
  if (!p.startsWith("/v1/students/")) return false;
  if (ctx.bound_session_id) { sendJson(403, { ok: false, error: "STUDENT_TOKEN_FORBIDDEN" }); return true; }
  if (!ctx.school_id) { sendJson(400, { ok: false, error: "SCHOOL_CONTEXT_REQUIRED" }); return true; }

  try {
    if (m === "GET" && p === "/v1/students/enrollments") {
      const yr = url.searchParams.get("academic_year_id") || "2026-2027";
      const rows = await studentBankService.listEnrollments(ctx.school_id, yr, {
        campus_id: url.searchParams.get("campus_id") || "",
        class_name: url.searchParams.get("class_name") || "",
        status: url.searchParams.get("status") || ""
      });
      sendJson(200, { ok: true, academic_year_id: yr, total: rows.length, students: rows });
      return true;
    }

    if (m === "POST" && p === "/v1/students/import/preview") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board")) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_OR_BOARD_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const yr = body.academic_year_id || "2026-2027";
      const preview = await studentBankService.previewImport(ctx.school_id, yr, body.mode || "MERGE", body.students);
      const quota = await evaluateStudentQuota(saasService, studentBankService, ctx.school_id, yr, body.mode || "MERGE", body.students);
      sendJson(200, { ok: true, ...preview, ...(quota ? { quota } : {}) });
      return true;
    }

    if (m === "POST" && p === "/v1/students/import/commit") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board")) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_OR_BOARD_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const yr = body.academic_year_id || "2026-2027";
      const quota = await evaluateStudentQuota(saasService, studentBankService, ctx.school_id, yr, body.mode || "MERGE", body.students);
      if (quota && quota.exceeded) {
        sendJson(403, { ok: false, error: "STUDENT_QUOTA_EXCEEDED", ...quota });
        return true;
      }
      const result = await studentBankService.commitImport(ctx.uid, ctx.school_id, yr, body.mode || "MERGE", body.students);
      await safeAudit(store, ctx, "STUDENT_BANK_IMPORT_" + result.mode, result.academic_year_id, { snapshot_id: result.snapshot_id, counts: result.counts });
      sendJson(200, { ok: true, ...result });
      return true;
    }

    if (m === "GET" && p === "/v1/students/snapshots") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board")) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_OR_BOARD_REQUIRED" }); return true; }
      const yr = url.searchParams.get("academic_year_id") || null;
      const snapshots = await studentBankService.listSnapshots(ctx.school_id, yr);
      sendJson(200, { ok: true, snapshots });
      return true;
    }

    const mRes = p.match(/^\/v1\/students\/snapshots\/([^/]+)\/restore$/);
    if (m === "POST" && mRes) {
      if (!hasScope(ctx, "school_admin")) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_REQUIRED" }); return true; }
      const out = await studentBankService.restoreSnapshot(ctx.uid, ctx.school_id, decodeURIComponent(mRes[1]));
      await safeAudit(store, ctx, "STUDENT_BANK_RESTORE_SNAPSHOT", out.snapshot_id, { academic_year_id: out.academic_year_id, restored_count: out.restored_count });
      sendJson(200, { ok: true, ...out });
      return true;
    }

    if (m === "POST" && p === "/v1/students/rollover") {
      if (!hasScope(ctx, "school_admin")) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const out = await studentBankService.rolloverAcademicYear(ctx.uid, ctx.school_id, body);
      await safeAudit(store, ctx, "STUDENT_BANK_ROLLOVER", out.from_year + "->" + out.to_year, out);
      sendJson(200, { ok: true, ...out });
      return true;
    }

    sendJson(404, { ok: false, error: "STUDENT_BANK_ROUTE_NOT_FOUND" });
    return true;
  } catch (err) {
    sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
    return true;
  }
}
