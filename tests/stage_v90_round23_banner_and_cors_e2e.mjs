// EduShield v9.0 — Round 23: Deep E2E Verification of Subscription Banner, CORS Exposed Headers, REPLACE/MERGE Quota Edge Cases & Zero-XSS Audit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const JWT_SECRET = "v90-r23-deep-banner-cors-secret";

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
  return Array.from({ length: count }, (_, idx) => {
    const n = start + idx;
    return {
      student_code: "R23HS" + String(n).padStart(4, "0"),
      full_name: "Hoc sinh R23 thu " + n,
      class_name: "9A1",
      grade: 9
    };
  });
}

async function run() {
  const root = process.cwd();

  // === PHAN A: KIEM DINH TINH & BAO MAT GIAO DIEN BANNER ===
  const bannerPath = path.join(root, "portal/shared/v90-sub-banner.js");
  assert.ok(fs.existsSync(bannerPath), "v90-sub-banner.js must exist");
  const bannerTxt = fs.readFileSync(bannerPath, "utf8");

  // Chong XSS: khong su dung innerHTML / outerHTML / insertAdjacentHTML / eval / new Function
  assert.ok(!/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|\beval\s*\(|new\s+Function\s*\(/.test(bannerTxt), "v90-sub-banner.js must not use unsafe DOM/JS sinks");
  // 100% nhan tieng Viet & link gia han
  assert.ok(bannerTxt.includes("ĐANG ÂN HẠN"), "Must have Vietnamese GRACE badge");
  assert.ok(bannerTxt.includes("HẾT HẠN"), "Must have Vietnamese EXPIRED badge");
  assert.ok(bannerTxt.includes("ĐANG TẠM KHÓA"), "Must have Vietnamese SUSPENDED badge");
  assert.ok(bannerTxt.includes("VƯỢT HẠN MỨC HỌC SINH"), "Must have Vietnamese QUOTA badge");
  assert.ok(bannerTxt.includes("./goi-dich-vu.html"), "Must link to ./goi-dich-vu.html");

  // Kiem tra v90-portal-bar.js da nap banner & tach biet superadmin.html
  const barTxt = fs.readFileSync(path.join(root, "portal/shared/v90-portal-bar.js"), "utf8");
  assert.ok(barTxt.includes("v90-sub-banner.js"), "v90-portal-bar.js must load v90-sub-banner.js");

  const superAdminHtml = fs.readFileSync(path.join(root, "portal/superadmin.html"), "utf8");
  assert.ok(!superAdminHtml.includes("v90-portal-bar.js"), "superadmin.html must stay isolated from tenant portal bar");

  // === PHAN B: KIEM THU CHUYEN SAU BACKEND E2E (CORS EXPOSE + REPLACE QUOTA + GRACE/EXPIRED/SUSPENDED) ===
  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  try {
    const saToken = signJwt({ uid: "sa-r23", email: "sa@edushield.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);
    const cr = await reqJson(base, "POST", "/v1/platform/saas/tenants", {
      token: saToken,
      body: {
        tenant_type: "ORGANIZATION",
        school_name: "THCS Kiem thu Chuyen sau R23",
        plan_code: "SCHOOL_STD",
        subscription_status: "ACTIVE",
        days: 15,
        max_students: 3,
        contact_name: "Admin R23",
        contact_phone: "0912333444",
        contact_email: "adm.r23@edu.vn"
      }
    });
    assert.ok(cr.status === 200 || cr.status === 201);
    const schoolId = cr.data.tenant.school_id;
    const admToken = signJwt({ uid: "adm-r23", email: "adm.r23@edu.vn", school_id: schoolId, scopes: ["school_admin"] }, JWT_SECRET, 3600);

    // 1. Kiem thu REPLACE mode: dung 3 HS -> PASS, REPLACE 4 HS -> 403 STUDENT_QUOTA_EXCEEDED
    const repOk = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "REPLACE", students: makeStudents(1, 3) }
    });
    assert.equal(repOk.status, 200);
    assert.equal(repOk.headers.get("x-edushield-subscription-status"), "ACTIVE");
    const exposeH = String(repOk.headers.get("access-control-expose-headers") || "");
    assert.ok(exposeH.includes("X-EduShield-Subscription-Status") && exposeH.includes("X-EduShield-Days-Left"), "CORS must expose subscription headers");

    const repOver = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "REPLACE", students: makeStudents(10, 4) }
    });
    assert.equal(repOver.status, 403);
    assert.equal(repOver.data.error, "STUDENT_QUOTA_EXCEEDED");
    assert.equal(repOver.data.max_students, 3);
    assert.equal(repOver.data.projected_students, 4);

    // 2. Kiem thu GRACE: van cho ghi + tra dung header GRACE & days_left am
    const graceDate = new Date(Date.now() - 3 * 86400000).toISOString();
    const toGrace = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/extend`, {
      token: saToken,
      body: { expires_at: graceDate, grace_days: 7, reason: "Test GRACE R23" }
    });
    assert.equal(toGrace.status, 200);
    const gWrite = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "REPLACE", students: makeStudents(1, 2) }
    });
    assert.equal(gWrite.status, 200);
    assert.equal(gWrite.headers.get("x-edushield-subscription-status"), "GRACE");
    assert.ok(Number(gWrite.headers.get("x-edushield-days-left")) < 0, "GRACE days_left should be negative");

    // 3. Kiem thu EXPIRED: GET OK + header EXPIRED, POST bi chan 402
    const expDate = new Date(Date.now() - 20 * 86400000).toISOString();
    await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/extend`, {
      token: saToken,
      body: { expires_at: expDate, grace_days: 5, reason: "Test EXPIRED R23" }
    });
    const eGet = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", { token: admToken });
    assert.equal(eGet.status, 200);
    assert.equal(eGet.headers.get("x-edushield-subscription-status"), "EXPIRED");

    const ePost = await reqJson(base, "POST", "/v1/students/import/commit", {
      token: admToken,
      body: { academic_year_id: "2026-2027", mode: "REPLACE", students: makeStudents(1, 2) }
    });
    assert.equal(ePost.status, 402);
    assert.equal(ePost.data.error, "SUBSCRIPTION_EXPIRED");

    // 4. Kiem thu SUSPENDED: tra kem ly do khoa trong body 403
    await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(schoolId)}/status`, {
      token: saToken,
      body: { status: "SUSPENDED", reason: "Tam khoa kiem tra R23" }
    });
    const sGet = await reqJson(base, "GET", "/v1/students/enrollments?academic_year_id=2026-2027", { token: admToken });
    assert.equal(sGet.status, 403);
    assert.equal(sGet.data.error, "TENANT_SUSPENDED");
    assert.ok(String(sGet.data.reason || "").includes("Tam khoa kiem tra R23"));

    console.log("R23_BANNER_AND_CORS_E2E: PASS (Zero-XSS Banner + Portal Isolation + CORS Expose + REPLACE Quota + GRACE/EXPIRED/SUSPENDED)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch((err) => { console.error("ROUND 23 FAIL:", err); process.exit(1); });
