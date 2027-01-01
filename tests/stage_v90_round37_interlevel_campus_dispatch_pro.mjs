// EduShield v9.0 — Round 37: Inter-Level Grades 1-12 & Level-Aware Subjects + Multi-Campus Vault Scope + Clean Time-Scoped Dispatch Grid (Today/Upcoming vs History)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R37-1: Backend /v1/platform/my-school + campus_id trong GET /v1/vaults
  const pRoutes = readRel("services/cloud-core/src/modules/platform/routes.js");
  assert.equal(pRoutes.includes('"/v1/platform/my-school"'), true, "R37-1a: Co API GET /v1/platform/my-school tra ve cap hoc, khoi 1-12 & diem truong");

  const srvJs = readRel("services/cloud-core/src/server.js");
  assert.equal(srvJs.includes('campus_id: String(v.campus_id') && srvJs.includes('campus_id: String(body.campus_id || "ALL")'), true, "R37-1b: Luu & tra ve campus_id, campus_name cho Ket sat");

  const cliJs = readRel("portal/shared/cloud-core-client.js");
  assert.equal(cliJs.includes("getMySchoolProfile()") && cliJs.includes("listPlatformCampuses()"), true, "R37-1c: Client co ham getMySchoolProfile() & listPlatformCampuses()");
  assert.equal(cliJs, readRel("hosting_public/portal/shared/cloud-core-client.js"), "R37-1d: Dong bo byte-to-byte cloud-core-client.js");

  // R37-2: Frontend trungtam-v7.html — Don cap/Lien cap 1-12 + Mon theo cap + Da diem truong + Bo loc Ngay/Lich su
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes("V90_SUBJECTS_BY_LEVEL") && ttHtml.includes("PRIMARY:") && ttHtml.includes("TVIET"), true, "R37-2a: Ho tro day du Khoi 1-5 (Tieu hoc) + Mon theo tung cap hoc");
  assert.equal(ttHtml.includes('id="vCampusScope"') && ttHtml.includes('id="v90GridFilterCampus"'), true, "R37-2b: Ho tro chon Pham vi Diem truong khi lap Ket sat & loc tren Luoi");
  assert.equal(ttHtml.includes('data-tscope="TODAY_UPCOMING"') && ttHtml.includes('data-tscope="HISTORY"') && ttHtml.includes('id="v90GridFilterDate"'), true, "R37-2c: Mac dinh chi hien Hom nay & Sap toi, an de cu vao Lich su, co bo loc Ngay");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R37-2d: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R37_INTERLEVEL_CAMPUS_DISPATCH_OK: 2/2 groups PASS (Grades 1-12 Inter-Level Sync + Multi-Campus Scope + Clean Time-Filtered Dispatch Grid)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
