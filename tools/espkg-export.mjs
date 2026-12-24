#!/usr/bin/env node
// EduShield Phase 3 — CLI xuat nguoc .espkg.json -> Word (.doc) & Ban in PDF A4 (.print.html)
// Cach dung: node tools/espkg-export.mjs --in <file.espkg.json> [--out <thu_muc>] [--mode student|teacher|both]

import fs from "node:fs";
import path from "node:path";
import { buildPrintableExamHtml, buildWordDocHtml } from "../packages/core/espkg-exporter.js";

function parseArgs(argv) {
  const args = { inFile: "", outDir: "", mode: "both", title: "" };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--in" && argv[i + 1]) args.inFile = argv[++i];
    else if (a === "--out" && argv[i + 1]) args.outDir = argv[++i];
    else if (a === "--mode" && argv[i + 1]) args.mode = argv[++i];
    else if (a === "--title" && argv[i + 1]) args.title = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv);
if (!args.inFile || !fs.existsSync(args.inFile)) {
  console.error("Cach dung: node tools/espkg-export.mjs --in <tep.espkg.json> [--out <thu_muc>] [--mode student|teacher|both]");
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(args.inFile, "utf8"));
const baseName = path.basename(args.inFile).replace(/\.espkg\.json$/i, "").replace(/\.json$/i, "");
const outDir = args.outDir ? path.resolve(args.outDir) : path.dirname(path.resolve(args.inFile));
fs.mkdirSync(outDir, { recursive: true });

const written = [];
const doMode = (suffix, includeAnswers, includeHdg) => {
  const opts = { title: args.title || baseName, includeAnswers, includeHdg };
  const docPath = path.join(outDir, `${baseName}_${suffix}.doc`);
  const printPath = path.join(outDir, `${baseName}_${suffix}.print.html`);
  fs.writeFileSync(docPath, "\uFEFF" + buildWordDocHtml(pkg, opts), "utf8");
  fs.writeFileSync(printPath, buildPrintableExamHtml(pkg, opts), "utf8");
  written.push(docPath, printPath);
};

if (args.mode === "student" || args.mode === "both") doMode("HocSinh", false, false);
if (args.mode === "teacher" || args.mode === "both") doMode("GiaoVien_DapAn", true, true);

console.log(JSON.stringify({ ok: true, count: (pkg.items || []).length, files: written }, null, 2));