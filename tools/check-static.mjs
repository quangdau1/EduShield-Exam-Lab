#!/usr/bin/env node
// EduShield v8.7 — Tang 0: Kiem tra Tinh (< 3 giay):
// 1. Cu phap 100% tep JS/MJS
// 2. Cu phap 100% the <script> noi tuyen trong moi tep HTML (module & classic)
// 3. Dong bo Schema SQL (schema-registry.js <-> sql_bundle_all.sql)
// 4. Dong bo Hop dong IStore (MemoryRlsStore <-> PostgresRlsStore)
// 5. Dong bo Hop dong Tuyen API (cloud-core-client.js <-> server.js)
// 6. Dong bo San Bat Bien 2 luong (exam-v7.html <-> index-v2.html) & kien truc module sach
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { SCHEMA_TABLES, buildUpsertSql } from "../services/cloud-core/src/schema-registry.js";
import { MemoryRlsStore, PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";

const root = process.cwd();
const t0 = performance.now();
let failed = 0;
let checked = 0;

function ok(msg) { checked++; console.log("  [OK] " + msg); }
function err(msg) { failed++; console.error("  [FAIL] " + msg); }

console.log("=== [TANG 0 — CHECK STATIC v8.7] Cu phap JS/HTML + Schema SQL + IStore + Hop dong API ===");

function walkJs(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name.startsWith("_")) continue;
    const fp = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJs(fp, out);
    else if (/\.(m?js)$/.test(ent.name)) out.push(fp);
  }
  return out;
}

// 1. Kiem tra cu phap tat ca tep JS/MJS
const jsFiles = [
  ...walkJs(path.join(root, "services")),
  ...walkJs(path.join(root, "tools")),
  ...walkJs(path.join(root, "tests")),
  ...walkJs(path.join(root, "portal/shared"))
];
let syntaxErrs = 0;
for (const fp of jsFiles) {
  const r = spawnSync(process.execPath, ["--check", fp], { encoding: "utf8" });
  if (r.status !== 0) {
    syntaxErrs++;
    err(`Cu phap loi tai ${path.relative(root, fp)}: ${(r.stderr || "").trim()}`);
  }
}
if (syntaxErrs === 0) ok(`Cu phap JS/MJS hop le 100% (${jsFiles.length}/${jsFiles.length} tep)`);

// 2. Kiem tra cu phap 100% <script> noi tuyen trong tat ca tep HTML quan trong
const htmlCandidates = ["exam-v7.html", "index-v2.html"];
const portalDir = path.join(root, "portal");
if (fs.existsSync(portalDir)) {
  for (const f of fs.readdirSync(portalDir)) {
    if (/\.html$/i.test(f)) htmlCandidates.push("portal/" + f);
  }
}
let inlineBlocks = 0;
let inlineErrs = 0;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "es_html_chk_"));
try {
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const rel of htmlCandidates) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const html = fs.readFileSync(abs, "utf8");
    let m, idx = 0;
    while ((m = scriptRe.exec(html)) !== null) {
      const attrs = m[1] || "";
      const code = m[2] || "";
      if (/\bsrc\s*=/i.test(attrs)) continue;
      if (/type\s*=\s*["']application\/(ld\+)?json["']/i.test(attrs)) continue;
      if (!code.trim()) continue;
      idx++;
      inlineBlocks++;
      const isMod = /type\s*=\s*["']module["']/i.test(attrs);
      const tmpFile = path.join(tmpDir, `chk_${inlineBlocks}.${isMod ? "mjs" : "cjs"}`);
      fs.writeFileSync(tmpFile, code, "utf8");
      const r = spawnSync(process.execPath, ["--check", tmpFile], { encoding: "utf8" });
      if (r.status !== 0) {
        inlineErrs++;
        err(`Cu phap <script #${idx}> loi tai ${rel}: ${(r.stderr || "").split("\n").slice(0, 4).join(" | ")}`);
      }
    }
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
if (inlineErrs === 0) ok(`Cu phap <script> noi tuyen HTML hop le 100% (${inlineBlocks} khoi trong ${htmlCandidates.length} tep HTML)`);

// 3. Schema Parity (schema-registry.js <-> sql_bundle_all.sql)
const sqlBundle = fs.readFileSync(path.join(root, "deploy/managed-cloud/sql_bundle_all.sql"), "utf8");
const missingSql = [];
for (const [key, def] of Object.entries(SCHEMA_TABLES)) {
  const sqlUpsert = buildUpsertSql(key);
  if (!sqlUpsert.includes("INSERT INTO " + def.table)) missingSql.push(`buildUpsertSql(${key})`);
  if (!new RegExp("CREATE TABLE IF NOT EXISTS " + def.table + "\\b", "i").test(sqlBundle)) {
    missingSql.push(`table:${def.table}`);
  }
  for (const col of def.columns) {
    if (!new RegExp("\\b" + col + "\\b", "i").test(sqlBundle)) {
      missingSql.push(`${def.table}.${col}`);
    }
  }
}
if (missingSql.length === 0) {
  const totalCols = Object.values(SCHEMA_TABLES).reduce((a, b) => a + b.columns.length, 0);
  ok(`Schema Parity 100%: ${Object.keys(SCHEMA_TABLES).length} bang / ${totalCols} cot khop tuyet doi giua schema-registry.js <-> sql_bundle_all.sql`);
} else {
  err("Lech Schema SQL: " + missingSql.join(", "));
}

// 4. Hop dong IStore Parity (MemoryRlsStore <-> PostgresRlsStore)
const pubMethods = cls => Object.getOwnPropertyNames(cls.prototype)
  .filter(m => m !== "constructor" && !m.startsWith("_") && typeof cls.prototype[m] === "function")
  .sort();
const memM = pubMethods(MemoryRlsStore);
const pgM  = pubMethods(PostgresRlsStore);
const onlyInMem = memM.filter(m => !pgM.includes(m));
const onlyInPg  = pgM.filter(m => !memM.includes(m) && m !== "withTenantTx");
if (onlyInMem.length === 0 && onlyInPg.length === 0) {
  ok(`Hop dong IStore Parity 100%: MemoryRlsStore <-> PostgresRlsStore khop tron ven ${memM.length}/${memM.length} phuong thuc`);
} else {
  err(`Lech hop dong IStore! Chi co o Memory=[${onlyInMem.join(",")}] | Chi co o Postgres=[${onlyInPg.join(",")}]`);
}

// 5. Hop dong Tuyen API (cloud-core-client.js <-> server.js)
const srvSrc = fs.readFileSync(path.join(root, "services/cloud-core/src/server.js"), "utf8");
const cliSrc = fs.readFileSync(path.join(root, "portal/shared/cloud-core-client.js"), "utf8");
const exactRoutes = new Set([...srvSrc.matchAll(/p\s*===\s*["'](\/v1\/[^"']+)["']/g)].map(m => m[1]));
const prefixRoutes = [...srvSrc.matchAll(/p\.startsWith\(["'](\/v1\/[^"']+)["']\)/g)].map(m => m[1]);
const regexRoutes = [...srvSrc.matchAll(/\/(\^\\\/v1\\\/[^\r\n]+?\$)\//g)].map(m => {
  try { return new RegExp(m[1]); } catch { return null; }
}).filter(Boolean);

const clientRoutes = new Set();
for (const m of cliSrc.matchAll(/["'`](\/v1\/[^"'`]+)["'`]/g)) {
  const raw = m[1].split("?")[0].replace(/\$\{[^}]+\}/g, "sample_id");
  clientRoutes.add(raw);
}
const missingRoutes = [];
for (const route of clientRoutes) {
  const matched = exactRoutes.has(route) ||
    prefixRoutes.some(pre => route.startsWith(pre)) ||
    regexRoutes.some(re => re.test(route));
  if (!matched) missingRoutes.push(route);
}
if (missingRoutes.length === 0 && clientRoutes.size > 0) {
  ok(`Hop dong Tuyen API 100%: ${clientRoutes.size}/${clientRoutes.size} endpoint /v1/* trong cloud-core-client.js deu khop tuyen server.js`);
} else {
  err("Lech tuyen API giua cloud-core-client.js <-> server.js: " + missingRoutes.join(", "));
}

// 6. Dong bo San Bat Bien 2 luong + kien truc module sach
const exV7 = fs.readFileSync(path.join(root, "exam-v7.html"), "utf8");
const idxV2 = fs.readFileSync(path.join(root, "index-v2.html"), "utf8");
const shieldBoth = exV7.includes("integrity-shield-v87.js") && idxV2.includes("integrity-shield-v87.js");
if (shieldBoth) {
  ok("Dong bo San Bat Bien 2 luong 100%: exam-v7.html <-> index-v2.html cung dung integrity-shield-v87.js");
} else {
  err("Chua dong bo integrity-shield-v87.js tren ca 2 luong exam-v7.html & index-v2.html");
}

const srvLines = srvSrc.split(/\r?\n/).length;
if (srvSrc.includes("./middleware/guards.js") && srvSrc.includes("./workers/grading-pool.js") && !srvSrc.includes("function readJsonBody(")) {
  ok(`Kien truc module sach: server.js da boc guards.js + grading-pool.js (con ${srvLines} dong)`);
} else {
  err("server.js chua boc sach guards.js / grading-pool.js");
}

const ms = Math.round(performance.now() - t0);
console.log(`=== KET QUA CHECK STATIC: ${checked} OK / ${failed} FAIL (trong ${ms}ms) ===`);
if (failed > 0) process.exit(1);
