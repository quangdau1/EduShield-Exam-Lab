#!/usr/bin/env node
// EduShield v8.5 — Cong 18: Real PostgreSQL 16 Engine + FORCE RLS (NOBYPASSRLS role) + Concurrency + Cloud Core E2E
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";
import EmbeddedPostgres from "embedded-postgres";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createConfiguredStore } from "../services/cloud-core/src/store-factory.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const root = process.cwd();
let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  [PASS] ${name}`); }
  else { fail++; console.error(`  [FAIL] ${name}` + (detail ? " -> " + detail : "")); }
}

async function api(baseUrl, method, urlPath, token = "", body = null) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}

console.log("=== CONG 18: STAGE I v8.5 REAL POSTGRESQL 16 + FORCE RLS + CONCURRENCY GATE ===");

const pgPort = 15432 + Math.floor(Math.random() * 400);
const pgDataDir = path.join(root, "_backups", `_tmp_pg16_v85_${pgPort}`);
fs.rmSync(pgDataDir, { recursive: true, force: true });

const embeddedPg = new EmbeddedPostgres({
  databaseDir: pgDataDir,
  user: "postgres",
  password: "es_pg_admin_password",
  port: pgPort,
  persistent: false
});

let adminPool = null;
let appPool = null;
let cloudSrv = null;
let factoryBundle = null;

try {
  await embeddedPg.initialise();
  await embeddedPg.start();
  const initPool = new pg.Pool({ connectionString: `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/postgres`, max: 2 });
  try {
    await initPool.query(`CREATE DATABASE edushield_v85 WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  } finally {
    await initPool.end();
  }

  const adminUrl = `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/edushield_v85`;
  const appUrl   = `postgres://edushield_app:es_app_rls_pass@127.0.0.1:${pgPort}/edushield_v85`;

  adminPool = new pg.Pool({ connectionString: adminUrl, max: 5 });

  // PG1: Chay Migration that 001 -> 005 & kiem chung tinh idempotent khi chay lai lan 2
  const m1 = await runSqlMigrations(adminPool);
  const m2 = await runSqlMigrations(adminPool);
  check(
    `PG1: Chay SQL Migrations that tren PostgreSQL 16 (lan 1 applied=${m1.applied.length}, lan 2 skipped=${m2.skipped.length})`,
    m1.applied.length >= 5 && m2.applied.length === 0 && m2.skipped.length === m1.applied.length,
    JSON.stringify({ m1, m2 })
  );

  // Tao 2 truong & role thuong NOBYPASSRLS (edushield_app) de FORCE RLS hoat dong that
  const schoolA = "11111111-1111-4111-8111-111111111111";
  const schoolB = "22222222-2222-4222-8222-222222222222";
  await adminPool.query(`
    INSERT INTO tenants (school_id, school_code, school_name, kms_key_alias)
    VALUES
      ($1, 'SCH_A', 'THCS Nguyen Du (A)', 'kms-a'),
      ($2, 'SCH_B', 'THCS Le Loi (B)', 'kms-b')
    ON CONFLICT (school_id) DO NOTHING;
  `, [schoolA, schoolB]);

  await adminPool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edushield_app') THEN
        CREATE ROLE edushield_app LOGIN PASSWORD 'es_app_rls_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO edushield_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app;
  `);

  appPool = new pg.Pool({ connectionString: appUrl, max: 15 });
  const pgStore = new PostgresRlsStore(appPool);

  // PG2: FORCE ROW LEVEL SECURITY that (Truong B khong thay du lieu Truong A) + audit_logs bat bien
  const ctxA = { school_id: schoolA, academic_year_id: "2026-2027", uid: "firebase_uid_admin_a" };
  const ctxB = { school_id: schoolB, academic_year_id: "2026-2027", uid: "firebase_uid_admin_b" };

  const qMcA = await pgStore.insertSplitQuestion(ctxA, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
    content: { stem_html: "Tính $2 + 3$:", options_json: ["$4$", "$5$", "$6$", "$7$"] },
    keys: { answer_payload: { correct_index: 1 }, hdg_html: "$5$" }
  });
  const qEsA = await pgStore.insertSplitQuestion(ctxA, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
    content: { stem_html: "Giải phương trình $3x = 12$." },
    keys: {
      answer_payload: {},
      structured_rubric: { max_pts: 2.0, allow_alternative_method: true, criteria: [{ id: "c1", label: "Tim x=4", max_pts: 2.0, keywords: ["4"] }] },
      hdg_html: "$x = 4$"
    }
  });
  await pgStore.saveRoster(ctxA, "8A", [{ sbd: "8A01", moet_id: "030113008801", full_name: "Nguyễn Văn An", class_id: "8A", dob: "12/05/2013" }]);
  await pgStore.appendAudit(ctxA, "SEED_TEST", qMcA.id, { ok: true });

  const qListA = await pgStore.listQbankMeta(ctxA);
  const qListB = await pgStore.listQbankMeta(ctxB);
  const rosterB = await pgStore.getRoster(ctxB, "8A");
  const auditB = await pgStore.listAuditLogs(ctxB);

  let auditBlocked = false;
  try {
    await pgStore.withTenantTx(ctxA, async (c) => {
      await c.query("DELETE FROM audit_logs");
    });
  } catch (e) {
    auditBlocked = /append-only|immutable/i.test(String(e.message || e));
  }

  check(
    "PG2: FORCE RLS that bang role NOBYPASSRLS (Truong A co 2 cau, Truong B doc 0 cau / 0 roster / 0 audit) & trigger chan xoa audit_logs",
    qListA.length === 2 && qListB.length === 0 && rosterB.length === 0 && auditB.length === 0 && auditBlocked,
    JSON.stringify({ qA: qListA.length, qB: qListB.length, rosterB: rosterB.length, auditB: auditB.length, auditBlocked })
  );

  // Khoi dong Cloud Core Server that noi thang vao PostgresRlsStore (role edushield_app)
  const JWT_SECRET = "es_v85_real_pg_secret";
  cloudSrv = createCloudCoreServer({ store: pgStore, jwtSecret: JWT_SECRET });
  await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
  const cloudUrl = `http://127.0.0.1:${cloudSrv.address().port}`;
  const adminJwtA = signJwt({ uid: "firebase_uid_admin_a", school_id: schoolA, academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);

  // PG3: Luong thi E2E tren PostgreSQL 16 that (Assemble -> Release -> Room Directory -> Join -> Heartbeat -> Submit -> CSDL Bo GD&DT VN)
  const asm = await api(cloudUrl, "POST", "/v1/vaults/assemble", adminJwtA, {
    title: "Kiem tra PG16 v8.5", scope_id: "school", visibility_mode: "STRICT_BLIND",
    shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: true,
    cells: [
      { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
      { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
    ]
  });
  const vaultId = asm.data.vault_id;
  const roomCode = asm.data.room_code;
  await api(cloudUrl, "POST", `/v1/vaults/${vaultId}/release-shift`, adminJwtA, { shift_no: 1 });

  const j1 = await api(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "8A01", class_id: "8A", shift_no: 1 });
  const qList = j1.data?.questions || j1.data?.exam?.questions || [];
  const mcQ = qList.find(q => q.q_type === "mc");
  const esQ = qList.find(q => q.q_type === "essay");
  const rightIdx = (mcQ.options_json || []).findIndex(o => String(o).includes("5"));

  const hb1 = await api(cloudUrl, "POST", `/v1/sessions/${j1.data.session_id}/heartbeat`, j1.data.student_token, {
    lease_id: j1.data.lease_id,
    draft_answers: { [mcQ.question_id]: rightIdx },
    draft_essay_answers: { [esQ.question_id]: { typed_content: { format: "richtext", body: "3x = 12 => x = 4" } } }
  });

  const sub1 = await api(cloudUrl, "POST", `/v1/sessions/${j1.data.session_id}/submit`, j1.data.student_token, {
    lease_id: j1.data.lease_id,
    answers: { [mcQ.question_id]: rightIdx },
    essay_answers: { [esQ.question_id]: { typed_content: { format: "richtext", body: "3x = 12 => x = 4" } } }
  });
  const subList = await pgStore.listSubmissions(ctxA, { vault_id: vaultId });
  const expBo = await api(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vaultId}&class_id=8A&column=GK1&profile=csdl_bo_gddt&decimal=comma`, adminJwtA);

  check(
    "PG3: Cloud Core E2E tren PostgreSQL 16 that (Assemble -> Room Dir -> Join -> Heartbeat -> Submit -> Number score -> CSDL Bo GD&DT VN)",
    asm.status === 201 && j1.status === 201 && hb1.status === 200 && sub1.status === 200 &&
    subList.length === 1 && typeof subList[0].total_score === "number" && subList[0].total_score === 0.25 &&
    typeof expBo.data === "string" && expBo.data.includes("030113008801") && expBo.data.includes("0,25"),
    JSON.stringify({ asm: asm.status, j1: j1.status, hb1: hb1.status, sub1: sub1.status, score: subList[0]?.total_score, type: typeof subList[0]?.total_score })
  );

  // PG4: Tranh chap dong thoi that (2 request join-room cung SBD 8A02 & 2 request submit dong thoi)
  const [c1, c2] = await Promise.all([
    api(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "8A02", class_id: "8A", shift_no: 1 }),
    api(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "8A02", class_id: "8A", shift_no: 1 })
  ]);
  const statuses = [c1.status, c2.status].sort();
  const winner = c1.status === 201 ? c1 : c2;
  const [s1, s2] = await Promise.all([
    api(cloudUrl, "POST", `/v1/sessions/${winner.data.session_id}/submit`, winner.data.student_token, { lease_id: winner.data.lease_id, answers: { [mcQ.question_id]: rightIdx } }),
    api(cloudUrl, "POST", `/v1/sessions/${winner.data.session_id}/submit`, winner.data.student_token, { lease_id: winner.data.lease_id, answers: { [mcQ.question_id]: rightIdx } })
  ]);
  const subsAfterRace = await pgStore.listSubmissions(ctxA, { vault_id: vaultId });
  const count8A02 = subsAfterRace.filter(x => x.student_sbd === "8A02").length;

  check(
    "PG4: Tranh chap dong thoi that tren PostgreSQL Pool (2 join cung SBD -> 1x201 + 1x409/500; 2 submit cung luc -> dung 1 ban ghi)",
    statuses[0] === 201 && statuses[1] !== 201 && s1.status === 200 && s2.status === 200 && count8A02 === 1,
    JSON.stringify({ statuses, s1: s1.status, s2: s2.status, count8A02 })
  );

  // PG5: Cham Tu luan + Grading Jobs + Hash Chain audit_logs tren Postgres that
  const phach1 = subList[0].phach_id;
  await pgStore.saveGradingAnchors(ctxA, vaultId, qEsA.id, [{ sample_answer_text: "x = 4", teacher_score: 2.0, max_score: 2.0, teacher_note: "Dung" }]);
  await pgStore.saveGradingJob(ctxA, {
    vault_id: vaultId, phach_id: phach1, question_id: qEsA.id,
    tier_used: "T2_RUBRIC_AI", route_state: "HUMAN_APPROVED", priority_rank: 1,
    prompt_injection: false, confidence: 0.96, ai_score: 2.0, final_score: 2.0,
    evaluation: { ok: true }, reviewed_by: "firebase_uid_admin_a", reviewed_at: new Date().toISOString()
  });
  const gotJob = await pgStore.getGradingJob(ctxA, phach1, qEsA.id);
  const auditsA = await pgStore.listAuditLogs(ctxA);
  check(
    "PG5: Luu & doc essay_grading_jobs + grading_anchors + chuoi audit_logs tren Postgres that (kieu Number chinh xac)",
    gotJob && typeof gotJob.final_score === "number" && gotJob.final_score === 2 && typeof gotJob.confidence === "number" && auditsA.length >= 2,
    JSON.stringify({ final_score: gotJob?.final_score, type: typeof gotJob?.final_score, audits: auditsA.length })
  );

  // PG6: createConfiguredStore({ databaseUrl, autoMigrate: true }) ket noi that & dong gon gang
  factoryBundle = await createConfiguredStore({ databaseUrl: adminUrl, autoMigrate: true });
  const ping = await factoryBundle.pool.query("SELECT 1 AS ok");
  check(
    "PG6: createConfiguredStore({ databaseUrl, autoMigrate: true }) tu khoi tao PostgresRlsStore & SELECT 1 = 1",
    factoryBundle.mode === "postgres_rls" && ping.rows[0].ok === 1,
    JSON.stringify({ mode: factoryBundle.mode, ping: ping.rows[0] })
  );
} finally {
  try { if (cloudSrv) await new Promise(r => cloudSrv.close(r)); } catch {}
  try { if (factoryBundle) await factoryBundle.close(); } catch {}
  try { if (appPool) await appPool.end(); } catch {}
  try { if (adminPool) await adminPool.end(); } catch {}
  try { await embeddedPg.stop(); } catch {}
  try { fs.rmSync(pgDataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 18 (STAGE I v8.5 REAL POSTGRES 16): ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);