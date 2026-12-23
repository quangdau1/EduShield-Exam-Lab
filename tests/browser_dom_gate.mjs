import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg"
};

const HARNESS_HTML = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>EduShield Browser DOM Gate (Pha 1)</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
</head>
<body>
  <div id="mount" style="font-size:15px;line-height:1.6;padding:16px"></div>
  <script type="module">
    import { parseRawText } from "/portal/shared/docx-parser.js";
    import { shieldMath, unshieldMath, protectMathForHtml, protectQuestionForRender, sanitizeRichMathText } from "/portal/shared/safe-math-renderer.js";

    function formatRichLines(html) {
      const sh = shieldMath(sanitizeRichMathText(html));
      let s = sh.text.replace(/(^|<br\\s*\\/?>|\\s+)([a-d])\\)\\.?\\s*(\\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\\])?/gi, (m, pre, ltr, lvTag) => {
        const br = pre && pre.includes("<br") ? pre : (pre === "" ? "" : "<br/>");
        const lvBadge = lvTag ? " <span>" + lvTag + "</span>" : "";
        return br + "<b>" + ltr.toLowerCase() + ")</b>" + lvBadge + " ";
      });
      return protectMathForHtml(unshieldMath(s.replace(/^(?:<br\\s*\\/?>\\s*)+/i, ""), sh.tokens));
    }

    const sample = [
      "Câu 4. [TL] [VD] Cho hai đơn thức $A = 3x^2y$ và đơn thức chưa biết $B$. Biết rằng tổng của chúng thỏa mãn phương trình: $A + B = 5x^2y$.",
      "a) [VD] Tìm đơn thức $B$.",
      "b) [VD] Tính $P=(2x^{2}y)\\cdot (3xy^{2})\\cdot (a\\cdot x^{2}y)=(2\\cdot 3\\cdot a)\\cdot (x^{2}\\cdot x\\cdot x^{2})\\cdot (y\\cdot y^{2}\\cdot y)=6a\\cdot x^{5}y^{4}$.",
      "c) [VD] Tính $K_{t?ng}$ khi $x = 1, y = 2$.",
      "[HDG] a) [VD] $B = 2x^2y$. b) [VD] $P = 6ax^5y^4$. c) [VD] Tổng $K_{t?ng} = 5h^2p$. Thay vào: $K_{t?ng} = 20$.",
      "",
      "Câu 57. [VD] Hai đơn thức $M=(a-2)x^4y^2$ và $N=(3-a)x^4y^2$. Khẳng định nào đúng?",
      "A. Đúng, vì $M \\cdot N < 0$.",
      "[[U]]B. Sai, vì nếu $2 < a < 3$ thì $M \\cdot N > 0$.[[/U]]",
      "C. Đúng, vì $M + N > 0$.",
      "D. Sai, vì phụ thuộc $x, y$. Hướng dẫn giải chi tiết: Xét $1^{3}<\\left( 1+\\frac{1}{y} \\right)^{3}\\le 2^{3}$."
    ].join("\\n");

    const parsed = await parseRawText(sample);
    const mount = document.getElementById("mount");
    mount.innerHTML = parsed.questions.map((rawQ, idx) => {
      const q = protectQuestionForRender(rawQ);
      const optsHtml = (q.options || []).map((o, i) => '<div class="opt" data-opt="' + i + '"><b>' + String.fromCharCode(65 + i) + '.</b> ' + o + '</div>').join("");
      const rubHtml = q.essay_rubric ? '<div class="rubric">' + formatRichLines(q.essay_rubric) + '</div>' : "";
      const hdgHtml = q.hdg ? '<div class="hdg">' + formatRichLines(q.hdg) + '</div>' : "";
      return '<article class="q" data-idx="' + idx + '"><div class="stem">' + formatRichLines(q.stem_html) + '</div>' + optsHtml + rubHtml + hdgHtml + '</article>';
    }).join("");

    window.__DOM_GATE_READY = true;
  </script>
</body>
</html>`;

function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const p of cands) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Khong tim thay Chrome hoac Edge de chay Browser DOM Gate.");
}

let gatePhase = "A";

function startStaticServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      // O Check B, neu Firebase Auth chua dang nhap dinh chuyen huong khoi nganhang.html -> tra 204 de giu nguyen DOM trang dang do
      if (gatePhase === "B" && req.headers["sec-fetch-mode"] === "navigate" && urlPath !== "/portal/nganhang.html") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (urlPath === "/__dom_gate_harness.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(HARNESS_HTML);
        return;
      }
      const fp = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, ""));
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ srv, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchCdp(browserPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "es-dom-gate-"));
  const proc = spawn(browserPath, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-extensions",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Timeout khoi dong Headless Browser. stderr: " + buf.slice(-400))), 15000);
    proc.stderr.on("data", chunk => {
      buf += chunk.toString("utf8");
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    proc.on("exit", code => {
      clearTimeout(timer);
      reject(new Error("Browser thoat som voi ma " + code + ": " + buf.slice(-300)));
    });
  });

  let wsUrl = "";
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await r.json();
    const page = list.find(x => x.type === "page" && x.webSocketDebuggerUrl);
    if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    await new Promise(r => setTimeout(r, 150));
  }
  if (!wsUrl) throw new Error("Khong lay duoc page target WebSocket tu CDP.");

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", e => reject(new Error("Loi ket noi CDP WebSocket: " + e.message)), { once: true });
  });

  let seq = 1;
  const pending = new Map();
  const loadListeners = new Set();
  const exceptions = [];
  ws.addEventListener("message", ev => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === "Page.loadEventFired") {
      for (const fn of Array.from(loadListeners)) fn();
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params && msg.params.exceptionDetails;
      exceptions.push({
        url: d && d.url ? d.url : "",
        text: (d && d.exception && d.exception.description) || (d && d.text) || "Unknown exception"
      });
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const navigateAndWait = (url) => new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      loadListeners.delete(finish);
      resolve();
    };
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      loadListeners.delete(finish);
      reject(new Error("Timeout doi Page.loadEventFired cho " + url));
    }, 20000);
    loadListeners.add(finish);
    send("Page.navigate", { url }).catch(err => {
      if (done) return;
      done = true;
      clearTimeout(t);
      loadListeners.delete(finish);
      reject(err);
    });
  });

  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res && res.exceptionDetails) {
      throw new Error("JS eval error: " + ((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text));
    }
    return res && res.result ? res.result.value : undefined;
  };

  await send("Page.enable");
  await send("Runtime.enable");

  const close = () => {
    try { ws.close(); } catch {}
    try { proc.kill(); } catch {}
    setTimeout(() => { try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {} }, 300);
  };

  return { send, navigateAndWait, evalJs, exceptions, close };
}

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log("  [PASS]", name);
  } else {
    failed++;
    console.error("  [FAIL]", name, detail ? ("-> " + detail) : "");
  }
}

console.log("=== BROWSER DOM GATE (Pha 1 — Headless Chrome/Edge CDP) ===");
const browserPath = findBrowser();
console.log("  Browser:", path.basename(browserPath));
const { srv, baseUrl } = await startStaticServer();
const cdp = await launchCdp(browserPath);

try {
  // ===== CHECK A: Kiem chung tinh tu chu cua <es-math> voi Cau 4 & Cau 57 =====
  gatePhase = "A";
  await cdp.navigateAndWait(`${baseUrl}/__dom_gate_harness.html`);
  const reportA = await cdp.evalJs(`(async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      const slots = Array.from(document.querySelectorAll("es-math"));
      if (window.__DOM_GATE_READY && window.katex && slots.length > 0 && slots.every(el => el.querySelector(".katex"))) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const slots = Array.from(document.querySelectorAll("es-math"));
    const zeroWidth = slots.filter(el => {
      const k = el.querySelector(".katex");
      return !k || k.getBoundingClientRect().width <= 0;
    }).length;
    const katexErrors = document.querySelectorAll(".katex-error, .es-math-err").length;
    const swallowedAnchors = document.querySelectorAll("#mount a").length;
    const optCountQ57 = document.querySelectorAll('article[data-idx="1"] .opt').length;
    const optBText = (document.querySelector('article[data-idx="1"] .opt[data-opt="1"]') || {}).innerText || "";
    const rubricText = (document.querySelector('article[data-idx="0"] .rubric') || {}).innerText || "";
    const mountText = (document.getElementById("mount") || {}).innerText || "";
    const hasEvaporated = /\\ba\\)\\s*\\[?VD\\]?\\s*\\./.test(rubricText) || /Tổng\\s*\\.\\s*Thay vào\\s*:\\s*\\./.test(rubricText);
    const hasSplitAInFormula = (rubricText.match(/\\ba\\)/g) || []).length > 1;
    return {
      katexLoaded: Boolean(window.katex),
      esMathDefined: Boolean(customElements.get("es-math")),
      slotCount: slots.length,
      zeroWidth,
      katexErrors,
      swallowedAnchors,
      optCountQ57,
      optBText,
      rubricText,
      hasEvaporated,
      hasSplitAInFormula,
      hasTong: mountText.includes("tổng")
    };
  })()`);

  check("DOM-A1: KaTeX that & Web Component <es-math> nap thanh cong", reportA.katexLoaded && reportA.esMathDefined, JSON.stringify(reportA));
  check("DOM-A2: 100% the <es-math> tu dung duoc .katex voi chieu rong > 0px (khong goi hydrate thu cong)", reportA.slotCount >= 12 && reportA.zeroWidth === 0, JSON.stringify({ slotCount: reportA.slotCount, zeroWidth: reportA.zeroWidth }));
  check("DOM-A3: 0 loi .katex-error / .es-math-err tren DOM that", reportA.katexErrors === 0, "katexErrors=" + reportA.katexErrors);
  check("DOM-A4: Cau 57 ($2 < a < 3$) KHONG nuot the <a> & giu du 4 phuong an A-D", reportA.swallowedAnchors === 0 && reportA.optCountQ57 === 4 && reportA.optBText.includes("2") && reportA.optBText.includes("3"), JSON.stringify({ swallowedAnchors: reportA.swallowedAnchors, optCountQ57: reportA.optCountQ57, optBText: reportA.optBText }));
  check("DOM-A5: Cau 4 KHONG boc hoi cong thuc ('a) [VD] .') & K_{t?ng} -> tong", !reportA.hasEvaporated && !reportA.hasSplitAInFormula && reportA.hasTong, reportA.rubricText.slice(0, 160));

  // ===== CHECK B: Mo trang that /portal/nganhang.html doi loadEventFired xong moi do =====
  gatePhase = "B";
  cdp.exceptions.length = 0;
  await cdp.navigateAndWait(`${baseUrl}/portal/nganhang.html`);
  const reportB = await cdp.evalJs(`(async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      if (window.katex && customElements.get("es-math") && typeof window.hydrateSafeMath === "function") break;
      await new Promise(r => setTimeout(r, 80));
    }
    const probe = document.createElement("div");
    probe.id = "__es_gate_probe";
    probe.style.cssText = "position:fixed;top:0;left:0;z-index:999999;background:#fff;padding:8px";
    probe.innerHTML = window.protectMathForHtml("Câu 4: $B = 2x^2y$, Câu 57: $2 < a < 3$");
    document.body.appendChild(probe);
    const slots = Array.from(probe.querySelectorAll("es-math"));
    const zeroW = slots.filter(el => !el.querySelector(".katex") || el.querySelector(".katex").getBoundingClientRect().width <= 0).length;
    const errs = probe.querySelectorAll(".katex-error, .es-math-err").length;
    const anchors = probe.querySelectorAll("a").length;
    return {
      path: location.pathname,
      esMathDefined: Boolean(customElements.get("es-math")),
      hasHydrateGlobal: typeof window.hydrateSafeMath === "function",
      probeSlots: slots.length,
      probeZeroWidth: zeroW,
      probeErrors: errs,
      probeAnchors: anchors
    };
  })()`);

  const localExceptions = cdp.exceptions.filter(e => !e.url || e.url.includes("127.0.0.1"));
  check("DOM-B1: Trang that /portal/nganhang.html nap 0 loi JS cuc bo", localExceptions.length === 0, JSON.stringify(localExceptions));
  check("DOM-B2: Trang that nganhang.html co <es-math> + window.hydrateSafeMath & render > 0px", reportB.path === "/portal/nganhang.html" && reportB.esMathDefined && reportB.hasHydrateGlobal && reportB.probeSlots === 2 && reportB.probeZeroWidth === 0 && reportB.probeErrors === 0 && reportB.probeAnchors === 0, JSON.stringify(reportB));

  // ===== CHECK B3: Kiem chung v49-review-queue (loc dung cau loi + nut sua nhanh) & v50-precheck-bridge (Zero-Trust) =====
  const reportB3 = await cdp.evalJs(`(async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      if (window.__esPrecheckBridge && window.__esV49Review && window.__esNormalizerHost) break;
      await new Promise(r => setTimeout(r, 80));
    }
    const { buildEspkg } = await import("/portal/shared/schema-v2.js");
    const pkg = await buildEspkg({
      fileName: "Gate_Test.docx",
      katexObj: window.katex,
      questions: [
        { type: "mc", stem_html: "Câu sạch $2 < a < 3$", options: ["$1$", "$2$"], correct_index: 0, hdg: "$x=1$" },
        { type: "essay", stem_html: "Câu lỗi phông $X_{q?z} + 1$", essay_rubric: "Lời giải $x=2$" }
      ]
    });
    const tampered = JSON.parse(JSON.stringify(pkg));
    tampered.items[0].source.correct_index = 1;
    const badRes = await window.__esPrecheckBridge.ingestEspkgObject(tampered, "Test_Tamper");
    const okRes = await window.__esPrecheckBridge.ingestEspkgObject(pkg, "Test_Valid");
    await new Promise(r => setTimeout(r, 150));
    window.__esV49Review.decorateImportPreview();
    const toggleBtn = document.getElementById("v49ToggleReviewOnly");
    const jumpBtns = document.querySelectorAll("#v49ImportReviewBar [data-v49-jump]").length;
    const fixBtnsBefore = document.querySelectorAll("#bankImportPreview [data-v49-fix]").length;
    if (toggleBtn) toggleBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const cards = Array.from(document.getElementById("bankImportPreview").children).filter(el => el.id !== "v49ImportReviewBar");
    const visibleAfterFilter = cards.filter(c => c.style.display !== "none").length;
    return {
      hasPrecheckBtn: Boolean(document.getElementById("btnOpenPrecheckStudio")),
      hasImportPkgBtn: Boolean(document.getElementById("btnImportEspkgFile")),
      rejectedTampered: badRes && badRes.ok === false,
      acceptedValid: okRes && okRes.ok === true && okRes.count === 2,
      jumpBtns,
      fixBtnsBefore,
      totalCards: cards.length,
      visibleAfterFilter
    };
  })()`);
  check("DOM-B3: Nut Mo Tram Tien kiem + Zero-Trust chan goi gia mao & chap nhan goi hop le", reportB3.hasPrecheckBtn && reportB3.hasImportPkgBtn && reportB3.rejectedTampered && reportB3.acceptedValid, JSON.stringify(reportB3));
  check("DOM-B4: Loc 'Chi hien X cau can ra soat' thu gon dung 1/2 cau loi & hien du nut Sua nhanh", reportB3.totalCards === 2 && reportB3.visibleAfterFilter === 1 && reportB3.jumpBtns === 1 && reportB3.fixBtnsBefore === 1, JSON.stringify(reportB3));

  // ===== CHECK B5: Sua nhanh v5.3 (2 cot cuon doc lap, spellcheck=false, bam Tim loi boi den dung $S_{d?y}=5$, to do <mark> & dong bo hdg/rubric) =====
  const essayQObj = {
    type: "essay",
    stem_html: "Tính đơn thức $S=5x^2y$.",
    essay_rubric: "a). [NB]\n- Dòng 1: $S_{d?y}=5$.\nb). [TH]\n- Dòng 2: $x=1$.",
    hdg: "a). [NB]\n- Dòng 1: $S_{d?y}=5$.\nb). [TH]\n- Dòng 2: $x=1$."
  };
  const fixedRubricStr = "a). [NB]\n- Dòng 1: $S_{\\text{đáy}}=5$.\nb). [TH]\n- Dòng 2: $x=1$.";
  const reportB5 = await cdp.evalJs(`(async () => {
    const essayQ = ${JSON.stringify(essayQObj)};
    window.__esV49Review.openQuickFixModal({ title: "Câu 30", q: essayQ, onSave: () => {} });
    const ta = document.getElementById("v49QfHdg");
    const pv = document.getElementById("v49QfLivePreview");
    const jumpBtn = document.querySelector("#v49QfAuditBar .v53-jump-err");
    const errMarksBefore = pv ? pv.querySelectorAll(".es-err-mark").length : 0;
    let selectedTxt = "";
    if (jumpBtn) {
      jumpBtn.click();
      selectedTxt = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    }
    const hasTwoPanes = Boolean(document.getElementById("v49QfLeftPane") && document.getElementById("v49QfRightPane"));
    const spellOff = ta.getAttribute("spellcheck") === "false";
    ta.value = ${JSON.stringify(fixedRubricStr)};
    ta.dispatchEvent(new Event("input"));
    const auditText = (document.getElementById("v49QfAuditBar") || {}).innerText || "";
    const errMarksAfter = pv ? pv.querySelectorAll(".es-err-mark").length : -1;
    const brCount = pv ? pv.querySelectorAll("br").length : 0;
    document.getElementById("v49QfClose").click();
    return {
      hasTwoPanes,
      spellOff,
      errMarksBefore,
      selectedTxt,
      errMarksAfter,
      passedAfterFix: auditText.includes("ĐẠT 100%"),
      brCount,
      hasCrossMoveBtn: Boolean(document.getElementById("v48BtnMoveSubject"))
    };
  })()`);
  check("DOM-B5: Sua nhanh v5.3 co 2 cot doc lap, bam Tim loi boi den dung $S_{d?y}=5$, to do <mark> & sua xong DAT 100%", reportB5.hasTwoPanes && reportB5.spellOff && reportB5.errMarksBefore >= 1 && reportB5.selectedTxt.includes("d?y") && reportB5.errMarksAfter === 0 && reportB5.passedAfterFix && reportB5.brCount >= 4 && reportB5.hasCrossMoveBtn, JSON.stringify(reportB5));

  // ===== CHECK B6: Hop kiem tra trung v5.3 (toan van Tu luan, tom tat diem lech, nut Toi cho lech, Token Diff & khong tran nut Dong) =====
  const longRubOld = [
    "a). [NB] Diện tích mặt đáy của bể chứa nước là $S_{day} = (5x)\\cdot(3y) = 15xy$.",
    "b). [TH] Thể tích $V$ của hình hộp chữ nhật: $V = S_{day}\\cdot cao = (15xy)\\cdot(2xy) = 30x^2y^2$.",
    "c). [VD] Khi tăng kích thước lên 2 lần thì thể tích mới tăng gấp $8$ lần so với thể tích ban đầu.",
    "d). [VDC] Tại $x=2, y=1$ ta có $V = 30\\cdot 4\\cdot 1 = 120$ m3, chi phí là $12.000.000$ VNĐ — KẾT THÚC TOÀN VĂN CŨ."
  ].join("\n");
  const longRubNew = [
    "a). [NB] Diện tích mặt đáy của bể chứa nước là $S_{day} = (5x)\\cdot(3y) = 15xy$.",
    "b). [TH] Thể tích $V$ của hình hộp chữ nhật: $V = S_{day}\\cdot cao = (15xy)\\cdot(2xy) = 30x^2y^2$.",
    "c). [VD] Khi tăng kích thước lên 2 lần thì thể tích mới tăng gấp $6$ lần so với thể tích ban đầu.",
    "d). [VDC] Tại $x=2, y=1$ ta có $V = 30\\cdot 4\\cdot 1 = 120$ m3, chi phí là $15.000.000$ VNĐ — KẾT THÚC TOÀN VĂN MỚI."
  ].join("\n");
  const mockAnalyzed = [
    { idx: 0, status: "unique", note: "", q: { type: "mc", stem_html: "Câu mới $x+1=2$", options: ["$1$", "$2$"], correct_index: 0 }, fp: { stem_hash: "s0", content_hash: "c0", ans_hash: "a0", img_hash: "noimg" } },
    { idx: 1, status: "exact_dup", note: "Trùng hoàn toàn", q: { type: "mc", stem_html: "Câu trùng 1 $2x$", options: ["$1$", "$2$"], correct_index: 0 }, match: { id: "q_old_1", q: { type: "mc", stem_html: "Câu trùng 1 $2x$", options: ["$1$", "$2$"], correct_index: 0 } }, fp: { stem_hash: "s1", content_hash: "c1", ans_hash: "a1", img_hash: "noimg" } },
    { idx: 2, status: "exact_dup", note: "Trùng hoàn toàn", q: { type: "mc", stem_html: "Câu trùng 2 $3x$", options: ["$1$", "$2$"], correct_index: 0 }, match: { id: "q_old_2", q: { type: "mc", stem_html: "Câu trùng 2 $3x$", options: ["$1$", "$2$"], correct_index: 0 } }, fp: { stem_hash: "s2", content_hash: "c2", ans_hash: "a2", img_hash: "noimg" } },
    { idx: 3, status: "ans_conflict", note: "Trùng đề LỆCH ĐÁP ÁN", q: { type: "mc", stem_html: String.raw`Đơn thức $A=\frac{1}{2}x^3y^2$ có bậc?`, options: ["$3$", "$5$"], correct_index: 1, hdg: "Bậc là $3+2=5$." }, match: { id: "q_old_3", q: { type: "mc", status: "approved", stem_html: String.raw`Đơn thức $A=\frac{1}{2}x^3y^2$ có bậc?`, options: ["$3$", "$5$"], correct_index: 0, hdg: "Bản cũ sai đáp án." } }, fp: { stem_hash: "s3", content_hash: "c3", ans_hash: "a3_new", img_hash: "noimg" } },
    { idx: 4, status: "ans_conflict", note: "Trùng đề LỆCH BIỂU ĐIỂM", q: { type: "essay", stem_html: "Bài toán thực tế bể nước hình hộp chữ nhật $V=30x^2y^2$.", essay_rubric: longRubNew, hdg: longRubNew }, match: { id: "q_old_4", q: { type: "essay", status: "approved", stem_html: "Bài toán thực tế bể nước hình hộp chữ nhật $V=30x^2y^2$.", essay_rubric: longRubOld, hdg: longRubOld } }, fp: { stem_hash: "s4", content_hash: "c4", ans_hash: "a4_new", img_hash: "noimg" } }
  ];
  const reportB6 = await cdp.evalJs(`(async () => {
    const analyzed = ${JSON.stringify(mockAnalyzed)};
    let result = null;
    window.__esBankV48.openDedupReviewModal("Test So Khop", analyzed, async sel => { result = sel; }, { allowReplace: true });
    await new Promise(r => setTimeout(r, 140));
    const modal = document.getElementById("v48DedupModal");
    const box = document.getElementById("v52DedupBox");
    const closeBtn = document.getElementById("v48DdCloseTop");
    const dupDetails = document.getElementById("v52ExactDupDetails");
    const defaultChecked = modal.querySelector('input[name="v52_conf_3"]:checked');
    const mcSummary = (modal.querySelector('.v52-conf-card[data-conf-idx="3"] .v53-diff-summary') || {}).innerText || "";
    const essayCard = modal.querySelector('.v52-conf-card[data-conf-idx="4"]');
    const essayText = essayCard ? essayCard.innerText : "";
    const diffLines = essayCard ? essayCard.querySelectorAll(".v52-diff-line").length : 0;
    const diffToks = essayCard ? essayCard.querySelectorAll(".v53-diff-tok").length : 0;
    const jumpBtns = modal.querySelectorAll("[data-v53-jump-diff]").length;
    const visibleKatex = Array.from(modal.querySelectorAll(".v52-conf-card .katex")).filter(k => !k.closest("details:not([open])"));
    const zeroW = visibleKatex.filter(k => k.getBoundingClientRect().width <= 0).length;
    const boxRect = box.getBoundingClientRect();
    const closeRect = closeBtn.getBoundingClientRect();
    const noHorizClip = closeRect.right <= boxRect.right + 2 && box.scrollWidth <= box.clientWidth + 2;
    const useNewRadio = modal.querySelector('input[name="v52_conf_3"][value="use_new"]');
    useNewRadio.checked = true;
    useNewRadio.dispatchEvent(new Event("change"));
    document.getElementById("v48DdOk").click();
    await new Promise(r => setTimeout(r, 60));
    return {
      dupCollapsedByDefault: Boolean(dupDetails && !dupDetails.open),
      defaultSafeKeepOld: Boolean(defaultChecked && defaultChecked.value === "keep_old"),
      mcSummaryOk: mcSummary.includes("[A]") && mcSummary.includes("[B]"),
      essayHasFullOld: essayText.includes("KẾT THÚC TOÀN VĂN CŨ"),
      essayHasFullNew: essayText.includes("KẾT THÚC TOÀN VĂN MỚI"),
      diffLines,
      diffToks,
      jumpBtns,
      noHorizClip,
      katexCount: visibleKatex.length,
      zeroW,
      insertCount: result ? result.toInsert.length : -1,
      replaceCount: result ? result.toReplace.length : -1,
      replaceTargetId: (result && result.toReplace[0] && result.toReplace[0].match) ? result.toReplace[0].match.id : ""
    };
  })()`);
  check("DOM-B6: Hop trung v5.3 co tom tat diem lech, nut Toi cho lech, bôi màu từ khác (Token Diff), toan van & khong tran khung", reportB6.dupCollapsedByDefault && reportB6.defaultSafeKeepOld && reportB6.mcSummaryOk && reportB6.essayHasFullOld && reportB6.essayHasFullNew && reportB6.diffLines >= 4 && reportB6.diffToks >= 4 && reportB6.jumpBtns === 2 && reportB6.noHorizClip && reportB6.katexCount >= 12 && reportB6.zeroW === 0 && reportB6.insertCount === 1 && reportB6.replaceCount === 1 && reportB6.replaceTargetId === "q_old_3", JSON.stringify(reportB6));

  // ===== CHECK B7: v5.3.1 (chong bao gia lech dap an do ans_hash cu + nut Toi cho lech mo Raw Diff + vien xanh duong bam nhip) =====
  const b7OldEssay = {
    type: "essay",
    stem_html: String.raw`Bài toán hộp quà $V=4x \cdot 2y \cdot 3xy$.`,
    essay_rubric: "a) $S = 8xy$.\nb) $V = 24x^{2}y^{2}$.",
    hdg: "a) $S = 8xy$.\nb) $V = 24x^{2}y^{2}$.",
    stem_hash: "stale_s",
    content_hash: "stale_c",
    ans_hash: "STALE_OLD_HASH_999"
  };
  const b7NewEssay = {
    type: "essay",
    stem_html: String.raw`Bài toán hộp quà $V = 4x \cdot 2y \cdot 3xy$.`,
    essay_rubric: "a) $S=8xy$.\nb) $V=24x^2y^2$.",
    hdg: "a) $S=8xy$.\nb) $V=24x^2y^2$."
  };
  const b7CosmeticConf = [{
    idx: 0,
    status: "ans_conflict",
    note: "Test raw diff",
    q: { type: "essay", stem_html: "Đề", essay_rubric: "Đáp án $x^2$", hdg: "Đáp án $x^2$" },
    match: { id: "q1", q: { type: "essay", stem_html: "Đề", essay_rubric: "Đáp án  $x^2$  ", hdg: "Đáp án  $x^2$  " } },
    fp: { stem_hash: "a", content_hash: "b", ans_hash: "c", img_hash: "noimg" }
  }];
  const reportB7 = await cdp.evalJs(`(async () => {
    const { analyzeDuplicates } = await import("/portal/shared/qbank-dedup.js");
    const an1 = await analyzeDuplicates([${JSON.stringify(b7NewEssay)}], [["q_db_1", ${JSON.stringify(b7OldEssay)}]]);
    window.__esBankV48.openDedupReviewModal("Test Jump Raw", ${JSON.stringify(b7CosmeticConf)}, () => {}, { allowReplace: true });
    await new Promise(r => setTimeout(r, 80));
    const jb = document.querySelector("[data-v53-jump-diff]");
    if (jb) jb.click();
    const rawSlot = document.querySelector(".v53-raw-diff-slot");
    const rawSlotVisible = Boolean(rawSlot && rawSlot.style.display === "block");
    const closeBtn = document.getElementById("v48DdCloseTop");
    const closeInView = closeBtn ? (closeBtn.getBoundingClientRect().right <= window.innerWidth - 2) : false;
    if (closeBtn) closeBtn.click();
    window.__esV49Review.openQuickFixModal({ title: "Test Sync", q: { type: "mc", stem_html: "Đề $x$", options: ["$1$", "$2$"], correct_index: 0, hdg: "Giải $x=1$" }, onSave: () => {} });
    const hdgTa = document.getElementById("v49QfHdg");
    hdgTa.focus(); hdgTa.click();
    const syncBadge = (document.getElementById("v49QfSyncBadge") || {}).innerText || "";
    const hdgPv = document.querySelector('#v49QfLivePreview [data-pv-field="hdg"]');
    const blueBorder = hdgPv ? getComputedStyle(hdgPv).borderLeftColor : "";
    document.getElementById("v49QfClose").click();
    return { dedupStatusNoFalseConflict: an1[0] ? an1[0].status : "", rawSlotVisible, closeInView, syncBadge, blueBorder };
  })()`);
  check("DOM-B7: v5.3.1 chong bao gia ans_conflict do hash cu, nut Toi cho lech mo Raw Diff, nut Dong gon khung & vien xanh duong bam nhip", reportB7.dedupStatusNoFalseConflict === "exact_dup" && reportB7.rawSlotVisible && reportB7.closeInView && reportB7.syncBadge.includes("HDG") && reportB7.blueBorder.includes("37, 99, 235"), JSON.stringify(reportB7));
} finally {
  cdp.close();
  srv.close();
}

console.log(`\n=== KET QUA BROWSER DOM GATE: ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);