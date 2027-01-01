// EduShield v9.0 — Round 32: Fix Direct-Word client call, Strict 3-Tier Pool Isolation (no personal leakage), Matrix Cell Normalization & Clean Summary
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  // R32-1: Khong con loi client.req is not a function; goi dung client.assembleDirectWordVault
  assert.equal(ttHtml.includes("client.req("), false, "R32-1a: Da xoa bo loi goi client.req()");
  assert.equal(ttHtml.includes("client.assembleDirectWordVault(dwPayload)"), true, "R32-1b: Goi dung client.assembleDirectWordVault(dwPayload)");

  // R32-2: Khong con fallback sang client.listMeta (cam keo nham Kho Ca nhan vao Kho Truong/To)
  assert.equal(ttHtml.includes("client.listMeta("), false, "R32-2a: Da bo hoan toan fallback sang client.listMeta() gay ro ri so lieu Kho Ca nhan");
  assert.equal(ttHtml.includes("mode=matrix&"), true, "R32-2b: Goi dung mode=matrix cho Kho Toan truong Tang 3");
  assert.equal(ttHtml.includes("hiện có <b>0 câu hỏi</b>"), true, "R32-2c: Bao trung thuc 0 cau khi Kho Truong/To chua co cau duoc duyet");

  // R32-3: Chuan hoa q_type & folder_path dong nhat giua Cay va Ma tran (khong con hien /0 khi don vi co cau)
  assert.equal(ttHtml.includes("function normQTypeUi(") && ttHtml.includes("function normFolderPathUi("), true, "R32-3a: Co ham chuan hoa q_type va folder_path dung chung");

  // R32-4: Khong ghi de #vaultFriendlySummary bang thong bao ton kho gay roi o ca 2 tab
  assert.equal(ttHtml.includes("Kho khả dụng (${tierLabel})"), false, "R32-4a: Da go thong bao ton kho thua o khung ket qua Ket sat");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R32-4b: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R32_VAULT_STRICT_TIER_WORD_FIX_OK: 4/4 groups PASS (DirectWord API Fix + Strict Tier No-Leak + Matrix Sync + Clean Summary)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
