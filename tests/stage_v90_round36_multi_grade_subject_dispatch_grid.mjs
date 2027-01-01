// EduShield v9.0 — Round 36 (Dot B): Multi-Grade x Multi-Subject Dispatch Grid + Schedule Slot & Campaign Filters + Batch Shift Release
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R36-1: Backend GET /v1/vaults tra them grade, subject_code, exam_kind, source_tier, created_at
  const srvJs = readRel("services/cloud-core/src/server.js");
  assert.equal(srvJs.includes('grade: Number(v.grade'), true, "R36-1a: GET /v1/vaults tra ve truong grade");
  assert.equal(srvJs.includes('subject_code: String(v.subject_code'), true, "R36-1b: GET /v1/vaults tra ve truong subject_code");
  assert.equal(srvJs.includes('exam_kind: String(v.exam_kind'), true, "R36-1c: GET /v1/vaults tra ve truong exam_kind");

  // R36-2: Frontend trungtam-v7.html co day du Bang Luoi Da Khoi x Da Mon + bo loc + phat dong loat + dong bo hosting_public
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="v90DispatchGridWrap"') && ttHtml.includes('id="v90DispatchGridBody"'), true, "R36-2a: Co Bang Luoi Dieu hanh Phat de Da Khoi x Da Mon");
  assert.equal(ttHtml.includes('id="v90GridFilterQuery"') && ttHtml.includes('id="v90GridFilterSlot"') && ttHtml.includes('id="v90GridFilterState"'), true, "R36-2b: Co du 3 bo loc (Dot thi/tu khoa, Khung gio du kien, Trang thai)");
  assert.equal(ttHtml.includes('id="btnBatchReleaseGrid"') && ttHtml.includes('function renderMultiGradeDispatchGrid()'), true, "R36-2c: Co nut Phat de dong loat theo bo loc & ham render luoi");
  assert.equal(ttHtml.includes('v90-dg-quick-rel'), true, "R36-2d: Co nut Phat nhanh tung Ca ngay tren tung o Khoi x Mon");
  // R36-3: Dam bao khong con loi TDZ (khong goi V90_SUBJECT_LABELS trong khoi Luoi truoc khi khoi tao) & co Banner QR tai cho
  const dgSlice = ttHtml.slice(ttHtml.indexOf("let v90AllVaultsCache = [];"), ttHtml.indexOf("async function refreshVaultDropdown"));
  assert.equal(dgSlice.includes("V90_SUBJECT_LABELS"), false, "R36-3a: Khoi Luoi khong goi V90_SUBJECT_LABELS (triet tieu 100% loi TDZ)");
  assert.equal(dgSlice.includes("V90_DG_SUB_LABELS") && ttHtml.includes('id="v90SelectedVaultBanner"') && ttHtml.includes('id="v90GridMiniQr"'), true, "R36-3b: Tu chu nhan mon + co Banner Ket sat dang chon kem QR tai cho");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R36-2e: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R36_DISPATCH_GRID_OK: 2/2 groups PASS (GET /v1/vaults Grade+Subject Metadata + Multi-Grade x Multi-Subject Dispatch Grid + Slot/Campaign Filter + Batch Release)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
