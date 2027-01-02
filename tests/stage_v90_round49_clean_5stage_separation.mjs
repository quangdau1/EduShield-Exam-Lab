// EduShield v9.0 — Round 49: Clean 5-Stage Separation (Zero Duplication Across Stages 1-5 + Single Active Stepper)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  // R49-1: An thanh buoc cu #autopilotStepper khi o Tab 1 & an QR trung o Chang 1
  assert.equal(ttHtml.includes("body.v90-on-vault-tab #autopilotStepper { display:none !important; }"), true, "R49-1a: An thanh buoc cu khi dang o Tab 1");
  assert.equal(ttHtml.includes('#paneVault[data-wf-stage="stage1"] #roomQrWrap { display:none !important; }'), true, "R49-1b: An khung QR trung o Chang 1");

  // R49-2: Thu tu Buoc 1 -> 2 -> 3 trong Chang 1 dung chuan (khong con 1 -> 3 -> 2)
  assert.equal(ttHtml.includes('<span class="v90-step-badge">2</span> Quy mô phòng thi'), true, "R49-2a: Buoc 2 la Quy mo phong thi");
  assert.equal(ttHtml.includes('<span class="v90-step-badge">3</span> Nguồn đề, Ma trận Tổng quát'), true, "R49-2b: Buoc 3 la Nguon de & Ma tran");

  // R49-3: Tach sach Chang 3 (In sao & Ho so) <-> Chang 4 (Phat de Gio G) <-> Chang 5 (Minh bach & Chuyen cham)
  assert.equal(ttHtml.includes('id="v90Stage3DocsHub"') && ttHtml.includes('id="v90Stage4GridOnly"'), true, "R49-3a: Tach rieng cum In Ho so Chang 3 va Luoi Dieu hanh Chang 4");
  assert.equal(ttHtml.includes('#paneVault[data-wf-stage="stage3"] .v90-stage4-only { display:none !important; }'), true, "R49-3b: Chang 3 an hoan toan Luoi Dieu hanh & Phat dong loat");
  assert.equal(ttHtml.includes('#paneVault[data-wf-stage="stage4"] #v90PaperExportBar'), true, "R49-3c: Chang 4 an hoan toan thanh In de giay");
  assert.equal((ttHtml.match(/id="btnS2PrintDoor"/g) || []).length, 1, "R49-3d: Nut In DS Dan cua chi xuat hien duy nhat 1 noi (Chang 3)");
  assert.equal((ttHtml.match(/id="btnS5PrintMinutes"/g) || []).length, 1, "R49-3e: Nut In Bien ban thu bai chi xuat hien duy nhat 1 noi (Chang 3)");
  assert.equal((ttHtml.match(/id="glassTimelineBox"/g) || []).length, 1, "R49-3f: Dong thoi gian Minh bach chi xuat hien duy nhat 1 noi (Chang 5)");

  // R49-4: Dong bo hosting_public
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R49-4: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R49_CLEAN_5STAGE_SEPARATION_OK: 4/4 groups PASS (Zero Stage Duplication + Ordered Steps 1-2-3 + Single Stepper)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
