import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore, PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { createCampusRelayServer } from "../services/campus-relay/src/relay-server.js";

const root = process.cwd();
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

function findBrowser() {
  const cands = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  return cands.find(p => fs.existsSync(p)) || "";
}

console.log("=== CONG 16: STAGE G v7.9 PRODUCTION SURVIVAL (PG PARITY + GLOBAL ROOM DIR, LAN WAL, AI RECONCILE, OOM 413, CSV SANITIZE & CANVAS JPEG) ===");

// P1: PostgresRlsStore parity + global room_code_directory + sql_bundle_all.sql Migration 004
{
  const sqlBundle = fs.readFileSync(path.join(root, "deploy/managed-cloud/sql_bundle_all.sql"), "utf8");
  const queries = [];
  const mockClient = {
    async query(sql, params) {
      const q = String(sql);
      queries.push({ q, params: params || [] });
      if (/FROM room_code_directory/i.test(q)) return { rows: [{ school_id: "sch_P16", vault_id: "v16" }], rowCount: 1 };
      if (/FROM exam_vaults/i.test(q)) return { rows: [{ vault_id: "v16", school_id: "sch_P16", seal_manifest: { room_code: "ES-P16A" }, shift_packs_json: [], reserve_pack_json: null }], rowCount: 1 };
      return { rows: [{ session_id: "s16", submission_id: "sub16" }], rowCount: 1 };
    },
    release() {}
  };
  const pg = new PostgresRlsStore({ async connect() { return mockClient; } });
  const ctx = { school_id: "sch_P16", uid: "u16" };
  await pg.saveVault(ctx, { vault_id: "v16", academic_year_id: "2026-2027", scope_id: "school", visibility_mode: "STRICT_BLIND", room_code: "ES-P16A", seal_manifest: { room_code: "ES-P16A" }, policy_snapshot: {}, shift_packs: [] });
  await pg.saveSession(ctx, { session_id: "s16", vault_id: "v16", shift_no: 1, exam_code: "101", student_sbd: "8A01", class_id: "8A", active_lease_id: "l16", watermark_code: "WM", phach_id: "PH-1616", server_deadline_ms: Date.now() + 60000, last_heartbeat_at: new Date().toISOString(), answered_count: 2, draft_answers: {}, draft_essay_answers: { q2: { typed_content: { body: "ok" } } }, status: "ACTIVE" });
  await pg.saveSubmission(ctx, { submission_id: "sub16", session_id: "s16", vault_id: "v16", student_sbd: "8A01", class_id: "8A", phach_id: "PH-1616", objective_score: 5, total_score: 5, late_submission: true, grading_state: "FINALIZED" });
  const foundGlobal = await pg.findVaultByRoomCodeGlobal("ES-P16A", "");

  const sessSql = queries.find(x => /INSERT INTO exam_sessions/i.test(x.q))?.q || "";
  const subSql  = queries.find(x => /INSERT INTO submissions/i.test(x.q))?.q || "";
  const dirSql  = queries.find(x => /INSERT INTO room_code_directory/i.test(x.q))?.q || "";
  check(
    "P1: PostgresRlsStore & sql_bundle_all.sql dong bo 100% truong v7.8 + bang room_code_directory tra ES-XXXX khong can QR school_id",
    Boolean(dirSql && sessSql.includes("server_deadline_ms") && sessSql.includes("draft_essay_answers_json") && sessSql.includes("phach_id") && subSql.includes("late_submission") && foundGlobal?.vault_id === "v16" && sqlBundle.includes("room_code_directory") && sqlBundle.includes("late_submission")),
    JSON.stringify({ dirOk: Boolean(dirSql), found: foundGlobal?.vault_id })
  );
}

// Setup Cloud Core + Web cho P2..P6
const JWT_SECRET = "gate16-jwt-secret";
const store = new MemoryRlsStore();
const seedCtx = { school_id: "sch_P16", uid: "u_admin" };
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "c".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính $7 + 8$:", options_json: ["$14$", "$15$", "$16$", "$17$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "15" }
});
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "d".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải $2x = 10$." },
  keys: { answer_payload: {}, structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [{ id: "c1", label: "Tim x=5", max_pts: 1.5, keywords: ["5"] }] }, hdg_html: "+ x = 5: 1.5" }
});

const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET });
await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
const cloudUrl = `http://127.0.0.1:${cloudSrv.address().port}`;

const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
const webSrv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, "hosting_public", u === "/" ? "index-v2.html" : u);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => webSrv.listen(0, "127.0.0.1", r));
const webUrl = `http://127.0.0.1:${webSrv.address().port}`;
const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_P16", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);

const jfetch = async (base, m, u, tok, body = null) => {
  const h = {};
  if (tok) h["Authorization"] = `Bearer ${tok}`;
  if (body !== null) h["Content-Type"] = "application/json";
  const r = await fetch(base + u, { method: m, headers: h, body: body !== null ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined });
  const text = await r.text();
  let json = {}; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
};

const rAsm = await jfetch(cloudUrl, "POST", "/v1/vaults/assemble", adminJwt, {
  title: "Survival P16", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: false,
  cells: [
    { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vid = rAsm.json.vault_id;
const rc  = rAsm.json.room_code;
await jfetch(cloudUrl, "POST", `/v1/vaults/${vid}/release-shift`, adminJwt, { shift_no: 1 });

// P2: Campus Relay Append-Only WAL song sot qua sap nguon & danh dau SYNCED chong gui trung
const walDir = path.join(root, "_backups/_tmp_gate16_wal");
fs.rmSync(walDir, { recursive: true, force: true });
let r1 = createCampusRelayServer({ relayId: "relay_p16", cloudBaseUrl: cloudUrl, dataDir: walDir });
await new Promise(r => r1.listen(0, "127.0.0.1", r));
const r1Url = `http://127.0.0.1:${r1.address().port}`;
await jfetch(r1Url, "POST", "/lan/admin/prefetch", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
await jfetch(r1Url, "POST", "/lan/admin/unlock-key", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
const lanS = await jfetch(r1Url, "POST", "/lan/sessions/start", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
const qMc = lanS.json.questions.find(q => q.q_type === "mc");
const qEs = lanS.json.questions.find(q => q.q_type === "essay");
await jfetch(r1Url, "POST", `/lan/sessions/${lanS.json.session_id}/submit`, "", {
  lease_id: lanS.json.lease_id, answers: { [qMc.question_id]: 1 },
  essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "WAL_SURVIVED x = 5" } } }
});
r1.close(); // Sap nguon!

let r2 = createCampusRelayServer({ relayId: "relay_p16", cloudBaseUrl: cloudUrl, dataDir: walDir });
await new Promise(r => r2.listen(0, "127.0.0.1", r));
const r2Url = `http://127.0.0.1:${r2.address().port}`;
const hAfterCrash = await jfetch(r2Url, "GET", "/lan/health", "");
const syncRes = await jfetch(r2Url, "POST", "/lan/admin/sync-to-cloud", "", { vault_id: vid, cloud_token: adminJwt });
r2.close(); // Restart lan 2 sau khi da sync -> pending phai la 0!

let r3 = createCampusRelayServer({ relayId: "relay_p16", cloudBaseUrl: cloudUrl, dataDir: walDir });
await new Promise(r => r3.listen(0, "127.0.0.1", r));
const hAfterSync = await jfetch(`http://127.0.0.1:${r3.address().port}`, "GET", "/lan/health", "");
r3.close();
fs.rmSync(walDir, { recursive: true, force: true });
check(
  "P2: Campus Relay LAN Append-Only WAL song sot qua sap nguon (pending=1 -> sync Cloud 1 bai -> restart lan 2 pending=0)",
  hAfterCrash.json.wal_enabled === true && hAfterCrash.json.pending_sync_submissions === 1 && syncRes.json.synced_count === 1 && hAfterSync.json.pending_sync_submissions === 0,
  JSON.stringify({ crash: hAfterCrash.json, sync: syncRes.json, after: hAfterSync.json })
);

// P3: POST /v1/grading/reconcile tu quet phuc hoi bai AWAITING_ESSAY_GRADING con ton chua co grading_job
const recRes = await jfetch(cloudUrl, "POST", "/v1/grading/reconcile", adminJwt, { vault_id: vid });
await cloudSrv.__gradingPool.drain(1500);
const qAfterRec = await jfetch(cloudUrl, "GET", `/v1/grading/queue?vault_id=${vid}`, adminJwt);
check(
  "P3: POST /v1/grading/reconcile tu quet phuc hoi bai tu luan con ton (requeued=1 -> queue co du bai 'WAL_SURVIVED')",
  recRes.status === 200 && recRes.json.requeued_count === 1 && qAfterRec.json.count === 1 && JSON.stringify(qAfterRec.json).includes("WAL_SURVIVED"),
  JSON.stringify({ rec: recRes.json, qCnt: qAfterRec.json.count })
);

// P4: Chong OOM DoS (HTTP 413 Payload Too Large voi 6MB tren /join-room; cho phep 1MB tren /v1/storage/assets)
const r413 = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", JSON.stringify({ room_code: rc, student_sbd: "BIG", junk: "A".repeat(6 * 1024 * 1024) }));
const rAsset1Mb = await jfetch(cloudUrl, "POST", "/v1/storage/assets", adminJwt, { content_type: "image/jpeg", category: "student_essays", data_base64: Buffer.alloc(700 * 1024, 0x41).toString("base64") });
check(
  "P4: Chong OOM DoS (6MB tren /join-room bi chan HTTP 413 PAYLOAD_TOO_LARGE; tai anh 700KB tren /storage/assets van 201 OK)",
  r413.status === 413 && r413.json.error === "PAYLOAD_TOO_LARGE" && rAsset1Mb.status === 201,
  JSON.stringify({ r413: r413.status, rAsset: rAsset1Mb.status })
);

// P5: Chong CSV Formula Injection (=HYPERLINK bi boc nhay don ')
await jfetch(cloudUrl, "POST", "/v1/interop/rosters/import", adminJwt, {
  csv: 'SBD,Họ và tên,Lớp\n8A01,=HYPERLINK("http://evil","x"),8A'
});
const rCsv = await jfetch(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vid}&class_id=8A&column=GK1`, adminJwt);
check(
  "P5: Chong CSV Formula Injection (=HYPERLINK bi vo hieu hoa bang dau nhay don truoc khi xuat Excel)",
  rCsv.status === 200 && !rCsv.text.includes(',=HYPERLINK(') && !rCsv.text.includes(',"=HYPERLINK('),
  rCsv.text.slice(0, 180)
);

// P6: Chrome that — Nen anh 2400x1800 -> JPEG chuan FFD8..FFD9 & su kien 'online' tu dung man hinh Bien lai
const exe = findBrowser();
const dbgPort = 25700 + Math.floor(Math.random() * 300);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate16");
fs.rmSync(tmpProfile, { recursive: true, force: true });
const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
  `${webUrl}/index-v2.html`
], { stdio: "ignore" });
let ws = null;
try {
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      target = list.find(x => x.type === "page" && x.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 1; const pending = new Map();
  ws.onmessage = ev => { const d = JSON.parse(ev.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = msgId++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable"); await send("Page.enable");
  const evalJs = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r?.result?.exceptionDetails) return { __err: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    return r?.result?.result?.value;
  };
  const waitUntil = async (expr, tries = 50) => { for (let i = 0; i < tries; i++) { if (await evalJs(expr)) return true; await new Promise(r => setTimeout(r, 120)); } return false; };

  await waitUntil("Boolean(window.__esV7Exam && window.__esV7Exam.compressAndCheckBlur)");
  const cvRes = await evalJs(`(async () => {
    const cv = document.createElement("canvas");
    cv.width = 2400; cv.height = 1800;
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, 2400, 1800);
    g.fillStyle = "#111"; g.font = "bold 72px Arial";
    for (let y = 120; y < 1700; y += 160) g.fillText("Bai lam giai phuong trinh 2x = 10 => x = 5", 100, y);
    const blob = await new Promise(res => cv.toBlob(b => res(b), "image/jpeg", 0.92));
    const file = new File([blob], "bai_lam_lon.jpg", { type: "image/jpeg" });
    const out = await window.__esV7Exam.compressAndCheckBlur(file, 1600, 0.78);
    const bin = atob(out.data_base64);
    return {
      width: out.width, height: out.height, compKb: Math.round(bin.length / 1024),
      soiOk: bin.charCodeAt(0) === 0xFF && bin.charCodeAt(1) === 0xD8,
      eoiOk: bin.charCodeAt(bin.length - 2) === 0xFF && bin.charCodeAt(bin.length - 1) === 0xD9,
      blurScore: out.blur_score
    };
  })()`);
  const idxHtml = fs.readFileSync(path.join(root, "hosting_public/index-v2.html"), "utf8") + "\n" + fs.readFileSync(path.join(root, "hosting_public/portal/shared/exam-runtime-v7.js"), "utf8");
  const hasOnlineReceipt = idxHtml.includes("renderSubmitReceipt(res && (res.submission || res))");
  check(
    "P6: Chrome that nen anh 2400x1800 -> JPEG chuan (1600x1200, SOI=FFD8, EOI=FFD9, <300KB) & Online Outbox tu dung Bien lai",
    Boolean(cvRes && !cvRes.__err && cvRes.width === 1600 && cvRes.soiOk && cvRes.eoiOk && cvRes.compKb > 5 && cvRes.compKb < 300 && hasOnlineReceipt),
    JSON.stringify({ cvRes, hasOnlineReceipt })
  );
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  webSrv.close(); cloudSrv.close();
  await new Promise(r => setTimeout(r, 250));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 16 (STAGE G v7.9 PRODUCTION SURVIVAL): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);