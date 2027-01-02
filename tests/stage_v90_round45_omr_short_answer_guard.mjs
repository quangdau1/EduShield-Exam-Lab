// EduShield v9.0 — Round 45: OMR Answer Sheet Short-Answer Guard (<= 4 chars including minus & decimal comma; auto-exclude or block on shortage)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateOmrShortAnswer, evaluateWordFilesForOmr } from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R45-1: Kiem tra quy tac <= 4 ki tu (tinh ca dau am va dau phay)
  for (const okVal of ["2026", "12,5", "-123", "-2,5", "90", "$12,5$", "12,5|12.5"]) {
    assert.equal(validateOmrShortAnswer(okVal).valid, true, `R45-1a: "${okVal}" phai hop le (<= 4 ki tu)`);
  }
  for (const badVal of ["-1233", "-1,23", "123,5", "16,58", "10000"]) {
    const res = validateOmrShortAnswer(badVal);
    assert.equal(res.valid, false, `R45-1b: "${badVal}" phai khong hop le (> 4 ki tu)`);
    assert.equal(res.length > 4, true, `R45-1c: do dai "${badVal}" > 4`);
  }

  // R45-2: Che do 1 file goc co cau > 4 ki tu -> chan ngay & bao ro de sua file Word
  const singleRes = evaluateWordFilesForOmr([
    {
      file_index: 0,
      file_name: "De_Toan8_Goc.docx",
      items: [
        { type: "short", orig_q_no: 21, level: "VD", short_answer: "12,5" },
        { type: "short", orig_q_no: 22, level: "VD", short_answer: "16,58" }
      ]
    }
  ], { mode: "single_shuffle" });
  assert.equal(singleRes.ok, false, "R45-2a: Chan ngay o che do 1 file goc neu co cau > 4 ki tu");
  assert.equal(singleRes.errorMessage.includes("De_Toan8_Goc.docx") && singleRes.errorMessage.includes("16,58"), true, "R45-2b: Thong bao ro ten file va dap an vi pham");

  // R45-3: Che do nhieu file + Ma tran -> tu loai cau > 4 ki tu; du thi cho qua, thieu thi chan & bao sua
  const multiFiles = [
    {
      file_index: 0,
      file_name: "De1.docx",
      items: [
        { type: "short", orig_q_no: 17, level: "VD", short_answer: "90" },
        { type: "short", orig_q_no: 18, level: "VD", short_answer: "-1,23" }
      ]
    },
    {
      file_index: 1,
      file_name: "De2.docx",
      items: [
        { type: "short", orig_q_no: 17, level: "VD", short_answer: "36" }
      ]
    }
  ];
  const passMatrix = evaluateWordFilesForOmr(multiFiles, {
    mode: "multi_matrix_mix",
    matrixCells: [{ file_index: 0, q_type: "short", level: "VD", count: 1 }]
  });
  assert.equal(passMatrix.ok, true, "R45-3a: Con du cau hop le sau khi loai -> cho phep niem phong");
  assert.equal(passMatrix.filteredFileGroups[0].items.length, 1, "R45-3b: Da tu loai cau -1,23 khoi nguon rut de");

  const failMatrix = evaluateWordFilesForOmr(multiFiles, {
    mode: "multi_matrix_mix",
    matrixCells: [{ file_index: 0, q_type: "short", level: "VD", count: 2 }]
  });
  assert.equal(failMatrix.ok, false, "R45-3c: Thieu cau sau khi loai -> chan niem phong & bao sua");
  assert.equal(failMatrix.errorMessage.includes("KHÔNG ĐỦ") && failMatrix.errorMessage.includes("-1,23"), true, "R45-3d: Bao ro thieu cau & liet ke cau can sua");

  // R45-4: Kiem tra giao dien trungtam-v7.html co #vWordOmrSheet mac dinh bat & dong bo hosting_public
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="vWordOmrSheet" type="checkbox" checked'), true, "R45-4a: Co o tich Phiếu tô TN (TLN <= 4 ki tu) mac dinh bat");
  assert.equal(ttHtml.includes("evaluateWordFilesForOmr"), true, "R45-4b: Goi evaluateWordFilesForOmr truoc khi niem phong");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R45-4c: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R45_OMR_SHORT_ANSWER_GUARD_OK: 4/4 groups PASS (<=4-Char OMR Validation + Auto-Exclude + Block on Shortage + Default-On UI)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
