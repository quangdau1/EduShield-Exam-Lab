// EduShield v9.0 — Round 22: Hard Student Quota Lock & Automatic Subscription Status Guard (GRACE / EXPIRED / SUSPENDED)
import assert from "node:assert/strict";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const JWT_SECRET = "v90-r22-quota-expiry-test-secret";

async function reqJson(base, method, p, { token, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(base + p, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

function makeStudents(start, count) {
  const out = [];
  for (let i = start; i < start + count; i++) {
    out.push({
      student_code: "HS" + String(i).padStart(4, "0"),
      full_name: "Hoc sinh thu " + i,
      class_name: "8A1",
      grade: 8
    });
  }
  return out;
}

async function run() {
  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  assert.ok(server && typeof server.listen === "function", "createCloudCoreServer must expose http.Server");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  try {
    const saToken = signJwt({ uid: "sa-root", email: "sa@edushield.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);

    // 1. Tao don vi moi voi han muc max_students = 3
    const createRes = await reqJson(base, "POST", "/v1/platform/saas/tenants", {
      token: saToken,
      body: {
        tenant_type: "ORGANIZATION",
        school_name: "THCS Kiem thu Han muc R22",
        plan_code: "SCHOOL_STD",
        subscription_status: "ACTIVE",
        days: 30,
        max_students: 3,
        contact_name: "Thay Hieu Truong",
        contact_phone: "0912000111",
        contact_email: "ht.r22@edu.vn"
      }
    });
    assert.ok(createRes.status === 200 || createRes.status === 201, "Expected 200/201, got " + createRes.status);
    const schoolId = createRes.data.tenant.school_id;
    const admToken = signJwt({ uid: "adm-r22", email: "ht.r22@edu.vn", school_id: schoolId, scopes: ["school_admin"] }, JWT_SECRET, 3600);

    // Check 1: Nhap 3 HS (dung han muc) -> PASS, nhap them 2 HS (tong 5 > 3) -> 403 STUDENT_QUOTA_EXCEEDED
    const imp1 = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(1, 3) }
    });
    assert.equal(imp1.status, 200);

    const prevOver = await reqJson(base, "POST", "/v1/students/import/preview", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(4, 2) }
    });
    assert.equal(prevOver.status, 200);
    assert.equal(prevOver.data.quota.exceeded, true);
    assert.equal(prevOver.data.quota.max_students, 3);
    assert.equal(prevOver.data.quota.projected_students, 5);

    const impOver = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(4, 2) }
    });
    assert.equal(impOver.status, 403);
    assert.equal(impOver.data.error, "STUDENT_QUOTA_EXCEEDED");

    // Nang han muc len 10 -> nhap lai thanh cong
    const upg = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/extend`, {
      token: saToken,
      body: { add_days: 1, max_students: 10, reason: "Nang han muc HS" }
    });
    assert.equal(upg.status, 200);

    const impOk2 = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(4, 2) }
    });
    assert.equal(impOk2.status, 200);

    // Check 2: Trang thai GRACE (het han 2 ngay truoc, trong grace_days = 7) -> van cho ghi + header GRACE
    const graceDate = new Date(Date.now() - 2 * 86400000).toISOString();
    const toGrace = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/extend`, {
      token: saToken,
      body: { expires_at: graceDate, grace_days: 7, reason: "Mo phong an han" }
    });
    assert.equal(toGrace.status, 200);
    assert.equal(toGrace.data.tenant.effective_status, "GRACE");

    const graceRead = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", { token: admToken });
    assert.equal(graceRead.status, 200);
    assert.equal(graceRead.headers.get("x-edushield-subscription-status"), "GRACE");

    // Check 3: Trang thai EXPIRED (het han 30 ngay truoc) -> GET van cho doc, POST bi chan 402, Billing van tao don duoc
    const expiredDate = new Date(Date.now() - 30 * 86400000).toISOString();
    const toExp = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/extend`, {
      token: saToken,
      body: { expires_at: expiredDate, grace_days: 7, reason: "Mo phong het han" }
    });
    assert.equal(toExp.status, 200);
    assert.equal(toExp.data.tenant.effective_status, "EXPIRED");

    const expRead = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", { token: admToken });
    assert.equal(expRead.status, 200);
    assert.equal(expRead.headers.get("x-edushield-subscription-status"), "EXPIRED");

    const expWrite = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(6, 1) }
    });
    assert.equal(expWrite.status, 402);
    assert.equal(expWrite.data.error, "SUBSCRIPTION_EXPIRED");

    const billOrder = await reqJson(base, "POST", "/v1/billing/orders", {
      token: admToken,
      body: { plan_code: "SCHOOL_STD", months: 1 }
    });
    assert.ok(billOrder.status === 200 || billOrder.status === 201, "Expected 200/201, got " + billOrder.status);

    // Check 4: Trang thai SUSPENDED -> chan cung ca GET lan POST (403 TENANT_SUSPENDED), Billing van xem duoc
    const toSusp = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/status`, {
      token: saToken,
      body: { status: "SUSPENDED", reason: "Tam khoa vi pham" }
    });
    assert.equal(toSusp.status, 200);

    const suspRead = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", { token: admToken });
    assert.equal(suspRead.status, 403);
    assert.equal(suspRead.data.error, "TENANT_SUSPENDED");

    const suspBill = await reqJson(base, "GET", "/v1/billing/subscription", { token: admToken });
    assert.equal(suspBill.status, 200);
    const st = (suspBill.data.tenant && suspBill.data.tenant.effective_status) || (suspBill.data.subscription && suspBill.data.subscription.effective_status) || suspBill.data.effective_status;
    if (st) assert.equal(st, "SUSPENDED");

    // Check 5: Mo khoa + xac nhan don gia han -> phuc hoi ACTIVE -> ghi thanh cong
    const unlock = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/status`, {
      token: saToken,
      body: { status: "ACTIVE", reason: "Mo khoa sau thanh toan" }
    });
    assert.equal(unlock.status, 200);

    const conf = await reqJson(base, "POST", `/v1/platform/saas/orders/${encodeURIComponent(billOrder.data.order.order_id)}/confirm`, {
      token: saToken,
      body: { bank_tx_ref: "FT_R22_001" }
    });
    assert.equal(conf.status, 200);
    assert.equal(conf.data.tenant.effective_status, "ACTIVE");

    const afterRenewWrite = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "MERGE", students: makeStudents(6, 1) }
    });
    assert.equal(afterRenewWrite.status, 200);

    console.log("R22_QUOTA_AND_EXPIRY_GUARD: PASS (5/5: Quota 403, Grace Header, Expired 402/Read-Only, Suspended 403, Renew Recovery)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch((err) => { console.error("ROUND 22 FAIL:", err); process.exit(1); });
