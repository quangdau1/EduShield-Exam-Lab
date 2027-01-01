// EduShield v9.0 — Round 33: Unified Single-Source Dedup (qbank-dedup.js) for Multi-Word Matrix Mix & Zero False-Positive 400-Pair Guard
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assembleDirectWordMatrixMix } from "../services/cloud-core/src/assembler.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

function mkBundle(id, qType, bloom, stem, opts = []) {
  return {
    meta: { id, grade: 8, subject_code: "TOAN", q_type: qType, taxonomy_tags: { bloom, orig_q_no: 1 }, folder_path: ["Word"], verified_rev: 1, estimated_sec: 60 },
    content: { stem_html: stem, options_json: opts },
    keys: { answer_payload: { correct_index: 0 } }
  };
}

async function main() {
  // R33-1: Chong bao ao 400 cap: 20 cau khac nhau o De 1 (gom ca cau dan khung rong "Chon phat bieu dung:" khac phuong an)
  //        vs 20 cau khac nhau o De 2 -> 0 cap bao ao, tron thanh cong 100%
  const f1 = [];
  const f2 = [];
  const topicsA = ["đa thức một biến", "hằng đẳng thức bình phương", "hình bình hành", "hình thoi", "định lí Thales", "tam giác đồng dạng", "phân thức đại số", "hàm số bậc nhất", "xác suất thực nghiệm", "hình chóp tam giác đều"];
  const topicsB = ["số hữu tỉ", "căn bậc hai số học", "hình chữ nhật", "hình vuông", "đường trung bình", "góc nội tiếp", "phương trình bậc nhất", "hệ số góc đường thẳng", "biểu đồ đoạn thẳng", "hình lăng trụ đứng"];
  for (let i = 0; i < 10; i++) {
    f1.push(mkBundle("a_g_" + i, "mc", "NB", "Chọn phát biểu đúng:", ["Khẳng định về " + topicsA[i], "Sai 1 " + i, "Sai 2 " + i, "Sai 3 " + i]));
    f1.push(mkBundle("a_s_" + i, "mc", "TH", "Câu " + (i + 1) + ": Phân tích đặc điểm cơ bản của " + topicsA[i] + " trong toán học lớp 8", ["A" + i, "B" + i, "C" + i, "D" + i]));
    f2.push(mkBundle("b_g_" + i, "mc", "NB", "Chọn phát biểu đúng:", ["Khẳng định về " + topicsB[i], "Khác 1 " + i, "Khác 2 " + i, "Khác 3 " + i]));
    f2.push(mkBundle("b_s_" + i, "mc", "TH", "Câu " + (i + 1) + ": Trình bày tính chất quan trọng của " + topicsB[i] + " trong chương trình THCS", ["X" + i, "Y" + i, "Z" + i, "W" + i]));
  }
  const resClean = assembleDirectWordMatrixMix({
    fileGroups: [
      { file_index: 0, file_name: "De1.docx", bundles: f1 },
      { file_index: 1, file_name: "De2.docx", bundles: f2 }
    ],
    matrixCells: [
      { file_index: 0, q_type: "mc", bloom: "NB", count: 5 },
      { file_index: 1, q_type: "mc", bloom: "NB", count: 5 },
      { file_index: 0, q_type: "mc", bloom: "TH", count: 5 },
      { file_index: 1, q_type: "mc", bloom: "TH", count: 5 }
    ],
    shiftCount: 1, codesPerShift: 4, seed: 42
  });
  assert.equal(resClean.ok, true, "R33-1a: Tron 2 de 20 cau khac nhau thanh cong, khong bi loi INSUFFICIENT_NON_SIMILAR");
  assert.equal(resClean.similar_pairs_detected, 0, "R33-1b: 0 cap bao ao (cham dut loi no 400 cap)");
  assert.equal(resClean.dedup_engine, "qbank-dedup.js", "R33-1c: Xac nhan dung dung loi qbank-dedup.js");

  // R33-2: Phat hien dung cap cau trung/bien the (khong can cung so thu tu) & cam vao chung 1 ma de
  const dupF1 = [
    mkBundle("d1_var", "mc", "VD", "Câu 1: Giải phương trình bậc nhất một ẩn sau đây để tìm giá trị x: 2x + 3 = 7", ["x = 1", "x = 2", "x = 3", "x = 4"]),
    mkBundle("d1_ok", "mc", "VD", "Câu 2: Tính chu vi một khu vườn hình chữ nhật có chiều dài 12m và chiều rộng 8m", ["20m", "40m", "96m", "48m"])
  ];
  const dupF2 = [
    mkBundle("d2_ok", "mc", "VD", "Câu 1: Một lớp học có 18 học sinh nam và 22 học sinh nữ, tính tỉ số phần trăm học sinh nam", ["40%", "45%", "50%", "55%"]),
    mkBundle("d2_var", "mc", "VD", "Câu 9: Giải phương trình bậc nhất một ẩn sau đây để tìm giá trị x: 5x + 4 = 19", ["x = 1", "x = 2", "x = 3", "x = 4"])
  ];
  const resDup = assembleDirectWordMatrixMix({
    fileGroups: [
      { file_index: 0, file_name: "DeA.docx", bundles: dupF1 },
      { file_index: 1, file_name: "DeB.docx", bundles: dupF2 }
    ],
    matrixCells: [
      { file_index: 0, q_type: "mc", bloom: "VD", count: 1 },
      { file_index: 1, q_type: "mc", bloom: "VD", count: 1 }
    ],
    shiftCount: 1, codesPerShift: 6, seed: 99
  });
  assert.equal(resDup.ok, true, "R33-2a: Tron thanh cong khi con cau doc lap");
  assert.equal(resDup.similar_pairs_detected >= 1, true, "R33-2b: Phat hien dung bien the du khac so thu tu (Cau 1 vs Cau 9)");
  for (const code of resDup.shifts[0].codes) {
    const ids = new Set(code.questions.map(q => q.question_id));
    assert.equal(ids.has("d1_var") && ids.has("d2_var"), false, "R33-2c: KHONG xep 2 bien the vao chung ma de " + code.exam_code);
  }

  // R33-3: Khi thieu cau doc lap -> tra thong bao tieng Viet ro o thieu cau
  const resFail = assembleDirectWordMatrixMix({
    fileGroups: [
      { file_index: 0, file_name: "DeA.docx", bundles: [dupF1[0]] },
      { file_index: 1, file_name: "DeB.docx", bundles: [dupF2[1]] }
    ],
    matrixCells: [
      { file_index: 0, q_type: "mc", bloom: "VD", count: 1 },
      { file_index: 1, q_type: "mc", bloom: "VD", count: 1 }
    ],
    shiftCount: 1, codesPerShift: 1, seed: 1
  });
  assert.equal(resFail.ok, false, "R33-3a: Bao loi khi khong du cau doc lap");
  assert.equal(resFail.error, "INSUFFICIENT_NON_SIMILAR_WORD_QUESTIONS", "R33-3b: Dung ma loi");
  assert.equal(typeof resFail.message === "string" && resFail.message.includes("DeB.docx"), true, "R33-3c: Co thong bao tieng Viet chi ro tep thieu cau");

  // R33-4: Xac nhan Single Source of Truth tren trungtam-v7.html & dong bo hosting_public
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes('import("./shared/qbank-dedup.js")'), true, "R33-4a: Frontend nap truc tiep ./shared/qbank-dedup.js");
  assert.equal(ttHtml.includes('id="vWordSimDetails"'), true, "R33-4b: Co danh sach xem chi tiet cac cap cau trung/bien the");
  assert.equal(ttHtml.includes('id="vWordLinkSameOrder"'), false, "R33-4c: Da go o tich doan mo cung so thu tu");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R33-4d: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R33_WORD_QBANK_DEDUP_SSOT_OK: 4/4 groups PASS (Single-Source qbank-dedup.js + Zero 400-Pair False Positives + Clear Vietnamese Errors + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
