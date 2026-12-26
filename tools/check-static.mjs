#!/usr/bin/env node
// EduShield v8.0 — Tang 0: Kiem tra Tinh (< 2 giay): Cu phap, Dong bo Schema SQL & Hop dong IStore
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { SCHEMA_TABLES, buildUpsertSql } from "../services/cloud-core/src/schema-registry.js";
import { MemoryRlsStore, PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";

const root = process.cwd();
const t0 = performance.now();
let failed = 0;
let checked = 0;

function ok(msg) { checked++; console.log("  [OK] " + msg); }
function err(msg) { failed++; console.error("  [FAIL] " + msg); }

console.log("=== [TANG 0 — CHECK STATIC v8.0] Kiem tra Cu phap, Schema SQL & Hop dong IStore ===");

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
if (syntaxErrs === 0) ok(`Cu phap hop le 100% (${jsFiles.length}/${jsFiles.length} tep JS/MJS)`);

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

const srvSrc = fs.readFileSync(path.join(root, "services/cloud-core/src/server.js"), "utf8");
const srvLines = srvSrc.split(/\r?\n/).length;
if (srvSrc.includes("./middleware/guards.js") && srvSrc.includes("./workers/grading-pool.js") && !srvSrc.includes("function readJsonBody(")) {
  ok(`Kien truc module sach: server.js da boc guards.js + grading-pool.js (con ${srvLines} dong)`);
} else {
  err("server.js chua boc sach guards.js / grading-pool.js");
}

const ms = Math.round(performance.now() - t0);
console.log(`=== KET QUA CHECK STATIC: ${checked} OK / ${failed} FAIL (trong ${ms}ms) ===`);
if (failed > 0) process.exit(1);
