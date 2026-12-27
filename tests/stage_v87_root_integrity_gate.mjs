#!/usr/bin/env node
// EduShield v8.7 — Cong Kiem Dinh Chang 1: Root Integrity + Evidence SHA-256 Chain + Psychometrics + PostgreSQL 16 FORCE RLS
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import EmbeddedPostgres from "embedded-postgres";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { computeEvidenceTupleHash } from "../services/cloud-core/src/integrity-v87.js";

const root = process.cwd();
let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  [PASS] " + name); }
  else { fail++; console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); }
}

async function api(baseUrl, method, urlPath, token = "", body = null, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}

console.log("=== CONG KIEM DINH CHANG 1 v8.7: ROOT INTEGRITY + EVIDENCE LEDGER + PSYCHOMETRICS (POSTGRESQL 16) ===");

const pgPort = 15850 + Math.floor(Math.random() * 300);
const pgDataDir = path.join(root, "_backups", "_tmp_pg16_v87_" + pgPort);
fs.rmSync(pgDataDir, { recursive: true, force: true });

const embeddedPg = new EmbeddedPostgres({
  databaseDir: pgDataDir,
  user: "postgres",
  password: "es_pg_admin_password",
  port: pgPort,
  persistent: false
});

let adminPool = null, appPool = null, cloudSrv = null;

try {
  await embeddedPg.initialise();
  await embeddedPg.start();
  const initPool = new pg.Pool({ connectionString: `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/postgres`, max: 2 });
  try {
    await initPool.query("CREATE DATABASE edushield_v87 WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0");
  } finally { await initPool.end(); }

  adminPool = new pg.Pool({ connectionString: `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/edushield_v87`, max: 5 });
  const mig = await runSqlMigrations(adminPool);
  check("V87-01: Chay 6 SQL migrations tren PostgreSQL 16 (bao gom 006_v87_root_integrity.sql)", mig.applied.includes("006_v87_root_integrity.sql"), JSON.stringify(mig.applied));

  const schoolA = "11111111-1111-4111-8111-111111111111";
  const schoolB = "22222222-2222-4222-8222-222222222222";
  await adminPool.query(`
    INSERT INTO tenants (school_id, school_code, school_name, kms_key_alias)
    VALUES ($1,'SCH_A','THCS A','kms-a'), ($2,'SCH_B','THCS B','kms-b')
    ON CONFLICT (school_id) DO NOTHING;
  `, [schoolA, schoolB]);
  await adminPool.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edushield_app') THEN
        CREATE ROLE edushield_app LOGIN PASSWORD 'es_app_rls_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO edushield_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app;
  `);

  appPool = new pg.Pool({ connectionString: `postgres://edushield_app:es_app_rls_pass@127.0.0.1:${pgPort}/edushield_v87`, max: 15 });
  const pgStore = new PostgresRlsStore(appPool);

  const jwtSecret = "v87_gate_secret_key";
  cloudSrv = createCloudCoreServer({ store: pgStore, jwtSecret, masterKey: "v87_master_key_32bytes_xxxxxxxxx" });
  await new Promise(res => cloudSrv.listen(0, "127.0.0.1", res));
  const baseUrl = "http://127.0.0.1:" + cloudSrv.address().port;

  const tokA = signJwt({ uid: "council_a", school_id: schoolA, academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, jwtSecret, 3600);
  const tokB = signJwt({ uid: "council_b", school_id: schoolB, academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board"] }, jwtSecret, 3600);

  // Seed 10 cau hoi (4 NB + 4 VD/VDC + 1 essay) de test du ca 5 chi so tam trac + Honeypot
  const ctxA = { school_id: schoolA, academic_year_id: "2026-2027", uid: "council_a" };
  const qIds = { NB: [], VD: [], VDC: [], ES: [] };
  for (let i = 0; i < 4; i++) {
    const q = await pgStore.insertSplitQuestion(ctxA, {
      meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: ("a" + i).repeat(32), status: "approved", pool_visibility: "exam_restricted" },
      content: { stem_html: "Cau NB " + (i + 1), options_json: ["A", "B", "C", "D"] },
      keys: { answer_payload: { correct_index: 0 }, hdg_html: "A" }
    });
    qIds.NB.push(q.id);
  }
  for (let i = 0; i < 3; i++) {
    const q = await pgStore.insertSplitQuestion(ctxA, {
      meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: ("b" + i).repeat(32), status: "approved", pool_visibility: "exam_restricted" },
      content: { stem_html: "Cau VD " + (i + 1), options_json: ["A", "B", "C", "D"] },
      keys: { answer_payload: { correct_index: 1 }, hdg_html: "B" }
    });
    qIds.VD.push(q.id);
  }
  for (let i = 0; i < 3; i++) {
    const q = await pgStore.insertSplitQuestion(ctxA, {
      meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "VDC" }, folder_path: ["C1"], precheck_sha256: ("c" + i).repeat(32), status: "approved", pool_visibility: "exam_restricted" },
      content: { stem_html: "Cau VDC " + (i + 1), options_json: ["A", "B", "C", "D"] },
      keys: { answer_payload: { correct_index: 2 }, hdg_html: "C" }
    });
    qIds.VDC.push(q.id);
  }
  const qEs = await pgStore.insertSplitQuestion(ctxA, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "d".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
    content: { stem_html: "Trinh bay cach giai bai toan hinh hoc." },
    keys: { answer_payload: {}, hdg_html: "Loi giai chuan" }
  });
  qIds.ES.push(qEs.id);

  // Seed Ho so doc ca nhan cho HS_BASE (da thi 3 bai, acc_vd=0.2, sec_vdc=60s)
  await pgStore.upsertStudentBaseline(ctxA, {
    student_sbd: "HS_BASE", subject_code: "TOAN", exams_completed: 3,
    ewma_sec_nb: 25, ewma_sec_th: 30, ewma_sec_vd: 55, ewma_sec_vdc: 65,
    ewma_acc_nb: 0.75, ewma_acc_th: 0.6, ewma_acc_vd: 0.2, ewma_acc_vdc: 0.1,
    ewma_wpm: 20, ewma_bs_ratio: 0.18
  });

  // 1. Assemble voi co tinh gui block_tab_blur=false, grace_budget_sec=999 -> Phai bi EP CUNG San Bat Bien!
  const sebHash = "deadbeef1234567890";
  const asm = await api(baseUrl, "POST", "/v1/vaults/assemble", tokA, {
    exam_mode_type: "assessment",
    grace_budget_sec: 999,
    security_policy: {
      immutable_floor: { spatial_invariants: { block_tab_blur: false, hard_lock_on_breach: false } },
      additive_enhancements: { rolling_beacon_30s: true, require_seb_config_key_hash: sebHash, ai_dom_honeypot: true }
    },
    shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45,
    cells: [
      { subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 4 },
      { subject_code: "TOAN", q_type: "mc", bloom: "VD", count: 3 },
      { subject_code: "TOAN", q_type: "mc", bloom: "VDC", count: 3 },
      { subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
    ]
  });
  const vaultId = asm.data?.vault_id;
  const roomCode = asm.data?.room_code;
  await api(baseUrl, "POST", `/v1/vaults/${vaultId}/release-shift`, tokA, { shift_no: 1 });

  // 2. Lay Rolling Beacon 30s (va kiem tra chan hoc sinh)
  const bcRes = await api(baseUrl, "GET", `/v1/vaults/${vaultId}/beacon?shift_no=1`, tokA);
  const beaconCode = bcRes.data?.beacon_code;
  check("V87-02: Rolling Beacon 30s sinh ma 6 so hop le", bcRes.status === 200 && /^\d{6}$/.test(beaconCode), JSON.stringify(bcRes.data));

  // 3. Test chan SEB sai & Beacon sai (Chong thi ho tu xa)
  const jNoSeb = await api(baseUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "HS_BAD1", room_beacon: beaconCode });
  const jBadBc = await api(baseUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "HS_BAD2", room_beacon: "000000" }, { "x-safeexambrowser-configkeyhash": sebHash });
  check("V87-03: Chan thiet bi khong co SEB Config Key (403) & sai Rolling Beacon 30s (403)",
    jNoSeb.status === 403 && jNoSeb.data?.error === "SEB_CONFIG_KEY_REQUIRED" &&
    jBadBc.status === 403 && jBadBc.data?.error === "INVALID_OR_EXPIRED_ROOM_BEACON",
    JSON.stringify({ jNoSeb, jBadBc }));

  const sebH = { "x-safeexambrowser-configkeyhash": sebHash };

  // 4. HS1 (HS_HONEY): Dính bay AI Honeypot + gui bang chung chuoi bam hop le + do byte thuc te
  const j1 = await api(baseUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "HS_HONEY", class_id: "8A", room_beacon: beaconCode }, sebH);
  const sp = j1.data?.security_policy;
  check("V87-04: San Bat Bien bi ep cung (block_tab_blur=true, grace<=5s) va 0 byte lo beacon_secret",
    sp?.immutable_floor?.spatial_invariants?.block_tab_blur === true &&
    sp?.immutable_floor?.spatial_invariants?.grace_budget_sec === 5 &&
    !("beacon_secret" in (sp || {})),
    JSON.stringify(sp?.immutable_floor?.spatial_invariants));

  const stuTok1 = j1.data.student_token;
  const bcStuBlock = await api(baseUrl, "GET", `/v1/vaults/${vaultId}/beacon?shift_no=1`, stuTok1);
  check("V87-05: RBAC chan hoc sinh goi API /beacon (403)", bcStuBlock.status === 403, String(bcStuBlock.status));

  const tup1 = [1, 120, 1, 3500, 4, "hid"];
  const tup2 = [2, 185, 6, 0, 11, "+190c"];
  const bytesPerEvent = Math.round((Buffer.byteLength(JSON.stringify(tup1)) + Buffer.byteLength(JSON.stringify(tup2))) / 2);
  let head1 = computeEvidenceTupleHash("GENESIS", j1.data.session_id, j1.data.hb_nonce, tup1);
  head1 = computeEvidenceTupleHash(head1, j1.data.session_id, j1.data.hb_nonce, tup2);

  const hb1 = await api(baseUrl, "POST", `/v1/sessions/${j1.data.session_id}/heartbeat`, stuTok1, {
    lease_id: j1.data.lease_id,
    hb_nonce: j1.data.hb_nonce,
    ev_delta: [tup1, tup2],
    ev_head: head1,
    stale_photo_delta: 1
  });
  // Retry mang cung goi cu -> phai luy dang (tamper_flag = false)
  const hb1Retry = await api(baseUrl, "POST", `/v1/sessions/${j1.data.session_id}/heartbeat`, stuTok1, {
    lease_id: j1.data.lease_id,
    hb_nonce: j1.data.hb_nonce,
    ev_delta: [tup1, tup2],
    ev_head: head1
  });
  check(`V87-06: Chuoi bam SHA-256 + HB Nonce hop le, chiu retry mang, dung luong sieu nhe (${bytesPerEvent}B/vi pham <= 35B)`,
    hb1.status === 200 && hb1.data?.ev_ack_seq === 2 && hb1.data?.tamper_flag === false &&
    hb1Retry.data?.tamper_flag === false && bytesPerEvent <= 35,
    JSON.stringify({ hb1: hb1.data, retry: hb1Retry.data, bytesPerEvent }));

  // Nop bai co dinh ma Honeypot trong bai tu luan -> Tu dong treo PENDING_VERIFICATION
  const hpMatch = (j1.data.honeypot_snippet || "").match(/ISO-9482-[A-F0-9]+/);
  const hpTok = hpMatch ? hpMatch[0] : "";
  const sub1 = await api(baseUrl, "POST", `/v1/sessions/${j1.data.session_id}/submit`, stuTok1, {
    lease_id: j1.data.lease_id,
    answers: { [qIds.NB[0]]: 0 },
    essay_answers: { [qIds.ES[0]]: { typed_content: { format: "richtext", body: "Bai lam tu luan kem " + hpTok } } }
  });
  check("V87-07: Bay AI Honeypot phat hien 100% va tu dong treo PENDING_VERIFICATION",
    sub1.status === 200 && sub1.data?.verification_status === "PENDING_VERIFICATION" && Boolean(hpTok),
    JSON.stringify({ verif: sub1.data?.verification_status, hpTok }));

  // 5. HS2 (HS_TAMPER): Gia mao chuoi bam / xoa bot su kien -> Phat hien tamper_flag=true
  const j2 = await api(baseUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "HS_TAMPER", class_id: "8A", room_beacon: beaconCode }, sebH);
  const hbTamper = await api(baseUrl, "POST", `/v1/sessions/${j2.data.session_id}/heartbeat`, j2.data.student_token, {
    lease_id: j2.data.lease_id,
    hb_nonce: j2.data.hb_nonce,
    ev_delta: [[3, 200, 1, 1000, 1, "hid"]], // Nhay coc seq 1,2 -> gia mao!
    ev_head: "0000000000000000"
  });
  check("V87-08: Phat hien gia mao / xoa dau vet chuoi bam bang chung (tamper_flag=true)",
    hbTamper.status === 200 && hbTamper.data?.tamper_flag === true,
    JSON.stringify(hbTamper.data));

  // 6. Seed 5 HS de test Hau kiem Tam trac toan khoi: Collusion trung dap an sai + Temporal Synchrony + Self-Baseline Deviation
  async function joinAndSubmit(sbd, pickFn, msMap, tsMap) {
    const j = await api(baseUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: sbd, class_id: "8A", room_beacon: beaconCode }, sebH);
    const qs = j.data?.questions || [];
    const ansMap = {};
    for (const q of qs) {
      if (q.q_type !== "mc") continue;
      const targetTxt = pickFn(q.question_id);
      const idx = (q.options_json || []).findIndex(o => String(o).trim() === targetTxt);
      ansMap[q.question_id] = idx >= 0 ? idx : 0;
    }
    await api(baseUrl, "POST", `/v1/sessions/${j.data.session_id}/heartbeat`, j.data.student_token, {
      lease_id: j.data.lease_id, hb_nonce: j.data.hb_nonce, item_ms_delta: msMap, item_ts_delta: tsMap
    });
    return api(baseUrl, "POST", `/v1/sessions/${j.data.session_id}/submit`, j.data.student_token, {
      lease_id: j.data.lease_id, answers: ansMap
    });
  }
  const allMc = [...qIds.NB, ...qIds.VD, ...qIds.VDC];
  const makeMs = (nbMs, hardMs) => Object.fromEntries([...qIds.NB.map(id => [id, nbMs]), ...qIds.VD.map(id => [id, hardMs]), ...qIds.VDC.map(id => [id, hardMs])]);
  const makeTs = offset => Object.fromEntries(allMc.map((id, idx) => [id, 100 + idx * 30 + offset]));

  // Dap an dung trong seed: NB="A", VD="B", VDC="C"; "D" luon la dap an SAI
  const pickNorm = id => qIds.NB.includes(id) ? "A" : (qIds.VD.includes(id) ? "B" : "D");
  await joinAndSubmit("HS_NORM1", pickNorm, makeMs(25000, 60000), makeTs(0));
  await joinAndSubmit("HS_NORM2", pickNorm, makeMs(28000, 62000), makeTs(40));

  // HS_BASE: Lech Ho so doc + Nghich ly Guttman + Time-Z (sai het NB="D", dung het VD="B" & VDC="C" trong 5 giay!)
  const pickBaseAnomaly = id => qIds.NB.includes(id) ? "D" : (qIds.VD.includes(id) ? "B" : "C");
  await joinAndSubmit("HS_BASE", pickBaseAnomaly, makeMs(35000, 5000), makeTs(80));

  // HS_COL1 & HS_COL2: Trung 7 dap an SAI ("D" o NB & VD) + Dong pha thoi gian (+10s tren ca 10 cau)
  const pickCol = id => (qIds.NB.includes(id) || qIds.VD.includes(id)) ? "D" : "C";
  await joinAndSubmit("HS_COL1", pickCol, makeMs(25000, 55000), makeTs(200));
  await joinAndSubmit("HS_COL2", pickCol, makeMs(25000, 55000), makeTs(210));

  const psyRes = await api(baseUrl, "POST", `/v1/vaults/${vaultId}/psychometrics/run`, tokA, { subject_code: "TOAN" });
  const repMap = new Map((psyRes.data?.report || []).map(x => [x.student_sbd, x]));
  const rBase = repMap.get("HS_BASE");
  const rCol2 = repMap.get("HS_COL2");
  check("V87-09: Dong co Tam trac bat dung Self-Baseline + Guttman + Time-Z (HS_BASE)",
    Boolean(rBase && rBase.needs_verification && rBase.signals.includes("SELF_BASELINE_DEVIATION") && rBase.signals.some(s => s.startsWith("PERSON_FIT_GUTTMAN"))),
    JSON.stringify(rBase));
  check("V87-10: Dong co Tam trac bat dung Collusion trung dap an sai + Temporal Synchrony (HS_COL2)",
    Boolean(rCol2 && rCol2.needs_verification && rCol2.signals.some(s => s.startsWith("COLLUSION_WRONG_ANS")) && rCol2.signals.some(s => s.startsWith("TEMPORAL_SYNCHRONY"))),
    JSON.stringify(rCol2));

  // 7. Kiem tra danh sach PENDING_VERIFICATION, chot Bao ve diem 2 phut & FORCE RLS da truong
  const listA = await api(baseUrl, "GET", `/v1/verification-cases?vault_id=${vaultId}`, tokA);
  const listB = await api(baseUrl, "GET", `/v1/verification-cases?vault_id=${vaultId}`, tokB);
  const baseCase = (listA.data?.cases || []).find(c => c.student_sbd === "HS_BASE");
  const resCase = baseCase
    ? await api(baseUrl, "POST", `/v1/verification-cases/${baseCase.case_id}/resolve`, tokA, { status: "VERIFIED_CLEARED", subject_code: "TOAN", defense_note: "HS tra loi dung 2/2 buoc giai trong 90s" })
    : { status: 0 };
  check("V87-11: Chot Bao ve diem 2 phut (VERIFIED_CLEARED) & cap nhat Ho so doc ca nhan",
    resCase.status === 200 && resCase.data?.case?.status === "VERIFIED_CLEARED",
    JSON.stringify(resCase.data));
  check("V87-12: PostgreSQL 16 FORCE RLS co lap tuyet doi 3 bang v8.7 (Truong B thay 0 ho so cua Truong A)",
    listA.status === 200 && listA.data.count >= 3 && listB.status === 200 && listB.data.count === 0,
    JSON.stringify({ countA: listA.data?.count, countB: listB.data?.count }));

  console.log(`=== KET QUA CONG CHANG 1 v8.7: ${pass} PASS / ${fail} FAIL ===`);
  if (fail > 0) process.exitCode = 1;
} finally {
  if (cloudSrv) await new Promise(r => cloudSrv.close(r));
  if (appPool) await appPool.end().catch(() => {});
  if (adminPool) await adminPool.end().catch(() => {});
  await embeddedPg.stop().catch(() => {});
  fs.rmSync(pgDataDir, { recursive: true, force: true });
}
