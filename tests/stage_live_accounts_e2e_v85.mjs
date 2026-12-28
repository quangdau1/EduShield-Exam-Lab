// EduShield v8.5 - Live Multi-Account RBAC & Student SBD E2E Test Suite
// Doc cau hinh tu _backups/accounts.local.json (khong commit len GitHub).

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");

if (!fs.existsSync(cfgPath)) {
  console.error(`[FAIL] Khong tim thay file cau hinh: ${cfgPath}`);
  process.exit(2);
}

const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const API_KEY = String(process.env.FIREBASE_WEB_API_KEY || cfg.firebaseApiKey || "").trim();

const results = [];
function pass(group, name, detail = "") {
  results.push({ group, name, ok: true, detail });
  console.log(`[PASS] [${group}] ${name}${detail ? " - " + detail : ""}`);
}
function fail(group, name, detail = "") {
  results.push({ group, name, ok: false, detail });
  console.log(`[FAIL] [${group}] ${name}${detail ? " - " + detail : ""}`);
}
function skip(group, name, detail = "") {
  console.log(`[SKIP] [${group}] ${name}${detail ? " - " + detail : ""}`);
}

async function signInFirebase(email, password) {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
    signal: AbortSignal.timeout(25000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.idToken) {
    throw new Error(`Firebase signIn failed (${r.status}): ${data.error?.message || "unknown"}`);
  }
  return data;
}

async function exchangeToken(idToken) {
  const r = await fetch(`${CLOUD_URL}/v1/auth/exchange-firebase`, {
    method: "POST",
    headers: { Origin: SITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify({ firebase_id_token: idToken }),
    signal: AbortSignal.timeout(45000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) {
    throw new Error(`exchange-firebase failed (${r.status}): ${data.error || JSON.stringify(data)}`);
  }
  return data;
}

async function callApi(jwt, method, ep, body = null) {
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CLOUD_URL}${ep}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(35000)
  });
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { status: r.status, json, txt };
}

// =========================================================================
// 1. KIEM THU NHOM GIAO VIEN / QUAN TRI (6 TAI KHOAN)
// =========================================================================
console.log("=== 1. KIEM THU TAI KHOAN GIAO VIEN / QUAN TRI ===");
const sessions = {};
for (const [roleKey, acc] of Object.entries(cfg.accounts || {})) {
  if (!acc || !acc.email) continue;
  if (!acc.password || acc.password === "CHANGE_ME") {
    skip(roleKey, acc.email, "Chua dien mat khau trong _backups/accounts.local.json");
    continue;
  }
  try {
    const fb = await signInFirebase(acc.email, acc.password);
    const ex = await exchangeToken(fb.idToken);
    const claims = ex.claims || {};
    sessions[roleKey] = { jwt: ex.access_token, claims, acc };
    const schoolOk = !acc.expectedSchoolId || String(claims.school_id || "") === String(acc.expectedSchoolId);
    if (!schoolOk) fail(roleKey, "Kiem tra school_id", `Ky vong ${acc.expectedSchoolId}, nhan ${claims.school_id}`);
    else pass(roleKey, `Dang nhap & doi JWT (${acc.name || acc.email})`, `role=${claims.role || "?"} | school=${claims.school_id || "?"}`);
  } catch (e) {
    fail(roleKey, `Dang nhap & doi JWT (${acc.email})`, e.message);
  }
}

for (const [roleKey, s] of Object.entries(sessions)) {
  const isUnassigned = roleKey.startsWith("unassigned");
  const isAdmin = roleKey === "super_admin";

  for (const ep of ["/v1/qbank/meta", "/v1/vaults", "/v1/sessions", "/v1/interop/profiles"]) {
    const res = await callApi(s.jwt, "GET", ep);
    if (isUnassigned) {
      if (res.status === 403 || res.status === 401) pass(roleKey, `RBAC chan ${ep}`, `HTTP ${res.status}`);
      else fail(roleKey, `RBAC chan ${ep}`, `Tai khoan chua gan vai tro nhung lai vao duoc (${res.status})`);
    } else {
      if (res.status === 200 || res.status === 403) pass(roleKey, `GET ${ep}`, `HTTP ${res.status}`);
      else fail(roleKey, `GET ${ep}`, `HTTP ${res.status}`);
    }
  }

  const auditRes = await callApi(s.jwt, "GET", "/v1/audit-logs");
  if (isAdmin) {
    if (auditRes.status === 200) pass(roleKey, "GET /v1/audit-logs (Admin)", "200 OK");
    else fail(roleKey, "GET /v1/audit-logs (Admin)", `HTTP ${auditRes.status}`);
  } else {
    if (auditRes.status === 403 || auditRes.status === 401) pass(roleKey, "RBAC chan /v1/audit-logs", `HTTP ${auditRes.status}`);
    else fail(roleKey, "RBAC chan /v1/audit-logs", `Ky vong 403/401, nhan ${auditRes.status}`);
  }
}

// =========================================================================
// 2. KIEM THU NHOM THI SINH PHONG P01 (SBD)
// =========================================================================
console.log("\n=== 2. KIEM THU THI SINH (PHONG P01) ===");
const students = cfg.students || {};
const studentList = students.list || [];
const roomCode = String(students.roomCode || "").trim();

if (!roomCode) {
  skip("students", `Bo qua claim-by-sbd (${studentList.length} thi sinh phong ${students.room || "P01"})`, "Chua dien roomCode (ma ca/ma phong thi) trong _backups/accounts.local.json");
} else {
  for (const st of studentList) {
    const res = await callApi(null, "POST", "/v1/sessions/claim-by-sbd", {
      room_code: roomCode,
      sbd: st.sbd,
      full_name: st.name,
      dob: st.dob,
      class_name: st.class
    });
    if (res.status === 200 || res.status === 201) {
      pass("student", `Claim SBD ${st.sbd} (${st.name} - ${st.class})`, `HTTP ${res.status}`);
    } else {
      fail("student", `Claim SBD ${st.sbd} (${st.name} - ${st.class})`, `HTTP ${res.status} - ${(res.json?.error || res.txt || "").slice(0, 120)}`);
    }
  }
}

// =========================================================================
// 3. DON DEP DRILL TEST (NEU CO PHIEN ADMIN/GV)
// =========================================================================
const cleaner = sessions.super_admin || sessions.head_of_dept || sessions.teacher_homeroom;
if (cleaner) {
  const cl = await callApi(cleaner.jwt, "POST", "/v1/vaults/cleanup-drills", {});
  if (cl.status === 200) pass("cleanup", "POST /v1/vaults/cleanup-drills", "200 OK");
  else fail("cleanup", "POST /v1/vaults/cleanup-drills", `HTTP ${cl.status}`);
}

const okCount = results.filter(r => r.ok).length;
const failCount = results.filter(r => !r.ok).length;
console.log(`\n=== TONG KET KIEM THU DA TAI KHOAN: ${okCount} PASS / ${failCount} FAIL ===`);
if (failCount > 0) process.exit(1);