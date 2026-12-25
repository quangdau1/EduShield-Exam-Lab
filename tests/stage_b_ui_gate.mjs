import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const root = process.cwd();
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

function findBrowser() {
  const cands = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
  ];
  return cands.find(p => fs.existsSync(p)) || "";
}

console.log("=== CONG 11: STAGE B UI CHROME E2E GATE (PORTAL v7 + EXAM ROOM WATERMARK/ESSAY/PIN) ===");

const JWT_SECRET = "gate11-jwt-secret";
const store = new MemoryRlsStore();
const seedCtx = { school_id: "sch_B", uid: "u_admin" };
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "SECRET_MC_B: Tính $\\frac{1}{2} + \\frac{1}{2}$", options_json: ["$0$", "$1$", "$2$", "$3$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "Bằng 1" }
});
store.insertSplitQuestion(seedCtx, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "SECRET_ESSAY_B: Giải phương trình $2x = 10$ và kết luận." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [
      { id: "c1", label: "Tìm ra x = 5", max_pts: 1.0, keywords: ["5"] },
      { id: "c2", label: "Kết luận nghiệm", max_pts: 0.5, keywords: ["kết luận"] }
    ] },
    hdg_html: "+ Tìm x = 5: 1đ\n+ Kết luận: 0.5đ"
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

const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_B", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);
const stuJwt   = signJwt({ uid: "u_s1",    school_id: "sch_B", academic_year_id: "2026-2027", scopes: ["student"] }, JWT_SECRET);

const exe = findBrowser();
const dbgPort = 20422 + Math.floor(Math.random() * 400);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate11");
fs.rmSync(tmpProfile, { recursive: true, force: true });

const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
  `${webUrl}/portal/trungtam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_token=${encodeURIComponent(adminJwt)}`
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
  if (!target) throw new Error("Khong ket noi duoc CDP Gate 11");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 1;
  const pending = new Map();
  const jsErrors = [];
  ws.onmessage = ev => {
    const d = JSON.parse(ev.data);
    if (d.method === "Runtime.exceptionThrown") jsErrors.push(JSON.stringify(d.params));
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
    if (r && r.result && r.result.exceptionDetails) return { __evalError: r.result.exceptionDetails.text || (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || "EVAL_ERR" };
    return r && r.result && r.result.result ? r.result.result.value : null;
  };
  const waitUntil = async (expr, tries = 50) => {
    for (let i = 0; i < tries; i++) {
      if (await evalJs(expr)) return true;
      await new Promise(r => setTimeout(r, 120));
    }
    return false;
  };

  // B1: Portal Trung tam v7 -> Ket noi Cloud Core, lap Ket sat STRICT_BLIND (0 byte de), chan xem truoc 403, Phat de Ca 1
  await waitUntil("Boolean(window.__esV7Admin && document.getElementById('connPill').textContent.includes('Đã kết nối'))");
  const b1 = await evalJs(`(async () => {
    document.getElementById("vShifts").value = "1";
    document.getElementById("vCodes").value = "1";
    document.getElementById("vReserve").checked = false;
    document.getElementById("btnAssembleVault").click();
    for (let i = 0; i < 40; i++) {
      if (document.getElementById("actVaultId").value) break;
      await new Promise(r => setTimeout(r, 80));
    }
    const vaultId = document.getElementById("actVaultId").value;
    const receipt = document.getElementById("vaultReceiptBox").textContent;
    document.getElementById("btnPreviewVault").click();
    for (let i = 0; i < 30; i++) {
      if (document.getElementById("vaultActionOut").textContent.includes("STRICT_BLIND")) break;
      await new Promise(r => setTimeout(r, 80));
    }
    const prevTxt = document.getElementById("vaultActionOut").textContent;
    document.getElementById("btnReleaseShift").click();
    for (let i = 0; i < 30; i++) {
      if (document.getElementById("vaultActionOut").textContent.includes("RELEASED")) break;
      await new Promise(r => setTimeout(r, 80));
    }
    const relTxt = document.getElementById("vaultActionOut").textContent;
    return { vaultId, leaked: receipt.includes("SECRET_"), prevBlocked: prevTxt.includes("403"), released: relTxt.includes("RELEASED") };
  })()`);
  check(
    "B1: Chrome that tren portal/trungtam-v7.html (ket noi Cloud Core, lap Ket sat STRICT_BLIND 0 byte de, chan xem truoc 403, phat Ca 1)",
    Boolean(jsErrors.length === 0 && b1 && b1.vaultId && !b1.leaked && b1.prevBlocked && b1.released),
    JSON.stringify({ jsErrors, b1 })
  );

  // B2: Mo Phong thi index-v2.html tren Chrome that -> vao thi che do v7 -> Thuy van an + Tu luan da phuong thuc + Chuyen may PIN 6 so + Nop bai
  await send("Page.navigate", {
    url: `${webUrl}/index-v2.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_vault=${encodeURIComponent(b1.vaultId)}&v7_shift=1&v7_token=${encodeURIComponent(stuJwt)}`
  });
  await waitUntil("Boolean(window.__esV7Exam && document.getElementById('btnV7Start'))");
  const b2Start = await evalJs(`(async () => {
    document.getElementById("v7Sbd").value = "8A01";
    await window.__esV7Exam.startV7Exam();
    const wm = document.getElementById("esWatermarkLayer");
    const ta = document.querySelector(".js-v7-essay-txt");
    const phachPill = document.querySelector(".v7-phach-pill");
    // Chon phuong an MC co text "$1$" (hoac index 1) & nhap bai tu luan
    const btns = [...document.querySelectorAll(".opt-btn")];
    const rightBtn = btns.find(b => b.textContent.includes("1")) || btns[0];
    if (rightBtn) rightBtn.click();
    if (ta) {
      ta.value = "Ta có 2x = 10 suy ra x = 5. Kết luận nghiệm x = 5.";
      ta.dispatchEvent(new Event("input"));
    }
    await new Promise(r => setTimeout(r, 150));
    return {
      sessionId: window.__esV7Exam.state.sessionId,
      phachId: window.__esV7Exam.state.phachId,
      wmCode: wm ? wm.dataset.code : "",
      wmVisible: wm ? getComputedStyle(wm).display === "flex" : false,
      hasEssayBox: Boolean(ta && phachPill && phachPill.textContent.includes("PH-"))
    };
  })()`);

  // Giam thi cap PIN 6 so (+120s) qua Cloud Core -> Thi sinh dung nut Doi may PIN 6 so tren index-v2.html
  const pinResp = await (await fetch(`${cloudUrl}/v1/sessions/${b2Start.sessionId}/transfer-pin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminJwt}` },
    body: JSON.stringify({ compensate_sec: 120 })
  })).json();

  const b2TransferAndSubmit = await evalJs(`(async () => {
    document.getElementById("v7TransferSess").value = ${JSON.stringify(b2Start.sessionId)};
    document.getElementById("v7TransferPin").value = ${JSON.stringify(pinResp.pin)};
    await window.__esV7Exam.claimTransferPin();
    const msg = document.getElementById("v7JoinMsg").textContent;
    const subRes = await window.__esV7Exam.submitV7Exam();
    const recBox = document.getElementById("v7SubmitReceipt");
    return {
      transferMsg: msg,
      extraSec: window.__esV7Exam.state.extraTimeSec,
      subState: subRes && subRes.submission && subRes.submission.grading_state,
      hasReceiptDom: Boolean(recBox && recBox.textContent.includes("Đã nộp bài"))
    };
  })()`);
  check(
    "B2: Chrome that tren index-v2.html (Thuy van an ES7-8A01-..., Tu luan da phuong thuc + Ma Phach PH-..., Doi may PIN 6 so +120s & Nop bai thanh cong)",
    Boolean(b2Start && b2Start.wmVisible && b2Start.wmCode.startsWith("ES7-8A01-") && b2Start.hasEssayBox &&
      b2TransferAndSubmit.extraSec === 120 && b2TransferAndSubmit.subState === "AWAITING_ESSAY_GRADING" && b2TransferAndSubmit.hasReceiptDom),
    JSON.stringify({ b2Start, b2TransferAndSubmit })
  );

  // B3: Quay lai portal/trungtam-v7.html -> Chay cham 3 tang -> Hang doi Roc phach 0 PII -> Bam Duyet 1 cham -> Xuat CSV VnEdu
  await send("Page.navigate", {
    url: `${webUrl}/portal/trungtam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_token=${encodeURIComponent(adminJwt)}`
  });
  await waitUntil("Boolean(window.__esV7Admin && document.getElementById('connPill').textContent.includes('Đã kết nối'))");
  const b3 = await evalJs(`(async () => {
    window.__esV7Admin.syncVaultIdInputs(${JSON.stringify(b1.vaultId)});
    document.querySelector('[data-pane="paneEssay"]').click();
    document.getElementById("btnRunEssayQueue").click();
    for (let i = 0; i < 40; i++) {
      if (document.querySelector(".js-one-tap")) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const queueHtml = document.getElementById("blindQueueList").textContent;
    const noPii = !queueHtml.includes("8A01") && queueHtml.includes("PH-");
    document.querySelector(".js-one-tap").click();
    for (let i = 0; i < 40; i++) {
      if (document.querySelector(".js-final").textContent.includes("Đã chốt")) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const finalTxt = document.querySelector(".js-final").textContent;
    document.querySelector('[data-pane="paneAnalytics"]').click();
    document.getElementById("btnImportRoster").click();
    await new Promise(r => setTimeout(r, 120));
    document.getElementById("btnExportVnedu").click();
    for (let i = 0; i < 30; i++) {
      if (document.getElementById("vneduOut").textContent.includes("Nguyễn Văn An")) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const csvOut = document.getElementById("vneduOut").textContent;
    return { noPii, finalTxt, hasVneduRow: csvOut.includes("Nguyễn Văn An") && csvOut.includes("FINALIZED") };
  })()`);
  check(
    "B3: Chrome that tren portal/trungtam-v7.html (Hang doi Roc phach 0 PII -> Duyet 1 cham chot diem Tu luan -> Xuat CSV VnEdu/SMAS co ten HS & FINALIZED)",
    Boolean(jsErrors.length === 0 && b3 && b3.noPii && b3.finalTxt.includes("1.5") && b3.hasVneduRow),
    JSON.stringify({ jsErrors, b3 })
  );

  // B4: Kiem tra the Trung tam v7 co trong portal/shared/rbac.js
  const rbacTxt = fs.readFileSync(path.join(root, "portal/shared/rbac.js"), "utf8");
  check(
    "B4: The phan he Trung tam Dieu hanh v7 (./trungtam-v7.html) da gan vao portal/shared/rbac.js cho du 6 vai tro",
    rbacTxt.includes('id: "trungtamv7"') && rbacTxt.includes('./trungtam-v7.html')
  );
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  webSrv.close();
  cloudSrv.close();
  await new Promise(r => setTimeout(r, 250));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
}

console.log(`\n=== KET QUA CONG 11 (STAGE B UI CHROME E2E): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);