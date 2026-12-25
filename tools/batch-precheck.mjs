#!/usr/bin/env node
// EduShield Phase 3 — Batch Precheck CLI (Quet hang loat thu muc .docx/.txt/.md tren Chrome that)
// Cach dung: node tools/batch-precheck.mjs --in <thu_muc_de> --out <thu_muc_xuat> [--subject TOAN|KHTN|TIN|ANH|VAN|LSDL|GDCD|CN|AM_NHAC|MI_THUAT|GDTC|HDTN|GDDP]

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRECHECK_DIR = path.join(ROOT, "precheck_public");

function parseArgs(argv) {
  const args = { inDir: "", outDir: "", subject: "TOAN" };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--in" && argv[i + 1]) args.inDir = argv[++i];
    else if (a === "--out" && argv[i + 1]) args.outDir = argv[++i];
    else if (a === "--subject" && argv[i + 1]) args.subject = argv[++i].toUpperCase();
  }
  return args;
}

function findBrowserExe() {
  const cands = [
    process.env.EDUSHIELD_BROWSER,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  throw new Error("Khong tim thay Chrome/Edge.");
}

function startStaticServer(rootDir) {
  const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8" };
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const cleanUrl = decodeURIComponent((req.url || "/").split("?")[0]);
      const filePath = path.join(rootDir, cleanUrl === "/" ? "index.html" : cleanUrl);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404); res.end("Not found"); return;
      }
      res.writeHead(200, { "Content-Type": mime[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function openCdp(browserExe, url) {
  const port = 9440 + Math.floor(Math.random() * 400);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "es-batch-"));
  const proc = spawn(browserExe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, url
  ], { stdio: "ignore" });

  let wsUrl = "";
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 200));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) { proc.kill(); throw new Error("Khong ket noi duoc CDP Chrome/Edge."); }

  const ws = new WebSocket(wsUrl);
  await new Promise((ok, err) => { ws.onopen = ok; ws.onerror = err; });
  let msgId = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const d = JSON.parse(String(ev.data));
    if (d.id && pending.has(d.id)) {
      const { ok, err } = pending.get(d.id); pending.delete(d.id);
      if (d.error) err(new Error(d.error.message)); else ok(d.result);
    }
  };
  const send = (method, params = {}) => new Promise((ok, err) => {
    const id = ++msgId; pending.set(id, { ok, err });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result ? r.result.value : undefined;
  };
  const pageExceptions = [];
  const origOnMsg = ws.onmessage;
  ws.onmessage = ev => {
    const d = JSON.parse(String(ev.data));
    if (d.method === "Runtime.exceptionThrown") {
      const ex = d.params && d.params.exceptionDetails;
      pageExceptions.push((ex && ex.exception && ex.exception.description) || (ex && ex.text) || "RuntimeException");
    }
    origOnMsg(ev);
  };
  await send("Runtime.enable");
  let ready = false;
  for (let w = 0; w < 180; w++) {
    if (pageExceptions.length) throw new Error("Loi JS tren trang precheck: " + pageExceptions.join(" | "));
    const ok = await evalJs(`Boolean(window.__esPrecheckApi && window.katex)`);
    if (ok) { ready = true; break; }
    await new Promise(r => setTimeout(r, 80));
  }
  if (!ready) throw new Error("Timeout 15s cho window.__esPrecheckApi & window.katex san sang");
  return {
    evalJs,
    close: () => { try { ws.close(); } catch {} try { proc.kill(); } catch {} try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {} }
  };
}

function collectFiles(dir) {
  const exts = new Set([".docx", ".txt", ".md"]);
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectFiles(full));
    else if (exts.has(path.extname(ent.name).toLowerCase())) out.push(full);
  }
  return out.sort();
}

const args = parseArgs(process.argv);
if (!args.inDir || !fs.existsSync(args.inDir)) {
  console.error("Cach dung: node tools/batch-precheck.mjs --in <thu_muc_de> --out <thu_muc_xuat> [--subject TOAN|KHTN|TIN|ANH|VAN|LSDL|GDCD|CN|AM_NHAC|MI_THUAT|GDTC|HDTN|GDDP]");
  process.exit(1);
}
const inDir = path.resolve(args.inDir);
const outDir = path.resolve(args.outDir || path.join(inDir, "_edushield_out"));
fs.mkdirSync(outDir, { recursive: true });

const files = collectFiles(inDir);
if (!files.length) {
  console.error("Khong tim thay tep .docx/.txt/.md nao trong:", inDir);
  process.exit(1);
}

const { server, port } = await startStaticServer(PRECHECK_DIR);
const cdp = await openCdp(findBrowserExe(), `http://127.0.0.1:${port}/index.html`);

try {
  await cdp.evalJs(`window.__esPrecheckApi.setSubject(${JSON.stringify(args.subject)})`);

  const fileReports = [];
  const crossStemMap = new Map(); // stem_hash -> [{ file, qIndex, ans_hash, preview }]

  for (const fPath of files) {
    const rel = path.relative(inDir, fPath);
    const ext = path.extname(fPath).toLowerCase();
    let res;
    if (ext === ".docx") {
      const b64 = fs.readFileSync(fPath).toString("base64");
      res = await cdp.evalJs(`(async () => {
        const bin = atob(${JSON.stringify(b64)});
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const file = new File([arr], ${JSON.stringify(path.basename(fPath))}, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
        await window.__esPrecheckApi.parseDocxFileObj(file);
        const pkg = window.__esPrecheckApi.getPackage();
        const dups = window.__esPrecheckApi.getDuplicates();
        const fps = await window.__esPrecheckApi.getFingerprints();
        return { pkg, dups, fps };
      })()`);
    } else {
      const txt = fs.readFileSync(fPath, "utf8");
      res = await cdp.evalJs(`(async () => {
        await window.__esPrecheckApi.parseRaw(${JSON.stringify(txt)}, ${JSON.stringify(path.basename(fPath))});
        const pkg = window.__esPrecheckApi.getPackage();
        const dups = window.__esPrecheckApi.getDuplicates();
        const fps = await window.__esPrecheckApi.getFingerprints();
        return { pkg, dups, fps };
      })()`);
    }

    const pkg = res.pkg;
    const outPkgName = rel.replace(/[\\/]/g, "__").replace(/\.(docx|txt|md)$/i, "") + ".espkg.json";
    fs.writeFileSync(path.join(outDir, outPkgName), JSON.stringify(pkg, null, 2), "utf8");

    (res.fps || []).forEach((fp, qi) => {
      if (!crossStemMap.has(fp.stem_hash)) crossStemMap.set(fp.stem_hash, []);
      crossStemMap.get(fp.stem_hash).push({ file: rel, qIndex: qi + 1, ans_hash: fp.ans_hash, preview: fp.preview });
    });

    const sum = (pkg && pkg.audit_summary) || {};
    fileReports.push({
      file: rel,
      espkg: outPkgName,
      total: sum.total ?? (pkg && Array.isArray(pkg.items) ? pkg.items.length : 0),
      verified: sum.passed_count ?? 0,
      needs_review: sum.failed_count ?? 0,
      math_count: sum.math_count ?? 0,
      internal_dups: res.dups ? res.dups.dupCount : 0,
      internal_conflicts: res.dups ? res.dups.conflictCount : 0
    });
  }

  // Phat hien trung cheo giua cac tep trong thu muc
  const crossDups = [];
  for (const [stemHash, hits] of crossStemMap.entries()) {
    const distinctFiles = new Set(hits.map(x => x.file));
    if (distinctFiles.size < 2) continue;
    const ansSet = new Set(hits.map(x => x.ans_hash).filter(Boolean));
    crossDups.push({ stem_hash: stemHash, conflict: ansSet.size > 1, hits });
  }

  const report = {
    generated_at: new Date().toISOString(),
    subject_profile: args.subject,
    in_dir: inDir,
    out_dir: outDir,
    total_files: fileReports.length,
    total_questions: fileReports.reduce((a, b) => a + b.total, 0),
    total_verified: fileReports.reduce((a, b) => a + b.verified, 0),
    total_needs_review: fileReports.reduce((a, b) => a + b.needs_review, 0),
    cross_file_dup_clusters: crossDups.length,
    files: fileReports,
    cross_duplicates: crossDups
  };

  fs.writeFileSync(path.join(outDir, "batch_report.json"), JSON.stringify(report, null, 2), "utf8");
  const rowsHtml = fileReports.map(r => `<tr><td>${r.file}</td><td>${r.total}</td><td style="color:#15803d;font-weight:700">${r.verified}</td><td style="color:${r.needs_review ? "#b91c1c" : "#15803d"};font-weight:700">${r.needs_review}</td><td>${r.internal_dups}</td><td><code>${r.espkg}</code></td></tr>`).join("");
  const crossHtml = crossDups.length
    ? crossDups.map((c, i) => `<div style="padding:8px 10px;border:1px solid ${c.conflict ? "#ef4444" : "#f59e0b"};border-radius:8px;margin-bottom:8px"><b>Cụm trùng chéo #${i + 1}</b> ${c.conflict ? "<span style='color:#b91c1c;font-weight:700'>(⚠️ LỆCH ĐÁP ÁN)</span>" : ""}<br/>${c.hits.map(h => `• <b>${h.file}</b> (Câu ${h.qIndex}): ${h.preview}`).join("<br/>")}</div>`).join("")
    : `<p style="color:#15803d;font-weight:700">✅ Không phát hiện câu trùng chéo nào giữa các tệp.</p>`;

  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><title>Báo cáo Batch Precheck EduShield</title><style>body{font-family:"Segoe UI",Arial,sans-serif;max-width:1080px;margin:20px auto;padding:0 16px;color:#0f172a}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;font-size:13.5px}th{background:#1e3a8a;color:#fff}</style></head><body><h2>🛡️ Báo cáo Batch Precheck EduShield (Môn: ${args.subject})</h2><p>Tổng tệp: <b>${report.total_files}</b> • Tổng câu: <b>${report.total_questions}</b> • Đạt chuẩn: <b style="color:#15803d">${report.total_verified}</b> • Cần rà soát: <b style="color:#b91c1c">${report.total_needs_review}</b> • Cụm trùng chéo: <b>${report.cross_file_dup_clusters}</b></p><table><thead><tr><th>Tệp nguồn</th><th>Tổng câu</th><th>Đạt chuẩn</th><th>Cần rà soát</th><th>Trùng nội bộ</th><th>Gói xuất (.espkg.json)</th></tr></thead><tbody>${rowsHtml}</tbody></table><h3>🔍 Trùng chéo giữa các tệp (${crossDups.length} cụm)</h3>${crossHtml}</body></html>`;
  fs.writeFileSync(path.join(outDir, "batch_report.html"), html, "utf8");

  console.log(JSON.stringify({ ok: true, total_files: report.total_files, total_questions: report.total_questions, total_verified: report.total_verified, total_needs_review: report.total_needs_review, cross_file_dup_clusters: report.cross_file_dup_clusters, report_html: path.join(outDir, "batch_report.html") }, null, 2));
} finally {
  cdp.close();
  server.close();
}