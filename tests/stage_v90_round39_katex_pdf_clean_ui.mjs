// EduShield v9.0 — Round 39: Real KaTeX Math Rendering in PDF Print + Post-Render Duplex Padding + Remove Clutter School-Level Badge
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R39-1: Da go bo nhan thua #vSchoolLevelBadge tren trungtam-v7.html (van giu dong bo ngam Khoi 1-12)
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="vSchoolLevelBadge"'), false, "R39-1a: Da go bo nhan thua vSchoolLevelBadge gay roi mat");
  assert.equal(ttHtml.includes("applySchoolProfileToUi") && ttHtml.includes("V90_SUBJECTS_BY_LEVEL"), true, "R39-1b: Van giu dong bo ngam Khoi 1-12 & Mon theo cap");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R39-1c: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  // R39-2: paper-export-v90.js dung KaTeX that (khong lo code LaTeX), cho KaTeX + anh tai xong moi do trang in 2 mat
  const modJs = readRel("portal/shared/paper-export-v90.js");
  assert.equal(modJs.includes("katex.min.css") && modJs.includes("katex.min.js") && modJs.includes("auto-render.min.js"), true, "R39-2a: Nap day du KaTeX CSS/JS + auto-render cho ban in PDF");
  assert.equal(modJs.includes("renderMathInElement") && modJs.includes("document.fonts.ready") && (modJs.includes("rebuildDuplexPadding") || modJs.includes("paginateAllExams")), true, "R39-2b: Render KaTeX & cho font/anh xong moi tinh trang dem in 2 mat");
  assert.equal(modJs.includes('id="esSelFontSize"') && modJs.includes('id="esSelLineHeight"') && modJs.includes('id="esToggleDuplex"'), true, "R39-2c: Co thanh tinh chinh co chu, gian dong & bat/tat dem 2 mat truoc khi in");
  assert.equal(modJs, readRel("hosting_public/portal/shared/paper-export-v90.js"), "R39-2d: Dong bo byte-to-byte hosting_public/portal/shared/paper-export-v90.js");

  console.log("R39_KATEX_PDF_CLEAN_UI_OK: 2/2 groups PASS (Removed Clutter Badge + Real KaTeX Publication-Grade Duplex PDF)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
