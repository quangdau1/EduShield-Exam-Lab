// EduShield v9.0 — Round 35: Council-Friendly Word Matrix UX (Zero-Cell Lock + Auto-Fill + Synced Counter), Hide Unchecked Bank Rows & Optional 2-Column Math Variant Compare
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  assert.equal(ttHtml.includes('id="btnAutoFillWordMatrix"'), true, "R35-1a: Co nut Tu dien theo chuan De 1");
  assert.equal(ttHtml.includes('Không có câu hỏi ở ô này'), true, "R35-1b: Khoa mem o ton = 0 (hien dau gach ngang, khong cho nhap)");
  assert.equal(ttHtml.includes('/${av} câu</span>'), true, "R35-1c: Dung ngon ngu de hieu (/X cau thay cho /X cum)");
  assert.equal(ttHtml.includes('function updateWordMatrixTotals()') && ttHtml.includes('Tổng rút từ Word: <b>${total} câu</b>'), true, "R35-1d: Bo dem Tong rut tu Word dong bo 100% voi Bang Ma tran");

  assert.equal(ttHtml.includes('id="vMatrixOnlyChecked" type="checkbox" checked'), true, "R35-2a: Mac dinh chi hien cac muc da tich (an muc khong chon)");
  assert.equal(ttHtml.includes('id="vBankUnitPickerBox"') && ttHtml.includes('renderBankUnitPickerTree()'), true, "R35-2b: Co khung chon Don vi kien thuc dong bo 2 chieu voi bang Ma tran");

  assert.equal(ttHtml.includes('id="vWordShowDedupCompare"'), true, "R35-3a: Co cong tac tuy chon bat/tat che do doi chieu chi tiet (mac dinh TAT)");
  assert.equal(ttHtml.includes('formatReadableMathSnippet') && ttHtml.includes('clusterVariantGroups'), true, "R35-3b: Gom nhom theo dang bai (2 cot) & hien thi cong thuc Toan dep mat");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R35-3c: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R35_UX_MATRIX_WORD_COMPARE_OK: 3/3 groups PASS (Zero-Lock Word Matrix + Hide Unchecked Bank Units + Optional 2-Col Math Variant Compare)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
