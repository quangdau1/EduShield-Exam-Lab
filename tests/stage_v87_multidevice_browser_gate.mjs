#!/usr/bin/env node
// EduShield v8.7 — Automated 6-Device Real Browser Anti-Cheat & Anti-AI Gate (Flow A + Flow B + Real Cloud Core)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const ROOT = process.cwd();
const BROWSER_BIN = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
].find(p => fs.existsSync(p));
if (!BROWSER_BIN) throw new Error("Khong tim thay Chrome/Edge.");

const DEVICES = [
  { id: "Win11_PC",       w: 1920, h: 1080, mobile: false, touch: false, dpr: 1, ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", sbd: "D_WIN01" },
  { id: "macOS_Desktop",  w: 1440, h: 900,  mobile: false, touch: false, dpr: 2, ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", sbd: "D_MAC02" },
  { id: "Android_Phone",  w: 390,  h: 844,  mobile: true,  touch: true,  dpr: 3, ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36", sbd: "D_ADR03" },
  { id: "Android_Tablet", w: 1280, h: 800,  mobile: true,  touch: true,  dpr: 2, ua: "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", sbd: "D_ATB04" },
  { id: "iPhone_iOS",     w: 393,  h: 852,  mobile: true,  touch: true,  dpr: 3, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1", sbd: "D_IPH05" },
  { id: "iPad_iPadOS",    w: 1024, h: 1366, mobile: true,  touch: true,  dpr: 2, ua: "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1", sbd: "D_IPD06" }
];

const MOCK_FB_APP = "export function initializeApp(c){ return { c }; }";
const MOCK_FB_DB = `
const store = {
  mobile_sessions: {
    TESTV87: {
      meta: {
        title: "Kiem tra v8.7", status: "running", exam_mode: "docx", is_assessment: true,
        grace_budget_sec: 2, duration_min: 45, pin_code: "1234", shuffle_questions: false, shuffle_options: false
      },
      content: {
        docx_exam: {
          duration_min: 45, zero_answer_leak: true,
          questions: [
            { id: "q1", type: "mc", text: "Cau 1: 2 + 2 = ?", options: ["3", "4", "5", "6"], correct: 1, difficulty_tier: 1 },
            { id: "q2", type: "fill", text: "Cau 2: Giai thich ngan", fill_answer: "4", difficulty_tier: 2 }
          ]
        }
      },
      students: {}
    }
  }
};
window.__mockUpdates = [];
const listeners = [];
function norm(p){ return String(p||"").split("/").filter(Boolean).join("/"); }
function getBy(p){
  const parts = norm(p).split("/").filter(Boolean);
  let cur = store;
  for (const k of parts){ if (cur == null || typeof cur !== "object") return null; cur = cur[k]; }
  return cur === undefined ? null : structuredClone(cur);
}
function setBy(p, v){
  const parts = norm(p).split("/").filter(Boolean);
  let cur = store;
  for (let i=0; i<parts.length-1; i++){ if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {}; cur = cur[parts[i]]; }
  cur[parts[parts.length-1]] = structuredClone(v);
}
export function getDatabase(){ return {}; }
export function ref(_db, p){ return { path: norm(p) }; }
export async function get(r){ const v = getBy(r.path); return { exists: () => v !== null, val: () => v }; }
export function onValue(r, cb){
  const ent = { path: r.path, cb };
  listeners.push(ent);
  setTimeout(() => { const v = getBy(r.path); cb({ exists: () => v !== null, val: () => v }); }, 5);
  return () => { const i = listeners.indexOf(ent); if (i>=0) listeners.splice(i,1); };
}
export async function update(r, patch){
  window.__mockUpdates.push({ ts: Date.now(), path: r.path, data: structuredClone(patch) });
  const cur = getBy(r.path) || {};
  for (const [k,v] of Object.entries(patch||{})){
    if (k.includes("/")) setBy(r.path + "/" + k, v);
    else cur[k] = v;
  }
  setBy(r.path, cur);
  for (const l of listeners){ if (l.path === r.path || r.path.startsWith(l.path + "/")) { const v = getBy(l.path); l.cb({ exists: () => v !== null, val: () => v }); } }
}
`;

class CdpClient {
  constructor(wsUrl){ this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
  async connect(){
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => { this.ws.addEventListener("open", res, { once: true }); this.ws.addEventListener("error", rej, { once: true }); });
    this.ws.addEventListener("message", ev => {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message || JSON.stringify(m.error))); else res(m.result);
      }
    });
  }
  send(method, params = {}, sessionId = null){
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  close(){ try { this.ws.close(); } catch {} }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function evalJs(cdp, sid, expr){
  const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " | " + (r.exceptionDetails.exception?.description || ""));
  return r.result ? r.result.value : undefined;
}

// 1. Khoi dong Cloud Core v8.7 THAT (MemoryRlsStore) & seed 1 phong thi co cau MC + Essay + Honeypot
const memStore = new MemoryRlsStore();
const schoolId = "11111111-1111-4111-8111-111111111111";
const ctx = { school_id: schoolId, academic_year_id: "2026-2027", uid: "council_test" };
await memStore.insertSplitQuestion(ctx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Cau 1: 3 + 4 = ?", options_json: ["5", "6", "7", "8"] },
  keys: { answer_payload: { correct_index: 2 }, hdg_html: "7" }
});
await memStore.insertSplitQuestion(ctx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Trinh bay cach giai phuong trinh 2x = 10." },
  keys: { answer_payload: {}, hdg_html: "x = 5" }
});
const jwtSecret = "v87_browser_secret";
const cloudSrv = createCloudCoreServer({ store: memStore, jwtSecret, masterKey: "v87_browser_master_key_32bytes!!" });
await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
const cloudUrl = "http://127.0.0.1:" + cloudSrv.address().port;
const adminTok = signJwt({ uid: "council_test", school_id: schoolId, academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board"] }, jwtSecret, 3600);

async function cApi(m, p, body = null){
  const r = await fetch(cloudUrl + p, { method: m, headers: { Authorization: "Bearer " + adminTok, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
const asm = await cApi("POST", "/v1/vaults/assemble", {
  title: "MultiDevice v8.7", exam_mode_type: "assessment",
  security_policy: { additive_enhancements: { ai_dom_honeypot: true } },
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45,
  cells: [
    { subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vaultId = asm.vault_id;
const roomCode = asm.room_code;
await cApi("POST", `/v1/vaults/${vaultId}/release-shift`, { shift_no: 1 });

// 2. Static server cho exam-v7.html & index-v2.html (proxy /v1/* sang cloudSrv THAT)
const mime = { ".html":"text/html;charset=utf-8", ".js":"application/javascript;charset=utf-8", ".css":"text/css;charset=utf-8" };
const webSrv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (u.pathname === "/__mock_fb_app.js") { res.writeHead(200, { "Content-Type": mime[".js"] }); return res.end(MOCK_FB_APP); }
  if (u.pathname === "/__mock_fb_db.js") { res.writeHead(200, { "Content-Type": mime[".js"] }); return res.end(MOCK_FB_DB); }
  const rel = u.pathname.replace(/^\/+/, "") || "exam-v7.html";
  const abs = path.resolve(ROOT, rel);
  if (!abs.startsWith(path.resolve(ROOT)) || !fs.existsSync(abs)) { res.writeHead(404); return res.end("Not found"); }
  if (rel === "index-v2.html") {
    let html = fs.readFileSync(abs, "utf8");
    html = html.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"']+firebase-app\.js/g, "/__mock_fb_app.js");
    html = html.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"']+firebase-database\.js/g, "/__mock_fb_db.js");
    res.writeHead(200, { "Content-Type": mime[".html"] }); return res.end(html);
  }
  res.writeHead(200, { "Content-Type": mime[path.extname(abs)] || "application/octet-stream" });
  res.end(fs.readFileSync(abs));
});
await new Promise(r => webSrv.listen(0, "127.0.0.1", r));
const webUrl = "http://127.0.0.1:" + webSrv.address().port;

// 3. Khoi chay Headless Chrome / Edge
const tmpProf = fs.mkdtempSync(path.join(os.tmpdir(), "es_v87_cdp_"));
const dbgPort = 19400 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER_BIN, ["--headless=new", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + dbgPort, "--user-data-dir=" + tmpProf, "about:blank"], { stdio: "ignore" });
let wsUrl = "";
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${dbgPort}/json/version`);
    if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(150);
}
if (!wsUrl) throw new Error("Khong ket noi duoc CDP browser.");

const cdp = new CdpClient(wsUrl);
await cdp.connect();

let totalPass = 0, totalFail = 0;
const summaryRows = [];

try {
  console.log(`=== BO KIEM THU 6 THIET BI THAT (EduShield v8.7 — Flow A + Flow B + Cloud Core THAT) ===`);

  for (const dev of DEVICES) {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sid);
    await cdp.send("Runtime.enable", {}, sid);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: dev.w, height: dev.h, deviceScaleFactor: dev.dpr, mobile: dev.mobile }, sid);
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: dev.ua }, sid);

    // ---- LUONG A (exam-v7.html -> Cloud Core v8.7 THAT) ----
    await cdp.send("Page.navigate", { url: webUrl + "/exam-v7.html" }, sid);
    await sleep(600);
    const joinA = await evalJs(cdp, sid, `(async () => {
      document.getElementById("v7Endpoint").value = ${JSON.stringify(cloudUrl)};
      document.getElementById("v7VaultId").value = ${JSON.stringify(roomCode)};
      document.getElementById("v7Sbd").value = ${JSON.stringify(dev.sbd)};
      document.getElementById("v7ClassId").value = "8A";
      document.getElementById("btnV7Start").click();
      for (let i=0; i<40; i++) {
        if (document.getElementById("examScreen")?.style.display === "block" && window.__esV7Shield) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const cs = getComputedStyle(document.body);
      const wmVis = getComputedStyle(document.getElementById("esWatermarkLayer")).display !== "none";
      const hpEl = document.querySelector(".es-hp-canary");
      return {
        entered: document.getElementById("examScreen")?.style.display === "block",
        userSelectNone: cs.userSelect === "none" || cs.webkitUserSelect === "none",
        wmVis,
        hpText: hpEl ? hpEl.textContent : ""
      };
    })()`);

    // Test T2 (copy/ctx/paste/F12) + T3 (600ms grace) + T4 (>2.3s hard lock) + T5 (split screen vs phone keyboard) + T6 (AI burst + DOM inject + Honeypot submit)
    const testA = await evalJs(cdp, sid, `(async () => {
      const sh = window.__esV7Shield;
      const evCopy = new Event("copy", { cancelable: true }); document.dispatchEvent(evCopy);
      const evCtx = new Event("contextmenu", { cancelable: true }); document.dispatchEvent(evCtx);
      const evPaste = new Event("paste", { cancelable: true }); document.dispatchEvent(evPaste);
      const evF12 = new KeyboardEvent("keydown", { key: "F12", cancelable: true }); document.dispatchEvent(evF12);

      // T3: blur 600ms -> KHONG khoa oan
      window.dispatchEvent(new Event("blur"));
      await new Promise(r => setTimeout(r, 600));
      window.dispatchEvent(new Event("focus"));
      const lockedAfter600 = sh.getSummary().locked;

      // T6a: AI burst insert > 25 chars vao o tu luan + DOM AI sidebar inject
      const ta = document.querySelector(".js-v7-essay-txt");
      const hpTok = (document.querySelector(".es-hp-canary")?.textContent || "").match(/ISO-9482-[A-F0-9]+/)?.[0] || "";
      if (ta) {
        ta.focus();
        ta.value = "Day la mot doan van ban rat dai duoc chen vao o tu luan bang cong cu AI tu dong hoan toan khong qua go phim. " + hpTok;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const fakeExt = document.createElement("div");
      fakeExt.id = "monica-ai-sidebar-root";
      document.body.appendChild(fakeExt);
      sh.scanDomForAiExtensions();
      const afterAi = sh.getSummary();

      // T4: blur 2400ms -> KHOA CUNG man hinh
      window.dispatchEvent(new Event("blur"));
      await new Promise(r => setTimeout(r, 2400));
      const lockedAfter2400 = sh.getSummary().locked && getComputedStyle(document.getElementById("v7LockScreen")).display === "flex";
      // Mo khoa & nop bai
      document.getElementById("btnV7ProctorUnlock").click();
      await new Promise(r => setTimeout(r, 200));
      return {
        blocks: evCopy.defaultPrevented && evCtx.defaultPrevented && evPaste.defaultPrevented && evF12.defaultPrevented,
        lockedAfter600,
        aiFlags: afterAi.aiFlags,
        lockedAfter2400,
        hpTok
      };
    })()`);

    // T5: Chia doi man hinh (PC/Tablet giam width 45%) vs ban phim ao Phone (chi giam height)
    if (dev.w >= 700) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: Math.round(dev.w * 0.55), height: dev.h, deviceScaleFactor: dev.dpr, mobile: dev.mobile }, sid);
    } else {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: dev.w, height: Math.round(dev.h * 0.6), deviceScaleFactor: dev.dpr, mobile: dev.mobile }, sid);
    }
    await sleep(300);
    const splitRes = await evalJs(cdp, sid, `(() => {
      const s = window.__esV7Shield.getSummary();
      return { splitFlags: s.splitFlags, seq: s.seq, events: s.events };
    })()`);
    const t5Ok = dev.w >= 700 ? splitRes.splitFlags >= 1 : splitRes.splitFlags === 0;

    // Nop bai Luong A -> kiem tra Honeypot + chuoi bam khop 100% tren Cloud Core THAT (tamper_flag=false)
    await evalJs(cdp, sid, `(async () => {
      document.getElementById("btnSubmit").click();
      await new Promise(r => setTimeout(r, 150));
      document.getElementById("btnConfirmSubmit").click();
      await new Promise(r => setTimeout(r, 500));
    })()`);

    const vCases = await cApi("GET", `/v1/verification-cases?vault_id=${vaultId}`);
    const myCase = (vCases.cases || []).find(c => c.student_sbd === dev.sbd);
    const evList = myCase?.evidence_summary?.events_compact || [];
    const avgBytes = evList.length ? Math.round(evList.reduce((a, t) => a + Buffer.byteLength(JSON.stringify(t)), 0) / evList.length) : 0;
    const serverChainOk = Boolean(myCase && myCase.status === "PENDING_VERIFICATION" && myCase.evidence_summary?.honeypot_hit === true && myCase.evidence_summary?.tamper_flag === false && avgBytes > 0 && avgBytes <= 38);

    // ---- LUONG B (index-v2.html) — Kiem tra dong bo F12, AI burst, khong bao oan tablet & confirm() ----
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: dev.w, height: dev.h, deviceScaleFactor: dev.dpr, mobile: dev.mobile }, sid);
    await cdp.send("Page.navigate", { url: webUrl + "/index-v2.html" }, sid);
    await sleep(600);
    const testB = await evalJs(cdp, sid, `(async () => {
      const errs = [];
      window.addEventListener("error", e => errs.push(e.message));
      window.addEventListener("unhandledrejection", e => errs.push(String(e.reason)));
      window.confirm = () => true;
      window.alert = (m) => errs.push("ALERT:" + m);
      document.getElementById("inpSession").value = "TESTV87";
      document.getElementById("inpSbd").value = ${JSON.stringify(dev.sbd)};
      document.getElementById("inpName").value = "HS Test";
      if (typeof window.joinExam === "function") await window.joinExam();
      else document.getElementById("btnJoin")?.click?.();
      for (let i=0; i<30; i++) {
        if (window.__esV87ShieldB && document.getElementById("examScreen")?.style.display !== "none") break;
        await new Promise(r => setTimeout(r, 100));
      }
      const shB = window.__esV87ShieldB;
      const evF12 = new KeyboardEvent("keydown", { key: "F12", cancelable: true }); document.dispatchEvent(evF12);
      const evPaste = new Event("paste", { cancelable: true }); document.dispatchEvent(evPaste);
      // Tablet dat phang (deviceorientation) -> KHONG bao oan
      const beforeOri = (window.__mockUpdates || []).length;
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { beta: 1, gamma: 1 }));
      await new Promise(r => setTimeout(r, 100));
      const oriFalsePositive = (window.__mockUpdates || []).slice(beforeOri).some(u => String(u.data?.last_flag_reason || "").includes("Đặt phẳng"));
      // Mo confirm nop bai -> KHONG bi khoa oan do blur
      window.__esSuppressBlurUntil = Date.now() + 4000;
      window.dispatchEvent(new Event("blur"));
      await new Promise(r => setTimeout(r, 300));
      const lockedOnConfirm = getComputedStyle(document.getElementById("lockScreen")).display === "flex";
      return {
        shieldReady: Boolean(shB),
        examDisp: document.getElementById("examScreen")?.style.display || "",
        blocksB: evF12.defaultPrevented && evPaste.defaultPrevented,
        aiFlagsB: shB ? shB.getSummary().aiFlags : 0,
        oriFalsePositive,
        lockedOnConfirm,
        errs
      };
    })()`);

    const devChecks = [
      ["T1_Join_CSS_WM", joinA.entered && joinA.userSelectNone && joinA.wmVis],
      ["T2_Block_Copy_Ctx_Paste_F12", testA.blocks && testB.blocksB],
      ["T3_Grace600ms_NoFalseLock", !testA.lockedAfter600],
      ["T4_HardLock_Over2s", testA.lockedAfter2400],
      ["T5_SplitScreen_vs_MobileKB", t5Ok],
      ["T6_AntiAI_Burst_DOM_Honeypot", testA.aiFlags >= 2 && testB.aiFlagsB >= 1 && Boolean(testA.hpTok)],
      ["T7_NoFalsePositive_Tablet_Confirm", !testB.oriFalsePositive && !testB.lockedOnConfirm],
      ["T8_ServerChain_SHA256_Bytes", serverChainOk]
    ];
    let devP = 0, devF = 0;
    const fails = [];
    for (const [k, ok] of devChecks) {
      if (ok) { devP++; totalPass++; } else { devF++; totalFail++; fails.push(k); }
    }
    summaryRows.push(`  [${devF === 0 ? "PASS" : "FAIL"}] ${dev.id.padEnd(15)} | ${devP}/8 PASS | AvgEvidence=${avgBytes}B/ev | ChainTamper=${myCase?.evidence_summary?.tamper_flag} | Verif=${myCase?.status || "NONE"}${fails.length ? " | FAILS=" + fails.join(",") + " | dbgB=" + JSON.stringify(testB) : ""}`);
    await cdp.send("Target.closeTarget", { targetId });
  }

  console.log(summaryRows.join("\n"));
  console.log(`=== TONG KET 6 THIET BI THAT (Flow A + Flow B): ${totalPass} PASS / ${totalFail} FAIL ===`);
  if (totalFail > 0) process.exitCode = 1;
} finally {
  cdp.close();
  try { proc.kill("SIGKILL"); } catch {}
  await new Promise(r => webSrv.close(r));
  await new Promise(r => cloudSrv.close(r));
  await sleep(300); try { fs.rmSync(tmpProf, { recursive: true, force: true }); } catch {}
}
