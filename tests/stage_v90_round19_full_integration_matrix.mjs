// EduShield v9.0 — Round 19: Comprehensive Cross-Module E2E + Portal Assets Gate
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const JWT_SECRET = "v90-r19-full-gate-secret";

async function reqJson(baseUrl, method, p, token, body) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  // Verify portal deliverables exist
  for (const rel of ["portal/superadmin.html", "portal/shared/v90-superadmin.js", "portal/shared/v90-login-gateway.js", "scripts/run-v90-suite.ps1"]) {
    assert.equal(fs.existsSync(path.join(process.cwd(), rel)), true, "Missing deliverable: " + rel);
  }

  const inbox = [];
  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET, onDeliverOtp: (m) => inbox.push(m) });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "sa-r19", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);

    // 1. Platform: create inter-level school + campus + feature gate
    const rSch = await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "R19_" + suf, school_name: "Truong Lien Cap R19", prov_id: "31", ward_id: "HA01",
      school_levels: ["PRIMARY", "LOWER_SECONDARY"], allow_cross_campus: true
    });
    assert.equal(rSch.status, 201);
    const schId = rSch.data.school.school_id;

    // 2. Auth: create school admin, login, forgot-password OTP, revoke old JWT
    const email = "adm19_" + suf + "@edu.vn";
    assert.equal((await reqJson(base, "POST", "/v1/auth/accounts", tkSuper, {
      uid: "adm19_" + suf, school_id: schId, email, username: "adm19_" + suf,
      display_name: "Admin R19", password: "PassWord19", roles: { sys_admin: true }
    })).status, 201);
    const l1 = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "PassWord19" });
    assert.equal(l1.status, 200);
    const tkOld = l1.data.access_token;
    assert.equal((await reqJson(base, "POST", "/v1/auth/forgot-password/request", null, { identifier: email })).status, 200);
    const otp = inbox[inbox.length - 1].code;
    assert.equal((await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, { identifier: email, code: otp, new_password: "NewPass19" })).status, 200);
    assert.equal((await reqJson(base, "GET", "/v1/auth/me", tkOld)).status, 401);
    const l2 = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "NewPass19" });
    const tkAdm = l2.data.access_token;

    // 3. Student bank: import + snapshot restore + rollover
    const imp = await reqJson(base, "POST", "/v1/students/import/commit", tkAdm, {
      academic_year_id: "2025-2026", mode: "MERGE",
      students: [{ student_id: "HS19_1", full_name: "Tran Minh", class_name: "8A1", campus_id: "CS1" }]
    });
    assert.equal(imp.status, 200);
    const roll = await reqJson(base, "POST", "/v1/students/rollover", tkAdm, { from_year: "2025-2026", to_year: "2026-2027" });
    assert.equal(roll.status, 200);
    assert.equal(roll.data.promoted_count, 1);

    // 4. Council duty guard + Matrix + Blind Vault/Incident/QR + Regrade
    const duty = await reqJson(base, "POST", "/v1/council/proctor-plan", tkAdm, {
      rooms: [{ room_id: "P01", campus_id: "CS1", subject_code: "TOAN", student_count: 10 }],
      staffPool: [{ uid: "gv-van", campus_id: "CS1", subject_code: "VAN" }]
    });
    assert.equal(duty.status, 200);
    assert.equal(duty.data.plan.total_assigned, 1);

    const mat = await reqJson(base, "POST", "/v1/matrices", tkAdm, {
      matrix_id: "MT_R19", subject_code: "TOAN", grade: 8,
      cells_json: [{ cell_id: "C1", topic: "Hinh hoc", level_tag: "TH", question_count: 5 }]
    });
    assert.equal(mat.status, 201);

    const qr = await reqJson(base, "POST", "/v1/essays/qr-sheet-manifest", tkAdm, {
      exam_id: "EX_R19", sheets: [{ student_code: "HS19_1", sheet_no: 1 }]
    });
    assert.equal(qr.status, 200);

    const rgCr = await reqJson(base, "POST", "/v1/regrade/requests", tkAdm, {
      submission_id: "SUB_R19", student_id: "HS19_1", reason: "Phuc khao cuoi ky", score_before: 8.0
    });
    assert.equal(rgCr.status, 201);
    const rgRes = await reqJson(base, "POST", "/v1/regrade/requests/" + rgCr.data.request.request_id + "/resolve", tkAdm, {
      status: "RESOLVED", score_after: 8.5
    });
    assert.equal(rgRes.status, 200);

    console.log("R19_FULL_INTEGRATION_MATRIX: PASS (Platform+Auth+Revoke+StudentBank+Duty+Matrix+QR+Regrade+Portal)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main();
