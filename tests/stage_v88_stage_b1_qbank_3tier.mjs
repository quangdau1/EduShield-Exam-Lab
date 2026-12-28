// EduShield v8.8 Stage B1 Gate — 3-Tier QBank, 100% Group Consensus, Sync & Bidirectional Dedup
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const SECRET = "test-v88-b1-secret";
const SCHOOL_A = "11111111-1111-4111-8111-111111111111";
const SCHOOL_B = "22222222-2222-4222-8222-222222222222";

const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: SECRET });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

function tok(claims) {
  return signJwt({ academic_year_id: "2026-2027", ...claims }, SECRET, 3600);
}

async function req(method, path, token, body = null) {
  const r = await fetch(base + path, {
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

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  [PASS] " + name); }
  else { fail++; console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); }
}

console.log("=== KIEM DINH GIAI DOAN B1: NGAN HANG 3 TANG & DONG THUAN 100% ===");

try {
  // Cac tai khoan mo phong truong A va truong B
  const tAdminA = tok({ uid: "admin_a", name: "BGH Truong A", school_id: SCHOOL_A, scopes: ["school_admin", "exam_board"] });
  const tGvToan1 = tok({ uid: "gv_toan_1", name: "Co Lan (Toan 6,8 + Tin 8)", school_id: SCHOOL_A, scopes: ["examiner", "dept_lead"], subject_groups: ["TOAN", "TIN"], teaching_scopes: ["TOAN:6", "TOAN:8", "TIN:8"] });
  const tGvToan2 = tok({ uid: "gv_toan_2", name: "Thay Minh (Toan 8)", school_id: SCHOOL_A, scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
  const tGvTinOnly = tok({ uid: "gv_tin_1", name: "Thay Nam (Chi day Tin 8)", school_id: SCHOOL_A, scopes: ["examiner"], subject_groups: ["TIN"], teaching_scopes: ["TIN:8"] });
  const tGvVatLi = tok({ uid: "gv_vatli", name: "Co Hoa (KHTN Vat li 8)", school_id: SCHOOL_A, scopes: ["examiner"], subject_groups: ["KHTN:VATLI"], teaching_scopes: ["KHTN:VATLI:8"] });
  const tGvHoa = tok({ uid: "gv_hoa", name: "Thay Hung (KHTN Hoa 8)", school_id: SCHOOL_A, scopes: ["examiner"], subject_groups: ["KHTN:HOAHOC"], teaching_scopes: ["KHTN:HOAHOC:8"] });
  const tGvAmNhac = tok({ uid: "gv_amnhac", name: "Co Mai (Mon 1 GV)", school_id: SCHOOL_A, scopes: ["examiner"], subject_groups: ["AMNHAC"], teaching_scopes: ["AMNHAC:8"] });
  const tGvSchoolB = tok({ uid: "gv_b_toan", name: "GV Truong B", school_id: SCHOOL_B, scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

  // Khai bao nhom mon Toan: 2 GV active + 1 GV nghi thai san (inactive)
  await req("POST", "/v1/qbank/groups/members", tAdminA, {
    subject_group: "TOAN",
    members: [
      { user_uid: "gv_toan_1", display_name: "Co Lan", role_in_group: "lead", is_active: true },
      { user_uid: "gv_toan_2", display_name: "Thay Minh", role_in_group: "member", is_active: true },
      { user_uid: "gv_toan_leave", display_name: "Co Nghi Phep", role_in_group: "member", is_active: false }
    ]
  });
  await req("POST", "/v1/qbank/groups/members", tAdminA, {
    subject_group: "AMNHAC",
    members: [{ user_uid: "gv_amnhac", display_name: "Co Mai", is_active: true }]
  });

  // B1-1: Nhap cau vao Tang 1 (PERSONAL) & co lap tuyet doi voi GV khac va BGH
  const imp1 = await req("POST", "/v1/qbank/personal/import", tGvToan1, {
    subject_group: "TOAN",
    grade: 8,
    items: [
      { type: "mc", level: "NB", stem_html: "Câu 1: Nghiệm của phương trình 2x - 4 = 0 là?", options: ["x=1", "x=2", "x=3", "x=4"], correct_index: 1 },
      { type: "mc", level: "NB", stem_html: "Câu 2: Phân tích x^2 - 9 thành nhân tử?", options: ["(x-3)(x+3)", "(x-9)(x+1)", "(x-3)^2", "(x+3)^2"], correct_index: 0 },
      { type: "mc", level: "NB", stem_html: "Câu 3: Tổng các góc trong tứ giác bằng?", options: ["180°", "270°", "360°", "540°"], correct_index: 2 }
    ]
  });
  const q1Id = imp1.data.items[0].question_id;
  const q2Id = imp1.data.items[1].question_id;
  const q3Id = imp1.data.items[2].question_id;
  const p1Own = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tGvToan1);
  const p1Other = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tGvToan2);
  const delByOther = await req("DELETE", `/v1/qbank/tier/questions/${q3Id}`, tGvToan2);
  check(
    "B1-1: Tang 1 (PERSONAL) chi tac gia thay/xoa; GV khac thay 0 cau va bi chan xoa 403",
    imp1.status === 201 && p1Own.data.count === 3 && p1Other.data.count === 0 && delByOther.status === 403,
    JSON.stringify({ st: imp1.status, own: p1Own.data.count, other: p1Other.data.count, delOther: delByOther.status })
  );

  // B1-2: Tac gia xoa duoc cau PERSONAL cua chinh minh
  const delOwn = await req("DELETE", `/v1/qbank/tier/questions/${q3Id}`, tGvToan1);
  check("B1-2: Tac gia toan quyen xoa cau o Tang 1 (PERSONAL) cua chinh minh", delOwn.status === 200 && delOwn.data.ok === true);

  // B1-3: Chia se q1, q2 len Tang 2 -> cho duyet 100% active (bo qua GV nghi phep) -> tu dong day len Tang 3
  const sh1 = await req("POST", `/v1/qbank/tier/questions/${q1Id}/share`, tGvToan1, {});
  await req("POST", `/v1/qbank/tier/questions/${q2Id}/share`, tGvToan1, {});
  const app1 = await req("POST", `/v1/qbank/tier/questions/${q1Id}/approve`, tGvToan2, {});
  await req("POST", `/v1/qbank/tier/questions/${q2Id}/approve`, tGvToan2, {});
  check(
    "B1-3: Dong thuan 100% thanh vien active (2/2, khong treo vi GV nghi phep) -> GROUP_APPROVED & tu dong day len Tang 3",
    sh1.data.state.tier === "GROUP_PENDING" && sh1.data.state.school_published === false &&
    app1.data.state.tier === "GROUP_APPROVED" && app1.data.state.school_published === true &&
    app1.data.consensus.required_count === 2,
    JSON.stringify({ sh1: sh1.data.state?.tier, app1: app1.data })
  );

  // B1-4: Khoa chat Tang 2 theo Mon / Phan mon (GV Tin trong To Toan-Tin bi chan 403 o Toan; GV Hoa bi chan 403 o Vat li)
  const tinReadToan = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tGvTinOnly);
  const impVL = await req("POST", "/v1/qbank/personal/import", tGvVatLi, {
    subject_group: "KHTN:VATLI", grade: 8,
    items: [{ type: "mc", level: "NB", stem_html: "Đơn vị của áp suất là?", options: ["Pa", "N", "J", "W"], correct_index: 0 }]
  });
  await req("POST", `/v1/qbank/tier/questions/${impVL.data.items[0].question_id}/share`, tGvVatLi, {});
  const hoaReadVL = await req("GET", "/v1/qbank/tier/group?subject_group=KHTN:VATLI&grade=8", tGvHoa);
  check(
    "B1-4: Khoa cheo Mon/Phan mon — GV Tin (To Toan-Tin) bi 403 o kho TOAN; GV Hoa (To KHTN) bi 403 o kho KHTN:VATLI",
    tinReadToan.status === 403 && hoaReadVL.status === 403,
    JSON.stringify({ tinReadToan: tinReadToan.status, hoaReadVL: hoaReadVL.status })
  );

  // B1-5: Tang 3 khoa chat cap (Mon, Khoi) duoc phan cong + cho xem noi dung nhung cam sua/xoa + co lap da truong
  const t3Ok8 = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tGvToan1);
  const t3Deny7 = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=7", tGvToan1);
  const t3DenyTin = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tGvTinOnly);
  const t3SchoolB = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tGvSchoolB);
  const editApproved = await req("PUT", `/v1/qbank/tier/questions/${q1Id}`, tGvToan2, { stem_html: "Hack sua" });
  check(
    "B1-5: Tang 3 cho GV Toan 8 xem noi dung (cam sua/xoa), chan 403 Toan 7 / GV Tin, co lap Truong B (0 cau)",
    t3Ok8.status === 200 && t3Ok8.data.count === 2 && t3Ok8.data.items.some(x => x.stem_html.includes("2x - 4")) &&
    t3Ok8.data.items.every(x => x.can_edit === false && x.can_delete === false) &&
    t3Deny7.status === 403 && t3DenyTin.status === 403 && t3SchoolB.data.count === 0 && editApproved.status === 403,
    JSON.stringify({ ok8: t3Ok8.data.count, d7: t3Deny7.status, dTin: t3DenyTin.status, schB: t3SchoolB.data.count, editAppr: editApproved.status })
  );

  // B1-6: Bao loi o Tang 2 -> tam dung boc o Tang 3 -> chi tac gia sua (rev=2) -> 100% nhom duyet lai -> dong bo 3 tang
  const repErr = await req("POST", `/v1/qbank/tier/questions/${q1Id}/report-error`, tGvToan2, { reason: "Can them dieu kien x thuoc R" });
  const t3Paused = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tGvToan1);
  const revByOther = await req("PUT", `/v1/qbank/tier/questions/${q1Id}`, tGvToan2, { stem_html: "Nguoi khac sua" });
  const revByAuthor = await req("PUT", `/v1/qbank/tier/questions/${q1Id}`, tGvToan1, { stem_html: "Câu 1 (đã sửa chuẩn): Nghiệm của phương trình 2x - 4 = 0 với x ∈ R là?" });
  const reApp = await req("POST", `/v1/qbank/tier/questions/${q1Id}/approve`, tGvToan2, {});
  const t1After = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tGvToan1);
  const t2After = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tGvToan1);
  const t3After = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tGvToan2);
  const t3Mine = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&mine_only=1", tGvToan1);
  const q1InT1 = t1After.data.items.some(x => x.question_id === q1Id);
  const q1InT2 = t2After.data.items.some(x => x.question_id === q1Id);
  const q1T3 = t3After.data.items.find(x => x.question_id === q1Id);
  const q1Mine = t3Mine.data.items.find(x => x.question_id === q1Id);
  check(
    "B1-6: Bao loi -> tam dung Tang 3 -> tac gia sua rev=2 -> 100% duyet lai -> Zero-Copy (roi T1 & T2, duy nhat o T3 + mine_only)",
    repErr.data.state.tier === "NEEDS_REVISION" && t3Paused.data.count === 1 &&
    revByOther.status === 403 && revByAuthor.data.state.current_rev === 2 && revByAuthor.data.state.tier === "GROUP_PENDING" &&
    reApp.data.state.tier === "GROUP_APPROVED" && reApp.data.state.school_published === true &&
    !q1InT1 && !q1InT2 && q1T3 && q1T3.stem_html.includes("đã sửa chuẩn") && q1T3.current_rev === 2 && Boolean(q1Mine),
    JSON.stringify({ paused: t3Paused.data.count, q1InT1, q1InT2, q1T3: q1T3?.current_rev, q1Mine: Boolean(q1Mine) })
  );

  // B1-7: Mon chi co 1 giao vien duy nhat (Am nhac) -> chia se dat dong thuan 1/1 ngay lap tuc
  const impAm = await req("POST", "/v1/qbank/personal/import", tGvAmNhac, {
    subject_group: "AMNHAC", grade: 8,
    items: [{ type: "mc", level: "NB", stem_html: "Nhịp 2/4 có mấy phách?", options: ["2", "3", "4", "6"], correct_index: 0 }]
  });
  const shAm = await req("POST", `/v1/qbank/tier/questions/${impAm.data.items[0].question_id}/share`, tGvAmNhac, {});
  check(
    "B1-7: Diem bien mon 1 GV duy nhat (AMNHAC) -> chia se tu dong dong thuan 1/1 len Tang 2 & Tang 3",
    shAm.status === 200 && shAm.data.state.tier === "GROUP_APPROVED" && shAm.data.state.school_published === true
  );

  // B1-8: Chong boc trung 2 chieu (Lop dung q1 lam bai kiem tra rieng -> Thi chung bat co tranh trung chi boc q2 & nguoc lai)
  // Dong goi 1 bai kiem tra lop dung 1 cau tu Tang 3 (se ghi question_usage_log CLASS_EXAM)
  const asmClass = await req("POST", "/v1/vaults/assemble", tGvToan1, {
    title: "KT 15p Lop 8A",
    exam_kind: "CLASS_EXAM",
    source_tier: "SCHOOL",
    class_id: "8A",
    visibility_mode: "OPEN_PREVIEW",
    shift_count: 1,
    codes_per_shift: 1,
    include_reserve: false,
    cells: [{ subject_code: "TOAN", grade: 8, q_type: "mc", bloom: "NB", count: 1 }]
  });
  // Hoi dong thi chung bat exclude_used_in_class_exams -> chi con 1 cau chua dung o lop (van lap du 1 cau, khong trung)
  const asmCommonOk = await req("POST", "/v1/vaults/assemble", tAdminA, {
    title: "Thi chung GK1 Toan 8",
    exam_kind: "SCHOOL_COMMON_EXAM",
    source_tier: "SCHOOL",
    exclude_used_in_class_exams: true,
    visibility_mode: "STRICT_BLIND",
    shift_count: 1,
    codes_per_shift: 1,
    include_reserve: false,
    cells: [{ subject_code: "TOAN", grade: 8, q_type: "mc", bloom: "NB", count: 1 }]
  });
  // Neu Hoi dong doi 2 cau trong khi 1 cau da bi lop dung -> bi tu choi 409 vi bat co tranh trung!
  const asmCommonBlock = await req("POST", "/v1/vaults/assemble", tAdminA, {
    title: "Thi chung doi 2 cau tranh trung",
    exam_kind: "SCHOOL_COMMON_EXAM",
    source_tier: "SCHOOL",
    exclude_used_in_class_exams: true,
    visibility_mode: "STRICT_BLIND",
    shift_count: 1,
    codes_per_shift: 1,
    include_reserve: false,
    cells: [{ subject_code: "TOAN", grade: 8, q_type: "mc", bloom: "NB", count: 2 }]
  });
  // Chieu nguoc lai: GV xem Tang 3 voi co exclude_used_in=SCHOOL_COMMON_EXAM -> loai dung cau da thi chung
  const t3ExCommon = await req("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8&exclude_used_in=SCHOOL_COMMON_EXAM", tGvToan2);
  check(
    "B1-8: Chong boc trung 2 chieu (CLASS_EXAM <-> SCHOOL_COMMON_EXAM) hoat dong chinh xac ca 2 chieu",
    asmClass.status === 201 && asmCommonOk.status === 201 && asmCommonBlock.status === 409 &&
    t3ExCommon.status === 200 && t3ExCommon.data.count === 1 && t3ExCommon.data.excluded_count === 1,
    JSON.stringify({ cls: asmClass.status, comOk: asmCommonOk.status, comBlk: asmCommonBlock.status, exCom: t3ExCommon.data.count })
  );

  // B1-9: BGH xem Tang 3 che do ma tran mu -> 0 byte noi dung / dap an
  const matBlind = await req("GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8", tAdminA);
  check(
    "B1-9: BGH/Hoi dong xem ma tran Tang 3 o che do mu -> 0 byte stem_html/options_json/answer_payload",
    matBlind.status === 200 && matBlind.data.count === 2 &&
    matBlind.data.items.every(x => x.stem_html === undefined && x.options_json === undefined && x.answer_payload === undefined),
    JSON.stringify(matBlind.data.items?.[0])
  );

  // B1-10: Bat bien lich su (Sua cau hoi sau khi da thi KHONG lam lech ban chup de thi da niem phong)
  const prevBefore = await req("GET", `/v1/vaults/${asmClass.data.vault_id}/preview?shift_no=1`, tGvToan1);
  const code0Before = (prevBefore.data.codes || [])[0] || {};
  const listBefore = code0Before.clean_questions || code0Before.items || code0Before.questions || [];
  const firstQBefore = listBefore[0] || {};
  const oldStemInExam = String(firstQBefore.stem_html ?? firstQBefore.content?.stem_html ?? "");
  const usedQid = firstQBefore.question_id || firstQBefore.id || firstQBefore.meta?.id || "";
  if (!usedQid || !oldStemInExam) {
    throw new Error("Cau truc preview khong chua cau hoi: " + JSON.stringify(code0Before).slice(0, 300));
  }
  await req("POST", `/v1/qbank/tier/questions/${usedQid}/report-error`, tGvToan2, { reason: "Cap nhat cho nam sau" });
  await req("PUT", `/v1/qbank/tier/questions/${usedQid}`, tGvToan1, { stem_html: "NỘI DUNG MỚI REV 3 SAU KHI ĐÃ THI" });
  await req("POST", `/v1/qbank/tier/questions/${usedQid}/approve`, tGvToan2, {});
  const prevAfter = await req("GET", `/v1/vaults/${asmClass.data.vault_id}/preview?shift_no=1`, tGvToan1);
  const code0After = (prevAfter.data.codes || [])[0] || {};
  const listAfter = code0After.clean_questions || code0After.items || code0After.questions || [];
  const firstQAfter = listAfter[0] || {};
  const afterStemInExam = String(firstQAfter.stem_html ?? firstQAfter.content?.stem_html ?? "");
  check(
    "B1-10: Bat bien lich su — Sua & duyet lai cau hoi sau khi thi giu nguyen 100% ban chup ky thi cu",
    oldStemInExam.length > 0 && oldStemInExam === afterStemInExam && !afterStemInExam.includes("REV 3"),
    JSON.stringify({ usedQid, oldStemInExam, afterStemInExam })
  );
} finally {
  server.close();
}

console.log(`=== KET QUA GIAI DOAN B1: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
