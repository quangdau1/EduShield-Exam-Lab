// EduShield v9.0 — SaaS SuperAdmin Service (Licensing, Renewal, Contact/VietQR, Leads & Anti-Trial-Abuse)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_013_PATH = path.resolve(__dirname, "../../../sql/013_v90_saas_licensing_billing.sql");

const DISPOSABLE_DOMAINS = new Set([
  "tempmail.com", "10minutemail.com", "guerrillamail.com", "mailinator.com",
  "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com"
]);

export const DEFAULT_SETTINGS = {
  setting_key: "default",
  provider_name: "EduShield Platform",
  contact_person: "Ban Quản trị EduShield",
  hotline: "",
  zalo_contact: "",
  support_email: "",
  support_hours: "07:30 - 21:00 hằng ngày",
  provider_address: "",
  tax_code: "",
  bank_bin: "MB",
  bank_name: "MB Bank",
  bank_account_no: "",
  bank_account_name: "",
  bank_branch: "",
  transfer_memo_template: "ES {SCHOOL_CODE} {ORDER_CODE}",
  invoice_note: "Trường công lập cần hợp đồng/hóa đơn vui lòng gửi thông tin đơn vị & MST qua Zalo/Email hỗ trợ.",
  auto_trial_individual: true,
  default_trial_days_org: 14,
  default_trial_students_org: 50,
  default_trial_days_ind: 7,
  default_trial_students_ind: 30,
  default_grace_days: 5,
  broadcast_banner: ""
};

export const DEFAULT_PLANS = [
  {
    plan_code: "TRIAL_INDIVIDUAL",
    plan_name: "Dùng thử Cá nhân (Giáo viên)",
    tenant_type: "INDIVIDUAL",
    is_trial: true,
    price_monthly_vnd: 0,
    default_days: 7,
    max_students: 30,
    max_teachers: 1,
    max_campuses: 1,
    feature_keys_json: ["QUESTION_BANK_3TIER", "FAST_TEST_MODE", "MATRIX_SPEC_BUILDER"],
    description: "Trải nghiệm đầy đủ ngân hàng câu hỏi, trộn đề theo ma trận và tổ chức kiểm tra tùy chỉnh mọi thời lượng (15', 45', 60', 90'...) có watermark bản dùng thử.",
    is_active: true,
    sort_order: 1
  },
  {
    plan_code: "TRIAL_ORG",
    plan_name: "Dùng thử Tổ chức (Trường / Trung tâm)",
    tenant_type: "ORGANIZATION",
    is_trial: true,
    price_monthly_vnd: 0,
    default_days: 14,
    max_students: 50,
    max_teachers: 10,
    max_campuses: 1,
    feature_keys_json: ["QUESTION_BANK_3TIER", "STUDENT_BANK_ROLLOVER", "ADAPTIVE_DUTY_GUARD", "MATRIX_SPEC_BUILDER", "REGRADE_WORKFLOW"],
    description: "Dùng thử toàn diện cho nhà trường với quy mô thử nghiệm có watermark bản dùng thử; thời hạn do SuperAdmin duyệt.",
    is_active: true,
    sort_order: 2
  },
  {
    plan_code: "INDIVIDUAL_PRO",
    plan_name: "Giáo viên Cá nhân Pro",
    tenant_type: "INDIVIDUAL",
    is_trial: false,
    price_monthly_vnd: 0,
    default_days: 30,
    max_students: 300,
    max_teachers: 1,
    max_campuses: 1,
    feature_keys_json: ["QUESTION_BANK_3TIER", "FAST_TEST_MODE", "MATRIX_SPEC_BUILDER", "A4_QR_ESSAY_GRADING"],
    description: "Không watermark, tối đa 300 học sinh, ngân hàng câu hỏi 3 tầng, trộn đề theo ma trận và chấm tự luận QR.",
    is_active: true,
    sort_order: 3
  },
  {
    plan_code: "SCHOOL_STD",
    plan_name: "Trường học Tiêu chuẩn",
    tenant_type: "ORGANIZATION",
    is_trial: false,
    price_monthly_vnd: 0,
    default_days: 365,
    max_students: 1500,
    max_teachers: 120,
    max_campuses: 2,
    feature_keys_json: ["QUESTION_BANK_3TIER", "STUDENT_BANK_ROLLOVER", "ADAPTIVE_DUTY_GUARD", "MATRIX_SPEC_BUILDER", "BLIND_EXAM_VAULT", "A4_QR_ESSAY_GRADING", "REGRADE_WORKFLOW"],
    description: "Tối đa 1.500 học sinh, 2 điểm trường, đầy đủ Kho HS Snapshot/QR, Xếp giám thị 1–3 GT, Két sắt mù & Phúc khảo.",
    is_active: true,
    sort_order: 4
  },
  {
    plan_code: "SCHOOL_PRO",
    plan_name: "Trường Liên cấp / Quy mô lớn",
    tenant_type: "ORGANIZATION",
    is_trial: false,
    price_monthly_vnd: 0,
    default_days: 365,
    max_students: 5000,
    max_teachers: 300,
    max_campuses: 10,
    feature_keys_json: ["QUESTION_BANK_3TIER", "STUDENT_BANK_ROLLOVER", "ADAPTIVE_DUTY_GUARD", "MATRIX_SPEC_BUILDER", "BLIND_EXAM_VAULT", "A4_QR_ESSAY_GRADING", "REGRADE_WORKFLOW", "MULTI_CAMPUS_INTERLEVEL", "AI_GRADING_ASSIST"],
    description: "Mở toàn bộ tính năng v9.0, đa điểm trường liên cấp, hỗ trợ ưu tiên trong khung giờ tổ chức thi.",
    is_active: true,
    sort_order: 5
  }
];

export function normalizePhone(raw) {
  let s = String(raw || "").replace(/[^0-9+]/g, "");
  if (s.startsWith("+84")) s = "0" + s.slice(3);
  else if (s.startsWith("84") && s.length >= 10) s = "0" + s.slice(2);
  return s;
}

export function normalizeEmail(raw) {
  const s = String(raw || "").trim().toLowerCase();
  const at = s.indexOf("@");
  if (at <= 0) return { normalized: s, domain: "", disposable: false };
  let local = s.slice(0, at);
  let domain = s.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    const plus = local.indexOf("+");
    if (plus >= 0) local = local.slice(0, plus);
    local = local.replace(/\./g, "");
  }
  return { normalized: local + "@" + domain, domain, disposable: DISPOSABLE_DOMAINS.has(domain) };
}

export function normalizeOrgIdentity(provId, wardId, orgName, orgCode) {
  const strip = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const code = strip(orgCode);
  if (code) return "code:" + code;
  return "org:" + strip(provId) + ":" + strip(wardId) + ":" + strip(orgName);
}

function sha256(str) {
  return crypto.createHash("sha256").update(String(str || "")).digest("hex");
}

function computeDaysLeft(expiresAt) {
  if (!expiresAt) return 0;
  const ms = new Date(expiresAt).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
}

function computeEffectiveStatus(sub) {
  if (!sub) return "ACTIVE";
  if (sub.subscription_status === "SUSPENDED") return "SUSPENDED";
  const daysLeft = computeDaysLeft(sub.expires_at);
  if (daysLeft >= 0) return sub.subscription_status === "TRIAL" ? "TRIAL" : "ACTIVE";
  const grace = Number(sub.grace_days || 0);
  if (Math.abs(daysLeft) <= grace) return "GRACE";
  return "EXPIRED";
}

function buildVietQrUrl(settings, amountVnd, memo) {
  const bin = String(settings.bank_bin || "").trim().replace(/[^A-Za-z0-9]/g, "");
  const acc = String(settings.bank_account_no || "").trim().replace(/[^A-Za-z0-9]/g, "");
  if (!bin || !acc) return "";
  const qs = new URLSearchParams();
  if (Number(amountVnd) > 0) qs.set("amount", String(Math.round(Number(amountVnd))));
  if (memo) qs.set("addInfo", memo);
  if (settings.bank_account_name) qs.set("accountName", settings.bank_account_name);
  return `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(acc)}-compact2.png?${qs.toString()}`;
}

function validateBillingInput(sub, plan, input) {
  if (!plan) throw new Error("PLAN_NOT_FOUND");
  if (plan.is_trial === true) throw new Error("CANNOT_ORDER_TRIAL_PLAN");
  const subType = sub.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
  if (plan.tenant_type && plan.tenant_type !== "ANY" && plan.tenant_type !== subType) {
    throw new Error("PLAN_TENANT_TYPE_MISMATCH");
  }
  const months = Number(input.months ?? 1);
  if (!Number.isInteger(months) || months < 1 || months > 36) {
    throw new Error("INVALID_MONTHS");
  }
  // Tuyet doi KHONG tin input.add_days tu client — chi tinh theo months phia may chu
  const addDays = months === 12 ? 365 : (months === 24 ? 730 : (months === 36 ? 1095 : months * 30));
  const unitPrice = Number(plan.price_monthly_vnd || 0);
  let amountVnd;
  if (unitPrice > 0) {
    amountVnd = unitPrice * months;
  } else {
    const customAmt = input.amount_vnd !== undefined ? Number(input.amount_vnd) : 0;
    if (!Number.isFinite(customAmt) || customAmt < 0 || customAmt > 10000000000) {
      throw new Error("INVALID_AMOUNT");
    }
    amountVnd = Math.round(customAmt);
  }
  return { months, addDays, amountVnd };
}

function validateAddDays(rawDays) {
  const n = Number(rawDays);
  if (!Number.isInteger(n) || n === 0 || n < -365 || n > 1825) {
    throw new Error("INVALID_ADD_DAYS");
  }
  return n;
}

function makeOrderCode() {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const rnd = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `DH${yy}${mm}${dd}-${rnd}`;
}

function makeSchoolCode(tenantType, orgName, phone) {
  const clean = String(orgName || "DONVI").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "DV";
  const tail = String(phone || "").replace(/[^0-9]/g, "").slice(-4) || crypto.randomBytes(2).toString("hex").toUpperCase();
  return (tenantType === "INDIVIDUAL" ? "GV-" : "TR-") + clean + "-" + tail;
}

function makeTempPassword() {
  return "Es@" + crypto.randomBytes(4).toString("hex");
}

function buildHandoverSlip({ school, sub, account, tempPassword, settings }) {
  return [
    "=== PHIẾU BÀN GIAO TÀI KHOẢN EDUSHIELD v9.0 ===",
    `Đơn vị: ${school.school_name} (${school.school_code})`,
    `Loại hình: ${sub.tenant_type === "INDIVIDUAL" ? "Cá nhân (Giáo viên)" : "Tổ chức (Trường/Trung tâm)"}`,
    `Gói dịch vụ: ${sub.plan_code} | Trạng thái: ${sub.subscription_status}`,
    `Hạn sử dụng đến: ${new Date(sub.expires_at).toLocaleDateString("vi-VN")} (Hạn mức: ${sub.max_students} HS)`,
    `Link đăng nhập Cổng trường: https://edushield-exam-edu.web.app/portal/v90-center.html`,
    `Tài khoản Admin đầu mối: ${account.email}`,
    `Mật khẩu tạm (đổi sau khi đăng nhập): ${tempPassword}`,
    `Hỗ trợ kỹ thuật: ${settings.contact_person || "Ban Quản trị"} | Hotline: ${settings.hotline || "Chưa cập nhật"} | Zalo: ${settings.zalo_contact || "Chưa cập nhật"}`
  ].join("\n");
}

export function createSaasService({ pgPool = null, platformService = null, authService = null } = {}) {
  const upsertAccountCompat = async (actorUid, payload) => {
    if (!authService || typeof authService.upsertAccount !== "function") {
      return { uid: payload.uid, email: payload.email };
    }
    try {
      const res = await authService.upsertAccount(payload);
      return (res && res.email) ? res : { uid: payload.uid, email: payload.email };
    } catch {
      return { uid: payload.uid, email: payload.email };
    }
  };

  const applyPlanFeatures = async (actorUid, schoolId, featureKeys) => {
    if (!platformService || !Array.isArray(featureKeys)) return;
    const setter = platformService.setFeatureFlagRule || platformService.upsertFeatureFlagRule;
    if (typeof setter !== "function") return;
    for (const fk of featureKeys) {
      try {
        await setter.call(platformService, actorUid, {
          scope_level: "SCHOOL",
          scope_id: schoolId,
          school_id: schoolId,
          feature_key: String(fk),
          rule_state: "ALLOW",
          note: "Applied by SaaS plan"
        });
      } catch {}
    }
  };

  // ---------------- IN-MEMORY IMPLEMENTATION ----------------
  if (!pgPool) {
    let settings = { ...DEFAULT_SETTINGS, updated_at: new Date().toISOString() };
    const plans = new Map(DEFAULT_PLANS.map(p => [p.plan_code, { ...p, updated_at: new Date().toISOString() }]));
    const subs = new Map();
    const leads = new Map();
    const fingerprints = new Map(); // fp_type:fp_hash -> row
    const orders = new Map();
    const audits = [];

    const addAudit = (actorUid, action, targetId, reason, detail = {}) => {
      audits.unshift({
        log_id: crypto.randomUUID(),
        actor_uid: actorUid || "system",
        action,
        target_id: String(targetId || ""),
        reason: String(reason || ""),
        detail_json: detail,
        created_at: new Date().toISOString()
      });
    };

    const decorateSub = (school, sub) => {
      const s = sub || {
        school_id: school.school_id,
        tenant_type: "ORGANIZATION",
        plan_code: "SCHOOL_STD",
        subscription_status: "ACTIVE",
        starts_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 365 * 86400000).toISOString(),
        grace_days: settings.default_grace_days,
        max_students: 1500,
        max_teachers: 120,
        max_campuses: 2,
        watermark_enabled: false,
        trial_extended_count: 0,
        contact_name: "",
        contact_phone: "",
        contact_email: "",
        suspended_reason: "",
        notes: ""
      };
      const days_left = computeDaysLeft(s.expires_at);
      return {
        ...school,
        ...s,
        effective_status: computeEffectiveStatus(s),
        days_left
      };
    };

    const checkDuplicateFp = ({ tenantType, phone, email, provId, wardId, orgName, orgCode }) => {
      const normPhone = normalizePhone(phone);
      const normEmail = normalizeEmail(email);
      const pKey = normPhone ? "PHONE:" + sha256(normPhone) : "";
      const eKey = normEmail.normalized ? "EMAIL:" + sha256(normEmail.normalized) : "";
      const oKey = tenantType === "ORGANIZATION" ? "ORG_IDENTITY:" + sha256(normalizeOrgIdentity(provId, wardId, orgName, orgCode)) : "";
      const reasons = [];
      let matchedSchoolId = null;
      if (pKey && fingerprints.has(pKey)) {
        const hit = fingerprints.get(pKey);
        reasons.push(`SĐT đã dùng thử ở đơn vị "${hit.first_org_name}"`);
        matchedSchoolId = matchedSchoolId || hit.first_school_id;
      }
      if (eKey && fingerprints.has(eKey)) {
        const hit = fingerprints.get(eKey);
        reasons.push(`Email đã dùng thử ở đơn vị "${hit.first_org_name}"`);
        matchedSchoolId = matchedSchoolId || hit.first_school_id;
      }
      if (oKey && fingerprints.has(oKey)) {
        const hit = fingerprints.get(oKey);
        reasons.push(`Đơn vị/Mã trường đã dùng thử trước đó ("${hit.first_org_name}")`);
        matchedSchoolId = matchedSchoolId || hit.first_school_id;
      }
      if (normEmail.disposable) {
        reasons.push(`Email thuộc tên miền tạm thời (${normEmail.domain})`);
      }
      return {
        isDuplicate: reasons.length > 0,
        reason: reasons.join(" ; "),
        matchedSchoolId,
        hashes: { pKey, eKey, oKey }
      };
    };

    const recordFingerprints = ({ tenantType, phone, email, provId, wardId, orgName, orgCode, schoolId }) => {
      const normPhone = normalizePhone(phone);
      const normEmail = normalizeEmail(email);
      const items = [];
      if (normPhone) items.push({ fp_type: "PHONE", fp_hash: sha256(normPhone) });
      if (normEmail.normalized) items.push({ fp_type: "EMAIL", fp_hash: sha256(normEmail.normalized) });
      if (tenantType === "ORGANIZATION") items.push({ fp_type: "ORG_IDENTITY", fp_hash: sha256(normalizeOrgIdentity(provId, wardId, orgName, orgCode)) });
      for (const it of items) {
        const k = it.fp_type + ":" + it.fp_hash;
        if (!fingerprints.has(k)) {
          fingerprints.set(k, {
            fingerprint_id: crypto.randomUUID(),
            ...it,
            tenant_type: tenantType,
            first_school_id: schoolId,
            first_org_name: orgName,
            created_at: new Date().toISOString()
          });
        }
      }
    };

    const svc = {
      async getPublicPlatformInfo() {
        return {
          provider_name: settings.provider_name,
          contact_person: settings.contact_person,
          hotline: settings.hotline,
          zalo_contact: settings.zalo_contact,
          support_email: settings.support_email,
          support_hours: settings.support_hours,
          provider_address: settings.provider_address,
          tax_code: settings.tax_code,
          bank_bin: settings.bank_bin,
          bank_name: settings.bank_name,
          bank_account_no: settings.bank_account_no,
          bank_account_name: settings.bank_account_name,
          bank_branch: settings.bank_branch,
          transfer_memo_template: settings.transfer_memo_template,
          invoice_note: settings.invoice_note,
          auto_trial_individual: settings.auto_trial_individual,
          default_trial_days_org: settings.default_trial_days_org,
          default_trial_students_org: settings.default_trial_students_org,
          default_trial_days_ind: settings.default_trial_days_ind,
          default_trial_students_ind: settings.default_trial_students_ind,
          broadcast_banner: settings.broadcast_banner,
          plans: [...plans.values()].filter(p => p.is_active).sort((a, b) => a.sort_order - b.sort_order)
        };
      },

      async getSettings() {
        return { ...settings };
      },

      async updateSettings(actorUid, input) {
        const patch = {};
        for (const k of Object.keys(DEFAULT_SETTINGS)) {
          if (k === "setting_key") continue;
          if (input[k] !== undefined) patch[k] = input[k];
        }
        settings = { ...settings, ...patch, updated_at: new Date().toISOString() };
        addAudit(actorUid, "SAAS_SETTINGS_UPDATE", "default", "Cập nhật cấu hình nền tảng & thanh toán", { keys: Object.keys(patch) });
        return { ...settings };
      },

      async listPlans() {
        return [...plans.values()].sort((a, b) => a.sort_order - b.sort_order);
      },

      async upsertPlan(actorUid, input) {
        const code = String(input.plan_code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
        if (!code) throw new Error("PLAN_CODE_REQUIRED");
        const prev = plans.get(code) || {};
        const row = {
          plan_code: code,
          plan_name: String(input.plan_name || prev.plan_name || code).trim(),
          tenant_type: ["ORGANIZATION", "INDIVIDUAL", "ANY"].includes(input.tenant_type) ? input.tenant_type : (prev.tenant_type || "ORGANIZATION"),
          is_trial: input.is_trial !== undefined ? Boolean(input.is_trial) : Boolean(prev.is_trial),
          price_monthly_vnd: Math.max(0, Number(input.price_monthly_vnd ?? prev.price_monthly_vnd ?? 0)),
          default_days: Math.max(1, Number(input.default_days ?? prev.default_days ?? 30)),
          max_students: Math.max(1, Number(input.max_students ?? prev.max_students ?? 100)),
          max_teachers: Math.max(1, Number(input.max_teachers ?? prev.max_teachers ?? 10)),
          max_campuses: Math.max(1, Number(input.max_campuses ?? prev.max_campuses ?? 1)),
          feature_keys_json: Array.isArray(input.feature_keys_json) ? input.feature_keys_json : (prev.feature_keys_json || []),
          description: String(input.description ?? prev.description ?? ""),
          is_active: input.is_active !== undefined ? Boolean(input.is_active) : (prev.is_active ?? true),
          sort_order: Number(input.sort_order ?? prev.sort_order ?? 10),
          updated_at: new Date().toISOString()
        };
        plans.set(code, row);
        addAudit(actorUid, "SAAS_PLAN_UPSERT", code, "Cập nhật gói dịch vụ", { price: row.price_monthly_vnd, days: row.default_days, max_students: row.max_students });
        return row;
      },

      async createManagedTenant(actorUid, input) {
        const tenantType = input.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
        const orgName = String(input.school_name || input.org_name || "").trim();
        if (!orgName) throw new Error("SCHOOL_NAME_REQUIRED");
        const schoolCode = String(input.school_code || makeSchoolCode(tenantType, orgName, input.contact_phone)).trim().toUpperCase();
        const planCode = String(input.plan_code || (tenantType === "INDIVIDUAL" ? "TRIAL_INDIVIDUAL" : "TRIAL_ORG")).trim().toUpperCase();
        const plan = plans.get(planCode) || DEFAULT_PLANS[0];
        const status = ["TRIAL", "ACTIVE"].includes(input.subscription_status) ? input.subscription_status : (plan.is_trial ? "TRIAL" : "ACTIVE");
        const days = Math.max(1, Number(input.days || (status === "TRIAL"
          ? (tenantType === "INDIVIDUAL" ? settings.default_trial_days_ind : settings.default_trial_days_org)
          : plan.default_days)));
        const maxStudents = Math.max(1, Number(input.max_students || (status === "TRIAL"
          ? (tenantType === "INDIVIDUAL" ? settings.default_trial_students_ind : settings.default_trial_students_org)
          : plan.max_students)));
        const maxTeachers = Math.max(1, Number(input.max_teachers || plan.max_teachers || (tenantType === "INDIVIDUAL" ? 1 : 50)));
        const maxCampuses = Math.max(1, Number(input.max_campuses || plan.max_campuses || 1));

        let school;
        if (platformService && typeof platformService.createSchool === "function") {
          school = await platformService.createSchool(actorUid, {
            school_code: schoolCode,
            school_name: orgName,
            prov_id: String(input.prov_id || ""),
            ward_id: String(input.ward_id || ""),
            school_levels: Array.isArray(input.school_levels) && input.school_levels.length ? input.school_levels : ["LOWER_SECONDARY"]
          });
        } else {
          school = { school_id: crypto.randomUUID(), school_code: schoolCode, school_name: orgName, status: "active" };
        }

        const now = Date.now();
        const sub = {
          school_id: school.school_id,
          tenant_type: tenantType,
          plan_code: planCode,
          subscription_status: status,
          starts_at: new Date(now).toISOString(),
          expires_at: new Date(now + days * 86400000).toISOString(),
          grace_days: Number(input.grace_days ?? settings.default_grace_days ?? 5),
          max_students: maxStudents,
          max_teachers: maxTeachers,
          max_campuses: maxCampuses,
          watermark_enabled: status === "TRIAL",
          trial_extended_count: 0,
          contact_name: String(input.contact_name || orgName).trim(),
          contact_phone: normalizePhone(input.contact_phone || ""),
          contact_email: String(input.contact_email || "").trim().toLowerCase(),
          suspended_reason: "",
          notes: String(input.notes || ""),
          updated_at: new Date().toISOString()
        };
        subs.set(school.school_id, sub);

        if (status === "TRIAL") {
          recordFingerprints({
            tenantType,
            phone: sub.contact_phone,
            email: sub.contact_email,
            provId: input.prov_id,
            wardId: input.ward_id,
            orgName,
            orgCode: schoolCode,
            schoolId: school.school_id
          });
        }

        const fKeys = Array.isArray(input.feature_keys) && input.feature_keys.length ? input.feature_keys : plan.feature_keys_json;
        await applyPlanFeatures(actorUid, school.school_id, fKeys);

        let adminAccount = null;
        let tempPassword = "";
        const adminEmail = String(input.admin_email || sub.contact_email || "").trim().toLowerCase();
        if (adminEmail) {
          tempPassword = String(input.admin_password || makeTempPassword());
          adminAccount = await upsertAccountCompat(actorUid, {
            uid: "adm-" + school.school_id.slice(0, 8),
            email: adminEmail,
            username: adminEmail,
            password: tempPassword,
            full_name: sub.contact_name || orgName,
            role: "school_admin",
            school_id: school.school_id,
            is_super_admin: false,
            active: true
          });
        }

        addAudit(actorUid, "SAAS_TENANT_CREATE", school.school_id, input.reason || "Tạo đơn vị sử dụng mới", { school_code: schoolCode, tenant_type: tenantType, plan_code: planCode, days, max_students: maxStudents });
        const view = decorateSub(school, sub);
        const handover_slip = adminAccount ? buildHandoverSlip({ school, sub, account: adminAccount, tempPassword, settings }) : "";
        return { tenant: view, admin_account: adminAccount ? { uid: adminAccount.uid, email: adminAccount.email, temp_password: tempPassword } : null, handover_slip };
      },

      async listTenants() {
        const schools = platformService && typeof platformService.listSchools === "function"
          ? await platformService.listSchools()
          : [];
        const items = schools.map(sc => decorateSub(sc, subs.get(sc.school_id)));
        return items.sort((a, b) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
      },

      async getTenantSubscription(schoolId) {
        const schools = platformService && typeof platformService.listSchools === "function"
          ? await platformService.listSchools()
          : [];
        const sc = schools.find(s => s.school_id === schoolId) || { school_id: schoolId, school_code: "SCHOOL", school_name: "Đơn vị" };
        return decorateSub(sc, subs.get(schoolId));
      },

      async extendTenantSubscription(actorUid, schoolId, input) {
        const reason = String(input.reason || "").trim();
        if (!reason) throw new Error("REASON_REQUIRED");
        const cur = subs.get(schoolId) || {
          school_id: schoolId,
          tenant_type: "ORGANIZATION",
          plan_code: "SCHOOL_STD",
          subscription_status: "ACTIVE",
          starts_at: new Date().toISOString(),
          expires_at: new Date().toISOString(),
          grace_days: settings.default_grace_days,
          max_students: 1500,
          max_teachers: 120,
          max_campuses: 2,
          watermark_enabled: false,
          trial_extended_count: 0,
          contact_name: "",
          contact_phone: "",
          contact_email: "",
          suspended_reason: "",
          notes: ""
        };
        const now = Date.now();
        const curExp = new Date(cur.expires_at).getTime();
        const baseTime = curExp > now ? curExp : now;
        let nextExp;
        if (!input.expires_at) validateAddDays(input.add_days ?? 30);
        if (input.expires_at) {
          nextExp = new Date(input.expires_at).toISOString();
        } else {
          const addDays = Number(input.add_days || 0);
          if (!Number.isFinite(addDays) || addDays === 0) throw new Error("ADD_DAYS_REQUIRED");
          nextExp = new Date(baseTime + addDays * 86400000).toISOString();
        }
        const nextStatus = input.keep_trial ? "TRIAL" : "ACTIVE";
        const updated = {
          ...cur,
          plan_code: input.plan_code ? String(input.plan_code).toUpperCase() : cur.plan_code,
          subscription_status: nextStatus,
          expires_at: nextExp,
          max_students: input.max_students ? Number(input.max_students) : cur.max_students,
          max_teachers: input.max_teachers ? Number(input.max_teachers) : cur.max_teachers,
          max_campuses: input.max_campuses ? Number(input.max_campuses) : cur.max_campuses,
          watermark_enabled: nextStatus === "TRIAL",
          trial_extended_count: input.keep_trial ? Number(cur.trial_extended_count || 0) + 1 : cur.trial_extended_count,
          suspended_reason: "",
          updated_at: new Date().toISOString()
        };
        subs.set(schoolId, updated);
        if (input.plan_code && plans.has(updated.plan_code)) {
          await applyPlanFeatures(actorUid, schoolId, plans.get(updated.plan_code).feature_keys_json);
        }
        addAudit(actorUid, "SAAS_TENANT_EXTEND", schoolId, reason, { old_expires_at: cur.expires_at, new_expires_at: nextExp, plan_code: updated.plan_code, status: nextStatus });
        return svc.getTenantSubscription(schoolId);
      },

      async setTenantStatus(actorUid, schoolId, { status, reason }) {
        const cleanReason = String(reason || "").trim();
        if (!cleanReason) throw new Error("REASON_REQUIRED");
        if (!["ACTIVE", "SUSPENDED", "TRIAL"].includes(status)) throw new Error("INVALID_STATUS");
        const cur = await svc.getTenantSubscription(schoolId);
        const next = {
          ...cur,
          subscription_status: status,
          watermark_enabled: status === "TRIAL",
          suspended_reason: status === "SUSPENDED" ? cleanReason : "",
          updated_at: new Date().toISOString()
        };
        subs.set(schoolId, next);
        addAudit(actorUid, "SAAS_TENANT_STATUS", schoolId, cleanReason, { old_status: cur.subscription_status, new_status: status });
        return svc.getTenantSubscription(schoolId);
      },

      async submitPublicRegistration(input) {
        const tenantType = input.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
        const orgName = String(input.org_name || input.contact_name || "").trim();
        const contactName = String(input.contact_name || orgName).trim();
        const contactPhone = normalizePhone(input.contact_phone || "");
        const contactEmail = String(input.contact_email || "").trim().toLowerCase();
        if (!orgName || !contactPhone || !contactEmail) throw new Error("MISSING_REQUIRED_FIELDS");

        const dup = checkDuplicateFp({
          tenantType,
          phone: contactPhone,
          email: contactEmail,
          provId: input.prov_id,
          wardId: input.ward_id,
          orgName,
          orgCode: input.org_code_hint
        });

        const lead = {
          lead_id: crypto.randomUUID(),
          tenant_type: tenantType,
          org_name: orgName,
          org_code_hint: String(input.org_code_hint || "").trim(),
          prov_id: String(input.prov_id || "").trim(),
          ward_id: String(input.ward_id || "").trim(),
          school_levels_json: Array.isArray(input.school_levels) && input.school_levels.length ? input.school_levels : ["LOWER_SECONDARY"],
          expected_students: Math.max(1, Number(input.expected_students || (tenantType === "INDIVIDUAL" ? 30 : 200))),
          contact_name: contactName,
          contact_phone: contactPhone,
          contact_email: contactEmail,
          desired_plan_code: String(input.desired_plan_code || (tenantType === "INDIVIDUAL" ? "TRIAL_INDIVIDUAL" : "TRIAL_ORG")),
          note: String(input.note || "").trim(),
          status: "NEW",
          duplicate_risk_flag: dup.isDuplicate,
          duplicate_reason: dup.reason,
          matched_school_id: dup.matchedSchoolId,
          approved_school_id: null,
          reviewed_by: "",
          review_note: "",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };

        if (tenantType === "INDIVIDUAL" && settings.auto_trial_individual && !dup.isDuplicate) {
          const created = await svc.createManagedTenant("auto-trial-engine", {
            tenant_type: "INDIVIDUAL",
            school_name: orgName,
            plan_code: "TRIAL_INDIVIDUAL",
            subscription_status: "TRIAL",
            days: settings.default_trial_days_ind,
            max_students: settings.default_trial_students_ind,
            contact_name: contactName,
            contact_phone: contactPhone,
            contact_email: contactEmail,
            admin_email: contactEmail,
            reason: "Tự động cấp dùng thử Cá nhân (chưa trùng SĐT/Email)"
          });
          lead.status = "AUTO_APPROVED";
          lead.approved_school_id = created.tenant.school_id;
          lead.reviewed_by = "auto-trial-engine";
          lead.review_note = "Tự động duyệt do SĐT/Email chưa từng dùng thử";
          leads.set(lead.lead_id, lead);
          return {
            mode: "AUTO_ACTIVATED",
            lead,
            tenant: created.tenant,
            credentials: created.admin_account,
            handover_slip: created.handover_slip,
            contact: await svc.getPublicPlatformInfo()
          };
        }

        leads.set(lead.lead_id, lead);
        return {
          mode: "PENDING_REVIEW",
          lead,
          duplicate_blocked_auto_trial: tenantType === "INDIVIDUAL" && dup.isDuplicate,
          message: dup.isDuplicate
            ? "Thông tin SĐT/Email hoặc đơn vị này đã từng dùng thử trước đây nên không thể kích hoạt tự động. Yêu cầu đã được chuyển tới Ban Quản trị để hỗ trợ gia hạn hoặc mở gói phù hợp."
            : "Đã tiếp nhận yêu cầu đăng ký. Ban Quản trị sẽ liên hệ xác nhận và kích hoạt thời hạn dùng thử phù hợp cho đơn vị.",
          contact: await svc.getPublicPlatformInfo()
        };
      },

      async listLeads() {
        return [...leads.values()].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      },

      async approveLead(actorUid, leadId, input = {}) {
        const lead = leads.get(leadId);
        if (!lead) throw new Error("LEAD_NOT_FOUND");
        if (lead.status === "APPROVED" || lead.status === "AUTO_APPROVED") throw new Error("LEAD_ALREADY_APPROVED");
        const created = await svc.createManagedTenant(actorUid, {
          tenant_type: lead.tenant_type,
          school_name: input.school_name || lead.org_name,
          school_code: input.school_code || lead.org_code_hint || undefined,
          prov_id: lead.prov_id,
          ward_id: lead.ward_id,
          school_levels: lead.school_levels_json,
          plan_code: input.plan_code || lead.desired_plan_code,
          subscription_status: input.subscription_status || "TRIAL",
          days: input.days || (lead.tenant_type === "INDIVIDUAL" ? settings.default_trial_days_ind : settings.default_trial_days_org),
          max_students: input.max_students || (lead.tenant_type === "INDIVIDUAL" ? settings.default_trial_students_ind : settings.default_trial_students_org),
          max_teachers: input.max_teachers,
          max_campuses: input.max_campuses,
          contact_name: lead.contact_name,
          contact_phone: lead.contact_phone,
          contact_email: lead.contact_email,
          admin_email: input.admin_email || lead.contact_email,
          feature_keys: input.feature_keys,
          reason: input.review_note || "SuperAdmin duyệt yêu cầu đăng ký"
        });
        lead.status = "APPROVED";
        lead.approved_school_id = created.tenant.school_id;
        lead.reviewed_by = actorUid;
        lead.review_note = String(input.review_note || "Đã duyệt");
        lead.updated_at = new Date().toISOString();
        leads.set(leadId, lead);
        return { lead, ...created };
      },

      async rejectLead(actorUid, leadId, reason) {
        const lead = leads.get(leadId);
        if (!lead) throw new Error("LEAD_NOT_FOUND");
        lead.status = "REJECTED";
        lead.reviewed_by = actorUid;
        lead.review_note = String(reason || "Từ chối");
        lead.updated_at = new Date().toISOString();
        leads.set(leadId, lead);
        addAudit(actorUid, "SAAS_LEAD_REJECT", leadId, lead.review_note, { org_name: lead.org_name });
        return lead;
      },

      async createBillingOrder(actorUid, schoolId, input) {
        const sub = await svc.getTenantSubscription(schoolId);
        const planCode = String(input.plan_code || sub.plan_code || "SCHOOL_STD").toUpperCase();
        const plan = plans.get(planCode);
        const { months, addDays, amountVnd } = validateBillingInput(sub, plan, input);
        const orderCode = makeOrderCode();
        const memo = String(settings.transfer_memo_template || "ES {SCHOOL_CODE} {ORDER_CODE}")
          .replace(/\{SCHOOL_CODE\}/g, sub.school_code || "SCHOOL")
          .replace(/\{ORDER_CODE\}/g, orderCode);
        const order = {
          order_id: crypto.randomUUID(),
          order_code: orderCode,
          school_id: schoolId,
          school_code: sub.school_code || "",
          school_name: sub.school_name || "",
          plan_code: planCode,
          months,
          add_days: addDays,
          amount_vnd: amountVnd,
          transfer_memo: memo,
          vietqr_url: buildVietQrUrl(settings, amountVnd, memo),
          proof_ref: String(input.proof_ref || "").trim(),
          bank_tx_ref: "",
          status: "PENDING_PAYMENT",
          created_by: actorUid || "",
          confirmed_by: "",
          note: String(input.note || "").trim(),
          created_at: new Date().toISOString(),
          confirmed_at: null
        };
        orders.set(order.order_id, order);
        return order;
      },

      async listOrders({ schoolId = null } = {}) {
        let arr = [...orders.values()];
        if (schoolId) arr = arr.filter(o => o.school_id === schoolId);
        return arr.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      },

      async confirmOrder(actorUid, orderId, { bank_tx_ref = "", note = "" } = {}) {
        const order = orders.get(orderId);
        if (!order) throw new Error("ORDER_NOT_FOUND");
        if (order.status === "PAID") throw new Error("ORDER_ALREADY_PAID");
        if (order.status !== "PENDING_PAYMENT") throw new Error("ORDER_NOT_PENDING");
        order.status = "PAID";
        order.bank_tx_ref = String(bank_tx_ref || "").trim();
        order.confirmed_by = actorUid;
        order.confirmed_at = new Date().toISOString();
        if (note) order.note = String(note);
        orders.set(orderId, order);
        const tenant = await svc.extendTenantSubscription(actorUid, order.school_id, {
          add_days: order.add_days,
          plan_code: order.plan_code,
          reason: `Xác nhận thanh toán đơn ${order.order_code}${order.bank_tx_ref ? " (GD: " + order.bank_tx_ref + ")" : ""}`
        });
        return { order, tenant };
      },

      async rejectOrder(actorUid, orderId, reason) {
        const order = orders.get(orderId);
        if (!order) throw new Error("ORDER_NOT_FOUND");
        if (order.status === "PAID") throw new Error("ORDER_ALREADY_PAID");
        order.status = "REJECTED";
        order.confirmed_by = actorUid;
        order.note = String(reason || "Không khớp giao dịch");
        order.confirmed_at = new Date().toISOString();
        orders.set(orderId, order);
        addAudit(actorUid, "SAAS_ORDER_REJECT", orderId, order.note, { order_code: order.order_code });
        return order;
      },

      async getOverview() {
        const allTenants = await svc.listTenants();
        const allLeads = await svc.listLeads();
        const allOrders = await svc.listOrders();
        return {
          total_tenants: allTenants.length,
          active_tenants: allTenants.filter(t => t.effective_status === "ACTIVE").length,
          trial_tenants: allTenants.filter(t => t.effective_status === "TRIAL").length,
          expiring_soon_15d: allTenants.filter(t => t.days_left >= 0 && t.days_left <= 15 && t.effective_status !== "SUSPENDED").length,
          expired_or_grace: allTenants.filter(t => t.effective_status === "GRACE" || t.effective_status === "EXPIRED").length,
          suspended_tenants: allTenants.filter(t => t.effective_status === "SUSPENDED").length,
          pending_leads: allLeads.filter(l => l.status === "NEW" || l.status === "CONTACTED").length,
          duplicate_suspect_leads: allLeads.filter(l => l.duplicate_risk_flag && l.status === "NEW").length,
          pending_orders: allOrders.filter(o => o.status === "PENDING_PAYMENT").length,
          total_paid_vnd: allOrders.filter(o => o.status === "PAID").reduce((s, o) => s + Number(o.amount_vnd || 0), 0),
          recent_audits: audits.slice(0, 20)
        };
      }
    };
    return svc;
  }

  // ---------------- POSTGRESQL IMPLEMENTATION ----------------
  let schemaReadyPromise = null;
  async function ensureSchema() {
    if (!schemaReadyPromise) {
      schemaReadyPromise = (async () => {
        const c = await pgPool.connect();
        try {
          const sql = fs.readFileSync(SQL_013_PATH, "utf8");
          await c.query(sql);
          await c.query("INSERT INTO saas_platform_settings (setting_key) VALUES ('default') ON CONFLICT (setting_key) DO NOTHING");
          for (const p of DEFAULT_PLANS) {
            await c.query(
              `INSERT INTO saas_subscription_plans (plan_code, plan_name, tenant_type, is_trial, price_monthly_vnd, default_days, max_students, max_teachers, max_campuses, feature_keys_json, description, is_active, sort_order)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13) ON CONFLICT (plan_code) DO NOTHING`,
              [p.plan_code, p.plan_name, p.tenant_type, p.is_trial, p.price_monthly_vnd, p.default_days, p.max_students, p.max_teachers, p.max_campuses, JSON.stringify(p.feature_keys_json), p.description, p.is_active, p.sort_order]
            );
          }
          const migFlex = await c.query("SELECT 1 FROM saas_audit_logs WHERE action = 'MIGRATION_FLEXIBLE_PRICING_V1' LIMIT 1");
          if (migFlex.rowCount === 0) {
            await c.query(
              `UPDATE saas_subscription_plans SET price_monthly_vnd = 0, updated_at = NOW()
               WHERE (plan_code = 'INDIVIDUAL_PRO' AND price_monthly_vnd = 99000)
                  OR (plan_code = 'SCHOOL_STD' AND price_monthly_vnd = 490000)
                  OR (plan_code = 'SCHOOL_PRO' AND price_monthly_vnd = 890000)`
            );
            await c.query(
              "INSERT INTO saas_audit_logs (actor_uid, action, target_id, reason, detail_json) VALUES ('system', 'MIGRATION_FLEXIBLE_PRICING_V1', 'plans', 'Chuyển bảng giá mặc định sang hình thức linh hoạt', '{}'::jsonb)"
            );
          }
        } catch (err) {
          schemaReadyPromise = null;
          throw err;
        } finally {
          c.release();
        }
      })();
    }
    return schemaReadyPromise;
  }

  async function withTx(fn) {
    await ensureSchema();
    const c = await pgPool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.is_super_admin', 'true', true)");
      const out = await fn(c);
      await c.query("COMMIT");
      return out;
    } catch (err) {
      try { await c.query("ROLLBACK"); } catch {}
      throw err;
    } finally {
      c.release();
    }
  }

  async function pgGetSettings(c) {
    const r = await c.query("SELECT * FROM saas_platform_settings WHERE setting_key = 'default'");
    return r.rows[0] || { ...DEFAULT_SETTINGS };
  }

  async function pgAudit(c, actorUid, action, targetId, reason, detail = {}) {
    await c.query(
      "INSERT INTO saas_audit_logs (actor_uid, action, target_id, reason, detail_json) VALUES ($1,$2,$3,$4,$5::jsonb)",
      [actorUid || "system", action, String(targetId || ""), String(reason || ""), JSON.stringify(detail)]
    );
  }

  const pgSvc = {
    async getPublicPlatformInfo() {
      return withTx(async (c) => {
        const s = await pgGetSettings(c);
        const pr = await c.query("SELECT * FROM saas_subscription_plans WHERE is_active = TRUE ORDER BY sort_order ASC, plan_code ASC");
        return { ...s, plans: pr.rows };
      });
    },

    async getSettings() {
      return withTx((c) => pgGetSettings(c));
    },

    async updateSettings(actorUid, input) {
      return withTx(async (c) => {
        const cur = await pgGetSettings(c);
        const next = { ...cur };
        const allowed = Object.keys(DEFAULT_SETTINGS).filter(k => k !== "setting_key");
        for (const k of allowed) {
          if (input[k] !== undefined) next[k] = input[k];
        }
        await c.query(
          `UPDATE saas_platform_settings SET
            provider_name=$1, contact_person=$2, hotline=$3, zalo_contact=$4, support_email=$5,
            support_hours=$6, provider_address=$7, tax_code=$8, bank_bin=$9, bank_name=$10,
            bank_account_no=$11, bank_account_name=$12, bank_branch=$13, transfer_memo_template=$14,
            invoice_note=$15, auto_trial_individual=$16, default_trial_days_org=$17,
            default_trial_students_org=$18, default_trial_days_ind=$19, default_trial_students_ind=$20,
            default_grace_days=$21, broadcast_banner=$22, updated_at=NOW()
           WHERE setting_key='default'`,
          [
            next.provider_name, next.contact_person, next.hotline, next.zalo_contact, next.support_email,
            next.support_hours, next.provider_address, next.tax_code, next.bank_bin, next.bank_name,
            next.bank_account_no, next.bank_account_name, next.bank_branch, next.transfer_memo_template,
            next.invoice_note, Boolean(next.auto_trial_individual), Number(next.default_trial_days_org),
            Number(next.default_trial_students_org), Number(next.default_trial_days_ind), Number(next.default_trial_students_ind),
            Number(next.default_grace_days), next.broadcast_banner
          ]
        );
        await pgAudit(c, actorUid, "SAAS_SETTINGS_UPDATE", "default", "Cập nhật cấu hình nền tảng & thanh toán", { updated: true });
        return pgGetSettings(c);
      });
    },

    async listPlans() {
      return withTx(async (c) => {
        const r = await c.query("SELECT * FROM saas_subscription_plans ORDER BY sort_order ASC, plan_code ASC");
        return r.rows;
      });
    },

    async upsertPlan(actorUid, input) {
      const code = String(input.plan_code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
      if (!code) throw new Error("PLAN_CODE_REQUIRED");
      return withTx(async (c) => {
        const curR = await c.query("SELECT * FROM saas_subscription_plans WHERE plan_code = $1", [code]);
        const prev = curR.rows[0] || {};
        const row = {
          plan_code: code,
          plan_name: String(input.plan_name || prev.plan_name || code).trim(),
          tenant_type: ["ORGANIZATION", "INDIVIDUAL", "ANY"].includes(input.tenant_type) ? input.tenant_type : (prev.tenant_type || "ORGANIZATION"),
          is_trial: input.is_trial !== undefined ? Boolean(input.is_trial) : Boolean(prev.is_trial),
          price_monthly_vnd: Math.max(0, Number(input.price_monthly_vnd ?? prev.price_monthly_vnd ?? 0)),
          default_days: Math.max(1, Number(input.default_days ?? prev.default_days ?? 30)),
          max_students: Math.max(1, Number(input.max_students ?? prev.max_students ?? 100)),
          max_teachers: Math.max(1, Number(input.max_teachers ?? prev.max_teachers ?? 10)),
          max_campuses: Math.max(1, Number(input.max_campuses ?? prev.max_campuses ?? 1)),
          feature_keys_json: Array.isArray(input.feature_keys_json) ? input.feature_keys_json : (prev.feature_keys_json || []),
          description: String(input.description ?? prev.description ?? ""),
          is_active: input.is_active !== undefined ? Boolean(input.is_active) : (prev.is_active ?? true),
          sort_order: Number(input.sort_order ?? prev.sort_order ?? 10)
        };
        const out = await c.query(
          `INSERT INTO saas_subscription_plans (plan_code, plan_name, tenant_type, is_trial, price_monthly_vnd, default_days, max_students, max_teachers, max_campuses, feature_keys_json, description, is_active, sort_order, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,NOW())
           ON CONFLICT (plan_code) DO UPDATE SET
             plan_name=EXCLUDED.plan_name, tenant_type=EXCLUDED.tenant_type, is_trial=EXCLUDED.is_trial,
             price_monthly_vnd=EXCLUDED.price_monthly_vnd, default_days=EXCLUDED.default_days,
             max_students=EXCLUDED.max_students, max_teachers=EXCLUDED.max_teachers, max_campuses=EXCLUDED.max_campuses,
             feature_keys_json=EXCLUDED.feature_keys_json, description=EXCLUDED.description,
             is_active=EXCLUDED.is_active, sort_order=EXCLUDED.sort_order, updated_at=NOW()
           RETURNING *`,
          [row.plan_code, row.plan_name, row.tenant_type, row.is_trial, row.price_monthly_vnd, row.default_days, row.max_students, row.max_teachers, row.max_campuses, JSON.stringify(row.feature_keys_json), row.description, row.is_active, row.sort_order]
        );
        await pgAudit(c, actorUid, "SAAS_PLAN_UPSERT", code, "Cập nhật gói dịch vụ", { price: row.price_monthly_vnd });
        return out.rows[0];
      });
    },

    async createManagedTenant(actorUid, input) {
      const settings = await pgSvc.getSettings();
      const plansList = await pgSvc.listPlans();
      const planMap = new Map(plansList.map(p => [p.plan_code, p]));
      const tenantType = input.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
      const orgName = String(input.school_name || input.org_name || "").trim();
      if (!orgName) throw new Error("SCHOOL_NAME_REQUIRED");
      const schoolCode = String(input.school_code || makeSchoolCode(tenantType, orgName, input.contact_phone)).trim().toUpperCase();
      const planCode = String(input.plan_code || (tenantType === "INDIVIDUAL" ? "TRIAL_INDIVIDUAL" : "TRIAL_ORG")).trim().toUpperCase();
      const plan = planMap.get(planCode) || DEFAULT_PLANS[0];
      const status = ["TRIAL", "ACTIVE"].includes(input.subscription_status) ? input.subscription_status : (plan.is_trial ? "TRIAL" : "ACTIVE");
      const days = Math.max(1, Number(input.days || (status === "TRIAL"
        ? (tenantType === "INDIVIDUAL" ? settings.default_trial_days_ind : settings.default_trial_days_org)
        : plan.default_days)));
      const maxStudents = Math.max(1, Number(input.max_students || (status === "TRIAL"
        ? (tenantType === "INDIVIDUAL" ? settings.default_trial_students_ind : settings.default_trial_students_org)
        : plan.max_students)));
      const maxTeachers = Math.max(1, Number(input.max_teachers || plan.max_teachers || (tenantType === "INDIVIDUAL" ? 1 : 50)));
      const maxCampuses = Math.max(1, Number(input.max_campuses || plan.max_campuses || 1));

      const school = await platformService.createSchool(actorUid, {
        school_code: schoolCode,
        school_name: orgName,
        prov_id: String(input.prov_id || ""),
        ward_id: String(input.ward_id || ""),
        school_levels: Array.isArray(input.school_levels) && input.school_levels.length ? input.school_levels : ["LOWER_SECONDARY"]
      });

      const normPhone = normalizePhone(input.contact_phone || "");
      const normMail = String(input.contact_email || "").trim().toLowerCase();
      const sub = await withTx(async (c) => {
        const expIso = new Date(Date.now() + days * 86400000).toISOString();
        const r = await c.query(
          `INSERT INTO saas_subscriptions (school_id, tenant_type, plan_code, subscription_status, starts_at, expires_at, grace_days, max_students, max_teachers, max_campuses, watermark_enabled, contact_name, contact_phone, contact_email, notes, updated_at)
           VALUES ($1,$2,$3,$4,NOW(),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
           ON CONFLICT (school_id) DO UPDATE SET
             tenant_type=EXCLUDED.tenant_type, plan_code=EXCLUDED.plan_code, subscription_status=EXCLUDED.subscription_status,
             expires_at=EXCLUDED.expires_at, max_students=EXCLUDED.max_students, max_teachers=EXCLUDED.max_teachers,
             max_campuses=EXCLUDED.max_campuses, watermark_enabled=EXCLUDED.watermark_enabled,
             contact_name=EXCLUDED.contact_name, contact_phone=EXCLUDED.contact_phone, contact_email=EXCLUDED.contact_email,
             updated_at=NOW()
           RETURNING *`,
          [school.school_id, tenantType, planCode, status, expIso, Number(settings.default_grace_days || 5), maxStudents, maxTeachers, maxCampuses, status === "TRIAL", String(input.contact_name || orgName), normPhone, normMail, String(input.notes || "")]
        );
        if (status === "TRIAL") {
          const fps = [];
          if (normPhone) fps.push(["PHONE", sha256(normPhone)]);
          const em = normalizeEmail(normMail);
          if (em.normalized) fps.push(["EMAIL", sha256(em.normalized)]);
          if (tenantType === "ORGANIZATION") fps.push(["ORG_IDENTITY", sha256(normalizeOrgIdentity(input.prov_id, input.ward_id, orgName, schoolCode))]);
          for (const [ft, fh] of fps) {
            await c.query(
              "INSERT INTO saas_trial_fingerprints (fp_type, fp_hash, tenant_type, first_school_id, first_org_name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (fp_type, fp_hash) DO NOTHING",
              [ft, fh, tenantType, school.school_id, orgName]
            );
          }
        }
        await pgAudit(c, actorUid, "SAAS_TENANT_CREATE", school.school_id, input.reason || "Tạo đơn vị mới", { school_code: schoolCode, tenant_type: tenantType, plan_code: planCode, days, max_students: maxStudents });
        return r.rows[0];
      });

      const fKeys = Array.isArray(input.feature_keys) && input.feature_keys.length ? input.feature_keys : plan.feature_keys_json;
      await applyPlanFeatures(actorUid, school.school_id, fKeys);

      let adminAccount = null;
      let tempPassword = "";
      const adminEmail = String(input.admin_email || normMail || "").trim().toLowerCase();
      if (adminEmail) {
        tempPassword = String(input.admin_password || makeTempPassword());
        adminAccount = await upsertAccountCompat(actorUid, {
          uid: "adm-" + school.school_id.slice(0, 8),
          email: adminEmail,
          username: adminEmail,
          password: tempPassword,
          full_name: sub.contact_name || orgName,
          role: "school_admin",
          school_id: school.school_id,
          is_super_admin: false,
          active: true
        });
      }
      const view = { ...school, ...sub, effective_status: computeEffectiveStatus(sub), days_left: computeDaysLeft(sub.expires_at) };
      const handover_slip = adminAccount ? buildHandoverSlip({ school, sub, account: adminAccount, tempPassword, settings }) : "";
      return { tenant: view, admin_account: adminAccount ? { uid: adminAccount.uid, email: adminAccount.email, temp_password: tempPassword } : null, handover_slip };
    },

    async listTenants() {
      const schools = await platformService.listSchools();
      return withTx(async (c) => {
        const s = await pgGetSettings(c);
        const r = await c.query("SELECT * FROM saas_subscriptions");
        const map = new Map(r.rows.map(row => [row.school_id, row]));
        return schools.map(sc => {
          const sub = map.get(sc.school_id) || {
            school_id: sc.school_id, tenant_type: "ORGANIZATION", plan_code: "SCHOOL_STD",
            subscription_status: "ACTIVE", starts_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 365 * 86400000).toISOString(),
            grace_days: s.default_grace_days, max_students: 1500, max_teachers: 120, max_campuses: 2,
            watermark_enabled: false, trial_extended_count: 0, contact_name: "", contact_phone: "", contact_email: "", suspended_reason: ""
          };
          return { ...sc, ...sub, effective_status: computeEffectiveStatus(sub), days_left: computeDaysLeft(sub.expires_at) };
        }).sort((a, b) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
      });
    },

    async getTenantSubscription(schoolId) {
      const all = await pgSvc.listTenants();
      return all.find(t => t.school_id === schoolId) || { school_id: schoolId, school_code: "SCHOOL", school_name: "Đơn vị", subscription_status: "ACTIVE", effective_status: "ACTIVE", days_left: 365, plan_code: "SCHOOL_STD" };
    },

    async extendTenantSubscription(actorUid, schoolId, input) {
        if (!input.expires_at) validateAddDays(input.add_days ?? 30);
      const reason = String(input.reason || "").trim();
      if (!reason) throw new Error("REASON_REQUIRED");
      await withTx(async (c) => {
        const s = await pgGetSettings(c);
        const curR = await c.query("SELECT * FROM saas_subscriptions WHERE school_id = $1", [schoolId]);
        const cur = curR.rows[0] || { expires_at: new Date().toISOString(), plan_code: "SCHOOL_STD", max_students: 1500, max_teachers: 120, max_campuses: 2, trial_extended_count: 0 };
        const now = Date.now();
        const curExp = new Date(cur.expires_at).getTime();
        const base = curExp > now ? curExp : now;
        const nextExp = input.expires_at ? new Date(input.expires_at).toISOString() : new Date(base + Number(input.add_days || 0) * 86400000).toISOString();
        const nextStatus = input.keep_trial ? "TRIAL" : "ACTIVE";
        const nextPlan = input.plan_code ? String(input.plan_code).toUpperCase() : cur.plan_code;
        await c.query(
          `INSERT INTO saas_subscriptions (school_id, plan_code, subscription_status, expires_at, grace_days, max_students, max_teachers, max_campuses, watermark_enabled, trial_extended_count, suspended_reason, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'',NOW())
           ON CONFLICT (school_id) DO UPDATE SET
             plan_code=EXCLUDED.plan_code, subscription_status=EXCLUDED.subscription_status, expires_at=EXCLUDED.expires_at,
             max_students=EXCLUDED.max_students, max_teachers=EXCLUDED.max_teachers, max_campuses=EXCLUDED.max_campuses,
             watermark_enabled=EXCLUDED.watermark_enabled, trial_extended_count=EXCLUDED.trial_extended_count,
             suspended_reason='', updated_at=NOW()`,
          [
            schoolId, nextPlan, nextStatus, nextExp, Number(s.default_grace_days || 5),
            Number(input.max_students || cur.max_students || 1500),
            Number(input.max_teachers || cur.max_teachers || 120),
            Number(input.max_campuses || cur.max_campuses || 2),
            nextStatus === "TRIAL",
            input.keep_trial ? Number(cur.trial_extended_count || 0) + 1 : Number(cur.trial_extended_count || 0)
          ]
        );
        await pgAudit(c, actorUid, "SAAS_TENANT_EXTEND", schoolId, reason, { old_expires_at: cur.expires_at, new_expires_at: nextExp, plan_code: nextPlan });
      });
      return pgSvc.getTenantSubscription(schoolId);
    },

    async setTenantStatus(actorUid, schoolId, { status, reason }) {
      const cleanReason = String(reason || "").trim();
      if (!cleanReason) throw new Error("REASON_REQUIRED");
      if (!["ACTIVE", "SUSPENDED", "TRIAL"].includes(status)) throw new Error("INVALID_STATUS");
      await withTx(async (c) => {
        await c.query(
          `INSERT INTO saas_subscriptions (school_id, subscription_status, watermark_enabled, suspended_reason, updated_at)
           VALUES ($1,$2,$3,$4,NOW())
           ON CONFLICT (school_id) DO UPDATE SET
             subscription_status=EXCLUDED.subscription_status, watermark_enabled=EXCLUDED.watermark_enabled,
             suspended_reason=EXCLUDED.suspended_reason, updated_at=NOW()`,
          [schoolId, status, status === "TRIAL", status === "SUSPENDED" ? cleanReason : ""]
        );
        await pgAudit(c, actorUid, "SAAS_TENANT_STATUS", schoolId, cleanReason, { new_status: status });
      });
      return pgSvc.getTenantSubscription(schoolId);
    },

    async submitPublicRegistration(input) {
      const tenantType = input.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
      const orgName = String(input.org_name || input.contact_name || "").trim();
      const contactName = String(input.contact_name || orgName).trim();
      const contactPhone = normalizePhone(input.contact_phone || "");
      const contactEmail = String(input.contact_email || "").trim().toLowerCase();
      if (!orgName || !contactPhone || !contactEmail) throw new Error("MISSING_REQUIRED_FIELDS");

      const check = await withTx(async (c) => {
        const s = await pgGetSettings(c);
        const normEmail = normalizeEmail(contactEmail);
        const hashes = [sha256(contactPhone)];
        if (normEmail.normalized) hashes.push(sha256(normEmail.normalized));
        if (tenantType === "ORGANIZATION") hashes.push(sha256(normalizeOrgIdentity(input.prov_id, input.ward_id, orgName, input.org_code_hint)));
        const fpR = await c.query("SELECT * FROM saas_trial_fingerprints WHERE fp_hash = ANY($1::text[])", [hashes]);
        const reasons = fpR.rows.map(r => `Trùng ${r.fp_type} với đơn vị "${r.first_org_name}"`);
        if (normEmail.disposable) reasons.push(`Email tạm thời (${normEmail.domain})`);
        return { settings: s, isDuplicate: reasons.length > 0, reason: reasons.join(" ; "), matchedSchoolId: fpR.rows[0]?.first_school_id || null };
      });

      if (tenantType === "INDIVIDUAL" && check.settings.auto_trial_individual && !check.isDuplicate) {
        const created = await pgSvc.createManagedTenant("auto-trial-engine", {
          tenant_type: "INDIVIDUAL", school_name: orgName, plan_code: "TRIAL_INDIVIDUAL",
          subscription_status: "TRIAL", days: check.settings.default_trial_days_ind,
          max_students: check.settings.default_trial_students_ind,
          contact_name: contactName, contact_phone: contactPhone, contact_email: contactEmail,
          admin_email: contactEmail, reason: "Tự động cấp dùng thử Cá nhân"
        });
        const lead = await withTx(async (c) => {
          const r = await c.query(
            `INSERT INTO saas_registration_leads (tenant_type, org_name, contact_name, contact_phone, contact_email, desired_plan_code, note, status, approved_school_id, reviewed_by, review_note)
             VALUES ($1,$2,$3,$4,$5,'TRIAL_INDIVIDUAL',$6,'AUTO_APPROVED',$7,'auto-trial-engine','Tự động duyệt') RETURNING *`,
            [tenantType, orgName, contactName, contactPhone, contactEmail, String(input.note || ""), created.tenant.school_id]
          );
          return r.rows[0];
        });
        return { mode: "AUTO_ACTIVATED", lead, tenant: created.tenant, credentials: created.admin_account, handover_slip: created.handover_slip, contact: await pgSvc.getPublicPlatformInfo() };
      }

      const lead = await withTx(async (c) => {
        const r = await c.query(
          `INSERT INTO saas_registration_leads (tenant_type, org_name, org_code_hint, prov_id, ward_id, school_levels_json, expected_students, contact_name, contact_phone, contact_email, desired_plan_code, note, status, duplicate_risk_flag, duplicate_reason, matched_school_id)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,'NEW',$13,$14,$15) RETURNING *`,
          [
            tenantType, orgName, String(input.org_code_hint || ""), String(input.prov_id || ""), String(input.ward_id || ""),
            JSON.stringify(Array.isArray(input.school_levels) && input.school_levels.length ? input.school_levels : ["LOWER_SECONDARY"]),
            Math.max(1, Number(input.expected_students || 100)), contactName, contactPhone, contactEmail,
            String(input.desired_plan_code || (tenantType === "INDIVIDUAL" ? "TRIAL_INDIVIDUAL" : "TRIAL_ORG")),
            String(input.note || ""), check.isDuplicate, check.reason, check.matchedSchoolId
          ]
        );
        return r.rows[0];
      });
      return {
        mode: "PENDING_REVIEW",
        lead,
        duplicate_blocked_auto_trial: tenantType === "INDIVIDUAL" && check.isDuplicate,
        message: check.isDuplicate
          ? "Thông tin SĐT/Email hoặc đơn vị này đã từng dùng thử trước đây nên không thể kích hoạt tự động. Yêu cầu đã chuyển tới Ban Quản trị để hỗ trợ."
          : "Đã tiếp nhận yêu cầu đăng ký. Ban Quản trị sẽ liên hệ xác nhận và cấp thời hạn phù hợp.",
        contact: await pgSvc.getPublicPlatformInfo()
      };
    },

    async listLeads() {
      return withTx(async (c) => (await c.query("SELECT * FROM saas_registration_leads ORDER BY created_at DESC LIMIT 200")).rows);
    },

    async approveLead(actorUid, leadId, input = {}) {
      const lead = await withTx(async (c) => (await c.query("SELECT * FROM saas_registration_leads WHERE lead_id = $1", [leadId])).rows[0]);
      if (!lead) throw new Error("LEAD_NOT_FOUND");
      if (lead.status === "APPROVED" || lead.status === "AUTO_APPROVED") throw new Error("LEAD_ALREADY_APPROVED");
      const created = await pgSvc.createManagedTenant(actorUid, {
        tenant_type: lead.tenant_type,
        school_name: input.school_name || lead.org_name,
        school_code: input.school_code || lead.org_code_hint || undefined,
        prov_id: lead.prov_id, ward_id: lead.ward_id, school_levels: lead.school_levels_json,
        plan_code: input.plan_code || lead.desired_plan_code,
        subscription_status: input.subscription_status || "TRIAL",
        days: input.days, max_students: input.max_students, max_teachers: input.max_teachers, max_campuses: input.max_campuses,
        contact_name: lead.contact_name, contact_phone: lead.contact_phone, contact_email: lead.contact_email,
        admin_email: input.admin_email || lead.contact_email, feature_keys: input.feature_keys,
        reason: input.review_note || "SuperAdmin duyệt yêu cầu đăng ký"
      });
      const updatedLead = await withTx(async (c) => {
        const r = await c.query(
          "UPDATE saas_registration_leads SET status='APPROVED', approved_school_id=$2, reviewed_by=$3, review_note=$4, updated_at=NOW() WHERE lead_id=$1 RETURNING *",
          [leadId, created.tenant.school_id, actorUid, String(input.review_note || "Đã duyệt")]
        );
        return r.rows[0];
      });
      return { lead: updatedLead, ...created };
    },

    async rejectLead(actorUid, leadId, reason) {
      return withTx(async (c) => {
        const r = await c.query(
          "UPDATE saas_registration_leads SET status='REJECTED', reviewed_by=$2, review_note=$3, updated_at=NOW() WHERE lead_id=$1 RETURNING *",
          [leadId, actorUid, String(reason || "Từ chối")]
        );
        if (!r.rows[0]) throw new Error("LEAD_NOT_FOUND");
        await pgAudit(c, actorUid, "SAAS_LEAD_REJECT", leadId, String(reason || "Từ chối"));
        return r.rows[0];
      });
    },

    async createBillingOrder(actorUid, schoolId, input) {
      const sub = await pgSvc.getTenantSubscription(schoolId);
      return withTx(async (c) => {
        const s = await pgGetSettings(c);
        const planCode = String(input.plan_code || sub.plan_code || "SCHOOL_STD").toUpperCase();
        const pr = await c.query("SELECT * FROM saas_subscription_plans WHERE plan_code = $1", [planCode]);
        const plan = pr.rows[0];
        const { months, addDays, amountVnd } = validateBillingInput(sub, plan, input);
        const orderCode = makeOrderCode();
        const memo = String(s.transfer_memo_template || "ES {SCHOOL_CODE} {ORDER_CODE}")
          .replace(/\{SCHOOL_CODE\}/g, sub.school_code || "SCHOOL")
          .replace(/\{ORDER_CODE\}/g, orderCode);
        const qr = buildVietQrUrl(s, amountVnd, memo);
        const r = await c.query(
          `INSERT INTO saas_billing_orders (order_code, school_id, school_code, school_name, plan_code, months, add_days, amount_vnd, transfer_memo, vietqr_url, proof_ref, status, created_by, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING_PAYMENT',$12,$13) RETURNING *`,
          [orderCode, schoolId, sub.school_code || "", sub.school_name || "", planCode, months, addDays, amountVnd, memo, qr, String(input.proof_ref || ""), actorUid || "", String(input.note || "")]
        );
        return r.rows[0];
      });
    },

    async listOrders({ schoolId = null } = {}) {
      return withTx(async (c) => {
        const r = schoolId
          ? await c.query("SELECT * FROM saas_billing_orders WHERE school_id = $1 ORDER BY created_at DESC LIMIT 200", [schoolId])
          : await c.query("SELECT * FROM saas_billing_orders ORDER BY created_at DESC LIMIT 200");
        return r.rows;
      });
    },

    async confirmOrder(actorUid, orderId, { bank_tx_ref = "", note = "" } = {}) {
      const order = await withTx(async (c) => {
        const cur = (await c.query("SELECT * FROM saas_billing_orders WHERE order_id = $1", [orderId])).rows[0];
        if (!cur) throw new Error("ORDER_NOT_FOUND");
        if (cur.status === "PAID") throw new Error("ORDER_ALREADY_PAID");
        const r = await c.query(
          "UPDATE saas_billing_orders SET status='PAID', bank_tx_ref=$2, confirmed_by=$3, note=COALESCE(NULLIF($4,''), note), confirmed_at=NOW() WHERE order_id=$1 RETURNING *",
          [orderId, String(bank_tx_ref || ""), actorUid, String(note || "")]
        );
        return r.rows[0];
      });
      const tenant = await pgSvc.extendTenantSubscription(actorUid, order.school_id, {
        add_days: order.add_days,
        plan_code: order.plan_code,
        reason: `Xác nhận thanh toán đơn ${order.order_code}${order.bank_tx_ref ? " (GD: " + order.bank_tx_ref + ")" : ""}`
      });
      return { order, tenant };
    },

    async rejectOrder(actorUid, orderId, reason) {
      return withTx(async (c) => {
        const r = await c.query(
          "UPDATE saas_billing_orders SET status='REJECTED', confirmed_by=$2, note=$3, confirmed_at=NOW() WHERE order_id=$1 RETURNING *",
          [orderId, actorUid, String(reason || "Không khớp giao dịch")]
        );
        if (!r.rows[0]) throw new Error("ORDER_NOT_FOUND");
        await pgAudit(c, actorUid, "SAAS_ORDER_REJECT", orderId, String(reason || "Không khớp giao dịch"));
        return r.rows[0];
      });
    },

    async getOverview() {
      const allTenants = await pgSvc.listTenants();
      const allLeads = await pgSvc.listLeads();
      const allOrders = await pgSvc.listOrders();
      const recentAudits = await withTx(async (c) => (await c.query("SELECT * FROM saas_audit_logs ORDER BY created_at DESC LIMIT 20")).rows);
      return {
        total_tenants: allTenants.length,
        active_tenants: allTenants.filter(t => t.effective_status === "ACTIVE").length,
        trial_tenants: allTenants.filter(t => t.effective_status === "TRIAL").length,
        expiring_soon_15d: allTenants.filter(t => t.days_left >= 0 && t.days_left <= 15 && t.effective_status !== "SUSPENDED").length,
        expired_or_grace: allTenants.filter(t => t.effective_status === "GRACE" || t.effective_status === "EXPIRED").length,
        suspended_tenants: allTenants.filter(t => t.effective_status === "SUSPENDED").length,
        pending_leads: allLeads.filter(l => l.status === "NEW" || l.status === "CONTACTED").length,
        duplicate_suspect_leads: allLeads.filter(l => l.duplicate_risk_flag && l.status === "NEW").length,
        pending_orders: allOrders.filter(o => o.status === "PENDING_PAYMENT").length,
        total_paid_vnd: allOrders.filter(o => o.status === "PAID").reduce((s, o) => s + Number(o.amount_vnd || 0), 0),
        recent_audits: recentAudits
      };
    }
  };
  return pgSvc;
}