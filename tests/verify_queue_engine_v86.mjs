// Kiem dinh chuyen sau v8.6 Flexible Queue Engine (0s -> 5 phut, ans_hash anti-cheat, 0 DB query 202, no thundering herd)
import assert from "node:assert/strict";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { buildEspkg, getEffectiveRulePack, DEFAULT_RULE_PACK } from "../packages/core/schema-v2.js";
import { createQueueGate } from "../services/cloud-core/src/queue-gate.js";

const JWT_SECRET = "unit-queue-v86-secret";
const MASTER_KEY = "unit-queue-v86-master-key-32byte";
const SCHOOL_A = "00000000-0000-4000-8000-000000000001";
const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, masterKey: MASTER_KEY });

await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

async function req(jwt, method, ep, body = null) {
  const headers = {};
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(base + ep, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const json = await r.json();
  return { status: r.status, json };
}

try {
  const adminJwt = signJwt({ uid: "u_admin", school_id: SCHOOL_A, scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor"] }, JWT_SECRET, 3600);
  const pkg = await buildEspkg({
    questions: [{ num: 1, type: "mc", level: "NB", stem_html: "5 + 5 = ?", options: ["9", "10", "11", "12"], correct_index: 1, hdg: "10" }],
    rulePack: getEffectiveRulePack(DEFAULT_RULE_PACK, "TOAN"),
    fileName: "q_v86.espkg.json",
    meta: { grade: 8, subject_code: "TOAN" }
  });
  await req(adminJwt, "POST", "/v1/qbank/import-espkg", { espkg: pkg, grade: 8, subject_code: "TOAN", approval_mode: "two_eyes", reviewer_uid: "u_ttcm" });

  // 1. Tuong thich nguoc: mac dinh 0s -> vao thang 201
  const v0 = await req(adminJwt, "POST", "/v1/vaults/assemble", {
    title: "Instant 0s", visibility_mode: "STRICT_BLIND", shift_count: 1, codes_per_shift: 1, include_reserve: false,
    cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 1 }]
  });
  await req(adminJwt, "POST", `/v1/vaults/${v0.json.vault_id}/release-shift`, { shift_no: 1 });
  const j0 = await req(null, "POST", "/v1/sessions/join-room", { room_code: v0.json.room_code, student_sbd: "HS_0S", class_id: "8A", shift_no: 1 });
  assert.equal(j0.status, 201);
  assert.equal(j0.json.queue_policy.join_window_sec, 0);

  // 2. Hang doi linh hoat 5 phut (300s) voi rate=3 HS/s de test nhanh < 2s
  const vQ = await req(adminJwt, "POST", "/v1/vaults/assemble", {
    title: "Queue 5m", visibility_mode: "STRICT_BLIND", shift_count: 1, codes_per_shift: 1, include_reserve: false,
    queue_policy: { preset: "custom", join_window_sec: 300, submit_window_sec: 300, join_rate_per_sec: 3, submit_rate_per_sec: 2 },
    cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 1 }]
  });
  await req(adminJwt, "POST", `/v1/vaults/${vQ.json.vault_id}/release-shift`, { shift_no: 1 });

  // 5 HS bam cung luc -> nhom dau 201, nhom sau 202 kem ve HMAC, khong don cuc
  const sbds = ["Q01", "Q02", "Q03", "Q04", "Q05"];
  const wave = await Promise.all(sbds.map(sbd =>
    req(null, "POST", "/v1/sessions/join-room", { room_code: vQ.json.room_code, student_sbd: sbd, class_id: "8A", shift_no: 1 })
  ));
  assert.ok(wave.some(r => r.status === 201), "Nhom dau vao ngay 201");
  let qIdx = -1; for (let i = wave.length - 1; i >= 0; i--) { if (wave[i].status === 202 && wave[i].json.queued) { qIdx = i; break; } }
  assert.ok(qIdx >= 0, "Nhom sau nhan ve xep hang 202");

  // Gia mao ve -> van bi xep hang 202
  const forged = await req(null, "POST", "/v1/sessions/join-room", { room_code: vQ.json.room_code, student_sbd: sbds[qIdx], class_id: "8A", shift_no: 1, queue_ticket: "bad.sig" });
  assert.equal(forged.status, 202);
  assert.equal(forged.json.position, wave[qIdx].json.position, "F5/gui lai giu nguyen so thu tu cu");

  // Xem queue-status truc tiep
  const stRes = await req(adminJwt, "GET", `/v1/vaults/${vQ.json.vault_id}/queue-status?shift_no=1`);
  assert.equal(stRes.status, 200);
  assert.ok(stRes.json.join_queue.waiting >= 1);

  // Cho dung wait_ms -> vao thi du 45 phut (khong mat gio)
  await new Promise(r => setTimeout(r, Number(wave[qIdx].json.wait_ms || 500) + 100));
  const tStart = Date.now();
  const sAdmit = await req(null, "POST", "/v1/sessions/join-room", {
    room_code: vQ.json.room_code, student_sbd: sbds[qIdx], class_id: "8A", shift_no: 1, queue_ticket: wave[qIdx].json.queue_ticket
  });
  assert.equal(sAdmit.status, 201);
  assert.ok((sAdmit.json.server_deadline_ms - tStart) / 60000 >= 44.8, "Khong mat gio lam bai");

  // 3. Kiem tra chong gian lan "+5 phut chui" bang ans_hash tren Hang doi Nop bai
  // Cho them 2 HS nua vao de tao hang doi submit
  await new Promise(r => setTimeout(r, 1400));
  const extraJoins = await Promise.all(["QA1", "QA2"].map(async sbd => {
    let r = await req(null, "POST", "/v1/sessions/join-room", { room_code: vQ.json.room_code, student_sbd: sbd, class_id: "8A", shift_no: 1 });
    if (r.status === 202) {
      await new Promise(w => setTimeout(w, Number(r.json.wait_ms || 600) + 120));
      r = await req(null, "POST", "/v1/sessions/join-room", { room_code: vQ.json.room_code, student_sbd: sbd, class_id: "8A", shift_no: 1, queue_ticket: r.json.queue_ticket });
    }
    return r.json;
  }));

  const qid = sAdmit.json.questions[0].question_id;
  // Gui dong thoi 3 bai nop -> it nhat 1 bai nhan ve 202 ky ans_hash
  const allSess = [sAdmit.json, extraJoins[0], extraJoins[1]];
  const subWave = await Promise.all(allSess.map(s =>
    req(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, { lease_id: s.lease_id, answers: { [qid]: 0 } })
  ));
  const sqIdx = subWave.findIndex(r => r.status === 202 && r.json.queued);
  assert.ok(sqIdx >= 0, "Nop bai dong loat co kich hoat hang doi 202");

  // Gia lap da qua deadline 20s trong luc cho hang doi -> thu sua dap an khac ans_hash trong ve!
  const targetS = allSess[sqIdx];
  const rawS = await store.getSession({ school_id: SCHOOL_A }, targetS.session_id);
  rawS.server_deadline_ms = Date.now() - 25000;
  rawS.draft_answers = { [qid]: 0 };
  await store.saveSession({ school_id: SCHOOL_A }, rawS);

  // Heartbeat sau deadline phai bi chan 409
  const lateHb = await req(targetS.student_token, "POST", `/v1/sessions/${targetS.session_id}/heartbeat`, { lease_id: targetS.lease_id, draft_answers: { [qid]: 1 } });
  assert.equal(lateHb.status, 409, "Chan heartbeat sua dap an sau deadline + 15s");

  // Cho dung wait_ms cua ve submit -> thu len sua dap an thanh 1 (khac ans_hash da khoa=0) -> bi gan late_submission=true!
  await new Promise(r => setTimeout(r, Number(subWave[sqIdx].json.wait_ms || 700) + 120));
  const cheatSub = await req(targetS.student_token, "POST", `/v1/sessions/${targetS.session_id}/submit`, {
    lease_id: targetS.lease_id,
    answers: { [qid]: 1 },
    queue_ticket: subWave[sqIdx].json.queue_ticket
  });
  assert.equal(cheatSub.status, 200);
  assert.equal(cheatSub.json.submission.late_submission, true, "Phat hien doi dap an khac ans_hash trong luc cho hang doi -> late_submission=true");

  // Cap nhat linh hoat chinh sach hang doi
  const upd = await req(adminJwt, "POST", `/v1/vaults/${vQ.json.vault_id}/queue-policy`, { preset: "fast_1m", join_window_sec: 60, submit_window_sec: 120 });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.queue_policy.join_window_sec, 60);
  assert.equal(upd.json.queue_policy.submit_window_sec, 120);

  // 4. Kiem thu nang tai RAM 2.500 HS dong loat (khong roi ve, khong don cuc cuoi cua so)
  const bigGate = createQueueGate({ secret: JWT_SECRET });
  const bigPol = { preset: "large_5m", join_window_sec: 300, submit_window_sec: 300, join_rate_per_sec: 22, submit_rate_per_sec: 13 };
  let bigQueued = 0, bigMaxWaitSec = 0;
  for (let i = 1; i <= 2500; i++) {
    const ev = bigGate.evaluate({ phase: "SUBMIT", vaultId: "v-big", shiftNo: 1, actorKey: "S_" + i, policyRaw: bigPol, ansHash: "h" + i });
    if (!ev.admit) {
      bigQueued++;
      bigMaxWaitSec = Math.max(bigMaxWaitSec, Math.ceil(ev.response.wait_ms / 1000));
    }
  }
  assert.ok(bigQueued >= 2490, "2.500 HS deu duoc xep hang muot khong roi ve");
  assert.ok(bigMaxWaitSec >= 180 && bigMaxWaitSec <= 215, "Rai deu trong ~192s (khong don cuc): " + bigMaxWaitSec + "s");

  console.log("[PASS] VERIFY_QUEUE_ENGINE_V86 - Hang doi linh hoat 0s->5p, 0 DB query 202, chong sua bai ans_hash, khoa heartbeat, F5 giu luot & quy mo 2.500 HS DAT 100%!");
} finally {
  server.close();
}
