import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { encodeQrMatrix, renderQrSvg } from "../portal/shared/ux-v76.js";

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

console.log("=== CONG 13: STAGE D v7.6 GLASS-BOX UX (6-CHAR ROOM, 1-SCAN RESCUE QR, 3-ESSAY AUTO-CALIBRATION, TIMELINE & VNEDU COPY) ===");

{
  const qr = encodeQrMatrix("https://edushield-exam-edu.web.app/index-v2.html?v7_rc=ES-4K9A");
  const svg = renderQrSvg("https://edushield-exam-edu.web.app/index-v2.html?v7_rc=ES-4K9A", 140);
  const finderOk = qr.matrix[0][0] === 2 && qr.matrix[0][6] === 2 && qr.matrix[0][qr.size - 1] === 2 && qr.matrix[qr.size - 1][0] === 2;
  check("UX0: Bo sinh QR ISO/IEC 18004 thuan JS (du 3 goc Finder Pattern & xuat <svg> sach)", finderOk && svg.includes("<svg") && svg.includes("<path"));
}

const JWT_SECRET = "gate13-jwt-secret";
const store = new MemoryRlsStore();
const seedCtx = { school_id: "sch_UX", uid: "u_admin" };
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính $2 + 3$:", options_json: ["$4$", "$5$", "$6$", "$7$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "Bằng 5" }
});
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải $2x = 10$ và kết luận." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [
      { id: "c1", label: "Chuyển vế 2x = 10", max_pts: 0.5, keywords: ["2x", "10"] },
      { id: "c2", label: "Tìm ra x = 5", max_pts: 0.5, keywords: ["5"] },
      { id: "c3", label: "Kết luận", max_pts: 0.5, keywords: ["kết luận"] }
    ] },
    hdg_html: "+ 2x=10: 0.5\n+ x=5: 0.5\n+ Kết luận: 0.5"
  }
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

const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_UX", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);
const stuJwt   = signJwt({ uid: "u_s",     school_id: "sch_UX", academic_year_id: "2026-2027", scopes: ["student"] }, JWT_SECRET);

const jfetch = async (m, u, tok, body = null) => {
  const h = {};
  if (tok) h["Authorization"] = `Bearer ${tok}`;
  if (body !== null) h["Content-Type"] = "application/json";
  const r = await fetch(cloudUrl + u, { method: m, headers: h, body: body !== null ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};

const rAsm = await jfetch("POST", "/v1/vaults/assemble", adminJwt, {
  title: "Giữa kì I Toán 8 (v7.6)", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: true,
  cells: [
    { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vid = rAsm.json.vault_id;
const rc  = rAsm.json.room_code;
await jfetch("POST", `/v1/vaults/${vid}/release-shift`, adminJwt, { shift_no: 1 });
const rListV = await jfetch("GET", "/v1/vaults", adminJwt);
const rStartByRc = await jfetch("POST", "/v1/sessions/start", stuJwt, { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });

check(
  "UX1: Ma phong 6 ky tu (ES-XXXX) + Dau niem phong + GET /v1/vaults (0 byte de) + HS vao thi bang room_code khong can UUID",
  /^ES-[A-Z0-9]{4}$/.test(rc) && String(rAsm.json.visual_seal || "").startsWith("🛡️ ") &&
  rListV.json.count === 1 && !JSON.stringify(rListV.json).includes("2x = 10") &&
  (rStartByRc.status === 200 || rStartByRc.status === 201) && rStartByRc.json.room_code === rc && rStartByRc.json.duration_min === 45,
  JSON.stringify({ rc, seal: rAsm.json.visual_seal, startSt: rStartByRc.status, startBody: rStartByRc.json })
);

const qEssay = rStartByRc.json.questions.find(q => q.q_type === "essay");
const qMc    = rStartByRc.json.questions.find(q => q.q_type === "mc");

await jfetch("POST", `/v1/sessions/${rStartByRc.json.session_id}/heartbeat`, stuJwt, {
  lease_id: rStartByRc.json.lease_id, draft_answers: { [qMc.question_id]: 1 }
});

const extraPhachs = [];
for (const [sbd, ansTxt] of [
  ["8A02", "Ta có 2x = 10 suy ra x = 5. Kết luận x = 5."],
  ["8A03", "Ta có 2x = 10 suy ra x = 5."],
  ["8A04", "Chỉ ghi kết quả 5."],
  ["8A05", "Ta có 2x = 10 suy ra x = 5. Kết luận nghiệm là 5."]
]) {
  const st = await jfetch("POST", "/v1/sessions/start", stuJwt, { room_code: rc, shift_no: 1, student_sbd: sbd, class_id: "8A" });
  const sb = await jfetch("POST", `/v1/sessions/${st.json.session_id}/submit`, stuJwt, {
    lease_id: st.json.lease_id, answers: { [qMc.question_id]: 1 },
    essay_answers: { [qEssay.question_id]: { typed_content: { format: "richtext", body: ansTxt } } }
  });
  extraPhachs.push({ phach: sb.json.submission.phach_id, streamCnt: sb.json.stream_graded_count });
}

const qBefore = await jfetch("GET", `/v1/grading/queue?vault_id=${vid}`, adminJwt);
await jfetch("POST", `/v1/grading/reviews/${extraPhachs[0].phach}`, adminJwt, { question_id: qEssay.question_id, approve_ai_draft: false, override_score: 1.5 });
await jfetch("POST", `/v1/grading/reviews/${extraPhachs[1].phach}`, adminJwt, { question_id: qEssay.question_id, approve_ai_draft: false, override_score: 1.0 });
await jfetch("POST", `/v1/grading/reviews/${extraPhachs[2].phach}`, adminJwt, { question_id: qEssay.question_id, approve_ai_draft: false, override_score: 0.5 });
const rCal = await jfetch("POST", "/v1/grading/auto-calibrate", adminJwt, { vault_id: vid, question_id: qEssay.question_id });

check(
  "UX2: Cham cuon chieu (auto_stream_grading tu cham 4/4 bai luc nop) + Hoc chuan tu 3 bai cham dau & hieu chuan bai con lai",
  extraPhachs.every(x => x.streamCnt === 1) && qBefore.json.count === 4 &&
  rCal.status === 200 && rCal.json.calibrated_from === 3 && rCal.json.recalibrated_remaining === 1,
  JSON.stringify({ extraPhachs, qBeforeCnt: qBefore.json.count, rCal: rCal.json })
);

await jfetch("POST", "/v1/interop/rosters/import", adminJwt, {
  csv: "SBD,Họ và tên,Lớp\n8A02,Trần Bình,8A\n8A99,Lê Vắng Mặt,8A\n8A03,Phạm Cúc,8A"
});
const rCol = await jfetch("GET", `/v1/interop/grades/column?vault_id=${vid}&class_id=8A&column=GK1`, adminJwt);
const rTl  = await jfetch("GET", `/v1/vaults/${vid}/timeline`, adminJwt);
const colLines = String(rCol.json.clipboard_text || "").split("\n");
check(
  "UX3: Dong thoi gian Minh bach tieng Viet + Cot diem dan thang VnEdu/SMAS (khop 3 dong DS lop, dong 2 vang de trong)",
  rTl.status === 200 && rTl.json.events.some(e => e.message.includes("Niêm phong")) && rTl.json.events.some(e => e.message.includes("Tự học chuẩn chấm")) &&
  colLines.length === 3 && colLines[0] !== "" && colLines[1] === "" && colLines[2] !== "",
  JSON.stringify({ events: rTl.json.events, colLines })
);

const rPin = await jfetch("POST", `/v1/sessions/${rStartByRc.json.session_id}/transfer-pin`, adminJwt, { compensate_sec: 120 });
const rescuePayload = ["sch_UX", rc, "8A01", rPin.json.pin, rStartByRc.json.session_id].join("|");
const rescueUrl = `${webUrl}/index-v2.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_rescue=${encodeURIComponent(rescuePayload)}`;

const exe = findBrowser();
const dbgPort = 22400 + Math.floor(Math.random() * 300);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate13");
fs.rmSync(tmpProfile, { recursive: true, force: true });
const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
  rescueUrl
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
  ws.onmessage = ev => {
    const d = JSON.parse(ev.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise(res => {
    const id = msgId++;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  const evalJs = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    return r?.result?.result?.value;
  };
  const waitUntil = async (expr, tries = 50) => {
    for (let i = 0; i < tries; i++) {
      if (await evalJs(expr)) return true;
      await new Promise(r => setTimeout(r, 120));
    }
    return false;
  };

  const opened = await waitUntil("document.getElementById('examScreen') && getComputedStyle(document.getElementById('examScreen')).display === 'block' && document.querySelectorAll('.opt-btn.selected').length === 1");
  const rescueState = await evalJs(`(() => ({
    timer: document.getElementById("hudTimer").textContent,
    hasAutoToken: Boolean(window.__esV7Exam && window.__esV7Exam.state.token),
    selectedCnt: document.querySelectorAll(".opt-btn.selected").length,
    wmCode: document.getElementById("esWatermarkLayer").dataset.code
  }))()`);
  check(
    "UX4: Chrome that Quet QR Cuu ho (?v7_rescue=...) tren may moi KHONG JWT (0 cu bam -> tu dung de, khoi phuc 1 dap an, +120s & dong ho dem nguoc)",
    Boolean(opened && rescueState.hasAutoToken && rescueState.selectedCnt === 1 && rescueState.timer.includes("+120s") && /^\d{2}:\d{2}/.test(rescueState.timer) && rescueState.wmCode.startsWith("ES7-8A01-")),
    JSON.stringify({ opened, rescueState })
  );

  await send("Page.navigate", { url: `${webUrl}/portal/trungtam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_token=${encodeURIComponent(adminJwt)}` });
  await waitUntil("Boolean(window.__esV7Admin && document.getElementById('selActiveVault').options.length >= 1 && document.getElementById('roomQrSvg').querySelector('svg'))");
  const uiState = await evalJs(`(async () => {
    const hasDropdown = document.getElementById("selActiveVault").textContent.includes(${JSON.stringify(rc)});
    const hasQrSvg = Boolean(document.getElementById("roomQrSvg").querySelector("svg path"));
    const hasTimeline = document.getElementById("glassTimelineBox").textContent.includes("Niêm phong");
    document.querySelector('[data-pane="paneEssay"]').click();
    document.getElementById("btnLoadEssayQueue").click();
    for (let i = 0; i < 30; i++) { if (document.querySelector(".q-job-card")) break; await new Promise(r => setTimeout(r, 80)); }
    const hasEvidence = document.getElementById("blindQueueList").textContent.includes("Giải trình từng ý Biểu điểm");
    const hasCalBtn = getComputedStyle(document.getElementById("btnAutoCalibrate")).display !== "none";
    document.querySelector('[data-pane="paneAnalytics"]').click();
    document.getElementById("btnExportVnedu").click();
    for (let i = 0; i < 30; i++) { if (document.getElementById("vneduTableWrap").querySelector("table")) break; await new Promise(r => setTimeout(r, 80)); }
    const hasGradeTbl = Boolean(document.getElementById("vneduTableWrap").querySelector("tbody tr"));
    const colText = window.__esV7Admin.getLastVneduColumn();
    return { hasDropdown, hasQrSvg, hasTimeline, hasEvidence, hasCalBtn, hasGradeTbl, colLines: colText.split("\\n").length };
  })()`);
  check(
    "UX5: Chrome that Giao dien v7.6 (Dropdown chon ky thi, QR SVG, Dong thoi gian tieng Viet, Giai trinh bieu diem, Nut hoc chuan 3 bai & Bang VnEdu 1 bam)",
    Boolean(uiState.hasDropdown && uiState.hasQrSvg && uiState.hasTimeline && uiState.hasEvidence && uiState.hasCalBtn && uiState.hasGradeTbl && uiState.colLines === 3),
    JSON.stringify(uiState)
  );
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  webSrv.close();
  cloudSrv.close();
  await new Promise(r => setTimeout(r, 250));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 13 (STAGE D v7.6 GLASS-BOX UX): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);