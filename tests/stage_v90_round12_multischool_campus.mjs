// EduShield v9.0 — Round 12: Multi-School (A/B), Inter-Level, Campuses & 4-Tier Feature Flags (HTTP E2E + Real PG16 NOBYPASSRLS)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";
import { createPlatformService } from "../services/cloud-core/src/modules/platform/service.js";

const JWT_SECRET = "v90-r12-test-secret";

async function reqJson(baseUrl, method, p, token, body) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runHttpSuite(storeOpt, label) {
  const created = await createCloudCoreServer({ ...(storeOpt ? { store: storeOpt } : {}), jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  assert.ok(server && typeof server.listen === "function", "createCloudCoreServer must expose http.Server");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "sa-root", email: "sa@edu.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);
    const tkTeacherTemp = signJwt({ uid: "gv-1", email: "gv1@a.edu.vn", school_id: "00000000-0000-4000-8000-000000000001", scopes: ["examiner"] }, JWT_SECRET, 3600);
    const tkStudentBound = signJwt({ uid: "hs-1", school_id: "00000000-0000-4000-8000-000000000001", bound_session_id: "sess-1", scopes: ["student"] }, JWT_SECRET, 3600);

    // R12-1: Access control on /v1/platform/*
    assert.equal((await reqJson(base, "GET", "/v1/platform/schools", null)).status, 401);
    const rBound = await reqJson(base, "GET", "/v1/platform/features/catalog", tkStudentBound);
    assert.equal(rBound.status, 403);
    assert.equal(rBound.data.error, "STUDENT_TOKEN_FORBIDDEN");
    assert.equal((await reqJson(base, "POST", "/v1/platform/schools", tkTeacherTemp, { school_code: "X", school_name: "X" })).status, 403);

    // R12-2: SuperAdmin creates School A (Inter-level Primary + THCS) and School B (THPT)
    const rA = await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "PTCS_A_" + suf, school_name: "Truong PTCS A", prov_id: "31", ward_id: "HA01",
      school_levels: ["LOWER_SECONDARY", "PRIMARY"], main_campus_name: "Co so 1",
      proctor_rules_json: { small_max: 12, large_min: 31, small_count: 1, standard_count: 2, large_count: 3 }
    });
    assert.equal(rA.status, 201);
    const schA = rA.data.school;
    assert.deepEqual(schA.school_levels, ["PRIMARY", "LOWER_SECONDARY"]);
    assert.deepEqual(schA.grades, [1,2,3,4,5,6,7,8,9]);
    assert.equal(schA.campuses.length, 1);

    const rB = await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "THPT_B_" + suf, school_name: "Truong THPT B", prov_id: "31", ward_id: "HA02",
      school_levels: ["UPPER_SECONDARY"]
    });
    assert.equal(rB.status, 201);
    const schB = rB.data.school;
    assert.deepEqual(schB.grades, [10,11,12]);

    const rList = await reqJson(base, "GET", "/v1/platform/schools", tkSuper);
    assert.equal(rList.status, 200);
    assert.ok(rList.data.schools.length >= 2);

    // R12-3: School Admin A manages campuses, blocked from touching School B profile
    const tkAdminA = signJwt({ uid: "adm-a", email: "adm@a.edu.vn", school_id: schA.school_id, scopes: ["school_admin"] }, JWT_SECRET, 3600);
    assert.equal((await reqJson(base, "PATCH", "/v1/platform/schools/" + schB.school_id + "/profile", tkAdminA, { allow_cross_campus: true })).status, 403);
    assert.equal((await reqJson(base, "POST", "/v1/platform/campuses", tkAdminA, { campus_id: "CS2", campus_name: "Diem le Cat Hai", address: "Khu 2" })).status, 200);
    assert.equal((await reqJson(base, "GET", "/v1/platform/campuses", tkAdminA)).data.campuses.length, 2);

    // R12-4: 4-tier Feature Gate (Province DENY locks School Admin, User ALLOW_PILOT unlocks pilot)
    assert.equal((await reqJson(base, "PUT", "/v1/platform/feature-flags", tkSuper, {
      scope_level: "PROVINCE", scope_id: "31", feature_key: "MULTI_CAMPUS", rule_state: "DENY"
    })).status, 200);
    const rBlocked = await reqJson(base, "POST", "/v1/platform/campuses", tkAdminA, { campus_id: "CS3", campus_name: "Diem le 3" });
    assert.equal(rBlocked.status, 403);
    assert.equal(rBlocked.data.error, "FEATURE_DISABLED");
    assert.equal(rBlocked.data.locked_by, "PROVINCE");

    await reqJson(base, "PUT", "/v1/platform/feature-flags", tkSuper, {
      scope_level: "USER", scope_id: "adm-a", school_id: schA.school_id, feature_key: "MULTI_CAMPUS", rule_state: "ALLOW_PILOT"
    });
    assert.equal((await reqJson(base, "POST", "/v1/platform/campuses", tkAdminA, { campus_id: "CS3", campus_name: "Diem le 3" })).status, 200);

    const rEff = await reqJson(base, "GET", "/v1/platform/features/effective", tkAdminA);
    assert.equal(rEff.status, 200);
    assert.equal(rEff.data.details.MULTI_CAMPUS.enabled, true);
    assert.equal(rEff.data.details.MULTI_CAMPUS.source, "USER_PILOT");
    console.log(label + ": PASS (4/4 groups: RBAC, Multi-School Inter-Level, Campuses, 4-Tier Feature Gate)");
    return { schA, schB };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function runRealPg16Gate() {
  const pgPort = 15900 + Math.floor(Math.random() * 350);
  const pgDataDir = path.join(process.cwd(), "_backups", "_tmp_pg16_r12_" + pgPort);
  fs.rmSync(pgDataDir, { recursive: true, force: true });
  const embeddedPg = new EmbeddedPostgres({
    databaseDir: pgDataDir,
    user: "postgres",
    password: "edushield_r12_pg_pw",
    port: pgPort,
    persistent: false
  });
  let adminPool = null;
  let appPool = null;
  try {
    await embeddedPg.initialise();
    await embeddedPg.start();
    await embeddedPg.createDatabase("edushield_r12");

    adminPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "edushield_r12_pg_pw", database: "edushield_r12", max: 4 });
    await runSqlMigrations(adminPool);

    // Create genuine NOBYPASSRLS non-superuser role to prove FORCE RLS cannot be bypassed
    await adminPool.query("CREATE ROLE edushield_app_r12 LOGIN PASSWORD 'r12_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await adminPool.query("GRANT USAGE ON SCHEMA public TO edushield_app_r12");
    await adminPool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app_r12");
    await adminPool.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app_r12");

    appPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "edushield_app_r12", password: "r12_app_pw", database: "edushield_r12", max: 6 });
    const pgStore = new PostgresRlsStore(appPool);
    const { schA, schB } = await runHttpSuite(pgStore, "R12_PG16_HTTP_E2E");

    // Direct SQL FORCE RLS proof under NOBYPASSRLS role
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      const superRow = await c.query("SELECT current_setting('is_superuser') AS s, rolbypassrls FROM pg_roles WHERE rolname = current_user");
      assert.equal(superRow.rows[0].s, "off", "app role must NOT be superuser");
      assert.equal(superRow.rows[0].rolbypassrls, false, "app role must have NOBYPASSRLS");

      await c.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await c.query("SELECT set_config('app.current_school_id', $1, true)", [schB.school_id]);
      const leakCampuses = await c.query("SELECT * FROM school_campuses WHERE school_id = $1", [schA.school_id]);
      assert.equal(leakCampuses.rows.length, 0, "FORCE RLS must hide School A campuses from School B");
      const leakProfiles = await c.query("SELECT * FROM tenant_profiles WHERE school_id = $1", [schA.school_id]);
      assert.equal(leakProfiles.rows.length, 0, "FORCE RLS must hide School A profile from School B");

      // Verify non-super_admin cannot write feature_flag_policies
      let rlsBlockedWrite = false;
      try {
        await c.query("SAVEPOINT sp_ff");
        await c.query("INSERT INTO feature_flag_policies (scope_level, scope_id, school_id, feature_key, rule_state) VALUES ('SCHOOL', $1, $2, 'AI_ESSAY_GRADING', 'ALLOW')", [schB.school_id, schB.school_id]);
      } catch (e) {
        rlsBlockedWrite = /row-level security/i.test(String(e && e.message));
        await c.query("ROLLBACK TO SAVEPOINT sp_ff");
      }
      assert.equal(rlsBlockedWrite, true, "FORCE RLS must block non-super_admin write to feature_flag_policies");
      await c.query("ROLLBACK");
    } finally {
      c.release();
    }

    // Re-check service effective features directly on PG16
    const pgSvc = createPlatformService({ pgPool: appPool });
    const effA = await pgSvc.getEffectiveFeatures({ school_id: schA.school_id, uid: "gv-normal" });
    assert.equal(effA.details.MULTI_CAMPUS.enabled, false);
    assert.equal(effA.details.MULTI_CAMPUS.locked_by, "PROVINCE");
    console.log("R12_PG16_FORCE_RLS: PASS (EmbeddedPostgres PG16 + NOBYPASSRLS + 0 cross-tenant rows + write blocked)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    await embeddedPg.stop().catch(() => {});
    fs.rmSync(pgDataDir, { recursive: true, force: true });
  }
}

await runHttpSuite(null, "R12_MEMORY_HTTP_E2E");
if (process.env.EDUSHIELD_SKIP_EMBEDDED_PG === "1") {
  console.log("SKIP_EMBEDDED_PG (--fast)");
} else {
  await runRealPg16Gate();
}
