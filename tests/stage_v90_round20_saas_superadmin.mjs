// EduShield v9.0 — Round 20: SaaS SuperAdmin Licensing, Contact/VietQR, Anti-Trial-Abuse & UI Separation
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createPlatformService } from "../services/cloud-core/src/modules/platform/service.js";
import { createAuthService } from "../services/cloud-core/src/modules/auth/service.js";
import { createSaasService } from "../services/cloud-core/src/modules/saas/service.js";

async function run() {
  const platformService = createPlatformService();
  const authService = createAuthService();
  const saas = createSaasService({ platformService, authService });

  const st = await saas.updateSettings("sa-root", {
    provider_name: "EduShield VN",
    contact_person: "Thầy Quang",
    hotline: "0912345678",
    zalo_contact: "0912345678",
    support_email: "hotro@edushield.vn",
    bank_bin: "MB",
    bank_account_no: "0912345678999",
    bank_account_name: "NGUYEN QUANG",
    auto_trial_individual: true,
    default_trial_days_ind: 7,
    default_trial_students_ind: 30,
    default_trial_days_org: 14,
    default_trial_students_org: 50
  });
  assert.equal(st.hotline, "0912345678");
  const pub = await saas.getPublicPlatformInfo();
  assert.equal(pub.bank_account_no, "0912345678999");
  assert.ok(pub.plans.length >= 5);

  const ind1 = await saas.submitPublicRegistration({
    tenant_type: "INDIVIDUAL",
    org_name: "GV Nguyễn Lan",
    contact_name: "Nguyễn Lan",
    contact_phone: "0988 111 222",
    contact_email: "lan.math@gmail.com"
  });
  assert.equal(ind1.mode, "AUTO_ACTIVATED");
  assert.equal(ind1.tenant.subscription_status, "TRIAL");
  assert.equal(ind1.tenant.watermark_enabled, true);
  assert.equal(ind1.tenant.max_students, 30);

  const ind2 = await saas.submitPublicRegistration({
    tenant_type: "INDIVIDUAL",
    org_name: "GV Lan Tài khoản 2",
    contact_name: "Lan 2",
    contact_phone: "+84 988-111-222",
    contact_email: "lanmath+trial2@gmail.com"
  });
  assert.equal(ind2.mode, "PENDING_REVIEW");
  assert.equal(ind2.duplicate_blocked_auto_trial, true);
  assert.equal(ind2.lead.duplicate_risk_flag, true);

  const orgReg = await saas.submitPublicRegistration({
    tenant_type: "ORGANIZATION",
    org_name: "Trường THCS Hồng Bàng",
    prov_id: "HP",
    contact_name: "Cô Hoa PHT",
    contact_phone: "0901222333",
    contact_email: "pht@thcshongbang.edu.vn"
  });
  assert.equal(orgReg.mode, "PENDING_REVIEW");
  const approved = await saas.approveLead("sa-root", orgReg.lead.lead_id, {
    days: 21,
    max_students: 80,
    subscription_status: "TRIAL"
  });
  assert.equal(approved.tenant.max_students, 80);
  assert.ok(approved.tenant.days_left >= 20 && approved.tenant.days_left <= 22);
  assert.ok(approved.handover_slip.includes("PHIẾU BÀN GIAO"));

  const order = await saas.createBillingOrder("adm-1", approved.tenant.school_id, {
    plan_code: "SCHOOL_STD",
    months: 12
  });
  assert.ok(order.vietqr_url.includes("img.vietqr.io/image/MB-0912345678999"));
  assert.ok(order.transfer_memo.includes(order.order_code));
  const confirmed = await saas.confirmOrder("sa-root", order.order_id, { bank_tx_ref: "FT26365001" });
  assert.equal(confirmed.order.status, "PAID");
  assert.equal(confirmed.tenant.subscription_status, "ACTIVE");
  assert.ok(confirmed.tenant.days_left >= 380);

  const locked = await saas.setTenantStatus("sa-root", approved.tenant.school_id, { status: "SUSPENDED", reason: "Kiểm tra khóa" });
  assert.equal(locked.effective_status, "SUSPENDED");
  const unlocked = await saas.setTenantStatus("sa-root", approved.tenant.school_id, { status: "ACTIVE", reason: "Mở lại" });
  assert.equal(unlocked.effective_status, "ACTIVE");

  const rootDir = process.cwd();
  for (const rel of ["index.html", "portal/shared/v90-portal-bar.js", "portal/v90-center.html"]) {
    const txt = fs.readFileSync(path.join(rootDir, rel), "utf8");
    assert.equal(txt.includes("superadmin.html"), false, `${rel} must NOT link to superadmin.html`);
  }
  const saHtmlTxt = fs.readFileSync(path.join(rootDir, "portal/superadmin.html"), "utf8");
  assert.ok(saHtmlTxt.includes("saLoginGate"), "superadmin.html must have standalone login gate");
  assert.equal(saHtmlTxt.includes("v90-portal-bar.js"), false, "superadmin.html must not embed school portal bar");

  console.log("R20_SAAS_SUPERADMIN: PASS (Settings/VietQR, Auto-Trial+Anti-Abuse, Org Lead Approval, Renewal Stacking, UI Separation)");
}

run().catch((err) => { console.error(err); process.exit(1); });