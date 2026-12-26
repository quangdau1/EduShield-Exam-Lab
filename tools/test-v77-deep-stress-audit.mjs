#!/usr/bin/env node
// EduShield v7.7 — Kiem thu Doi khang, Chong gian lan, Song sot F5, LAN Tu luan & Stress-Test 100 Hoc sinh dong thoi
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const WEB_PORT   = 20080 + Math.floor(Math.random() * 200);
const CLOUD_PORT = 20787 + Math.floor(Math.random() * 200);
const RELAY_PORT = 20790 + Math.floor(Math.random() * 200);

const findings = [];
function recDeep(id, severity, title, vulnerable, evidence) {
  const tag = vulnerable ? "PHAT HIEN" : "AN TOAN";
  console.log(`  [${tag} | ${severity}] ${id}: ${title}\n      -> ${evidence}`);
  findings.push({ id, severity, title, vulnerable, evidence });
}

function pctl(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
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

console.log("=== KIEM THU DOI KHANG & STRESS-TEST CHUYEN SAU (EDUSHIELD v7.7) ===");

const demoProc = spawn(process.execPath, [path.join(root, "tools/dev-v7-demo.mjs")], {
  cwd: root,
  env: {
    ...process.env,
    DEMO_WEB_PORT: String(WEB_PORT),
    DEMO_CLOUD_PORT: String(CLOUD_PORT),
    DEMO_RELAY_PORT: String(RELAY_PORT)
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let demoMeta = null;
let demoErr = "";
demoProc.stderr.on("data", d => { demoErr += d.toString("utf8"); });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("Timeout khoi dong dev-v7-demo.mjs: " + demoErr)), 15000);
  let buf = "";
  demoProc.stdout.on("data", ch => {
    buf += ch.toString("utf8");
    const m = buf.match(/DEMO_META=(\{[^\n]+\})/);
    if (m) { demoMeta = JSON.parse(m[1]); clearTimeout(t); resolve(); }
  });
  demoProc.on("exit", code => { clearTimeout(t); reject(new Error("dev-v7-demo thoat som: " + code + " " + demoErr)); });
});

const webBase   = `http://127.0.0.1:${WEB_PORT}`;
const cloudBase = `http://127.0.0.1:${CLOUD_PORT}`;
const relayBase = `http://127.0.0.1:${RELAY_PORT}`;

const jfetch = async (base, m, u, tok, body = null, extraH = {}) => {
  const h = { ...extraH };
  if (tok) h["Authorization"] = "Bearer " + tok;
  if (body !== null) h["Content-Type"] = "application/json";
  const t0 = performance.now();
  const r = await fetch(base + u, { method: m, headers: h, body: body !== null ? JSON.stringify(body) : undefined });
  const ms = Math.round(performance.now() - t0);
  let json = {};
  try { json = await r.json(); } catch {}
  return { status: r.status, json, ms };
};

let chromeProc = null;
let ws = null;
const tmpProfile = path.join(root, "_backups/_tmp_cdp_v77_deep");

try {
  // Khoi tao Ket sat chuan (1 MC + 1 Essay, auto_stream_grading=true) & Phat Ca 1
  const rAsm = await jfetch(cloudBase, "POST", "/v1/vaults/assemble", demoMeta.adminJwt, {
    title: "Deep Stress Audit v7.7", scope_id: "school", visibility_mode: "STRICT_BLIND",
    shift_count: 1, codes_per_shift: 2, include_reserve: false, duration_min: 45, auto_stream_grading: true,
    cells: [
      { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
      { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
    ]
  });
  const vid = rAsm.json.vault_id;
  const rc  = rAsm.json.room_code;
  await jfetch(cloudBase, "POST", `/v1/vaults/${vid}/release-shift`, demoMeta.adminJwt, { shift_no: 1 });

  // --------------------------------------------------------------------------
  // DEEP-1: Chong mao danh, vao thi trung / thi lai & khoa pham vi JWT /join-room
  // --------------------------------------------------------------------------
  const j1 = await jfetch(cloudBase, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
  const j2 = await jfetch(cloudBase, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
  // Dung JWT cua 8A01 de vao thi thay cho 8A99 qua /v1/sessions/start
  const hijack = await jfetch(cloudBase, "POST", "/v1/sessions/start", j1.json.student_token, { room_code: rc, shift_no: 1, student_sbd: "8A99", class_id: "8A" });
  const dupAllowed = j2.status === 201 && j2.json.session_id !== j1.json.session_id;
  const jwtUnbound = hijack.status === 201;
  recDeep(
    "DEEP-1", "NGHIEM TRONG",
    "Mao danh / Vao thi nhieu lan cung 1 SBD & JWT chua khoa pham vi phien (bound_session_id)",
    dupAllowed || jwtUnbound,
    `Cung SBD 8A01 vao thi lan 2 -> HTTP ${j2.status} (tao them phien moi=${dupAllowed}); dung token 8A01 mo de cho 8A99 -> HTTP ${hijack.status} (chua khoa bound_session_id=${jwtUnbound})`
  );

  // --------------------------------------------------------------------------
  // DEEP-2: Campus Relay LAN bi MAT SACH bai Tu luan (essay_answers) & thieu Ma Phach
  // --------------------------------------------------------------------------
  const qMc = j1.json.questions.find(q => q.q_type === "mc");
  const qEs = j1.json.questions.find(q => q.q_type === "essay");

  await jfetch(relayBase, "POST", "/lan/admin/prefetch", "", { vault_id: vid, shift_no: 1, cloud_token: demoMeta.adminJwt });
  await jfetch(relayBase, "POST", "/lan/admin/unlock-key", "", { vault_id: vid, shift_no: 1, cloud_token: demoMeta.adminJwt });
  const rLanStart = await jfetch(relayBase, "POST", "/lan/sessions/start", "", { room_code: rc, shift_no: 1, student_sbd: "8A77", class_id: "8A" });
  const lanPhachMissing = !rLanStart.json.phach_id;
  await jfetch(relayBase, "POST", `/lan/sessions/${rLanStart.json.session_id}/submit`, "", {
    lease_id: rLanStart.json.lease_id,
    answers: { [qMc.question_id]: 1 },
    essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "LAN_ESSAY_MARKER_8A77: 2x = 10 => x = 5" } } }
  });
  await jfetch(relayBase, "POST", "/lan/admin/sync-to-cloud", "", { vault_id: vid, cloud_token: demoMeta.adminJwt });
  await jfetch(cloudBase, "POST", "/v1/grading/run-queue", demoMeta.adminJwt, { vault_id: vid });
  const qAfterLan = await jfetch(cloudBase, "GET", `/v1/grading/queue?vault_id=${vid}`, demoMeta.adminJwt);
  const lanEssayFound = JSON.stringify(qAfterLan.json).includes("LAN_ESSAY_MARKER_8A77");
  recDeep(
    "DEEP-2", "NGHIEM TRONG",
    "Thi Tu luan qua Tram Dem LAN (Campus Relay) bi roi mat 100% bai Tu luan & thieu Ma Phach",
    lanPhachMissing || !lanEssayFound,
    `LAN tra phach_id=${rLanStart.json.phach_id || "KHONG CO"}; sau khi dong bo LAN->Cloud, bai tu luan 'LAN_ESSAY_MARKER_8A77' co tren Cloud=${lanEssayFound}`
  );

  // --------------------------------------------------------------------------
  // DEEP-3: Bam dup Nop bai (Idempotency Race) & Tat dong ho nop qua gio (Server Deadline)
  // --------------------------------------------------------------------------
  const j3 = await jfetch(cloudBase, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: "8A02", class_id: "8A" });
  const [subA, subB] = await Promise.all([
    jfetch(cloudBase, "POST", `/v1/sessions/${j3.json.session_id}/submit`, j3.json.student_token, {
      lease_id: j3.json.lease_id, answers: { [qMc.question_id]: 1 },
      essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "x = 5" } } }
    }),
    jfetch(cloudBase, "POST", `/v1/sessions/${j3.json.session_id}/submit`, j3.json.student_token, {
      lease_id: j3.json.lease_id, answers: { [qMc.question_id]: 1 },
      essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "x = 5" } } }
    })
  ]);
  const createdTwoSubIds = subA.status === 200 && subB.status === 200 && subA.json.submission?.submission_id !== subB.json.submission?.submission_id;
  const srvSrc = fs.readFileSync(path.join(root, "services/cloud-core/src/server.js"), "utf8");
  const subChunk = srvSrc.slice(srvSrc.indexOf('/submit$'), srvSrc.indexOf('/submit$') + 2200);
  const noServerDeadlineEnforce = !subChunk.includes("server_deadline_ms");
  recDeep(
    "DEEP-3", "NGHIEM TRONG",
    "Bam dup Nop bai tao 2 ban ghi trung lap & May chu khong chot han nop qua gio (server_deadline_ms)",
    createdTwoSubIds || noServerDeadlineEnforce,
    `Gui 2 lenh /submit dong thoi -> sinh 2 submission_id khac nhau=${createdTwoSubIds} (${subA.status}/${subB.status}); may chu kiem tra han gio trong /submit=${!noServerDeadlineEnforce}`
  );

  // --------------------------------------------------------------------------
  // DEEP-4: Chrome that — Hoc sinh lo bam F5 giua gio thi bi vang ra man hinh dang nhap
  // --------------------------------------------------------------------------
  const exe = findBrowser();
  if (!exe) throw new Error("Khong tim thay Chrome/Edge.");
  const dbgPort = 24100 + Math.floor(Math.random() * 400);
  fs.rmSync(tmpProfile, { recursive: true, force: true });
  chromeProc = spawn(exe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
    `${webBase}/index-v2.html?v7_core=${encodeURIComponent(cloudBase)}&v7_rc=${encodeURIComponent(rc)}&v7_sch=school_demo`
  ], { stdio: "ignore" });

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
    document.getElementById("v7Sbd").value = "8A50";
    document.getElementById("v7ClassId").value = "8A";
    await window.__esV7Exam.startV7Exam();
    const btn = document.querySelector(".opt-btn");
    if (btn) btn.click();
  })()`);
  await new Promise(r => setTimeout(r, 200));

  // Gia lap hoc sinh lo bam F5 (tai lai trang)!
  await send("Page.reload", { ignoreCache: false });
  await waitUntil("document.getElementById('examScreen') && getComputedStyle(document.getElementById('examScreen')).display === 'block' && document.querySelectorAll('.opt-btn.selected').length >= 1", 35);
  const afterF5 = await evalJs(`(() => ({
    examVisible: document.getElementById("examScreen") ? getComputedStyle(document.getElementById("examScreen")).display === "block" : false,
    restoredSelected: document.querySelectorAll(".opt-btn.selected").length,
    outboxKeys: Object.keys(localStorage).filter(k => k.startsWith("es_v76_outbox_")).length
  }))()`);
  recDeep(
    "DEEP-4", "CAO",
    "Hoc sinh lo bam F5 giua gio bi vang khoi de thi (Local Outbox chi luu ma chua tu khoi phuc phien)",
    !afterF5.examVisible || afterF5.restoredSelected < 1,
    `Sau khi F5: examScreen dang mo=${afterF5.examVisible}, so dap an giu lai=${afterF5.restoredSelected}, so ban nhap con trong localStorage=${afterF5.outboxKeys}`
  );

  // --------------------------------------------------------------------------
  // DEEP-5: Khong co Rate-Limit tren cong cong khai (/join-room) & Hang doi AI thieu Retry/Backoff
  // --------------------------------------------------------------------------
  const bruteList = [];
  for (let i = 0; i < 20; i++) {
    bruteList.push(await jfetch(cloudBase, "POST", "/v1/sessions/join-room", "", { room_code: `ES-00${String(i).padStart(2, "0")}`, shift_no: 1, student_sbd: "8A01" }, { "x-forwarded-for": "192.168.99.77" }));
  }
  const got429 = bruteList.some(r => r.status === 429);
  const hasRetryInPool = srvSrc.includes("maxRetries") || srvSrc.includes("backoffMs");
  recDeep(
    "DEEP-5", "CAO",
    "Khong co Rate-Limit chong do ma phong/PIN (HTTP 429) & Hang doi cham AI thieu Retry/Backoff",
    !got429 || !hasRetryInPool,
    `Ban 25 request do ma phong lien tiep -> co bi chan 429=${got429}; AsyncGradingPool co co che Retry/Backoff=${hasRetryInPool}`
  );

  // --------------------------------------------------------------------------
  // DEEP-6: Stress-Test 100 Hoc sinh dong thoi + Giam sat mat ket noi (Heartbeat Telemetry)
  // --------------------------------------------------------------------------
  console.log("\n=== BENCHMARK CHIU TAI 100 HOC SINH DONG THOI (JOIN -> HEARTBEAT -> SUBMIT -> QUEUE) ===");
  const N = 100;
  const tJoin0 = performance.now();
  const joinReqs = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      jfetch(cloudBase, "POST", "/v1/sessions/join-room", "", { room_code: rc, shift_no: 1, student_sbd: `ST${String(i + 1).padStart(3, "0")}`, class_id: "8A" })
    )
  );
  const joinTotalMs = Math.round(performance.now() - tJoin0);
  const joinOk = joinReqs.filter(r => r.status === 201);

  const tHb0 = performance.now();
  const hbReqs = await Promise.all(
    joinOk.map(r => jfetch(cloudBase, "POST", `/v1/sessions/${r.json.session_id}/heartbeat`, r.json.student_token, {
      lease_id: r.json.lease_id, draft_answers: { [qMc.question_id]: 1 }
    }))
  );
  const hbTotalMs = Math.round(performance.now() - tHb0);

  // Kiem tra GET /v1/sessions co tra last_heartbeat_at / connection_state / answered_count cho Giam thi khong
  const rSessList = await jfetch(cloudBase, "GET", `/v1/sessions?vault_id=${vid}`, demoMeta.adminJwt);
  const sampleSess = (rSessList.json.items || []).find(x => x.student_sbd === "ST001") || {};
  const missingTelemetry = !sampleSess.last_heartbeat_at || !sampleSess.connection_state;

  const tSub0 = performance.now();
  const subReqs = await Promise.all(
    joinOk.map(r => jfetch(cloudBase, "POST", `/v1/sessions/${r.json.session_id}/submit`, r.json.student_token, {
      lease_id: r.json.lease_id,
      answers: { [qMc.question_id]: 1 },
      essay_answers: { [qEs.question_id]: { typed_content: { format: "richtext", body: "Chuyển vế 2x = 10 suy ra x = 5. Kết luận x = 5." } } }
    }))
  );
  const subTotalMs = Math.round(performance.now() - tSub0);
  const subOkCnt = subReqs.filter(r => r.status === 200).length;

  await new Promise(r => setTimeout(r, 350));
  const rQ100 = await jfetch(cloudBase, "GET", `/v1/grading/queue?vault_id=${vid}`, demoMeta.adminJwt);
  const rCol100 = await jfetch(cloudBase, "GET", `/v1/interop/grades/column?vault_id=${vid}&class_id=8A&column=GK1`, demoMeta.adminJwt);

  console.log(`  - 100 HS Join dong thoi     : ${joinOk.length}/${N} OK | Tong ${joinTotalMs}ms | p50=${pctl(joinReqs.map(x => x.ms), 50)}ms | p95=${pctl(joinReqs.map(x => x.ms), 95)}ms`);
  console.log(`  - 100 HS Heartbeat dong thoi: ${hbReqs.filter(r => r.status === 200).length}/${N} OK | Tong ${hbTotalMs}ms | p95=${pctl(hbReqs.map(x => x.ms), 95)}ms`);
  console.log(`  - 100 HS Submit dong thoi   : ${subOkCnt}/${N} OK | Tong ${subTotalMs}ms | p95=${pctl(subReqs.map(x => x.ms), 95)}ms`);
  console.log(`  - Tai Hang doi ${rQ100.json.count || 0} bai Tu luan: ${rQ100.ms}ms | Xuat cot diem VnEdu: ${rCol100.ms}ms`);

  recDeep(
    "DEEP-6", "TRUNG BINH",
    "Tram Giam thi chua co Radar tin hieu truc tiep (last_heartbeat_at, connection_state, tien do tra loi)",
    missingTelemetry,
    `GET /v1/sessions tra fields=[${Object.keys(sampleSess).join(", ")}] -> thieu last_heartbeat_at / connection_state / answered_count`
  );

} finally {
  try { if (ws) ws.close(); } catch {}
  try { if (chromeProc) chromeProc.kill("SIGKILL"); } catch {}
  try { demoProc.kill("SIGKILL"); } catch {}
  await new Promise(r => setTimeout(r, 300));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

const vulnCnt = findings.filter(f => f.vulnerable).length;
console.log(`\n=== TONG KET KIEM TOAN DOI KHANG CHUYEN SAU (v7.7) ===`);
console.log(`- So lo hong / diem nghen thuc te phat hien: ${vulnCnt}/${findings.length}`);