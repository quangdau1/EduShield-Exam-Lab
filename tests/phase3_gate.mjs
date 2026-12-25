// EduShield Phase 3 Gate — Kiem dinh Rule Pack da mon, Batch CLI (trung cheo) & Xuat nguoc Word/PDF
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getEffectiveRulePack, verifyEspkgV2 } from "../packages/core/schema-v2.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  [PASS] ${name}`); }
  else { fail++; console.error(`  [FAIL] ${name}${detail ? " -> " + detail : ""}`); }
}

console.log("=== PHASE 3 GATE (Rule Pack da mon • Batch CLI • Xuat nguoc Word/PDF) ===");

// P3-1: Kiem tra rule-packs.json v3.0.0 & 4 ho so mon hoc
const rp = JSON.parse(fs.readFileSync(path.join(ROOT, "packages/core/rule-packs.json"), "utf8"));
const khtnPack = getEffectiveRulePack(rp, "KHTN");
const anhPack = getEffectiveRulePack(rp, "ANH");
check(
  "P3-1: Rule Pack v3.0.0 du 4 mon (TOAN/KHTN/TIN/ANH) & gop dung quy tac KHTN/ANH",
  /^3\.\d+\.\d+$/.test(rp.rule_pack_version) &&
  ["TOAN", "KHTN", "TIN", "ANH"].every(k => rp.subject_profiles && rp.subject_profiles[k]) &&
  khtnPack.math_font_repairs.length > rp.math_font_repairs.length &&
  anhPack.option_leak_regex.includes("explanation"),
  `ver=${rp.rule_pack_version}, khtnRepairs=${khtnPack.math_font_repairs.length}`
);

// P3-2: Chay that Batch CLI tren thu muc mau 2 tep (co 1 cau trung cheo & 1 cau KHTN hong phong nhi?t)
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "es-p3-gate-"));
const inDir = path.join(tmpRoot, "in");
const outDir = path.join(tmpRoot, "out");
fs.mkdirSync(inDir, { recursive: true });

fs.writeFileSync(path.join(inDir, "De_KHTN_1.txt"), [
  "Câu 1. [NB] Tính nhiệt lượng $Q_{nhi?t} = m \\cdot c \\cdot \\Delta t$.",
  "[[U]]A. $Q = mc\\Delta t$.[[/U]]",
  "B. $Q = m + c$.",
  "C. $Q = m / c$.",
  "D. $Q = 0$.",
  "[HDG] Công thức nhiệt lượng $Q = mc\\Delta t$.",
  "",
  "Câu 2. [TH] Đơn thức $2x^2y$ có bậc là?",
  "A. $2$.",
  "[[U]]B. $3$.[[/U]]",
  "C. $4$.",
  "D. $1$."
].join("\n"), "utf8");

fs.writeFileSync(path.join(inDir, "De_KHTN_2.txt"), [
  "Câu 1. [TH] Đơn thức $2x^2y$ có bậc là?",
  "A. $2$.",
  "[[U]]B. $3$.[[/U]]",
  "C. $4$.",
  "D. $1$."
].join("\n"), "utf8");

try {
  const batchOut = execFileSync(process.execPath, [
    path.join(ROOT, "tools/batch-precheck.mjs"),
    "--in", inDir, "--out", outDir, "--subject", "KHTN"
  ], { encoding: "utf8" });
  const batchRes = JSON.parse(batchOut);
  const repJson = JSON.parse(fs.readFileSync(path.join(outDir, "batch_report.json"), "utf8"));
  const pkg1 = JSON.parse(fs.readFileSync(path.join(outDir, "De_KHTN_1.espkg.json"), "utf8"));
  const ver1 = await verifyEspkgV2(pkg1);

  check(
    "P3-2: Batch CLI quet 2 tep (3 cau), tu sua $Q_{nhi?t}$ theo ho so KHTN, ky Zero-Trust & phat hien 1 cum trung cheo",
    batchRes.ok && batchRes.total_files === 2 && batchRes.total_questions === 3 &&
    batchRes.total_verified === 3 && batchRes.cross_file_dup_clusters === 1 &&
    ver1.ok && fs.existsSync(path.join(outDir, "batch_report.html")) &&
    repJson.files.length === 2,
    JSON.stringify({ batchRes, ver1 })
  );

  // P3-3: Chay that CLI xuat nguoc .espkg.json -> Word (.doc) & Ban in PDF A4 (.print.html)
  const expDir = path.join(tmpRoot, "exported");
  const expOut = execFileSync(process.execPath, [
    path.join(ROOT, "tools/espkg-export.mjs"),
    "--in", path.join(outDir, "De_KHTN_1.espkg.json"),
    "--out", expDir, "--mode", "both"
  ], { encoding: "utf8" });
  const expRes = JSON.parse(expOut);
  const stuDoc = fs.readFileSync(path.join(expDir, "De_KHTN_1_HocSinh.doc"), "utf8");
  const teaDoc = fs.readFileSync(path.join(expDir, "De_KHTN_1_GiaoVien_DapAn.doc"), "utf8");
  const stuPrint = fs.readFileSync(path.join(expDir, "De_KHTN_1_HocSinh.print.html"), "utf8");
  const teaPrint = fs.readFileSync(path.join(expDir, "De_KHTN_1_GiaoVien_DapAn.print.html"), "utf8");

  check(
    "P3-3: Xuat nguoc Word (.doc) & Ban in PDF A4: Ban HocSinh AN sach [HDG]/dap an, Ban GiaoVien DU dap an & [HDG]",
    expRes.ok && expRes.files.length === 4 &&
    !stuDoc.includes("Hướng dẫn giải") && teaDoc.includes("Hướng dẫn giải") &&
    !stuPrint.includes('class="opt opt-ans"') && teaPrint.includes('class="opt opt-ans"') && teaPrint.includes("katex"),
    JSON.stringify({ files: expRes.files.length })
  );
} finally {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}

console.log(`\n=== KET QUA PHASE 3 GATE: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail > 0 ? 1 : 0);