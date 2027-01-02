// EduShield v9.0 — Round 50: Strict Separation of Exam Printing (Stage 3), Collection Lock (Stage 4), and Answer Key Unlock (Stage 5)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  // R50-1: Chang 3 (#v90PaperExportBar) chi con nut In Bo ma de PDF, KHONG con nut Xuat Dap an hay HDG
  const paperBarMatch = ttHtml.match(/<div id="v90PaperExportBar"[\s\S]*?<\/div>/);
  assert.ok(paperBarMatch, "R50-1a: Tim thay #v90PaperExportBar");
  assert.equal(paperBarMatch[0].includes('id="btnExportWordPdf"'), true, "R50-1b: Chang 3 giu nut In Bo ma de PDF (A4)");
  assert.equal(paperBarMatch[0].includes('id="btnExportWordXlsx"'), false, "R50-1c: Chang 3 KHONG con nut Xuat Dap an TN (.xlsx)");
  assert.equal(paperBarMatch[0].includes('id="btnExportWordEssayPdf"'), false, "R50-1d: Chang 3 KHONG con nut Xuat HDG Tu luan (PDF)");

  // R50-2: Chang 4 co khoi Kiem dem Thu bai & Chot khoa ca (#v90Stage4CollectionBox)
  assert.equal(ttHtml.includes('id="v90Stage4CollectionBox"'), true, "R50-2a: Chang 4 co khoi Kiem dem Thu bai & Chot khoa ca");
  assert.equal(ttHtml.includes('id="btnStage4LockCollection"'), true, "R50-2b: Chang 4 co nut Chot khoa ca thi (Da thu du bai)");
  assert.equal(ttHtml.includes('id="s4AbsentSbds"'), true, "R50-2c: Chang 4 co o ghi SBD thi sinh vang chuyen Ca Du phong");

  // R50-3: Chang 5 (#v90Stage5AnswerKeyBox) chua duy nhat 2 nut Xuat Dap an & HDG + JS an stepper cu & khoa dap an
  const keyBoxMatch = ttHtml.match(/<div id="v90Stage5AnswerKeyBox"[\s\S]*?id="v90Stage5BankKeyLock"/);
  assert.ok(keyBoxMatch, "R50-3a: Tim thay #v90Stage5AnswerKeyBox trong Chang 5");
  assert.equal(keyBoxMatch[0].includes('id="btnExportWordXlsx"'), true, "R50-3b: Nut Xuat Dap an TN nam tai Chang 5");
  assert.equal(keyBoxMatch[0].includes('id="btnExportWordEssayPdf"'), true, "R50-3c: Nut Xuat HDG Tu luan nam tai Chang 5");
  assert.equal((ttHtml.match(/id="btnExportWordXlsx"/g) || []).length, 1, "R50-3d: Nut Xuat Dap an TN chi ton tai duy nhat 1 noi");
  assert.equal((ttHtml.match(/id="btnExportWordEssayPdf"/g) || []).length, 1, "R50-3e: Nut Xuat HDG Tu luan chi ton tai duy nhat 1 noi");
  assert.equal(ttHtml.includes("syncVaultTabStepperVisibility") && ttHtml.includes("v90SyncCollectionLockUi"), true, "R50-3f: Co ham an stepper cu & ham dong bo khoa dap an");

  // R50-4: Dong bo hosting_public
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R50-4: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R50_ANSWER_KEY_TIMELOCK_COLLECTION_OK: 4/4 groups PASS (Stage3 Print-Only + Stage4 Collection Lock + Stage5 Answer Key Gate)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
