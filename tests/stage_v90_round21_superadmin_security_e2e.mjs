// EduShield v9.0 — Round 21: Kiểm thử toàn diện Chức năng & Gia cố Bảo mật SuperAdmin (HTTP E2E + Penetration Checks)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const JWT_SECRET = "test-v90-round21-superadmin-security-secret-key-32b";

async function reqJson(base, method, urlPath, { token, body, rawBody, headers = {} } = {}) {
  const hdrs = { "content-type": "application/json", ...headers };
  if (token) hdrs.authorization = "Bearer " + token;
  const res = await fetch(base + urlPath, {
    method,
    headers: hdrs,
    body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined)
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, headers: res.headers, data };
}

async function run() {
  const results = [];
  const check = (name, fn) => results.push({ name, fn });

  // Khởi động máy chủ HTTP thật trên cổng ngẫu nhiên (chỉ lắng nghe localhost)
  const created = await createCloudCoreServer({
    jwtSecret: JWT_SECRET,
    masterKey: "test-v90-round21-master-kms-key-32bytes!",
    allowedOrigins: ["https://edushield-exam-edu.web.app"]
  });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  assert.ok(server && typeof server.listen === "function", "createCloudCoreServer must expose http.Server");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const saToken = signJwt({
    uid: "sa-root-01",
    email: "quangdau10011977@gmail.com",
    school_id: "00000000-0000-4000-8000-000000000001",
    is_super_admin: true,
    roles: { super_admin: true },
    scopes: ["super_admin"]
  }, JWT_SECRET, 3600);

  const schoolAdminToken = signJwt({
    uid: "adm-school-01",
    email: "hieutruong@thcs.edu.vn",
    school_id: "00000000-0000-4000-8000-000000000001",
    roles: { sys_admin: true },
    scopes: ["school_admin"]
  }, JWT_SECRET, 3600);

  let createdOrg = null;
  let createdInd = null;
  let orgLeadId = null;
  let validOrderId = null;
  let rejectOrderId = null;

  try {
    // === PHẦN A: KIỂM THỬ TOÀN BỘ CHỨC NĂNG SUPERADMIN QUA HTTP ===
    check("A1. HTTP Security Headers tren API (nosniff, DENY, no-store)", async () => {
      const r = await reqJson(base, "GET", "/v1/public/platform-info");
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.equal(r.headers.get("x-frame-options"), "DENY");
      assert.match(String(r.headers.get("cache-control") || ""), /no-store/i);
    });

    check("A2. Cap nhat Lien he, Ngan hang & Mau noi dung chuyen khoan (Muc 5)", async () => {
      const r = await reqJson(base, "PUT", "/v1/platform/saas/settings", {
        token: saToken,
        body: {
          provider_name: "EduShield VN",
          contact_person: "Thay Quang",
          hotline: "0912345678",
          zalo_contact: "0912345678",
          support_email: "hotro@edushield.vn",
          bank_bin: "MB",
          bank_name: "MB Bank",
          bank_account_no: "09123456789",
          bank_account_name: "NGUYEN QUANG",
          transfer_memo_template: "GIA HAN ES {SCHOOL_CODE} {ORDER_CODE}",
          auto_trial_individual: true,
          default_grace_days: 5
        }
      });
      assert.equal(r.status, 200);
      assert.equal(r.data.settings.transfer_memo_template, "GIA HAN ES {SCHOOL_CODE} {ORDER_CODE}");

      const pub = await reqJson(base, "GET", "/v1/public/platform-info");
      assert.equal(pub.status, 200);
      assert.equal(pub.data.bank_account_no, "09123456789");
    });

    check("A3. Cau hinh Goi dich vu tach bach To chuc / Ca nhan & Gia linh hoat + Tham khao (Muc 4)", async () => {
      const pFlex = await reqJson(base, "POST", "/v1/platform/saas/plans", {
        token: saToken,
        body: {
          plan_code: "SCHOOL_FLEX",
          plan_name: "Goi Truong Linh Hoat",
          tenant_type: "ORGANIZATION",
          is_trial: false,
          price_monthly_vnd: 0,
          default_days: 365,
          max_students: 2000,
          max_teachers: 150,
          max_campuses: 2,
          feature_keys_json: ["QUESTION_BANK_3TIER", "MATRIX_SPEC_BUILDER", "FAST_TEST_MODE"]
        }
      });
      assert.equal(pFlex.status, 200);
      assert.equal(pFlex.data.plan.price_monthly_vnd, 0);

      const pFixed = await reqJson(base, "POST", "/v1/platform/saas/plans", {
        token: saToken,
        body: {
          plan_code: "SCHOOL_REF",
          plan_name: "Goi Truong Tham Khao",
          tenant_type: "ORGANIZATION",
          is_trial: false,
          price_monthly_vnd: 500000,
          default_days: 365,
          max_students: 1500,
          max_teachers: 120,
          max_campuses: 2,
          feature_keys_json: ["QUESTION_BANK_3TIER", "FAST_TEST_MODE"]
        }
      });
      assert.equal(pFixed.status, 200);
      assert.equal(pFixed.data.plan.price_monthly_vnd, 500000);
    });

    check("A4. Cap moi don vi To chuc + Gia han + Tam khoa/Mo khoa + Chuc nang rieng (Muc 2)", async () => {
      const cr = await reqJson(base, "POST", "/v1/platform/saas/tenants", {
        token: saToken,
        body: {
          tenant_type: "ORGANIZATION",
          plan_code: "SCHOOL_FLEX",
          school_name: "THCS Le Loi Test",
          school_code: "THCSLELOI",
          subscription_status: "ACTIVE",
          days: 30,
          max_students: 800,
          contact_name: "Co Mai",
          contact_phone: "0901234567",
          contact_email: "mai@thcsleloi.edu.vn",
          admin_email: "mai@thcsleloi.edu.vn"
        }
      });
      assert.equal(cr.status, 201);
      assert.ok(cr.data.handover_slip && cr.data.handover_slip.includes("THCSLELOI"));
      createdOrg = cr.data.tenant;

      const ext = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(createdOrg.school_id)}/extend`, {
        token: saToken,
        body: { add_days: 60, reason: "Gia han hoc ky 2" }
      });
      assert.equal(ext.status, 200);
      assert.ok(ext.data.tenant.days_left >= 85);

      const lock = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(createdOrg.school_id)}/status`, {
        token: saToken,
        body: { status: "SUSPENDED", reason: "Tam khoa kiem thu" }
      });
      assert.equal(lock.status, 200);
      assert.equal(lock.data.tenant.effective_status, "SUSPENDED");

      const unlock = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(createdOrg.school_id)}/status`, {
        token: saToken,
        body: { status: "ACTIVE", reason: "Mo khoa lai" }
      });
      assert.equal(unlock.status, 200);
      assert.equal(unlock.data.tenant.effective_status, "ACTIVE");

      const ff = await reqJson(base, "PUT", "/v1/platform/feature-flags", {
              token: saToken,
              body: { scope_level: "SCHOOL", scope_id: createdOrg.school_id, school_id: createdOrg.school_id, feature_key: "AI_GRADING_ASSIST", rule_state: "DENY" }
            });
            assert.equal(ff.status, 200);
            assert.equal(ff.data.rule.feature_key, "AI_ESSAY_GRADING");
            assert.equal(ff.data.rule.rule_state, "DENY");
            const ffOn = await reqJson(base, "PUT", "/v1/platform/feature-flags", {
              token: saToken,
              body: { scope_level: "SCHOOL", scope_id: createdOrg.school_id, school_id: createdOrg.school_id, feature_key: "AI_GRADING_ASSIST", rule_state: "ALLOW" }
            });
            assert.equal(ffOn.status, 200);
            const eff = await reqJson(base, "GET", "/v1/platform/features/effective?school_id=" + encodeURIComponent(createdOrg.school_id), { token: saToken });
            assert.equal(eff.status, 200);
    });

    check("A5. Luong Dang ky cong khai Ca nhan (Auto Trial lan 1 -> Chan trung lan 2) & To chuc (Duyet Lead)", async () => {
      const ind1 = await reqJson(base, "POST", "/v1/public/register", {
        headers: { "x-forwarded-for": "10.0.1.11" },
        body: {
          tenant_type: "INDIVIDUAL",
          org_name: "GV Nguyen An",
          contact_name: "Nguyen An",
          contact_phone: "0988 222 333",
          contact_email: "an.gv@gmail.com"
        }
      });
      assert.equal(ind1.status, 201);
      assert.equal(ind1.data.mode, "AUTO_ACTIVATED");
      createdInd = ind1.data.tenant;

      const ind2 = await reqJson(base, "POST", "/v1/public/register", {
        headers: { "x-forwarded-for": "10.0.1.12" },
        body: {
          tenant_type: "INDIVIDUAL",
          org_name: "GV Nguyen An lan 2",
          contact_name: "Nguyen An",
          contact_phone: "+84 988-222-333",
          contact_email: "angv+2@gmail.com"
        }
      });
      assert.equal(ind2.status, 201);
      assert.equal(ind2.data.mode, "PENDING_REVIEW");
      assert.equal(ind2.data.duplicate_blocked_auto_trial, true);

      const rejDup = await reqJson(base, "POST", `/v1/platform/saas/leads/${encodeURIComponent(ind2.data.lead.lead_id)}/reject`, {
        token: saToken,
        body: { reason: "Trung so dien thoai da dung thu" }
      });
      assert.equal(rejDup.status, 200);
      assert.equal(rejDup.data.lead.status, "REJECTED");

      const orgReg = await reqJson(base, "POST", "/v1/public/register", {
        headers: { "x-forwarded-for": "10.0.1.13" },
        body: {
          tenant_type: "ORGANIZATION",
          org_name: "THCS Quang Trung",
          contact_name: "Thay Nam",
          contact_phone: "0911 555 666",
          contact_email: "nam@quangtrung.edu.vn",
          expected_students: 600
        }
      });
      assert.equal(orgReg.status, 201);
      assert.equal(orgReg.data.mode, "PENDING_REVIEW");
      orgLeadId = orgReg.data.lead.lead_id;

      const appLead = await reqJson(base, "POST", `/v1/platform/saas/leads/${encodeURIComponent(orgLeadId)}/approve`, {
        token: saToken,
        body: { subscription_status: "TRIAL", days: 21, max_students: 100, review_note: "Duyet dung thu 21 ngay" }
      });
      assert.equal(appLead.status, 200);
      assert.equal(appLead.data.tenant.max_students, 100);
    });

    check("A6. Don gia han VietQR (Gia thoa thuan & Doi soat Xac nhan / Tu choi)", async () => {
      const orgTok = signJwt({
        uid: "adm-leloi",
        email: "mai@thcsleloi.edu.vn",
        school_id: createdOrg.school_id,
        roles: { sys_admin: true },
        scopes: ["school_admin"]
      }, JWT_SECRET, 3600);

      const subRes = await reqJson(base, "GET", "/v1/billing/subscription", { token: orgTok });
      assert.equal(subRes.status, 200);
      assert.equal(subRes.data.subscription.school_code, "THCSLELOI");

      const ord1 = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_FLEX", months: 6, amount_vnd: 2500000, proof_ref: "Thoa thuan 6 thang" }
      });
      assert.equal(ord1.status, 201);
      assert.equal(ord1.data.order.add_days, 180);
      assert.equal(ord1.data.order.amount_vnd, 2500000);
      assert.match(ord1.data.order.vietqr_url, /^https:\/\/img\.vietqr\.io\//);
      validOrderId = ord1.data.order.order_id;

      const conf = await reqJson(base, "POST", `/v1/platform/saas/orders/${encodeURIComponent(validOrderId)}/confirm`, {
        token: saToken,
        body: { bank_tx_ref: "FT261231001" }
      });
      assert.equal(conf.status, 200);
      assert.equal(conf.data.order.status, "PAID");

      const ord2 = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_FLEX", months: 1, amount_vnd: 0 }
      });
      assert.equal(ord2.status, 201);
      rejectOrderId = ord2.data.order.order_id;

      const rej = await reqJson(base, "POST", `/v1/platform/saas/orders/${encodeURIComponent(rejectOrderId)}/reject`, {
        token: saToken,
        body: { reason: "Khong thay chuyen khoan" }
      });
      assert.equal(rej.status, 200);
      assert.equal(rej.data.order.status, "REJECTED");

      const ov = await reqJson(base, "GET", "/v1/platform/saas/overview", { token: saToken });
      assert.equal(ov.status, 200);
      assert.ok(ov.data.overview.total_tenants >= 3);
      assert.equal(ov.data.overview.total_paid_vnd, 2500000);
    });

    // === PHẦN B: KIỂM THỬ TẤN CÔNG / XÂM NHẬP (NEGATIVE SECURITY TESTS) ===
    check("B1. Chan truy cap khong co token (401) & leo thang tu Admin truong (403 SUPER_ADMIN_REQUIRED)", async () => {
      const endpoints = [
        ["GET", "/v1/platform/saas/overview"],
        ["GET", "/v1/platform/saas/settings"],
        ["PUT", "/v1/platform/saas/settings"],
        ["GET", "/v1/platform/saas/plans"],
        ["POST", "/v1/platform/saas/plans"],
        ["GET", "/v1/platform/saas/tenants"],
        ["POST", "/v1/platform/saas/tenants"],
        ["GET", "/v1/platform/saas/leads"],
        ["GET", "/v1/platform/saas/orders"],
        ["PUT", "/v1/platform/feature-flags"]
      ];
      for (const [m, p] of endpoints) {
        const unauth = await reqJson(base, m, p, { body: m === "GET" ? undefined : {} });
        assert.equal(unauth.status, 401, `Phai chan 401 khi khong co token: ${m} ${p}`);
        const escal = await reqJson(base, m, p, { token: schoolAdminToken, body: m === "GET" ? undefined : {} });
        assert.equal(escal.status, 403, `Phai chan 403 voi Admin truong: ${m} ${p}`);
        assert.equal(escal.data.error, "SUPER_ADMIN_REQUIRED");
      }
    });

    check("B2. Chan tan cong an gian add_days=36500, sua gia goi niem yet, months am, dat goi Trial & sai doi tuong", async () => {
      const orgTok = signJwt({
        uid: "adm-leloi",
        email: "mai@thcsleloi.edu.vn",
        school_id: createdOrg.school_id,
        roles: { sys_admin: true },
        scopes: ["school_admin"]
      }, JWT_SECRET, 3600);

      // 1) Co tinh chen add_days=36500 & sua gia goi SCHOOL_REF (500k/thang) xuong 1 dong
      const tamper = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_REF", months: 2, add_days: 36500, amount_vnd: 1 }
      });
      assert.equal(tamper.status, 201);
      assert.equal(tamper.data.order.add_days, 60, "May chu PHAI bo qua input.add_days tu client!");
      assert.equal(tamper.data.order.amount_vnd, 1000000, "May chu PHAI ep gia niem yet 500k x 2 = 1.000.000d!");

      // 2) months am / qua lon
      const badM1 = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_FLEX", months: -5, amount_vnd: 0 }
      });
      assert.equal(badM1.status, 400);
      const badM2 = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_FLEX", months: 99, amount_vnd: 0 }
      });
      assert.equal(badM2.status, 400);

      // 3) amount_vnd am
      const badAmt = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "SCHOOL_FLEX", months: 1, amount_vnd: -100000 }
      });
      assert.equal(badAmt.status, 400);

      // 4) Dat don cho goi dung thu is_trial
      const ordTrial = await reqJson(base, "POST", "/v1/billing/orders", {
        token: orgTok,
        body: { plan_code: "TRIAL_ORG", months: 1 }
      });
      assert.equal(ordTrial.status, 400);
      assert.equal(ordTrial.data.error, "CANNOT_ORDER_TRIAL_PLAN");

      // 5) Giao vien Ca nhan co tinh dat goi cua To chuc
      const indTok = signJwt({
        uid: "adm-ind",
        email: "an.gv@gmail.com",
        school_id: createdInd.school_id,
        roles: { sys_admin: true },
        scopes: ["school_admin"]
      }, JWT_SECRET, 3600);
      const crossType = await reqJson(base, "POST", "/v1/billing/orders", {
        token: indTok,
        body: { plan_code: "SCHOOL_FLEX", months: 1 }
      });
      assert.equal(crossType.status, 400);
      assert.equal(crossType.data.error, "PLAN_TENANT_TYPE_MISMATCH");
    });

    check("B3. Chan doi soat sai trang thai (xac nhan don da REJECTED / tu choi don da PAID) & bien add_days", async () => {
      const confRej = await reqJson(base, "POST", `/v1/platform/saas/orders/${encodeURIComponent(rejectOrderId)}/confirm`, {
        token: saToken,
        body: { bank_tx_ref: "FAKE" }
      });
      assert.equal(confRej.status, 400);
      assert.equal(confRej.data.error, "ORDER_NOT_PENDING");

      const rejPaid = await reqJson(base, "POST", `/v1/platform/saas/orders/${encodeURIComponent(validOrderId)}/reject`, {
        token: saToken,
        body: { reason: "Thu tu choi don da thu tien" }
      });
      assert.equal(rejPaid.status, 400);
      assert.equal(rejPaid.data.error, "ORDER_ALREADY_PAID");

      const hugeExt = await reqJson(base, "POST", `/v1/platform/saas/tenants/${encodeURIComponent(createdOrg.school_id)}/extend`, {
        token: saToken,
        body: { add_days: 999999, reason: "Thu cong 1 trieu ngay" }
      });
      assert.equal(hugeExt.status, 400);
      assert.equal(hugeExt.data.error, "INVALID_ADD_DAYS");
    });

    check("B4. Chan tan cong Payload lon gay tran RAM (413) & Spam dang ky cong khai (429 Rate Limit)", async () => {
      const hugePayload = JSON.stringify({ org_name: "A".repeat(80 * 1024), contact_phone: "0912345678", contact_email: "a@b.vn" });
      const bigRes = await reqJson(base, "POST", "/v1/public/register", {
        headers: { "x-forwarded-for": "10.0.9.9" },
        rawBody: hugePayload
      });
      assert.equal(bigRes.status, 413);
      assert.equal(bigRes.data.error, "PAYLOAD_TOO_LARGE");

      let hit429 = false;
      for (let i = 1; i <= 9; i++) {
        const rr = await reqJson(base, "POST", "/v1/public/register", {
          headers: { "x-forwarded-for": "10.0.8.8" },
          body: {
            tenant_type: "ORGANIZATION",
            org_name: `Spam Org ${i}`,
            contact_name: "Bot",
            contact_phone: `090000000${i}`,
            contact_email: `bot${i}@spam.test`
          }
        });
        if (rr.status === 429) { hit429 = true; break; }
      }
      assert.equal(hit429, true, "Phai chan 429 RATE_LIMITED khi 1 IP spam /v1/public/register!");
    });

    check("B5. Kiem chung Fail-Closed JWT_SECRET & KMS_MASTER_KEY khi NODE_ENV=production", async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      try {
        let errMsg = "";
        try {
          await createCloudCoreServer({
          jwtSecret: "dev-edushield-v7-jwt-secret",
          masterKey: "prod-valid-master-key-32-chars-ok"
        });
        } catch (e) {
          errMsg = String(e && e.message || e);
        }
        assert.match(errMsg, /INSECURE_PRODUCTION_SECRET/);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });

    check("B6. Kiem chung RTDB Rules chong leo thang super_admin + Hosting Headers + SessionStorage", async () => {
      const rootDir = process.cwd();
      const rules = JSON.parse(fs.readFileSync(path.join(rootDir, "database.rules.mobile_lab.v4.json"), "utf8"));
      assert.equal(rules.rules.super_admins["$uid"][".write"], false, "super_admins/$uid phai khoa cung .write=false");
      const saVal = rules.rules.mobile_users["$uid"].roles.super_admin[".validate"];
      assert.ok(typeof saVal === "string" && saVal.includes("super_admins") && saVal.includes("data.val()"), "mobile_users/$uid/roles/super_admin phai co .validate chong tu nang quyen");

      const fbJson = JSON.parse(fs.readFileSync(path.join(rootDir, "firebase.json"), "utf8"));
      const examTarget = fbJson.hosting.find(h => h.target === "exam");
      const flatHdrs = (examTarget.headers || []).flatMap(x => x.headers || []).map(h => `${h.key}:${h.value}`);
      assert.ok(flatHdrs.some(h => /X-Content-Type-Options:nosniff/i.test(h)), "hosting:exam thieu X-Content-Type-Options");
      assert.ok(flatHdrs.some(h => /X-Frame-Options:DENY/i.test(h)), "hosting:exam thieu X-Frame-Options: DENY");

      const saJs = fs.readFileSync(path.join(rootDir, "portal/shared/v90-superadmin.js"), "utf8");
      assert.ok(saJs.includes("sessionStorage.setItem(SA_JWT_KEY") && !saJs.includes("localStorage.setItem("), "SuperAdmin phai luu JWT trong sessionStorage rieng");
      assert.ok(saJs.includes("IDLE_TIMEOUT_MS"), "SuperAdmin phai co tu dong dang xuat khi khong thao tac");

      const regJs = fs.readFileSync(path.join(rootDir, "portal/shared/v90-register.js"), "utf8");
      assert.ok(regJs.includes('rel="noopener noreferrer"') && regJs.includes("^https?:\\/\\/"), "v90-register.js phai siet URL Zalo & noopener");

      const billJs = fs.readFileSync(path.join(rootDir, "portal/shared/v90-billing.js"), "utf8");
      assert.ok(billJs.includes("https://img.vietqr.io/"), "v90-billing.js phai xac thuc tien to anh VietQR");
    });

    let passed = 0;
    for (const item of results) {
      await item.fn();
      passed++;
      console.log(`  [PASS] ${item.name}`);
    }
    console.log(`=== ROUND 21 SUPERADMIN E2E & SECURITY: ${passed}/${results.length} PASS, 0 FAIL ===`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(err => {
  console.error("ROUND 21 FAIL:", err);
  process.exit(1);
});