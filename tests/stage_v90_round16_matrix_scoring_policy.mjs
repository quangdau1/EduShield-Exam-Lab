// EduShield v9.0 — Round 16: Exam Matrix, Scoring Policy, Bank Coverage & Feature Gate (Memory + Real PG16)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";

const JWT_SECRET = "v90-r16-matrix-secret";

async function reqJson(baseUrl, method, p, token, body) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runMatrixSuite(storeOpt, label) {
  const created = await createCloudCoreServer({ ...(storeOpt ? { store: storeOpt } : {}), jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "sa-root", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);
    const schA = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, { school_code: "R16A_" + suf, school_name: "Truong A", school_levels: ["LOWER_SECONDARY"] })).data.school;
    const schB = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, { school_code: "R16B_" + suf, school_name: "Truong B", school_levels: ["LOWER_SECONDARY"] })).data.school;
    const tkAdmA = signJwt({ uid: "adm-a", school_id: schA.school_id, scopes: ["school_admin"] }, JWT_SECRET, 3600);
    const tkAdmB = signJwt({ uid: "adm-b", school_id: schB.school_id, scopes: ["school_admin"] }, JWT_SECRET, 3600);

    // Reject invalid ratio sum
    const rBad = await reqJson(base, "POST", "/v1/matrices", tkAdmA, { subject_code: "TOAN", grade: 8, ratio_json: { NB: 50, TH: 30, VD: 30, VDC: 0 } });
    assert.equal(rBad.status, 422);

    // Create valid matrix
    const rMat = await reqJson(base, "POST", "/v1/matrices", tkAdmA, {
      matrix_id: "MT_TOAN8_HK1", subject_code: "TOAN", grade: 8, duration_min: 45,
      cells_json: [{ cell_id: "C1", topic: "Da thuc", level_tag: "NB", question_count: 10, has_hdg: true }]
    });
    assert.equal(rMat.status, 201);

    // Scoring policy
    const rPol = await reqJson(base, "POST", "/v1/matrices/MT_TOAN8_HK1/scoring-policy", tkAdmA, {
      policy_name: "STANDARD_025_05_1", weights_json: { MCQ: 0.25, TF_GROUP: 0.5, ESSAY: 1.0 }, rounding_step: 0.25
    });
    assert.equal(rPol.status, 200);

    // Bank coverage gap detection
    const rGap = await reqJson(base, "POST", "/v1/matrices/MT_TOAN8_HK1/validate-bank", tkAdmA, { bank_counts: { "TOAN:8:NB": 6 } });
    assert.equal(rGap.data.ok, false);
    assert.equal(rGap.data.gaps[0].missing, 4);

    // Cross-tenant isolation
    assert.equal((await reqJson(base, "GET", "/v1/matrices", tkAdmB)).data.matrices.length, 0);

    // Feature gate blocks MATRIX_BUILDER when DENY
    await reqJson(base, "PUT", "/v1/platform/feature-flags", tkSuper, { scope_level: "SCHOOL", scope_id: schA.school_id, school_id: schA.school_id, feature_key: "MATRIX_BUILDER", rule_state: "DENY" });
    assert.equal((await reqJson(base, "GET", "/v1/matrices", tkAdmA)).status, 403);

    console.log(label + ": PASS (5/5 checks: ratio validation, matrix CRUD, scoring policy, bank gap, RLS/feature gate)");
    return { schA, schB };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function runRealPg16MatrixGate() {
  const pgPort = 16900 + Math.floor(Math.random() * 250);
  const pgDataDir = path.join(process.cwd(), "_backups", "_tmp_pg16_r16_" + pgPort);
  fs.rmSync(pgDataDir, { recursive: true, force: true });
  const embeddedPg = new EmbeddedPostgres({ databaseDir: pgDataDir, user: "postgres", password: "edushield_r16_pg_pw", port: pgPort, persistent: false });
  let adminPool = null; let appPool = null;
  try {
    await embeddedPg.initialise(); await embeddedPg.start(); await embeddedPg.createDatabase("edushield_r16");
    adminPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "edushield_r16_pg_pw", database: "edushield_r16", max: 4 });
    await runSqlMigrations(adminPool);
    await adminPool.query("CREATE ROLE edushield_app_r16 LOGIN PASSWORD 'r16_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await adminPool.query("GRANT USAGE ON SCHEMA public TO edushield_app_r16");
    await adminPool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app_r16");
    await adminPool.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app_r16");
    appPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "edushield_app_r16", password: "r16_app_pw", database: "edushield_r16", max: 6 });
    const { schA, schB } = await runMatrixSuite(new PostgresRlsStore(appPool), "R16_PG16_HTTP_E2E");
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await c.query("SELECT set_config('app.current_school_id', $1, true)", [schB.school_id]);
      assert.equal((await c.query("SELECT * FROM exam_matrices WHERE school_id = $1", [schA.school_id])).rows.length, 0);
      assert.equal((await c.query("SELECT * FROM scoring_policies WHERE school_id = $1", [schA.school_id])).rows.length, 0);
      await c.query("ROLLBACK");
    } finally { c.release(); }
    console.log("R16_PG16_FORCE_RLS: PASS (NOBYPASSRLS + 0 cross-school matrices/policies)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    await embeddedPg.stop().catch(() => {});
    fs.rmSync(pgDataDir, { recursive: true, force: true });
  }
}

await runMatrixSuite(null, "R16_MEMORY_HTTP_E2E");
if (process.env.EDUSHIELD_SKIP_EMBEDDED_PG === "1") {
  console.log("SKIP_EMBEDDED_PG (--fast)");
} else {
  await runRealPg16MatrixGate();
}
