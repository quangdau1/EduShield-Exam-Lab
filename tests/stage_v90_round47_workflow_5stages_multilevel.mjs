// EduShield v9.0 — Round 47: 5-Stage Timeline Workspace + Multi-Level TH_THCS (Grades 1-9) Sync + Drill Vault Default Isolation
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  // R47-1: Thanh tien trinh 5 chang + Modal chieu QR toan man hinh
  for (const st of ["stage1", "stage2", "stage3", "stage4", "stage5"]) {
    assert.equal(ttHtml.includes(`data-wf="${st}"`), true, `R47-1a: Co nut chuyen ${st} tren thanh 5 chang`);
  }
  assert.equal(ttHtml.includes('id="v90QrProjectModal"') && ttHtml.includes('id="btnGridProjectQr"'), true, "R47-1b: Co nut & modal chieu QR phong thi toan man hinh");

  // R47-2: Dong bo lien cap TH_THCS (mo du Khoi 1-5 Tieu hoc + Khoi 6-9 THCS)
  const mapMatch = ttHtml.match(/function v90MapSchoolLevelCode\(code\) \{[\s\S]*?\n    \}/);
  assert.ok(mapMatch, "R47-2a: Tim thay v90MapSchoolLevelCode trong trungtam-v7.html");
  const mapFn = new Function("code", mapMatch[0] + "\nreturn v90MapSchoolLevelCode(code);");
  assert.deepEqual(mapFn("TH_THCS").grades, [1, 2, 3, 4, 5, 6, 7, 8, 9], "R47-2b: Truong TH_THCS mo du Khoi 1..9");
  assert.deepEqual(mapFn("TH_THCS").school_levels, ["PRIMARY", "LOWER_SECONDARY"], "R47-2c: Truong TH_THCS co ca PRIMARY & LOWER_SECONDARY");
  assert.deepEqual(mapFn("TH").grades, [1, 2, 3, 4, 5], "R47-2d: Truong Tieu hoc mo Khoi 1..5");
  assert.equal(ttHtml.includes('id="v90LevelQuickBar"') && ttHtml.includes("Tiểu học (Khối 1–5)"), true, "R47-2e: Co thanh chuyen nhanh Cap hoc & nhom Khoi 1-5 / 6-9");

  // R47-3: Co lap [DIEN TAP] khoi lua chon mac dinh + nut Don ban dien tap 1 cham + Dong bo hosting_public
  assert.equal(ttHtml.includes("const officialItems = v90AllVaultsCache.filter(it => !isDrillVaultItem(it));"), true, "R47-3a: Tach rieng ky thi chinh thuc va ban dien tap");
  assert.equal(ttHtml.includes('id="btnQuickCleanDrills"'), true, "R47-3b: Co nut Don ban dien tap 1 cham");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R47-3c: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R47_WORKFLOW_5STAGES_MULTILEVEL_OK: 3/3 groups PASS (5-Stage Timeline + TH_THCS Grades 1-9 Sync + Drill Isolation + Fullscreen QR)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
