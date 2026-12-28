// EduShield v8.8 — Bo Kich ban Kiem thu Tu dong Da vong cho Ngan hang 3 Tang (6 Vong + Live Probe)
// Cach chay:
//   node tests/stage_v88_qbank_multiround_suite.mjs            (Chay du 6 vong)
//   node tests/stage_v88_qbank_multiround_suite.mjs --round=3  (Chi chay Vong 3)
//   node tests/stage_v88_qbank_multiround_suite.mjs --live     (Chay du 6 vong + kiem chung song Production)

import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import {
  buildQuestionSimProfile,
  areVariantSiblings,
  clusterVariantGroups,
  countDistinctVariantSlots,
  pickDistinctVariantQuestions,
  scanExistingDuplicates
} from "../portal/shared/qbank-dedup.js";
import { parseStructuredRubricFromHdg } from "../portal/shared/rubric-parser.js";
import { runRound7RealPgAndBrowser } from "./stage_v88_qbank_round7_pg_browser.mjs";
import { runRound8UnusedFlows } from "./stage_v88_qbank_round8_unused_flows.mjs";
import { runRound9CouncilV7 } from "./stage_v88_qbank_round9_council_v7.mjs";
import { runRound10ExamLoop } from "./stage_v88_qbank_round10_exam_loop.mjs";
import { runRound11Quantri } from "./stage_v88_qbank_round11_quantri.mjs";

const ARGS = process.argv.slice(2);
const ONLY_ROUND = Number((ARGS.find(a => a.startsWith("--round=")) || "").split("=")[1] || 0);
const RUN_LIVE = ARGS.includes("--live");
const FAST_MODE = ARGS.includes("--fast");

const SECRET = "edushield-v88-multiround-secret";
const SCHOOL_A = "11111111-1111-4111-8111-111111111111";
const SCHOOL_B = "22222222-2222-4222-8222-222222222222";

const stats = [];
let totalPass = 0;
let totalFail = 0;

function makeTok(claims) {
  return signJwt({ academic_year_id: "2026-2027", school_id: SCHOOL_A, ...claims }, SECRET, 3600);
}

async function startIsolatedEnv() {
  const store = new MemoryRlsStore();
  const server = createCloudCoreServer({ store, jwtSecret: SECRET });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;

  async function req(method, p, token, body = null) {
    const r = await fetch(base + p, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {})
      },
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  }

  return { store, server, base, req, close: () => server.close() };
}

async function runRound(roundNo, title, fn) {
  if (ONLY_ROUND && ONLY_ROUND !== roundNo) return;
  const t0 = performance.now();
  let pass = 0;
  let fail = 0;
  console.log(`\n==================== VONG ${roundNo}: ${title} ====================`);
  const check = (name, cond, detail = "") => {
    if (cond) {
      pass++;
      totalPass++;
      console.log(`  [PASS] R${roundNo}-${pass + fail}: ${name}`);
    } else {
      fail++;
      totalFail++;
      console.error(`  [FAIL] R${roundNo}-${pass + fail}: ${name}${detail ? " -> " + detail : ""}`);
    }
  };
  try {
    await fn(check);
  } catch (e) {
    fail++;
    totalFail++;
    console.error(`  [CRASH] Vong ${roundNo} nem ngoai le: ${e?.stack || e?.message || e}`);
  }
  const ms = Math.round(performance.now() - t0);
  stats.push({ roundNo, title, pass, fail, ms });
  console.log(`--- Tong ket Vong ${roundNo}: ${pass} PASS / ${fail} FAIL (${ms}ms) ---`);
}

// ============================================================================
// VONG 1: DAU VAO, CHUAN HOA, BOC RUBRIC & CHONG TRUNG NGU NGHIA
// ============================================================================
await runRound(1, "DAU VAO, CHUAN HOA, ZERO-ANSWER-LEAK & CHONG TRUNG NGU NGHIA", async (check) => {
  const { parseRawText, splitZeroAnswerLeak, checkShortAnswer } = await import("../portal/shared/docx-parser.js");
  const { normalizeQuestions, recomputeQuestionHealth } = await import("../portal/shared/exam-normalizer.js");

  const rawText = [
    "Câu 1 [NB]: Nghiệm của phương trình $2x - 6 = 0$ là:",
    "A. x = 1   B. x = 2   C. x = 3   D. x = 4",
    "[HDG] Ta có $2x = 6 \\Rightarrow x = 3$. Chọn C.",
    "",
    "Câu 2. [TH] Xét các khẳng định sau về tam giác đều:",
    "a) Ba cạnh bằng nhau.",
    "b) Mỗi góc bằng $90^\\circ$.",
    "c) Có ba trục đối xứng.",
    "d) Tổng ba góc bằng $360^\\circ$.",
    "[HDG] a) Đúng; b) Sai; c) Đúng; d) Sai.",
    "",
    "Câu 3 [VD]: Tính giá trị của $3^2 + 4^2$: [[25]]",
    "",
    "Câu 4 [VDC] [TL]: Giải thích vì sao thuật toán tìm kiếm nhị phân nhanh hơn tìm kiếm tuần tự.",
    "[HDG] - Nêu đúng điều kiện danh sách đã sắp xếp (0,25 điểm)",
    "- Giải thích cơ chế chia đôi không gian tìm kiếm $O(\\log n)$ (0,5 điểm)",
    "- So sánh với tìm kiếm tuần tự $O(n)$ (0,25 điểm)"
  ].join("\n");

  const parsed = await parseRawText(rawText, "De_KiemThu_V1.txt", "auto");
  const qs = Array.isArray(parsed?.questions) ? parsed.questions : [];
  check(
    "Phan tich van ban tho nhan dien du 4 loai cau (MC, TF, Short, Essay)",
    qs.length === 4 && qs[0].type === "mc" && qs[1].type === "tf" && qs[2].type === "short" && qs[3].type === "essay",
    JSON.stringify(qs.map(q => ({ t: q.type, lv: q.level, errs: q.errors })))
  );

  const normRes = normalizeQuestions(qs, { fallbackLevel: "auto", extraAnswerText: "" });
  normRes.questions.forEach(recomputeQuestionHealth);
  const mc0 = normRes.questions[0];
  const tf1 = normRes.questions[1];
  const sh2 = normRes.questions[2];
  check(
    "Chuan hoa tach lua chon dinh dong A/B/C/D & tu rut dap an tu [HDG] (0 loi cau truc)",
    mc0.options?.length === 4 && mc0.correct_index === 2 &&
    Array.isArray(tf1.tf_answers) && tf1.tf_answers[0] === true && tf1.tf_answers[1] === false &&
    checkShortAnswer("25", sh2.short_answer) === true &&
    normRes.questions.every(q => (q.errors || []).length === 0),
    JSON.stringify({ mcOpts: mc0.options?.length, mcAns: mc0.correct_index, tfAns: tf1.tf_answers, shAns: sh2.short_answer })
  );

  const { cleanQuestions, answerKeys } = splitZeroAnswerLeak(normRes.questions);
  const cleanDump = JSON.stringify(cleanQuestions);
  check(
    "splitZeroAnswerLeak tach sach 100% dap an khoi de phat hoc sinh",
    cleanQuestions.length === 4 && !cleanDump.includes('"correct_index"') && !cleanDump.includes('"tf_answers"') && !cleanDump.includes('"is_true"') && Object.keys(answerKeys || {}).length >= 3
  );

  const rubric = parseStructuredRubricFromHdg(normRes.questions[3].hdg || "", 1.0);
  check(
    "parseStructuredRubricFromHdg boc duoc bieu diem tu luan tu [HDG]",
    Boolean(rubric) && (Array.isArray(rubric.criteria) ? rubric.criteria.length >= 2 : Array.isArray(rubric.items) ? rubric.items.length >= 2 : Object.keys(rubric).length > 0),
    JSON.stringify(rubric).slice(0, 140)
  );

  const varPool = [
    { id: "v1", type: "mc", stem_html: "Giải phương trình $2x - 4 = 0$ tìm giá trị của $x$.", options: ["1", "2", "3", "4"] },
    { id: "v2", type: "mc", stem_html: "Giải phương trình $5x - 15 = 0$ tìm giá trị của $x$.", options: ["2", "3", "4", "5"] },
    { id: "v3", type: "mc", stem_html: "Tổng các góc trong một tứ giác lồi bằng bao nhiêu độ?", options: ["180", "270", "360", "540"] }
  ];
  const p1 = buildQuestionSimProfile(varPool[0]);
  const p2 = buildQuestionSimProfile(varPool[1]);
  const p3 = buildQuestionSimProfile(varPool[2]);
  const slots = countDistinctVariantSlots(varPool);
  const { picked: picked2, profiles: pickedProfs } = pickDistinctVariantQuestions(varPool, 2, []);
  const dupScan = await scanExistingDuplicates([
    ...varPool,
    { id: "v4_dup", type: "mc", stem_html: "Giải phương trình $2x - 4 = 0$ tìm giá trị của $x$.", options: ["1", "2", "3", "4"] }
  ]);
  const clusters = clusterVariantGroups(varPool);
  check(
    "qbank-dedup nhan dien ho bien the (doi so), quet dung 1 cum trung & khong boc chung 2 cau anh em vao 1 de",
    areVariantSiblings(p1, p2) === true && areVariantSiblings(p1, p3) === false &&
    slots === 2 && picked2.length === 2 && pickedProfs.length === 2 && picked2.some(x => x.id === "v3") &&
    Array.isArray(dupScan) && dupScan.length === 1 && dupScan[0].items.length === 2 &&
    Array.isArray(clusters) && clusters.some(c => c.members.length === 2),
    JSON.stringify({ sib12: areVariantSiblings(p1, p2), sib13: areVariantSiblings(p1, p3), slots, picked: picked2.map(x => x.id), dupLen: dupScan.length })
  );
});

// ============================================================================
// VONG 2: CAY THU MUC 4 CAP RLS & QUAN TRI TO CHUYEN MON
// ============================================================================
await runRound(2, "CAY THU MUC 4 CAP RLS & KHOA QUYEN TO TRUONG / ADMIN", async (check) => {
  const env = await startIsolatedEnv();
  try {
    const tAdminA = makeTok({ uid: "adm_a", name: "Admin A", scopes: ["school_admin", "exam_board"] });
    const tLeadA = makeTok({ uid: "lead_toan", name: "To truong Toan", scopes: ["examiner", "dept_lead"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tGvA = makeTok({ uid: "gv_toan", name: "GV Toan", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tAdminB = makeTok({ uid: "adm_b", name: "Admin B", school_id: SCHOOL_B, scopes: ["school_admin", "exam_board"] });

    await env.req("POST", "/v1/qbank/groups/members", tAdminA, {
      subject_group: "TOAN",
      members: [
        { user_uid: "lead_toan", display_name: "To truong Toan", role_in_group: "lead", is_active: true },
        { user_uid: "gv_toan", display_name: "GV Toan", role_in_group: "member", is_active: true }
      ]
    });

    const c1 = await env.req("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, title: "Chương 1. Đa thức", sort_order: 1 });
    const c2 = await env.req("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, parent_id: c1.data.node.node_id, title: "Bài 1. Đơn thức", sort_order: 1 });
    const c3 = await env.req("POST", "/v1/qbank/tree", tAdminA, { subject_group: "TOAN", grade: 8, parent_id: c2.data.node.node_id, title: "Mục 1. Bậc đơn thức", sort_order: 1 });
    const c4 = await env.req("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, parent_id: c3.data.node.node_id, title: "Dạng 1. Thu gọn", sort_order: 1 });
    const c5 = await env.req("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, parent_id: c4.data.node.node_id, title: "Cấp 5 cấm" });
    check(
      "Tao du 4 cap cay (depth 1..4) va chan cap 5 (400 MAX_TREE_DEPTH_4_EXCEEDED)",
      c1.status === 200 && c4.data.node?.depth === 4 && c5.status === 400 && c5.data.error === "MAX_TREE_DEPTH_4_EXCEEDED"
    );

    const renameOk = await env.req("POST", "/v1/qbank/tree", tLeadA, {
      node_id: c2.data.node.node_id, subject_group: "TOAN", grade: 8, parent_id: c1.data.node.node_id, title: "Bài 1. Đơn thức (Chuẩn 2026)"
    });
    const gvCreate = await env.req("POST", "/v1/qbank/tree", tGvA, { subject_group: "TOAN", grade: 8, title: "GV tu tao" });
    const gvDel = await env.req("DELETE", `/v1/qbank/tree/${c4.data.node.node_id}`, tGvA);
    const gvRead = await env.req("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tGvA);
    check(
      "To truong doi ten nhanh OK; GV thuong chi doc (can_manage_tree=false), bi chan 403 khi them/xoa",
      renameOk.status === 200 && renameOk.data.node.title.includes("Chuẩn 2026") &&
      gvCreate.status === 403 && gvDel.status === 403 && gvRead.data.can_manage_tree === false && gvRead.data.count === 4
    );

    const schoolBTree = await env.req("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tAdminB);
    const schoolBDel = await env.req("DELETE", `/v1/qbank/tree/${c1.data.node.node_id}`, tAdminB);
    check(
      "Cach ly da truong RLS tren qbank_tree_nodes (Truong B thay 0 nhanh va khong xoa duoc nhanh Truong A)",
      schoolBTree.status === 200 && schoolBTree.data.count === 0 && schoolBDel.status === 404
    );

    // Kiem tra rang buoc gan nhanh chuan & bulk-folder
    const imp = await env.req("POST", "/v1/qbank/personal/import", tGvA, {
      subject_group: "TOAN", grade: 8,
      items: [
        { type: "mc", level: "NB", stem_html: "Đơn thức nào sau đây là đơn thức thu gọn?", options: ["2xy", "2x.x", "x+y", "1/x"], correct_index: 0 },
        { type: "mc", level: "TH", stem_html: "Hệ số của đơn thức $-7x^2y$ là?", options: ["-7", "7", "2", "3"], correct_index: 0 }
      ]
    });
    const qIds = imp.data.items.map(x => x.question_id);
    const shareBlocked = await env.req("POST", `/v1/qbank/tier/questions/${qIds[0]}/share`, tGvA, {});
    const bulkMove = await env.req("POST", "/v1/qbank/tier/questions/bulk-folder", tGvA, {
      question_ids: qIds,
      folder_path: ["Chương 1. Đa thức", "Bài 1. Đơn thức (Chuẩn 2026)"]
    });
    const shareOk = await env.req("POST", `/v1/qbank/tier/questions/${qIds[0]}/share`, tGvA, {});
    check(
      "Chan day T1->T2 khi chua gan nhanh chuan (400); bulk-folder gan nhanh hang loat xong day thanh cong",
      shareBlocked.status === 400 && shareBlocked.data.error === "MUST_ASSIGN_STANDARD_FOLDER" &&
      bulkMove.status === 200 && bulkMove.data.updated_count === 2 && shareOk.status === 200
    );

    const cascadeDel = await env.req("DELETE", `/v1/qbank/tree/${c2.data.node.node_id}`, tLeadA);
    const afterDel = await env.req("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tLeadA);
    check(
      "Xoa nhanh cha tu dong don sach nhanh con (c2 + c3 + c4 = 3 node, con lai 1 node goc)",
      cascadeDel.status === 200 && cascadeDel.data.deleted_ids.length === 3 && afterDel.data.count === 1
    );
  } finally {
    env.close();
  }
});

// ============================================================================
// VONG 3: MAY TRANG THAI ZERO-COPY 3 TANG & DONG THUAN 100%
// ============================================================================
await runRound(3, "MAY TRANG THAI ZERO-COPY (T1 ^ T2 ^ T3 = RONG) & DONG THUAN 100%", async (check) => {
  const env = await startIsolatedEnv();
  try {
    const tAdmin = makeTok({ uid: "adm", name: "Admin", scopes: ["school_admin", "exam_board"] });
    const tLead = makeTok({ uid: "lead1", name: "Co Lan", scopes: ["examiner", "dept_lead"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tMem = makeTok({ uid: "gv2", name: "Thay Minh", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tSolo = makeTok({ uid: "gv_am", name: "Co Nhac", scopes: ["examiner"], subject_groups: ["AM_NHAC"], teaching_scopes: ["AM_NHAC:8"] });

    await env.req("POST", "/v1/qbank/groups/members", tAdmin, {
      subject_group: "TOAN",
      members: [
        { user_uid: "lead1", display_name: "Co Lan", role_in_group: "lead", is_active: true },
        { user_uid: "gv2", display_name: "Thay Minh", role_in_group: "member", is_active: true },
        { user_uid: "gv_leave", display_name: "Co Nghi Thai San", role_in_group: "member", is_active: false }
      ]
    });
    await env.req("POST", "/v1/qbank/groups/members", tAdmin, {
      subject_group: "AM_NHAC",
      members: [{ user_uid: "gv_am", display_name: "Co Nhac", role_in_group: "lead", is_active: true }]
    });

    // Nhap du 4 loai cau + 1 cau trung lap ngay trong goi
    const imp = await env.req("POST", "/v1/qbank/personal/import", tMem, {
      subject_group: "TOAN", grade: 8, folder_path: ["Chương 1", "Bài 1"],
      items: [
        { type: "mc", level: "NB", stem_html: "Giá trị $x$ thỏa $3x = 12$ là?", options: ["2", "3", "4", "6"], correct_index: 2 },
        { type: "mc", level: "NB", stem_html: "  Giá trị $x$   thỏa $3x = 12$ là? ", options: ["2", "3", "4", "6"], correct_index: 2 },
        { type: "tf", level: "TH", stem_html: "Xét tính đúng sai về hình vuông:", tf_statements: [{ key: "a", html: "4 cạnh bằng nhau", is_true: true }, { key: "b", html: "4 góc tù", is_true: false }, { key: "c", html: "2 đường chéo vuông góc", is_true: true }, { key: "d", html: "Không phải hình thoi", is_true: false }] },
        { type: "short", level: "VD", stem_html: "Tính $15 \\times 4$:", short_answer: "60" },
        { type: "essay", level: "VDC", stem_html: "Chứng minh $n^2 + n$ luôn chia hết cho 2.", hdg_html: "Phân tích $n(n+1)$ (0,5 điểm)\nTích 2 số nguyên liên tiếp chia hết cho 2 (0,5 điểm)" }
      ]
    });
    check(
      "Nhap 4 loai cau (MC/TF/Short/Essay) vao T1: tao 4, tu bo qua 1 trung content_hash, tu boc rubric Essay",
      imp.status === 201 && imp.data.imported_count === 4 && imp.data.skipped_duplicates === 1 &&
      Boolean(imp.data.items.find(x => x.q_type === "essay")?.structured_rubric),
      JSON.stringify({ imp: imp.data.imported_count, skip: imp.data.skipped_duplicates })
    );

    const qMc = imp.data.items.find(x => x.q_type === "mc").question_id;
    const qShort = imp.data.items.find(x => x.q_type === "short").question_id;

    // Xoa duoc cau o T1 cua chinh minh; chan nguoi khac xoa
    const delOther = await env.req("DELETE", `/v1/qbank/tier/questions/${qShort}`, tLead);
    const delOwn = await env.req("DELETE", `/v1/qbank/tier/questions/${qShort}`, tMem);
    check("T1: chan GV khac xoa (403), tac gia xoa duoc cau PERSONAL cua minh (200)", delOther.status === 403 && delOwn.status === 200);

    // Helper kiem tra phan hoach tuyet doi T1 ^ T2 ^ T3 = rong
    async function locateQuestion(qid) {
      const [r1, r2, r3] = await Promise.all([
        env.req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tMem),
        env.req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tLead),
        env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tLead)
      ]);
      const inT1 = (r1.data.items || []).some(x => x.question_id === qid);
      const inT2 = (r2.data.items || []).some(x => x.question_id === qid);
      const inT3 = (r3.data.items || []).some(x => x.question_id === qid);
      const countWhere = [inT1, inT2, inT3].filter(Boolean).length;
      return { inT1, inT2, inT3, disjointOk: countWhere === 1, summary: r1.data.summary_counts };
    }

    // 1. T1 -> T2
    await env.req("POST", `/v1/qbank/tier/questions/${qMc}/share`, tMem, {});
    const locT2 = await locateQuestion(qMc);
    check("Chuyen T1 -> T2: cau ROI T1, nam duy nhat o T2 (disjointOk=true, summary.group_pending=1)", !locT2.inT1 && locT2.inT2 && !locT2.inT3 && locT2.disjointOk && locT2.summary.group_pending === 1);

    // 2. Reject T2 -> T1 (0 ban sao) -> Sua rev=2 -> Gui lai T2
    const rej = await env.req("POST", `/v1/qbank/tier/questions/${qMc}/reject`, tLead, { reason: "Bo sung dieu kien x thuoc R" });
    const locRej = await locateQuestion(qMc);
    const editT1 = await env.req("PUT", `/v1/qbank/tier/questions/${qMc}`, tMem, {
      stem_html: "Giá trị $x \\in \\mathbb{R}$ thỏa $3x = 12$ là?"
    });
    await env.req("POST", `/v1/qbank/tier/questions/${qMc}/share`, tMem, {});
    check(
      "Reject T2 -> T1 (0 ban sao, giu nguyen question_id) -> tac gia sua rev=2 -> gui lai T2",
      rej.status === 200 && locRej.inT1 && !locRej.inT2 && !locRej.inT3 && editT1.data.state.current_rev === 2
    );

    // 3. Dong thuan 100% active (2/2, bo qua gv_leave inactive) -> len duy nhat T3
    const app = await env.req("POST", `/v1/qbank/tier/questions/${qMc}/approve`, tLead, {});
    const locT3 = await locateQuestion(qMc);
    check(
      "Dong thuan 100% active (2/2) -> cau ROI T2, nam duy nhat o T3 (T1=false, T2=false, T3=true)",
      app.status === 200 && app.data.state.school_published === true && app.data.consensus.required_count === 2 &&
      !locT3.inT1 && !locT3.inT2 && locT3.inT3 && locT3.disjointOk
    );

    // 4. Mon 1 GV duy nhat -> tu dong thuan 1/1 len thang T3
    const impSolo = await env.req("POST", "/v1/qbank/personal/import", tSolo, {
      subject_group: "AM_NHAC", grade: 8,
      items: [{ type: "mc", level: "NB", stem_html: "Nhịp 3/4 có mấy phách trong một ô nhịp?", options: ["2", "3", "4", "6"], correct_index: 1 }]
    });
    const shSolo = await env.req("POST", `/v1/qbank/tier/questions/${impSolo.data.items[0].question_id}/share`, tSolo, {});
    check("Mon 1 GV duy nhat (AM_NHAC): gui Nhom tu dong dat dong thuan 1/1 len thang T3", shSolo.status === 200 && shSolo.data.state.school_published === true);

    // 5. Chan GV khac nap trung cau da o T3
    const dupLead = await env.req("POST", "/v1/qbank/personal/import", tLead, {
      subject_group: "TOAN", grade: 8,
      items: [{ type: "mc", level: "NB", stem_html: "Giá trị $x \\in \\mathbb{R}$ thỏa $3x = 12$ là?", options: ["2", "3", "4", "6"], correct_index: 2 }]
    });
    check("Chan GV khac tao ban sao trung voi cau da nam o T3 (imported=0, skipped=1)", dupLead.data.imported_count === 0 && dupLead.data.skipped_duplicates === 1);

    // 6. clone-variant tu T3 -> sinh cau moi o T1 cung variant_group_id
    const cln = await env.req("POST", `/v1/qbank/tier/questions/${qMc}/clone-variant`, tLead, {
      stem_html: "Giá trị $x \\in \\mathbb{R}$ thỏa $5x = 20$ là?",
      options_json: ["2", "3", "4", "5"],
      answer_payload: { correct_index: 2 }
    });
    check("clone-variant tu T3 tao cau moi o T1 va gan chung variant_group_id", cln.status === 201 && Boolean(cln.data.variant_group_id) && cln.data.question.tier === "PERSONAL");

    // 7. Bao loi T3 -> rut khoi T3 ve T2 (NEEDS_REVISION) -> chi tac gia sua (rev=3) -> duyet lai -> ve T3
    const rep = await env.req("POST", `/v1/qbank/tier/questions/${qMc}/report-error`, tLead, { reason: "Can ghi ro hon" });
    const locErr = await locateQuestion(qMc);
    const editByOther = await env.req("PUT", `/v1/qbank/tier/questions/${qMc}`, tLead, { stem_html: "Hack sua" });
    const editByAuth = await env.req("PUT", `/v1/qbank/tier/questions/${qMc}`, tMem, { stem_html: "Giá trị $x \\in \\mathbb{R}$ thỏa mãn $3x = 12$ là?" });
    const reApp = await env.req("POST", `/v1/qbank/tier/questions/${qMc}/approve`, tLead, {});
    const locFinal = await locateQuestion(qMc);
    check(
      "Bao loi T3 -> dong bang khoi T3 ve T2 -> chan nguoi khac sua (403) -> tac gia sua rev=3 -> duyet lai -> tro ve T3",
      rep.status === 200 && !locErr.inT3 && locErr.inT2 && editByOther.status === 403 &&
      editByAuth.data.state.current_rev === 3 && reApp.data.state.school_published === true &&
      !locFinal.inT1 && !locFinal.inT2 && locFinal.inT3
    );
  } finally {
    env.close();
  }
});

// ============================================================================
// VONG 4: BAO MAT RBAC, KHOA CHEO MON/PHAN MON, CHE DO MU 0 BYTE & DA TRUONG RLS
// ============================================================================
await runRound(4, "BAO MAT RBAC, CHEO MON/PHAN MON, DO PHU 0 BYTE & DA TRUONG RLS", async (check) => {
  const env = await startIsolatedEnv();
  try {
    const tAdminA = makeTok({ uid: "adm_a", name: "BGH A", scopes: ["school_admin", "exam_board"] });
    const tToan8 = makeTok({ uid: "gv_toan", name: "GV Toan 8", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tTin8 = makeTok({ uid: "gv_tin", name: "GV Tin 8", scopes: ["examiner"], subject_groups: ["TIN"], teaching_scopes: ["TIN:8"] });
    const tVatLi = makeTok({ uid: "gv_vl", name: "GV Vat li", scopes: ["examiner"], subject_groups: ["KHTN:VATLI"], teaching_scopes: ["KHTN:VATLI:8"] });
    const tHoa = makeTok({ uid: "gv_hh", name: "GV Hoa", scopes: ["examiner"], subject_groups: ["KHTN:HOAHOC"], teaching_scopes: ["KHTN:HOAHOC:8"] });
    const tSchoolB = makeTok({ uid: "gv_b", name: "GV Truong B", school_id: SCHOOL_B, scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

    // 1 GV/nhom de len thang T3 phuc vu kiem tra bao mat
    await env.req("POST", "/v1/qbank/groups/members", tAdminA, { subject_group: "TOAN", members: [{ user_uid: "gv_toan", is_active: true }] });
    await env.req("POST", "/v1/qbank/groups/members", tAdminA, { subject_group: "KHTN:VATLI", members: [{ user_uid: "gv_vl", is_active: true }] });

    const impToan = await env.req("POST", "/v1/qbank/personal/import", tToan8, {
      subject_group: "TOAN", grade: 8, folder_path: ["Chương 2", "Bài 1"],
      items: [{ type: "mc", level: "NB", stem_html: "BI_MAT_NOI_DUNG_DE_TOAN_8", options: ["BI_MAT_A", "BI_MAT_B", "BI_MAT_C", "BI_MAT_D"], correct_index: 1, hdg_html: "BI_MAT_HDG_TOAN" }]
    });
    const qToanId = impToan.data.items[0].question_id;
    await env.req("POST", `/v1/qbank/tier/questions/${qToanId}/share`, tToan8, {});

    const impVL = await env.req("POST", "/v1/qbank/personal/import", tVatLi, {
      subject_group: "KHTN:VATLI", grade: 8,
      items: [{ type: "mc", level: "NB", stem_html: "Đơn vị lực là gì?", options: ["N", "Pa", "J", "W"], correct_index: 0 }]
    });
    await env.req("POST", `/v1/qbank/tier/questions/${impVL.data.items[0].question_id}/share`, tVatLi, {});

    // Khoa cheo mon & phan mon o T2 va T3
    const tinReadToanT2 = await env.req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tTin8);
    const hoaReadVlT2 = await env.req("GET", "/v1/qbank/tier/group?subject_group=KHTN:VATLI&grade=8", tHoa);
    const toanRead7T3 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=7", tToan8);
    const tinReadToanT3 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tTin8);
    check(
      "Khoa cheo Mon (TOAN vs TIN), Phan mon (VATLI vs HOAHOC) & Khoi day (TOAN:8 vs TOAN:7) deu chan 403",
      tinReadToanT2.status === 403 && hoaReadVlT2.status === 403 && toanRead7T3.status === 403 && tinReadToanT3.status === 403
    );

    // Che do mu 0 byte cho BGH/Admin (coverage + matrix)
    const admDirectT3 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tAdminA);
    const admCov = await env.req("GET", "/v1/qbank/tier/school?mode=coverage&subject_group=TOAN&grade=8", tAdminA);
    const admMat = await env.req("GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8", tAdminA);
    const leakDump = JSON.stringify({ cov: admCov.data, mat: admMat.data });
    check(
      "BGH khong co teaching_scope bi chan 403 o mode=teacher; xem duoc coverage & matrix voi 0 BYTE noi dung de/dap an",
      admDirectT3.status === 403 && admCov.status === 200 && admCov.data.total_count === 1 &&
      admMat.status === 200 && admMat.data.count === 1 &&
      !leakDump.includes("BI_MAT_NOI_DUNG") && !leakDump.includes("BI_MAT_A") && !leakDump.includes("BI_MAT_HDG")
    );

    // Cach ly da truong tuyet doi
    const bT3 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tSchoolB);
    const bClone = await env.req("POST", `/v1/qbank/tier/questions/${qToanId}/clone-variant`, tSchoolB, {});
    const bErr = await env.req("POST", `/v1/qbank/tier/questions/${qToanId}/report-error`, tSchoolB, { reason: "Cross tenant" });
    check(
      "Cach ly da truong (Truong B thay 0 cau Truong A, chan clone/report 404)",
      bT3.status === 200 && bT3.data.count === 0 && bClone.status === 404 && bErr.status === 404
    );

    // Chan thao tac sai trang thai (409)
    const delSealed = await env.req("DELETE", `/v1/qbank/tier/questions/${qToanId}`, tToan8);
    const editSealed = await env.req("PUT", `/v1/qbank/tier/questions/${qToanId}`, tToan8, { stem_html: "Sua chui" });
    const rejSealed = await env.req("POST", `/v1/qbank/tier/questions/${qToanId}/reject`, tToan8, { reason: "Reject T3" });
    check(
      "Chan thao tac sai trang thai tren cau T3 (xoa 409, sua truc tiep 409, reject 409)",
      delSealed.status === 409 && editSealed.status === 409 && rejSealed.status === 409
    );
  } finally {
    env.close();
  }
});

// ============================================================================
// VONG 5: TICH HOP TIEU THU DAU RA (GVBM <-> HOI DONG THI CHUNG) & BAT BIEN LICH SU
// ============================================================================
await runRound(5, "TICH HOP DAU RA (CHONG TRUNG 2 CHIEU, VARIANT LOCK & BAT BIEN LICH SU)", async (check) => {
  const env = await startIsolatedEnv();
  try {
    const tAdmin = makeTok({ uid: "adm", name: "Hoi dong", scopes: ["school_admin", "exam_board"] });
    const tGv1 = makeTok({ uid: "gv1", name: "GV1", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tGv2 = makeTok({ uid: "gv2", name: "GV2", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

    await env.req("POST", "/v1/qbank/groups/members", tAdmin, {
      subject_group: "TOAN",
      members: [{ user_uid: "gv1", is_active: true }, { user_uid: "gv2", is_active: true }]
    });

    // Dua 3 cau len T3 (2 cau cua gv1, 1 cau cua gv2)
    const i1 = await env.req("POST", "/v1/qbank/personal/import", tGv1, {
      subject_group: "TOAN", grade: 8, folder_path: ["C1", "B1"],
      items: [
        { type: "mc", level: "NB", stem_html: "Câu gốc rev1 — Tính $2+2$?", options: ["3", "4", "5", "6"], correct_index: 1 },
        { type: "mc", level: "NB", stem_html: "Câu độc lập số 2 — Tính $10-3$?", options: ["6", "7", "8", "9"], correct_index: 1 }
      ]
    });
    const i2 = await env.req("POST", "/v1/qbank/personal/import", tGv2, {
      subject_group: "TOAN", grade: 8, folder_path: ["C1", "B1"],
      items: [{ type: "mc", level: "NB", stem_html: "Câu của GV2 — Hình bình hành có mấy cặp cạnh song song?", options: ["1", "2", "3", "4"], correct_index: 1 }]
    });
    const q1 = i1.data.items[0].question_id;
    const q2 = i1.data.items[1].question_id;
    const q3 = i2.data.items[0].question_id;

    for (const [qid, ownerTok, peerTok] of [[q1, tGv1, tGv2], [q2, tGv1, tGv2], [q3, tGv2, tGv1]]) {
      await env.req("POST", `/v1/qbank/tier/questions/${qid}/share`, ownerTok, {});
      await env.req("POST", `/v1/qbank/tier/questions/${qid}/approve`, peerTok, {});
    }

    // 1. Loc mine_only=1 o T3
    const mine1 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&mine_only=1", tGv1);
    const mine2 = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&mine_only=1", tGv2);
    check("Loc mine_only=1 o T3 tra dung cau tac gia soan (GV1=2, GV2=1)", mine1.data.count === 2 && mine2.data.count === 1);

    // 2. Chieu 1: GVBM dung q1, q2 cho lop 8A -> Hoi dong bat exclude_used_in_class_exams chi con q3
    const recClass = await env.req("POST", "/v1/qbank/usage/record", tGv1, {
      exam_kind: "CLASS_EXAM", class_id: "8A", subject_group: "TOAN", grade: 8, question_ids: [q1, q2], session_id: "KT_8A"
    });
    const t3For8A = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&exclude_class_id=8A", tGv1);
    const t3For8C = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&exclude_class_id=8C", tGv1);
    const matForBoard = await env.req("GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8&exclude_used_in=CLASS_EXAM", tAdmin);
    check(
      "Chong trung theo tung lop (8A an 2 cau -> con 1; 8C van con 3) & Hoi dong loai cau da kiem tra lop (con 1)",
      recClass.status === 201 && t3For8A.data.count === 1 && t3For8C.data.count === 3 && matForBoard.data.count === 1 && matForBoard.data.items[0].question_id === q3
    );

    // 3. Chieu 2: Hoi dong niem phong de thi chung (boc q3) -> GVBM an q3 khi exclude_used_in=SCHOOL_COMMON_EXAM
    const asmCommon = await env.req("POST", "/v1/vaults/assemble", tAdmin, {
      title: "Thi chung GK1 Toan 8",
      exam_kind: "SCHOOL_COMMON_EXAM",
      source_tier: "SCHOOL",
      exclude_used_in_class_exams: true,
      visibility_mode: "BLIND_SEALED",
      shift_count: 1, codes_per_shift: 1, include_reserve: false,
      cells: [{ subject_code: "TOAN", grade: 8, q_type: "mc", bloom: "NB", count: 1 }]
    });
    const t3NoCommon = await env.req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&exclude_used_in=SCHOOL_COMMON_EXAM", tGv1);
    check(
      "Chieu 2: Thi chung ghi SCHOOL_COMMON_EXAM -> GVBM loai cau da thi chung (con 2 cau, an q3)",
      (asmCommon.status === 200 || asmCommon.status === 201) && t3NoCommon.data.count === 2 && !t3NoCommon.data.items.some(x => x.question_id === q3),
      JSON.stringify({ asmSt: asmCommon.status, left: t3NoCommon.data.count })
    );

    // 4. Bat bien lich su: Lap de lop voi q1 (rev=1), sau do bao loi & sua q1 -> rev=2 -> de cu giu nguyen rev=1
    const asmClass = await env.req("POST", "/v1/vaults/assemble", tGv1, {
      title: "KT 15p Lop 8C",
      exam_kind: "CLASS_EXAM",
      source_tier: "SCHOOL",
      class_id: "8C",
      visibility_mode: "OPEN_PREVIEW",
      shift_count: 1, codes_per_shift: 1, include_reserve: false,
      cells: [{ subject_code: "TOAN", grade: 8, q_type: "mc", bloom: "NB", count: 3 }]
    });
    const vid = asmClass.data.vault_id || asmClass.data.vault?.vault_id;
    const prevBefore = await env.req("GET", `/v1/vaults/${vid}/preview?shift_no=1`, tGv1);
    await env.req("POST", `/v1/qbank/tier/questions/${q1}/report-error`, tGv2, { reason: "Cap nhat noi dung sau thi" });
    await env.req("PUT", `/v1/qbank/tier/questions/${q1}`, tGv1, { stem_html: "Câu ĐÃ SỬA rev2 — Tính $2+2$?" });
    await env.req("POST", `/v1/qbank/tier/questions/${q1}/approve`, tGv2, {});
    const prevAfter = await env.req("GET", `/v1/vaults/${vid}/preview?shift_no=1`, tGv1);
    const snapDump = JSON.stringify(prevAfter.data);
    check(
      "Bat bien lich su: sua cau T3 len rev=2 KHONG lam thay doi ban chup de da dong goi o rev=1",
      prevBefore.status === 200 && prevAfter.status === 200 && snapDump.includes("Câu gốc rev1") && !snapDump.includes("Câu ĐÃ SỬA rev2")
    );

    // 5. Chong boc trung ho bien the (variant_group_id) trong assembler
    const cln = await env.req("POST", `/v1/qbank/tier/questions/${q1}/clone-variant`, tGv2, {
      stem_html: "Biến thể anh em của q1 — Tính $3+3$?",
      options_json: ["4", "5", "6", "7"],
      answer_payload: { correct_index: 2 },
      folder_path: ["C9", "B9"]
    });
    const q1Var = cln.data.question.question_id;
    // Chuyen q1 sang cung folder C9/B9 de thu lap de 2 cau tu dung 2 cau anh em
    await env.req("POST", "/v1/qbank/tier/questions/bulk-folder", tAdmin, { question_ids: [q1], folder_path: ["C9", "B9"] });
    await env.req("POST", `/v1/qbank/tier/questions/${q1Var}/share`, tGv2, {});
    await env.req("POST", `/v1/qbank/tier/questions/${q1Var}/approve`, tGv1, {});
    const asmDupBlocked = await env.req("POST", "/v1/vaults/assemble", tAdmin, {
      title: "Test chan bien the cung ca",
      exam_kind: "SCHOOL_COMMON_EXAM",
      source_tier: "SCHOOL",
      visibility_mode: "BLIND_SEALED",
      shift_count: 1, codes_per_shift: 1, include_reserve: false,
      cells: [{ subject_code: "TOAN", grade: 8, lesson: "B9", q_type: "mc", bloom: "NB", count: 2 }]
    });
    const asmOneOk = await env.req("POST", "/v1/vaults/assemble", tAdmin, {
      title: "Test boc 1 cau trong ho bien the",
      exam_kind: "SCHOOL_COMMON_EXAM",
      source_tier: "SCHOOL",
      visibility_mode: "BLIND_SEALED",
      shift_count: 1, codes_per_shift: 1, include_reserve: false,
      cells: [{ subject_code: "TOAN", grade: 8, lesson: "B9", q_type: "mc", bloom: "NB", count: 1 }]
    });
    check(
      "assembler.js chan boc 2 cau chung variant_group_id vao cung 1 de (count=2 -> loi; count=1 -> OK)",
      asmDupBlocked.status >= 400 && (asmOneOk.status === 200 || asmOneOk.status === 201),
      JSON.stringify({ dup2: asmDupBlocked.status, ok1: asmOneOk.status })
    );
  } finally {
    env.close();
  }
});

// ============================================================================
// VONG 6: TAI HANG LOAT (STRESS), HOP DONG UI SACH & LIVE PRODUCTION SMOKE
// ============================================================================
await runRound(6, "HIEU NANG TAI HANG LOAT, HOP DONG GIAO DIEN & LIVE PRODUCTION", async (check) => {
  const env = await startIsolatedEnv();
  try {
    const tAdmin = makeTok({ uid: "adm", name: "Admin", scopes: ["school_admin", "exam_board"] });
    const tLead = makeTok({ uid: "lead_tin", name: "Lead Tin", scopes: ["examiner", "dept_lead"], subject_groups: ["TIN"], teaching_scopes: ["TIN:8"] });
    const tMem = makeTok({ uid: "gv_tin", name: "GV Tin", scopes: ["examiner"], subject_groups: ["TIN"], teaching_scopes: ["TIN:8"] });

    await env.req("POST", "/v1/qbank/groups/members", tAdmin, {
      subject_group: "TIN",
      members: [{ user_uid: "lead_tin", role_in_group: "lead", is_active: true }, { user_uid: "gv_tin", role_in_group: "member", is_active: true }]
    });

    // 1. Nap hang loat 120 cau (100 doc nhat + 20 trung)
    const batchItems = [];
    for (let i = 1; i <= 100; i++) {
      batchItems.push({
        type: i % 4 === 0 ? "short" : "mc",
        level: ["NB", "TH", "VD", "VDC"][i % 4],
        stem_html: `Câu hỏi Tin học 8 số #${i}: Kết quả biểu thức ${i} + ${i * 2} bằng bao nhiêu?`,
        options: [String(i * 3), String(i * 3 + 1), String(i * 3 + 2), String(i * 3 + 3)],
        correct_index: 0,
        short_answer: String(i * 3)
      });
    }
    for (let i = 1; i <= 20; i++) batchItems.push({ ...batchItems[i - 1] });

    const tStart = performance.now();
    const imp = await env.req("POST", "/v1/qbank/personal/import", tMem, { subject_group: "TIN", grade: 8, items: batchItems });
    const impMs = Math.round(performance.now() - tStart);
    const ids = (imp.data.items || []).map(x => x.question_id);

    // 2. Gan nhanh hang loat 100 cau + gui duyet song song 25 cau dau + duyet 15 cau len T3
    await env.req("POST", "/v1/qbank/tier/questions/bulk-folder", tMem, { question_ids: ids, folder_path: ["Chủ đề 1", "Bài 1"] });
    await Promise.all(ids.slice(0, 25).map(id => env.req("POST", `/v1/qbank/tier/questions/${id}/share`, tMem, {})));
    await Promise.all(ids.slice(0, 15).map(id => env.req("POST", `/v1/qbank/tier/questions/${id}/approve`, tLead, {})));

    const [r1, r2, r3] = await Promise.all([
      env.req("GET", "/v1/qbank/tier/personal?subject_group=TIN&grade=8", tMem),
      env.req("GET", "/v1/qbank/tier/group?subject_group=TIN&grade=8", tLead),
      env.req("GET", "/v1/qbank/tier/school?subject_group=TIN&grade=8", tLead)
    ]);
    const allIds = [...r1.data.items, ...r2.data.items, ...r3.data.items].map(x => x.question_id);
    const uniqueCount = new Set(allIds).size;
    check(
      `Stress 120 cau (${impMs}ms): nhap 100, bo qua 20 trung; phan hoach T1=75, T2=10, T3=15, tong 100 ID khong trung lap`,
      imp.status === 201 && imp.data.imported_count === 100 && imp.data.skipped_duplicates === 20 &&
      r1.data.count === 75 && r2.data.count === 10 && r3.data.count === 15 &&
      uniqueCount === 100 && allIds.length === 100 && impMs < 5000,
      JSON.stringify({ t1: r1.data.count, t2: r2.data.count, t3: r3.data.count, uniq: uniqueCount, impMs })
    );

    // 3. Hop dong giao dien (0 RTDB cu, du nut/modal)
    const root = process.cwd();
    const nh = fs.readFileSync(path.join(root, "portal/nganhang.html"), "utf8");
    const ws = fs.readFileSync(path.join(root, "portal/shared/v88-qbank-workspace.js"), "utf8");
    const kt = fs.readFileSync(path.join(root, "portal/kiemtranhanh.html"), "utf8");
    const pk = fs.readFileSync(path.join(root, "portal/shared/v88-kt-3tier-picker.js"), "utf8");
    check(
      "Hop dong UI MECE: 0 mobile_qbank/mobile_vault; du cay 4 cap, xuat Word in giay, da lop Phuong an A & Ma tran nhanh T1+T3",
      !/mobile_qbank|mobile_vault/.test(nh + ws + kt) &&
      nh.includes("v88WordExportModal") && ws.includes("runWordExport") &&
      kt.includes("qClassChecklist") && kt.includes("qMergeMultiClass") &&
      pk.includes("btnKt3ModeMatrix") && pk.includes("es:quick-sessions-created") && ws.includes("drawRes?.picked") && pk.includes("drawRes?.picked")
    );

    // 4. Tuy chon kiem chung song Production (--live)
    if (RUN_LIVE) {
      const ts = Date.now();
      const [hNh, hKt, hCloud] = await Promise.all([
        fetch(`https://edushield-exam-edu.web.app/portal/nganhang.html?v=${ts}`),
        fetch(`https://edushield-exam-edu.web.app/portal/kiemtranhanh.html?v=${ts}`),
        fetch("https://edushield-cloud-core.onrender.com/v1/qbank/tree?subject_group=TOAN&grade=8")
      ]);
      const tNh = await hNh.text();
      const tKt = await hKt.text();
      check(
        "Live Production Smoke (Hosting nganhang/kiemtranhanh 200 + Render /v1/qbank/tree 401)",
        hNh.ok && tNh.includes("v88-qbank-workspace.js") && hKt.ok && tKt.includes("qClassChecklist") && hCloud.status === 401,
        `nh=${hNh.status}, kt=${hKt.status}, tree=${hCloud.status}`
      );
    }
  } finally {
    env.close();
  }
});

// ============================================================================
// VONG 7: POSTGRESQL 16 THAT (FORCE RLS) + E2E TRINH DUYET THAT (CHROME/EDGE CDP)
// ============================================================================
if (!FAST_MODE || ONLY_ROUND === 7) {
  await runRound(7, "POSTGRESQL 16 THAT (FORCE RLS) + E2E TRINH DUYET THAT (CDP)", async (check) => {
    await runRound7RealPgAndBrowser(check);
  });
}

// ============================================================================
// VONG 8: CHUC NANG CHUA SU DUNG (DUTY ACTIVATE/LIST, DUTY GUARD, COUNCIL PG16, FULL UI)
// ============================================================================
if (!FAST_MODE || ONLY_ROUND === 8) {
  await runRound(8, "CHUC NANG MO RONG (DUTY GUARD, COUNCIL PG16 & FULL UI ACTIONS)", async (check) => {
    await runRound8UnusedFlows(check);
  });
}

// ============================================================================
// VONG 9: TRUNG TAM DIEU HANH V7 (DIEN TAP, DAP KINH, CHAM TU LUAN, HAU KIEM, VNEDU, PHAN PHONG)
// ============================================================================
if (!FAST_MODE || ONLY_ROUND === 9) {
  await runRound(9, "TRUNG TAM DIEU HANH V7 (E2E PG16 + 6 TAB HOI DONG THI CHUNG)", async (check) => {
    await runRound9CouncilV7(check);
  });
}

// ============================================================================
// VONG 10: KHEP KIN PHONG THI (GIAM THI & BAO CAO)
// ============================================================================
if (!FAST_MODE || ONLY_ROUND === 10) {
  await runRound(10, "KHEP KIN PHONG THI (GIAM THI.HTML & BAOCAO.HTML)", async (check) => {
    await runRound10ExamLoop(check);
  });
}

// ============================================================================
// VONG 11: QUAN TRI HE THONG (QUANTRI.HTML & GROUP SYNC)
// ============================================================================
if (!FAST_MODE || ONLY_ROUND === 11) {
  await runRound(11, "QUAN TRI HE THONG (QUANTRI.HTML & V88-QUANTRI-GROUP-SYNC.JS)", async (check) => {
    await runRound11Quantri(check);
  });
}

// ============================================================================
// BANG TONG HOP DA VONG
// ============================================================================
console.log("\n======================================================================");
console.log("BANG TONG HOP KIEM THU TU DONG DA VONG — NGAN HANG 3 TANG (EDUSHIELD)");
console.log("======================================================================");
for (const s of stats) {
  console.log(`  Vong ${s.roundNo} | ${s.fail === 0 ? "PASS" : "FAIL"} | ${s.pass}/${s.pass + s.fail} ca (${s.ms}ms) | ${s.title}`);
}
console.log("----------------------------------------------------------------------");
console.log(`TONG CONG: ${totalPass} PASS / ${totalFail} FAIL`);
console.log("======================================================================");

if (totalFail > 0) process.exitCode = 1;