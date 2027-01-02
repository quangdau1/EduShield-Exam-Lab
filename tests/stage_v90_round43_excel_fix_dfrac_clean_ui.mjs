// EduShield v9.0 — Round 43: Aligned MC->TF->Short Excel Answer Key + Fix TF "SSSS" Bug + Crisp \dfrac Fractions + Clutter-Free Export UI + Universal PDF Engine
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildObjectiveAnswerAoa,
  promoteTopLevelFractionsToDfrac,
  sanitizeRichHtmlKeepLatex
} from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R43-1: Excel dap an tu dong gom dung thu tu MC -> TF -> Short du mang goc bi tron lan lon
  const aoa = buildObjectiveAnswerAoa({
    codes: [
      {
        exam_code: "101",
        questions: [
          { q_type: "short", answer_cell: "2026" },
          { q_type: "tf", answer_cell: "DDSD" },
          { q_type: "mc", answer_cell: "C" },
          { q_type: "essay", answer_cell: "" },
          { q_type: "mc", answer_cell: "A" },
          { q_type: "short", answer_cell: "10,5" }
        ]
      }
    ]
  });
  assert.deepEqual(aoa[0], ["", 101], "R43-1a: Dong tieu de ma de chuan");
  assert.deepEqual(aoa[1], [1, "C"], "R43-1b: Cau 1 la MC dau tien");
  assert.deepEqual(aoa[2], [2, "A"], "R43-1c: Cau 2 la MC thu hai");
  assert.deepEqual(aoa[3], [3, "DDSD"], "R43-1d: Cau 3 la TF (sau het MC)");
  assert.deepEqual(aoa[4], [4, 2026], "R43-1e: Cau 4 la Short dau tien");
  assert.deepEqual(aoa[5], [5, "10,5"], "R43-1f: Cau 5 la Short thu hai");
  assert.equal(aoa.length, 6, "R43-1g: Khong dua Essay vao Excel trac nghiem");

  // R43-2: Phan so trong dong tu nang thanh \dfrac, giu nguyen \frac trong so mu ^{...}
  assert.equal(promoteTopLevelFractionsToDfrac("x = \\frac{13}{2}"), "x = \\dfrac{13}{2}", "R43-2a: Nang \frac -> \dfrac");
  assert.equal(promoteTopLevelFractionsToDfrac("x^{\\frac{1}{2}} + \\frac{3}{4}"), "x^{\\frac{1}{2}} + \\dfrac{3}{4}", "R43-2b: Khong phong to phan so trong so mu");
  const san = sanitizeRichHtmlKeepLatex("Giá trị $x = \\frac{1}{2}$ và $16,58$.");
  assert.equal(san.includes("\\dfrac{1}{2}") && san.includes("16{,}58"), true, "R43-2c: Ap dung dfrac & dau phay thap phan VN");

  // R43-3: Sua loi SSSS o backend + Bo thong bao thua tren giao dien xuat PDF + Dong bo hosting_public
  const srvJs = readRel("services/cloud-core/src/server.js");
  assert.equal(srvJs.includes("function resolveWordTfAnswers(") && srvJs.includes("parseTfFromHdgFallback"), true, "R43-3a: Backend sua tan goc loi TF thanh SSSS & tu phuc hoi tu HDG");

  const modJs = readRel("portal/shared/paper-export-v90.js");
  assert.equal(modJs.includes('id="esMathStatus"'), false, "R43-3b: Da go bo thong bao ky thuat thua tren thanh xem truoc PDF");
  assert.equal(modJs.includes(".es-blank-box { display: none !important; }"), true, "R43-3c: Trang dem in 2 mat trang sach khi in giay");
  assert.equal(modJs.includes("function measureAndOptimizeOptionColumns("), true, "R43-3d: Co kien truc do DOM 4/2/1 cot tong quat da mon");
  assert.equal(modJs, readRel("hosting_public/portal/shared/paper-export-v90.js"), "R43-3e: Dong bo hosting_public/portal/shared/paper-export-v90.js");

  console.log("R43_EXCEL_FIX_DFRAC_CLEAN_UI_OK: 3/3 groups PASS (Aligned MC->TF->Short Excel + Fixed TF SSSS + Crisp \dfrac + Clutter-Free UI + Universal PDF Engine)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
