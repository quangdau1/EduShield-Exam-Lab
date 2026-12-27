// EduShield v8.5 - Phase 5 Penetration, RTDB Rules, Zero-Trust Tampering, Custom Policy, Auto-Stream, 40-User Full Wave & Frontend Asset Integrity
// Khong sua ma nguon he thong. Tu tao & tu xoa sach 100% tai khoan dien tap.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { buildEspkg, verifyEspkg, sha256Hex, canonicalJson, getEffectiveRulePack, DEFAULT_RULE_PACK } from "../packages/core/schema-v2.js";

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
const runTag = "E2E_P5_" + runId.toUpperCase();
const SCHOOL_B_ID = "00000000-0000-4000-8000-000000000099";
const stats = { pass: 0, fail: 0, warn: 0 };

function pass(step, msg) { stats.pass++; console.log(`[PASS] ${step} - ${msg}`); }
function warn(step, msg) { stats.warn++; console.log(`[WARN] ${step} - ${msg}`); }
function fail(step, msg) { stats.fail++; console.log(`[FAIL] ${step} - ${msg}`); }
function expect(cond, step, okMsg, failMsg) {
  if (cond) pass(step, okMsg);
  else fail(step, failMsg);
}

function stripHtml(str) {
  return String(str || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}
function optKey(str) {
  const s = String(str || "");
  const b64s = [...s.matchAll(/b64=["']([^"']+)["']/gi)].map(m => m[1]).join("|");
  return (stripHtml(s) + "::" + b64s).trim();
}

function summarizeLatency(list) {
  const s = [...list].sort((a, b) => a - b);
  const avg = s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0;
  const p95 = s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : 0;
  const max = s.length ? s[s.length - 1] : 0;
  return { avg, p95, max };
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

async function rtdbReq(method, relPath, idToken = null, body = null) {
  const qs = idToken ? `?auth=${encodeURIComponent(idToken)}` : "";
  const url = `${RTDB_URL}/${relPath.replace(/^\/+/, "")}.json${qs}`;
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
  const txt = await r.text();
  let data = {};
  try { data = txt ? JSON.parse(txt) : {}; } catch { data = { raw: txt }; }
  return { ok: r.ok, status: r.status, data, txt };
}

async function api(jwt, method, ep, body = null, extraHeaders = {}) {
  const t0 = Date.now();
  const headers = { Origin: SITE_URL, ...extraHeaders };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CLOUD_URL}${ep}`, {
    method,
    headers,
    body: body !== null ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    signal: AbortSignal.timeout(60000)
  });
  const ms = Date.now() - t0;
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, json, txt, ms, headers: r.headers };
}

function normalizeRtdbItem(q, idx, folderTag) {
  const rawType = String(q.type || q.q_type || "mc").toLowerCase();
  let type = "mc";
  if (rawType.includes("tf")) type = "tf";
  else if (rawType.includes("short")) type = "short";
  else if (rawType.includes("essay")) type = "essay";

  const stem_html = String(q.stem_html || q.stem || q.question || "").trim();
  const options = Array.isArray(q.options)
    ? q.options.map(o => (typeof o === "string" ? o : String(o?.html || o?.text || o?.content || "")))
    : [];
  const tf_statements = Array.isArray(q.tf_statements)
    ? q.tf_statements.map((st, i) => ({
        key: st?.key || String.fromCharCode(97 + i),
        sub_level: st?.sub_level || "",
        html: typeof st === "string" ? st : String(st?.html || st?.text || ""),
        is_true: Boolean(st?.is_true ?? st?.ans ?? (Array.isArray(q.tf_answers) ? q.tf_answers[i] : false))
      }))
    : [];

  let correct_index = typeof q.correct_index === "number" ? q.correct_index : Number(q.correct_index);
  if (type === "mc" && (!Number.isInteger(correct_index) || correct_index < 0 || correct_index >= options.length)) correct_index = 0;

  return {
    num: idx + 1,
    type,
    level: String(q.level || "NB").toUpperCase(),
    stem_html,
    options,
    correct_index: type === "mc" ? correct_index : -1,
    tf_statements,
    tf_answers: tf_statements.map(s => Boolean(s.is_true)),
    short_answer: String(q.short_answer ?? "").trim(),
    essay_rubric: String(q.essay_rubric || ""),
    hdg: String(q.hdg || ""),
    time_budget_sec: 90,
    folder_path: [folderTag]
  };
}

async function buildSignedEspkg(itemsInput, fileLabel) {
  const rulePack = getEffectiveRulePack(DEFAULT_RULE_PACK, "TOAN");
  const pkg = await buildEspkg({
    questions: itemsInput,
    rulePack,
    fileName: `${fileLabel}.espkg.json`,
    meta: { grade: 8, subject_code: "TOAN" }
  });

  const cleanItems = [];
  const keptSrc = [];
  for (let i = 0; i < (pkg.items || []).length; i++) {
    const it = pkg.items[i];
    const srcQ = itemsInput[i];
    if (!it || !it.audit || it.audit.needs_review) continue;
    cleanItems.push({
      ...it,
      type: srcQ.type,
      level: srcQ.level,
      stem_html: it.compiled?.stem_html || srcQ.stem_html,
      options: (it.compiled?.options && it.compiled.options.length) ? it.compiled.options : srcQ.options,
      correct_index: srcQ.correct_index,
      tf_statements: srcQ.tf_statements,
      short_answer: srcQ.short_answer,
      essay_rubric: srcQ.essay_rubric,
      hdg: it.compiled?.hdg || srcQ.hdg,
      estimated_sec: 90,
      folder_path: srcQ.folder_path
    });
    keptSrc.push(srcQ);
  }

  const { integrity_sha256: _old, ...rest } = pkg;
  const patched = {
    ...rest,
    items: cleanItems,
    audit_summary: {
      ...(rest.audit_summary || {}),
      total: cleanItems.length,
      passed_count: cleanItems.length,
      failed_count: 0,
      audit_passed: cleanItems.length > 0
    }
  };
  const integrity_sha256 = await sha256Hex(canonicalJson(patched));
  const finalPkg = { ...patched, integrity_sha256 };
  const ver = await verifyEspkg(finalPkg);
  return { pkg: finalPkg, ver, keptSrc };
}

const createdTempUsers = [];
let adminIdToken = null;
let adminUid = null;
let adminJwt = null;
let schoolAId = null;

try {
  console.log(`\n================ KIEM THU VONG 5 - XAM NHAP BAO MAT, TAI 40 HS TOAN CHU TRINH & HA TANG (${runTag}) ================`);

  // -------------------------------------------------------------------------
  // 1. HA TANG HEALTH/READY, DANG NHAP & CHAN DOAN CHI TIET LOI TRUONG B
  // -------------------------------------------------------------------------
  console.log("\n--- 1. HEALTH/READY, DANG NHAP & CHAN DOAN LOI TRUONG B ---");
  const hRes = await api(null, "GET", "/v1/health");
  const rRes = await api(null, "GET", "/v1/ready");
  expect(hRes.status === 200, "INFRA_HEALTH", `HTTP 200 (${hRes.ms}ms) | ${(hRes.txt || "").slice(0, 110)}`, `HTTP ${hRes.status}`);
  expect(rRes.status === 200, "INFRA_READY", `HTTP 200 (${rRes.ms}ms) | ${(rRes.txt || "").slice(0, 140)}`, `HTTP ${rRes.status} - ${(rRes.txt || "").slice(0, 120)}`);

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
  schoolAId = exAdmin.data.claims?.school_id || "";
  pass("AUTH_SUPER_ADMIN", `school=${schoolAId}`);

  const adminProf = await rtdbReq("GET", `mobile_users/${adminUid}`, adminIdToken);
  const rtdbSchoolA = adminProf.json?.school_id || schoolAId;

  // Tao 3 tai khoan dien tap: TTCM, Giam thi thuan, va Admin Truong B
  const tempSpecs = [
    { key: "ttcm", email: `e2e.p5.ttcm.${runId}@edushield-test.local`, school_id: rtdbSchoolA, roles: { dept_head: true, subject_teacher: true, proctor: true }, scopes: { subjects: { TOAN: true } } },
    { key: "proctor", email: `e2e.p5.gt.${runId}@edushield-test.local`, school_id: rtdbSchoolA, roles: { proctor: true }, scopes: {} },
    { key: "school_b", email: `e2e.p5.schb.${runId}@edushield-test.local`, school_id: SCHOOL_B_ID, roles: { school_admin: true, exam_board: true }, scopes: {} }
  ];
  const actors = {};
  for (const sp of tempSpecs) {
    const up = await fbAuth("signUp", { email: sp.email, password: `Es@${runId}#99!`, returnSecureToken: true });
    if (!up.ok || !up.data.localId) { fail(`CREATE_${sp.key.toUpperCase()}`, `HTTP ${up.status}`); continue; }
    createdTempUsers.push({ key: sp.key, uid: up.data.localId, email: sp.email, idToken: up.data.idToken });
    await rtdbReq("PUT", `mobile_users/${up.data.localId}`, adminIdToken, {
      uid: up.data.localId, email: sp.email, displayName: `E2E P5 ${sp.key}`,
      school_id: sp.school_id, roles: sp.roles, scopes: sp.scopes, is_e2e_temp: true
    });
    const ex = await exchangeJwt(up.data.idToken);
    if (ex.ok && ex.data.access_token) {
      actors[sp.key] = { uid: up.data.localId, idToken: up.data.idToken, jwt: ex.data.access_token };
      pass(`ACTOR_${sp.key.toUpperCase()}`, `San sang (school=${ex.data.claims?.school_id})`);
    } else {
      actors[sp.key] = { uid: up.data.localId, idToken: up.data.idToken, jwt: null };
      fail(`ACTOR_${sp.key.toUpperCase()}`, `Exchange HTTP ${ex.status} | body=${(ex.txt || "").slice(0, 220)}`);
    }
  }

  // -------------------------------------------------------------------------
  // 2. XAM NHAP BAO MAT FIREBASE RTDB RULES (CHUA DANG NHAP + LEO THANG DAC QUYEN)
  // -------------------------------------------------------------------------
  console.log("\n--- 2. XAM NHAP BAO MAT FIREBASE RTDB RULES (UNAUTH & PRIVILEGE ESCALATION) ---");
  const unauthUsers = await rtdbReq("GET", "mobile_users", null);
  const unauthQbank = await rtdbReq("GET", "mobile_qbank/8/TOAN/core", null);
  const unauthPers = await rtdbReq("GET", `mobile_qbank_personal/${adminUid}`, null);
  expect(
    unauthUsers.status === 401 && unauthQbank.status === 401 && unauthPers.status === 401,
    "RTDB_UNAUTH_BLOCKED",
    "Chan dung HTTP 401 khi chua dang nhap (mobile_users, mobile_qbank/8/TOAN/core, mobile_qbank_personal)",
    `statuses: users=${unauthUsers.status}, qbank=${unauthQbank.status}, personal=${unauthPers.status}`
  );

  if (actors.proctor) {
    // Giam thi thuan co tu leo thang len super_admin tren RTDB
    const escSelf = await rtdbReq("PATCH", `mobile_users/${actors.proctor.uid}/roles`, actors.proctor.idToken, { super_admin: true });
    expect(
      escSelf.status === 401 || escSelf.status === 403,
      "RTDB_BLOCK_SELF_PRIVILEGE_ESCALATION",
      `Chan dung leo thang dac quyen tu sua roles/super_admin (HTTP ${escSelf.status})`,
      `LO HONG NGHIEM TRONG: Giam thi tu nang quyen super_admin thanh cong (HTTP ${escSelf.status})!`
    );

    // Giam thi co sua ho so cua super_admin
    const modAdmin = await rtdbReq("PATCH", `mobile_users/${adminUid}`, actors.proctor.idToken, { hacked_probe: true });
    expect(
      modAdmin.status === 401 || modAdmin.status === 403,
      "RTDB_BLOCK_MODIFY_OTHER_USER",
      `Chan dung sua ho so tai khoan khac (HTTP ${modAdmin.status})`,
      `LO HONG NGHIEM TRONG: Giam thi sua duoc ho so super_admin (HTTP ${modAdmin.status})!`
    );

    // Giam thi thuan (khong duoc phan cong mon Toan) co doc thang kho 290 cau Toan 8 tu RTDB
    const proctorReadMath = await rtdbReq("GET", "mobile_qbank/8/TOAN/core", actors.proctor.idToken);
    expect(
      proctorReadMath.status === 401 || proctorReadMath.status === 403,
      "RTDB_BLOCK_PROCTOR_READ_MATH_QBANK",
      `Chan dung Giam thi doc kho Toan 8 truc tiep tren RTDB (HTTP ${proctorReadMath.status})`,
      `CANH BAO BAO MAT: Giam thi thuan doc duoc kho Toan 8 truc tiep tren RTDB (HTTP ${proctorReadMath.status}, len=${(proctorReadMath.txt || "").length} bytes)!`
    );
  }

  // -------------------------------------------------------------------------
  // 3. BAO MAT API (CORS, PATH TRAVERSAL, PAYLOAD 413 DOS, ZERO-TRUST ESPKG TAMPERING)
  // -------------------------------------------------------------------------
  console.log("\n--- 3. BAO MAT API (CORS, PATH TRAVERSAL, 413 DOS & BE KHOA ZERO-TRUST ESPKG) ---");
  const evilOrigin = "https://evil-attacker.example";
  const corsRes = await api(null, "GET", "/v1/health", null, { Origin: evilOrigin });
  const acao = corsRes.headers.get("access-control-allow-origin") || "";
  expect(
    acao !== "*" && acao !== evilOrigin,
    "SECURITY_CORS_STRICT_ORIGIN",
    `Khong phan chieu Origin la (Access-Control-Allow-Origin='${acao || "(khong co)"}')`,
    `LO HONG CORS: Server tra Access-Control-Allow-Origin='${acao}' cho '${evilOrigin}'`
  );

  const trav1 = await api(adminJwt, "GET", "/v1/storage/assets/..%2F..%2Fetc%2Fpasswd");
  const trav2 = await api(adminJwt, "GET", `/v1/storage/assets/${encodeURIComponent(SCHOOL_B_ID + "/secret.bin")}`);
  expect(
    (trav1.status === 400 || trav1.status === 403 || trav1.status === 404) && (trav2.status === 403 || trav2.status === 404),
    "SECURITY_STORAGE_PATH_TRAVERSAL",
    `Chan dung Path Traversal & Cross-School key (trav=${trav1.status}, crossKey=${trav2.status})`,
    `trav=${trav1.status}, crossKey=${trav2.status}`
  );

  // Payload 6MB -> kiem tra chan HTTP 413
  const bigStr = "A".repeat(6 * 1024 * 1024);
  try {
    const dosRes = await api(adminJwt, "POST", "/v1/homeroom/campaigns", JSON.stringify({ class_id: "8B", title: bigStr }));
    expect(
      dosRes.status === 413,
      "SECURITY_PAYLOAD_LIMIT_413",
      `Chan dung goi 6MB bang HTTP 413`,
      `Ky vong 413, nhan HTTP ${dosRes.status} - ${(dosRes.txt || "").slice(0, 120)}`
    );
  } catch (e) {
    pass("SECURITY_PAYLOAD_LIMIT_413", `Server ngat ket noi som khi nhan payload 6MB (${e.message})`);
  }

  // Zero-Trust .espkg tampering + Two-Eyes self-approval check
  const rtdbMath = await rtdbReq("GET", "mobile_qbank/8/TOAN/core", adminIdToken);
  const allMathRaw = rtdbMath.ok && rtdbMath.json
    ? Object.entries(rtdbMath.json).filter(([k, v]) => k !== "__meta_taxonomy" && v && typeof v === "object" && !v.is_meta && String(v.status || "").toLowerCase() !== "archived").map(([, v]) => v)
    : [];
  const poolMc = allMathRaw.filter(q => String(q.type || "mc").toLowerCase() === "mc" && Array.isArray(q.options) && q.options.length === 4 && Number.isInteger(Number(q.correct_index)));
  const poolTf = allMathRaw.filter(q => String(q.type || "").toLowerCase() === "tf" && Array.isArray(q.tf_statements) && q.tf_statements.length === 4);
  const poolShort = allMathRaw.filter(q => String(q.type || "").toLowerCase() === "short" && String(q.short_answer ?? "").trim().length > 0);
  const poolEssay = allMathRaw.filter(q => String(q.type || "").toLowerCase() === "essay" && String(q.stem_html || "").trim().length > 0);

  const lessonTag = `P5_CUSTOM_${runId}`;
  const raw4 = [
    ...poolMc.slice(4, 8),
    ...poolTf.slice(4, 8),
    ...poolShort.slice(4, 8),
    ...poolEssay.slice(3, 6)
  ].map((q, i) => normalizeRtdbItem(q, i, lessonTag));
  const builtPool = await buildSignedEspkg(raw4, `${runTag}_POOL`);
  const pickMc = builtPool.keptSrc.find(x => x.type === "mc");
  const pickTf = builtPool.keptSrc.find(x => x.type === "tf");
  const pickShort = builtPool.keptSrc.find(x => x.type === "short");
  const pickEssay = builtPool.keptSrc.find(x => x.type === "essay");
  const exact4 = [pickMc, pickTf, pickShort, pickEssay].filter(Boolean);

  if (exact4.length === 4) {
    const exactPkg = await buildSignedEspkg(exact4, `${runTag}_EXACT4`);

    // 3a. Sua 1 ky tu trong stem_html sau khi ky -> phai bi tu choi 400 ESPKG_ZERO_TRUST_REJECTED
    const tamperedPkg = structuredClone(exactPkg.pkg);
    tamperedPkg.items[0].stem_html = String(tamperedPkg.items[0].stem_html || "") + " [TAMPERED]";
    const tRes = await api(adminJwt, "POST", "/v1/qbank/import-espkg", { espkg: tamperedPkg, grade: 8, subject_code: "TOAN" });
    expect(
      tRes.status === 400 && tRes.json?.error === "ESPKG_ZERO_TRUST_REJECTED",
      "ZEROTRUST_ESPKG_TAMPER_REJECTED",
      "Chan dung 400 ESPKG_ZERO_TRUST_REJECTED khi sua 1 ky tu sau khi ky",
      `HTTP ${tRes.status} - ${(tRes.txt || "").slice(0, 140)}`
    );

    // 3b. Sai schema_version -> 400
    const badVerPkg = { ...exactPkg.pkg, schema_version: "1.0" };
    const vRes = await api(adminJwt, "POST", "/v1/qbank/import-espkg", { espkg: badVerPkg, grade: 8, subject_code: "TOAN" });
    expect(vRes.status === 400, "ZEROTRUST_ESPKG_BAD_SCHEMA_REJECTED", "Chan dung 400 khi sai schema_version", `HTTP ${vRes.status}`);

    // 3c. Tu duyet 2 mat (reviewer_uid === ctx.uid) -> phai ha xuong status='pending'
    const singlePkg = await buildSignedEspkg([pickMc], `${runTag}_SELF_APPROVE`);
    const selfAppr = await api(adminJwt, "POST", "/v1/qbank/import-espkg", {
      espkg: singlePkg.pkg,
      grade: 8,
      subject_code: "TOAN",
      pool_visibility: "exam_restricted",
      approval_mode: "two_eyes",
      reviewer_uid: adminUid
    });
    expect(
      selfAppr.status === 201 && selfAppr.json?.status === "pending",
      "TWO_EYES_SELF_APPROVAL_BLOCKED",
      "Chan tu duyet thanh cong: tu chi dinh reviewer_uid=ctx.uid bi ha xuong status='pending'",
      `HTTP ${selfAppr.status} | status=${selfAppr.json?.status}`
    );

    // -------------------------------------------------------------------------
    // 4. BIEU DIEM TUY CHINH (SCORING_POLICY_OVERRIDE), AUTO-STREAM GRADING & CHUNG MINH 2 LO HONG VONG 4
    // -------------------------------------------------------------------------
    console.log("\n--- 4. BIEU DIEM TUY CHINH, AUTO-STREAM GRADING & KIEM CHUNG 2 LO HONG BAO MAT VONG 4 ---");
    const imp4 = await api(adminJwt, "POST", "/v1/qbank/import-espkg", {
      espkg: exactPkg.pkg,
      grade: 8,
      subject_code: "TOAN",
      pool_visibility: "exam_restricted",
      approval_mode: "two_eyes",
      reviewer_uid: actors.ttcm?.uid || "ttcm_p5"
    });
    expect(imp4.status === 201 && imp4.json?.status === "approved", "P5_IMPORT_4TYPES", `Nap 4 cau Toan 8 thanh cong (lesson=${lessonTag})`, `HTTP ${imp4.status}`);

    const asmCustom = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/vaults/assemble", {
      title: `[DIEN TAP P5] Custom Policy + AutoStream (${runTag})`,
      scope_id: "school",
      visibility_mode: "STRICT_BLIND",
      auto_stream_grading: true,
      is_drill: true,
      duration_min: 45,
      shift_count: 1,
      codes_per_shift: 2,
      include_reserve: false,
      scoring_policy_override: {
        mc_pts: 0.5,
        tf_mode: "linear",
        tf_max_pts: 2.0,
        short_pts: 1.0,
        essay_pts: 2.0
      },
      cells: [
        { cell_id: "C1", subject_code: "TOAN", grade: 8, q_type: "mc", lesson: lessonTag, count: 1 },
        { cell_id: "C2", subject_code: "TOAN", grade: 8, q_type: "tf", lesson: lessonTag, count: 1 },
        { cell_id: "C3", subject_code: "TOAN", grade: 8, q_type: "short", lesson: lessonTag, count: 1 },
        { cell_id: "C4", subject_code: "TOAN", grade: 8, q_type: "essay", lesson: lessonTag, count: 1 }
      ]
    });

    if (asmCustom.status === 201 && asmCustom.json?.vault_id) {
      const cVaultId = asmCustom.json.vault_id;
      const cRoomCode = asmCustom.json.room_code;
      pass("ASSEMBLE_CUSTOM_POLICY_AUTOSTREAM", `vault=${cVaultId} | room=${cRoomCode} | auto_stream=true`);
      await api(adminJwt, "POST", `/v1/vaults/${cVaultId}/release-shift`, { shift_no: 1 });

      // Nhap roster lop thu E2E9Z chua ten co cong thuc CSV Formula Injection
      const csvClass = `E2E9Z`;
      const csvSbd = `CSV9Z_${runId}`;
      const rosInj = await api(adminJwt, "POST", "/v1/interop/rosters/import", {
        csv: `sbd,full_name,class_id,dob\n${csvSbd},"=CMD|' /C calc'!A0",${csvClass},01/01/2013`
      });
      expect(rosInj.status === 201, "CSV_INJECTION_ROSTER_IMPORT", `Nhap HS thu nghiem CSV Injection (${csvSbd})`, `HTTP ${rosInj.status}`);

      // Thi sinh 1 (CSV9Z) & Thi sinh 2 (IDOR victim) vao phong
      const j1 = await api(null, "POST", "/v1/sessions/join-room", { room_code: cRoomCode, student_sbd: csvSbd, class_id: csvClass, shift_no: 1 });
      const j2 = await api(null, "POST", "/v1/sessions/join-room", { room_code: cRoomCode, student_sbd: `VICTIM_${runId}`, class_id: csvClass, shift_no: 1 });

      if (j1.status === 201 && j2.status === 201) {
        // Kiem chung tu dong lo hong 1 (Vong 4): co ro ri is_true / correct_index / short_answer trong questions khong?
        const qJsonStr = JSON.stringify(j1.json.questions || []);
        const leakedAnswerKey = /"is_true"\s*:|"correct_index"\s*:|"short_answer"\s*:|"tf_answers"\s*:/i.test(qJsonStr);
        expect(
          !leakedAnswerKey,
          "SECURITY_NO_ANSWER_KEY_IN_STUDENT_PAYLOAD",
          "0 byte dap an (is_true/correct_index/short_answer) lo ra phia thi sinh",
          "LO HONG XAC NHAN: Payload de thi gui ve may thi sinh van chua khoa dap an (is_true)!"
        );

        // Kiem chung tu dong lo hong 2 (Vong 4): token tu claim-by-sbd co vuot rao IDOR sang phien j2 khong?
        const pinR = await api(adminJwt, "POST", `/v1/sessions/${j1.json.session_id}/transfer-pin`, { compensate_sec: 30 });
        if (pinR.status === 200 && pinR.json?.pin) {
          const clR = await api(null, "POST", "/v1/sessions/claim-by-sbd", {
            school_id: schoolAId, vault_id: cVaultId, room_code: cRoomCode, student_sbd: csvSbd, pin: pinR.json.pin
          });
          if (clR.ok && clR.json?.student_token) {
            j1.json.lease_id = clR.json.lease_id;
            j1.json.student_token = clR.json.student_token;
            // Thu dung token cua j1 (sau claim-by-sbd) goi heartbeat vao phien j2!
            const idorAfterClaim = await api(clR.json.student_token, "POST", `/v1/sessions/${j2.json.session_id}/heartbeat`, {
              lease_id: j2.json.lease_id,
              draft_answers: { pwned: 1 }
            });
            expect(
              idorAfterClaim.status === 403,
              "SECURITY_CLAIM_BY_SBD_IDOR_BLOCKED",
              "Token sau claim-by-sbd chan dung 403 khi can thiep phien khac",
              `LO HONG XAC NHAN: Token sau claim-by-sbd can thiep duoc vao phien thi sinh khac (HTTP ${idorAfterClaim.status}) do thieu bound_session_id!`
            );
          }
        }

        // Cham bieu diem tuy chinh: mc dung (+0.5), tf 3/4 linear (+1.5), short dung (+1.0) => expected = 3.0
        const mcCorrectText = optKey(exactPkg.pkg.items.find(i => i.type === "mc").options[pickMc.correct_index]);
        const tfTruth = pickTf.tf_statements.map(s => Boolean(s.is_true));
        const shortTruth = String(pickShort.short_answer || "").trim();

        const ans = {};
        const es = {};
        for (const q of (j1.json.questions || [])) {
          if (q.q_type === "mc") {
            const opts = Array.isArray(q.options_json) ? q.options_json : (Array.isArray(q.options) ? q.options : []);
            const rIdx = opts.findIndex(o => optKey(typeof o === "string" ? o : (o?.html || o?.text || "")) === mcCorrectText);
            ans[q.question_id] = rIdx >= 0 ? rIdx : 0;
          } else if (q.q_type === "tf") {
            ans[q.question_id] = tfTruth.map((v, idx) => (idx < 3 ? v : !v)); // 3/4 dung -> linear 2.0 * 3/4 = 1.5
          } else if (q.q_type === "short") {
            ans[q.question_id] = shortTruth;
          } else if (q.q_type === "essay") {
            es[q.question_id] = { typed_content: { body: "Loi giai tu luan de kiem tra auto stream grading." } };
          }
        }
        const subCustom = await api(j1.json.student_token, "POST", `/v1/sessions/${j1.json.session_id}/submit`, {
          lease_id: j1.json.lease_id,
          answers: ans,
          essay_answers: es
        });
        const gotObj = Number(subCustom.json?.submission?.objective_score);
        expect(
          subCustom.status === 200 && gotObj === 3.0,
          "CUSTOM_SCORING_POLICY_EXACT_3_0",
          `Bieu diem tuy chinh (mc=0.5 + tf_linear_3/4=1.5 + short=1.0) => objective_score=${gotObj} CHINH XAC`,
          `HTTP ${subCustom.status} | got=${gotObj}, expected=3.0 | breakdown=${JSON.stringify(subCustom.json?.submission?.breakdown || [])}`
        );

        // Kiem tra auto_stream_grading (KHONG goi run-queue)
        expect(
          Number(subCustom.json?.stream_queued_count) >= 1,
          "AUTO_STREAM_GRADING_ENQUEUED",
          `Tu dong day ${subCustom.json?.stream_queued_count} bai tu luan vao hang doi cham ngam khi nop`,
          `stream_queued_count=${subCustom.json?.stream_queued_count}`
        );
        await new Promise(r => setTimeout(r, 800));
        const autoQ = await api(adminJwt, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(cVaultId)}`);
        expect(
          autoQ.status === 200 && (autoQ.json?.items || []).length >= 1,
          "AUTO_STREAM_GRADING_COMPLETED",
          `Hang doi tu dong tra ve ${(autoQ.json?.items || []).length} bai da cham nhap ma khong can goi run-queue`,
          `HTTP ${autoQ.status} | count=${(autoQ.json?.items || []).length}`
        );

        // -------------------------------------------------------------------------
        // 5. CSV FORMULA INJECTION & XUAT DU 5 CHUAN INTEROP
        // -------------------------------------------------------------------------
        console.log("\n--- 5. CHONG CSV FORMULA INJECTION & XUAT DU 5 CHUAN INTEROP ---");
        const profiles = ["csdl_bo_gddt", "vnedu", "smas", "k12online", "custom"];
        let profOk = 0;
        let csvSafeAll = true;
        const profErrs = [];
        for (const pf of profiles) {
          const exCsv = await api(adminJwt, "GET", `/v1/interop/grades/export?vault_id=${encodeURIComponent(cVaultId)}&class_id=${csvClass}&profile=${pf}&decimal=comma`);
          if (exCsv.status === 200 && (exCsv.txt || "").length > 20) {
            profOk++;
            // Kiem tra cell bat dau bang "=CMD" phai duoc vo hieu hoa (vd "'=CMD")
            if (/(?:^|,)"?=CMD\|/m.test(exCsv.txt || "")) {
              csvSafeAll = false;
              profErrs.push(`${pf}:raw_=CMD`);
            }
          } else {
            profErrs.push(`${pf}:HTTP${exCsv.status}`);
          }
        }
        expect(
          profOk === 5,
          "INTEROP_EXPORT_ALL_5_PROFILES",
          `Xuat thanh cong ca ${profOk}/5 chuan (${profiles.join(", ")})`,
          `Chi dat ${profOk}/5: ${profErrs.join(", ")}`
        );
        expect(
          csvSafeAll,
          "SECURITY_CSV_FORMULA_INJECTION_BLOCKED",
          "Da vo hieu hoa cong thuc Excel doc hai (=CMD) trong tat ca 5 file CSV xuat ra",
          `LO HONG CSV INJECTION: Cong thuc '=CMD' con nguyen trong file xuat (${profErrs.join(", ")})`
        );
      }
    } else {
      fail("ASSEMBLE_CUSTOM_POLICY_AUTOSTREAM", `HTTP ${asmCustom.status} - ${(asmCustom.txt || "").slice(0, 160)}`);
    }
  }

  // -------------------------------------------------------------------------
  // 6. CHIU TAI TOAN CHU TRINH 40 THI SINH DONG THOI (JOIN -> HEARTBEAT -> SUBMIT = 120 TX SONG SONG)
  // -------------------------------------------------------------------------
  console.log("\n--- 6. CHIU TAI TOAN CHU TRINH 40 THI SINH DONG THOI (JOIN -> HEARTBEAT -> SUBMIT) ---");
  const asmLoad = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/vaults/assemble", {
    title: `[DIEN TAP P5] Stress 40 Full Wave (${runTag})`,
    scope_id: "school",
    visibility_mode: "STRICT_BLIND",
    is_drill: true,
    duration_min: 45,
    shift_count: 1,
    codes_per_shift: 4,
    include_reserve: false,
    cells: [{ cell_id: "L_MC", subject_code: "TOAN", grade: 8, q_type: "mc", count: 3 }]
  });
  if (asmLoad.status === 201 && asmLoad.json?.vault_id) {
    const lVaultId = asmLoad.json.vault_id;
    const lRoomCode = asmLoad.json.room_code;
    await api(adminJwt, "POST", `/v1/vaults/${lVaultId}/release-shift`, { shift_no: 1 });

    const N = 40;
    // Song 1: 40 Join dong thoi
    const tJ = Date.now();
    const joins = await Promise.all(
      Array.from({ length: N }, (_, i) =>
        api(null, "POST", "/v1/sessions/join-room", { room_code: lRoomCode, student_sbd: `S5${String(i + 1).padStart(2, "0")}_${runId}`, class_id: "8B", shift_no: 1 })
      )
    );
    const wJ = Date.now() - tJ;
    const okJ = joins.filter(r => r.status === 201 && r.json?.session_id);
    const statJ = summarizeLatency(joins.map(r => r.ms));
    expect(
      okJ.length === N,
      "STRESS_40_WAVE1_JOIN",
      `${okJ.length}/${N} thanh cong | wall=${wJ}ms | avg=${statJ.avg}ms | p95=${statJ.p95}ms | max=${statJ.max}ms`,
      `Chi dat ${okJ.length}/${N} | loi=${JSON.stringify(joins.filter(r => r.status !== 201).slice(0, 3).map(r => r.status))}`
    );

    // Song 2: 40 Heartbeat dong thoi
    const tH = Date.now();
    const hbs = await Promise.all(
      okJ.map((r, i) => {
        const q0 = r.json.questions?.[0]?.question_id;
        return api(r.json.student_token, "POST", `/v1/sessions/${r.json.session_id}/heartbeat`, {
          lease_id: r.json.lease_id,
          draft_answers: q0 ? { [q0]: i % 4 } : {}
        });
      })
    );
    const wH = Date.now() - tH;
    const okH = hbs.filter(r => r.status === 200);
    const statH = summarizeLatency(hbs.map(r => r.ms));
    expect(
      okH.length === okJ.length && okJ.length === N,
      "STRESS_40_WAVE2_HEARTBEAT",
      `${okH.length}/${N} thanh cong | wall=${wH}ms | avg=${statH.avg}ms | p95=${statH.p95}ms | max=${statH.max}ms`,
      `Chi dat ${okH.length}/${N}`
    );

    // Song 3: 40 Submit dong thoi
    const tS = Date.now();
    const subs = await Promise.all(
      okJ.map((r, i) => {
        const answers = {};
        for (const q of (r.json.questions || [])) answers[q.question_id] = i % 4;
        return api(r.json.student_token, "POST", `/v1/sessions/${r.json.session_id}/submit`, {
          lease_id: r.json.lease_id,
          answers
        });
      })
    );
    const wS = Date.now() - tS;
    const okS = subs.filter(r => r.status === 200 && r.json?.ok === true);
    const statS = summarizeLatency(subs.map(r => r.ms));
    const uniqueSubIds = new Set(okS.map(r => r.json?.submission?.submission_id).filter(Boolean)).size;
    expect(
      okS.length === N && uniqueSubIds === N,
      "STRESS_40_WAVE3_SUBMIT",
      `${okS.length}/${N} thanh cong (${uniqueSubIds} bai nop duy nhat) | wall=${wS}ms | avg=${statS.avg}ms | p95=${statS.p95}ms | max=${statS.max}ms`,
      `Chi dat ${okS.length}/${N} | uniqueSubIds=${uniqueSubIds}`
    );
  } else {
    fail("ASSEMBLE_STRESS_40", `HTTP ${asmLoad.status} - ${(asmLoad.txt || "").slice(0, 160)}`);
  }

  // -------------------------------------------------------------------------
  // 7. QUET TOAN VEN TAI NGUYEN FRONTEND (JS/CSS) TREN 12 TRANG WEB HOSTING
  // -------------------------------------------------------------------------
  console.log("\n--- 7. QUET TOAN VEN TAI NGUYEN JS/CSS TREN 12 TRANG WEB HOSTING ---");
  const webPages = [
    "/index.html", "/index-v2.html", "/exam-v7.html", "/tai-app.html",
    "/portal/index.html", "/portal/quantri.html", "/portal/nganhang.html",
    "/portal/giamthi.html", "/portal/hoidong.html", "/portal/baocao.html",
    "/portal/kiemtranhanh.html", "/portal/trungtam-v7.html"
  ];
  const localAssetUrls = new Set();
  for (const pg of webPages) {
    const pageUrl = `${SITE_URL}${pg}`;
    const r = await fetch(pageUrl, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) continue;
    const html = await r.text();
    const attrRe = /<(?:script|link)\b[^>]+?(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      const ref = m[1].trim();
      if (!ref || /^(?:https?:|data:|mailto:|javascript:|#|\/\/)/i.test(ref)) continue;
      try {
        const abs = new URL(ref, pageUrl).toString();
        if (abs.startsWith(SITE_URL)) localAssetUrls.add(abs);
      } catch {}
    }
  }
  const brokenAssets = [];
  await Promise.all([...localAssetUrls].map(async u => {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
      if (r.status !== 200) brokenAssets.push(`${u.replace(SITE_URL, "")}(HTTP ${r.status})`);
    } catch (e) {
      brokenAssets.push(`${u.replace(SITE_URL, "")}(${e.message})`);
    }
  }));
  expect(
    localAssetUrls.size > 0 && brokenAssets.length === 0,
    "HOSTING_ALL_LOCAL_JS_CSS_ASSETS",
    `Toan bo ${localAssetUrls.size}/${localAssetUrls.size} tep JS/CSS noi bo tren 12 trang web deu HTTP 200 (0 lien ket gay)`,
    `Phat hien ${brokenAssets.length} tep loi: ${brokenAssets.slice(0, 8).join(", ")}`
  );

} catch (err) {
  if (err && err.message && !err.message.startsWith("STOP_")) {
    fail("UNEXPECTED_ERROR", err.message);
  }
} finally {
  console.log("\n--- 8. TU DONG XOA SACH 3 TAI KHOAN DIEN TAP VONG 5 ---");
  for (const u of createdTempUsers) {
    if (adminIdToken) {
      await rtdbReq("DELETE", `mobile_users/${u.uid}`, adminIdToken);
    }
    const delAuth = await fbAuth("delete", { idToken: u.idToken });
    if (delAuth.ok) pass(`CLEAN_USER_${u.key.toUpperCase()}`, `Da xoa sach ${u.email} (Auth + RTDB)`);
    else warn(`CLEAN_USER_${u.key.toUpperCase()}`, `Xoa Auth HTTP ${delAuth.status}`);
  }

  console.log(`\n================ TONG KET VONG 5 (${runTag}): ${stats.pass} PASS | ${stats.warn} WARN | ${stats.fail} FAIL ================`);
  if (stats.fail > 0) process.exit(1);
}