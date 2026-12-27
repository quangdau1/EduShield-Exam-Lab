// EduShield v8.5 - Phase 3 Full Coverage Audit (Grading Finalization, Auto-Calibrate, AUDITED_PREVIEW, Homeroom Analytics, Relay Sync, Hosting Pages)
// Khong sua ma nguon he thong. Tu tao & tu xoa 3 tai khoan dien tap.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sha256Hex, canonicalJson } from "../services/cloud-core/src/crypto.js";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};

const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const RTDB_URL = (process.env.FIREBASE_RTDB_URL || "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app").replace(/\/+$/, "");
const API_KEY = String(process.env.FIREBASE_WEB_API_KEY || cfg.firebaseApiKey || "").trim();

const adminEmail = String(process.env.EDUSHIELD_SUPER_ADMIN_EMAIL || cfg.accounts?.super_admin?.email || "quangdau10011977@gmail.com").trim();
const adminPassword = String(process.env.EDUSHIELD_SUPER_ADMIN_PASSWORD || cfg.accounts?.super_admin?.password || "").trim();

if (!API_KEY || API_KEY.includes("THAY_BANG")) {
  console.error("[FAIL] Thieu firebaseApiKey trong _backups/accounts.local.json");
  process.exit(2);
}
if (!adminPassword || adminPassword === "CHANGE_ME") {
  console.error("[FAIL] Thieu mat khau super_admin.");
  process.exit(2);
}

const runId = crypto.randomBytes(3).toString("hex").toLowerCase();
const runTag = "E2E_P3_" + runId.toUpperCase();
const stats = { pass: 0, fail: 0, warn: 0 };

function pass(step, msg) { stats.pass++; console.log(`[PASS] ${step} - ${msg}`); }
function warn(step, msg) { stats.warn++; console.log(`[WARN] ${step} - ${msg}`); }
function fail(step, msg) { stats.fail++; console.log(`[FAIL] ${step} - ${msg}`); }
function expect(cond, step, okMsg, failMsg) {
  if (cond) pass(step, okMsg);
  else fail(step, failMsg);
}

async function fbAuth(endpoint, payload) {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:${endpoint}?key=${encodeURIComponent(API_KEY)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function rtdbReq(method, relPath, idToken, body = null) {
  const url = `${RTDB_URL}/${relPath.replace(/^\/+/, "")}.json?auth=${encodeURIComponent(idToken)}`;
  const r = await fetch(url, {
    method,
    headers: body !== null ? { "Content-Type": "application/json" } : {},
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, json, txt };
}

async function exchangeJwt(idToken) {
  const r = await fetch(`${CLOUD_URL}/v1/auth/exchange-firebase`, {
    method: "POST",
    headers: { Origin: SITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify({ firebase_id_token: idToken }),
    signal: AbortSignal.timeout(45000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function api(jwt, method, ep, body = null) {
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CLOUD_URL}${ep}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000)
  });
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, json, txt };
}

const createdTempUsers = [];
let adminIdToken = null;
let adminUid = null;
let adminJwt = null;
let adminSchoolId = null;

try {
  console.log(`\n================ KIEM THU MO RONG GIAI DOAN 3 (${runTag}) ================`);

  // -------------------------------------------------------------------------
  // 1. DANG NHAP SUPER ADMIN & TAO 3 TAI KHOAN DIEN TAP
  // -------------------------------------------------------------------------
  console.log("\n--- 1. DANG NHAP SUPER ADMIN & TAO TAI KHOAN DIEN TAP ---");
  const fbAdmin = await fbAuth("signInWithPassword", { email: adminEmail, password: adminPassword, returnSecureToken: true });
  if (!fbAdmin.ok || !fbAdmin.data.idToken) {
    fail("AUTH_SUPER_ADMIN", `HTTP ${fbAdmin.status}: ${fbAdmin.data?.error?.message || "unknown"}`);
    process.exit(1);
  }
  adminIdToken = fbAdmin.data.idToken;
  adminUid = fbAdmin.data.localId;
  const exAdmin = await exchangeJwt(adminIdToken);
  if (!exAdmin.ok || !exAdmin.data.access_token) {
    fail("EXCHANGE_SUPER_ADMIN", `HTTP ${exAdmin.status}`);
    process.exit(1);
  }
  adminJwt = exAdmin.data.access_token;
  adminSchoolId = exAdmin.data.claims?.school_id || "";
  pass("AUTH_SUPER_ADMIN", `${adminEmail} | school=${adminSchoolId}`);

  const adminProfile = await rtdbReq("GET", `mobile_users/${adminUid}`, adminIdToken);
  const rtdbSchoolId = adminProfile.json?.school_id || adminSchoolId;

  const roleSpecs = [
    { key: "ttcm", email: `e2e.p3.ttcm.${runId}@edushield-test.local`, roles: { dept_head: true, subject_teacher: true, proctor: true }, scopes: { subjects: { TOAN: true } } },
    { key: "gvbm", email: `e2e.p3.gvbm.${runId}@edushield-test.local`, roles: { subject_teacher: true, homeroom_teacher: true }, scopes: { subjects: { TOAN: true }, classes: { "8B": true } } },
    { key: "giamthi", email: `e2e.p3.gt.${runId}@edushield-test.local`, roles: { proctor: true }, scopes: {} }
  ];
  const actors = {};
  for (const spec of roleSpecs) {
    const up = await fbAuth("signUp", { email: spec.email, password: `Es@${runId}#99!`, returnSecureToken: true });
    if (!up.ok || !up.data.localId) { fail(`CREATE_${spec.key.toUpperCase()}`, `HTTP ${up.status}`); continue; }
    createdTempUsers.push({ key: spec.key, uid: up.data.localId, email: spec.email, idToken: up.data.idToken });
    await rtdbReq("PUT", `mobile_users/${up.data.localId}`, adminIdToken, {
      uid: up.data.localId, email: spec.email, displayName: `E2E P3 ${spec.key}`,
      school_id: rtdbSchoolId, roles: spec.roles, scopes: spec.scopes, is_e2e_temp: true
    });
    const ex = await exchangeJwt(up.data.idToken);
    if (ex.ok && ex.data.access_token) {
      actors[spec.key] = { uid: up.data.localId, email: spec.email, jwt: ex.data.access_token };
      pass(`ACTOR_${spec.key.toUpperCase()}`, `San sang (${spec.email})`);
    } else {
      fail(`ACTOR_${spec.key.toUpperCase()}`, `HTTP ${ex.status}`);
    }
  }

  // -------------------------------------------------------------------------
  // 2. POLICIES & INTEROP PROFILES
  // -------------------------------------------------------------------------
  console.log("\n--- 2. CHINH SACH & DANH MUC INTEROP ---");
  const polBundle = await api(adminJwt, "GET", "/v1/policies/bundle");
  expect(polBundle.status === 200, "POLICIES_BUNDLE", `HTTP 200 (${(polBundle.txt || "").length} bytes)`, `HTTP ${polBundle.status}`);

  const polOffline = await api(adminJwt, "GET", "/v1/policies/offline-export");
  expect(polOffline.status === 200, "POLICIES_OFFLINE_EXPORT", `HTTP 200 (${(polOffline.txt || "").length} bytes)`, `HTTP ${polOffline.status}`);

  const profiles = await api(adminJwt, "GET", "/v1/interop/profiles");
  expect(
    profiles.status === 200 && Array.isArray(profiles.json?.profiles) && profiles.json.profiles.length > 0,
    "INTEROP_PROFILES",
    `HTTP 200 (${(profiles.json?.profiles || []).map(p => p.id || p.code || p.name).join(", ")})`,
    `HTTP ${profiles.status}`
  );

  // -------------------------------------------------------------------------
  // 3. CHE DO AUDITED_PREVIEW & KIEM CHUNG LUU authorized_reviewer_uid TREN POSTGRES
  // -------------------------------------------------------------------------
  console.log("\n--- 3. CHE DO AUDITED_PREVIEW & KIEM TOAN XEM TRUOC ---");
  const asmAud = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/vaults/assemble", {
    title: `[DIEN TAP P3] AUDITED_PREVIEW (${runTag})`,
    scope_id: "school",
    visibility_mode: "AUDITED_PREVIEW",
    authorized_reviewer_uid: actors.gvbm?.uid || null,
    is_drill: true,
    duration_min: 45,
    shift_count: 1,
    codes_per_shift: 2,
    include_reserve: false,
    cells: [
      { cell_id: "C_MC", subject_code: "TOAN", grade: 8, q_type: "mc", count: 3 },
      { cell_id: "C_ES", subject_code: "TOAN", grade: 8, q_type: "essay", count: 1 }
    ]
  });
  if (!asmAud.ok || !asmAud.json?.vault_id) {
    fail("ASSEMBLE_AUDITED_VAULT", `HTTP ${asmAud.status} - ${(asmAud.txt || "").slice(0, 180)}`);
    throw new Error("STOP_ASM_P3");
  }
  const vaultId = asmAud.json.vault_id;
  const roomCode = asmAud.json.room_code;
  pass("ASSEMBLE_AUDITED_VAULT", `vault=${vaultId} | room=${roomCode} | mode=${asmAud.json.visibility_mode}`);

  // Giam thi (khong phai reviewer & khong phai dept_lead) -> phai bi chan 403 NOT_AUTHORIZED_REVIEWER
  if (actors.giamthi) {
    const pDeny = await api(actors.giamthi.jwt, "GET", `/v1/vaults/${vaultId}/preview?shift_no=1`);
    expect(
      pDeny.status === 403 && pDeny.json?.error === "NOT_AUTHORIZED_REVIEWER",
      "AUDITED_PREVIEW_PROCTOR_BLOCKED",
      "Chan dung 403 NOT_AUTHORIZED_REVIEWER",
      `HTTP ${pDeny.status} - ${(pDeny.txt || "").slice(0, 120)}`
    );
  }

  // GVBM (duoc gan authorized_reviewer_uid) -> kiem chung co bi mat truong tren Postgres hay khong
  if (actors.gvbm) {
    const pRev = await api(actors.gvbm.jwt, "GET", `/v1/vaults/${vaultId}/preview?shift_no=1`);
    expect(
      pRev.status === 200 && pRev.json?.zero_preview_verified === false,
      "AUDITED_PREVIEW_AUTHORIZED_REVIEWER",
      `GVBM duoc uy quyen xem truoc thanh cong | zero_preview_verified=${pRev.json?.zero_preview_verified}`,
      `HTTP ${pRev.status} - ${(pRev.txt || "").slice(0, 160)} (nghi ngo mat authorized_reviewer_uid khi luu Postgres)`
    );
  }

  // TTCM (dept_lead) xem truoc -> phai thanh cong va ghi preview_audit
  if (actors.ttcm) {
    const pTtcm = await api(actors.ttcm.jwt, "GET", `/v1/vaults/${vaultId}/preview?shift_no=1`);
    expect(
      pTtcm.status === 200 && pTtcm.json?.zero_preview_verified === false && (pTtcm.json?.preview_audit || []).length >= 1,
      "AUDITED_PREVIEW_DEPT_LEAD",
      `TTCM xem truoc thanh cong | preview_audit=${(pTtcm.json?.preview_audit || []).length} | codes=${(pTtcm.json?.codes || []).length}`,
      `HTTP ${pTtcm.status} - ${(pTtcm.txt || "").slice(0, 140)}`
    );
  }

  // -------------------------------------------------------------------------
  // 4. 3 THI SINH P01 THI & NOP TU LUAN SACH -> CHAM DUYET -> FINALIZED -> AUTO-CALIBRATE
  // -------------------------------------------------------------------------
  console.log("\n--- 4. CHAM TU LUAN 3 TANG, ROC PHACH THUC CHAT, CHOT DIEM FINALIZED & AUTO-CALIBRATE ---");
  const rel = await api(actors.giamthi?.jwt || adminJwt, "POST", `/v1/vaults/${vaultId}/release-shift`, { shift_no: 1 });
  expect(rel.status === 200 && rel.json?.state === "RELEASED", "P3_RELEASE_SHIFT", `Phat de thanh cong (room=${roomCode})`, `HTTP ${rel.status}`);

  const students = [
    { sbd: "LL8C12001", name: "Phạm Quang Minh Triết", class_id: "8C", essayText: "Ap dung hang dang thuc hieu hai binh phuong, ta tach duoc thanh nhan tu dung va rut gon ket qua cuoi cung.", overrideScore: 0.75 },
    { sbd: "NH8B1001",  name: "Bạch Trần Bảo An",       class_id: "8B", essayText: "Bien doi bieu thuc da thuc theo thu tu bac giam dan, dat nhan tu chung va ket luan nghiem.", overrideScore: 1.0 },
    { sbd: "NH8B1002",  name: "Bùi Quang Anh",          class_id: "8B", essayText: "Thay so vao don thuc, tinh he so va phan bien rieng biet roi ket luan dap so.", overrideScore: 0.5 }
  ];

  const submittedList = [];
  let essayQid = null;
  let sampleExamCode = null;

  for (let i = 0; i < students.length; i++) {
    const st = students[i];
    const j = await api(null, "POST", "/v1/sessions/join-room", { room_code: roomCode, student_sbd: st.sbd, class_id: st.class_id, shift_no: 1 });
    if (j.status !== 201 || !j.json?.session_id) {
      fail(`P3_JOIN_${st.sbd}`, `HTTP ${j.status} - ${(j.txt || "").slice(0, 120)}`);
      continue;
    }
    const qs = j.json.questions || [];
    sampleExamCode = j.json.exam_code;
    const answers = {};
    const essay_answers = {};
    for (const q of qs) {
      if (q.q_type === "essay") {
        essayQid = q.question_id;
        essay_answers[q.question_id] = { typed_content: { body: st.essayText } };
      } else if (q.q_type === "mc") {
        answers[q.question_id] = i % 4;
      }
    }
    const sub = await api(j.json.student_token, "POST", `/v1/sessions/${j.json.session_id}/submit`, {
      lease_id: j.json.lease_id,
      answers,
      essay_answers
    });
    if (sub.status === 200 && sub.json?.ok) {
      submittedList.push({ ...st, phach_id: j.json.phach_id, obj_score: Number(sub.json.submission?.objective_score || 0) });
      pass(`P3_SUBMIT_${st.sbd}`, `phach=${j.json.phach_id} | obj=${sub.json.submission?.objective_score} | state=${sub.json.submission?.grading_state}`);
    } else {
      fail(`P3_SUBMIT_${st.sbd}`, `HTTP ${sub.status} - ${(sub.txt || "").slice(0, 140)}`);
    }
  }

  // Chay hang doi cham AI/Rule
  const rq = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/grading/run-queue", { vault_id: vaultId });
  expect(
    rq.status === 200 && Number(rq.json?.processed_count) === 3,
    "P3_GRADING_RUN_QUEUE",
    `Xu ly du ${rq.json?.processed_count}/3 bai tu luan`,
    `HTTP ${rq.status} - ${(rq.txt || "").slice(0, 140)}`
  );

  // Doc hang cho cham & KIEM CHUNG ROC PHACH THUC CHAT (0 byte SBD / Ho ten / Lop)
  const qRes = await api(actors.gvbm?.jwt || adminJwt, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(vaultId)}`);
  const rawQ = qRes.txt || "";
  const hasPii = /LL8C12001|NH8B1001|NH8B1002|Minh Triết|Bảo An|Quang Anh|"student_sbd"|"class_id"/i.test(rawQ);
  const qItems = qRes.json?.items || [];
  expect(
    qRes.status === 200 && qItems.length === 3 && !hasPii,
    "BLIND_GRADING_TRUE_ZERO_PII",
    `Roc phach tuyet doi DAT: ${qItems.length} bai trong hang doi | 0 byte SBD/HoTen/Lop bi ro ri`,
    `HTTP ${qRes.status} | count=${qItems.length} | hasPii=${hasPii}`
  );

  // Kiem tra chan Giam thi cham duyet / luu anchor / auto-calibrate / reconcile
  if (actors.giamthi && submittedList.length > 0 && essayQid) {
    const revDeny = await api(actors.giamthi.jwt, "POST", `/v1/grading/reviews/${encodeURIComponent(submittedList[0].phach_id)}`, { question_id: essayQid, override_score: 1 });
    expect(revDeny.status === 403, "RBAC_PROCTOR_BLOCK_REVIEW", "Chan dung 403 FORBIDDEN_REVIEW", `HTTP ${revDeny.status}`);
    const ancDeny = await api(actors.giamthi.jwt, "POST", "/v1/grading/anchors", { vault_id: vaultId, question_id: essayQid, anchors: [] });
    expect(ancDeny.status === 403, "RBAC_PROCTOR_BLOCK_ANCHORS", "Chan dung 403 FORBIDDEN_ANCHOR_CALIBRATION", `HTTP ${ancDeny.status}`);
    const calDeny = await api(actors.giamthi.jwt, "POST", "/v1/grading/auto-calibrate", { vault_id: vaultId, question_id: essayQid });
    expect(calDeny.status === 403, "RBAC_PROCTOR_BLOCK_CALIBRATE", "Chan dung 403 FORBIDDEN_AUTO_CALIBRATE", `HTTP ${calDeny.status}`);
    const recDeny = await api(actors.giamthi.jwt, "POST", "/v1/grading/reconcile", { vault_id: vaultId });
    expect(recDeny.status === 403, "RBAC_PROCTOR_BLOCK_RECONCILE", "Chan dung 403 FORBIDDEN_RECONCILE", `HTTP ${recDeny.status}`);
  }

  // GVBM cham duyet lan luot 3 bai tu luan -> kiem tra FINALIZED & cong tong diem
  for (const s of submittedList) {
    const rev = await api(actors.gvbm?.jwt || adminJwt, "POST", `/v1/grading/reviews/${encodeURIComponent(s.phach_id)}`, {
      question_id: essayQid,
      override_score: s.overrideScore,
      note: "Cham duyet dien tap P3"
    });
    const subAfter = rev.json?.submission || {};
    const expectedTotal = Number((s.obj_score + s.overrideScore).toFixed(2));
    expect(
      rev.status === 200 && rev.json?.job?.route_state === "HUMAN_APPROVED" && subAfter.grading_state === "FINALIZED" && Number(subAfter.total_score) === expectedTotal,
      `REVIEW_FINALIZE_${s.sbd}`,
      `obj=${s.obj_score} + essay=${s.overrideScore} => total=${subAfter.total_score} | state=${subAfter.grading_state}`,
      `HTTP ${rev.status} | state=${subAfter.grading_state} | total=${subAfter.total_score} (expected ${expectedTotal}) | ${(rev.txt || "").slice(0, 140)}`
    );
  }

  // Auto-calibrate tu 3 bai da cham + Anchors + Reconcile
  if (essayQid) {
    const calOk = await api(actors.gvbm?.jwt || adminJwt, "POST", "/v1/grading/auto-calibrate", { vault_id: vaultId, question_id: essayQid });
    expect(
      calOk.status === 200 && Number(calOk.json?.calibrated_from) >= 3,
      "GRADING_AUTO_CALIBRATE",
      `Hoc hieu chuan thanh cong tu ${calOk.json?.calibrated_from} bai da cham`,
      `HTTP ${calOk.status} - ${(calOk.txt || "").slice(0, 150)}`
    );

    const ancOk = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/grading/anchors", {
      vault_id: vaultId,
      question_id: essayQid,
      anchors: [{ sample_answer_text: "Bai mau chuan 1 diem", teacher_score: 1.0, max_score: 1.0, teacher_note: "Neo mau TTCM" }]
    });
    expect(ancOk.status === 201, "GRADING_ANCHORS_SAVE", `Luu neo cham mau thanh cong (count=${ancOk.json?.count})`, `HTTP ${ancOk.status}`);

    const recOk = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/grading/reconcile", { vault_id: vaultId });
    expect(recOk.status === 200, "GRADING_RECONCILE", `Doi soat thanh cong (${(recOk.txt || "").slice(0, 100)})`, `HTTP ${recOk.status}`);
  }

  // Xuat cot diem dan thang VnEdu (dau phay thap phan) sau khi FINALIZED
  const col8B = await api(adminJwt, "GET", `/v1/interop/grades/column?vault_id=${encodeURIComponent(vaultId)}&class_id=8B&profile=vnedu&decimal=comma`);
  const rows8B = col8B.json?.rows || [];
  const allFinal8B = rows8B.length >= 2 && rows8B.every(r => r.status === "FINALIZED");
  expect(
    col8B.status === 200 && allFinal8B,
    "INTEROP_GRADES_COLUMN_8B",
    `Lop 8B (${rows8B.length} HS): [${rows8B.map(r => `${r.sbd}=${r.score}(${r.status})`).join(", ")}]`,
    `HTTP ${col8B.status} - ${(col8B.txt || "").slice(0, 160)}`
  );

  // -------------------------------------------------------------------------
  // 5. CHIEN DICH GVCN (ATTACH) & PHAN TICH LOP CHU NHIEM
  // -------------------------------------------------------------------------
  console.log("\n--- 5. CHIEN DICH GVCN (ATTACH) & PHAN TICH LOP CHU NHIEM ---");
  const camp = await api(actors.gvbm?.jwt || adminJwt, "POST", "/v1/homeroom/campaigns", {
    class_id: "8B",
    title: `[DIEN TAP P3] Chien dich 8B (${runTag})`,
    slots: []
  });
  if (camp.status === 201 && camp.json?.campaign_id) {
    const att = await api(actors.gvbm?.jwt || adminJwt, "POST", `/v1/homeroom/campaigns/${camp.json.campaign_id}/attach`, {
      vault_id: vaultId,
      subject_code: "TOAN",
      mode: "GVBM_ATTACHED"
    });
    expect(
      att.status === 200 && Array.isArray(att.json?.slots) && att.json.slots.length === 1,
      "HOMEROOM_CAMPAIGN_ATTACH",
      `Gan ket de Toan vao chien dich 8B thanh cong (slots=${att.json?.slots?.length})`,
      `HTTP ${att.status} - ${(att.txt || "").slice(0, 140)}`
    );
  } else {
    fail("HOMEROOM_CAMPAIGN_CREATE_P3", `HTTP ${camp.status}`);
  }

  const hrAn = await api(actors.gvbm?.jwt || adminJwt, "GET", "/v1/analytics/homeroom/8B");
  const hrLeakedStem = /stem_html|options_json/i.test(hrAn.txt || "");
  expect(
    hrAn.status === 200 && Number(hrAn.json?.submission_count) > 0 && !hrLeakedStem,
    "ANALYTICS_HOMEROOM_8B",
    `Thong ke lop 8B: ${hrAn.json?.submission_count} bai nop | ${(hrAn.json?.knowledge_units || []).length} don vi kien thuc | 0 byte noi dung de`,
    `HTTP ${hrAn.status} | leaked=${hrLeakedStem}`
  );

  // -------------------------------------------------------------------------
  // 6. RELAY SYNC SUBMISSIONS (CHONG GIA MAO BIEN LAI & DONG BO HOP LE)
  // -------------------------------------------------------------------------
  console.log("\n--- 6. RELAY SYNC SUBMISSIONS (CHONG GIA MAO SHA-256 & DONG BO NGOAI TUYEN) ---");
  const offlinePayload = {
    session_id: crypto.randomUUID(),
    vault_id: vaultId,
    shift_no: 1,
    exam_code: sampleExamCode || "101",
    student_sbd: "OFF8B9001",
    class_id: "8B",
    answers: {},
    submitted_at: new Date().toISOString()
  };
  const validReceipt = sha256Hex(canonicalJson(offlinePayload));

  if (actors.gvbm) {
    const syncDeny = await api(actors.gvbm.jwt, "POST", "/v1/relay/sync-submissions", {
      records: [{ payload: offlinePayload, relay_receipt_sha256: validReceipt }]
    });
    expect(syncDeny.status === 403, "RBAC_GVBM_BLOCK_RELAY_SYNC", "Chan dung 403 FORBIDDEN_RELAY_SYNC", `HTTP ${syncDeny.status}`);
  }

  const syncTampered = await api(actors.giamthi?.jwt || adminJwt, "POST", "/v1/relay/sync-submissions", {
    records: [{ payload: offlinePayload, relay_receipt_sha256: "0000000000000000000000000000000000000000000000000000000000000000" }]
  });
  expect(
    syncTampered.status === 400 && syncTampered.json?.error === "RELAY_RECEIPT_TAMPERED",
    "RELAY_BLOCK_TAMPERED_RECEIPT",
    "Chan dung 400 RELAY_RECEIPT_TAMPERED khi bien lai bi sua",
    `HTTP ${syncTampered.status} - ${(syncTampered.txt || "").slice(0, 140)}`
  );

  const syncOk = await api(actors.giamthi?.jwt || adminJwt, "POST", "/v1/relay/sync-submissions", {
    records: [{ payload: offlinePayload, relay_receipt_sha256: validReceipt }]
  });
  expect(
    syncOk.status === 200 && syncOk.json?.ok === true,
    "RELAY_SYNC_VALID_SUBMISSION",
    `Dong bo bai thi ngoai tuyen thanh cong (HTTP 200 | OFF8B9001)`,
    `HTTP ${syncOk.status} - ${(syncOk.txt || "").slice(0, 160)}`
  );

  // -------------------------------------------------------------------------
  // 7. KIEM TRA 12 TRANG WEB LIVE TREN FIREBASE HOSTING
  // -------------------------------------------------------------------------
  console.log("\n--- 7. KIEM TRA 12 TRANG WEB LIVE TREN HOSTING ---");
  const webPages = [
    "/index.html", "/index-v2.html", "/exam-v7.html", "/tai-app.html",
    "/portal/index.html", "/portal/quantri.html", "/portal/nganhang.html",
    "/portal/giamthi.html", "/portal/hoidong.html", "/portal/baocao.html",
    "/portal/kiemtranhanh.html", "/portal/trungtam-v7.html"
  ];
  let webOkCnt = 0;
  const webFails = [];
  await Promise.all(webPages.map(async pg => {
    try {
      const r = await fetch(`${SITE_URL}${pg}`, { signal: AbortSignal.timeout(20000) });
      const html = await r.text();
      if (r.status === 200 && /<html/i.test(html) && html.length > 500) webOkCnt++;
      else webFails.push(`${pg}(HTTP ${r.status}, len=${html.length})`);
    } catch (e) {
      webFails.push(`${pg}(${e.message})`);
    }
  }));
  expect(
    webFails.length === 0,
    "HOSTING_ALL_12_PAGES",
    `Ca ${webOkCnt}/${webPages.length} trang web tren ${SITE_URL} phan hoi HTTP 200 hop le`,
    `Loi: ${webFails.join(", ")}`
  );

} catch (err) {
  if (err && err.message && !err.message.startsWith("STOP_")) {
    fail("UNEXPECTED_ERROR", err.message);
  }
} finally {
  console.log("\n--- 8. TU DONG XOA SACH 3 TAI KHOAN DIEN TAP GIAI DOAN 3 ---");
  for (const u of createdTempUsers) {
    if (adminIdToken) {
      await rtdbReq("DELETE", `mobile_users/${u.uid}`, adminIdToken);
    }
    const delAuth = await fbAuth("delete", { idToken: u.idToken });
    if (delAuth.ok) pass(`CLEAN_USER_${u.key.toUpperCase()}`, `Da xoa sach ${u.email} (Auth + RTDB)`);
    else warn(`CLEAN_USER_${u.key.toUpperCase()}`, `Xoa Auth HTTP ${delAuth.status}`);
  }

  console.log(`\n================ TONG KET GIAI DOAN 3 (${runTag}): ${stats.pass} PASS | ${stats.warn} WARN | ${stats.fail} FAIL ================`);
  if (stats.fail > 0) process.exit(1);
}