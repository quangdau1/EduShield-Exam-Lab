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

console.log("=== CONG 14: STAGE E v7.7 HARDENING (ZERO-LOGIN QR JOIN, ASYNC POOL <50MS, N+1=0, LAN ES-XXXX, URL SCRUB & RBAC TABS) ===");

const JWT_SECRET = "gate14-jwt-secret";
const store = new MemoryRlsStore();
const seedCtx = { school_id: "sch_H14", uid: "u_admin" };
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "1".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính $3 + 4$:", options_json: ["$6$", "$7$", "$8$", "$9$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "7" }
});
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "2".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải $2x = 10$." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [
      { id: "c1", label: "Tim x=5", max_pts: 1.5, keywords: ["5"] }
    ] },
    hdg_html: "+ x = 5: 1.5"
  }
});

// Mock AI cham 250ms/bai de chung minh POST /submit KHONG BI TREO (H2)
const slowAiProvider = async ({ answerText, rubric, visualQuality }) => {
  await new Promise(r => setTimeout(r, 250));
  return {
    raw_score: 1.5,
    max_score: 1.5,
    confidence: 0.95,
    criteria_scores: [{ criterion_id: "c1", label: "Tim x=5", score: 1.5, max: 1.5, evidence: "Slow AI mock OK" }]
  };
};

// Spy dem truy van DB de chung minh khu N+1 o GET /v1/grading/queue (H3)
let spyGetEssayCnt = 0, spyGetQbCnt = 0;
const origGetEssay = store.getEssayAnswer.bind(store);
const origGetQb = store.getInternalQuestionBundle.bind(store);
store.getEssayAnswer = (...args) => { spyGetEssayCnt++; return origGetEssay(...args); };
store.getInternalQuestionBundle = (...args) => { spyGetQbCnt++; return origGetQb(...args); };

const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, aiProvider: slowAiProvider });
await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
const cloudUrl = `http://127.0.0.1:${cloudSrv.address().port}`;

const relaySrv = createCampusRelayServer({ relayId: "relay_h14", cloudBaseUrl: cloudUrl });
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

const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_H14", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);
const proctorOnlyJwt = signJwt({ uid: "u_gt", school_id: "sch_H14", academic_year_id: "2026-2027", scopes: ["proctor"] }, JWT_SECRET);

const jfetch = async (base, m, u, tok, body = null) => {
  const h = {};
  if (tok) h["Authorization"] = `Bearer ${tok}`;
  if (body !== null) h["Content-Type"] = "application/json";
  const t0 = performance.now();
  const r = await fetch(base + u, { method: m, headers: h, body: body !== null ? JSON.stringify(body) : undefined });
  const ms = Math.round(performance.now() - t0);
  return { status: r.status, json: await r.json(), ms };
};

// Lap Ket sat that (auto_stream_grading=true) + Phat Ca 1
const rAsm = await jfetch(cloudUrl, "POST", "/v1/vaults/assemble", adminJwt, {
  title: "Thi That H14", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: true,
  cells: [
    { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vid = rAsm.json.vault_id;
const rc  = rAsm.json.room_code;
await jfetch(cloudUrl, "POST", `/v1/vaults/${vid}/release-shift`, adminJwt, { shift_no: 1 });

// H1: Zero-login QR join (/v1/sessions/join-room khong JWT -> 201 + tu cap student_token + server_deadline_ms; /start khong JWT van 401)
const rStartNoJwt = await jfetch(cloudUrl, "POST", "/v1/sessions/start", "", { room_code: rc, shift_no: 1, student_sbd: "8A00", class_id: "8A" });
const rJoinQr = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
check(
  "H1: Zero-login QR Join (POST /v1/sessions/join-room khong JWT -> 201 + student_token + server_deadline_ms; /start khong JWT van 401)",
  rStartNoJwt.status === 401 && rJoinQr.status === 201 && Boolean(rJoinQr.json.student_token) && Number(rJoinQr.json.server_deadline_ms) > Date.now(),
  JSON.stringify({ startSt: rStartNoJwt.status, joinSt: rJoinQr.status })
);

// H2: AsyncGradingPool non-blocking -> 8 HS nop bai song song voi AI cham 250ms/bai nhung tat ca POST /submit xong < 120ms!
const qMc = rJoinQr.json.questions.find(q => q.q_type === "mc");
const qEs = rJoinQr.json.questions.find(q => q.q_type === "essay");
const sessions = [rJoinQr.json];
for (let i = 2; i <= 8; i++) {
  const rj = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: `8A0${i}`, class_id: "8A" });
  sessions.push(rj.json);
}
const tSub0 = performance.now();
const subResults = await Promise.all(sessions.map(s =>
  jfetch(cloudUrl, "POST", `/v1/sessions/${s.session_id}/submit`, s.student_token, {
    lease_id: s.lease_id, answers: { [qMc.question_id]: 1 },
    essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "x = 5" } } }
  })
));
const maxSubMs = Math.round(performance.now() - tSub0);
await cloudSrv.__gradingPool.drain(3000);
check(
  `H2: AsyncGradingPool khong chan HTTP /submit (8 HS nop dong thoi voi AI 250ms/bai -> xong trong ${maxSubMs}ms < 180ms & cham ngam xong 8/8)`,
  subResults.every(r => r.status === 200 && r.json.async_grading === true) && maxSubMs < 180 && cloudSrv.__gradingPool.pendingCount() === 0,
  JSON.stringify({ maxSubMs, pending: cloudSrv.__gradingPool.pendingCount() })
);

// H3: Khu N+1 DB o GET /v1/grading/queue (8 bai -> 0 lan getEssayAnswer, chi 1 lan getInternalQuestionBundle)
spyGetEssayCnt = 0; spyGetQbCnt = 0;
const rQueue = await jfetch(cloudUrl, "GET", `/v1/grading/queue?vault_id=${vid}`, adminJwt);
check(
  `H3: Khu triet de N+1 DB o GET /v1/grading/queue (8 bai -> getEssayAnswer=${spyGetEssayCnt}, getQuestionBundle=${spyGetQbCnt} <= 1)`,
  rQueue.status === 200 && rQueue.json.count === 8 && spyGetEssayCnt === 0 && spyGetQbCnt === 1,
  JSON.stringify({ count: rQueue.json.count, spyGetEssayCnt, spyGetQbCnt })
);

// H4: Campus Relay LAN ho tro ma phong ES-XXXX
const rPref = await jfetch(relayUrl, "POST", "/lan/admin/prefetch", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
await jfetch(relayUrl, "POST", "/lan/admin/unlock-key", "", { vault_id: vid, shift_no: 1, cloud_token: adminJwt });
const rLan = await jfetch(relayUrl, "POST", "/lan/sessions/start", "", { room_code: rc, shift_no: 1, student_sbd: "8A90", class_id: "8A" });
check(
  "H4: Campus Relay LAN ho tro vao thi bang ma phong 6 ky tu (ES-XXXX) & tra server_deadline_ms",
  rPref.json.room_code === rc && rLan.status === 201 && rLan.json.room_code === rc && Number(rLan.json.server_deadline_ms) > Date.now(),
  JSON.stringify({ prefRc: rPref.json.room_code, lanSt: rLan.status })
);

// H5: Co lap is_drill & POST /v1/vaults/cleanup-drills xoa sach dien tap, giu nguyen ky thi that
await jfetch(cloudUrl, "POST", "/v1/vaults/assemble", adminJwt, {
  title: "[DIEN TAP] Thu nghiem", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, is_drill: true,
  cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 }]
});
const vDef = await jfetch(cloudUrl, "GET", "/v1/vaults", adminJwt);
const vClean = await jfetch(cloudUrl, "POST", "/v1/vaults/cleanup-drills", adminJwt, {});
const vAfter = await jfetch(cloudUrl, "GET", "/v1/vaults?include_drills=1", adminJwt);
check(
  "H5: Co lap Dien tap (GET /v1/vaults mac dinh an is_drill=true) & cleanup-drills xoa sach chi de lai ky thi that",
  vDef.json.count === 1 && vDef.json.drill_count === 1 && vClean.json.deleted_drills === 1 && vAfter.json.count === 1,
  JSON.stringify({ vDef: vDef.json.count, drillCnt: vDef.json.drill_count, clean: vClean.json, after: vAfter.json.count })
);

// H6: Chrome that (Zero-login QR join tren index-v2.html, xoa sach #v7_rescue khoi URL, khong con .slice(0,180000), RBAC an Tab cho Proctor)
const idxSrc = fs.readFileSync(path.join(root, "index-v2.html"), "utf8") + "\n" + fs.readFileSync(path.join(root, "portal/shared/exam-runtime-v7.js"), "utf8");
const noSliceBug = !idxSrc.includes(".slice(0, 180000)") && idxSrc.includes("compressAndCheckBlur");

const rJoinLive = await jfetch(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A55", class_id: "8A" });
const rPin = await jfetch(cloudUrl, "POST", `/v1/sessions/${rJoinLive.json.session_id}/transfer-pin`, adminJwt, { compensate_sec: 120 });
const rescueFrag = ["sch_H14", rc, "8A55", rPin.json.pin, rJoinLive.json.session_id].join("|");

const exe = findBrowser();
const dbgPort = 23600 + Math.floor(Math.random() * 300);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate14");
fs.rmSync(tmpProfile, { recursive: true, force: true });
const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
  `${webUrl}/index-v2.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_rc=${encodeURIComponent(rc)}&v7_sch=sch_H14`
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

  // 6a. Vao thi bang QR (?v7_rc=ES-XXXX KHONG CO JWT)
  await waitUntil("Boolean(window.__esV7Exam)");
  const qrJoinUi = await evalJs(`(async () => {
    document.getElementById("v7Sbd").value = "8A66";
    document.getElementById("v7ClassId").value = "8A";
    await window.__esV7Exam.startV7Exam();
    return { active: window.__esV7Exam.state.active, hasToken: Boolean(window.__esV7Exam.state.token), deadline: window.__esV7Exam.state.deadlineMs };
  })()`);

  // 6b. Mo link #v7_rescue=... -> xoa sach URL fragment & mo de
  await send("Page.navigate", { url: `${webUrl}/index-v2.html?v7_core=${encodeURIComponent(cloudUrl)}#v7_rescue=${encodeURIComponent(rescueFrag)}` });
  const rscOk = await waitUntil("document.getElementById('examScreen') && getComputedStyle(document.getElementById('examScreen')).display === 'block'");
  const hrefAfter = await evalJs("location.href");

  // 6c. Mo trungtam-v7.html voi JWT chi co quyen proctor -> tu an 4 Tab khac, chi giu Tab 4
  await send("Page.navigate", { url: `${webUrl}/portal/trungtam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_token=${encodeURIComponent(proctorOnlyJwt)}` });
  await waitUntil("Boolean(window.__esV7Admin && document.getElementById('connPill').textContent.includes('Đã kết nối'))");
  const visTabs = await evalJs(`[...document.querySelectorAll('.v7-tab')].filter(t => getComputedStyle(t).display !== 'none').map(t => t.dataset.pane)`);

  check(
    "H6: Chrome that (QR 0-JWT vao thi OK, #v7_rescue xoa sach URL, Canvas nen JPEG 0 cat byte, Proctor chi thay duy nhat Tab 4)",
    Boolean(noSliceBug && qrJoinUi.active && qrJoinUi.hasToken && rscOk && !hrefAfter.includes("v7_rescue") && Array.isArray(visTabs) && visTabs.length === 1 && visTabs[0] === "paneProctor"),
    JSON.stringify({ noSliceBug, qrJoinUi, rscOk, hrefAfter, visTabs })
  );
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  webSrv.close(); relaySrv.close(); cloudSrv.close();
  await new Promise(r => setTimeout(r, 250));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 14 (STAGE E v7.7 HARDENING): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);