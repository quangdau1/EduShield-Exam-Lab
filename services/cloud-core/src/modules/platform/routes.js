// EduShield v9.0 — Platform Module HTTP Routes (/v1/platform/*)
import { readJsonBody, hasScope } from "../../middleware/guards.js";
import { ensureFeatureAllowed, FEATURE_CATALOG } from "../../middleware/feature-gate.js";

function isSuperAdmin(ctx) {
  const scopes = Array.isArray(ctx && ctx.scopes) ? ctx.scopes : [];
  return scopes.includes("super_admin");
}

async function safeAudit(store, ctx, schoolId, action, target, meta) {
  if (!store || typeof store.appendAudit !== "function") return;
  const sid = schoolId || (ctx && ctx.school_id) || "";
  if (!sid) return;
  try {
    await store.appendAudit({ ...ctx, school_id: sid }, action, target || sid, meta || {});
  } catch (_) {}
}

function mapErrStatus(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("EXISTS") || msg.includes("duplicate key")) return 409;
  if (msg.startsWith("INVALID_") || msg.includes("_REQUIRED")) return 422;
  return 400;
}

export async function handlePlatformRoutes({ req, m, p, url, ctx, sendJson, platformService, store }) {
  if (!p.startsWith("/v1/platform/")) return false;
  if (ctx.bound_session_id) {
    sendJson(403, { ok: false, error: "STUDENT_TOKEN_FORBIDDEN" });
    return true;
  }

  try {
    // 1. Catalog of all 12 configurable features
    if (m === "GET" && p === "/v1/platform/features/catalog") {
      sendJson(200, { ok: true, features: FEATURE_CATALOG });
      return true;
    }

    // 2. Effective features for current user (or queried school/uid by super_admin)
    if (m === "GET" && p === "/v1/platform/features/effective") {
      const qSchool = isSuperAdmin(ctx) && url.searchParams.get("school_id") ? url.searchParams.get("school_id").trim() : (ctx.school_id || "");
      const qUid = isSuperAdmin(ctx) && url.searchParams.get("uid") ? url.searchParams.get("uid").trim() : (ctx.uid || "");
      const eff = await platformService.getEffectiveFeatures({ school_id: qSchool, uid: qUid });
      sendJson(200, { ok: true, school_id: qSchool, uid: qUid, ...eff });
      return true;
    }

    // 3. List all schools (SuperAdmin only)
    if (m === "GET" && p === "/v1/platform/schools") {
      if (!isSuperAdmin(ctx)) { sendJson(403, { ok: false, error: "SUPER_ADMIN_REQUIRED" }); return true; }
      const schools = await platformService.listSchools();
      sendJson(200, { ok: true, schools });
      return true;
    }

    // 4. Create a new school (SuperAdmin only)
    if (m === "POST" && p === "/v1/platform/schools") {
      if (!isSuperAdmin(ctx)) { sendJson(403, { ok: false, error: "SUPER_ADMIN_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const school = await platformService.createSchool(ctx.uid, body);
      await safeAudit(store, ctx, school.school_id, "PLATFORM_CREATE_SCHOOL", school.school_code, { school_levels: school.school_levels });
      sendJson(201, { ok: true, school });
      return true;
    }

    // 5. Update school profile (inter-level, cross-campus, proctor rules)
    const mProf = p.match(/^\/v1\/platform\/schools\/([^/]+)\/profile$/);
    if (m === "PATCH" && mProf) {
      const targetSchoolId = decodeURIComponent(mProf[1]);
      const canEdit = isSuperAdmin(ctx) || (hasScope(ctx, "school_admin") && ctx.school_id === targetSchoolId);
      if (!canEdit) { sendJson(403, { ok: false, error: "FORBIDDEN_SCHOOL_PROFILE" }); return true; }
      const body = await readJsonBody(req);
      if (Array.isArray(body.school_levels) && body.school_levels.length > 1 && !isSuperAdmin(ctx)) {
        const okInter = await ensureFeatureAllowed("INTER_LEVEL_SCHOOL", { school_id: targetSchoolId, uid: ctx.uid }, (c) => platformService.getEffectiveFeatures(c), sendJson);
        if (!okInter) return true;
      }
      const school = await platformService.updateSchoolProfile(ctx.uid, targetSchoolId, body);
      await safeAudit(store, ctx, targetSchoolId, "PLATFORM_UPDATE_PROFILE", targetSchoolId, { school_levels: school.school_levels });
      sendJson(200, { ok: true, school });
      return true;
    }

    // 6. List campuses for current school (or queried school for SuperAdmin)
    // 5b. Current school profile (levels, grades 1..12, campuses) for any authenticated member of the school
  if (m === "GET" && p === "/v1/platform/my-school") {
    const targetSchoolId = ctx.school_id || "SCH-DEFAULT";
    const allSchools = await platformService.listSchools();
    const found = (Array.isArray(allSchools) ? allSchools : []).find(s => s.school_id === targetSchoolId) || null;
    const campuses = await platformService.listCampuses(targetSchoolId).catch(() => []);
    const schoolLevels = (found && Array.isArray(found.school_levels) && found.school_levels.length) ? found.school_levels : ["LOWER_SECONDARY"];
    const grades = (found && Array.isArray(found.grades) && found.grades.length) ? found.grades : [6, 7, 8, 9];
    sendJson(200, {
      ok: true,
      school_id: targetSchoolId,
      school_name: (found && (found.school_name || found.name)) || ctx.school_name || targetSchoolId,
      prov_id: (found && found.prov_id) || ctx.prov_id || "",
      ward_id: (found && found.ward_id) || ctx.ward_id || "",
      school_levels: schoolLevels,
      grades,
      campuses: Array.isArray(campuses) ? campuses : []
    });
    return true;
  }

  if (m === "GET" && p === "/v1/platform/campuses") {
      const targetSchoolId = (isSuperAdmin(ctx) && url.searchParams.get("school_id")) ? url.searchParams.get("school_id").trim() : (ctx.school_id || "");
      if (!targetSchoolId) { sendJson(400, { ok: false, error: "SCHOOL_ID_REQUIRED" }); return true; }
      const campuses = await platformService.listCampuses(targetSchoolId);
      sendJson(200, { ok: true, school_id: targetSchoolId, campuses });
      return true;
    }

    // 7. Upsert campus (SuperAdmin or school_admin of same school; gated by MULTI_CAMPUS)
    if (m === "POST" && p === "/v1/platform/campuses") {
      const body = await readJsonBody(req);
      const targetSchoolId = (isSuperAdmin(ctx) && body.school_id) ? String(body.school_id).trim() : (ctx.school_id || "");
      const canEdit = isSuperAdmin(ctx) || (hasScope(ctx, "school_admin") && targetSchoolId && targetSchoolId === ctx.school_id);
      if (!canEdit) { sendJson(403, { ok: false, error: "SCHOOL_ADMIN_REQUIRED" }); return true; }
      if (!isSuperAdmin(ctx)) {
        const okMulti = await ensureFeatureAllowed("MULTI_CAMPUS", { school_id: targetSchoolId, uid: ctx.uid }, (c) => platformService.getEffectiveFeatures(c), sendJson);
        if (!okMulti) return true;
      }
      const campus = await platformService.upsertCampus(targetSchoolId, body);
      await safeAudit(store, ctx, targetSchoolId, "PLATFORM_UPSERT_CAMPUS", campus.campus_id, { campus_name: campus.campus_name, is_main: campus.is_main });
      sendJson(200, { ok: true, campus });
      return true;
    }

    // 8. List feature flag rules (SuperAdmin only)
    if (m === "GET" && p === "/v1/platform/feature-flags") {
      if (!isSuperAdmin(ctx)) { sendJson(403, { ok: false, error: "SUPER_ADMIN_REQUIRED" }); return true; }
      const rules = await platformService.listFeatureFlagRules();
      sendJson(200, { ok: true, rules });
      return true;
    }

    // 9. Set 4-tier feature flag rule (SuperAdmin only)
    if (m === "PUT" && p === "/v1/platform/feature-flags") {
      if (!isSuperAdmin(ctx)) { sendJson(403, { ok: false, error: "SUPER_ADMIN_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const rule = await platformService.setFeatureFlagRule(ctx.uid, body);
      await safeAudit(store, ctx, rule.school_id || ctx.school_id, "PLATFORM_SET_FEATURE_FLAG", rule.feature_key, { scope_level: rule.scope_level, scope_id: rule.scope_id, rule_state: rule.rule_state });
      sendJson(200, { ok: true, rule });
      return true;
    }

    sendJson(404, { ok: false, error: "PLATFORM_ROUTE_NOT_FOUND" });
    return true;
  } catch (err) {
    sendJson(mapErrStatus(err), { ok: false, error: String(err && err.message ? err.message : err) });
    return true;
  }
}
