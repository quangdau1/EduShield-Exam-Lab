// EduShield v8.8 Stage D — Nghiem thu Production Thuc chien (Render + PostgreSQL 16 RLS + Firebase Hosting)
// An toan tuyet doi: tu don sach cau nhap Tang 1 & Ket sat dien tap (is_drill: true), khong de lai du lieu rac.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const API_KEY = String(process.env.FIREBASE_WEB_API_KEY || cfg.firebaseApiKey || "").trim();
const email = String(process.env.EDUSHIELD_SUPER_ADMIN_EMAIL || cfg.accounts?.super_admin?.email || "quangdau10011977@gmail.com").trim();
const password = String(process.env.EDUSHIELD_SUPER_ADMIN_PASSWORD || cfg.accounts?.super_admin?.password || "").trim();

let pass = 0, fail = 0;
function check(id, cond, okMsg, failMsg = "") {
  if (cond) { pass++; console.log(`  [PASS] ${id}: ${okMsg}`); }
  else { fail++; console.error(`  [FAIL] ${id}: ${failMsg || okMsg}`); }
}

async function api(jwt, method, ep, body = null, timeoutMs = 35000) {
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = "Bearer " + jwt;
  if (body !== null) headers["Content-Type"] = "application/json";
  const t0 = Date.now();
  const r = await fetch(CLOUD_URL + ep, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const ms = Date.now() - t0;
  const txt = await r.text();
  let json = null;
  try { json = JSON.parse(txt); } catch {}
  return { status: r.status, json, txt, ms };
}

console.log("=== NGHIEM THU PRODUCTION EDUSHIELD v8.8 (GIAI DOAN D) ===");
console.log(`Cloud Core : ${CLOUD_URL}`);
console.log(`Hosting    : ${SITE_URL}`);

// D1: Suc khoe Cloud Core & xac nhan PostgreSQL 16 RLS
const hl = await api(null, "GET", "/v1/health");
check(
  "D1_HEALTH_PG16",
  hl.status === 200 && hl.json?.ok === true,
  `HTTP 200 (${hl.ms}ms) • store=${hl.json?.store_mode || "unknown"} • version=${hl.json?.version || "?"}`,
  `HTTP ${hl.status} (${hl.txt.slice(0, 140)})`
);

// D2: Dang nhap Firebase that & doi Cloud Core JWT v8.8
if (!API_KEY || !password) {
  throw new Error("Thieu FIREBASE_WEB_API_KEY hoac mat khau trong _backups/accounts.local.json");
}
const fb = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, returnSecureToken: true }),
  signal: AbortSignal.timeout(25000)
});
const fbData = await fb.json();
if (!fb.ok || !fbData.idToken) throw new Error("Dang nhap Firebase that bai: " + (fbData?.error?.message || fb.status));

const ex = await api(null, "POST", "/v1/auth/exchange-firebase", { firebase_id_token: fbData.idToken });
const jwt = ex.json?.access_token || ex.json?.token || ex.json?.jwt || "";
const claims = ex.json?.claims || (jwt.split(".")[1] ? JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")) : {});
check(
  "D2_FIREBASE_EXCHANGE_V88",
  ex.status === 200 && Boolean(jwt) && Array.isArray(claims.scopes),
  `HTTP 200 (${ex.ms}ms) • uid=${claims.uid} • scopes=${(claims.scopes || []).length}`,
  `HTTP ${ex.status} (${ex.txt.slice(0, 160)})`
);

// D3: Xac nhan Firebase Hosting phuc vu du 5 module v8.8 & rbac.js da go trung lap hoidong
const rbacRes = await fetch(SITE_URL + "/portal/shared/rbac.js", { cache: "no-store" });
const rbacTxt = await rbacRes.text();
const hostChecks = await Promise.all([
  "/portal/shared/v88-qbank-3tier-ui.js",
  "/portal/shared/v88-kt-3tier-picker.js",
  "/portal/shared/v88-quantri-group-sync.js",
  "/portal/shared/v88-council-hub.js",
  "/portal/shared/v88-index-duty-guard.js"
].map(async u => {
  const r = await fetch(SITE_URL + u, { cache: "no-store" });
  const t = await r.text();
  return r.status === 200 && t.length > 500 && !t.trim().startsWith("<!");
}));
const hoidongRemovedFromMenu = !rbacTxt.includes('id: "hoidong"');
check(
  "D3_HOSTING_V88_MODULES",
  hostChecks.every(Boolean) && hoidongRemovedFromMenu,
  "5/5 module v8.8 HTTP 200 sach & rbac.js da go the hoidong trung lap",
  `hostChecks=${JSON.stringify(hostChecks)} hoidongRemoved=${hoidongRemovedFromMenu}`
);

// D4: PostgreSQL 16 Migration 007 — Tang 1 Ca nhan (Import -> List -> Delete sach)
let createdQid = "";
try {
  const imp = await api(jwt, "POST", "/v1/qbank/personal/import", {
    subject_group: "TOAN",
    grade: 8,
    items: [{
      type: "mc",
      level: "NB",
      stem_html: "[V88_ACCEPT_TEST] 1 + 1 = ?",
      options: ["1", "2", "3", "4"],
      correct_index: 1
    }]
  });
  createdQid = imp.json?.items?.[0]?.question_id || "";
  const lst = await api(jwt, "GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8");
  const found = (lst.json?.items || []).some(x => x.question_id === createdQid);
  const del = createdQid ? await api(jwt, "DELETE", `/v1/qbank/tier/questions/${createdQid}`) : { status: 0 };
  check(
    "D4_PG16_MIGRATION_007_TIER1_CRUD",
    imp.status === 201 && Boolean(createdQid) && lst.status === 200 && found && del.status === 200,
    `Import(201) -> List(found) -> Delete(200) thanh cong tren PG 16 (${imp.ms}ms), 0 du lieu rac`,
    `imp=${imp.status} lst=${lst.status} found=${found} del=${del.status} body=${imp.txt.slice(0, 140)}`
  );
} catch (e) {
  check("D4_PG16_MIGRATION_007_TIER1_CRUD", false, "", String(e.message || e));
}

// D5: PostgreSQL 16 Migration 007 — Tang 3 Ma tran Mu (0 byte noi dung)
const mat = await api(jwt, "GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8");
const matTxt = JSON.stringify(mat.json?.items || []);
const blindClean = !matTxt.includes('"stem_html"') && !matTxt.includes('"answer_payload"');
check(
  "D5_PG16_TIER3_BLIND_MATRIX",
  mat.status === 200 && mat.json?.mode === "matrix" && blindClean,
  `HTTP 200 (${mat.ms}ms) • count=${mat.json?.count ?? 0} • 0 byte stem_html/answer_payload`,
  `HTTP ${mat.status} (${mat.txt.slice(0, 140)})`
);

// D6: PostgreSQL 16 Migration 008 — So do phan phong & PROCTOR_DUTY_LOCK
const [rp, dt] = await Promise.all([
  api(jwt, "GET", "/v1/council/room-plans"),
  api(jwt, "GET", "/v1/duty/my-status")
]);
check(
  "D6_PG16_MIGRATION_008_COUNCIL_DUTY",
  rp.status === 200 && dt.status === 200 && dt.json?.ok === true,
  `room-plans=200 (count=${rp.json?.count ?? 0}) • duty/my-status=200 (locked=${dt.json?.locked})`,
  `rp=${rp.status} (${rp.txt.slice(0, 100)}) | dt=${dt.status} (${dt.txt.slice(0, 100)})`
);

// D7: Lap Ket sat Nguon 2 (1 tep Word) o che do dien tap (is_drill: true) -> tu don sach
const dw = await api(jwt, "POST", "/v1/vaults/assemble-direct-word", {
  title: "[V88_DRILL_ACCEPT] Kiem dinh Word truc tiep",
  subject_code: "TOAN",
  grade: 8,
  codes_per_shift: 2,
  duration_min: 15,
  visibility_mode: "STRICT_BLIND",
  is_drill: true,
  items: [
    { type: "mc", level: "NB", stem_html: "2 x 3 = ?", options: ["5", "6", "7", "8"], correct_index: 1 }
  ]
});
const cln = await api(jwt, "POST", "/v1/vaults/cleanup-drills", {});
check(
  "D7_DIRECT_WORD_VAULT_DRILL_AND_CLEANUP",
  dw.status === 201 && Boolean(dw.json?.room_code) && dw.json?.shifts?.[0]?.exam_codes?.length === 2 && cln.status === 200,
  `room=${dw.json?.room_code} • codes=${(dw.json?.shifts?.[0]?.exam_codes || []).join(",")} • cleanup-drills=200`,
  `dw=${dw.status} (${dw.txt.slice(0, 140)}) | cln=${cln.status}`
);

console.log(`=== KET QUA NGHIEM THU PRODUCTION v8.8: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);