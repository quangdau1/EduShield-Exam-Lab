#!/usr/bin/env node
// EduShield v8.0 — Tang 1: Tu dong doc cac cong tu build-release.mjs & chay nhanh nhom Backend/Core (khong mo Chrome)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const brSrc = fs.readFileSync(path.join(root, "tools/build-release.mjs"), "utf8");
const matches = [...brSrc.matchAll(/"(tests\/[a-zA-Z0-9_.-]+\.mjs)"/g)].map(m => m[1]);
const uniqueGates = [...new Set(matches)];
const coreGates = ["tools/check-static.mjs"];

for (const rel of uniqueGates) {
  const fp = path.join(root, rel);
  if (!fs.existsSync(fp)) continue;
  const src = fs.readFileSync(fp, "utf8");
  const usesBrowser = /remote-debugging-port|findBrowser|chrome\.exe/i.test(src);
  if (!usesBrowser) coreGates.push(rel);
}

const t0 = performance.now();
console.log(`=== [CORE SUITE] Phat hien ${coreGates.length} cong loi (0 Chrome) ===`);
for (const rel of coreGates) {
  console.log(`\n>>> [CORE] ${rel}`);
  const r = spawnSync(process.execPath, [path.join(root, rel)], { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`!!! THAT BAI TAI [CORE] ${rel}`);
    process.exit(r.status || 1);
  }
}
const sec = ((performance.now() - t0) / 1000).toFixed(2);
console.log(`\n=== [CORE SUITE] TAT CA ${coreGates.length}/${coreGates.length} CONG LOI DAT 100% TRONG ${sec}s ===`);
