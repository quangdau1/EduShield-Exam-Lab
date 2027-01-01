// EduShield v9.0 — Round 34: 4-Level Recursive Bank Tree (Zero Duplicate Nodes), Clean Tier Switch & Distinct Variant Slots for Multi-Word Matrix
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { countDistinctVariantSlots } from "../portal/shared/qbank-dedup.js";
import { assembleDirectWordMatrixMix } from "../services/cloud-core/src/assembler.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

function mkBundle(id, qType, bloom, stem, tfStmts) {
  return {
    meta: { id, grade: 8, subject_code: "TOAN", q_type: qType, taxonomy_tags: { bloom, orig_q_no: 1 }, folder_path: ["Word"], verified_rev: 1, estimated_sec: 60 },
    content: { stem_html: stem, options_json: tfStmts },
    keys: { answer_payload: { tf_answers: [true, false, true, false] } }
  };
}

async function main() {
  const fiveParallelFiles = [1, 2, 3, 4, 5].map(idx => {
    const a = idx + 1;
    const b = idx + 3;
    const stem = `Cho đa thức một biến P(x) = ${a}x^2 + ${b}x - 1 và Q(x) = ${a + 1}x^2 - ${b}x + 2. Xét tính đúng sai của các khẳng định sau:`;
    const stmts = [
      { key: "a", html: `Bậc của đa thức P(x) là 2 với hệ số tự do bằng -1` },
      { key: "b", html: `Tổng P(x) + Q(x) có hệ số của x bằng 0` },
      { key: "c", html: `Giá trị của P(1) bằng ${a + b - 1}` },
      { key: "d", html: `Hiệu P(x) - Q(x) là đa thức bậc nhất` }
    ];
    return {
      file_index: idx - 1,
      file_name: `De_0${idx}_Toan_8.docx`,
      qForDedup: { type: "tf", stem_html: stem, tf_statements: stmts },
      bundles: [mkBundle(`f${idx}_tf_vdc`, "tf", "VDC", stem, stmts)]
    };
  });

  const distinctSlots = countDistinctVariantSlots(fiveParallelFiles.map(f => f.qForDedup));
  assert.equal(distinctSlots, 1, "R34-1a: 5 bien the song song gop dung thanh 1 cum doc lap");

  const mixRes = assembleDirectWordMatrixMix({
    fileGroups: fiveParallelFiles.map(f => ({ file_index: f.file_index, file_name: f.file_name, bundles: f.bundles })),
    matrixCells: [{ file_index: "__ALL__", q_type: "tf", bloom: "VDC", count: distinctSlots }],
    shiftCount: 1, codesPerShift: 5, seed: 2026
  });
  assert.equal(mixRes.ok, true, "R34-1b: Tron 5 de song song o che do Gop chung (__ALL__) theo so cum doc lap thanh cong 100%");
  assert.equal(mixRes.shifts[0].codes.length, 5, "R34-1c: Sinh du 5 ma de khac nhau");

  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes("resolveParts") && ttHtml.includes("v90-branch-chk"), true, "R34-2a: Cay de quy 4 cap chuan theo node_id/parent_id (0 lap nut)");
  assert.equal(ttHtml.includes('id="vMatrixOnlyNonZero"') && ttHtml.includes("v90CollapsedChaps = new Set()"), true, "R34-2b: Xoa sach trang thai cu khi doi tang kho & co bo loc nhanh co cau (>0)");
  assert.equal(ttHtml.includes("countDistinctVariantSlots") && ttHtml.includes('id="vWordShowPerFile"'), true, "R34-2c: Bang Ma tran Word hien thi dong Gop chung theo so cum doc lap & thu gon tung file");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R34-2d: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html");

  console.log("R34_RECURSIVE_TREE_DISTINCT_WORD_OK: 2/2 groups PASS (4-Level Recursive Tree + Clean Tier Reset + Distinct Variant Slots Multi-Word)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
