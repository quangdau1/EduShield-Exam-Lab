// EduShield v8.5 — Automated Live Production E2E Test Suite
// Chay truc tiep tren https://edushield-exam-edu.web.app <-> https://edushield-cloud-core.onrender.com (Neon PostgreSQL RLS)
// Khong can Playwright/Puppeteer: dung built-in fetch + WebSocket (CDP) voi Chrome/Edge headless.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";

const SITE_URL = (process.env.EDUSHIELD_SITE_URL || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const EXPECTED_CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const FIREBASE_ID_TOKEN = String(process.env.EDUSHIELD_FIREBASE_ID_TOKEN || "").trim();

const HTML_PAGES = [
  "/index.html",
  "/index-v2.html",
  "/exam-v7.html",
  "/tai-app.html",
  "/portal/index.html",
  "/portal/trungtam-v7.html",
  "/portal/nganhang.html",
  "/portal/giamthi.html",
  "/portal/hoidong.html",
  "/portal/baocao.html",
  "/portal/quantri.html",
  "/portal/kiemtranhanh.html"
];

const results = [];
function record(group, name, ok, detail = "") {
  results.push({ group, name, ok, detail });
  const tag = ok ? "[PASS]" : "[FAIL]";
  console.log(`${tag} [${group}] ${name}${detail ? " — " + detail : ""}`);
}

async function runGate(group, name, fn) {
  try {
    const detail = await fn();
    record(group, name, true, detail || "");
  } catch (err) {
    record(group, name, false, err?.message || String(err));
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 30000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
}

function extractSameOriginAssets(html, pagePath) {
  const assets = new Set();
  const re = /<(?:script|link)\b[^>]+(?:src|href)=["']([^"'#]+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw || /^(?:data:|mailto:|javascript:|tel:)/i.test(raw)) continue;
    try {
      const resolved = new URL(raw, SITE_URL + pagePath);
      if (resolved.origin === SITE_URL && /\.(?:m?js|css|json|svg|png|ico|webp)$/i.test(resolved.pathname)) {
        assets.add(resolved.pathname);
      }
    } catch {}
  }
  return Array.from(assets);
}

// =========================================================================
// NHOM A: HOSTING & TOAN VEN 12 TRANG HTML + TAI NGUYEN NOI BO
// =========================================================================
const discoveredAssets = new Set();

await runGate("A1", "12/12 trang HTML tren edushield-exam-edu.web.app tra 200 & Cache-Control no-cache", async () => {
  const bad = [];
  for (const p of HTML_PAGES) {
    const r = await fetchWithTimeout(`${SITE_URL}${p}?_t=${Date.now()}`);
    const body = await r.text();
    const cc = (r.headers.get("cache-control") || "").toLowerCase();
    if (r.status !== 200) bad.push(`${p}: HTTP ${r.status}`);
    else if (body.trim().length < 200) bad.push(`${p}: noi dung qua ngan (${body.length}B)`);
    else if (!cc.includes("no-cache")) bad.push(`${p}: thieu Cache-Control no-cache (${cc || "none"})`);
    for (const a of extractSameOriginAssets(body, p)) discoveredAssets.add(a);
  }
  assert(bad.length === 0, bad.join(" | "));
  return `12/12 trang OK, phat hien ${discoveredAssets.size} tai nguyen noi bo`;
});

await runGate("A2", "Toan bo tai nguyen JS/CSS/Asset cung ten mien khong bi 404", async () => {
  const assets = Array.from(discoveredAssets).sort();
  assert(assets.length > 0, "Khong trich xuat duoc asset nao tu 12 trang HTML");
  const bad = [];
  await Promise.all(assets.map(async (a) => {
    const r = await fetchWithTimeout(`${SITE_URL}${a}`, { method: "GET" });
    if (r.status !== 200) bad.push(`${a} -> ${r.status}`);
  }));
  assert(bad.length === 0, `Asset loi: ${bad.join(", ")}`);
  return `${assets.length}/${assets.length} asset tra 200 OK`;
});

// =========================================================================
// NHOM B: CAU HINH PRODUCTION & KET NOI RENDER CLOUD CORE + NEON RLS
// =========================================================================
await runGate("B1", "v7-config.js & cloud-core-client.js tren Hosting tro dung Render Cloud Core", async () => {
  const rCfg = await fetchWithTimeout(`${SITE_URL}/portal/shared/v7-config.js?_t=${Date.now()}`);
  assert(rCfg.status === 200, `v7-config.js -> HTTP ${rCfg.status}`);
  const cfgTxt = await rCfg.text();
  assert(cfgTxt.includes(`DEFAULT_V7_CLOUD_URL = "${EXPECTED_CLOUD_URL}"`), `v7-config.js sai URL: ${cfgTxt.trim()}`);

  const rCli = await fetchWithTimeout(`${SITE_URL}/portal/shared/cloud-core-client.js?_t=${Date.now()}`);
  assert(rCli.status === 200, `cloud-core-client.js -> HTTP ${rCli.status}`);
  const cliTxt = await rCli.text();
  assert(cliTxt.includes("DEFAULT_V7_CLOUD_URL"), "cloud-core-client.js khong doc DEFAULT_V7_CLOUD_URL");
  return `DEFAULT_V7_CLOUD_URL = ${EXPECTED_CLOUD_URL}`;
});

await runGate("B2", "Render Cloud Core /v1/health & /v1/ready -> 200 OK (postgres_rls + edushield-lab)", async () => {
  const t0 = Date.now();
  const rH = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/health`, { headers: { Origin: SITE_URL } }, 65000);
  assert(rH.status === 200, `/v1/health -> ${rH.status}`);
  const h = await rH.json();
  assert(h.ok === true && h.store_mode === "postgres_rls", `Health bat thuong: ${JSON.stringify(h)}`);

  const rR = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/ready`, { headers: { Origin: SITE_URL } }, 30000);
  assert(rR.status === 200, `/v1/ready -> ${rR.status}`);
  const rd = await rR.json();
  assert(rd.ok === true && rd.ready === true, `Ready=false: ${JSON.stringify(rd)}`);
  assert(rd.store_mode === "postgres_rls", `store_mode=${rd.store_mode}`);
  assert(rd.firebase_project_id === "edushield-lab", `firebase_project_id=${rd.firebase_project_id}`);
  assert(rd.cors_restricted === true, `cors_restricted=${rd.cors_restricted}`);
  return `Ready trong ${Date.now() - t0}ms | store=${rd.store_mode} | storage=${rd.storage_mode} | ai=${rd.ai_provider}`;
});

// =========================================================================
// NHOM C: AN NINH CORS & ZERO-TRUST AUTH GUARD
// =========================================================================
await runGate("C1", "CORS Preflight cho phep edushield-exam-edu.web.app va chan origin la", async () => {
  const rAllow = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/qbank/meta`, {
    method: "OPTIONS",
    headers: {
      Origin: SITE_URL,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "Authorization, Content-Type"
    }
  });
  const acaoAllow = rAllow.headers.get("access-control-allow-origin") || "";
  assert(acaoAllow === SITE_URL, `Origin hop le bi sai ACAO: "${acaoAllow}"`);

  const evilOrigin = "https://evil-untrusted-origin.example";
  const rDeny = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/qbank/meta`, {
    method: "OPTIONS",
    headers: {
      Origin: evilOrigin,
      "Access-Control-Request-Method": "GET"
    }
  });
  const acaoDeny = rDeny.headers.get("access-control-allow-origin") || "";
  assert(acaoDeny !== evilOrigin && acaoDeny !== "*", `LO HONG CORS! Phan chieu origin la: "${acaoDeny}"`);
  return `Allowed="${acaoAllow}" | BlockedEvilACAO="${acaoDeny || "(khong cap)"}"`;
});

await runGate("C2", "Zero-Trust: 6 API loi tu choi request khong co JWT (401)", async () => {
  const endpoints = [
    ["GET", "/v1/qbank/meta"],
    ["GET", "/v1/vaults"],
    ["GET", "/v1/sessions"],
    ["GET", "/v1/audit-logs"],
    ["GET", "/v1/interop/profiles"],
    ["GET", "/v1/grading/queue"]
  ];
  const bad = [];
  for (const [m, ep] of endpoints) {
    const r = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}${ep}`, { method: m, headers: { Origin: SITE_URL } });
    if (r.status !== 401) bad.push(`${m} ${ep} -> ${r.status}`);
  }
  assert(bad.length === 0, `Lo hong auth: ${bad.join(", ")}`);
  return "6/6 endpoint tra 401 Unauthorized khi khong co token";
});

await runGate("C3", "Zero-Trust: tu choi JWT gia mao & Firebase ID Token gia mao (401)", async () => {
  const rFakeJwt = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/qbank/meta`, {
    headers: { Origin: SITE_URL, Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhdHRhY2tlciJ9.invalidsig" }
  });
  assert(rFakeJwt.status === 401, `Fake JWT tra ${rFakeJwt.status} thay vi 401`);

  const rFakeFb = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/auth/exchange-firebase`, {
    method: "POST",
    headers: { Origin: SITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify({ firebase_id_token: "fake.firebase.idtoken" })
  });
  assert(rFakeFb.status === 401 || rFakeFb.status === 400, `Fake Firebase token tra ${rFakeFb.status}`);
  return `Fake JWT -> ${rFakeJwt.status} | Fake Firebase exchange -> ${rFakeFb.status}`;
});

// =========================================================================
// NHOM D: KIEM THU TRINH DUYET THAT (HEADLESS CHROME/EDGE QUA CDP)
// =========================================================================
function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

class SimpleCDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async open() {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("CDP WebSocket open timeout")), 10000);
      this.ws.addEventListener("open", () => { clearTimeout(t); resolve(); }, { once: true });
      this.ws.addEventListener("error", (e) => { clearTimeout(t); reject(new Error("CDP WS error: " + (e.message || ""))); }, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) fn(msg.params || {});
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 25000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const browserExe = findBrowserExecutable();
if (!browserExe) {
  record("D0", "Tim trinh duyet Headless Chrome/Edge", false, "Khong tim thay chrome.exe hoac msedge.exe");
} else {
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edushield-live-e2e-"));
  const proc = spawn(browserExe, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ], { stdio: "ignore" });

  let cdp = null;
  try {
    // Cho CDP HTTP endpoint san sang
    let pageTarget = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        if (r.ok) {
          const list = await r.json();
          pageTarget = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
          if (pageTarget) break;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    assert(pageTarget, "Khong ket noi duoc DevTools cua Headless Browser");

    cdp = new SimpleCDP(pageTarget.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    const pageMetrics = [];
    const currentErrors = { exceptions: [], sameOriginBadHttp: [] };

    cdp.on("Runtime.exceptionThrown", (p) => {
      const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "Unknown JS exception";
      currentErrors.exceptions.push(desc.split("\n")[0]);
    });
    cdp.on("Network.responseReceived", (p) => {
      const url = p.response?.url || "";
      const status = p.response?.status || 0;
      if (url.startsWith(SITE_URL) && status >= 400 && !url.endsWith("/favicon.ico")) {
        currentErrors.sameOriginBadHttp.push(`${status} ${url.replace(SITE_URL, "")}`);
      }
    });

    // D1: Mo that 12/12 trang tren trinh duyet sach
    await runGate("D1", "Headless Browser mo 12/12 trang: 0 uncaught JS exception & 0 loi HTTP noi bo", async () => {
      const failedPages = [];
      for (const p of HTML_PAGES) {
        currentErrors.exceptions.length = 0;
        currentErrors.sameOriginBadHttp.length = 0;

        const loaded = new Promise((resolve) => {
          const timer = setTimeout(resolve, 8000);
          const handler = () => { clearTimeout(timer); resolve(); };
          cdp.listeners.set("Page.loadEventFired", [handler]);
        });
        await cdp.send("Page.navigate", { url: SITE_URL + p });
        await loaded;
        // Cho cac module async/script khoi tao xong
        await new Promise(r => setTimeout(r, 900));

        const evalRes = await cdp.send("Runtime.evaluate", {
          expression: `JSON.stringify({
            href: location.href,
            title: document.title,
            textLen: (document.body?.innerText || "").trim().length
          })`,
          returnByValue: true
        });
        const info = JSON.parse(evalRes.result?.value || "{}");
        pageMetrics.push({ page: p, ...info });

        const errs = [];
        if (currentErrors.exceptions.length > 0) errs.push(`JS: ${currentErrors.exceptions.join("; ")}`);
        if (currentErrors.sameOriginBadHttp.length > 0) errs.push(`HTTP: ${currentErrors.sameOriginBadHttp.join("; ")}`);
        if (!info.textLen || info.textLen < 10) errs.push(`DOM trang (textLen=${info.textLen})`);
        if (errs.length > 0) failedPages.push(`${p} -> ${errs.join(" | ")}`);
      }
      assert(failedPages.length === 0, failedPages.join(" || "));
      return `12/12 trang render sach tren ${path.basename(browserExe)} (0 JS exception, 0 loi HTTP noi bo)`;
    });

    // D2: Kiem chung Browser Fetch + CORS + CloudCoreClient truc tiep tu trang https://edushield-exam-edu.web.app
    await runGate("D2", "Browser thuc thi CloudCoreClient().health() tu edushield-exam-edu.web.app -> Render + Neon", async () => {
      await cdp.send("Page.navigate", { url: SITE_URL + "/portal/trungtam-v7.html" });
      await new Promise(r => setTimeout(r, 1200));

      const evalRes = await cdp.send("Runtime.evaluate", {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          localStorage.clear();
          const mod = await import("/portal/shared/cloud-core-client.js");
          const cfg = mod.getCloudCoreConfig();
          const client = new mod.CloudCoreClient();
          const health = await client.health();
          return JSON.stringify({
            origin: location.origin,
            resolvedCloudUrl: cfg.cloudUrl,
            clientCloudUrl: client.cloudUrl,
            health
          });
        })()`
      });

      if (evalRes.exceptionDetails) {
        throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text);
      }
      const data = JSON.parse(evalRes.result.value);
      assert(data.origin === SITE_URL, `Origin sai: ${data.origin}`);
      assert(data.resolvedCloudUrl === EXPECTED_CLOUD_URL, `Mac dinh cloudUrl sai: ${data.resolvedCloudUrl}`);
      assert(data.health?.ok === true && data.health?.store_mode === "postgres_rls", `Browser health() sai: ${JSON.stringify(data.health)}`);
      return `Browser origin=${data.origin} -> ${data.clientCloudUrl} | store=${data.health.store_mode} | cors_restricted=${data.health.cors_restricted}`;
    });
  } finally {
    if (cdp) cdp.close();
    try { proc.kill(); } catch {}
    await new Promise(r => setTimeout(r, 400));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

// =========================================================================
// NHOM E (TUY CHON): NEU TRUYEN EDUSHIELD_FIREBASE_ID_TOKEN -> TEST DANG NHAP THAT
// =========================================================================
if (FIREBASE_ID_TOKEN) {
  await runGate("E1", "Doi Firebase ID Token that -> Cloud Core JWT & doc Neon RLS", async () => {
    const rEx = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/auth/exchange-firebase`, {
      method: "POST",
      headers: { Origin: SITE_URL, "Content-Type": "application/json" },
      body: JSON.stringify({ firebase_id_token: FIREBASE_ID_TOKEN })
    });
    assert(rEx.status === 200, `exchange-firebase -> ${rEx.status}: ${await rEx.text()}`);
    const ex = await rEx.json();
    assert(ex.access_token, "Khong nhan duoc access_token");
    const rMeta = await fetchWithTimeout(`${EXPECTED_CLOUD_URL}/v1/qbank/meta`, {
      headers: { Origin: SITE_URL, Authorization: `Bearer ${ex.access_token}` }
    });
    assert(rMeta.status === 200, `GET /v1/qbank/meta -> ${rMeta.status}`);
    const meta = await rMeta.json();
    return `Exchange OK (role=${ex.claims?.role}, school=${ex.claims?.school_id}) | qbank items=${(meta.items || []).length}`;
  });
}

// =========================================================================
// TONG KET
// =========================================================================
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
console.log(`\n=== KET QUA KIEM THU TU DONG LIVE PRODUCTION (v8.5): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);