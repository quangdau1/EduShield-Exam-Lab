// EduShield v9.0 — Round 46: Fix OMR Matrix Guard for file_index="__ALL__" and cell.bloom (Zero File #NaN false positives)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { evaluateWordFilesForOmr } from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const fileGroups = [
    {
      file_index: 0,
      file_name: "De_01_Toan_8.docx",
      items: [
        { type: "mc", orig_q_no: 1, level: "NB" },
        { type: "mc", orig_q_no: 2, level: "TH" },
        { type: "tf", orig_q_no: 13, level: "VD" },
        { type: "short", orig_q_no: 17, level: "VD", short_answer: "90" },
        { type: "short", orig_q_no: 18, level: "VD", short_answer: "12,5" }
      ]
    },
    {
      file_index: 1,
      file_name: "De_02_Toan_8.docx",
      items: [
        { type: "mc", orig_q_no: 1, level: "NB" },
        { type: "mc", orig_q_no: 2, level: "TH" },
        { type: "tf", orig_q_no: 13, level: "VD" },
        { type: "short", orig_q_no: 19, level: "VD", short_answer: "16,58" }
      ]
    }
  ];

  // R46-1: Rut chung "__ALL__" du cau hop le sau khi loai 16,58 -> PASS, khong bao loi gia
  const okRes = evaluateWordFilesForOmr(fileGroups, {
    mode: "multi_matrix_mix",
    collapseAboveVd: true,
    matrixCells: [
      { file_index: "__ALL__", q_type: "mc", bloom: "NB", collapse_above_vd: true, count: 2 },
      { file_index: "__ALL__", q_type: "mc", bloom: "TH", collapse_above_vd: true, count: 2 },
      { file_index: "__ALL__", q_type: "tf", bloom: "VD", collapse_above_vd: true, count: 2 },
      { file_index: "__ALL__", q_type: "short", bloom: "VD", collapse_above_vd: true, count: 2 }
    ]
  });
  assert.equal(okRes.ok, true, "R46-1a: Du cau hop le khi rut __ALL__ -> cho phep niem phong");
  assert.equal(okRes.skippedCount, 1, "R46-1b: Da loai dung 1 cau 16,58");
  assert.equal(okRes.filteredFileGroups[1].items.some(it => it.short_answer === "16,58"), false, "R46-1c: Cau 16,58 bi loai khoi nguon");

  // R46-2: Rut chung "__ALL__" thieu 1 cau SHORT-VD sau khi loai 16,58 -> chi bao dung o SHORT-VD, khong bao File #NaN hay MC-NB
  const failRes = evaluateWordFilesForOmr(fileGroups, {
    mode: "multi_matrix_mix",
    collapseAboveVd: true,
    matrixCells: [
      { file_index: "__ALL__", q_type: "mc", bloom: "NB", collapse_above_vd: true, count: 2 },
      { file_index: "__ALL__", q_type: "short", bloom: "VD", collapse_above_vd: true, count: 3 }
    ]
  });
  assert.equal(failRes.ok, false, "R46-2a: Thieu SHORT-VD sau khi loai 16,58 -> chan niem phong");
  assert.equal(failRes.errorMessage.includes("NaN"), false, "R46-2b: Tuyet doi khong hien File #NaN");
  assert.equal(failRes.errorMessage.includes("MC - NB"), false, "R46-2c: Khong bao thieu nham o MC-NB von du cau");
  assert.equal(failRes.errorMessage.includes("Tổng nguồn [SHORT - VD]: còn 2/3 câu hợp lệ"), true, "R46-2d: Bao chinh xac o SHORT - VD thieu 2/3");

  // R46-3: Dong bo hosting_public
  assert.equal(
    readRel("portal/shared/paper-export-v90.js"),
    readRel("hosting_public/portal/shared/paper-export-v90.js"),
    "R46-3: Dong bo hosting_public/portal/shared/paper-export-v90.js"
  );

  console.log("R46_OMR_MATRIX_ALL_BLOOM_FIX_OK: 3/3 groups PASS (Zero File #NaN + Accurate cell.bloom Matching + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
