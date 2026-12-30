// EduShield v9.0 — Matrix & Scoring Policy HTTP Routes (/v1/matrices/*)
import { readJsonBody, hasScope } from "../../middleware/guards.js";
import { ensureFeatureAllowed } from "../../middleware/feature-gate.js";

function mapErr(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("NOT_FOUND")) return 404;
  if (msg.startsWith("INVALID_") || msg.startsWith("NEGATIVE_") || msg.includes("_REQUIRED")) return 422;
  return 400;
}

export async function handleMatrixRoutes({ req, m, p, ctx, sendJson, matrixService, platformService, store }) {
  if (!p.startsWith("/v1/matrices")) return false;
  if (ctx.bound_session_id) { sendJson(403, { ok: false, error: "STUDENT_TOKEN_FORBIDDEN" }); return true; }
  if (!ctx.school_id) { sendJson(400, { ok: false, error: "SCHOOL_CONTEXT_REQUIRED" }); return true; }

  const isSuper = Array.isArray(ctx.scopes) && ctx.scopes.includes("super_admin");
  if (!isSuper) {
    const okFeat = await ensureFeatureAllowed("MATRIX_BUILDER", { school_id: ctx.school_id, uid: ctx.uid }, (c) => platformService.getEffectiveFeatures(c), sendJson);
    if (!okFeat) return true;
  }

  try {
    if (m === "GET" && p === "/v1/matrices") {
      const matrices = await matrixService.listMatrices(ctx.school_id);
      sendJson(200, { ok: true, matrices });
      return true;
    }
    if (m === "POST" && p === "/v1/matrices") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "examiner")) {
        sendJson(403, { ok: false, error: "MATRIX_AUTHOR_REQUIRED" }); return true;
      }
      const body = await readJsonBody(req);
      const matrix = await matrixService.createMatrix(ctx.uid, ctx.school_id, body);
      if (store && typeof store.appendAudit === "function") await store.appendAudit(ctx, "MATRIX_UPSERT", matrix.matrix_id, { subject_code: matrix.subject_code, grade: matrix.grade });
      sendJson(201, { ok: true, matrix });
      return true;
    }
    const mPol = p.match(/^\/v1\/matrices\/([^/]+)\/scoring-policy$/);
    if (m === "POST" && mPol) {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead")) {
        sendJson(403, { ok: false, error: "POLICY_MANAGER_REQUIRED" }); return true;
      }
      const body = await readJsonBody(req);
      const policy = await matrixService.setScoringPolicy(ctx.school_id, decodeURIComponent(mPol[1]), body);
      sendJson(200, { ok: true, policy });
      return true;
    }
    const mVal = p.match(/^\/v1\/matrices\/([^/]+)\/validate-bank$/);
    if (m === "POST" && mVal) {
      const body = await readJsonBody(req);
      const coverage = await matrixService.validateBank(ctx.school_id, decodeURIComponent(mVal[1]), body.bank_counts || {});
      sendJson(200, { ok: true, ...coverage });
      return true;
    }
    sendJson(404, { ok: false, error: "MATRIX_ROUTE_NOT_FOUND" });
    return true;
  } catch (err) {
    sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
    return true;
  }
}
