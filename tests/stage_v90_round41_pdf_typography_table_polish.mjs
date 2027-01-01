// EduShield v9.0 — Round 41: PDF Typography & Table Polish (Bordered Tables + Smart 4-Col Short Fractions + VN Decimal Comma + Paren Spacing + Readable Fractions + Non-Duplicated Footer)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  sanitizeRichHtmlKeepLatex,
  estimateOptionVisualLen,
  buildFooterLeftLabel
} from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R41-1: Dau phay thap phan VN & xoa khoang trang thua sau "(" truoc ")" + don the rong quanh table
  const cleaned = sanitizeRichHtmlKeepLatex('Đường phân giác AD ( $D \\in BC$ ) có giá trị $16,58$.<p></p><br/><br/><table><tr><td>A</td></tr></table><br/>');
  assert.equal(cleaned.includes("($D \\in BC$)"), true, "R41-1a: Xoa khoang trang thua sau ( va truoc )");
  assert.equal(cleaned.includes("$16{,}58$"), true, "R41-1b: Chuyen 16,58 -> 16{,}58 khong bi ho khoang trang");
  assert.equal(cleaned.includes("<p></p>") || cleaned.includes("<br/><table>"), false, "R41-1c: Don the <p>/<br> rong thua quanh bang");

  // R41-2: Xep 4 cot thong minh cho cau ngan (<=16) va 2 cot cho dang thuc dai (>16)
  assert.equal(estimateOptionVisualLen("$\\frac{2}{5}.$") <= 16, true, "R41-2a: Phan so ngan (Cau 3) xep 4 cot");
  assert.equal(estimateOptionVisualLen("$x = -\\frac{13}{2}.$") <= 16, true, "R41-2b: Nghiem ngan (Cau 5) xep 4 cot");
  assert.equal(estimateOptionVisualLen("$2\\sqrt{7}$ cm.") <= 16, true, "R41-2c: Can thuc ngan (Cau 12) xep 4 cot");
  assert.equal(estimateOptionVisualLen("$EC \\cdot DB = EA \\cdot DC.$") > 16, true, "R41-2d: Dang thuc dai (Cau 6) giu 2 cot khong gay dong");

  // R41-3: Khu lap chan trang trai + CSS ke khung bang & phong nhe phan so + dong bo hosting_public
  assert.equal(buildFooterLeftLabel("Kiểm tra Giữa kì I - Toán 8", "Toán học", 8), "Kiểm tra Giữa kì I - Toán 8", "R41-3a: Khong lap ten mon/khoi khi tieu de da co");
  assert.equal(buildFooterLeftLabel("Kiểm tra Giữa kì I", "Toán học", 8), "Kiểm tra Giữa kì I — Toán học — Khối 8", "R41-3b: Bo sung mon/khoi khi tieu de chua co");

  const modJs = readRel("portal/shared/paper-export-v90.js");
  assert.equal(modJs.includes(".es-q-stem table") && modJs.includes("border: 0.8pt solid #334155"), true, "R41-3c: Co CSS ke khung bang thong ke chuan");
  assert.equal(modJs.includes(".katex .mfrac .sizing.reset-size6.size3"), true, "R41-3d: Phong nhe tu/mau phan so trong dong");
  assert.equal(modJs, readRel("hosting_public/portal/shared/paper-export-v90.js"), "R41-3e: Dong bo hosting_public/portal/shared/paper-export-v90.js");

  console.log("R41_PDF_TYPOGRAPHY_TABLE_POLISH_OK: 3/3 groups PASS (Bordered Tables + Smart 4-Col + VN Decimal + Paren Fix + Readable Fractions + Clean Footer)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
