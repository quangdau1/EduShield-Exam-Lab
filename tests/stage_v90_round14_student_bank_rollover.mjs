// EduShield v9.0 — Round 14: Student Bank (Diff Preview, Merge/Replace, 24h Snapshot Restore, Academic Year Rollover + PG16 FORCE RLS)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";

const JWT_SECRET = "v90-r14-student-secret";

async function reqJson(baseUrl, method, p, token, body) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runStudentSuite(storeOpt, label) {
  const created = await createCloudCoreServer({ ...(storeOpt ? { store: storeOpt } : {}), jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "sa-root", email: "sa@edu.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);
    const schA = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, { school_code: "R14A_" + suf, school_name: "Truong A", school_levels: ["LOWER_SECONDARY"] })).data.school;
    const schB = (await reqJson(base, "POST", "/v1/platform/schools", tkSuper, { school_code: "R14B_" + suf, school_name: "Truong B", school_levels: ["LOWER_SECONDARY"] })).data.school;

    const tkAdmA = signJwt({ uid: "adm-a", school_id: schA.school_id, scopes: ["school_admin"] }, JWT_SECRET, 3600);
    const tkAdmB = signJwt({ uid: "adm-b", school_id: schB.school_id, scopes: ["school_admin"] }, JWT_SECRET, 3600);
    const tkTeacherA = signJwt({ uid: "gv-a", school_id: schA.school_id, scopes: ["examiner"] }, JWT_SECRET, 3600);

    const initialRows = [
      { student_id: "HS001", full_name: "Nguyen An", class_name: "6A1", campus_id: "CS1" },
      { student_id: "HS002", full_name: "Tran Binh", class_name: "9A1", campus_id: "CS1" },
      { student_id: "HS003", full_name: "Le Chi", class_name: "8A2", campus_id: "CS2" }
    ];

    // R14-1: Non-admin blocked from import commit
    assert.equal((await reqJson(base, "POST", "/v1/students/import/commit", tkTeacherA, { academic_year_id: "2025-2026", mode: "MERGE", students: initialRows })).status, 403);

    // R14-2: Initial MERGE import + Diff Preview for REPLACE
    const rImp1 = await reqJson(base, "POST", "/v1/students/import/commit", tkAdmA, { academic_year_id: "2025-2026", mode: "MERGE", students: initialRows });
    assert.equal(rImp1.status, 200);
    assert.equal(rImp1.data.total_after, 3);

    const replaceRows = [
      { student_id: "HS001", full_name: "Nguyen An (Sua)", class_name: "6A1", campus_id: "CS1" },
      { student_id: "HS004", full_name: "Pham Dung", class_name: "7A1", campus_id: "CS1" }
    ];
    const rPrev = await reqJson(base, "POST", "/v1/students/import/preview", tkAdmA, { academic_year_id: "2025-2026", mode: "REPLACE", students: replaceRows });
    assert.equal(rPrev.status, 200);
    assert.equal(rPrev.data.counts.to_add, 1);
    assert.equal(rPrev.data.counts.to_update, 1);
    assert.equal(rPrev.data.counts.to_remove, 2);

    // R14-3: Commit REPLACE -> creates 24h snapshot -> Restore brings back all 3 original students
    const rRep = await reqJson(base, "POST", "/v1/students/import/commit", tkAdmA, { academic_year_id: "2025-2026", mode: "REPLACE", students: replaceRows });
    assert.equal(rRep.status, 200);
    assert.equal(rRep.data.total_after, 2);
    const snapId = rRep.data.snapshot_id;

    // School B cannot restore School A snapshot
    assert.equal((await reqJson(base, "POST", "/v1/students/snapshots/" + snapId + "/restore", tkAdmB)).status, 404);

    const rRest = await reqJson(base, "POST", "/v1/students/snapshots/" + snapId + "/restore", tkAdmA);
    assert.equal(rRest.status, 200);
    assert.equal(rRest.data.restored_count, 3);
    // Replay restore returns 409
    assert.equal((await reqJson(base, "POST", "/v1/students/snapshots/" + snapId + "/restore", tkAdmA)).status, 409);

    const rListAfterRestore = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2025-2026", tkAdmA);
    assert.equal(rListAfterRestore.data.total, 3);

    // R14-4: Academic Year Rollover (2025-2026 -> 2026-2027) preserves permanent student_id (QR)
    const rRoll = await reqJson(base, "POST", "/v1/students/rollover", tkAdmA, { from_year: "2025-2026", to_year: "2026-2027", graduate_grades: [5, 9, 12] });
    assert.equal(rRoll.status, 200);
    assert.equal(rRoll.data.promoted_count, 2);
    assert.equal(rRoll.data.graduated_count, 1);

    const rNextYear = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", tkAdmA);
    assert.equal(rNextYear.data.total, 2);
    const hs1 = rNextYear.data.students.find(s => s.student_id === "HS001");
    const hs3 = rNextYear.data.students.find(s => s.student_id === "HS003");
    assert.equal(hs1.class_name, "7A1");
    assert.equal(hs3.class_name, "9A2");
    assert.equal(hs3.campus_id, "CS2");

    console.log(label + ": PASS (4/4 groups: RBAC, Diff Preview, 24h Snapshot Restore, Rollover Permanent QR ID)");
    return { schA, schB };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function runRealPg16StudentGate() {
  const pgPort = 16650 + Math.floor(Math.random() * 250);
  const pgDataDir = path.join(process.cwd(), "_backups", "_tmp_pg16_r14_" + pgPort);
  fs.rmSync(pgDataDir, { recursive: true, force: true });
  const embeddedPg = new EmbeddedPostgres({ databaseDir: pgDataDir, user: "postgres", password: "edushield_r14_pg_pw", port: pgPort, persistent: false });
  let adminPool = null;
  let appPool = null;
  try {
    await embeddedPg.initialise();
    await embeddedPg.start();
    await embeddedPg.createDatabase("edushield_r14");
    adminPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "edushield_r14_pg_pw", database: "edushield_r14", max: 4 });
    await runSqlMigrations(adminPool);

    await adminPool.query("CREATE ROLE edushield_app_r14 LOGIN PASSWORD 'r14_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await adminPool.query("GRANT USAGE ON SCHEMA public TO edushield_app_r14");
    await adminPool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app_r14");
    await adminPool.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app_r14");

    appPool = new pg.Pool({ host: "127.0.0.1", port: pgPort, user: "edushield_app_r14", password: "r14_app_pw", database: "edushield_r14", max: 6 });
    const pgStore = new PostgresRlsStore(appPool);
    const { schA, schB } = await runStudentSuite(pgStore, "R14_PG16_HTTP_E2E");

    // Direct FORCE RLS proof under NOBYPASSRLS role
    const c = await appPool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await c.query("SELECT set_config('app.current_school_id', $1, true)", [schB.school_id]);
      const leakEnr = await c.query("SELECT * FROM student_enrollments WHERE school_id = $1", [schA.school_id]);
      assert.equal(leakEnr.rows.length, 0, "FORCE RLS must isolate student_enrollments");
      const leakSnap = await c.query("SELECT * FROM student_roster_snapshots WHERE school_id = $1", [schA.school_id]);
      assert.equal(leakSnap.rows.length, 0, "FORCE RLS must isolate student_roster_snapshots");
      await c.query("ROLLBACK");
    } finally { c.release(); }
    console.log("R14_PG16_FORCE_RLS: PASS (NOBYPASSRLS + 0 cross-school enrollments + 0 cross-school snapshots)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    await embeddedPg.stop().catch(() => {});
    fs.rmSync(pgDataDir, { recursive: true, force: true });
  }
}

await runStudentSuite(null, "R14_MEMORY_HTTP_E2E");
if (process.env.EDUSHIELD_SKIP_EMBEDDED_PG === "1") {
  console.log("SKIP_EMBEDDED_PG (--fast)");
} else {
  await runRealPg16StudentGate();
}
