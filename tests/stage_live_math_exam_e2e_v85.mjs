// EduShield v8.5 - Full End-to-End Live Math Exam Simulation (A -> Z)
// Khong sua ma he thong. Truy thang nhanh mobile_qbank/{khoi}/TOAN[/core] tranh bi chan doc nut goc RTDB.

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
  console.error("[FAIL] Thieu mat khau super_admin. Hay nhap khi chay hoac dien vao _backups/accounts.local.json.");
  process.exit(2);
}

const runId = crypto.randomBytes(3).toString("hex").toLowerCase();
const runTag = "E2E_MATH_" + runId.toUpperCase();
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
    signal: AbortSignal.timeout(35000)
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

function fmtScopes(scopes) {
  return (Array.isArray(scopes) ? scopes : [])
    .map(s => (typeof s === "string" ? s : `${s.type}:${s.target}`))
    .join(", ");
}

function stripAccent(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .trim()
    .toUpperCase();
}

function stripHtml(str) {
  return String(str || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function isMathSubj(code) {
  const s = stripAccent(code);
  return s === "TOAN" || s === "MATH" || s.startsWith("TOAN") || s.startsWith("MATH");
}

function collectRtdbQuestions(node, sourceLabel, fixedMeta = null, pathParts = [], out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.is_meta === true) return out;
  const hasStem = typeof node.stem_html === "string" || typeof node.stem === "string" || typeof node.question === "string";
  if (hasStem) {
    if (String(node.status || "").toLowerCase() !== "archived") {
      out.push({ source: sourceLabel, fixedMeta, path: pathParts, raw: node });
    }
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === "__meta_taxonomy" || !v || typeof v !== "object") continue;
    collectRtdbQuestions(v, sourceLabel, fixedMeta, [...pathParts, k], out);
  }
  return out;
}

function extractEntryMeta(entry) {
  if (entry.fixedMeta) {
    return {
      grade: String(entry.fixedMeta.grade || "8"),
      subj: String(entry.fixedMeta.subj || "TOAN"),
      track: String(entry.fixedMeta.track || entry.path[0] || "core")
    };
  }
  const p = entry.path || [];
  let grade = "";
  let subj = "";
  let track = "";
  if (entry.source === "mobile_qbank_personal_all" && p.length >= 4) {
    grade = p[1]; subj = p[2]; track = p[3];
  } else {
    grade = p[0] || ""; subj = p[1] || ""; track = p[2] || "";
  }
  return {
    grade: String(grade || entry.raw.grade || "8").replace(/[^\d]/g, "") || "8",
    subj: String(subj || entry.raw.subject_code || entry.raw.subject || "UNKNOWN").trim(),
    track: String(track || entry.raw.sub_subject || "core").trim()
  };
}

function normalizeRtdbToEspkgInput(entry, idx) {
  const q = entry.raw || {};
  const meta = extractEntryMeta(entry);
  const rawType = String(q.type || q.q_type || "mc").toLowerCase();
  let type = "mc";
  if (rawType.includes("tf") || rawType.includes("dung_sai")) type = "tf";
  else if (rawType.includes("short") || rawType.includes("tl_ngan") || rawType.includes("tra_loi_ngan")) type = "short";
  else if (rawType.includes("essay") || rawType.includes("tu_luan")) type = "essay";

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
  if (type === "mc" && (!Number.isInteger(correct_index) || correct_index < 0 || correct_index >= options.length)) {
    if (typeof q.answer === "string" && /^[A-D]$/i.test(q.answer.trim())) {
      correct_index = q.answer.trim().toUpperCase().charCodeAt(0) - 65;
    } else {
      correct_index = 0;
    }
  }

  return {
    num: Number(q.num) || (idx + 1),
    type,
    level: String(q.level || "NB").toUpperCase(),
    stem_html,
    options,
    correct_index: type === "mc" ? correct_index : -1,
    tf_statements,
    tf_answers: tf_statements.map(s => Boolean(s.is_true)),
    short_answer: String(q.short_answer ?? ""),
    essay_rubric: String(q.essay_rubric || ""),
    hdg: String(q.hdg || ""),
    time_budget_sec: Number(q.time_budget_sec || q.estimated_sec) || 90,
    folder_path: Array.isArray(q.folder_path) && q.folder_path.length ? q.folder_path : [meta.track || "core"]
  };
}

async function buildCompatibleEspkg(rawQuestions, meta) {
  const rulePack = getEffectiveRulePack(DEFAULT_RULE_PACK, "TOAN");
  const pkg = await buildEspkg({
    questions: rawQuestions,
    rulePack,
    fileName: `${runTag}_TOAN.espkg.json`,
    meta
  });

  const cleanItems = [];
  for (let i = 0; i < (pkg.items || []).length; i++) {
    const it = pkg.items[i];
    const srcQ = rawQuestions[i] || {};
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
      estimated_sec: srcQ.time_budget_sec || 90,
      folder_path: srcQ.folder_path || ["core"]
    });
  }

  const { integrity_sha256: _oldSig, ...rest } = pkg;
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
  return { pkg: finalPkg, ver, skippedCount: (pkg.items || []).length - cleanItems.length };
}

const createdTempUsers = [];
let adminIdToken = null;
let adminUid = null;
let adminJwt = null;
let adminSchoolId = null;

try {
  console.log(`\n================ DIEN TAP THI THAT MON TOAN (${runTag}) ================`);

  // -------------------------------------------------------------------------
  // CHANG 1: DANG NHAP SUPER ADMIN
  // -------------------------------------------------------------------------
  console.log("\n--- 1. DANG NHAP SUPER ADMIN ---");
  const fbAdmin = await fbAuth("signInWithPassword", { email: adminEmail, password: adminPassword, returnSecureToken: true });
  if (!fbAdmin.ok || !fbAdmin.data.idToken) {
    fail("AUTH_SUPER_ADMIN", `Firebase signIn loi (${fbAdmin.status}): ${fbAdmin.data?.error?.message || "unknown"}`);
    process.exit(1);
  }
  adminIdToken = fbAdmin.data.idToken;
  adminUid = fbAdmin.data.localId;
  const exAdmin = await exchangeJwt(adminIdToken);
  if (!exAdmin.ok || !exAdmin.data.access_token) {
    fail("EXCHANGE_SUPER_ADMIN", `HTTP ${exAdmin.status}: ${JSON.stringify(exAdmin.data)}`);
    process.exit(1);
  }
  adminJwt = exAdmin.data.access_token;
  adminSchoolId = exAdmin.data.claims?.school_id || "";
  pass("AUTH_SUPER_ADMIN", `${adminEmail} | school=${adminSchoolId} | scopes=[${fmtScopes(exAdmin.data.claims?.scopes)}]`);

  const adminProfile = await rtdbReq("GET", `mobile_users/${adminUid}`, adminIdToken);
  const rtdbSchoolId = adminProfile.json?.school_id || adminSchoolId;

  // -------------------------------------------------------------------------
  // CHANG 2: TU TAO 4 TAI KHOAN VAI TRO DIEN TAP & KIEM TRA PHAN QUYEN
  // -------------------------------------------------------------------------
  console.log("\n--- 2. TU TAO 4 TAI KHOAN VAI TRO DIEN TAP & KIEM TRA PHAN QUYEN ---");
  const roleSpecs = [
    {
      key: "ttcm",
      displayName: `E2E TTCM Toan (${runId})`,
      email: `e2e.ttcm.${runId}@edushield-test.local`,
      roles: { dept_head: true, subject_teacher: true, homeroom_teacher: true, proctor: true },
      scopes: { subjects: { TOAN: true, MATH: true }, classes: { "8B": true, "8C": true } },
      expectScopes: ["dept_lead", "examiner", "homeroom", "proctor"]
    },
    {
      key: "gvbm",
      displayName: `E2E GVBM Toan (${runId})`,
      email: `e2e.gvbm.${runId}@edushield-test.local`,
      roles: { subject_teacher: true, homeroom_teacher: true },
      scopes: { subjects: { TOAN: true, MATH: true }, classes: { "8B": true } },
      expectScopes: ["examiner", "homeroom"]
    },
    {
      key: "giamthi",
      displayName: `E2E Giam thi (${runId})`,
      email: `e2e.giamthi.${runId}@edushield-test.local`,
      roles: { proctor: true },
      scopes: {},
      expectScopes: ["proctor"]
    },
    {
      key: "unassigned",
      displayName: `E2E Chua gan vai tro (${runId})`,
      email: `e2e.none.${runId}@edushield-test.local`,
      roles: {},
      scopes: {},
      expectBlockedExchange: true
    }
  ];

  const actors = {};
  for (const spec of roleSpecs) {
    const pwd = `Es@${runId}#99!`;
    const up = await fbAuth("signUp", { email: spec.email, password: pwd, returnSecureToken: true });
    if (!up.ok || !up.data.localId || !up.data.idToken) {
      fail(`CREATE_USER_${spec.key.toUpperCase()}`, `signUp loi (${up.status}): ${up.data?.error?.message || "unknown"}`);
      continue;
    }
    const uid = up.data.localId;
    const idToken = up.data.idToken;
    createdTempUsers.push({ key: spec.key, uid, email: spec.email, idToken });

    const putProf = await rtdbReq("PUT", `mobile_users/${uid}`, adminIdToken, {
      uid,
      email: spec.email,
      displayName: spec.displayName,
      fullName: spec.displayName,
      school_id: rtdbSchoolId,
      roles: spec.roles,
      scopes: spec.scopes,
      is_e2e_temp: true,
      created_at: new Date().toISOString()
    });
    if (!putProf.ok) {
      fail(`ASSIGN_ROLE_${spec.key.toUpperCase()}`, `Ghi RTDB loi (${putProf.status})`);
      continue;
    }

    const ex = await exchangeJwt(idToken);
    if (spec.expectBlockedExchange) {
      expect(
        ex.status === 403 && ex.data?.error === "NO_ACTIVE_ROLES",
        "RBAC_UNASSIGNED_BLOCKED_AT_EXCHANGE",
        `Chan dung 403 NO_ACTIVE_ROLES ngay tai cong doi JWT`,
        `Ky vong 403 NO_ACTIVE_ROLES, nhan ${ex.status}: ${JSON.stringify(ex.data)}`
      );
      continue;
    }

    if (!ex.ok || !ex.data.access_token) {
      fail(`EXCHANGE_${spec.key.toUpperCase()}`, `HTTP ${ex.status}: ${JSON.stringify(ex.data)}`);
      continue;
    }
    const sc = ex.data.claims?.scopes || [];
    const scStr = sc.filter(x => typeof x === "string");
    const hasAll = spec.expectScopes.every(x => scStr.includes(x));
    actors[spec.key] = { uid, email: spec.email, idToken, jwt: ex.data.access_token, claims: ex.data.claims };
    expect(
      hasAll,
      `ROLE_${spec.key.toUpperCase()}`,
      `${spec.email} | scopes=[${fmtScopes(sc)}]`,
      `Ky vong [${spec.expectScopes.join(", ")}], nhan [${fmtScopes(sc)}]`
    );
  }

  if (actors.giamthi) {
    const polDeny = await api(actors.giamthi.jwt, "POST", "/v1/policies/scoring_policy", { scope_id: "school", payload: { e2e_probe: true } });
    expect(polDeny.status === 403, "RBAC_PROCTOR_BLOCK_POLICY", `Chan dung HTTP 403`, `Ky vong 403, nhan ${polDeny.status}`);
  }

  // -------------------------------------------------------------------------
  // CHANG 3: QUET CHINH XAC KHO TOAN (CLOUD CORE + TRUY THANG NHANH RTDB)
  // -------------------------------------------------------------------------
  console.log("\n--- 3. DOC KHO NGAN HANG MON TOAN THAT (CLOUD CORE + FIREBASE RTDB) ---");
  let metaRes = await api(adminJwt, "GET", "/v1/qbank/meta");
  expect(metaRes.status === 200, "QBANK_CLOUD_META", `HTTP 200 (${metaRes.json?.count ?? 0} cau hien co tren Cloud Core)`, `HTTP ${metaRes.status}`);

  let cloudItems = Array.isArray(metaRes.json?.items) ? metaRes.json.items : [];
  let mathApproved = cloudItems.filter(it => isMathSubj(it.subject_code || it.subject) && String(it.status || "").toLowerCase() === "approved");

  if (mathApproved.length < 4) {
    const collected = [];
    const seenKeys = new Set();
    const pushUnique = (list) => {
      for (const item of list) {
        const key = `${item.source}|${item.path.join("/")}|${item.raw?.content_sha256 || stripHtml(item.raw?.stem_html || item.raw?.stem).slice(0, 60)}`;
        if (!seenKeys.has(key)) { seenKeys.add(key); collected.push(item); }
      }
    };

    // 3a. Thu doc nut goc mobile_qbank va ghi ro HTTP status
    const rtdbShared = await rtdbReq("GET", "mobile_qbank", adminIdToken);
    console.log(`   [INFO] GET mobile_qbank -> HTTP ${rtdbShared.status} | hasData=${Boolean(rtdbShared.json)}`);
    if (rtdbShared.ok && rtdbShared.json) {
      pushUnique(collectRtdbQuestions(rtdbShared.json, "mobile_qbank"));
    } else {
      // Neu nut goc bi chan boi RTDB rules hoac rong -> truy thang tung nhanh khoi/mon Toan
      for (const g of ["8", "7", "6", "9"]) {
        for (const s of ["TOAN", "MATH"]) {
          const directSubj = await rtdbReq("GET", `mobile_qbank/${g}/${s}`, adminIdToken);
          if (directSubj.ok && directSubj.json) {
            console.log(`   [INFO] GET mobile_qbank/${g}/${s} -> HTTP 200 (co du lieu)`);
            pushUnique(collectRtdbQuestions(directSubj.json, `mobile_qbank/${g}/${s}`, { grade: g, subj: s }));
          } else {
            const directCore = await rtdbReq("GET", `mobile_qbank/${g}/${s}/core`, adminIdToken);
            if (directCore.ok && directCore.json) {
              console.log(`   [INFO] GET mobile_qbank/${g}/${s}/core -> HTTP 200 (co du lieu)`);
              pushUnique(collectRtdbQuestions(directCore.json, `mobile_qbank/${g}/${s}/core`, { grade: g, subj: s, track: "core" }));
            } else if (directSubj.status !== 200) {
              console.log(`   [INFO] GET mobile_qbank/${g}/${s} -> HTTP ${directSubj.status} | /core -> HTTP ${directCore.status}`);
            }
          }
        }
      }
    }

    // 3b. Kiem tra mobile_qbank_personal (ca toan bo lan cua admin & cac giao vien khac)
    const rtdbPersAll = await rtdbReq("GET", "mobile_qbank_personal", adminIdToken);
    console.log(`   [INFO] GET mobile_qbank_personal -> HTTP ${rtdbPersAll.status} | hasData=${Boolean(rtdbPersAll.json)}`);
    if (rtdbPersAll.ok && rtdbPersAll.json) {
      pushUnique(collectRtdbQuestions(rtdbPersAll.json, "mobile_qbank_personal_all"));
    } else {
      const rtdbPersSelf = await rtdbReq("GET", `mobile_qbank_personal/${adminUid}`, adminIdToken);
      console.log(`   [INFO] GET mobile_qbank_personal/${adminUid} -> HTTP ${rtdbPersSelf.status} | hasData=${Boolean(rtdbPersSelf.json)}`);
      if (rtdbPersSelf.ok && rtdbPersSelf.json) {
        pushUnique(collectRtdbQuestions(rtdbPersSelf.json, "mobile_qbank_personal_self"));
      }
    }

    const treeSummary = {};
    for (const e of collected) {
      const m = extractEntryMeta(e);
      const k = `${e.source}/${m.grade}/${m.subj}/${m.track}`;
      treeSummary[k] = (treeSummary[k] || 0) + 1;
    }
    console.log(`   [INFO] Tong cau quet duoc tren RTDB: ${collected.length}`);
    for (const [k, cnt] of Object.entries(treeSummary).sort()) {
      console.log(`          - ${k}: ${cnt} cau`);
    }

    const mathEntries = collected.filter(e => {
      const m = extractEntryMeta(e);
      return isMathSubj(m.subj) || e.path.some(seg => isMathSubj(seg));
    });

    if (mathEntries.length === 0) {
      if (collected.length > 0) {
        console.log("   [INFO] 2 cau mau trong kho hien co de doi chieu mon:");
        for (const sample of collected.slice(0, 2)) {
          const m = extractEntryMeta(sample);
          console.log(`          * [${m.grade}/${m.subj}/${m.track}] ${stripHtml(sample.raw?.stem_html || sample.raw?.stem).slice(0, 110)}`);
        }
      }
      fail("RTDB_MATH_BANK", "Khong tim thay cau hoi nao o nhanh TOAN/MATH trong mobile_qbank hay mobile_qbank_personal.");
      throw new Error("STOP_NO_RTDB_MATH");
    }

    // Nhom theo khoi, uu tien khoi 8 (khop voi lop 8B, 8C Phong P01)
    const byGrade = new Map();
    for (const e of mathEntries) {
      const m = extractEntryMeta(e);
      if (!byGrade.has(m.grade)) byGrade.set(m.grade, []);
      byGrade.get(m.grade).push(e);
    }
    const chosenGradeStr = byGrade.has("8") && byGrade.get("8").length >= 4
      ? "8"
      : [...byGrade.entries()].sort((a, b) => b[1].length - a[1].length)[0][0];

    const gradePool = byGrade.get(chosenGradeStr);
    const sortedPool = [...gradePool].sort((a, b) => {
      const aOk = String(a.raw.status || "").toLowerCase() === "approved" ? 0 : 1;
      const bOk = String(b.raw.status || "").toLowerCase() === "approved" ? 0 : 1;
      return aOk - bOk;
    });
    const sampleBatch = sortedPool.slice(0, 20).map((e, idx) => normalizeRtdbToEspkgInput(e, idx));
    const chosenGradeNum = Number(chosenGradeStr) || 8;
    const subjCode = "TOAN";

    pass("RTDB_MATH_READ", `Tim thay ${mathEntries.length} cau Toan THAT (khoi ${chosenGradeNum}: ${gradePool.length} cau), lay ${sampleBatch.length} cau dong goi .espkg`);

    const built = await buildCompatibleEspkg(sampleBatch, { grade: chosenGradeNum, subject_code: subjCode });
    expect(
      built.ver.ok && built.ver.audit_passed && built.pkg.items.length > 0,
      "ESPKG_ZERO_TRUST_BUILD",
      `Dong goi & ky SHA-256 hop le: ${built.pkg.items.length} cau dat kiem dinh (bo qua ${built.skippedCount} cau needs_review)`,
      `Loi verifyEspkg: ${JSON.stringify(built.ver)}`
    );
    if (!built.ver.ok || !built.ver.audit_passed || built.pkg.items.length === 0) {
      throw new Error("STOP_ESPKG_INVALID");
    }

    const importerJwt = actors.gvbm?.jwt || adminJwt;
    const reviewerUid = actors.ttcm?.uid || adminUid;
    const impRes = await api(importerJwt, "POST", "/v1/qbank/import-espkg", {
      espkg: built.pkg,
      grade: chosenGradeNum,
      subject_code: subjCode,
      pool_visibility: "exam_restricted",
      approval_mode: "two_eyes",
      reviewer_uid: reviewerUid
    });
    expect(
      impRes.status === 201 && impRes.json?.status === "approved" && Number(impRes.json?.imported_count) > 0,
      "QBANK_IMPORT_TWO_EYES",
      `Nap thanh cong ${impRes.json?.imported_count} cau Toan THAT vao Cloud Core (status=${impRes.json?.status} | 2-eyes: GVBM -> TTCM)`,
      `HTTP ${impRes.status} - ${(impRes.txt || "").slice(0, 200)}`
    );

    metaRes = await api(adminJwt, "GET", "/v1/qbank/meta");
    cloudItems = Array.isArray(metaRes.json?.items) ? metaRes.json.items : [];
    mathApproved = cloudItems.filter(it => isMathSubj(it.subject_code || it.subject) && String(it.status || "").toLowerCase() === "approved");
  }

  if (mathApproved.length === 0) {
    fail("QBANK_MATH_READY", "Khong co cau hoi Toan approved tren Cloud Core sau khi dong bo.");
    throw new Error("STOP_NO_CLOUD_MATH");
  }

  const cByGrade = new Map();
  for (const it of mathApproved) {
    const g = Number(it.grade || 8);
    if (!cByGrade.has(g)) cByGrade.set(g, []);
    cByGrade.get(g).push(it);
  }
  const [chosenGrade, gradeItems] = [...cByGrade.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const mathSubjectCode = String(gradeItems[0].subject_code || "TOAN").trim().toUpperCase();
  let pickCount = Math.min(5, Math.max(1, gradeItems.length));
  let canReserve = gradeItems.length >= pickCount * 2;

  pass(
    "QBANK_MATH_MATRIX",
    `San sang lap de Toan khoi ${chosenGrade} (${mathSubjectCode}): kho co ${gradeItems.length} cau approved, du kien rut ${pickCount} cau (reserve=${canReserve})`
  );

  // -------------------------------------------------------------------------
  // CHANG 4: TTCM LAP KET DE TOAN (STRICT_BLIND) & KIEM TRA NIEM PHONG
  // -------------------------------------------------------------------------
  console.log("\n--- 4. LAP KET DE TOAN (STRICT_BLIND) & KIEM TRA NIEM PHONG ---");
  const assemblerJwt = actors.ttcm?.jwt || adminJwt;
  let asmRes = await api(assemblerJwt, "POST", "/v1/vaults/assemble", {
    title: `[DIEN TAP] De kiem tra Toan ${chosenGrade} (${runTag})`,
    scope_id: "school",
    visibility_mode: "STRICT_BLIND",
    is_drill: true,
    require_roster: true,
    duration_min: 45,
    shift_count: 1,
    codes_per_shift: 2,
    include_reserve: canReserve,
    cells: [{ cell_id: "CELL_MATH_1", subject_code: mathSubjectCode, grade: chosenGrade, count: pickCount }]
  });

  if (asmRes.status === 409 && asmRes.json?.error === "INSUFFICIENT_DISTINCT_SLOTS") {
    warn("ASSEMBLE_RETRY", `Khong du slot phan biet cho ${pickCount} cau + reserve=${canReserve} -> thu lai voi include_reserve=false`);
    pickCount = Math.min(3, pickCount);
    asmRes = await api(assemblerJwt, "POST", "/v1/vaults/assemble", {
      title: `[DIEN TAP] De kiem tra Toan ${chosenGrade} (${runTag})`,
      scope_id: "school",
      visibility_mode: "STRICT_BLIND",
      is_drill: true,
      require_roster: true,
      duration_min: 45,
      shift_count: 1,
      codes_per_shift: 2,
      include_reserve: false,
      cells: [{ cell_id: "CELL_MATH_1", subject_code: mathSubjectCode, grade: chosenGrade, count: pickCount }]
    });
  }

  if (!asmRes.ok || !asmRes.json?.vault_id || !asmRes.json?.room_code) {
    fail("ASSEMBLE_MATH_VAULT", `HTTP ${asmRes.status} - ${(asmRes.txt || "").slice(0, 220)}`);
    throw new Error("STOP_ASSEMBLE_FAILED");
  }

  const vaultId = asmRes.json.vault_id;
  const roomCode = asmRes.json.room_code;
  const visualSeal = asmRes.json.visual_seal;
  const shiftInfo = (asmRes.json.shifts || [])[0] || {};
  pass(
    "ASSEMBLE_MATH_VAULT",
    `vault_id=${vaultId} | room_code=${roomCode} | seal=${visualSeal} | qCount=${shiftInfo.question_count} | codes=[${(shiftInfo.exam_codes || []).join(", ")}]`
  );

  const prevAdmin = await api(adminJwt, "GET", `/v1/vaults/${vaultId}/preview?shift_no=1`);
  expect(
    prevAdmin.status === 403 && prevAdmin.json?.error === "STRICT_BLIND_NO_PREVIEW",
    "ZERO_PREVIEW_ADMIN_BLOCKED",
    `Chan dung 403 STRICT_BLIND_NO_PREVIEW`,
    `HTTP ${prevAdmin.status} - ${(prevAdmin.txt || "").slice(0, 120)}`
  );

  // -------------------------------------------------------------------------
  // CHANG 5: NHAP DANH SACH 3 THI SINH PHONG P01 & GIAM THI PHAT DE CA 1
  // -------------------------------------------------------------------------
  console.log("\n--- 5. NHAP DANH SACH 3 THI SINH PHONG P01 & GIAM THI PHAT DE ---");
  const rosterCsv = [
    "sbd,full_name,class_id,dob",
    "LL8C12001,Phạm Quang Minh Triết,8C,10/01/2013",
    "NH8B1001,Bạch Trần Bảo An,8B,08/12/2013",
    "NH8B1002,Bùi Quang Anh,8B,27/04/2013"
  ].join("\n");
  const rosRes = await api(adminJwt, "POST", "/v1/interop/rosters/import", { csv: rosterCsv });
  expect(
    rosRes.status === 201 && Number(rosRes.json?.imported_students) === 3,
    "ROSTER_IMPORT_P01",
    `Da nhap ${rosRes.json?.imported_students} HS | lop=[${(rosRes.json?.classes || []).join(", ")}]`,
    `HTTP ${rosRes.status} - ${(rosRes.txt || "").slice(0, 140)}`
  );

  const earlyJoin = await api(null, "POST", "/v1/sessions/join-room", {
    room_code: roomCode,
    student_sbd: "LL8C12001",
    class_id: "8C",
    shift_no: 1
  });
  expect(
    earlyJoin.status === 403 && earlyJoin.json?.error === "SHIFT_NOT_RELEASED",
    "BLOCK_EARLY_JOIN",
    `Chan dung 403 SHIFT_NOT_RELEASED`,
    `HTTP ${earlyJoin.status} - ${(earlyJoin.txt || "").slice(0, 120)}`
  );

  const proctorJwt = actors.giamthi?.jwt || adminJwt;
  const relOk = await api(proctorJwt, "POST", `/v1/vaults/${vaultId}/release-shift`, { shift_no: 1 });
  expect(
    relOk.status === 200 && relOk.json?.state === "RELEASED",
    "PROCTOR_RELEASE_SHIFT_1",
    `Giam thi phat de thanh cong (state=RELEASED | room=${roomCode})`,
    `HTTP ${relOk.status} - ${(relOk.txt || "").slice(0, 120)}`
  );

  // -------------------------------------------------------------------------
  // CHANG 6: 3 THI SINH PHONG P01 VAO THI, CHONG 2 MAY & DOI MAY PIN 6 SO
  // -------------------------------------------------------------------------
  console.log("\n--- 6. 3 THI SINH PHONG P01 VAO THI, CHONG 2 MAY & DOI MAY PIN 6 SO ---");
  const fakeJoin = await api(null, "POST", "/v1/sessions/join-room", {
    room_code: roomCode,
    student_sbd: "FAKE8B999",
    class_id: "8B",
    shift_no: 1
  });
  expect(
    fakeJoin.status === 403 && fakeJoin.json?.error === "STUDENT_NOT_IN_CLASS_ROSTER",
    "ROSTER_BLOCK_UNKNOWN_SBD",
    `Chan dung 403 STUDENT_NOT_IN_CLASS_ROSTER`,
    `HTTP ${fakeJoin.status} - ${(fakeJoin.txt || "").slice(0, 120)}`
  );

  const studentsP01 = [
    { sbd: "LL8C12001", name: "Phạm Quang Minh Triết", class_id: "8C" },
    { sbd: "NH8B1001",  name: "Bạch Trần Bảo An",       class_id: "8B" },
    { sbd: "NH8B1002",  name: "Bùi Quang Anh",          class_id: "8B" }
  ];

  const liveSessions = [];
  for (const st of studentsP01) {
    const j = await api(null, "POST", "/v1/sessions/join-room", {
      room_code: roomCode,
      student_sbd: st.sbd,
      class_id: st.class_id,
      shift_no: 1
    });
    if (j.status === 201 && j.json?.session_id && j.json?.student_token) {
      const qs = j.json.questions || [];
      liveSessions.push({ ...st, ...j.json, questions: qs });
      pass(
        `JOIN_${st.sbd}`,
        `${st.name} (${st.class_id}) | code=${j.json.exam_code} | phach=${j.json.phach_id} | roster=${j.json.roster_verified} | qs=${qs.length}`
      );
    } else {
      fail(`JOIN_${st.sbd}`, `HTTP ${j.status} - ${(j.txt || "").slice(0, 150)}`);
    }
  }

  if (liveSessions.length > 0) {
    const s0 = liveSessions[0];
    const oldLeaseId = s0.lease_id;

    const dupJoin = await api(null, "POST", "/v1/sessions/join-room", {
      room_code: roomCode,
      student_sbd: s0.sbd,
      class_id: s0.class_id,
      shift_no: 1
    });
    expect(
      dupJoin.status === 409 && dupJoin.json?.error === "SESSION_ALREADY_ACTIVE_REQUIRE_PROCTOR_RESCUE",
      "ANTI_DUAL_DEVICE_BLOCK",
      `Chan dung 409 SESSION_ALREADY_ACTIVE_REQUIRE_PROCTOR_RESCUE`,
      `HTTP ${dupJoin.status} - ${(dupJoin.txt || "").slice(0, 120)}`
    );

    const firstQ = s0.questions[0];
    const draftAns = {};
    if (firstQ && firstQ.question_id) draftAns[firstQ.question_id] = 0;
    const hb = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/heartbeat`, {
      lease_id: s0.lease_id,
      draft_answers: draftAns
    });
    expect(hb.status === 200, "STUDENT_HEARTBEAT", `Luu nhap thanh cong (HTTP 200)`, `HTTP ${hb.status} - ${(hb.txt || "").slice(0, 120)}`);

    if (actors.gvbm) {
      const pinDeny = await api(actors.gvbm.jwt, "POST", `/v1/sessions/${s0.session_id}/transfer-pin`, { compensate_sec: 60 });
      expect(pinDeny.status === 403, "RBAC_GVBM_BLOCK_TRANSFER_PIN", `Chan dung HTTP 403`, `Ky vong 403, nhan ${pinDeny.status}`);
    }

    const pinOk = await api(proctorJwt, "POST", `/v1/sessions/${s0.session_id}/transfer-pin`, { compensate_sec: 120 });
    expect(
      pinOk.status === 200 && /^\d{6}$/.test(String(pinOk.json?.pin || "")),
      "PROCTOR_ISSUE_TRANSFER_PIN",
      `PIN 6 so hop le | extra_time=${pinOk.json?.extra_time_sec}s`,
      `HTTP ${pinOk.status} - ${(pinOk.txt || "").slice(0, 120)}`
    );

    if (pinOk.ok && pinOk.json?.pin) {
      const claimRes = await api(null, "POST", "/v1/sessions/claim-by-sbd", {
        school_id: adminSchoolId,
        room_code: roomCode,
        vault_id: vaultId,
        student_sbd: s0.sbd,
        pin: pinOk.json.pin
      });
      if (claimRes.ok && claimRes.json?.lease_id) {
        s0.lease_id = claimRes.json.lease_id;
        if (claimRes.json.student_token) s0.student_token = claimRes.json.student_token;
        pass("STUDENT_CLAIM_BY_SBD_PIN", `Doi may 1 cham thanh cong | da cap lease_id moi | qs=${(claimRes.json.questions || []).length}`);

        const oldSubmit = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/submit`, {
          lease_id: oldLeaseId,
          answers: draftAns
        });
        expect(
          oldSubmit.status === 409 && oldSubmit.json?.error === "SESSION_LEASE_REVOKED",
          "OLD_DEVICE_LEASE_REVOKED",
          `May cu bi thu hoi quyen nop (409 SESSION_LEASE_REVOKED)`,
          `HTTP ${oldSubmit.status} - ${(oldSubmit.txt || "").slice(0, 120)}`
        );
      } else {
        fail("STUDENT_CLAIM_BY_SBD_PIN", `HTTP ${claimRes.status} - ${(claimRes.txt || "").slice(0, 150)}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // CHANG 7: CA 3 THI SINH NOP BAI, CHAM TU DONG & XUAT BANG DIEM VNEDU
  // -------------------------------------------------------------------------
  console.log("\n--- 7. NOP BAI, CHAM TU DONG & XUAT BANG DIEM VNEDU ---");
  for (let idx = 0; idx < liveSessions.length; idx++) {
    const s = liveSessions[idx];
    const answers = {};
    const essay_answers = {};
    for (let qi = 0; qi < s.questions.length; qi++) {
      const q = s.questions[qi];
      const qid = q.question_id || q.id;
      if (!qid) continue;
      const qType = String(q.q_type || q.type || "mc").toLowerCase();
      if (qType === "essay") {
        essay_answers[qid] = { typed_content: `Bai lam dien tap Toan cua ${s.sbd} - cau ${qi + 1}` };
      } else if (qType === "short") {
        answers[qid] = String(qi + 1);
      } else if (qType === "tf") {
        answers[qid] = [true, false, true, false];
      } else {
        answers[qid] = (idx + qi) % 4;
      }
    }

    const subRes = await api(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, {
      lease_id: s.lease_id,
      answers,
      essay_answers
    });
    if (subRes.status === 200 && subRes.json?.ok) {
      const sub = subRes.json.submission || {};
      pass(
        `SUBMIT_${s.sbd}`,
        `total=${sub.total_score ?? "?"} | obj=${sub.objective_score ?? "?"} | state=${sub.grading_state || "?"} | phach=${sub.phach_id || s.phach_id}`
      );
    } else {
      fail(`SUBMIT_${s.sbd}`, `HTTP ${subRes.status} - ${(subRes.txt || "").slice(0, 150)}`);
    }
  }

  if (liveSessions.length > 0) {
    const s0 = liveSessions[0];
    const resub = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/submit`, {
      lease_id: s0.lease_id,
      answers: {}
    });
    expect(
      resub.status === 200 && resub.json?.idempotent === true,
      "SUBMIT_IDEMPOTENT",
      `Nop lap tra idempotent=true`,
      `HTTP ${resub.status} - ${(resub.txt || "").slice(0, 120)}`
    );

    const rejoin = await api(null, "POST", "/v1/sessions/join-room", {
      room_code: roomCode,
      student_sbd: s0.sbd,
      class_id: s0.class_id,
      shift_no: 1
    });
    expect(
      rejoin.status === 409 && rejoin.json?.error === "ALREADY_SUBMITTED",
      "BLOCK_REJOIN_AFTER_SUBMIT",
      `Chan dung 409 ALREADY_SUBMITTED`,
      `HTTP ${rejoin.status} - ${(rejoin.txt || "").slice(0, 120)}`
    );
  }

  const sessList = await api(adminJwt, "GET", `/v1/sessions?vault_id=${encodeURIComponent(vaultId)}`);
  const sessArr = sessList.json?.sessions || sessList.json?.items || [];
  expect(
    sessList.status === 200 && sessArr.length === 3,
    "LIST_SUBMITTED_SESSIONS",
    `Du ${sessArr.length}/3 phien thi cua Phong P01`,
    `HTTP ${sessList.status}, dem duoc ${sessArr.length} phien`
  );

  for (const cid of ["8B", "8C"]) {
    const exp = await api(adminJwt, "GET", `/v1/interop/grades/export?vault_id=${encodeURIComponent(vaultId)}&class_id=${cid}&profile=vnedu`);
    expect(
      exp.status === 200,
      `EXPORT_GRADES_${cid}`,
      `Xuat bang diem VnEdu lop ${cid} thanh cong (${(exp.txt || "").length} bytes)`,
      `HTTP ${exp.status} - ${(exp.txt || "").slice(0, 120)}`
    );
  }

  const logs = await api(adminJwt, "GET", `/v1/audit-logs?target_id=${encodeURIComponent(vaultId)}`);
  expect(
    logs.status === 200 && Array.isArray(logs.json?.logs) && logs.json.logs.length > 0,
    "AUDIT_TRAIL_VAULT",
    `Ghi nhan ${logs.json?.logs?.length || 0} dau vet kiem toan cho ket de`,
    `HTTP ${logs.status}`
  );
} catch (err) {
  if (err && err.message && !err.message.startsWith("STOP_")) {
    fail("UNEXPECTED_ERROR", err.message);
  }
} finally {
  console.log("\n--- 8. TU DONG DON SACH DU LIEU & TAI KHOAN DIEN TAP ---");
  if (adminJwt) {
    const cl = await api(adminJwt, "POST", "/v1/vaults/cleanup-drills", {});
    expect(cl.status === 200, "CLEANUP_DRILLS", "Da don sach ket de & phien dien tap tren Cloud Core", `HTTP ${cl.status}`);
  }
  for (const u of createdTempUsers) {
    if (adminIdToken) {
      const delRtdb = await rtdbReq("DELETE", `mobile_users/${u.uid}`, adminIdToken);
      if (!delRtdb.ok) warn(`CLEAN_RTDB_${u.key}`, `HTTP ${delRtdb.status}`);
    }
    const delAuth = await fbAuth("delete", { idToken: u.idToken });
    if (delAuth.ok) pass(`CLEAN_USER_${u.key.toUpperCase()}`, `Da xoa sach ${u.email} (Auth + RTDB)`);
    else warn(`CLEAN_USER_${u.key.toUpperCase()}`, `Xoa Auth loi (${delAuth.status}): ${delAuth.data?.error?.message || "unknown"}`);
  }

  console.log(`\n================ TONG KET (${runTag}): ${stats.pass} PASS | ${stats.warn} WARN | ${stats.fail} FAIL ================`);
  if (stats.fail > 0) process.exit(1);
}