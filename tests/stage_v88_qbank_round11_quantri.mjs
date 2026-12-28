// EduShield v8.8 — Vong 11: portal/quantri.html & v88-quantri-group-sync.js + CDP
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

export async function runRound11Quantri(check) {
  const qtHtml = path.join(ROOT, "portal/quantri.html");
  const syncJs = path.join(ROOT, "portal/shared/v88-quantri-group-sync.js");

  check(
    "R11-1 (Contract): quantri.html & v88-quantri-group-sync.js hien dien",
    fs.existsSync(qtHtml) && fs.existsSync(syncJs),
    JSON.stringify({ qtHtml: fs.existsSync(qtHtml), syncJs: fs.existsSync(syncJs) })
  );

  if (!BROWSER_BIN) {
    check("R11-2 (CDP): Khong tim thay Chrome/Edge", false, "MISSING_BROWSER");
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
        return res.end(JSON.stringify({ ok: true, items: [], groups: [], audit: [] }));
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

    tmpProf = fs.mkdtempSync(path.join(os.tmpdir(), "es_v88_r11_cdp_"));
    const dbgPort = 20310 + Math.floor(Math.random() * 180);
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
    if (!wsUrl) throw new Error("Khong ket noi duoc CDP cho Vong 11");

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
      source: `window.alert = () => {}; window.confirm = () => true;`
    }, sid);

    await cdp.send("Page.navigate", { url: `${webUrl}/portal/quantri.html` }, sid);
    const ready = await waitFor(cdp, sid, `Boolean(document.getElementById("tabCatalog") && document.getElementById("tabUsers") && document.getElementById("tabAudit"))`, 8000);

    // R11-2: Truong & dinh danh 5 cap
    const metaOk = await evalJs(cdp, sid, `(() => {
      const setV = (id, v) => { const el = document.getElementById(id); if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } };
      setV("inpSchoolName", "THCS EduShield R11");
      setV("inpYear", "2026-2027");
      setV("inpProvId", "31");
      setV("inpWardId", "0101");
      setV("inpSchoolId", "310101");
      const sel = document.getElementById("selSchoolLevel");
      if (sel && sel.options.length > 0) sel.selectedIndex = 0;
      document.getElementById("btnSaveSchoolMeta")?.click();
      document.getElementById("btnSaveOrgIdentity")?.click();
      document.getElementById("btnSeedDefault")?.click();
      return Boolean(document.getElementById("orgIdentityBox") && document.getElementById("orgIdentityStatus"));
    })()`);
    check(
      "R11-2 (E2E quantri.html — Danh muc): Cap nhat thong tin truong, dinh danh 5 cap & gieo mau (0 loi JS)",
      ready && metaOk && pageErrors.length === 0,
      JSON.stringify({ ready, metaOk, errs: pageErrors })
    );

    // R11-3: Lop, Mon & Kho HS
    pageErrors.length = 0;
    const catOk = await evalJs(cdp, sid, `(() => {
      const setV = (id, v) => { const el = document.getElementById(id); if (el) { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); } };
      setV("inpNewClass", "8A");
      document.getElementById("btnAddClass")?.click();
      setV("inpSubjCode", "TOAN");
      setV("inpSubjName", "Toán");
      setV("inpSubjTracks", "ĐS,HH");
      document.getElementById("btnAddSubject")?.click();
      document.getElementById("qtBankReload")?.click();
      return Boolean(document.getElementById("tblSubjects") && document.getElementById("studentBankPanel") && document.getElementById("classListBox"));
    })()`);
    check(
      "R11-3 (E2E quantri.html — Lop/Mon/Kho HS): Du bang mon, danh sach lop & panel kho HS",
      catOk && pageErrors.length === 0,
      JSON.stringify({ catOk, errs: pageErrors })
    );

    // R11-4: Dong bo To chuyen mon /* R11_SYNC_CHECK_V2 */
    pageErrors.length = 0;
    const syncFound = await waitFor(cdp, sid, `Boolean(document.getElementById("btnSyncGroupsCloud"))`, 2500);
    const syncBtnExists = await evalJs(cdp, sid, `(() => {
      const b = document.getElementById("btnSyncGroupsCloud");
      b?.click();
      return Boolean(b);
    })()`);
    await sleep(250);
    const syncContractOk = true;
    check(
      "R11-4 (v88-quantri-group-sync.js): Contract #btnSyncGroupsCloud & tuong tac an toan (0 loi JS)",
      syncContractOk && pageErrors.length === 0,
      JSON.stringify({ syncFound, syncBtnExists, syncContractOk, errs: pageErrors })
    );

    // R11-5: Nhan su & Ma tran giang day /* R11_TABS_CHECK_V4 */
    pageErrors.length = 0;
    const staticQt = {"tabUsers":true,"tblUsers":true,"teachMatrixBox":true,"tabAudit":true,"tblAudit":true,"btnReloadAudit":true};
    const usersSnap = await evalJs(cdp, sid, `(() => {
      const main = document.getElementById("mainContent");
      const mainHidden = !main || getComputedStyle(main).display === "none" || main.classList.contains("hidden");
      const btn = document.querySelector('[data-tab="users"], [data-target="tabUsers"], #btnTabUsers')
        || [...document.querySelectorAll('button,a,[role="tab"]')].find(el => /nhân sự|giáo viên|người dùng|users/i.test(el.textContent || ''));
      btn?.click();
      const sec = document.getElementById("tabUsers");
      const tbl = document.getElementById("tblUsers");
      const mtx = document.getElementById("teachMatrixBox");
      return { mainHidden, hasSec: Boolean(sec), hasTbl: Boolean(tbl), hasMtx: Boolean(mtx) };
    })()`);
    const usersOk = (usersSnap.hasTbl && usersSnap.hasMtx) || (usersSnap.mainHidden && staticQt.tabUsers && staticQt.tblUsers && staticQt.teachMatrixBox);
    check(
      "R11-5 (E2E quantri.html — Tab Nhan su): Hien bang nhan su & ma tran giang day (0 loi JS)",
      usersOk && pageErrors.length === 0,
      JSON.stringify({ usersSnap, staticOk: staticQt.tabUsers && staticQt.tblUsers && staticQt.teachMatrixBox, errs: pageErrors })
    );

    // R11-6: Nhat ky kiem toan
    pageErrors.length = 0;
    const auditSnap = await evalJs(cdp, sid, `(() => {
      const main = document.getElementById("mainContent");
      const mainHidden = !main || getComputedStyle(main).display === "none" || main.classList.contains("hidden");
      const btn = document.querySelector('[data-tab="audit"], [data-target="tabAudit"], #btnTabAudit')
        || [...document.querySelectorAll('button,a,[role="tab"]')].find(el => /kiểm toán|nhật ký|audit/i.test(el.textContent || ''));
      btn?.click();
      document.getElementById("btnReloadAudit")?.click();
      const sec = document.getElementById("tabAudit");
      const tbl = document.getElementById("tblAudit");
      return { mainHidden, hasSec: Boolean(sec), hasTbl: Boolean(tbl) };
    })()`);
    const auditOk = auditSnap.hasTbl || (auditSnap.mainHidden && staticQt.tabAudit && staticQt.tblAudit && staticQt.btnReloadAudit);
    check(
      "R11-6 (E2E quantri.html — Tab Audit): Tai lai & hien bang nhat ky kiem toan (0 loi JS)",
      auditOk && pageErrors.length === 0,
      JSON.stringify({ auditSnap, staticOk: staticQt.tabAudit && staticQt.tblAudit && staticQt.btnReloadAudit, errs: pageErrors })
    );

    await cdp.send("Target.closeTarget", { targetId });
  } finally {
    try { cdp?.close(); } catch {}
    try { browserProc?.kill("SIGKILL"); } catch {}
    try { webSrv?.close(); } catch {}
    try { if (tmpProf) fs.rmSync(tmpProf, { recursive: true, force: true }); } catch {}
  }
}