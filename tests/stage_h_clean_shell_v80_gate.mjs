#!/usr/bin/env node
// EduShield v8.0 — Cong 17: Clean Shell Architecture, Zero-Firebase exam-v7.html, Multi-Portal Interop (CSDL Nganh Bo GD&DT VN / VnEdu / SMAS / K12 / Custom) & PG Roster Parity
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore, PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const root = process.cwd();
let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  [PASS] ${name}`); }
  else { fail++; console.error(`  [FAIL] ${name}` + (detail ? " -> " + detail : "")); }
}

function findBrowser() {
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find(p => fs.existsSync(p)) || "";
}

async function api(baseUrl, method, urlPath, token = "", body = null) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}

console.log("=== CONG 17: STAGE H v8.0 CLEAN SHELL (STATIC CHECK, ZERO-FIREBASE exam-v7.html, CSDL BO GD&DT/SMAS/K12 & PG ROSTER) ===");

// CS1: Tang 0 Static Check dat 0 FAIL
{
  const r = spawnSync(process.execPath, [path.join(root, "tools/check-static.mjs")], { encoding: "utf8" });
  check(
    "CS1: Tang 0 check-static.mjs dat 0 FAIL (Cu phap JS/MJS + Schema SQL 5 bang/49 cot + IStore 35/35 phuong thuc)",
    r.status === 0 && (r.stdout || "").includes("0 FAIL"),
    (r.stderr || r.stdout || "").slice(0, 220)
  );
}

// CS2: Tach vo sach exam-v7.html (0% Firebase/gstatic) & dung chung 1 nguon portal/shared/exam-runtime-v7.js
{
  const examV7 = fs.readFileSync(path.join(root, "exam-v7.html"), "utf8");
  const idxV2  = fs.readFileSync(path.join(root, "index-v2.html"), "utf8");
  const rtJs   = fs.readFileSync(path.join(root, "portal/shared/exam-runtime-v7.js"), "utf8");
  const v7Lines = examV7.split(/\r?\n/).length;
  const zeroFirebase = !/firebase|gstatic\.com/i.test(examV7);
  const sharedBoth = examV7.includes("portal/shared/exam-runtime-v7.js") && idxV2.includes("portal/shared/exam-runtime-v7.js");
  const noInlineV7InIdx = !idxV2.includes("function compressAndCheckBlur(");
  check(
    `CS2: Trang thi sach exam-v7.html (${v7Lines} dong, 0% Firebase/gstatic) & index-v2.html dung chung portal/shared/exam-runtime-v7.js (${rtJs.split(/\r?\n/).length} dong)`,
    v7Lines < 180 && zeroFirebase && sharedBoth && noInlineV7InIdx,
    JSON.stringify({ v7Lines, zeroFirebase, sharedBoth, noInlineV7InIdx })
  );
}

// CS4: PostgresRlsStore.saveRoster / getRoster dung withTenantTx & class_rosters
{
  const queries = [];
  const fakePool = {
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql: String(sql), params });
          if (/SELECT students_json FROM class_rosters/i.test(sql)) {
            return { rows: [{ students_json: [{ sbd: "8A01", moet_id: "030113000101", full_name: "Nguyễn Văn An", class_id: "8A", dob: "12/05/2013" }] }] };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };
  const pgStore = new PostgresRlsStore(fakePool);
  const ctx = { school_id: "11111111-1111-4111-8111-111111111111", uid: "u_admin" };
  await pgStore.saveRoster(ctx, "8A", [{ sbd: "8A01", moet_id: "030113000101", full_name: "Nguyễn Văn An", class_id: "8A", dob: "12/05/2013" }]);
  const got = await pgStore.getRoster(ctx, "8A");
  const usedInsert = queries.some(q => /INSERT INTO class_rosters/i.test(q.sql) && /ON CONFLICT/i.test(q.sql));
  const usedRls = queries.some(q => /set_config\('app\.current_school_id'/i.test(q.sql));
  check(
    "CS4: PostgresRlsStore.saveRoster & getRoster chay qua withTenantTx (RLS) + bang class_rosters & bao luu moet_id/dob",
    usedInsert && usedRls && got.length === 1 && got[0].moet_id === "030113000101",
    JSON.stringify({ usedInsert, usedRls, got })
  );
}

// Khoi dong Cloud Core + Web Server cho CS3, CS5, CS6
const JWT_SECRET = "es_v80_gate17_secret";
const store = new MemoryRlsStore();
const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET });
await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
const cloudUrl = `http://127.0.0.1:${cloudSrv.address().port}`;

const mime = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf"
};
const webSrv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, "hosting_public", u === "/" ? "exam-v7.html" : u);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => webSrv.listen(0, "127.0.0.1", r));
const webUrl = `http://127.0.0.1:${webSrv.address().port}`;

const adminJwt = signJwt({ uid: "u_admin", school_id: "sch_v80", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET);

// Nap cau hoi dung chuan insertSplitQuestion (nhu Cong 15)
const ctxSeed = { school_id: "sch_v80", academic_year_id: "2026-2027", uid: "u_admin" };
const qMc = await store.insertSplitQuestion(ctxSeed, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["C1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính giá trị biểu thức $\\dfrac{2x + 4}{2}$ tại $x = 3$:", options_json: ["$3$", "$5$", "$6$", "$7$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "Thay $x=3$ được $5$." }
});
await store.insertSplitQuestion(ctxSeed, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["C1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải phương trình $2x - 6 = 0$." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [{ id: "c1", label: "Tim x=3", max_pts: 1.5, keywords: ["3"] }] },
    hdg_html: "+ x = 3: 1.5"
  }
});

const asm = await api(cloudUrl, "POST", "/v1/vaults/assemble", adminJwt, {
  title: "Kiem tra v8.0 Clean Shell", scope_id: "school", visibility_mode: "STRICT_BLIND",
  shift_count: 1, codes_per_shift: 1, include_reserve: false, duration_min: 45, auto_stream_grading: true,
  cells: [
    { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
    { grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }
  ]
});
const vaultId = asm.data.vault_id;
const roomCode = asm.data.room_code;
await api(cloudUrl, "POST", `/v1/vaults/${vaultId}/release-shift`, adminJwt, { shift_no: 1 });

let expectedCommaScore = "0,25";

// CS3: Lien thong Da Cong (CSDL Nganh Bo GD&DT VN, SMAS, K12Online, Custom, dau phay thap phan)
{
  const profRes = await api(cloudUrl, "GET", "/v1/interop/profiles", adminJwt);
  const csvMoetInput = [
    "STT,Mã định danh Bộ GD&ĐT,SBD,Họ đệm,Tên,Ngày sinh,Giới tính,Lớp",
    "1,030113009901,8A01,Nguyễn Văn,An,12/05/2013,Nam,8A",
    '2,030113009902,8A02,=HYPERLINK("http://x","Bình"),Trần,20/08/2013,Nữ,8A'
  ].join("\n");
  const imp = await api(cloudUrl, "POST", "/v1/interop/rosters/import", adminJwt, { csv: csvMoetInput });

  const j1 = await api(cloudUrl, "POST", "/v1/sessions/join-room", "", { room_code: roomCode, student_sbd: "8A01", class_id: "8A", shift_no: 1 });
  const qList = j1.data?.questions || j1.data?.exam?.questions || [];
  const mcInExam = qList.find(q => (q.q_type || "").toLowerCase() === "mc") || qList[0] || { question_id: qMc.question_id, options_json: [] };
  const rightOptIdx = (mcInExam.options_json || []).findIndex(o => String(o).includes("5"));
  const sub1 = await api(cloudUrl, "POST", `/v1/sessions/${j1.data.session_id}/submit`, j1.data.student_token, {
    lease_id: j1.data.lease_id,
    answers: { [mcInExam.question_id]: rightOptIdx >= 0 ? rightOptIdx : 1 },
    essay_answers: {}
  });
  const subObj = sub1.data?.submission || sub1.data || {};
  const earnedScore = Number(subObj.total_score ?? subObj.objective_score ?? 0);
  expectedCommaScore = earnedScore.toFixed(2).replace(".", ",");

  const expBo = await api(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vaultId}&class_id=8A&column=GK1&profile=csdl_bo_gddt&decimal=comma`, adminJwt);
  const expSmas = await api(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vaultId}&class_id=8A&column=GK1&profile=smas`, adminJwt);
  const expK12 = await api(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vaultId}&class_id=8A&column=GK1&profile=k12online`, adminJwt);
  const expCustom = await api(cloudUrl, "GET", `/v1/interop/grades/export?vault_id=${vaultId}&class_id=8A&column=GK1&profile=custom&columns=moet_id,full_name,dob,score`, adminJwt);
  const colBo = await api(cloudUrl, "GET", `/v1/interop/grades/column?vault_id=${vaultId}&class_id=8A&column=GK1&profile=csdl_bo_gddt&decimal=comma`, adminJwt);

  const okProf = profRes.status === 200 && Array.isArray(profRes.data.profiles) && profRes.data.profiles.length >= 5;
  const okScore = earnedScore > 0;
  const okBo = typeof expBo.data === "string" && expBo.data.includes("Mã định danh Bộ GD&ĐT") && expBo.data.includes("030113009901") && expBo.data.includes("Nguyễn Văn An") && expBo.data.includes(expectedCommaScore);
  const okSmas = typeof expSmas.data === "string" && expSmas.data.includes("Họ đệm,Tên") && expSmas.data.includes("Nguyễn Văn,An");
  const okK12 = typeof expK12.data === "string" && expK12.data.includes("Mã học sinh,Họ và tên") && expK12.data.includes("030113009901");
  const okCustom = typeof expCustom.data === "string" && expCustom.data.includes("Mã định danh,Họ và tên,Ngày sinh,Điểm GK1") && expCustom.data.includes("12/05/2013");
  const okColBo = colBo.status === 200 && colBo.data.rows[0].moet_id === "030113009901" && colBo.data.clipboard_text.startsWith(expectedCommaScore);

  check(
    `CS3: Lien thong Da Cong (CSDL Nganh Bo GD&DT VN ghep Ho dem+Ten & ${expectedCommaScore}, SMAS tach Ho dem/Ten, K12Online, Custom columns)`,
    imp.status === 201 && imp.data.imported_students === 2 && okProf && okScore && okBo && okSmas && okK12 && okCustom && okColBo,
    JSON.stringify({ earnedScore, expectedCommaScore, okProf, okBo, okSmas, okK12, okCustom, okColBo })
  );
}

// CS5 & CS6: Chrome that tren trang sach exam-v7.html & Tab 5 trungtam-v7.html
const exe = findBrowser();
const dbgPort = 25100 + Math.floor(Math.random() * 400);
const tmpProfile = path.join(root, "_backups/_tmp_cdp_gate17");
fs.rmSync(tmpProfile, { recursive: true, force: true });
const proc = spawn(exe, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`, "about:blank"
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
    await new Promise(r => setTimeout(r, 120));
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 1; const pending = new Map();
  const consoleErrs = [];
  ws.onmessage = ev => {
    const d = JSON.parse(ev.data);
    if (d.method === "Runtime.exceptionThrown") consoleErrs.push(d.params?.exceptionDetails?.text || "ERR");
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise(res => { const id = msgId++; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    return r?.result?.result?.value;
  };
  const waitUntil = async (expr, maxMs = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      if (await evalJs(`Boolean(${expr})`)) return true;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  };

  await send("Runtime.enable");
  await send("Page.enable");

  await send("Page.navigate", { url: `${webUrl}/exam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_rc=${encodeURIComponent(roomCode)}&v7_sch=sch_v80&v7_shift=1` });
  await waitUntil('window.__esV7Exam && window.katex && window.renderMathInElement', 8000);

  const cs5Start = await evalJs(`(async () => {
    if (!window.__esV7Exam) return { ok: false, reason: "NO_V7_EXAM", rs: document.readyState };
    document.getElementById("v7Sbd").value = "8A05";
    document.getElementById("v7ClassId").value = "8A";
    await window.__esV7Exam.startV7Exam();
    const kNodes = [...document.querySelectorAll(".katex")];
    const kOk = kNodes.length > 0 && kNodes.every(el => el.getBoundingClientRect().width > 0);
    const optBtn = document.querySelector(".opt-btn");
    if (optBtn) optBtn.click();
    const ta = document.querySelector("textarea");
    if (ta) { ta.value = "2x = 6 nen x = 3"; ta.dispatchEvent(new Event("input", { bubbles: true })); }
    return { ok: true, kCount: kNodes.length, kOk, chosenVal: optBtn ? optBtn.dataset.oi : "", sid: window.__esV7Exam.state.sessionId };
  })()`);

  await send("Page.reload", {});
  await waitUntil('window.__esV7Exam && document.querySelector("textarea") && document.querySelector("textarea").value.includes("x = 3")', 8000);

  const cs5AfterF5 = await evalJs(`(async () => {
    const ta = document.querySelector("textarea");
    const restoredMc = document.querySelectorAll(".opt-btn.selected").length === 1;
    const restoredEssay = Boolean(ta && ta.value.includes("x = 3"));
    await window.__esV7Exam.submitV7Exam();
    const bodyTxt = (document.getElementById("examBody") && document.getElementById("examBody").innerText) || "";
    const receipt = !window.__esV7Exam.state.active && /nộp bài|biên lai|điểm/i.test(bodyTxt);
    return { restoredMc, restoredEssay, receipt };
  })()`);

  check(
    `CS5: Chrome that tren trang sach exam-v7.html (0 loi JS, KaTeX=${cs5Start?.kCount} >0px, F5 khoi phuc nguyen bai MC+TL & Nop bai thanh cong)`,
    consoleErrs.length === 0 && cs5Start?.ok && cs5Start?.kOk && cs5AfterF5?.restoredMc && cs5AfterF5?.restoredEssay && cs5AfterF5?.receipt,
    JSON.stringify({ consoleErrs, cs5Start, cs5AfterF5 })
  );

  await send("Page.navigate", { url: `${webUrl}/portal/trungtam-v7.html?v7_core=${encodeURIComponent(cloudUrl)}&v7_token=${encodeURIComponent(adminJwt)}` });
  await waitUntil('window.__esV7Admin && document.getElementById("expPortalProfile")', 8000);

  const cs6Res = await evalJs(`(async () => {
    const sel = document.getElementById("expPortalProfile");
    const dec = document.getElementById("expDecimalSep");
    if (!sel || !dec) return { ok: false, reason: "MISSING_PROFILE_SELECT" };
    document.getElementById("actVaultId").value = ${JSON.stringify(vaultId)};
    document.getElementById("expClassId").value = "8A";
    sel.value = "csdl_bo_gddt";
    dec.value = "comma";
    await document.getElementById("btnExportVnedu").onclick();
    const tbl = document.getElementById("vneduTableWrap").innerText || "";
    const csv = document.getElementById("vneduOut").textContent || "";
    return {
      ok: tbl.includes("Mã ĐD Bộ GD&ĐT") && tbl.includes("030113009901") && csv.includes("Mã định danh Bộ GD&ĐT") && csv.includes(${JSON.stringify(expectedCommaScore)}),
      optCount: sel.options.length,
      colClip: window.__esV7Admin.getLastVneduColumn()
    };
  })()`);

  check(
    `CS6: Chrome that tren trungtam-v7.html (5 ho so cong nganh GD, xem & xuat chuan CSDL Nganh Bo GD&DT VN co Ma dinh danh & diem ${expectedCommaScore})`,
    cs6Res?.ok && cs6Res?.optCount >= 5 && String(cs6Res?.colClip || "").startsWith(expectedCommaScore),
    JSON.stringify(cs6Res)
  );
} finally {
  try { if (ws) ws.close(); } catch {}
  try { proc.kill("SIGKILL"); } catch {}
  cloudSrv.close();
  webSrv.close();
  await new Promise(r => setTimeout(r, 200));
  try { fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }); } catch {}
}

console.log(`\n=== KET QUA CONG 17 (STAGE H v8.0 CLEAN SHELL): ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);