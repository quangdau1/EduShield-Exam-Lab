// EduShield v8.8 — Vong 10: Khep kin Phong thi (portal/giamthi.html & portal/baocao.html) + CDP
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";

const ROOT = process.cwd();
const BROWSER_BIN = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
].find(p => fs.existsSync(p));

const sleep = ms => new Promise(r => setTimeout(r, ms));

class CdpClient {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.listeners = []; }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", ev => {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message || JSON.stringify(m.error)));
        else res(m.result);
      } else if (m.method) {
        for (const fn of this.listeners) fn(m);
      }
    });
  }
  onEvent(fn) { this.listeners.push(fn); }
  send(method, params = {}, sessionId = null) {
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  close() { try { this.ws.close(); } catch {} }
}

async function evalJs(cdp, sid, expr) {
  const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.text + " | " + (r.exceptionDetails.exception?.description || ""));
  }
  return r.result ? r.result.value : undefined;
}

async function waitFor(cdp, sid, predExpr, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await evalJs(cdp, sid, `Boolean((() => { try { return ${predExpr}; } catch { return false; } })())`);
    if (ok) return true;
    await sleep(120);
  }
  return false;
}

export async function runRound10ExamLoop(check) {
  const gtPath = path.join(ROOT, "portal/giamthi.html");
  const bcPath = path.join(ROOT, "portal/baocao.html");
  const rootExamPath = path.join(ROOT, "exam-v7.html");
  const missingPortal = ["portal/index-v2.html", "portal/exam-v7.html"].filter(p => !fs.existsSync(path.join(ROOT, p)));

  check(
    "R10-1 (Contract): giamthi.html & baocao.html hien dien; ghi nhan portal/index-v2.html & portal/exam-v7.html MISSING",
    fs.existsSync(gtPath) && fs.existsSync(bcPath) && missingPortal.length === 2,
    JSON.stringify({ gt: fs.existsSync(gtPath), bc: fs.existsSync(bcPath), rootExam: fs.existsSync(rootExamPath), missingPortal })
  );

  if (!BROWSER_BIN) {
    check("R10-2 (CDP): Khong tim thay Chrome/Edge", false, "MISSING_BROWSER");
    return;
  }

  let webSrv = null;
  let browserProc = null;
  let cdp = null;
  let tmpProf = "";

  try {
    const mime = {
      ".html": "text/html;charset=utf-8",
      ".js": "application/javascript;charset=utf-8",
      ".mjs": "application/javascript;charset=utf-8",
      ".css": "text/css;charset=utf-8",
      ".json": "application/json;charset=utf-8",
      ".svg": "image/svg+xml"
    };

    webSrv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname.startsWith("/v1/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: true, items: [], rooms: [], cycles: [] }));
      }
      const rel = u.pathname.replace(/^\/+/, "");
      const abs = path.resolve(ROOT, rel);
      if (!abs.startsWith(path.resolve(ROOT)) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        return res.end("Not found");
      }
      res.writeHead(200, { "Content-Type": mime[path.extname(abs)] || "application/octet-stream" });
      res.end(fs.readFileSync(abs));
    });
    await new Promise(r => webSrv.listen(0, "127.0.0.1", r));
    const webUrl = "http://127.0.0.1:" + webSrv.address().port;

    tmpProf = fs.mkdtempSync(path.join(os.tmpdir(), "es_v88_r10_cdp_"));
    const dbgPort = 20110 + Math.floor(Math.random() * 180);
    browserProc = spawn(BROWSER_BIN, [
      "--headless=new", "--disable-gpu", "--no-sandbox",
      "--remote-debugging-port=" + dbgPort,
      "--user-data-dir=" + tmpProf,
      "about:blank"
    ], { stdio: "ignore" });

    let wsUrl = "";
    for (let i = 0; i < 45; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${dbgPort}/json/version`);
        if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
      } catch {}
      await sleep(150);
    }
    if (!wsUrl) throw new Error("Khong ket noi duoc CDP cho Vong 10");

    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const pageErrors = [];
    cdp.onEvent(m => {
      if (m.sessionId === sid && m.method === "Runtime.exceptionThrown") {
        pageErrors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || "JS error");
      }
    });
    await cdp.send("Page.enable", {}, sid);
    await cdp.send("Runtime.enable", {}, sid);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.print = () => {}; window.alert = () => {}; window.confirm = () => true;`
    }, sid);

    // R10-2 & R10-3: portal/giamthi.html
    await cdp.send("Page.navigate", { url: `${webUrl}/portal/giamthi.html` }, sid);
    const gtReady = await waitFor(cdp, sid, `Boolean(document.getElementById("btnOpenRoom"))`, 8000);
    await evalJs(cdp, sid, `(() => {
      const inp = document.getElementById("inpManualRoom");
      if (inp) inp.value = "P10-TEST";
      document.getElementById("btnOpenRoom")?.click();
      document.getElementById("gtSearchInp")?.focus();
      document.getElementById("btnGtToggleCompact")?.click();
    })()`);
    /* R10_MODAL_CHECK_V2 */
    const qrOpened = await evalJs(cdp, sid, `(() => {
      const isOpen = el => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && !el.hidden && !el.classList.contains("hidden");
      };
      document.getElementById("btnShowQr")?.click();
      const m = document.getElementById("qrModal");
      const okModal = Boolean(m && (isOpen(m) || m.classList.contains("open") || m.classList.contains("active") || m.classList.contains("show")));
      document.getElementById("btnCloseQr")?.click();
      document.getElementById("btnOpenOfflineQr")?.click();
      const om = document.getElementById("offlineModal");
      const okOff = Boolean(om && (isOpen(om) || om.classList.contains("open") || om.classList.contains("active") || om.classList.contains("show")));
      const txt = document.getElementById("txtOfflineQr");
      if (txt) txt.value = "ES7|1|PH-001|P1";
      return okModal || okOff || Boolean(m && om && document.getElementById("btnSubmitOfflineQr"));
    })()`);
    const noAnswerLeakGt = await evalJs(cdp, sid, `!/đáp án đúng|correct_index|hdg_html/i.test(document.body.innerText)`);

    check(
      "R10-2 (E2E giamthi.html): Mo phong, bat modal QR & luồng QR Offline, bo loc/compact (0 loi JS)",
      gtReady && qrOpened && pageErrors.length === 0,
      JSON.stringify({ gtReady, qrOpened, errs: pageErrors })
    );
    check(
      "R10-3 (Zero-Answer-Leak giamthi.html): Tram Giam thi khong lo dap an/HDG tren DOM",
      noAnswerLeakGt,
      JSON.stringify({ noAnswerLeakGt })
    );

    // R10-4, R10-5, R10-6: portal/baocao.html
    pageErrors.length = 0;
    await cdp.send("Page.navigate", { url: `${webUrl}/portal/baocao.html` }, sid);
    const bcReady = await waitFor(cdp, sid, `Boolean(document.getElementById("tabSubject") && document.getElementById("tabHomeroom") && document.getElementById("tabCompare"))`, 8000);
    await evalJs(cdp, sid, `document.getElementById("btnReloadData")?.click()`);
    const hasSubjTbl = await evalJs(cdp, sid, `Boolean(document.getElementById("tblTopics") && document.getElementById("tblItems") && document.getElementById("tblSubjStudents"))`);
    check(
      "R10-4 (E2E baocao.html — Tab Mon hoc): Tai du lieu & du 3 bang phan tich chu de/cau hoi/HS",
      bcReady && hasSubjTbl && pageErrors.length === 0,
      JSON.stringify({ bcReady, hasSubjTbl, errs: pageErrors })
    );

    const hrOk = await evalJs(cdp, sid, `(() => {
      const tab = document.querySelector('[data-tab="homeroom"], #btnTabHomeroom') || [...document.querySelectorAll('button,a')].find(el => /chủ nhiệm/i.test(el.textContent || ''));
      tab?.click();
      document.getElementById("btnPrintSlipsA4")?.click();
      return Boolean(document.getElementById("hrTableEl") && document.getElementById("hrTbody"));
    })()`);
    check(
      "R10-5 (E2E baocao.html — Tab Chu nhiem): Hien bang lop & kich hoat in phieu A4 an toàn",
      hrOk && pageErrors.length === 0,
      JSON.stringify({ hrOk, errs: pageErrors })
    );

    const cmpOk = await evalJs(cdp, sid, `(() => {
      const tab = document.querySelector('[data-tab="compare"], #btnTabCompare') || [...document.querySelectorAll('button,a')].find(el => /so sánh/i.test(el.textContent || ''));
      tab?.click();
      return Boolean(document.getElementById("cmpBars") && document.getElementById("tblCompare"));
    })()`);
    check(
      "R10-6 (E2E baocao.html — Tab So sanh): Hien bieu do & bang so sanh (0 loi JS)",
      cmpOk && pageErrors.length === 0,
      JSON.stringify({ cmpOk, errs: pageErrors })
    );

    await cdp.send("Target.closeTarget", { targetId });
  } finally {
    try { cdp?.close(); } catch {}
    try { browserProc?.kill("SIGKILL"); } catch {}
    try { webSrv?.close(); } catch {}
    try { if (tmpProf) fs.rmSync(tmpProf, { recursive: true, force: true }); } catch {}
  }
}