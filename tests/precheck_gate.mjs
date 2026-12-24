import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildEspkg, verifyEspkg, lintQuestionWithPack } from "../packages/core/schema-v2.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_PUB = path.join(ROOT, "precheck_public");
const RULE_PACK = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/core/rule-packs.json"), "utf8"));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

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

console.log("=== PHA 2 PRECHECK GATE (Schema v2 + Semantic Linter + Chrome CDP) ===");

// ===== PHAN A: UNIT TESTS CHO SCHEMA-V2, CAS ASSETS, SEMANTIC LINTER & CHONG GIA MAO =====
{
  const evapQ = {
    type: "essay",
    stem_html: "Cho hai đơn thức và đơn thức chưa biết . Biết rằng tổng của chúng thỏa mãn phương trình: .",
    essay_rubric: "a) [VD] .<br/>b) [VD] .<br/>c) [VD] Tổng . Thay vào: ."
  };
  const rEvap = lintQuestionWithPack(evapQ, null, RULE_PACK);
  check("P2-A1: Semantic Linter bat chinh xac loi boc hoi cong thuc ('a) [VD] .', 'Thay vào: .')", rEvap.needs_review && rEvap.issues.some(x => x.code && x.code.startsWith("EVAP_")), JSON.stringify(rEvap.issues));

  const cleanQ = {
    type: "essay",
    stem_html: "Cho hai đơn thức $A=3x^2y$ và $B$. Biết tổng thỏa mãn phương trình: $A+B=5x^2y$.",
    essay_rubric: "a) [VD] $B=2x^2y$.<br/>b) [VD] $K_{t?ng}=5h^2p$. Thay vào: $K_{t?ng}=20$."
  };
  const rClean = lintQuestionWithPack(cleanQ, null, RULE_PACK);
  check("P2-A2: Cau sach (6 cong thuc, sua K_{t?ng} -> \\text{tổng}) DAT 100% Semantic Linter", rClean.ok && rClean.mathCount === 6, JSON.stringify({ mathCount: rClean.mathCount, issues: rClean.issues }));

  const dummyImg = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const pkg = await buildEspkg({
    fileName: "Test_CAS.docx",
    rulePack: RULE_PACK,
    questions: [
      { type: "mc", stem_html: `Câu 1 <img src="${dummyImg}" /> $x+1$`, options: ["$1$", "$2$"], correct_index: 0, hdg: `Xem <img src="${dummyImg}" />` },
      { type: "short", stem_html: `Câu 2 <img src="${dummyImg}" /> $2<a<3$`, short_answer: "5" }
    ]
  });
  const verOk = await verifyEspkg(pkg);
  check("P2-A3: Khu trung lap 3 anh giong nhau -> 1 tai nguyen CAS & ky SHA-256 hop le", pkg.audit_summary.asset_count === 1 && verOk.ok && verOk.audit_passed, JSON.stringify({ assets: pkg.audit_summary.asset_count, verOk }));

  const tampered = JSON.parse(JSON.stringify(pkg));
  tampered.items[0].source.correct_index = 1;
  const verBad = await verifyEspkg(tampered);
  check("P2-A4: verifyEspkg PHAT HIEN va CHAN goi .espkg.json bi sua tay", !verBad.ok && !verBad.valid_signature, JSON.stringify(verBad));

  const allFiles = [];
  const walk = d => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, ent.name);
      if (ent.isDirectory()) walk(fp);
      else allFiles.push(fp);
    }
  };
  walk(PRE_PUB);
  const fbSdkRe = /firebase-(?:app|auth|database|firestore|storage|core)|gstatic\.com\/firebasejs|firebaseio\.com|getDatabase\s*\(|initializeApp\s*\(/i;
  const fbHits = allFiles.filter(fp => fbSdkRe.test(fs.readFileSync(fp, "utf8")));
  check("P2-A5: precheck_public/ SACH 100% — 0 ket noi / SDK Firebase", fbHits.length === 0, fbHits.join(", "));
}

// ===== PHAN B: CHAY CHROME THAT TREN PRECHECK_PUBLIC/INDEX.HTML =====
function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  throw new Error("Khong tim thay Chrome/Edge.");
}

function startPrecheckServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const fp = path.join(PRE_PUB, urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, ""));
      if (!fp.startsWith(PRE_PUB) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream" });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, baseUrl: `http://127.0.0.1:${srv.address().port}` }));
  });
}

async function launchCdp(browserPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "es-p2-gate-"));
  const proc = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-extensions",
    "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Timeout khoi dong Chrome")), 15000);
    proc.stderr.on("data", c => {
      buf += c.toString("utf8");
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
  });

  let wsUrl = "";
  for (let i = 0; i < 20; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find(x => x.type === "page" && x.webSocketDebuggerUrl);
    if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    await new Promise(r => setTimeout(r, 120));
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });

  let seq = 1;
  const pending = new Map();
  const loadListeners = new Set();
  const exceptions = [];
  ws.addEventListener("message", ev => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === "Page.loadEventFired") {
      for (const fn of Array.from(loadListeners)) fn();
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params && msg.params.exceptionDetails;
      exceptions.push((d && d.exception && d.exception.description) || (d && d.text) || "Exception");
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const navigateAndWait = url => new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(t); loadListeners.delete(finish); resolve(); };
    const t = setTimeout(() => { loadListeners.delete(finish); reject(new Error("Timeout load " + url)); }, 20000);
    loadListeners.add(finish);
    send("Page.navigate", { url }).catch(reject);
  });
  const evalJs = async expression => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r && r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r && r.result ? r.result.value : undefined;
  };

  await send("Page.enable");
  await send("Runtime.enable");

  return {
    navigateAndWait, evalJs, exceptions,
    close: () => {
      try { ws.close(); } catch {}
      try { proc.kill(); } catch {}
      setTimeout(() => { try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {} }, 300);
    }
  };
}

const sampleText = [
  "Câu 4. [TL] [VD] Cho hai đơn thức $A = 3x^2y$ và $B$. Biết tổng thỏa mãn phương trình: $A + B = 5x^2y$.",
  "a) [VD] Tìm đơn thức $B$.",
  String.raw`b) [VD] Tính $P=(2x^{2}y)\cdot (3xy^{2})\cdot (a\cdot x^{2}y)=6a\cdot x^{5}y^{4}$.`,
  "[HDG] a) [VD] $B = 2x^2y$. b) [VD] Tổng $K_{t?ng} = 5h^2p$. Thay vào: $K_{t?ng} = 20$.",
  "",
  "Câu 57. [VD] Hai đơn thức $M=(a-2)x^4y^2$ và $N=(3-a)x^4y^2$. Khẳng định nào đúng?",
  String.raw`A. Đúng, vì $M \cdot N < 0$.`,
  String.raw`[[U]]B. Sai, vì nếu $2 < a < 3$ thì $M \cdot N > 0$.[[/U]]`,
  "C. Đúng, vì $M + N > 0$.",
  String.raw`D. Sai, vì phụ thuộc $x, y$. Hướng dẫn giải chi tiết: Xét $1^{3}<\left( 1+\frac{1}{y} \right)^{3}\le 2^{3}$.`,
  "",
  "Câu 99. [TL] [VD] Cho đơn thức và đơn thức chưa biết .",
  "[HDG] a) [VD] . b) [VD] Tính $X_{q?z}$."
].join("\n");

const { srv, baseUrl } = await startPrecheckServer();
const cdp = await launchCdp(findBrowser());
try {
  await cdp.navigateAndWait(`${baseUrl}/index.html`);
  const rep = await cdp.evalJs(`(async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      if (window.__esPrecheckApi && window.katex) break;
      await new Promise(r => setTimeout(r, 80));
    }
    const sample = ${JSON.stringify(sampleText)};
    await window.__esPrecheckApi.parseRaw(sample, "BoDeVang_Pha2.txt");
    const pkg = window.__esPrecheckApi.getPackage();
    const ver = await window.__esPrecheckApi.verifyPackage(pkg);
    const compiledNodes = Array.from(document.querySelectorAll("#questionList .es-math-compiled .katex"));
    const zeroW = compiledNodes.filter(k => k.getBoundingClientRect().width <= 0).length;
    const anchors = document.querySelectorAll("#questionList a").length;
    return {
      total: pkg.audit_summary.total,
      passedCount: pkg.audit_summary.passed_count,
      failedCount: pkg.audit_summary.failed_count,
      precompiled: pkg.katex_precompiled,
      validSig: ver.valid_signature,
      q0Ok: pkg.items[0].audit.ok,
      q1Ok: pkg.items[1].audit.ok,
      q1Issues: pkg.items[1].audit.issues,
      q2Review: pkg.items[2].audit.needs_review,
      compiledKatexCount: compiledNodes.length,
      zeroWidth: zeroW,
      swallowedAnchors: anchors
    };
  })()`);

  check("P2-B1: Trang precheck_public/index.html nap 0 loi JS", cdp.exceptions.length === 0, JSON.stringify(cdp.exceptions));
  check("P2-B2: Bien dich Dual-Layer thanh cong (Cau 4 & 57 DAT, Cau 99 vao needs_review)", rep.total === 3 && rep.q0Ok && rep.q1Ok && rep.q2Review && rep.precompiled && rep.validSig, JSON.stringify(rep));
  check("P2-B3: 100% HTML KaTeX bien dich san (17/17 CT) hien thi width > 0px & 0 nuot the <a>", rep.compiledKatexCount === 17 && rep.zeroWidth === 0 && rep.swallowedAnchors === 0, JSON.stringify(rep));

  // P2-B4: Kiem chung giu xuong dong <br/> trong loi giai & phat hien cau trung / lech dap an
  const sample2Text = [
    "Câu 1. [TL] [VD] Tính đơn thức $S=5x^2y$.",
    "[HDG] a). [NB]",
    "- Dòng 1: $5$.",
    "- Dòng 2: $2+1=3$.",
    "b). [TH]",
    "- Dòng 3: $S_{\\text{tổng}}=3S$.",
    "",
    "Câu 2. [NB] Chọn đơn thức đúng?",
    "A. $x+1$.",
    "[[U]]B. $2x^2y$.[[/U]]",
    "C. $\\frac{2}{x}$.",
    "D. $x-1$.",
    "",
    "Câu 3. [NB] Chọn đơn thức đúng?",
    "[[U]]A. $x+1$.[[/U]]",
    "B. $2x^2y$.",
    "C. $\\frac{2}{x}$.",
    "D. $x-1$."
  ].join("\n");
  const repDup = await cdp.evalJs(`(async () => {
    await window.__esPrecheckApi.parseRaw(${JSON.stringify(sample2Text)}, "Test_Break_Dup.txt");
    const pkg = window.__esPrecheckApi.getPackage();
    const d = window.__esPrecheckApi.getDuplicates();
    const rub = (pkg.items[0] && pkg.items[0].compiled && pkg.items[0].compiled.essay_rubric) || "";
    const brCount = rub.toLowerCase().split("<br").length - 1;
    return { brCount, dup: d };
  })()`);
  check("P2-B4: Giu nguyen xuong dong <br/> trong loi giai (>=4 dong) & phat hien trung de lech dap an", repDup.brCount >= 4 && repDup.dup.dupCount === 2 && repDup.dup.conflictCount === 1, JSON.stringify(repDup));

  // P2-B5: Kiem chung Sua 2 cot v5.3 tren Tram Tien kiem (2 cot cuon doc lap, bam Tim loi boi den dung cong thuc hong phong)
  const repEd = await cdp.evalJs(`(async () => {
    const sampleErr = "Câu 1. [TL] [VD] Tính đơn thức $S=5x^2y$.\\n[HDG] a) [NB] Diện tích $S_{x?z}=15xy$.";
    await window.__esPrecheckApi.parseRaw(sampleErr, "Test_JumpErr.txt");
    window.__esPrecheckApi.openEditor(0);
    const ta = document.getElementById("edHdg");
    const jBtn = document.querySelector("#edAuditBar .ed-jump-err");
    let sel = "";
    if (jBtn) {
      jBtn.click();
      sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    }
    const hasPanes = Boolean(document.getElementById("edLeftPane") && document.getElementById("edRightPane"));
    const errMarks = document.querySelectorAll("#edLiveCompiled .es-err-mark").length;
    document.getElementById("edClose").click();
    return { hasPanes, sel, errMarks };
  })()`);
  check("P2-B5: Tram Tien kiem Sua 2 cot v5.3 co 2 khung doc lap, bam Tim loi boi den dung $S_{x?z}=15xy$ & to do ben phai", repEd.hasPanes && repEd.sel.includes("x?z") && repEd.errMarks >= 1, JSON.stringify(repEd));

  // P2-B6: Chong bao gia EVAP_SUBITEM_DOT tren dinh dang a). [NB] ... (Cau 13/14) & nut Dong gon khung
  const q13Sample = [
    "Câu 13. Cho hai đa thức $M$ và $N$. Xét tính đúng sai:",
    "[[U]]a) $M = (x - 5)(4x - 1)$.[[/U]]",
    "[[U]]b) $N = (x - 3)(x - 4)$.[[/U]]",
    "c) Phương trình $M = 0$ có hai nghiệm là $x = 5$ và $x = -0,25$.",
    "[[U]]d) Hai phương trình $M = 0$ và $N = 0$ không có nghiệm chung.[[/U]]",
    "[HDG]",
    String.raw`a). [NB] Phát biểu là ĐÚNG vì $M = 4x(x - 5) - (x - 5) = (x - 5)(4x - 1)$. (0,25 điểm)`,
    String.raw`b). [NB] Phát biểu là ĐÚNG vì $N = x^2 - 3x - 4x + 12 = (x - 3)(x - 4)$. (0,25 điểm)`,
    String.raw`c). [TH] Phát biểu là SAI vì $M = 0 \Leftrightarrow x = 5$ hoặc $x = \frac{1}{4} = 0,25$. (0,25 điểm)`,
    String.raw`d). [VD] Phát biểu là ĐÚNG vì tập nghiệm không chung. (0,25 điểm)`
  ].join("\n");
  const repNoFalse = await cdp.evalJs(`(async () => {
    await window.__esPrecheckApi.parseRaw(${JSON.stringify(q13Sample)}, "Test_Cau13_NoFalseEvap.txt");
    const pkg = window.__esPrecheckApi.getPackage();
    window.__esPrecheckApi.openEditor(0);
    const closeBtn = document.getElementById("edClose");
    const closeInView = closeBtn ? (closeBtn.getBoundingClientRect().right <= window.innerWidth - 2) : false;
    if (closeBtn) closeBtn.click();
    return {
      failed: pkg.audit_summary.failed_count,
      passed: pkg.audit_summary.passed_count,
      issues: pkg.items[0] ? pkg.items[0].audit.issues : [],
      closeInView
    };
  })()`);
  check("P2-B6: Dinh dang a). [NB] ... (Cau 13/14) KHONG bao gia EVAP_SUBITEM_DOT (0 loi) & nut Dong gon trong khung", repNoFalse.failed === 0 && repNoFalse.passed === 1 && repNoFalse.closeInView, JSON.stringify(repNoFalse));
  // P2-B7: Nut Xem truoc / In PDF / Word mo khoa, o chon Mon gon, iframe Xem truoc A4 hoat dong & phan thuc can doi (\dfrac)
  const repV602 = await cdp.evalJs(`(() => {
    const sel = document.getElementById("subjectProfileSel");
    const selW = sel ? Math.round(sel.getBoundingClientRect().width) : 999;
    const btn = document.getElementById("btnExportDoc");
    const btnEnabled = Boolean(btn && !btn.disabled);
    if (btn) btn.click();
    const modal = document.getElementById("exportModal");
    const frame = document.getElementById("exPreviewFrame");
    const hasIframe = Boolean(modal && modal.style.display === "flex" && frame && frame.srcdoc && frame.srcdoc.includes("Bản in A4"));
    const closeEx = document.getElementById("exClose");
    if (closeEx) closeEx.click();
    const pkg = window.__esPrecheckApi.getPackage();
    const hdgHtml = pkg && pkg.items && pkg.items[0] && pkg.items[0].compiled ? pkg.items[0].compiled.hdg : "";
    return { selW, btnEnabled, hasIframe, hasDfracStyle: hdgHtml.includes("displaystyle") || hdgHtml.includes("mfrac") };
  })()`);
  check("P2-B7: O chon Mon gon (<220px), mo khoa nut Xem truoc/In PDF/Word, hien iframe A4 & phan thuc can doi", repV602.selW < 220 && repV602.btnEnabled && repV602.hasIframe && repV602.hasDfracStyle, JSON.stringify(repV602));
} finally {
  cdp.close();
  srv.close();
}

console.log(`\n=== KET QUA PHA 2 PRECHECK GATE: ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);