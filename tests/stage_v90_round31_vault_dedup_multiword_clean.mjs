// EduShield v9.0 — Round 31: Clean Removal of Legacy v88 Duplicate Injections & Additive Multi-Word Upload
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const hubJs = readRel("portal/shared/v88-council-hub.js");
  assert.equal(hubJs.includes("v88CommonExamDedupWrap"), false, "R31-1a: Da go bo khoi tiem trung lap v88CommonExamDedupWrap");
  assert.equal(hubJs.includes("v88DirectWordBox"), false, "R31-1b: Da go bo hop Word 1 file cu v88DirectWordBox");
  assert.equal(hubJs.includes("paneCouncilRooms"), true, "R31-1c: Giu nguyen phan Phan phong & Phan cong Giam thi");
  assert.equal(hubJs, readRel("hosting_public/portal/shared/v88-council-hub.js"), "R31-1d: Dong bo hosting_public/portal/shared/v88-council-hub.js");

  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="vExcludeClassUsed"'), true, "R31-2a: O tich chong boc trung cau GV da dung nam gon trong Tab A");
  assert.equal(ttHtml.includes("exclude_used_in_class_exams:"), true, "R31-2b: Truyen co exclude_used_in_class_exams len may chu");
  assert.equal(ttHtml.includes('id="vWordFiles" type="file" accept=".docx,.txt,.md" multiple'), true, "R31-2c: Cho phep chon nhieu file Word");
  assert.equal(ttHtml.includes("parseOneWordFileRich") && ttHtml.includes('id="btnClearWordFiles"'), true, "R31-2d: Ho tro cong don nhieu file Word tu nhieu thu muc & dung chung docx-parser.js");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R31-2e: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R31_VAULT_DEDUP_MULTIWORD_OK: 2/2 groups PASS (No Legacy Duplicate UI + Additive Rich Multi-Word + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
