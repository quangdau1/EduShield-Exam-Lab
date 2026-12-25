import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import {
  DEFAULT_GDPT2018_SUBJECTS,
  buildSchoolPolicyJson,
  mergeSchoolPolicyIntoRulePack
} from "../packages/core/curriculum-gdpt2018.js";
import {
  getEffectiveRulePack,
  compileRichHtml,
  lintQuestionWithPack
} from "../packages/core/schema-v2.js";
import {
  countDistinctVariantSlots
} from "../portal/shared/qbank-dedup.js";

const root = process.cwd();
const rulePacks = JSON.parse(fs.readFileSync(path.join(root, "packages/core/rule-packs.json"), "utf8"));

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

console.log("=== CONG 6: MULTIDISCIPLINARY, SMART GUARD & EXAM ROOM DOM GATE (v6.2) ===");

// M1: Du 17 mon GDPT 2018 + 5 ho luat + dong bo school-policy.json voi mon moi STEM
const allCodes = Object.keys(DEFAULT_GDPT2018_SUBJECTS);
const missingInPack = allCodes.filter(c => !rulePacks.subject_profiles[c]);
const pol = buildSchoolPolicyJson({ STEM: { name: "Giáo dục STEM", family: "stem", icon: "🚀" } }, rulePacks, { school_name: "THCS Demo" });
const merged = mergeSchoolPolicyIntoRulePack(rulePacks, pol);
check(
  "M1: Du 17 mon GDPT 2018 trong rule-packs.json + 5 Ho luat + dong bo school-policy.json (them mon STEM)",
  allCodes.length >= 17 && missingInPack.length === 0 && Boolean(merged.subject_profiles.STEM) && merged.policy_synced_school === "THCS Demo",
  JSON.stringify({ count: allCodes.length, missingInPack })
);

// M2: Smart Guard Tin hoc — bao ve $A$1 Excel & giu thut dau dong <pre><code>
const tinPack = getEffectiveRulePack(rulePacks, "TIN");
const excelStem = "Trong bảng tính Excel, công thức =SUM($A$1:$B$5) + $C$2 cho kết quả gì?";
const excelComp = compileRichHtml(excelStem, null, tinPack);
const excelAudit = lintQuestionWithPack({ type: "mc", stem_html: excelStem, options: ["10", "20", "30", "40"], correct_index: 0 }, null, tinPack);
const pyStem = "Cho đoạn lệnh Python:<pre><code>for i in range(3):\n    print(i)\n</code></pre>";
const pyComp = compileRichHtml(pyStem, null, tinPack);
check(
  "M2: Smart Guard Tin hoc — bao ve $A$1:$B$5 & $C$2 (0 loi KaTeX, 0 mathCount gia) + giu thut dong Python",
  excelComp.mathCount === 0 && excelComp.html.includes("$A$1:$B$5") && excelComp.html.includes("$C$2") &&
  excelAudit.ok && pyComp.html.includes("    print(i)\n"),
  JSON.stringify({ mathCount: excelComp.mathCount, html: excelComp.html, issues: excelAudit.issues })
);

// M3: Smart Guard Tieng Anh ($20 / $50) & Ngu van (kho tho 4 dong, 0 canh bao boc hoi toan gia)
const anhPack = getEffectiveRulePack(rulePacks, "ANH");
const engStem = "The museum ticket costs $20 for children and $50 for adults. How much for 2 kids?";
const engComp = compileRichHtml(engStem, null, anhPack);
const engAudit = lintQuestionWithPack({ type: "mc", stem_html: engStem, options: ["$40", "$60", "$70", "$90"], correct_index: 0 }, null, anhPack);

const vanPack = getEffectiveRulePack(rulePacks, "VAN");
const poemStem = "Đọc đoạn thơ sau và trả lời câu hỏi:\nBác đã đi rồi sao, Bác ơi!\nMùa thu đang đẹp, nắng xanh trời.";
const poemComp = compileRichHtml(poemStem, null, vanPack);
const poemAudit = lintQuestionWithPack({ type: "essay", stem_html: poemStem, essay_rubric: "Nêu cảm xúc." }, null, vanPack);
check(
  "M3: Smart Guard Tieng Anh ($20 & $50 khong bien thanh LaTeX) + Ngu van (giu ngat dong tho, 0 loi gia)",
  engComp.mathCount === 0 && engComp.html.includes("$20") && engComp.html.includes("$50") && engAudit.ok &&
  poemComp.html.includes("<br/>Bác đã đi rồi sao") && poemAudit.ok,
  JSON.stringify({ engMath: engComp.mathCount, engIssues: engAudit.issues, poemIssues: poemAudit.issues })
);

// M4: AutoFix Audit Log (Truoc -> Sau) cho KHTN
const khtnPack = getEffectiveRulePack(rulePacks, "KHTN");
const khtnComp = compileRichHtml("Tính nhiệt lượng $Q_{nhi?t} = m \\cdot c \\cdot \\Delta t$.", null, khtnPack);
check(
  "M4: Nhat ky tu sua (autofixes Truoc -> Sau) ghi dung sua phong Q_{nhi?t} -> \\text{nhiệt}",
  Array.isArray(khtnComp.autofixes) && khtnComp.autofixes.length >= 1 &&
  khtnComp.autofixes.some(fx => fx.before.includes("nhi?t") && fx.after.includes("\\text{nhiệt}")),
  JSON.stringify(khtnComp.autofixes)
);

// M5: Generic Stem Guard — KHONG gom nham Tieng Anh & cau "Chon phat bieu dung", van khoa chat bien the Toan
const engQs = [
  { id: "e1", type: "mc", stem_html: "Choose the word whose underlined part is pronounced differently from the others:", options: ["c<u>a</u>t", "h<u>a</u>t", "c<u>a</u>r", "m<u>a</u>t"] },
  { id: "e2", type: "mc", stem_html: "Choose the word whose underlined part is pronounced differently from the others:", options: ["b<u>oo</u>k", "l<u>oo</u>k", "f<u>oo</u>d", "g<u>oo</u>d"] },
  { id: "e3", type: "mc", stem_html: "Choose the word whose underlined part is pronounced differently from the others:", options: ["work<u>ed</u>", "stopp<u>ed</u>", "play<u>ed</u>", "wash<u>ed</u>"] },
  { id: "e4", type: "mc", stem_html: "Choose the word whose underlined part is pronounced differently from the others:", options: ["<u>ch</u>air", "s<u>ch</u>ool", "<u>ch</u>eese", "<u>ch</u>ild"] }
];
const viGenQs = [
  { id: "v1", type: "mc", stem_html: "Chọn phát biểu đúng trong các phát biểu sau:", options: ["CPU là bộ xử lí trung tâm.", "RAM là bộ nhớ ngoài.", "Chuột là thiết bị ra.", "Màn hình là thiết bị vào."] },
  { id: "v2", type: "mc", stem_html: "Chọn phát biểu đúng trong các phát biểu sau:", options: ["Đất nước ta nằm ở Đông Nam Á.", "Sông Hồng đổ ra Ấn Độ Dương.", "Đà Nẵng thuộc vùng Tây Bắc.", "Hà Nội nằm ở đồng bằng sông Cửu Long."] },
  { id: "v3", type: "mc", stem_html: "Chọn phát biểu đúng trong các phát biểu sau:", options: ["Khởi nghĩa Hai Bà Trưng năm 40.", "Chiến thắng Bạch Đằng năm 988.", "Nhà Lý thành lập năm 1225.", "Chiến thắng Điện Biên Phủ năm 1945."] }
];
const mathVars = [
  { id: "m1", type: "short", stem_html: "Tính giá trị biểu thức $A = (6 - x)(x + 6) - (x + 2)^2$ tại $x = \\frac{1}{2}$." },
  { id: "m2", type: "short", stem_html: "Tính giá trị biểu thức $B = (8 - x)(x + 8) - (x - 3)^2$ tại $x = \\frac{1}{2}$." }
];
check(
  "M5: Generic Stem Guard (4 cau Tieng Anh -> 4 khuon; 3 cau 'Chon phat bieu dung' -> 3 khuon; 2 bien the Toan -> 1 khuon)",
  countDistinctVariantSlots(engQs) === 4 && countDistinctVariantSlots(viGenQs) === 3 && countDistinctVariantSlots(mathVars) === 1,
  JSON.stringify({ eng: countDistinctVariantSlots(engQs), viGen: countDistinctVariantSlots(viGenQs), mathVars: countDistinctVariantSlots(mathVars) })
);

// M6: Kiem tra DOM Phong thi index-v2.html tren Chrome/Edge that (Desktop 1280px & Mobile 390px)
function findBrowser() {
  const cands = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
  ];
  return cands.find(p => fs.existsSync(p)) || "";
}

async function runExamDomCheck() {
  const exe = findBrowser();
  if (!exe) { check("M6: Tim trinh duyet Chrome/Edge de kiem DOM index-v2.html", false, "Khong thay msedge/chrome"); return; }
  const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
  const pubDir = path.join(root, "hosting_public");
  const server = http.createServer((req, res) => {
    const cleanUrl = decodeURIComponent((req.url || "/").split("?")[0]);
    const filePath = path.join(pubDir, cleanUrl === "/" ? "index-v2.html" : cleanUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end("404"); return; }
    res.writeHead(200, { "Content-Type": mime[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const dbgPort = 19222 + Math.floor(Math.random() * 500);
  const tmpProfile = path.join(root, "_backups/_tmp_cdp_v62");
  fs.rmSync(tmpProfile, { recursive: true, force: true });
  const proc = spawn(exe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
    `http://127.0.0.1:${port}/index-v2.html`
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
    if (!target) throw new Error("Khong ket noi duoc CDP");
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
    const evalJs = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      return r && r.result && r.result.result ? r.result.result.value : null;
    };

    // Cho module script va KaTeX san sang
    for (let i = 0; i < 60; i++) {
      const ready = await evalJs("Boolean(window.__esExamRenderApi && window.katex && window.renderMathInElement)");
      if (ready) break;
      await new Promise(r => setTimeout(r, 150));
    }

    // Chay test o Mobile 390x844 de kiem tra tran ngang & dfrac + border bang + Excel $A$1
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const domRes = await evalJs(`(() => {
      const box = document.createElement("div");
      box.id = "v62TestBox";
      box.className = "q-text";
      box.style.cssText = "position:fixed;top:0;left:0;width:360px;padding:12px;background:#fff;z-index:99999;box-sizing:border-box";
      const b64 = btoa(unescape(encodeURIComponent("\\\\frac{3}{4} + x")));
      const raw = 'Tính $\\\\frac{1}{2} + \\\\frac{2}{3}$, kiểm tra <es-math d="0" b64="' + b64 + '"></es-math>, Excel =SUM($A$1:$B$5), và bảng:<table class="es-word-table"><tr><th>Cột 1 dài</th><th>Cột 2 dài</th><th>Cột 3 dài</th><th>Cột 4 dài</th><th>Cột 5 dài</th></tr><tr><td>100000</td><td>200000</td><td>300000</td><td>400000</td><td>500000</td></tr></table>';
      box.innerHTML = window.__esExamRenderApi.safeMathHtml(raw);
      document.body.appendChild(box);
      window.__esExamRenderApi.renderKatexIn(box);
      const td = box.querySelector(".es-word-table td");
      const tdStyle = td ? getComputedStyle(td) : null;
      const frac = box.querySelector(".katex .mfrac");
      const scrollWrap = box.querySelector(".es-table-scroll");
      const excelSpan = box.querySelector(".es-excel-ref");
      const esMathLeft = box.querySelectorAll("es-math").length;
      const hasCompiled = box.querySelectorAll(".es-math-compiled .katex").length;
      return {
        qvCssLoaded: [...document.styleSheets].some(ss => String(ss.href || "").includes("question-view.css")),
        fracHeight: frac ? Math.round(frac.getBoundingClientRect().height) : 0,
        esMathLeft,
        hasCompiled,
        tdBorderWidth: tdStyle ? parseFloat(tdStyle.borderTopWidth) : 0,
        hasScrollWrap: Boolean(scrollWrap),
        excelText: excelSpan ? excelSpan.textContent : "",
        excelNotKatex: Boolean(excelSpan && !excelSpan.closest(".katex")),
        mobileOverflow: document.documentElement.scrollWidth > 395
      };
    })()`);
    check(
      "M6: DOM Phong thi index-v2.html (Chrome that Mobile 390px): question-view.css, \\dfrac, <es-math>, vien bang, cuon ngang, bao ve $A$1",
      Boolean(domRes && domRes.qvCssLoaded && domRes.fracHeight >= 18 && domRes.esMathLeft === 0 &&
        domRes.hasCompiled >= 1 && domRes.tdBorderWidth >= 1 && domRes.hasScrollWrap &&
        domRes.excelText === "$A$1:$B$5" && domRes.excelNotKatex && !domRes.mobileOverflow),
      JSON.stringify(domRes)
    );
  } finally {
    try { if (ws) ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    server.close();
    await new Promise(r => setTimeout(r, 250));
    try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
  }
}

async function runPrecheckUiCheck() {
  const exe = findBrowser();
  if (!exe) { check("M7: Tim trinh duyet Chrome/Edge", false, "Khong thay trinh duyet"); return; }
  const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png" };
  const preDir = path.join(root, "precheck_public");
  const server = http.createServer((req, res) => {
    const cleanUrl = decodeURIComponent((req.url || "/").split("?")[0]);
    const filePath = path.join(preDir, cleanUrl === "/" ? "index.html" : cleanUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end("404"); return; }
    res.writeHead(200, { "Content-Type": mime[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const dbgPort = 19822 + Math.floor(Math.random() * 400);
  const tmpProfile = path.join(root, "_backups/_tmp_cdp_v621_pre");
  fs.rmSync(tmpProfile, { recursive: true, force: true });
  const proc = spawn(exe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`,
    `http://127.0.0.1:${port}/index.html`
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
    if (!target) throw new Error("Khong ket noi duoc CDP Precheck");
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
    const evalJs = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      return r && r.result && r.result.result ? r.result.result.value : null;
    };

    for (let i = 0; i < 60; i++) {
      const ready = await evalJs("Boolean(window.__esPrecheckApi && window.__esPrecheckApi.getSubjects && window.__esPrecheckApi.getSubjects().length >= 17)");
      if (ready) break;
      await new Promise(r => setTimeout(r, 150));
    }

    const uiRes = await evalJs(`(async () => {
      const sel = document.getElementById("subjectProfileSel");
      const optCount = sel ? sel.querySelectorAll("option").length : 0;
      const grpCount = sel ? sel.querySelectorAll("optgroup").length : 0;
      const selWidth = sel ? Math.round(sel.getBoundingClientRect().width) : 999;
      await window.__esPrecheckApi.setSubject("VAN");
      const stVan = window.__esPrecheckApi.getState();
      await window.__esPrecheckApi.setSubject("AM_NHAC");
      const stArt = window.__esPrecheckApi.getState();
      const btnPol = document.getElementById("btnPolicyIo");
      if (btnPol) btnPol.click();
      const modalOpen = Boolean(document.getElementById("polExport") && document.getElementById("polImportFile"));
      return { optCount, grpCount, selWidth, vanFam: stVan.ruleFamily, artFam: stArt.ruleFamily, modalOpen };
    })()`);

    check(
      "M7: Chrome that tren Tram Tien kiem (17 mon / 5 optgroup, width < 220px, doi mon VAN/AM_NHAC dung ho luat, nut Policy JSON hoat dong)",
      Boolean(jsErrors.length === 0 && uiRes && uiRes.optCount === 17 && uiRes.grpCount === 5 &&
        uiRes.selWidth < 220 && uiRes.vanFam === "social_humanities" && uiRes.artFam === "arts_practice" && uiRes.modalOpen),
      JSON.stringify({ jsErrors, uiRes })
    );
  } finally {
    try { if (ws) ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    server.close();
    await new Promise(r => setTimeout(r, 250));
    try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
  }
}

await runExamDomCheck();
await runPrecheckUiCheck();
console.log(`\n=== KET QUA CONG 6 (MULTIDISCIPLINARY & EXAM DOM): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);