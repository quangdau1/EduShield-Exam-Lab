// EduShield v9.0 — Round 13: Single-Door Auth, Dynamic Role Portals, 2-Layer Password Reset & JWT Revocation (Memory + Real PG16)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";

const JWT_SECRET = "v90-r13-auth-secret";

async function reqJson(baseUrl, method, p, token, body) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runAuthSuite(storeOpt, label) {
  const otpInbox = [];
  const created = await createCloudCoreServer({
    ...(storeOpt ? { store: storeOpt } : {}),
    jwtSecret: JWT_SECRET,
    onDeliverOtp: (payload) => { otpInbox.push(payload); }
  });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "sa-root", email: "sa@edu.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);

    // Create School A & School B
    const schA = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "R13A_" + suf, school_name: "Truong A", prov_id: "31", ward_id: "W1", school_levels: ["LOWER_SECONDARY"]
    })).data.school;
    const schB = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "R13B_" + suf, school_name: "Truong B", prov_id: "31", ward_id: "W2", school_levels: ["LOWER_SECONDARY"]
    })).data.school;

    // R13-1: Create School Admin A, Teacher A, Teacher B
    const rAdmA = await reqJson(base, "POST", "/v1/auth/accounts", tkSuper, {
      uid: "admA_" + suf, school_id: schA.school_id, email: "adma_" + suf + "@a.edu.vn", username: "adma_" + suf,
      display_name: "Admin Truong A", password: "InitPass123", roles: { sys_admin: true }
    });
    assert.equal(rAdmA.status, 201);

    const rLoginAdmA = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: "adma_" + suf, password: "InitPass123" });
    assert.equal(rLoginAdmA.status, 200);
    const tkAdmA = rLoginAdmA.data.access_token;
    assert.equal(rLoginAdmA.data.allowed_portals.some(x => x.id === "superadmin"), false, "School Admin must not see SuperAdmin portal");
    assert.equal(rLoginAdmA.data.allowed_portals.some(x => x.id === "quantri"), true);

    // School Admin A cannot escalate to super_admin
    const rEsc = await reqJson(base, "POST", "/v1/auth/accounts", tkAdmA, {
      email: "hack_" + suf + "@a.edu.vn", password: "InitPass123", roles: { super_admin: true }
    });
    assert.equal(rEsc.status, 403);

    const rGvA = await reqJson(base, "POST", "/v1/auth/accounts", tkAdmA, {
      uid: "gva_" + suf, email: "gva_" + suf + "@a.edu.vn", username: "gva_" + suf,
      display_name: "GV Toan A", password: "Teacher123", roles: { subject_teacher: true }
    });
    assert.equal(rGvA.status, 201);

    const rGvB = await reqJson(base, "POST", "/v1/auth/accounts", tkSuper, {
      uid: "gvb_" + suf, school_id: schB.school_id, email: "gvb_" + suf + "@b.edu.vn", username: "gvb_" + suf,
      display_name: "GV Toan B", password: "Teacher123", roles: { subject_teacher: true }
    });
    assert.equal(rGvB.status, 201);

    // R13-2: Dynamic portal hiding when SuperAdmin disables QBANK_3TIER for School A
    const rLoginGv1 = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: "gva_" + suf + "@a.edu.vn", password: "Teacher123" });
    assert.equal(rLoginGv1.status, 200);
    const tkGvOld = rLoginGv1.data.access_token;
    assert.equal(rLoginGv1.data.allowed_portals.some(x => x.id === "nganhang"), true);
    assert.equal(rLoginGv1.data.allowed_portals.some(x => x.id === "quantri"), false);

    await reqJson(base, "PUT", "/v1/platform/feature-flags", tkSuper, {
      scope_level: "SCHOOL", scope_id: schA.school_id, school_id: schA.school_id, feature_key: "QBANK_3TIER", rule_state: "DENY"
    });
    const rMeHidden = await reqJson(base, "GET", "/v1/auth/me", tkGvOld);
    assert.equal(rMeHidden.status, 200);
    assert.equal(rMeHidden.data.allowed_portals.some(x => x.id === "nganhang"), false, "Disabled QBANK_3TIER must hide nganhang portal");

    // R13-3: Layer 1 Forgot Password (Email OTP 15m) + Replay Protection + Immediate JWT Revocation
    const rReqOtp = await reqJson(base, "POST", "/v1/auth/forgot-password/request", null, { identifier: "gva_" + suf + "@a.edu.vn" });
    assert.equal(rReqOtp.status, 200);
    assert.equal(otpInbox.length, 1);
    const otpCode = otpInbox[0].code;
    assert.match(otpCode, /^\d{6}$/);

    // Wrong OTP rejected
    const rWrongOtp = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: "gva_" + suf, code: "000000", new_password: "NewPass456", channel: "EMAIL_OTP"
    });
    assert.equal(rWrongOtp.status, 400);

    // Valid OTP resets password & bumps token_version
    const rOkOtp = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: "gva_" + suf, code: otpCode, new_password: "NewPass456", channel: "EMAIL_OTP"
    });
    assert.equal(rOkOtp.status, 200);
    assert.equal(rOkOtp.data.revoked_previous_sessions, true);

    // Old JWT is immediately revoked (401 TOKEN_REVOKED)
    const rOldRevoked = await reqJson(base, "GET", "/v1/auth/me", tkGvOld);
    assert.equal(rOldRevoked.status, 401);
    assert.equal(rOldRevoked.data.error, "TOKEN_REVOKED");

    // Replaying used OTP fails
    const rReplay = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: "gva_" + suf, code: otpCode, new_password: "Another789", channel: "EMAIL_OTP"
    });
    assert.equal(rReplay.status, 400);

    // Login with new password succeeds
    const rLoginGv2 = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: "gva_" + suf, password: "NewPass456" });
    assert.equal(rLoginGv2.status, 200);
    const tkGv2 = rLoginGv2.data.access_token;

    // R13-4: Layer 2 Admin One-Time Code (30m) + Cross-School Guard + Token Revocation
    const rCrossReset = await reqJson(base, "POST", "/v1/auth/admin/issue-reset-code", tkAdmA, { target_uid: "gvb_" + suf });
    assert.equal(rCrossReset.status, 403, "School Admin A must NOT issue reset code for School B teacher");

    const rAdmCode = await reqJson(base, "POST", "/v1/auth/admin/issue-reset-code", tkAdmA, { target_uid: "gva_" + suf });
    assert.equal(rAdmCode.status, 200);
    assert.equal(rAdmCode.data.one_time_code.length, 8);

    const rOkAdm = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: "gva_" + suf, code: rAdmCode.data.one_time_code, new_password: "AdminReset99", channel: "ADMIN_ONE_TIME"
    });
    assert.equal(rOkAdm.status, 200);

    // tkGv2 is now revoked too
    const rGv2Revoked = await reqJson(base, "GET", "/v1/auth/me", tkGv2);
    assert.equal(rGv2Revoked.status, 401);
    assert.equal(rGv2Revoked.data.error, "TOKEN_REVOKED");

    // R13-5: Self change-password issues fresh token & revokes previous one
    const rLoginGv3 = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: "gva_" + suf, password: "AdminReset99" });
    assert.equal(rLoginGv3.status, 200);
    const tkGv3 = rLoginGv3.data.access_token;
    const rChg = await reqJson(base, "POST", "/v1/auth/change-password", tkGv3, { current_password: "AdminReset99", new_password: "FinalPass2026" });
    assert.equal(rChg.status, 200);
    assert.equal((await reqJson(base, "GET", "/v1/auth/me", tkGv3)).status, 401);
    assert.equal((await reqJson(base, "GET", "/v1/auth/me", rChg.data.access_token)).status, 200);

    console.log(label + ": PASS (5/5 groups: Single-Door Login, Dynamic Portals, Email OTP 15m, Admin 1-Time 30m, JWT Token Revocation)");
    return { schA, schB };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function runRealPg16AuthGate() {
  const pgPort = 16300 + Math.floor(Math.random() * 300);
  const pgDataDir = path.join(process.cwd(), "_backups", "_tmp_pg16_r13_" + pgPort);
  fs.rmSync(pgDataDir, { recursive: true, force: true });
  const embeddedPg = new EmbeddedPostgres({ databaseDir: pgDataDir, user: "postgres", password: "edushield_r13_pg_pw", port: pgPort, persistent: false });
  let adminPool = null;
  let appPool = null;
  try {
    await embeddedPg.initialise();
    await embeddedPg.start();
    await embeddedPg.createDatabase("edushield_r13");
    adminPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "edushield_r13_pg_pw", database: "edushield_r13", max: 4 });
    await runSqlMigrations(adminPool);

    await adminPool.query("CREATE ROLE edushield_app_r13 LOGIN PASSWORD 'r13_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await adminPool.query("GRANT USAGE ON SCHEMA public TO edushield_app_r13");
    await adminPool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app_r13");
    await adminPool.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app_r13");

    appPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "edushield_app_r13", password: "r13_app_pw", database: "edushield_r13", max: 6 });
    const pgStore = new PostgresRlsStore(appPool);
    const { schA, schB } = await runAuthSuite(pgStore, "R13_PG16_HTTP_E2E");

    // Direct FORCE RLS proof under NOBYPASSRLS role on user_accounts & password_reset_tokens
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await c.query("SELECT set_config('app.current_school_id', $1, true)", [schB.school_id]);
      const leakUsers = await c.query("SELECT * FROM user_accounts WHERE school_id = $1", [schA.school_id]);
      assert.equal(leakUsers.rows.length, 0, "FORCE RLS must hide School A accounts from School B");
      const leakTokens = await c.query("SELECT * FROM password_reset_tokens");
      assert.equal(leakTokens.rows.length, 0, "FORCE RLS must hide password_reset_tokens from normal tenant queries");
      await c.query("ROLLBACK");
    } finally { c.release(); }
    console.log("R13_PG16_FORCE_RLS: PASS (NOBYPASSRLS + 0 cross-school accounts + 0 exposed reset tokens)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    await embeddedPg.stop().catch(() => {});
    fs.rmSync(pgDataDir, { recursive: true, force: true });
  }
}

await runAuthSuite(null, "R13_MEMORY_HTTP_E2E");
if (process.env.EDUSHIELD_SKIP_EMBEDDED_PG === "1") {
  console.log("SKIP_EMBEDDED_PG (--fast)");
} else {
  await runRealPg16AuthGate();
}
