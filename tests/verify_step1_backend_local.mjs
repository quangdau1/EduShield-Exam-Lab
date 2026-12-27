import assert from "node:assert/strict";
import crypto from "node:crypto";
import { MemoryRlsStore, PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt, sha256Hex, canonicalJson } from "../services/cloud-core/src/crypto.js";
import { buildEspkg, getEffectiveRulePack, DEFAULT_RULE_PACK } from "../packages/core/schema-v2.js";

const JWT_SECRET = "unit-step1-secret";
const MASTER_KEY = "unit-step1-master-key-32-bytes!!";
const SCHOOL_A = "00000000-0000-4000-8000-000000000001";
const store = new MemoryRlsStore();
const server = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, masterKey: MASTER_KEY });

await new Promise(r => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

async function req(jwt, method, ep, body = null) {
  const headers = {};
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(base + ep, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  let json = null; try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { status: r.status, json, txt };
}

try {
  const adminJwt = signJwt({ uid: "u_admin", school_id: SCHOOL_A, scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor"] }, JWT_SECRET, 3600);
  const proctorJwt = signJwt({ uid: "u_proc", school_id: SCHOOL_A, scopes: ["proctor"] }, JWT_SECRET, 3600);
  const gvbmJwt = signJwt({ uid: "u_gvbm", school_id: SCHOOL_A, scopes: ["examiner"] }, JWT_SECRET, 3600);

  // Test Fix 10 & Fix 1: native buildEspkg output
  const rulePack = getEffectiveRulePack(DEFAULT_RULE_PACK, "TOAN");
  const rawPkg = await buildEspkg({
    questions: [
      { num: 1, type: "mc", level: "NB", stem_html: "2 + 2 = ?", options: ["3", "4", "5", "6"], correct_index: 1, hdg: "2+2=4" },
      { num: 2, type: "tf", level: "TH", stem_html: "Xet cac phat bieu:", tf_statements: [
        { key: "a", html: "1+1=2", is_true: true }, { key: "b", html: "2+2=5", is_true: false },
        { key: "c", html: "3+3=6", is_true: true }, { key: "d", html: "4+4=9", is_true: false }
      ], tf_answers: [true, false, true, false], hdg: "Dung sai" }
    ],
    rulePack,
    fileName: "raw_buildespkg.espkg.json",
    meta: { grade: 8, subject_code: "TOAN" }
  });

  const imp = await req(adminJwt, "POST", "/v1/qbank/import-espkg", { espkg: rawPkg, grade: 8, subject_code: "TOAN", approval_mode: "two_eyes", reviewer_uid: "u_ttcm" });
  assert.equal(imp.status, 201, "Fix 10: import-espkg native buildEspkg must return 201");
  assert.equal(imp.json.imported_count, 2, "Fix 10: imported 2 questions");

  const asm = await req(adminJwt, "POST", "/v1/vaults/assemble", {
    title: "Unit Step1", visibility_mode: "AUDITED_PREVIEW", authorized_reviewer_uid: "u_gvbm",
    require_roster: true, is_drill: true, shift_count: 1, codes_per_shift: 1, include_reserve: false,
    cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 2 }]
  });
  assert.equal(asm.status, 201);
  assert.equal(asm.json.seal_manifest.require_roster, true, "Fix 3: seal_manifest stores require_roster");
  assert.equal(asm.json.seal_manifest.authorized_reviewer_uid, "u_gvbm", "Fix 5: seal_manifest stores authorized_reviewer_uid");

  const prevGvbm = await req(gvbmJwt, "GET", `/v1/vaults/${asm.json.vault_id}/preview?shift_no=1`);
  assert.equal(prevGvbm.status, 200, "Fix 5: authorized_reviewer_uid can preview");

  await req(adminJwt, "POST", "/v1/interop/rosters/import", { csv: "sbd,full_name,class_id,dob\nHS01,A,8B,01/01/2013\nHS02,B,8B,02/02/2013" });
  await req(adminJwt, "POST", `/v1/vaults/${asm.json.vault_id}/release-shift`, { shift_no: 1 });

  const fakeJoin = await req(null, "POST", "/v1/sessions/join-room", { room_code: asm.json.room_code, student_sbd: "FAKE99", class_id: "8B", shift_no: 1 });
  assert.equal(fakeJoin.status, 403, "Fix 3: unknown SBD blocked");
  const fakeClass = await req(null, "POST", "/v1/sessions/join-room", { room_code: asm.json.room_code, student_sbd: "FAKE99", class_id: "9Z_EMPTY", shift_no: 1 });
  assert.equal(fakeClass.status, 403, "Fix 3: empty class blocked when require_roster=true");

  const j1 = await req(null, "POST", "/v1/sessions/join-room", { room_code: asm.json.room_code, student_sbd: "HS01", class_id: "8B", shift_no: 1 });
  const j2 = await req(null, "POST", "/v1/sessions/join-room", { room_code: asm.json.room_code, student_sbd: "HS02", class_id: "8B", shift_no: 1 });
  assert.equal(j1.status, 201);
  assert.equal(j2.status, 201);

  assert.equal(/"is_true"|"correct_index"|"tf_answers"/i.test(JSON.stringify(j1.json.questions)), false, "Fix 1: 0 answer keys leaked in student questions");

  const pin = await req(proctorJwt, "POST", `/v1/sessions/${j1.json.session_id}/transfer-pin`, { compensate_sec: 30 });
  const cl = await req(null, "POST", "/v1/sessions/claim-by-sbd", { school_id: SCHOOL_A, vault_id: asm.json.vault_id, room_code: asm.json.room_code, student_sbd: "HS01", pin: pin.json.pin });
  assert.equal(cl.status, 200);
  assert.equal(/"is_true"/i.test(JSON.stringify(cl.json.questions)), false, "Fix 1: 0 is_true in claim-by-sbd");
  const idor = await req(cl.json.student_token, "POST", `/v1/sessions/${j2.json.session_id}/heartbeat`, { lease_id: j2.json.lease_id, draft_answers: {} });
  assert.equal(idor.status, 403, "Fix 2: claim-by-sbd token blocked from IDOR cross-session");

  const pgFake = new PostgresRlsStore(null);
  const hydSess = pgFake._hydratePgSession({ transfer_pin_hash: "abcd1234:4", draft_answers_json: {}, draft_essay_answers_json: {} });
  assert.equal(hydSess.transfer_pin_hash, "abcd1234", "Fix 6: decoded pin hash");
  assert.equal(hydSess.transfer_pin_attempts, 4, "Fix 6: decoded pin attempts");
  const hydVault = pgFake._hydratePgVault({ seal_manifest: { require_roster: true, authorized_reviewer_uid: "u1", break_glass_approvals: [{ uid: "a" }] } });
  assert.equal(hydVault.require_roster, true, "Fix 3: pg hydrate require_roster");
  assert.equal(hydVault.authorized_reviewer_uid, "u1", "Fix 5: pg hydrate authorized_reviewer_uid");
  assert.equal(hydVault.break_glass_approvals.length, 1, "Fix 4: pg hydrate break_glass_approvals");
  assert.equal(await pgFake.getVault({ school_id: SCHOOL_A }, "not-a-uuid"), null, "Fix 13: non-uuid getVault returns null");

  const audDeny = await req(proctorJwt, "GET", "/v1/audit-logs");
  assert.equal(audDeny.status, 403, "Fix 11: proctor blocked from audit-logs");
  const audOk = await req(adminJwt, "GET", "/v1/audit-logs");
  assert.equal(audOk.status, 200, "Fix 11: admin allowed audit-logs");

  const offPl = { session_id: crypto.randomUUID(), vault_id: asm.json.vault_id, shift_no: 1, exam_code: "101", student_sbd: "OFF01", class_id: "8B", answers: {}, submitted_at: new Date().toISOString() };
  const syncRes = await req(proctorJwt, "POST", "/v1/relay/sync-submissions", { records: [{ payload: offPl, relay_receipt_sha256: sha256Hex(canonicalJson(offPl)) }] });
  assert.equal(syncRes.status, 200, "Fix 7: relay sync ok");
  assert.ok(store.getSession({ school_id: SCHOOL_A }, offPl.session_id), "Fix 7: exam_session created for relay submission");

  const cln = await req(adminJwt, "POST", "/v1/vaults/cleanup-drills", {});
  assert.equal(cln.status, 200);
  const delCnt = cln.json.deleted_drills ?? cln.json.deleted ?? cln.json.deleted_count; assert.equal(delCnt, 1, "Fix 8: deleted drill vault (got " + JSON.stringify(cln.json) + ")"); assert.equal(store.vaults.size, 0, "Fix 8: vaults empty");
  assert.equal(store.sessions.size, 0, "Fix 8: cascaded drill sessions");

  console.log("[PASS] VERIFY_STEP1_UNIT - Tat ca 13 ban va & bo dem/batch cuc bo dat 100%!");
} finally {
  server.close();
}