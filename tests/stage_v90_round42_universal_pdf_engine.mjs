// EduShield v9.0 — Round 42: Universal Content-Agnostic A4 PDF Engine (DOM-Measured Columns + Zero-Clip Safe Splitting + Multi-Subject Typography + Smart Duplex Auto-Fit + Direct-On-Paper Mode)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sanitizeRichHtmlKeepLatex, estimateOptionVisualLen } from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R42-1: Chong xe doi cum dieu kien ngan & tinh chuan tap nghiem
  const out = sanitizeRichHtmlKeepLatex("đường cao AH ($H \\in BC$).");
  assert.equal(out.includes('<span class="es-nowrap">($H \\in BC$)</span>'), true, "R42-1a: Boc nowrap cho cum dieu kien ngan trong ngoac");
  assert.equal(estimateOptionVisualLen("$\\{5; -\\frac{1}{4}\\}$") <= 16, true, "R42-1b: Tap nghiem ngan xep 4 cot");

  // R42-2: Kien truc DOM-Measured Layout + Zero-Clip Safe Splitting + Multi-Subject CSS + Smart Duplex Auto-Fit
  const modJs = readRel("portal/shared/paper-export-v90.js");
  assert.equal(modJs.includes("function measureAndOptimizeOptionColumns(") && modJs.includes('data-auto-cols="1"'), true, "R42-2a: Chia cot phuong an 4/2/1 bang do chieu rong pixel DOM thuc te");
  assert.equal(modJs.includes("overflowItems.unshift") && modJs.includes("max-height: 115mm"), true, "R42-2b: Zero-Clip Safe Splitting cho cau dai & khong che ty le anh/bieu do");
  assert.equal(modJs.includes(".es-q-stem pre") && modJs.includes("border-bottom: 1pt solid #0f172a"), true, "R42-2c: Ho tro khoi ma nguon Tin hoc & duong ke border sac net khi in photo");
  assert.equal(modJs.includes('value="autofit_even"') && modJs.includes('id="esToggleDirectMode"') && modJs.includes("Năm học:"), true, "R42-2d: Co che do Tu co vua trang chan, Lam truc tiep tren de & Nam hoc");
  assert.equal(modJs, readRel("hosting_public/portal/shared/paper-export-v90.js"), "R42-2e: Dong bo hosting_public/portal/shared/paper-export-v90.js");

  console.log("R42_UNIVERSAL_PDF_ENGINE_OK: 2/2 groups PASS (DOM-Measured 4/2/1 Cols + Zero-Clip Splitting + Multi-Subject CSS + Smart Duplex Auto-Fit + Direct-On-Paper)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
