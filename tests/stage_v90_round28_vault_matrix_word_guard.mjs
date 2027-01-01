// EduShield v9.0 — Round 28: Vault Redesign Dot A (Subject/Grade Hard Lock, School Pool Lock, Knowledge-Unit Matrix & Isolated Direct Word)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { assembleMultiShiftVaults } from "../services/cloud-core/src/assembler.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function httpJson(baseUrl, method, urlPath, token, body) {
  const headers = { Authorization: "Bearer " + token };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json();
  return { status: r.status, data };
}

async function main() {
  const jwtSecret = "r28-test-secret";
  const created = await createCloudCoreServer({ jwtSecret });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(res => server.listen(0, "127.0.0.1", res));
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  const adminTok = signJwt({ uid: "u_admin_r28", school_id: "sch_r28", role: "school_admin", scopes: ["school_exam_admin", "dept_lead"] }, jwtSecret);

  try {
    // R28-1: Backend Hard Lock Mon & Khoi (SUBJECT_OR_GRADE_MISMATCH)
    const rBadSub = await httpJson(baseUrl, "POST", "/v1/vaults/assemble", adminTok, {
      title: "Thi Toan 8", subject_code: "TOAN", grade: 8, exam_kind: "SCHOOL_COMMON_EXAM",
      cells: [{ grade: 8, subject_code: "TIN", q_type: "mc", bloom: "NB", count: 1 }]
    });
    assert.equal(rBadSub.status, 400, "R28-1a: Chan lech Mon (Toan 8 nhung boc Tin 8)");
    assert.equal(rBadSub.data.error, "SUBJECT_OR_GRADE_MISMATCH", "R28-1a: Tra ma loi SUBJECT_OR_GRADE_MISMATCH");

    const rBadGr = await httpJson(baseUrl, "POST", "/v1/vaults/assemble", adminTok, {
      title: "Thi Toan 8", subject_code: "TOAN", grade: 8, exam_kind: "SCHOOL_COMMON_EXAM",
      cells: [{ grade: 7, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 }]
    });
    assert.equal(rBadGr.status, 400, "R28-1b: Chan lech Khoi (Toan 8 nhung boc Toan 7)");
    assert.equal(rBadGr.data.error, "SUBJECT_OR_GRADE_MISMATCH", "R28-1b: Tra ma loi SUBJECT_OR_GRADE_MISMATCH");

    // R28-2: Backend cam tuyet doi Kho Ca nhan khi Thi chung toan truong
    const rPersonalBlock = await httpJson(baseUrl, "POST", "/v1/vaults/assemble", adminTok, {
      title: "Thi chung Toan 8", subject_code: "TOAN", grade: 8, exam_kind: "SCHOOL_COMMON_EXAM", source_tier: "PERSONAL",
      cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 }]
    });
    assert.equal(rPersonalBlock.status, 403, "R28-2: Chan Kho Ca nhan trong Thi chung toan truong");
    assert.equal(rPersonalBlock.data.error, "FORBIDDEN_PERSONAL_POOL_IN_SCHOOL_EXAM", "R28-2: Tra ma loi FORBIDDEN_PERSONAL_POOL_IN_SCHOOL_EXAM");

    // R28-3: Loc chinh xac theo Don vi kien thuc trong assembler.js
    const mkBundle = (id, ku) => ({
      meta: { id, grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["Chương I", ku], verified_rev: 1, estimated_sec: 60 },
      content: { stem_html: "Cau " + id, options_json: ["A", "B", "C", "D"] },
      keys: { answer_payload: { correct_index: 0 } }
    });
    const asmKu = assembleMultiShiftVaults({
      bundles: [mkBundle("q1", "Đa thức"), mkBundle("q2", "Đa thức"), mkBundle("q3", "Hằng đẳng thức")],
      cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", knowledge_unit: "Chương I / Đa thức", count: 1 }],
      shiftCount: 1, codesPerShift: 1, includeReserve: true, seed: 42
    });
    assert.equal(asmKu.ok, true, "R28-3a: Boc de dung Don vi kien thuc thanh cong");
    const firstPack = (asmKu.shifts && asmKu.shifts[0]) || (asmKu.packs && asmKu.packs[0]) || asmKu.reserve;
    assert.ok(firstPack && Array.isArray(firstPack.question_ids) && firstPack.question_ids.length > 0, "R28-3b: Tra ve goi de hop le");
    assert.equal(firstPack.question_ids.every(id => id === "q1" || id === "q2"), true, "R28-3b: Chi boc dung cau trong Don vi kien thuc Da thuc");

    // R28-4: Nap nhieu file Word theo ca/du phong & CO LAP VAT LY 100% khoi Ngan hang cau hoi
    const rDw = await httpJson(baseUrl, "POST", "/v1/vaults/assemble-direct-word", adminTok, {
      title: "Thi Ngữ văn 8 - Word cô lập", subject_code: "VAN", grade: 8,
      exam_campaign: { title: "Cuối kì I", date_from: "2026-12-15", date_to: "2026-12-20" },
      scheduled_at: "2026-12-16T07:30",
      shift_groups: [
        { label: "Van8_Ca1.docx", is_reserve: false, items: [{ type: "essay", level: "VD", stem_html: "Phân tích đoạn thơ A" }] },
        { label: "Van8_DuPhong.docx", is_reserve: true, items: [{ type: "essay", level: "VD", stem_html: "Phân tích đoạn thơ B" }] }
      ]
    });
    assert.equal(rDw.status, 201, "R28-4a: Niem phong nhieu file Word (Ca 1 + Du phong) thanh cong");
    const rMeta = await httpJson(baseUrl, "GET", "/v1/qbank/meta?grade=8&subject_code=VAN", adminTok);
    assert.equal(rMeta.status, 200, "R28-4b: Goi /v1/qbank/meta thanh cong");
    assert.equal((rMeta.data.items || []).length, 0, "R28-4c: De Word truc tiep co lap 100%, TUYET DOI KHONG lot vao Ngan hang cau hoi");

    // R28-5: Kiem tra giao dien trungtam-v7.html & dong bo hosting_public
    const ttHtml = readRel("portal/trungtam-v7.html");
    assert.equal(ttHtml.includes('id="vCampFrom"') && ttHtml.includes('id="vCampTo"') && ttHtml.includes('id="vScheduledAt"'), true, "R28-5a: Co Dot thi (Tu ngay-Den ngay) va Lich thi rieng cho tung Khoi x Mon");
    assert.equal(ttHtml.includes('id="vSpecialSubNotice"') && ttHtml.includes('id="btnSrcTabWord"'), true, "R28-5b: Co canh bao mon dac thu Ngu van/Ngoai ngu & Tab Word doc lap");
    assert.equal(ttHtml.includes("tuyệt đối không ghi vào Ngân hàng câu hỏi 3 tầng"), true, "R28-5c: Co nhan co lap 100% de Word, khong co nut day nguoc vao Ngan hang");
    assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R28-5d: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");
    assert.equal(readRel("portal/shared/v90-docx-vault-parser.js"), readRel("hosting_public/portal/shared/v90-docx-vault-parser.js"), "R28-5e: Dong bo byte-to-byte v90-docx-vault-parser.js");

    console.log("R28_VAULT_MATRIX_WORD_GUARD_OK: 5/5 groups PASS (Subject/Grade Lock + School Pool Lock + Knowledge-Unit Matrix + Isolated Multi-Word + Hosting Sync)");
  } finally {
    if (server && typeof server.close === "function") server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});