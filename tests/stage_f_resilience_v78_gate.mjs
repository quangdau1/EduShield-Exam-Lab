import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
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

console.log("=== CONG 15: STAGE F v7.8 RESILIENCE & ANTI-CHEAT (SINGLE-SESSION, LAN ESSAY, IDEMPOTENT+DEADLINE, F5 RESUME, RATE-LIMIT 429 & RADAR) ===");

const JWT_SECRET = "gate15-jwt-secret";
const store = new MemoryRlsStore();
const seedCtx = { school_id: "sch_R15", uid: "u_admin" };
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính $4 + 5$:", options_json: ["$8$", "$9$", "$10$", "$11$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "9" }
});
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải $2x = 10$." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [{ id: "c1", label: "Tim x=5", max_pts: 1.5, keywords: ["5"] }] },
    hdg_html: "+ x = 5: 1.5"
  }
});

const attemptsByText = new Map();
const flakyAiProvider = async ({ answerText }) => {
  const k = String(answerText || "").slice(0, 20);
  const n = (attemptsByText.get(k) || 0) + 1;
  attemptsByText.set(k, n);
  if (n === 1) throw new Error("SIMULATED_GEMINI_503_OVERLOAD");
  return { raw_score: 1.5, max_score: 1.5, confidence: 0.94, criteria_scores: [{ criterion_id: "c1", label: "Tim x=5", score: 1.5, max: 1.5, evidence: "Retry OK" }] };
};

const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, aiProvider: flakyAiProvider });
await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
const cloudUrl = `http://127.0.0.1:${cloudSrv.address().port}`;

const relaySrv = createCampusRelayServer({ relayId: "relay_r15", cloudBaseUrl: cloudUrl });
await new Promise(r => relaySrv.listen(0, "127.0.0.1", r));
const relayUrl = `http://127.0.0.1:${relaySrv.address().port}`;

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

const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_R15", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);

const jfetch = async (base, m, u, tok, body = null, extraHeaders = {}) => {
  const h = { ...extraHeaders };
  if (tok) h["Authorization"] = `Bearer ${tok}`;
  if (body !== null) h["Content-Type"] = "application/json";
  const r = await fetch(base + u, { method: m, headers: h, body: body !== null ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json(), headers: r.headers };
};

const rAsm = await jfetch(cloudUrl, "POST", "/v1/vaults/assemble", adminJwt, {
  title: "Resilience R15", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: true,
  cells: [
    { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vid = rAsm.json.vault_id;
const rc  = rAsm.json.room_code;
await jfetch(cloudUrl, "POST", `/v1/vaults/${vid}/release-shift`, adminJwt, { shift_no: 1 });

// R1
const j1 = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
const j1Dup = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
const j1Hijack = await jfetch(cloudUrl, "POST", "/v1/sessions/start", j1.json.student_token, { room_code: rc, shift_no: 1, student_sbd: "8A99", class_id: "8A" });
const j2 = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A02", class_id: "8A" });
const j1CrossSess = await jfetch(cloudUrl, "POST", `/v1/sessions/${j2.json.session_id}/heartbeat`, j1.json.student_token, { lease_id: j2.json.lease_id, draft_answers: {} });
check(
  "R1: Khoa don nhat SBD (vao lan 2 bi chan 409) & khoa JWT bound_session_id (chan /start 403 & chan thao tac cheo phien 403)",
  j1.status === 201 && j1Dup.status === 409 && j1Hijack.status === 403 && j1CrossSess.status === 403,
  JSON.stringify({ j1: j1.status, j1Dup: j1Dup.status, j1Hijack: j1Hijack.status, j1CrossSess: j1CrossSess.status })
);

// R2
const qMc = j1.json.questions.find(q => q.q_type === "mc");
const qEs = j1.json.questions.find(q => q.q_type === "essay");
await jfetch(relayUrl, "POST", "/lan/admin/prefetch", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
await jfetch(relayUrl, "POST", "/lan/admin/unlock-key", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
const lanS = await jfetch(relayUrl, "POST", "/lan/sessions/start", "", { room_code: rc, shift_no: 1, student_sbd: "8A77", class_id: "8A" });
await jfetch(relayUrl, "POST", `/lan/sessions/${lanS.json.session_id}/submit`, "", {
  lease_id: lanS.json.lease_id, answers: { [qMc.question_id]: 1 },
  essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "R15_LAN_ESSAY_OK x = 5" } } }
});
const lanSub2 = await jfetch(relayUrl, "POST", `/lan/sessions/${lanS.json.session_id}/submit`, "", {
  lease_id: lanS.json.lease_id, answers: { [qMc.question_id]: 0 }
});
await jfetch(relayUrl, "POST", "/lan/admin/sync-to-cloud", "", { vault_id: vid, cloud_token: adminJwt });
await cloudSrv.__gradingPool.drain(2000);
const qAfterLan = await jfetch(cloudUrl, "GET", `/v1/grading/queue?vault_id=${vid}`, adminJwt);
const poolStats = cloudSrv.__gradingPool.stats();
check(
  "R2: Campus Relay LAN cap Ma Phach PH-..., giu nguyen 100% bai Tu luan (idempotent), dong bo Cloud & Retry/Backoff AI tu cuu loi 503 thanh cong",
  String(lanS.json.phach_id || "").startsWith("PH-") && lanSub2.json.idempotent === true &&
  JSON.stringify(qAfterLan.json).includes("R15_LAN_ESSAY_OK") && poolStats.retried >= 1 && poolStats.failed === 0,
  JSON.stringify({ phach: lanS.json.phach_id, idemp: lanSub2.json.idempotent, found: JSON.stringify(qAfterLan.json).includes("R15_LAN_ESSAY_OK"), poolStats })
);

// R3
const [sA, sB] = await Promise.all([
  jfetch(cloudUrl, "POST", `/v1/sessions/${j1.json.session_id}/submit`, j1.json.student_token, {
    lease_id: j1.json.lease_id, answers: { [qMc.question_id]: 1 },
    essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "x = 5" } } }
  }),
  jfetch(cloudUrl, "POST", `/v1/sessions/${j1.json.session_id}/submit`, j1.json.student_token, {
    lease_id: j1.json.lease_id, answers: { [qMc.question_id]: 1 },
    essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "x = 5" } } }
  })
]);
const j1RejoinAfterSub = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });

const s2Row = store.sessions.get(j2.json.session_id);
s2Row.server_deadline_ms = Date.now() - 60000;
const s2Late = await jfetch(cloudUrl, "POST", `/v1/sessions/${j2.json.session_id}/submit`, j2.json.student_token, {
  lease_id: j2.json.lease_id, answers: { [qMc.question_id]: 1 }
});
check(
  "R3: Bam dup /submit tra dung 1 submission_id (idempotent), cam thi lai 409 & nop qua server_deadline_ms bi gan co late_submission (khong chap nhan sua dap an tre)",
  sA.status === 200 && sB.status === 200 && sA.json.submission.submission_id === sB.json.submission.submission_id && (sA.json.idempotent || sB.json.idempotent) &&
  j1RejoinAfterSub.status === 409 && s2Late.json.late_submission === true && Number(s2Late.json.submission.objective_score) === 0,
  JSON.stringify({ idA: sA.json.submission?.submission_id, idB: sB.json.submission?.submission_id, rejoin: j1RejoinAfterSub.status, late: s2Late.json.late_submission, lateScore: s2Late.json.submission?.objective_score })
);

// R4
const natOk = await Promise.all(
  Array.from({ length: 15 }, (_, i) => jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: `NAT${i}`, class_id: "8A" }, { "x-forwarded-for": "10.0.1.10" }))
);
let got429 = false;
for (let i = 0; i < 16; i++) {
  const rb = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: "ES-XXXX", shift_no: 1, student_sbd: "ATK" }, { "x-forwarded-for": "10.0.9.99" });
  if (rb.status === 429) { got429 = true; break; }
}
check(
  "R4: Rate-Limit NAT truong hoc (15 HS vao DUNG ma tren cung 1 IP NAT -> 15/15 201 OK; IP do ma SAI >12 lan -> chan 429)",
  natOk.every(x => x.status === 201) && got429,
  JSON.stringify({ natOkCnt: natOk.filter(x => x.status === 201).length, got429 })
);

// R5
const nat0 = natOk[0].json;
await jfetch(cloudUrl, "POST", `/v1/sessions/${nat0.session_id}/heartbeat`, nat0.student_token, { lease_id: nat0.lease_id, draft_answers: { [qMc.question_id]: 1 } });
const nat1Row = store.sessions.get(natOk[1].json.session_id);
nat1Row.last_heartbeat_at = new Date(Date.now() - 90000).toISOString();
const rRadar = await jfetch(cloudUrl, "GET", `/v1/sessions?vault_id=${vid}`, adminJwt);
const fOnline = rRadar.json.items.find(x => x.session_id === nat0.session_id);
const fStale  = rRadar.json.items.find(x => x.session_id === natOk[1].json.session_id);
const fSub    = rRadar.json.items.find(x => x.session_id === j1.json.session_id);
check(
  "R5: Radar Giam thi thoi gian thuc phan loai chinh xac ONLINE (answered_count=1), STALE (>45s mat tin hieu) & SUBMITTED",
  fOnline?.connection_state === "ONLINE" && fOnline?.answered_count === 1 && fStale?.connection_state === "STALE" && fSub?.connection_state === "SUBMITTED",
  JSON.stringify({ fOnline, fStale, fSub })
);

// R6
const exe = findBrowser();
const dbgPort = 24700 + Math.floor(Math.random() * 300);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate15");
fs.rmSync(tmpProfile, { recursive: true, force: true });
const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
  `${webUrl}/index-v2.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_rc=${encodeURIComponent(rc)}&v7_sch=sch_R15`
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
  let msgId = 1;
  const pending = new Map();
  ws.onmessage = ev => { const d = JSON.parse(ev.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = msgId++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable");
  await send("Page.enable");
  const evalJs = async expr => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }))?.result?.result?.value;
  const waitUntil = async (expr, tries = 50) => { for (let i = 0; i < tries; i++) { if (await evalJs(expr)) return true; await new Promise(r => setTimeout(r, 120)); } return false; };

  await waitUntil("Boolean(window.__esV7Exam && document.getElementById('btnV7Start'))");
  await evalJs(`(async () => {
    document.getElementById("v7Sbd").value = "8A55";
    document.getElementById("v7ClassId").value = "8A";
    await window.__esV7Exam.startV7Exam();
    document.querySelector(".opt-btn").click();
    const ta = document.querySelector(".js-v7-essay-txt");
    ta.value = "F5_SURVIVED_ESSAY_DRAFT";
    ta.dispatchEvent(new Event("input"));
  })()`);
  await new Promise(r => setTimeout(r, 250));
  await send("Page.reload", { ignoreCache: false });
  const survived = await waitUntil("document.getElementById('examScreen') && getComputedStyle(document.getElementById('examScreen')).display === 'block' && document.querySelectorAll('.opt-btn.selected').length === 1 && document.querySelector('.js-v7-essay-txt')?.value === 'F5_SURVIVED_ESSAY_DRAFT'");
  check("R6: Chrome that HS bam F5 giua gio -> tu dong khoi phuc nguyen de thi, dap an MC & van ban Tu luan dang go do", Boolean(survived));
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  webSrv.close(); relaySrv.close(); cloudSrv.close();
  await new Promise(r => setTimeout(r, 250));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 15 (STAGE F v7.8 RESILIENCE & ANTI-CHEAT): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);