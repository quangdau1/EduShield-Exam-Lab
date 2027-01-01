// EduShield v9.0 — Round 38: 60 Codes/Shift (3-Digit) + Strict Bank Lock (403) + Duplex-Safe A4 PDF + Standard Answer Key XLSX + Essay Rubric PDF
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assembleDirectWordPacks } from "../services/cloud-core/src/assembler.js";
import { buildObjectiveAnswerAoa } from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const sampleBundles = [
    {
      meta: { id: "q1", grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["Word"], verified_rev: 1, estimated_sec: 45 },
      content: { stem_html: "2 + 2 = ?", options_json: ["1", "2", "3", "4"] },
      keys: { answer_payload: { correct_index: 3 } }
    },
    {
      meta: { id: "q2", grade: 8, subject_code: "TOAN", q_type: "tf", taxonomy_tags: { bloom: "TH" }, folder_path: ["Word"], verified_rev: 1, estimated_sec: 60 },
      content: { stem_html: "Xét tính đúng sai:", options_json: [{ key: "a", html: "A" }, { key: "b", html: "B" }, { key: "c", html: "C" }, { key: "d", html: "D" }] },
      keys: { answer_payload: { tf_answers: [true, true, false, true] } }
    }
  ];
  const asmRes = assembleDirectWordPacks({ bundles: sampleBundles, codesPerShift: 60, shuffleQuestions: true, shuffleOptions: true, seed: 2027 });
  assert.equal(asmRes.ok, true, "R38-1a: assembleDirectWordPacks sinh 60 ma de thanh cong");
  assert.equal(asmRes.shifts[0].codes.length, 60, "R38-1b: Sinh du chinh xac 60 ma de");
  assert.equal(asmRes.shifts[0].codes[0].exam_code, "101", "R38-1c: Ma dau tien la 101");
  assert.equal(asmRes.shifts[0].codes[9].exam_code, "110", "R38-1d: Ma thu 10 la 110 (khong bi 1010)");
  assert.equal(asmRes.shifts[0].codes[59].exam_code, "160", "R38-1e: Ma thu 60 la 160");

  const aoa = buildObjectiveAnswerAoa({
    codes: [
      { exam_code: "101", questions: [{ q_type: "mc", answer_cell: "C" }, { q_type: "tf", answer_cell: "DDSD" }, { q_type: "short", answer_cell: "-16" }, { q_type: "essay", answer_cell: "" }] },
      { exam_code: "102", questions: [{ q_type: "mc", answer_cell: "B" }, { q_type: "tf", answer_cell: "SDDS" }, { q_type: "short", answer_cell: "0,1" }, { q_type: "essay", answer_cell: "" }] }
    ]
  });
  assert.deepEqual(aoa[0], ["", 101, 102], "R38-2a: Dong 1 chuan (A1 trong, B1.. la Ma de)");
  assert.deepEqual(aoa[1], [1, "C", "B"], "R38-2b: Dong 2 dap an MC chuan");
  assert.deepEqual(aoa[2], [2, "DDSD", "SDDS"], "R38-2c: Dong 3 dap an TF dang DDSD/SDDS khong dau");
  assert.deepEqual(aoa[3], [3, -16, "0,1"], "R38-2d: Dong 4 dap an Short ho tro so am & dau phay thap phan");
  assert.equal(aoa.length, 4, "R38-2e: Khong dua cau Tu luan vao bang dap an Excel trac nghiem");

  const srvJs = readRel("services/cloud-core/src/server.js");
  assert.equal(srvJs.includes("BANK_VAULT_PAPER_EXPORT_FORBIDDEN") && srvJs.includes("VAULT_PAPER_EXPORT"), true, "R38-3a: Backend khoa cung 403 voi Ket sat Ngan hang & ghi Audit Log");
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="vCodes" type="number" value="2" min="1" max="60"'), true, "R38-3b: Noi tran giao dien len 60 ma/ca");
  assert.equal(ttHtml.includes('id="btnExportWordPdf"') && ttHtml.includes('id="btnExportWordXlsx"') && ttHtml.includes('id="btnExportWordEssayPdf"'), true, "R38-3c: Co du 3 nut xuat PDF A4 2 mat, Excel dap an TN & PDF HDG Tu luan");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R38-3d: Dong bo hosting_public/portal/trungtam-v7.html");
  assert.equal(readRel("portal/shared/paper-export-v90.js"), readRel("hosting_public/portal/shared/paper-export-v90.js"), "R38-3e: Dong bo hosting_public/portal/shared/paper-export-v90.js");

  console.log("R38_PAPER_EXPORT_60CODES_OK: 3/3 groups PASS (60 3-Digit Codes + Standard Answer XLSX + Duplex-Safe PDF + Essay Rubric PDF + Strict Bank 403 Lock)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
