// EduShield v9.0 — Master Runner for stage_v90_*.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const fastMode = args.includes("--fast");
const stopOnFail = !args.includes("--keep-going");
const onlyArg = args.find(a => a.startsWith("--only="));
const onlySet = onlyArg ? new Set(onlyArg.slice(7).split(",").map(s => s.trim()).filter(Boolean)) : null;

const testsDir = path.resolve(process.cwd(), "tests");
const allV90 = fs.existsSync(testsDir) ? fs.readdirSync(testsDir).filter(f => /^stage_v90_.*.mjs$/.test(f) && f !== "stage_v90_all_rounds_suite.mjs") : [];
const roundFiles = allV90.filter(f => /^stage_v90_roundd+.*.mjs$/.test(f));
const candidates = (roundFiles.length > 0 ? roundFiles : allV90).sort((a, b) => {
  const na = Number((a.match(/round(d+)/) || [0, 999])[1]);
  const nb = Number((b.match(/round(d+)/) || [0, 999])[1]);
  return na - nb || a.localeCompare(b);
});

const selected = candidates.filter(f => {
  if (!onlySet) return true;
  const num = (f.match(/round(d+)/) || ["", ""])[1];
  return onlySet.has(num) || onlySet.has(f);
});

if (selected.length === 0) {
  const listing = fs.existsSync(testsDir) ? fs.readdirSync(testsDir).filter(f => f.includes("v90") || f.includes("stage")).join(", ") : "(missing tests dir)";
  console.error("NO_V90_ROUND_TESTS_MATCHED | candidates=" + listing);
  process.exit(1);
}

const results = [];
const suiteStart = Date.now();

for (const file of selected) {
  const fullPath = path.join(testsDir, file);
  const t0 = Date.now();
  const env = { ...process.env };
  if (fastMode) env.EDUSHIELD_SKIP_EMBEDDED_PG = "1";
  const proc = spawnSync(process.execPath, [fullPath], { env, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  const durationMs = Date.now() - t0;
  const combined = ((proc.stdout || "") + "\n" + (proc.stderr || "")).trim();
  const summaryLines = combined.split(/\r?\n/).filter(l => /^(R\d+_|UNIT_|AssertionError|Error:|TypeError:)/.test(l.trim()));
  const ok = proc.status === 0;
  results.push({ file, ok, exit: proc.status ?? -1, durationMs, summary: summaryLines.slice(-3).join(" | ") });
  console.log(`[${ok ? "PASS" : "FAIL"}] ${file} (${durationMs}ms)${summaryLines.length ? " -> " + summaryLines.slice(-2).join(" | ") : ""}`);
  if (!ok && stopOnFail) break;
}

const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
const totalMs = Date.now() - suiteStart;
console.log(`=== V90_SUITE_SUMMARY: ${passed}/${results.length} PASS, ${failed} FAIL (in ${totalMs}ms, fast=${fastMode}) ===`);
if (failed > 0) process.exit(1);
