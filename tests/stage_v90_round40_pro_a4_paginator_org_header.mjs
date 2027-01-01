// EduShield v9.0 — Round 40: Zero-Bug KaTeX Delimiters + Managing Authority & Full School Name Header + True A4 Paginator with Per-Code Footer "Mã đề XXX - Trang k/N"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveManagingAuthority } from "../portal/shared/paper-export-v90.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R40-1: Tu dong suy dien Cap quan ly truc tiep theo cap hoc & uu tien gia tri tu Quan tri
  assert.equal(resolveManagingAuthority({ managing_authority: "UBND PHƯỜNG NAM HẢI", grade: 8 }), "UBND PHƯỜNG NAM HẢI", "R40-1a: Uu tien Cap quan ly truc tiep nhap tu Cong Quan tri");
  assert.equal(resolveManagingAuthority({ school_levels: ["LOWER_SECONDARY"], ward_id: "NAMHAI", grade: 8 }), "UBND PHƯỜNG / XÃ NAMHAI", "R40-1b: THCS/Tieu hoc mac dinh thuoc UBND Phuong/Xa");
  assert.equal(resolveManagingAuthority({ school_levels: ["UPPER_SECONDARY"], prov_id: "HẢI PHÒNG", grade: 11 }), "SỞ GIÁO DỤC VÀ ĐÀO TẠO HẢI PHÒNG", "R40-1c: THPT mac dinh thuoc So GD&DT");

  // R40-2: Triet tieu loi ngoac don (...) bi nhan nham thanh Toan + Bo Dan Trang A4 Thuc + Chan trang Ma de XXX - Trang k/N
  const modJs = readRel("portal/shared/paper-export-v90.js");
  assert.equal(modJs.includes("String.fromCharCode(92)") && modJs.includes('BS + "("'), true, "R40-2a: Dung String.fromCharCode(92) tao delimiter \\( an toan 100%, khong nham ngoac don");
  assert.equal(modJs.includes("@page { size: A4 portrait; margin: 0; }"), true, "R40-2b: Tat header/footer rac cua trinh duyet (about:blank, 1/99)");
  assert.equal(modJs.includes("function paginateAllExams()") && modJs.includes("Mã đề <b>' + code + '</b> — Trang <b>'"), true, "R40-2c: Bo Dan Trang A4 Thuc voi chan trang chuan Ma de XXX - Trang k/N");
  assert.equal(modJs, readRel("hosting_public/portal/shared/paper-export-v90.js"), "R40-2d: Dong bo hosting_public/portal/shared/paper-export-v90.js");

  // R40-3: Cong Quan tri co truong Cap quan ly truc tiep + trungtam-v7.html doc RTDB mobile_school
  const qtHtml = readRel("portal/quantri.html");
  assert.equal(qtHtml.includes('id="inpManagingAuthority"'), true, "R40-3a: Cong Quan tri co o nhap Cap quan ly truc tiep");
  assert.equal(qtHtml, readRel("hosting_public/portal/quantri.html"), "R40-3b: Dong bo hosting_public/portal/quantri.html");
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes("v90ReadRtdbSchoolMeta") && ttHtml.includes("data.managing_authority"), true, "R40-3c: trungtam-v7.html doc Ten truong & Cap quan ly tu RTDB mobile_school");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R40-3d: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R40_PRO_A4_PAGINATOR_OK: 3/3 groups PASS (Zero-Bug KaTeX + Managing Authority & Full School Name + True A4 Paginator with Per-Code Footer)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
