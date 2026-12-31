// EduShield v9.0 — Auth Module HTTP Routes (/v1/auth/*)
import { readJsonBody, hasScope } from "../../middleware/guards.js";
import { signJwt } from "../../crypto.js";

function isSuperAdmin(ctx) {
  const scopes = Array.isArray(ctx && ctx.scopes) ? ctx.scopes : [];
  return scopes.includes("super_admin");
}

function mapErr(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("INVALID_CREDENTIALS") || msg.includes("INVALID_CURRENT_PASSWORD")) return 401;
  if (msg.includes("FORBIDDEN")) return 403;
  if (msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("duplicate key") || msg.includes("EXISTS")) return 409;
  if (msg.startsWith("INVALID_") || msg.startsWith("PASSWORD_") || msg.includes("_REQUIRED") || msg.includes("RESET_CODE")) return 400;
  return 400;
}

async function safeAudit(store, ctx, schoolId, action, target, meta) {
  if (!store || typeof store.appendAudit !== "function") return;
  const sid = schoolId || (ctx && ctx.school_id) || "";
  if (!sid) return;
  try { await store.appendAudit({ ...(ctx || { uid: "system", scopes: [] }), school_id: sid }, action, target || sid, meta || {}); } catch (_) {}
}

function buildClaimsFromAccount(acc) {
  return {
    uid: acc.uid,
    email: acc.email,
    name: acc.display_name,
    school_id: acc.school_id || "",
    campus_id: acc.campus_id || "CS1",
    roles: acc.roles || {},
    scopes: acc.scopes || [],
    tv: Number(acc.token_version || 1)
  };
}

export async function handlePublicAuthRoutes({ req, res, m, p, sendJson, authService, platformService, store, jwtSecret, failLimiter }) {
  if (m === "POST" && p === "/v1/auth/login") {
    const clientIp = String(req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "local").split(",")[0].trim();
    const rlKey = "login:" + clientIp;
    const rl = failLimiter ? failLimiter.isBlocked(rlKey) : { blocked: false };
    if (rl.blocked) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      sendJson(429, { ok: false, error: "RATE_LIMITED_LOGIN", retry_after_sec: rl.retryAfterSec });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const acc = await authService.loginWithPassword(body.identifier || body.email || body.username, body.password);
      if (failLimiter && typeof failLimiter.reset === "function") failLimiter.reset(rlKey);
      const claims = buildClaimsFromAccount(acc);
      const access_token = signJwt(claims, jwtSecret, 3600);
      const eff = acc.school_id ? await platformService.getEffectiveFeatures({ school_id: acc.school_id, uid: acc.uid }) : { effective_features: platformService.FEATURE_CATALOG.map(f => f.key), details: {} };
      const allowed_portals = authService.computeAllowedPortals(acc.roles, acc.scopes, eff.effective_features);
      await safeAudit(store, claims, acc.school_id, "AUTH_LOGIN_SUCCESS", acc.uid, { campus_id: acc.campus_id });
      sendJson(200, {
        ok: true, token_type: "Bearer", expires_in: 3600, access_token, claims,
        account: acc, effective_features: eff.effective_features, allowed_portals
      });
      return true;
    } catch (err) {
      if (failLimiter && typeof failLimiter.recordFailure === "function") failLimiter.recordFailure(rlKey);
      sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
      return true;
    }
  }

  if (m === "POST" && p === "/v1/auth/forgot-password/request") {
    try {
      const body = await readJsonBody(req);
      const out = await authService.requestEmailOtp(body.identifier || body.email || body.username);
      sendJson(200, { ok: true, accepted: true, message: "Neu tai khoan hop le, ma OTP 6 so (15 phut) da duoc gui qua Email.", expires_in_sec: out.expires_in_sec || 900 });
      return true;
    } catch (err) {
      sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
      return true;
    }
  }

  if (m === "POST" && p === "/v1/auth/forgot-password/confirm") {
    try {
      const body = await readJsonBody(req);
      const acc = await authService.confirmPasswordReset(body.identifier || body.email || body.username, body.code, body.new_password, body.channel || null);
      await safeAudit(store, { uid: acc.uid, scopes: acc.scopes }, acc.school_id, "AUTH_PASSWORD_RESET_CONFIRMED", acc.uid, { new_token_version: acc.token_version });
      sendJson(200, { ok: true, uid: acc.uid, token_version: acc.token_version, revoked_previous_sessions: true });
      return true;
    } catch (err) {
      sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
      return true;
    }
  }

  return false;
}

export async function handleProtectedAuthRoutes({ req, m, p, ctx, sendJson, authService, platformService, store, jwtSecret }) {
  if (!p.startsWith("/v1/auth/")) return false;
  if (ctx.bound_session_id) {
    sendJson(403, { ok: false, error: "STUDENT_TOKEN_FORBIDDEN" });
    return true;
  }

  try {
    if (m === "GET" && p === "/v1/auth/me") {
      const acc = await authService.getAccountByUid(ctx.uid);
      const roles = (acc && acc.roles) || ctx.roles || {};
      const scopes = (acc && acc.scopes) || ctx.scopes || [];
      const sid = (acc && acc.school_id) || ctx.school_id || "";
      const eff = sid ? await platformService.getEffectiveFeatures({ school_id: sid, uid: ctx.uid }) : { effective_features: platformService.FEATURE_CATALOG.map(f => f.key), details: {} };
      const allowed_portals = authService.computeAllowedPortals(roles, scopes, eff.effective_features);
      sendJson(200, {
        ok: true,
        user: {
          uid: ctx.uid, email: (acc && acc.email) || ctx.email || "",
          display_name: (acc && acc.display_name) || ctx.name || "",
          school_id: sid, campus_id: (acc && acc.campus_id) || ctx.campus_id || "CS1",
          is_super_admin: Boolean(ctx.is_super_admin === true || (roles && roles.super_admin === true) || (Array.isArray(scopes) && scopes.some(s => s === "super_admin" || s === "platform:manage" || (s && (s.type === "super_admin" || s.type === "platform:manage"))))),
          roles, scopes, must_change_password: Boolean(acc && acc.must_change_password),
          token_version: acc ? acc.token_version : (ctx.tv || 1)
        },
        effective_features: eff.effective_features,
        feature_details: eff.details,
        allowed_portals
      });
      return true;
    }

    if (m === "POST" && p === "/v1/auth/change-password") {
      const body = await readJsonBody(req);
      const acc = await authService.changePassword(ctx.uid, body.current_password, body.new_password);
      const claims = buildClaimsFromAccount(acc);
      const access_token = signJwt(claims, jwtSecret, 3600);
      await safeAudit(store, claims, acc.school_id, "AUTH_CHANGE_PASSWORD", acc.uid, { new_token_version: acc.token_version });
      sendJson(200, { ok: true, access_token, token_version: acc.token_version, revoked_previous_sessions: true });
      return true;
    }

    if (m === "POST" && p === "/v1/auth/accounts") {
      const body = await readJsonBody(req);
      const targetSchoolId = isSuperAdmin(ctx) ? (body.school_id || null) : (ctx.school_id || null);
      const canCreate = isSuperAdmin(ctx) || hasScope(ctx, "school_admin");
      if (!canCreate) { sendJson(403, { ok: false, error: "ADMIN_REQUIRED" }); return true; }
      if (!isSuperAdmin(ctx) && body.roles && body.roles.super_admin === true) {
        sendJson(403, { ok: false, error: "CANNOT_GRANT_SUPER_ADMIN" });
        return true;
      }
      const acc = await authService.upsertAccount({ ...body, school_id: targetSchoolId });
      await safeAudit(store, ctx, acc.school_id, "AUTH_UPSERT_ACCOUNT", acc.uid, { email: acc.email, scopes: acc.scopes });
      sendJson(201, { ok: true, account: acc });
      return true;
    }

    if (m === "POST" && p === "/v1/auth/admin/issue-reset-code") {
      const canIssue = isSuperAdmin(ctx) || hasScope(ctx, "school_admin");
      if (!canIssue) { sendJson(403, { ok: false, error: "ADMIN_REQUIRED" }); return true; }
      const body = await readJsonBody(req);
      const issued = await authService.issueAdminResetCode(ctx.uid, body.target_uid, isSuperAdmin(ctx), ctx.school_id);
      await safeAudit(store, ctx, ctx.school_id, "AUTH_ISSUE_ADMIN_RESET_CODE", issued.uid, { expires_at: issued.expires_at });
      sendJson(200, { ok: true, ...issued });
      return true;
    }

    sendJson(404, { ok: false, error: "AUTH_ROUTE_NOT_FOUND" });
    return true;
  } catch (err) {
    sendJson(mapErr(err), { ok: false, error: String(err && err.message ? err.message : err) });
    return true;
  }
}
