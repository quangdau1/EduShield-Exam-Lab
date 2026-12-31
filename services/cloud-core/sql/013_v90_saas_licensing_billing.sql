-- EduShield v9.0 — Migration 013: SaaS SuperAdmin Licensing, Contact/VietQR Settings, Leads, Billing Orders & Anti-Trial-Abuse Fingerprints

CREATE TABLE IF NOT EXISTS saas_platform_settings (
  setting_key                  TEXT PRIMARY KEY DEFAULT 'default',
  provider_name                TEXT NOT NULL DEFAULT 'EduShield Platform',
  contact_person               TEXT NOT NULL DEFAULT 'Ban Quản trị EduShield',
  hotline                      TEXT NOT NULL DEFAULT '',
  zalo_contact                 TEXT NOT NULL DEFAULT '',
  support_email                TEXT NOT NULL DEFAULT '',
  support_hours                TEXT NOT NULL DEFAULT '07:30 - 21:00 hằng ngày',
  provider_address             TEXT NOT NULL DEFAULT '',
  tax_code                     TEXT NOT NULL DEFAULT '',
  bank_bin                     TEXT NOT NULL DEFAULT 'MB',
  bank_name                    TEXT NOT NULL DEFAULT 'MB Bank',
  bank_account_no              TEXT NOT NULL DEFAULT '',
  bank_account_name            TEXT NOT NULL DEFAULT '',
  bank_branch                  TEXT NOT NULL DEFAULT '',
  transfer_memo_template       TEXT NOT NULL DEFAULT 'ES {SCHOOL_CODE} {ORDER_CODE}',
  invoice_note                 TEXT NOT NULL DEFAULT 'Trường công lập cần hợp đồng/hóa đơn vui lòng gửi thông tin đơn vị & MST qua Zalo/Email hỗ trợ.',
  auto_trial_individual        BOOLEAN NOT NULL DEFAULT TRUE,
  default_trial_days_org       INT NOT NULL DEFAULT 14,
  default_trial_students_org   INT NOT NULL DEFAULT 50,
  default_trial_days_ind       INT NOT NULL DEFAULT 7,
  default_trial_students_ind   INT NOT NULL DEFAULT 30,
  default_grace_days           INT NOT NULL DEFAULT 5,
  broadcast_banner             TEXT NOT NULL DEFAULT '',
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saas_subscription_plans (
  plan_code         TEXT PRIMARY KEY,
  plan_name         TEXT NOT NULL,
  tenant_type       TEXT NOT NULL CHECK (tenant_type IN ('ORGANIZATION', 'INDIVIDUAL', 'ANY')),
  is_trial          BOOLEAN NOT NULL DEFAULT FALSE,
  price_monthly_vnd INT NOT NULL DEFAULT 0,
  default_days      INT NOT NULL DEFAULT 30,
  max_students      INT NOT NULL DEFAULT 100,
  max_teachers      INT NOT NULL DEFAULT 10,
  max_campuses      INT NOT NULL DEFAULT 1,
  feature_keys_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  description       TEXT NOT NULL DEFAULT '',
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order        INT NOT NULL DEFAULT 10,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saas_subscriptions (
  school_id            UUID PRIMARY KEY REFERENCES tenants(school_id) ON DELETE CASCADE,
  tenant_type          TEXT NOT NULL DEFAULT 'ORGANIZATION' CHECK (tenant_type IN ('ORGANIZATION', 'INDIVIDUAL')),
  plan_code            TEXT NOT NULL DEFAULT 'SCHOOL_STD',
  subscription_status  TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (subscription_status IN ('TRIAL', 'ACTIVE', 'GRACE', 'EXPIRED', 'SUSPENDED')),
  starts_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at           TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '365 days'),
  grace_days           INT NOT NULL DEFAULT 5,
  max_students         INT NOT NULL DEFAULT 1500,
  max_teachers         INT NOT NULL DEFAULT 120,
  max_campuses         INT NOT NULL DEFAULT 2,
  watermark_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  trial_extended_count INT NOT NULL DEFAULT 0,
  contact_name         TEXT NOT NULL DEFAULT '',
  contact_phone        TEXT NOT NULL DEFAULT '',
  contact_email        TEXT NOT NULL DEFAULT '',
  suspended_reason     TEXT NOT NULL DEFAULT '',
  notes                TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saas_sub_status_exp ON saas_subscriptions (subscription_status, expires_at);

CREATE TABLE IF NOT EXISTS saas_registration_leads (
  lead_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_type         TEXT NOT NULL CHECK (tenant_type IN ('ORGANIZATION', 'INDIVIDUAL')),
  org_name            TEXT NOT NULL,
  org_code_hint       TEXT NOT NULL DEFAULT '',
  prov_id             TEXT NOT NULL DEFAULT '',
  ward_id             TEXT NOT NULL DEFAULT '',
  school_levels_json  JSONB NOT NULL DEFAULT '["LOWER_SECONDARY"]'::jsonb,
  expected_students   INT NOT NULL DEFAULT 100,
  contact_name        TEXT NOT NULL,
  contact_phone       TEXT NOT NULL,
  contact_email       TEXT NOT NULL,
  desired_plan_code   TEXT NOT NULL DEFAULT 'TRIAL_ORG',
  note                TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'CONTACTED', 'APPROVED', 'AUTO_APPROVED', 'REJECTED')),
  duplicate_risk_flag BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_reason    TEXT NOT NULL DEFAULT '',
  matched_school_id   UUID,
  approved_school_id  UUID,
  reviewed_by         TEXT NOT NULL DEFAULT '',
  review_note         TEXT NOT NULL DEFAULT '',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saas_leads_status ON saas_registration_leads (status, created_at DESC);

CREATE TABLE IF NOT EXISTS saas_trial_fingerprints (
  fingerprint_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fp_type          TEXT NOT NULL CHECK (fp_type IN ('PHONE', 'EMAIL', 'ORG_IDENTITY')),
  fp_hash          TEXT NOT NULL,
  tenant_type      TEXT NOT NULL,
  first_school_id  UUID,
  first_org_name   TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (fp_type, fp_hash)
);
CREATE INDEX IF NOT EXISTS idx_saas_fp_hash ON saas_trial_fingerprints (fp_hash);

CREATE TABLE IF NOT EXISTS saas_billing_orders (
  order_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code      TEXT NOT NULL UNIQUE,
  school_id       UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  school_code     TEXT NOT NULL DEFAULT '',
  school_name     TEXT NOT NULL DEFAULT '',
  plan_code       TEXT NOT NULL,
  months          INT NOT NULL DEFAULT 1,
  add_days        INT NOT NULL DEFAULT 30,
  amount_vnd      INT NOT NULL DEFAULT 0,
  transfer_memo   TEXT NOT NULL DEFAULT '',
  vietqr_url      TEXT NOT NULL DEFAULT '',
  proof_ref       TEXT NOT NULL DEFAULT '',
  bank_tx_ref     TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'REJECTED', 'CANCELLED')),
  created_by      TEXT NOT NULL DEFAULT '',
  confirmed_by    TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_saas_orders_school ON saas_billing_orders (school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_orders_status ON saas_billing_orders (status, created_at DESC);

CREATE TABLE IF NOT EXISTS saas_audit_logs (
  log_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_uid    TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_id    TEXT NOT NULL DEFAULT '',
  reason       TEXT NOT NULL DEFAULT '',
  detail_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saas_audit_created ON saas_audit_logs (created_at DESC);