#!/usr/bin/env node
// EduShield One-Click Build, Sync & 6-Gate Verification Tool (v6.2)
// Usage: node tools/build-release.mjs [--verify]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const verify = process.argv.includes("--verify");

function copyFileSafe(srcRel, dstRel) {
  const src = path.join(root, srcRel);
  const dst = path.join(root, dstRel);
  if (!fs.existsSync(src)) throw new Error("Thieu tep nguon: " + srcRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyDirClean(srcRel, dstRel) {
  const src = path.join(root, srcRel);
  const dst = path.join(root, dstRel);
  if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
}

console.log("=== [BUILD v6.2] Dong bo Single Source of Truth (packages/core -> precheck_public & portal) ===");
const coreToPrecheck = [
  "schema-v2.js",
  "rule-packs.json",
  "curriculum-gdpt2018.js",
  "espkg-exporter.js",
  "question-view.css",
  "rubric-parser.js",
  "parametric-engine.js",
  "fast-qbank-index.js",
  "qbank-worker.js"
];
for (const f of coreToPrecheck) {
  copyFileSafe(`packages/core/${f}`, `precheck_public/core/${f}`);
}
const coreToPortal = [
  "schema-v2.js",
  "curriculum-gdpt2018.js",
  "question-view.css",
  "rubric-parser.js",
  "parametric-engine.js",
  "fast-qbank-index.js",
  "qbank-worker.js"
];
for (const f of coreToPortal) {
  copyFileSafe(`packages/core/${f}`, `portal/shared/${f}`);
}
copyFileSafe("portal/shared/qbank-dedup.js", "precheck_public/vendor/qbank-dedup.js");

console.log("=== [BUILD v6.2] Dong goi hosting_public/ ===");
const pub = path.join(root, "hosting_public");
if (fs.existsSync(pub)) fs.rmSync(pub, { recursive: true, force: true });
fs.mkdirSync(pub, { recursive: true });
for (const f of ["index.html", "index-v2.html", "exam-v7.html", "tai-app.html", "version.json"]) {
  copyFileSafe(f, `hosting_public/${f}`);
}
copyDirClean("portal", "hosting_public/portal");

console.log("=== [BUILD v6.2] Kiem toan cu phap JS/MJS ===");
const syntaxTargets = [
  "packages/core/curriculum-gdpt2018.js",
  "packages/core/schema-v2.js",
  "packages/core/espkg-exporter.js",
  "portal/shared/rbac.js",
  "portal/shared/qbank-dedup.js",
  "portal/shared/v46-matrix-builder.js",
  "portal/shared/v46-bank-tree.js",
  "precheck_public/precheck-app.js",
  "precheck_public/sw.js",
  "tools/batch-precheck.mjs",
  "tools/build-release.mjs",
  "tests/variant_draw_gate.mjs",
  "tests/multidisciplinary_gate.mjs",
  "services/cloud-core/src/crypto.js",
  "services/cloud-core/src/store-rls.js",
  "services/cloud-core/src/assembler.js",
  "services/cloud-core/src/grader.js",
  "services/cloud-core/src/interop.js",
  "services/cloud-core/src/server.js",
  "packages/core/rubric-parser.js",
  "services/cloud-core/src/essay-engine.js",
  "tests/security_isolation_gate.mjs",
  "packages/core/parametric-engine.js",
  "packages/core/fast-qbank-index.js",
  "packages/core/qbank-worker.js",
  "services/cloud-core/src/analytics.js",
  "services/cloud-core/src/sharding.js",
  "services/campus-relay/src/relay-server.js",
  "tests/essay_grading_gate.mjs",
  "services/cloud-core/src/firebase-auth.js",
  "services/cloud-core/src/gemini-grader.js",
  "services/cloud-core/src/storage-adapter.js",
  "services/cloud-core/src/migrate.js",
  "services/cloud-core/src/store-factory.js",
  "tests/scale_resilience_gate.mjs",
  "portal/shared/cloud-core-client.js",
  "tools/dev-v7-demo.mjs",
  "tests/stage_a_adapters_gate.mjs",
  "portal/shared/v7-config.js",
  "services/cloud-core/src/bootstrap.js",
  "tests/stage_b_ui_gate.mjs",
  "portal/shared/ux-v76.js",
  "tests/stage_c_deploy_gate.mjs",
  "tests/stage_d_ux_v76_gate.mjs",
  "tests/stage_e_hardening_v77_gate.mjs",
  "tests/stage_f_resilience_v78_gate.mjs",
  "tests/stage_g_production_survival_v79_gate.mjs",
  "services/cloud-core/src/schema-registry.js",
  "services/cloud-core/src/middleware/guards.js",
  "services/cloud-core/src/workers/grading-pool.js",
  "portal/shared/exam-runtime-v7.js",
  "tools/check-static.mjs",
  "tools/test-core.mjs",
  "tests/stage_h_clean_shell_v80_gate.mjs",
  "tests/stage_i_real_postgres_v85_gate.mjs",
  "services/cloud-core/src/integrity-v87.js",
  "services/cloud-core/src/psychometrics-v87.js",
  "portal/shared/integrity-shield-v87.js",
  "portal/shared/v90-portal-bar.js",
  "portal/shared/v90-login-gateway.js",
  "portal/shared/v90-superadmin.js",
  "portal/shared/v90-center.js",
  "portal/shared/v90-feature-catalog.js",
  "portal/shared/v90-register.js",
  "portal/shared/v90-billing.js",
  "tests/stage_v87_root_integrity_gate.mjs",
  "tests/stage_v87_multidevice_browser_gate.mjs"
];
for (const rel of syntaxTargets) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) continue;
  const r = spawnSync(process.execPath, ["--check", full], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error("LOI CU PHAP:", rel, "\n", r.stderr);
    process.exit(1);
  }
}
// Kiem toan cu phap inline <script type="module"> trong index-v2.html
const v2Html = fs.readFileSync(path.join(root, "index-v2.html"), "utf8");
const mV2 = v2Html.match(/<script\s+type="module">([\s\S]*?)<\/script>/i);
if (!mV2) { console.error("Khong thay <script type=module> trong index-v2.html"); process.exit(1); }
const tmpChk = path.join(root, "_backups/_tmp_v2_check.mjs");
fs.mkdirSync(path.dirname(tmpChk), { recursive: true });
fs.writeFileSync(tmpChk, mV2[1], "utf8");
const rv2 = spawnSync(process.execPath, ["--check", tmpChk], { encoding: "utf8" });
fs.rmSync(tmpChk, { force: true });
if (rv2.status !== 0) {
  console.error("LOI CU PHAP inline script index-v2.html:\n", rv2.stderr);
  process.exit(1);
}
console.log("  [OK] Toan bo cu phap JS/MJS & index-v2.html hop le.");

if (verify) {
  const gates = [
    ["1/20", "Golden Corpus Gate", "tests/golden_gate.mjs"],
    ["2/20", "Browser DOM Gate", "tests/browser_dom_gate.mjs"],
    ["3/20", "Precheck Gate (12/12)", "tests/precheck_gate.mjs"],
    ["4/20", "Phase 3 Gate", "tests/phase3_gate.mjs"],
    ["5/20", "Variant Draw Lock Gate", "tests/variant_draw_gate.mjs"],
    ["6/20", "Multidisciplinary & Exam DOM Gate (v6.2)", "tests/multidisciplinary_gate.mjs"],
    ["7/20", "Security, RLS & Cloud Core Gate (v7.0-Core)", "tests/security_isolation_gate.mjs"],
    ["8/20", "3-Tier Essay Grading, QR Scan & Anchor Calibration Gate (v7.1)", "tests/essay_grading_gate.mjs"],
    ["9/20", "Scale, Parametric, Stimulus, Item Analytics & Campus Relay Gate (v7.2)", "tests/scale_resilience_gate.mjs"],
    ["10/20", "Stage A Adapters Gate: Postgres RLS, Firebase RS256, Gemini AI & CAS/S3 (v7.3)", "tests/stage_a_adapters_gate.mjs"],
    ["11/20", "Stage B UI Chrome E2E Gate (Portal v7 + Exam Room Watermark/Essay/PIN)", "tests/stage_b_ui_gate.mjs"],
    ["12/20", "Stage C Managed Cloud Readiness, CORS & Deploy Blueprint Gate (v7.5)", "tests/stage_c_deploy_gate.mjs"],
    ["13/20", "Stage D v7.6 Glass-Box UX Gate (6-Char Room, Rescue QR, 3-Essay Calibration & VnEdu Copy)", "tests/stage_d_ux_v76_gate.mjs"],
    ["14/20", "Stage E v7.7 Hardening Gate (Zero-Login QR Join, Async Pool <50ms, N+1=0, LAN ES-XXXX, URL Scrub & RBAC Tabs)", "tests/stage_e_hardening_v77_gate.mjs"],
    ["15/20", "Stage F v7.8 Resilience & Anti-Cheat Gate (Single-Session, LAN Essay, Idempotent+Deadline, F5 Resume, Rate-Limit & Radar)", "tests/stage_f_resilience_v78_gate.mjs"],
    ["16/20", "Stage G v7.9 Production Survival Gate (PG Parity + Room Dir, LAN WAL, AI Reconcile, OOM 413, CSV Sanitize & Canvas JPEG)", "tests/stage_g_production_survival_v79_gate.mjs"],
    ["17/20", "Stage H v8.0 Clean Shell Gate (Static Check, Zero-Firebase exam-v7.html, Multi-Portal CSDL Bo GD&DT/SMAS/K12 & PG Roster)", "tests/stage_h_clean_shell_v80_gate.mjs"],
    ["18/20", "Stage I v8.5 Real PostgreSQL Engine + FORCE RLS + Concurrency Gate", "tests/stage_i_real_postgres_v85_gate.mjs"],
    ["19/20", "Stage J v8.7 Root Integrity + Evidence SHA-256 Chain + 5 Psychometrics (PostgreSQL 16)", "tests/stage_v87_root_integrity_gate.mjs"],
    ["20/20", "Stage K v8.7 6-Device Real Browser Anti-Cheat & Anti-AI Gate (Flow A + Flow B)", "tests/stage_v87_multidevice_browser_gate.mjs"]
  ];
  for (const [idx, title, file] of gates) {
    console.log(`\n>>> [${idx}] ${title}...`);
    const r = spawnSync(process.execPath, [path.join(root, file)], { stdio: "inherit" });
    if (r.status !== 0) {
      console.error(`\n!!! CONG [${idx}] ${title} THAT BAI — CHAN DEPLOY !!!`);
      process.exit(1);
    }
  }
  console.log("\n=== TAT CA 20/20 CONG KIEM DINH DAT 100% ===");
}