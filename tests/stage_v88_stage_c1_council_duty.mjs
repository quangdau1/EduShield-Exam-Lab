// EduShield v8.8 Stage C1 Gate — Exam Council Room Plans, Direct Word Vault & Dynamic PROCTOR_DUTY_LOCK
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const SECRET = "test-v88-c1-secret";
const SCHOOL_A = "11111111-1111-4111-8111-111111111111";
const SCHOOL_B = "22222222-2222-4222-8222-222222222222";

const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: SECRET });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

function tok(claims) { return signJwt({ academic_year_id: "2026-2027", ...claims }, SECRET, 3600); }
async function req(method, path, token, body = null) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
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

console.log("=== KIEM DINH GIAI DOAN C1: HOI DONG THI CHUNG, DE WORD TRUC TIEP & PROCTOR_DUTY_LOCK ===");

try {
  const tCouncilA = tok({ uid: "council_a", name: "Hoi dong A", school_id: SCHOOL_A, scopes: ["school_admin", "exam_board"] });
  const tCouncilB = tok({ uid: "council_b", name: "Hoi dong B", school_id: SCHOOL_B, scopes: ["school_admin", "exam_board"] });
  const tGvToanA  = tok({ uid: "gv_shared_1", name: "Co Lan (Toan)", school_id: SCHOOL_A, scopes: ["examiner", "dept_lead", "proctor"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
  const tGvVanA   = tok({ uid: "gv_van_a", name: "Thay Hung (Van)", school_id: SCHOOL_A, scopes: ["examiner", "proctor"], subject_groups: ["NGUVAN"], teaching_scopes: ["NGUVAN:8"] });
  const tGvSchoolB = tok({ uid: "gv_shared_1", name: "GV cung UID Truong B", school_id: SCHOOL_B, scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

  // Khai bao nhom mon Toan co Co Lan
  await req("POST", "/v1/qbank/groups/members", tCouncilA, {
    subject_group: "TOAN",
    members: [{ user_uid: "gv_shared_1", display_name: "Co Lan", is_active: true }]
  });
  // Co Lan co san 1 cau Tang 1
  await req("POST", "/v1/qbank/personal/import", tGvToanA, {
    subject_group: "TOAN", grade: 8,
    items: [{ type: "mc", level: "NB", stem_html: "2 + 2 = ?", options: ["3", "4", "5", "6"], correct_index: 1 }]
  });

  // C1-1: Luu & co lap so do phan phong co dinh
  const rp = await req("POST", "/v1/council/room-plans", tCouncilA, {
    title: "Ky thi Giua HK1 Khoi 8",
    rooms: [
      { room_label: "P01", students: [{ sbd: "8001", name: "Nguyen An", class_id: "8A" }] },
      { room_label: "P02", students: [{ sbd: "8002", name: "Tran Binh", class_id: "8B" }] }
    ]
  });
  const rpListA = await req("GET", "/v1/council/room-plans", tCouncilA);
  const rpListB = await req("GET", "/v1/council/room-plans", tCouncilB);
  check(
    "C1-1: Phan phong co dinh 1 lan dung nhieu mon & co lap RLS Truong B (0 so do)",
    rp.status === 201 && rpListA.data.count === 1 && rpListA.data.items[0].total_students === 2 && rpListB.data.count === 0,
    JSON.stringify({ st: rp.status, a: rpListA.data.count, b: rpListB.data.count })
  );

  // C1-2: Lap Ket sat Nguon 2 (1 tep Word chuan hoa) — STRICT_BLIND, 0 byte lo, KHONG tron vao Tang 1/2/3
  const dw = await req("POST", "/v1/vaults/assemble-direct-word", tCouncilA, {
    title: "Thi chung GK1 Toan 8 (De Word)",
    subject_code: "TOAN",
    grade: 8,
    codes_per_shift: 2,
    duration_min: 45,
    visibility_mode: "STRICT_BLIND",
    items: [
      { type: "mc", level: "NB", stem_html: "Nghiệm của x - 5 = 0 là?", options: ["x=3", "x=5", "x=-5", "x=0"], correct_index: 1 },
      { type: "mc", level: "TH", stem_html: "Giá trị của 3^2 + 4^2 bằng?", options: ["12", "25", "49", "14"], correct_index: 1 }
    ]
  });
  const vaultId = dw.data.vault_id;
  const roomCode = dw.data.room_code;
  const t3Check = await req("GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8", tCouncilA);
  const noLeakReceipt = !JSON.stringify(dw.data).includes("Nghiệm của x - 5");
  check(
    "C1-2: Lap Ket sat Nguon 2 (1 tep Word) sinh 2 ma de, STRICT_BLIND 0 byte lo, KHONG tron vao Ngan hang 3 Tang",
    dw.status === 201 && vaultId && roomCode && dw.data.shifts[0].exam_codes.length === 2 && noLeakReceipt && t3Check.data.count === 0,
    JSON.stringify({ st: dw.status, codes: dw.data.shifts?.[0]?.exam_codes, t3: t3Check.data.count, noLeakReceipt })
  );

  // C1-3: Phan cong Giam thi & Tu canh bao trung mon (Co Lan day Toan -> conflict=true; Thay Hung day Van -> conflict=false)
  const assign = await req("POST", "/v1/duty/assign", tCouncilA, {
    vault_id: vaultId,
    shift_no: 1,
    subject_code: "TOAN",
    assignments: [
      { room_label: "P01", proctor_uid: "gv_shared_1", proctor_name: "Co Lan" },
      { room_label: "P02", proctor_uid: "gv_van_a", proctor_name: "Thay Hung", proctor_subjects: ["NGUVAN"] }
    ]
  });
  const lanDuty = assign.data.items.find(x => x.proctor_uid === "gv_shared_1");
  const hungDuty = assign.data.items.find(x => x.proctor_uid === "gv_van_a");
  check(
    "C1-3: Phan cong Giam thi tu canh bao trung mon (GV Toan coi Toan -> conflict=true; GV Van -> false)",
    assign.status === 201 && lanDuty.conflict_warning === true && hungDuty.conflict_warning === false && lanDuty.status === "SCHEDULED",
    JSON.stringify({ lan: lanDuty?.conflict_warning, hung: hungDuty?.conflict_warning })
  );

  // C1-4: Hoi dong bam Phat de ca 1 (release-shift) -> Tu dong kich hoat PROCTOR_DUTY_LOCK (ACTIVE)
  const rel = await req("POST", `/v1/vaults/${vaultId}/release-shift`, tCouncilA, { shift_no: 1 });
  const mySt = await req("GET", "/v1/duty/my-status", tGvToanA);
  check(
    "C1-4: Phat de ca thi tu dong kich hoat PROCTOR_DUTY_LOCK = ACTIVE cho Giam thi duoc phan cong",
    rel.status === 200 && mySt.status === 200 && mySt.data.locked === true && mySt.data.active_duty.room_label === "P01",
    JSON.stringify({ rel: rel.status, mySt: mySt.data })
  );

  // C1-5: Trong ca coi thi, GV van goi duoc API Giam thi nhung bi chan 403 PROCTOR_DUTY_LOCKED o Ngan hang / Xem de / Cham bai
  const okSessions = await req("GET", `/v1/sessions?vault_id=${vaultId}`, tGvToanA);
  const blkQbank1 = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tGvToanA);
  const blkQbank2 = await req("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tGvToanA);
  const blkPreview = await req("GET", `/v1/vaults/${vaultId}/preview?shift_no=1`, tGvToanA);
  const blkGrading = await req("GET", `/v1/grading/queue?vault_id=${vaultId}`, tGvToanA);
  check(
    "C1-5: PROCTOR_DUTY_LOCK cho phep coi thi (200) nhung chan cung 403 Ngan hang (T1/T2), Xem truoc de & Cham bai",
    okSessions.status === 200 &&
    blkQbank1.status === 403 && blkQbank1.data.error === "PROCTOR_DUTY_LOCKED" &&
    blkQbank2.status === 403 && blkQbank2.data.error === "PROCTOR_DUTY_LOCKED" &&
    blkPreview.status === 403 && blkPreview.data.error === "PROCTOR_DUTY_LOCKED" &&
    blkGrading.status === 403 && blkGrading.data.error === "PROCTOR_DUTY_LOCKED",
    JSON.stringify({ s: okSessions.status, q1: blkQbank1.status, q2: blkQbank2.status, pv: blkPreview.status, gr: blkGrading.status })
  );

  // C1-6: Co lap RLS — GV cung UID o Truong B KHONG bi khoa theo lich coi thi cua Truong A
  const okSchoolB = await req("GET", "/v1/qbank/tier/personal", tGvSchoolB);
  check(
    "C1-6: Co lap đa truong — Khoa coi thi o Truong A khong anh huong GV cung UID o Truong B",
    okSchoolB.status === 200 && okSchoolB.data.ok === true
  );

  // C1-7: Hoc sinh thi & nop bai tren Ket sat Nguon 2 (Word truc tiep) -> tu dong cham diem chuan
  const join = await req("POST", "/v1/sessions/join-room", null, { room_code: roomCode, student_sbd: "8001", class_id: "8A", device_id: "dev_8001" });
  const stuTok = join.data.student_token;
  const sid = join.data.session_id;
  // Chon dung dap an (x=5 va 25) dua tren noi dung clean_questions da dao
  const answers = {};
  for (const q of (join.data.questions || [])) {
    const idx = (q.options_json || []).findIndex(o => String(o).includes("x=5") || String(o).includes("25"));
    answers[q.question_id] = idx >= 0 ? idx : 0;
  }
  const sub = await req("POST", `/v1/sessions/${sid}/submit`, stuTok, { lease_id: join.data.lease_id, answers });
  const objScore = Number(sub.data?.objective_score ?? sub.data?.submission?.objective_score ?? -1);
  const bd = sub.data?.breakdown || sub.data?.submission?.breakdown || [];
  const allFullCredit = !Array.isArray(bd) || !bd.length || bd.every(x => Number(x.earned || x.score || 0) > 0);
  check(
    "C1-7: Hoc sinh vao thi & nop bai tren Ket sat Nguon 2 (De Word) -> cham dung 2/2 cau (0.50d theo 0.25d/cau MC)",
    (join.status === 200 || join.status === 201) && (sub.status === 200 || sub.status === 201) && objScore === 0.5 && allFullCredit,
    JSON.stringify({ joinSt: join.status, subSt: sub.status, objScore, bd })
  );

  // C1-8: Hoi dong giai phong ca coi thi -> Khoi phuc ngay quyen vao Ngan hang & Cham bai cho Co Lan
  const unlk = await req("POST", "/v1/duty/release", tCouncilA, { vault_id: vaultId });
  const afterQ1 = await req("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tGvToanA);
  const afterMySt = await req("GET", "/v1/duty/my-status", tGvToanA);
  check(
    "C1-8: Giai phong ca coi thi (POST /v1/duty/release) -> mo khoa ngay lap tuc (200 OK)",
    unlk.status === 200 && unlk.data.count === 2 && afterQ1.status === 200 && afterQ1.data.count === 1 && afterMySt.data.locked === false,
    JSON.stringify({ unlk: unlk.data.count, afterQ1: afterQ1.status, locked: afterMySt.data.locked })
  );
} finally {
  server.close();
}

console.log(`=== KET QUA GIAI DOAN C1: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
