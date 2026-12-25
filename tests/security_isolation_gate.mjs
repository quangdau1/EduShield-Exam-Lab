import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt, canonicalJson, sha256Hex, envelopeDecrypt } from "../services/cloud-core/src/crypto.js";

const root = process.cwd();
const schemaSrc = fs.readFileSync(path.join(root, "packages/core/schema-v2.js"), "utf8");
const mVer = schemaSrc.match(/SCHEMA_VERSION\s*=\s*"([^"]+)"/);
const SCHEMA_VERSION = mVer ? mVer[1] : "espkg-v2";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

async function buildSignedEspkg(items, meta = {}) {
  const payload = {
    schema_version: SCHEMA_VERSION,
    rule_pack_version: "3.1.0",
    katex_version: "0.16.11",
    katex_precompiled: false,
    file_name: "gate7_test.docx",
    created_at: new Date().toISOString(),
    meta,
    audit_summary: {
      total: items.length,
      passed_count: items.length,
      failed_count: 0,
      warn_count: 0,
      math_count: 0,
      asset_count: 0,
      audit_passed: true
    },
    assets: {},
    items: items.map(it => ({ ...it, audit: { ok: true, needs_review: false, math_count: 0, issues: [] } }))
  };
  const integrity_sha256 = sha256Hex(canonicalJson(payload));
  return { ...payload, integrity_sha256 };
}

console.log("=== CONG 7: SECURITY, MULTI-TENANT RLS, BLIND VAULT & CLOUD CORE GATE (v7.0) ===");

const JWT_SECRET = "gate7-secret-key";
const MASTER_KEY = "gate7-master-kms-key-32bytes-ok";
const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, masterKey: MASTER_KEY });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function api(method, pathUrl, token, body = null) {
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const resp = await fetch(baseUrl + pathUrl, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: resp.status, json, text };
}

try {
  // Token cac vai tro Truong A & Truong B
  const tokA_Board = signJwt({ uid: "uA_board", school_id: "school_A", academic_year_id: "2026-2027", scopes: ["exam_board", "school_admin"] }, JWT_SECRET);
  const tokA_Dept  = signJwt({ uid: "uA_dept",  school_id: "school_A", academic_year_id: "2026-2027", scopes: ["dept_lead", { type: "dept", target: "TOAN" }] }, JWT_SECRET);
  const tokA_Proc  = signJwt({ uid: "uA_proc",  school_id: "school_A", academic_year_id: "2026-2027", scopes: ["proctor"] }, JWT_SECRET);
  const tokA_GVCN  = signJwt({ uid: "uA_gvcn",  school_id: "school_A", academic_year_id: "2026-2027", scopes: ["homeroom", { type: "subject", target: "VAN" }] }, JWT_SECRET);
  const tokA_Stu1  = signJwt({ uid: "uA_s01",   school_id: "school_A", academic_year_id: "2026-2027", scopes: ["student"] }, JWT_SECRET);
  const tokB_Admin = signJwt({ uid: "uB_admin", school_id: "school_B", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board"] }, JWT_SECRET);

  // Nap 2 kho cho Truong A:
  // (a) Kho Bao mat (exam_restricted): 12 cau Toan (gom 4 bien the doi so cua cung 1 khuon + 8 cau doc lap + 1 cau TF + 1 cau Short + 1 cau Essay)
  const restrictedItems = [
    { type: "mc", level: "NB", variant_group_id: "VG_C19", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_BIEN_THE_1: Tinh A = (5-x)(x+5)", options: ["1", "2", "3", "4"], correct_index: 0, hdg: "SECRET_HDG_1" },
    { type: "mc", level: "NB", variant_group_id: "VG_C19", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_BIEN_THE_2: Tinh A = (6-x)(x+6)", options: ["1", "2", "3", "4"], correct_index: 1, hdg: "SECRET_HDG_2" },
    { type: "mc", level: "NB", variant_group_id: "VG_C19", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_BIEN_THE_3: Tinh A = (7-x)(x+7)", options: ["1", "2", "3", "4"], correct_index: 2, hdg: "SECRET_HDG_3" },
    { type: "mc", level: "NB", variant_group_id: "VG_C19", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_BIEN_THE_4: Tinh A = (8-x)(x+8)", options: ["1", "2", "3", "4"], correct_index: 3, hdg: "SECRET_HDG_4" },
    { type: "mc", level: "NB", variant_group_id: "VG_C19", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_BIEN_THE_5: Tinh A = (9-x)(x+9)", options: ["1", "2", "3", "4"], correct_index: 0, hdg: "SECRET_HDG_5" },
    { type: "mc", level: "NB", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_DOC_LAP_A: Bac don thuc 2x^2y", options: ["2", "3", "4", "5"], correct_index: 1, hdg: "SECRET_HDG_A" },
    { type: "mc", level: "NB", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_DOC_LAP_B: Hang dang thuc (a+b)^2", options: ["a^2+b^2", "a^2+2ab+b^2", "a^2-b^2", "2ab"], correct_index: 1, hdg: "SECRET_HDG_B" },
    { type: "mc", level: "NB", folder_path: ["Chuong1", "Bai1"], stem_html: "SECRET_DOC_LAP_C: So dinh hinh chop tam giac deu", options: ["3", "4", "5", "6"], correct_index: 1, hdg: "SECRET_HDG_C" },
    { type: "tf", level: "TH", folder_path: ["Chuong1", "Bai2"], stem_html: "SECRET_TF_1: Xet cac khang dinh sau", tf_statements: [{ html: "y1", is_true: true }, { html: "y2", is_true: false }, { html: "y3", is_true: true }, { html: "y4", is_true: false }], hdg: "SECRET_HDG_TF" },
    { type: "short", level: "VD", folder_path: ["Chuong1", "Bai2"], stem_html: "SECRET_SHORT_1: Giai phuong trinh 2x = 10", short_answer: "5", hdg: "SECRET_HDG_SHORT" },
    { type: "essay", level: "VD", folder_path: ["Chuong1", "Bai2"], stem_html: "SECRET_ESSAY_1: Chung minh tam giac can", hdg: "SECRET_HDG_ESSAY" }
  ];
  const pkgRestricted = await buildSignedEspkg(restrictedItems, { grade: 8, subject_code: "TOAN" });

  // S2a: Goi bi gia mao chu ky SHA-256 bi chan 400
  const tampered = JSON.parse(JSON.stringify(pkgRestricted));
  tampered.items[0].stem_html = "BI_SUA_TAY";
  const rTamper = await api("POST", "/v1/qbank/import-espkg", tokA_Board, { espkg: tampered, grade: 8, subject_code: "TOAN", pool_visibility: "exam_restricted", reviewer_uid: "uA_dept" });

  // Nap goi hop le (duyet 2 mat: author=uA_board, reviewer=uA_dept)
  const rImpRes = await api("POST", "/v1/qbank/import-espkg", tokA_Board, { espkg: pkgRestricted, grade: 8, subject_code: "TOAN", pool_visibility: "exam_restricted", reviewer_uid: "uA_dept" });

  // (b) Kho Mo (open_practice): 4 cau Toan (3 MC + 1 Essay) de kiem tra GVCN rut mu
  const openItems = [
    { type: "mc", level: "NB", folder_path: ["OnTap", "Bai1"], stem_html: "OPEN_TOAN_1", options: ["1", "2", "3", "4"], correct_index: 0, hdg: "OPEN_HDG_1" },
    { type: "mc", level: "NB", folder_path: ["OnTap", "Bai1"], stem_html: "OPEN_TOAN_2", options: ["1", "2", "3", "4"], correct_index: 1, hdg: "OPEN_HDG_2" },
    { type: "mc", level: "NB", folder_path: ["OnTap", "Bai1"], stem_html: "OPEN_TOAN_3", options: ["1", "2", "3", "4"], correct_index: 2, hdg: "OPEN_HDG_3" },
    { type: "essay", level: "VD", folder_path: ["OnTap", "Bai1"], stem_html: "OPEN_ESSAY_4", hdg: "OPEN_HDG_4" }
  ];
  const pkgOpen = await buildSignedEspkg(openItems, { grade: 8, subject_code: "TOAN" });
  const rImpOpen = await api("POST", "/v1/qbank/import-espkg", tokA_Board, { espkg: pkgOpen, grade: 8, subject_code: "TOAN", pool_visibility: "open_practice" });

  // Kiem tra GET /v1/qbank/meta -> 0 byte noi dung / dap an + GVCN chi thay open_practice cham tu dong
  const rMetaBoard = await api("GET", "/v1/qbank/meta?subject_code=TOAN&grade=8", tokA_Board);
  const rMetaGvcn  = await api("GET", "/v1/qbank/meta?subject_code=TOAN&grade=8", tokA_GVCN);
  const rawMetaStr = rMetaBoard.text + rMetaGvcn.text;
  check(
    "S2: Zero-Trust import (chan goi gia mao 400) + Split-Node (qbank/meta 0 byte noi dung/dap an) + GVCN chi thay 3 cau open_practice cham tu dong",
    rTamper.status === 400 && rImpRes.status === 201 && rImpOpen.status === 201 &&
    !rawMetaStr.includes("SECRET_BIEN_THE") && !rawMetaStr.includes("SECRET_HDG") && !rawMetaStr.includes("OPEN_TOAN") &&
    rMetaGvcn.json.blind_filtered === true && rMetaGvcn.json.count === 3,
    JSON.stringify({ tamper: rTamper.status, gvcnCount: rMetaGvcn.json && rMetaGvcn.json.count })
  );

  // S1: Multi-Tenant RLS Isolation + Envelope KEK Crypto Isolation
  const rBReadMeta = await api("GET", "/v1/qbank/meta?school_id=school_A&subject_code=TOAN", tokB_Admin);
  // Tao 1 Ket sat STRICT_BLIND cho Truong A
  const rVaultBlind = await api("POST", "/v1/vaults/assemble", tokA_Board, {
    title: "Thi chung Toan 8 GK1",
    scope_id: "school",
    visibility_mode: "STRICT_BLIND",
    shift_count: 4,
    codes_per_shift: 4,
    include_reserve: true,
    duration_min: 45,
    cells: [
      { key: "c1", grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 2 },
      { key: "c2", grade: 8, subject_code: "TOAN", q_type: "tf", bloom: "TH", count: 1 },
      { key: "c3", grade: 8, subject_code: "TOAN", q_type: "short", bloom: "VD", count: 1 }
    ]
  });
  const vaultIdA = rVaultBlind.json.vault_id;
  const rBReadVault = await api("GET", `/v1/vaults/${vaultIdA}/preview`, tokB_Admin);
  // Kiem chung ma hoa phong bi: KEK Truong B KHONG the giai ma envelope cua Truong A
  let crossKekFailed = false;
  try {
    const rawVaultA = store.vaults.get(vaultIdA);
    envelopeDecrypt("school_B", rawVaultA.shift_packs[0].envelope, MASTER_KEY);
  } catch {
    crossKekFailed = true;
  }
  check(
    "S1: Cach ly da truong RLS + Zero-Trust JWT (Truong B gia mao school_id=school_A -> 0 dong / 404) + KEK Truong B giai ma Ket sat Truong A THAT BAI",
    rBReadMeta.status === 200 && rBReadMeta.json.count === 0 && rBReadVault.status === 404 && crossKekFailed,
    JSON.stringify({ bMeta: rBReadMeta.json && rBReadMeta.json.count, bVault: rBReadVault.status, crossKekFailed })
  );

  // S3: Visibility Modes (STRICT_BLIND chan 403 moi vai tro; AUDITED_PREVIEW ghi log & tat zero_preview_verified; GVCN bi ep STRICT_BLIND)
  const rPrevBoard = await api("GET", `/v1/vaults/${vaultIdA}/preview`, tokA_Board);
  const rPrevDept  = await api("GET", `/v1/vaults/${vaultIdA}/preview`, tokA_Dept);
  const rPrevProc  = await api("GET", `/v1/vaults/${vaultIdA}/preview`, tokA_Proc);

  const rVaultAud = await api("POST", "/v1/vaults/assemble", tokA_Board, {
    title: "De co kiem toan",
    scope_id: "school",
    visibility_mode: "AUDITED_PREVIEW",
    authorized_reviewer_uid: "uA_dept",
    shift_count: 1,
    cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 2 }]
  });
  const rAudProcDeny = await api("GET", `/v1/vaults/${rVaultAud.json.vault_id}/preview`, tokA_Proc);
  const rAudDeptOk   = await api("GET", `/v1/vaults/${rVaultAud.json.vault_id}/preview`, tokA_Dept);

  // GVCN co tinh gui visibility_mode=OPEN_PREVIEW cho mon Toan (khac chuyen mon Van) -> he thong ep ve STRICT_BLIND
  const rVaultGvcn = await api("POST", "/v1/vaults/assemble", tokA_GVCN, {
    title: "Khao sat lop 8A - Toan",
    scope_id: "homeroom:8A",
    visibility_mode: "OPEN_PREVIEW",
    shift_count: 1,
    include_reserve: false,
    cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 2 }]
  });
  const rGvcnPrevDeny = await api("GET", `/v1/vaults/${rVaultGvcn.json.vault_id}/preview`, tokA_GVCN);
  check(
    "S3: 3 che do hien thi + Scope Ceiling (STRICT_BLIND chan 403 ca BGH/To/Giam thi; AUDITED_PREVIEW ghi audit; GVCN khac mon bi ep STRICT_BLIND)",
    rPrevBoard.status === 403 && rPrevDept.status === 403 && rPrevProc.status === 403 &&
    !rVaultBlind.text.includes("SECRET_") &&
    rAudProcDeny.status === 403 && rAudDeptOk.status === 200 && rAudDeptOk.json.zero_preview_verified === false &&
    rVaultGvcn.status === 201 && rVaultGvcn.json.visibility_mode === "STRICT_BLIND" && rGvcnPrevDeny.status === 403,
    JSON.stringify({ blind: [rPrevBoard.status, rPrevDept.status, rPrevProc.status], gvcnMode: rVaultGvcn.json && rVaultGvcn.json.visibility_mode })
  );

  // S4: Stress-test 100 luot x 4 ca dang cau + Du phong -> 0 trung bien the noi bo + Ca 1 phat de KHONG mo Ca 2
  let stressCollisions = 0;
  let totalGeneratedShifts = 0;
  const metaAll = store.listQbankMeta({ school_id: "school_A" }, { status: "approved", pool_visibility: "exam_restricted" });
  const bundlesAll = metaAll.map(m => store.getInternalQuestionBundle({ school_id: "school_A" }, m.id));
  const { assembleMultiShiftVaults } = await import("../services/cloud-core/src/assembler.js");
  for (let i = 0; i < 100; i++) {
    const out = assembleMultiShiftVaults({
      bundles: bundlesAll,
      cells: [{ grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 3 }],
      shiftCount: 4,
      codesPerShift: 2,
      includeReserve: true,
      seed: 1000 + i
    });
    if (!out.ok) { stressCollisions++; continue; }
    for (const sh of [...out.shifts, out.reserve]) {
      totalGeneratedShifts++;
      const vgIds = sh.codes[0].clean_questions.map(q => q.variant_group_id).filter(Boolean);
      if (new Set(vgIds).size !== vgIds.length) stressCollisions++;
    }
  }
  // Phat de Ca 1 -> Ca 1 RELEASED, Ca 2 van SEALED (thi sinh vao Ca 2 bi chan 403)
  const rRel1 = await api("POST", `/v1/vaults/${vaultIdA}/release-shift`, tokA_Proc, { shift_no: 1 });
  const rStuShift2Deny = await api("POST", "/v1/sessions/start", tokA_Stu1, { vault_id: vaultIdA, shift_no: 2, student_sbd: "8A01", class_id: "8A" });
  const rStuShift1Ok   = await api("POST", "/v1/sessions/start", tokA_Stu1, { vault_id: vaultIdA, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
  const leakKeysToStu = rStuShift1Ok.text.includes("correct_index") || rStuShift1Ok.text.includes("SECRET_HDG") || rStuShift1Ok.text.includes("tf_answers");
  check(
    "S4: Stress-test 100 luot x 5 ket sat (500 ca -> 0 trung bien the) + Phat de Ca 1 (0 byte dap an/HDG xuong HS) khong mo Ca 2",
    stressCollisions === 0 && totalGeneratedShifts === 500 &&
    rRel1.status === 200 && !rRel1.text.includes("SECRET_") &&
    rStuShift2Deny.status === 403 && rStuShift1Ok.status === 201 && !leakKeysToStu,
    JSON.stringify({ stressCollisions, totalGeneratedShifts, s2: rStuShift2Deny.status, leakKeysToStu })
  );

  // S5: Dap kinh 2 chia (Break-Glass): bi chan truoc khi phat de (Ca 2); 1 chia -> 202; 2 chia khac nhau -> 200 + ghi Audit Log
  const rBgBefore = await api("POST", `/v1/vaults/${vaultIdA}/break-glass`, tokA_Board, { shift_no: 2, reason: "Kiem tra su co" });
  const rBgKey1   = await api("POST", `/v1/vaults/${vaultIdA}/break-glass`, tokA_Board, { shift_no: 1, reason: "HS bao loi cau 2" });
  const rBgDup1   = await api("POST", `/v1/vaults/${vaultIdA}/break-glass`, tokA_Board, { shift_no: 1, reason: "Thu mo 1 minh lan 2" });
  const rBgKey2   = await api("POST", `/v1/vaults/${vaultIdA}/break-glass`, tokA_Dept,  { shift_no: 1, reason: "Xac nhan su co cau 2" });
  const rAudLogs  = await api("GET", `/v1/audit-logs?target_id=${vaultIdA}`, tokA_Board);
  check(
    "S5: Dap kinh 2 chia (chan Ca 2 chua phat 409; 1 nguoi bam 2 lan van 202; 2 tai khoan khac nhau mo thanh cong 200 + ghi Audit Log)",
    rBgBefore.status === 409 && rBgKey1.status === 202 && rBgDup1.status === 202 &&
    rBgKey2.status === 200 && rBgKey2.json.status === "UNLOCKED_WITH_2_KEYS" &&
    rAudLogs.json.logs.some(l => l.action === "BREAK_GLASS_UNLOCKED"),
    JSON.stringify({ before: rBgBefore.status, k1: rBgKey1.status, dup: rBgDup1.status, k2: rBgKey2.status })
  );

  // S6: Khoa Phien don + Ma chuyen may PIN 6 so + Thuy van an + Cham diem may chu theo Policy Snapshot (bat bien khi doi quy che)
  const sessId = rStuShift1Ok.json.session_id;
  const oldLease = rStuShift1Ok.json.lease_id;
  const stuQs = rStuShift1Ok.json.questions;
  const tfQ = stuQs.find(q => q.q_type === "tf");
  const shQ = stuQs.find(q => q.q_type === "short");
  // Luu nhap cau short tren may cu
  const rHb1 = await api("POST", `/v1/sessions/${sessId}/heartbeat`, tokA_Stu1, { lease_id: oldLease, draft_answers: { [shQ.question_id]: "5" } });
  // Giam thi cap PIN 6 so + bu 180 giay
  const rPin = await api("POST", `/v1/sessions/${sessId}/transfer-pin`, tokA_Proc, { compensate_sec: 180 });
  // May moi nhan phien bang PIN -> may cu bi thu hoi ngay lap tuc (409)
  const rClaim = await api("POST", `/v1/sessions/${sessId}/claim-transfer`, tokA_Stu1, { pin: rPin.json.pin });
  const rOldRevoked = await api("POST", `/v1/sessions/${sessId}/heartbeat`, tokA_Stu1, { lease_id: oldLease, draft_answers: {} });

  // Doi quy che song cua truong sang tf_mode=even sau khi da niem phong de -> cham bai van phai theo policy_snapshot (progressive: dung 2 y = 0.25d!)
  await api("POST", "/v1/policies/scoring_policy", tokA_Board, {
    scope_id: "school",
    policy_version: "2028.1",
    payload: { mc_pts: 0.5, tf_mode: "even", tf_max_pts: 2.0, short_pts: 2.0 }
  });
  // Nop bai tren may moi: tra loi dung 2/4 y cua TF (progressive=0.25d) + dung Short ("5"=0.5d) -> tong = 0.75d (khong bi nhiem 2028.1!)
  const rSub = await api("POST", `/v1/sessions/${sessId}/submit`, tokA_Stu1, {
    lease_id: rClaim.json.lease_id,
    answers: { [tfQ.question_id]: [true, false, false, true] } // dung y 1 & 2, sai y 3 & 4 => 2 y dung => 0.25d progressive
  });
  check(
    "S6: Khoa Phien don + PIN 6 so (khoa may cu 409, khoi phuc nhap & +180s) + Thuy van an + Cham theo Policy Snapshot bat bien (0.25 TF + 0.5 Short = 0.75d)",
    rHb1.status === 200 && /^\d{6}$/.test(rPin.json.pin) && rClaim.status === 200 &&
    rClaim.json.extra_time_sec === 180 && rClaim.json.draft_answers[shQ.question_id] === "5" &&
    rOldRevoked.status === 409 && String(rStuShift1Ok.json.watermark_code || "").startsWith("ES7-8A01-") &&
    rSub.status === 200 && rSub.json.submission.total_score === 0.75,
    JSON.stringify({ pin: rPin.json && rPin.json.pin, revoked: rOldRevoked.status, score: rSub.json && rSub.json.submission && rSub.json.submission.total_score })
  );

  // S7: GVCN 2 luong song song (Dot khao sat + GVBM gan de) + Bao cao da mon + Nhap/Xuat VnEdu/SMAS
  const rCamp = await api("POST", "/v1/homeroom/campaigns", tokA_GVCN, { class_id: "8A", title: "Khao sat Giua ky 8A" });
  const rAtt  = await api("POST", `/v1/homeroom/campaigns/${rCamp.json.campaign_id}/attach`, tokA_Dept, { subject_code: "TOAN", vault_id: vaultIdA });
  const rRost = await api("POST", "/v1/interop/rosters/import", tokA_Board, { csv: "SBD,Họ và tên,Lớp,Ngày sinh\n8A01,Nguyễn Văn An,8A,12/05/2013\n8A02,Trần Thị Bình,8A,20/08/2013" });
  const rExp  = await api("GET", `/v1/interop/grades/export?vault_id=${vaultIdA}&class_id=8A&column=GK1`, tokA_Board);
  const rAna  = await api("GET", "/v1/analytics/homeroom/8A", tokA_GVCN);
  check(
    "S7: GVCN 2 luong + Bao cao da mon lop 8A (0 byte de mat) + Nhap danh sach & Xuat diem Excel VnEdu/SMAS",
    rCamp.status === 201 && rAtt.status === 200 && rRost.json.imported_students === 2 &&
    rExp.status === 200 && rExp.text.includes("Nguyễn Văn An") && rExp.text.includes("0.75") &&
    rAna.status === 200 && rAna.json.submission_count === 1 && !rAna.text.includes("SECRET_"),
    JSON.stringify({ camp: rCamp.status, att: rAtt.status, anaSubs: rAna.json && rAna.json.submission_count })
  );

  // S8: Kiem toan tinh Schema PostgreSQL RLS (001_v70_core_rls.sql)
  const sqlTxt = fs.readFileSync(path.join(root, "services/cloud-core/sql/001_v70_core_rls.sql"), "utf8");
  const hasAllTables = ["qbank_meta", "qbank_content", "qbank_keys", "exam_vaults", "exam_sessions", "submissions", "audit_logs"].every(t => sqlTxt.includes(`CREATE TABLE IF NOT EXISTS ${t}`));
  const hasForceRls = sqlTxt.includes("ENABLE ROW LEVEL SECURITY") && sqlTxt.includes("FORCE ROW LEVEL SECURITY") && sqlTxt.includes("app.current_school_id") && sqlTxt.includes("es_deny_audit_mutation");
  check(
    "S8: Luoc do PostgreSQL RLS (001_v70_core_rls.sql) du 3 bang Split-Node, FORCE RLS theo app.current_school_id & trigger chan sua audit_logs",
    hasAllTables && hasForceRls
  );
} finally {
  server.close();
}

console.log(`\n=== KET QUA CONG 7 (SECURITY, RLS & CLOUD CORE): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);