// EduShield v9.0 — Round 29: Full 4-Type Matrix, Cognitive Scale Collapse (VDC/PT/ToH/DG/ST -> VD) & Multi-Word Similarity Guard
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import {
  assembleMultiShiftVaults,
  assembleDirectWordMatrixMix,
  normalizeBloomTag,
  calcStemSimilarity,
  stripLeadingQuestionPrefix
} from "../services/cloud-core/src/assembler.js";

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
  // R29-1: Quy doi thang nhan thuc (VDC, PT, ToH, DG/ĐG, ST -> VD khi bat collapse)
  for (const tag of ["VDC", "PT", "ToH", "ĐG", "DG", "ST"]) {
    assert.equal(normalizeBloomTag(tag, true), "VD", "R29-1a: Quy doi " + tag + " -> VD");
  }
  assert.equal(normalizeBloomTag("VDC", false), "VDC", "R29-1b: Giu nguyen VDC o che do 4 muc");

  const mkBundle = (id, bloom, stem, origNo = 1) => ({
    meta: { id, grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom, orig_q_no: origNo }, folder_path: ["Chương I", "Đa thức"], verified_rev: 1, estimated_sec: 60 },
    content: { stem_html: stem, options_json: ["A", "B", "C", "D"] },
    keys: { answer_payload: { correct_index: 0 } }
  });

  const asmCollapse = assembleMultiShiftVaults({
    bundles: [mkBundle("q_st", "ST", "Cau sang tao 1"), mkBundle("q_pt", "PT", "Cau phan tich 2")],
    cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "VD", collapse_above_vd: true, count: 1 }],
    shiftCount: 1, codesPerShift: 1, includeReserve: true, seed: 7
  });
  assert.equal(asmCollapse.ok, true, "R29-1c: Ma tran 3 muc boc duoc cau gan the ST/PT vao o VD");

  // R29-2: Loai tru cau tuong tu nhau giua 2 de goc Word trong cung 1 ma de + bo tien to "Cau X:"
  const simScore = calcStemSimilarity("Câu 1: Giải phương trình 2x + 3 = 7", "Câu 1: Giải phương trình 5x - 4 = 11");
  assert.equal(simScore >= 0.75, true, "R29-2a: Phat hien 2 cau thay so tuong tu nhau (" + simScore.toFixed(2) + ")");
  assert.equal(stripLeadingQuestionPrefix("Câu 5: Tìm giá trị lớn nhất của biểu thức"), "Tìm giá trị lớn nhất của biểu thức", "R29-2b: Bo sach tien to Cau X:");

  const f1Bundles = [
    mkBundle("f1_q1", "NB", "Câu 1: Giải phương trình 2x + 3 = 7", 1),
    mkBundle("f1_q2", "NB", "Câu 2: Tính chu vi hình chữ nhật có chiều dài 8 và chiều rộng 4", 2)
  ];
  const f2Bundles = [
    mkBundle("f2_q1", "NB", "Câu 1: Giải phương trình 5x - 4 = 11", 1),
    mkBundle("f2_q2", "NB", "Câu 2: Tìm bậc của đa thức ba biến có hệ số tự do bằng 6", 2)
  ];
  const mixed = assembleDirectWordMatrixMix({
    fileGroups: [
      { file_index: 0, file_name: "De1.docx", bundles: f1Bundles },
      { file_index: 1, file_name: "De2.docx", bundles: f2Bundles }
    ],
    matrixCells: [
      { file_index: 0, q_type: "mc", bloom: "NB", count: 1 },
      { file_index: 1, q_type: "mc", bloom: "NB", count: 1 }
    ],
    shiftCount: 1, codesPerShift: 4, includeReserve: false,
    similarityThreshold: 0.75, linkSameOrderAcrossFiles: true, seed: 123
  });
  assert.equal(mixed.ok, true, "R29-2c: Tron 2 de goc Word theo ma tran thanh cong");
  assert.equal(mixed.similar_pairs_detected >= 1, true, "R29-2d: Phat hien cap cau tuong tu");
  for (const code of mixed.shifts[0].codes) {
    const ids = new Set(code.questions.map(q => q.question_id));
    assert.equal(ids.has("f1_q1") && ids.has("f2_q1"), false, "R29-2e: KHONG bao gio xep 2 cau tuong tu vao cung ma de " + code.exam_code);
    assert.equal(ids.has("f1_q2") && ids.has("f2_q2"), false, "R29-2f: KHONG xep 2 cau cung so thu tu vao cung ma de khi bat linkSameOrderAcrossFiles");
    code.questions.forEach((q, idx) => {
      assert.equal(q.order, idx + 1, "R29-2g: Danh lai thu tu sach 1..N");
      assert.equal(/^Câu\s*\d+/i.test(q.stem_html), false, "R29-2h: Bo sach tien to Cau X cu khoi de tron moi");
    });
  }

  // R29-3: HTTP E2E /v1/vaults/assemble-direct-word voi word_matrix_mix & co lap 100% khoi Ngan hang
  const jwtSecret = "r29-test-secret";
  const created = await createCloudCoreServer({ jwtSecret });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(res => server.listen(0, "127.0.0.1", res));
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  const adminTok = signJwt({ uid: "u_admin_r29", school_id: "sch_r29", role: "school_admin", scopes: ["school_exam_admin", "dept_lead"] }, jwtSecret);
  try {
    const rMix = await httpJson(baseUrl, "POST", "/v1/vaults/assemble-direct-word", adminTok, {
      title: "Thi Toan 8 - Tron 2 de Word", subject_code: "TOAN", grade: 8, codes_per_shift: 2,
      word_matrix_mix: {
        file_groups: [
          { file_index: 0, file_name: "DeGoc1.docx", items: [
            { type: "mc", level: "PT", orig_q_no: 1, stem_html: "Câu 1: Giải phương trình 2x + 3 = 7", options: ["1", "2", "3", "4"], correct_index: 1 },
            { type: "mc", level: "ST", orig_q_no: 2, stem_html: "Câu 2: Tính diện tích tam giác đều cạnh 4", options: ["4", "8", "12", "16"], correct_index: 0 }
          ]},
          { file_index: 1, file_name: "DeGoc2.docx", items: [
            { type: "mc", level: "VDC", orig_q_no: 1, stem_html: "Câu 1: Giải phương trình 5x - 4 = 11", options: ["1", "2", "3", "4"], correct_index: 2 },
            { type: "mc", level: "DG", orig_q_no: 2, stem_html: "Câu 2: Tìm ước chung lớn nhất của 18 và 24", options: ["2", "3", "6", "12"], correct_index: 2 }
          ]}
        ],
        matrix_cells: [
          { file_index: 0, q_type: "mc", bloom: "VD", count: 1 },
          { file_index: 1, q_type: "mc", bloom: "VD", count: 1 }
        ],
        collapse_above_vd: true, similarity_threshold: 0.75, link_same_order_across_files: true
      }
    });
    assert.equal(rMix.status, 201, "R29-3a: API /v1/vaults/assemble-direct-word (word_matrix_mix) thanh cong 201");
    const rMeta = await httpJson(baseUrl, "GET", "/v1/qbank/meta?grade=8&subject_code=TOAN", adminTok);
    assert.equal((rMeta.data.items || []).length, 0, "R29-3b: 0 cau hoi Word lot vao Ngan hang 3 tang");
  } finally {
    if (server && typeof server.close === "function") server.close();
  }

  // R29-4: Kiem tra giao dien trungtam-v7.html & dong bo hosting_public
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('id="vKuTreeBox"') && ttHtml.includes('id="vBloomScaleMode"'), true, "R29-4a: Co Cay thu muc Don vi kien thuc & Cong tac thang nhan thuc");
  assert.equal(ttHtml.includes("Nhiều lựa chọn") && ttHtml.includes("Đúng – Sai") && ttHtml.includes("Điền đáp án") && ttHtml.includes("Tự luận"), true, "R29-4b: Hien dong thoi 4 loai cau hoi");
  assert.equal(ttHtml.includes('value="multi_matrix_mix"') && ttHtml.includes('id="vWordLinkSameOrder"'), true, "R29-4c: Co che do Tron Ma tran da file Word & Loc cau tuong tu");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R29-4d: Dong bo hosting_public/portal/trungtam-v7.html");
  assert.equal(readRel("portal/shared/v90-docx-vault-parser.js"), readRel("hosting_public/portal/shared/v90-docx-vault-parser.js"), "R29-4e: Dong bo hosting_public/portal/shared/v90-docx-vault-parser.js");

  console.log("R29_FULL_MATRIX_WORD_MIX_OK: 4/4 groups PASS (4-Type Full Matrix + Bloom Collapse + Treeview + Multi-Word Similarity Guard + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
