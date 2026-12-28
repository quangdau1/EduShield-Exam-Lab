// EduShield v8.8 Stage E1 Gate — Zero-Copy 3-Tier Disjoint (T1 ^ T2 ^ T3 = rong), Content-Hash Dedup, Reject, Clone-Variant & 4-Level Tree RLS
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const SECRET = "test-v88-e1-secret";
const SCHOOL_A = "11111111-1111-4111-8111-111111111111";

const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: SECRET });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;

function tok(claims) { return signJwt({ academic_year_id: "2026-2027", school_id: SCHOOL_A, ...claims }, SECRET, 3600); }
async function req(method, p, token, body = null) {
  const r = await fetch(base + p, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body !== null ? JSON.stringify(body) : undefined
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  [PASS] " + name); }
  else { fail++; console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); }
}

console.log("=== KIEM DINH GIAI DOAN E1: ZERO-COPY 3 TANG + CAY 4 CAP RLS ===");

try {
  const tAdmin = tok({ uid: "admin1", name: "BGH Admin", scopes: ["school_admin", "exam_board"] });
  const tLead = tok({ uid: "lead_toan", name: "To truong Toan", scopes: ["examiner", "dept_lead"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
  const tMem = tok({ uid: "gv_toan_2", name: "GV Toan 2", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

  await req("POST", "/v1/qbank/groups/members", tAdmin, {
    subject_group: "TOAN",
    members: [
      { user_uid: "lead_toan", display_name: "To truong Toan", role_in_group: "lead", is_active: true },
      { user_uid: "gv_toan_2", display_name: "GV Toan 2", role_in_group: "member", is_active: true }
    ]
  });

  const n1 = await req("POST", "/v1/qbank/tree", tLead, { subject_group: "TOAN", grade: 8, title: "Chương 1. Đa thức" });
  const n2 = await req("POST", "/v1/qbank/tree", tLead, { subject_group: "TOAN", grade: 8, parent_id: n1.data.node.node_id, title: "Bài 1. Đơn thức" });
  const n3 = await req("POST", "/v1/qbank/tree", tAdmin, { subject_group: "TOAN", grade: 8, parent_id: n2.data.node.node_id, title: "Mục 1. Khái niệm" });
  const n4 = await req("POST", "/v1/qbank/tree", tLead, { subject_group: "TOAN", grade: 8, parent_id: n3.data.node.node_id, title: "Dạng 1. Nhận biết" });
  const n5Fail = await req("POST", "/v1/qbank/tree", tLead, { subject_group: "TOAN", grade: 8, parent_id: n4.data.node.node_id, title: "Cấp 5 lỗi" });
  const memCreateFail = await req("POST", "/v1/qbank/tree", tMem, { subject_group: "TOAN", grade: 8, title: "GV tạo lậu" });
  const treeList = await req("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tMem);
  check(
    "E1-1: Cay 4 cap khoa quyen To truong/Admin, chan cap 5 (400) & chan GV thuong sua cay (403)",
    n1.status === 200 && n4.data.node.depth === 4 && n5Fail.status === 400 && memCreateFail.status === 403 && treeList.data.count === 4 && treeList.data.can_manage_tree === false,
    JSON.stringify({ n4: n4.data.node?.depth, n5: n5Fail.status, memFail: memCreateFail.status, cnt: treeList.data.count })
  );

  const imp = await req("POST", "/v1/qbank/personal/import", tMem, {
    subject_group: "TOAN",
    grade: 8,
    items: [
      { type: "mc", level: "NB", stem_html: "Bậc của đơn thức 3x^2y là?", options: ["1", "2", "3", "4"], correct_index: 2 },
      { type: "mc", level: "NB", stem_html: "  Bậc của   đơn thức 3x^2y là? ", options: ["1", "2", "3", "4"], correct_index: 2 }
    ]
  });
  const qId = imp.data.items[0].question_id;
  check(
    "E1-2: Chong trung content_hash ngay luc nap T1 (2 cau trung chi tao 1, bo qua 1)",
    imp.status === 201 && imp.data.imported_count === 1 && imp.data.skipped_duplicates === 1,
    JSON.stringify(imp.data)
  );

  const shareNoFolder = await req("POST", `/v1/qbank/tier/questions/${qId}/share`, tMem, {});
  const shareWithFolder = await req("POST", `/v1/qbank/tier/questions/${qId}/share`, tMem, {
    folder_path: ["Chương 1. Đa thức", "Bài 1. Đơn thức"]
  });
  const t1AfterShare = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tMem);
  const t2AfterShare = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tLead);
  check(
    "E1-3: Bat buoc gan nhanh chuan khi day T1 -> T2; day xong cau ROI KHOI T1 (T1=0, T2=1)",
    shareNoFolder.status === 400 && shareWithFolder.status === 200 && t1AfterShare.data.count === 0 && t2AfterShare.data.count === 1 && t1AfterShare.data.summary_counts.group_pending === 1,
    JSON.stringify({ noF: shareNoFolder.status, withF: shareWithFolder.status, t1: t1AfterShare.data.count, t2: t2AfterShare.data.count })
  );

  const rej = await req("POST", `/v1/qbank/tier/questions/${qId}/reject`, tLead, { reason: "Can ghi ro he so khac 0" });
  const t1AfterRej = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tMem);
  const t2AfterRej = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tLead);
  check(
    "E1-4: Reject tra cau tu T2 ve T1 (0 ban sao: T1=1, T2=0, giu nguyen question_id & ly do)",
    rej.status === 200 && t1AfterRej.data.count === 1 && t2AfterRej.data.count === 0 && t1AfterRej.data.items[0].question_id === qId && t1AfterRej.data.items[0].error_reports.length === 1
  );

  await req("POST", `/v1/qbank/tier/questions/${qId}/share`, tMem, {});
  const app = await req("POST", `/v1/qbank/tier/questions/${qId}/approve`, tLead, {});
  const t1Fin = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tMem);
  const t2Fin = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tLead);
  const t3Fin = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tMem);
  const t3Mine = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&mine_only=1", tMem);
  const t3LeadMine = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&mine_only=1", tLead);
  check(
    "E1-5: Zero-Copy phan hoach tuyet doi sau 100% dong thuan: T1=0, T2=0, T3=1 (mine_only=1 hoat dong dung)",
    app.data.state.school_published === true && t1Fin.data.count === 0 && t2Fin.data.count === 0 && t3Fin.data.count === 1 && t3Mine.data.count === 1 && t3LeadMine.data.count === 0
  );

  const dupImp = await req("POST", "/v1/qbank/personal/import", tLead, {
    subject_group: "TOAN", grade: 8,
    items: [{ type: "mc", level: "NB", stem_html: "Bậc của đơn thức 3x^2y là?", options: ["1", "2", "3", "4"], correct_index: 2 }]
  });
  check(
    "E1-6: Chan GV khac tao trung cau da co o T3 (imported=0, skipped_duplicates=1)",
    dupImp.status === 201 && dupImp.data.imported_count === 0 && dupImp.data.skipped_duplicates === 1
  );

  const cln = await req("POST", `/v1/qbank/tier/questions/${qId}/clone-variant`, tLead, {
    stem_html: "Bậc của đơn thức 5x^3y^2 là?",
    options_json: ["2", "3", "5", "6"],
    answer_payload: { correct_index: 2 }
  });
  const t3AfterCln = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tLead);
  const t1Lead = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tLead);
  check(
    "E1-7: clone-variant tu T3 tao cau moi o T1 va gan chung variant_group_id voi cau goc o T3",
    cln.status === 201 && Boolean(cln.data.variant_group_id) && t1Lead.data.count === 1 &&
    t3AfterCln.data.items[0].variant_group_id === cln.data.variant_group_id &&
    t1Lead.data.items[0].variant_group_id === cln.data.variant_group_id
  );

  const cov = await req("GET", "/v1/qbank/tier/school?mode=coverage&subject_group=TOAN&grade=8", tAdmin);
  const covStr = JSON.stringify(cov.data);
  check(
    "E1-8: Mode coverage cho BGH/Admin tra thong ke do phu 0 byte noi dung de",
    cov.status === 200 && cov.data.total_count === 1 && cov.data.by_bloom.NB === 1 && !covStr.includes("đơn thức")
  );

  const delFail = await req("DELETE", `/v1/qbank/tree/${n2.data.node.node_id}`, tMem);
  const delOk = await req("DELETE", `/v1/qbank/tree/${n2.data.node.node_id}`, tLead);
  const treeAfterDel = await req("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tLead);
  check(
    "E1-9: Xoa nhanh cay tu don nhanh con (n2, n3, n4) & chan GV thuong xoa (403)",
    delFail.status === 403 && delOk.status === 200 && delOk.data.deleted_ids.length === 3 && treeAfterDel.data.count === 1
  );

  console.log(`=== KET QUA STAGE E1: ${pass} PASS / ${fail} FAIL ===`);
  if (fail > 0) process.exitCode = 1;
} finally {
  server.close();
}
