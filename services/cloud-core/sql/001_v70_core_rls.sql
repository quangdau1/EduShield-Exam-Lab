-- EduShield v7.0-Core Production PostgreSQL Schema with Mandatory Row-Level Security (RLS)
-- Moi truy van tu Cloud Core phai chay trong transaction da thiet lap:
--   SELECT set_config('app.current_school_id', '<school_uuid>', true);

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Quan tri da truong & Nam hoc
CREATE TABLE IF NOT EXISTS tenants (
  school_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_code     TEXT UNIQUE NOT NULL,
  school_name     TEXT NOT NULL,
  org_id          TEXT,
  kms_key_alias   TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS academic_years (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       UUID NOT NULL REFERENCES tenants(school_id),
  year_code       TEXT NOT NULL,
  is_active       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, year_code)
);

-- 2. Goi chinh sach dong (khong viet cung quy che)
CREATE TABLE IF NOT EXISTS policy_bundles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       UUID NOT NULL REFERENCES tenants(school_id),
  scope_id        TEXT NOT NULL,
  policy_type     TEXT NOT NULL CHECK (policy_type IN ('curriculum_pack','taxonomy_pack','scoring_policy','matrix_blueprint','precheck_rules')),
  policy_version  TEXT NOT NULL,
  payload_json    JSONB NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','archived')),
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. TACH CUNG 3 BANG NGAN HANG CAU HOI (SPLIT-NODE)
-- 3a. Sieu du lieu Ma tran (TUYET DOI 0 BYTE de bai, phuong an, anh hay dap an)
CREATE TABLE IF NOT EXISTS qbank_meta (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  scope_id            TEXT NOT NULL,
  pool_visibility     TEXT NOT NULL CHECK (pool_visibility IN ('open_practice','exam_restricted')),
  grade               SMALLINT NOT NULL,
  subject_code        TEXT NOT NULL,
  sub_subject         TEXT,
  folder_path         TEXT[] NOT NULL DEFAULT '{}',
  q_type              TEXT NOT NULL,
  taxonomy_tags       JSONB NOT NULL DEFAULT '{}',
  stimulus_id         UUID,
  parametric_tpl_id   UUID,
  variant_group_id    TEXT,
  variant_locked      BOOLEAN NOT NULL DEFAULT FALSE,
  exclusion_group_id  TEXT,
  estimated_sec       INT NOT NULL DEFAULT 90,
  empirical_p         NUMERIC(4,3),
  empirical_d         NUMERIC(4,3),
  precheck_sha256     CHAR(64) NOT NULL,
  fp_version          SMALLINT NOT NULL DEFAULT 2,
  verified_rev        INT NOT NULL DEFAULT 1,
  status              TEXT NOT NULL CHECK (status IN ('draft','pending','approved','quarantined','archived')),
  approval_mode       TEXT NOT NULL DEFAULT 'two_eyes',
  cooldown_until      TIMESTAMPTZ,
  author_uid          UUID NOT NULL,
  reviewer_uid        UUID,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_qbank_meta_matrix ON qbank_meta (school_id, grade, subject_code, pool_visibility, status);

-- 3b. Noi dung cau hoi (0 BYTE dap an)
CREATE TABLE IF NOT EXISTS qbank_content (
  question_id         UUID NOT NULL REFERENCES qbank_meta(id) ON DELETE CASCADE,
  rev                 INT NOT NULL,
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  stem_html           TEXT NOT NULL,
  options_json        JSONB,
  asset_hashes        TEXT[] NOT NULL DEFAULT '{}',
  essay_input_modes   TEXT[] NOT NULL DEFAULT '{}',
  autofix_log         JSONB NOT NULL DEFAULT '[]',
  PRIMARY KEY (question_id, rev)
);

-- 3c. Dap an & Bieu diem vi phan (CHI Cloud Core & Giam khao roc phach doc)
CREATE TABLE IF NOT EXISTS qbank_keys (
  question_id         UUID NOT NULL REFERENCES qbank_meta(id) ON DELETE CASCADE,
  rev                 INT NOT NULL,
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  answer_payload      JSONB NOT NULL,
  structured_rubric   JSONB,
  test_cases_enc      BYTEA,
  hdg_html            TEXT,
  PRIMARY KEY (question_id, rev)
);

-- 4. Ket sat Niem phong (3 che do hien thi tuy chon + Da ca Dang cau + Du phong)
CREATE TABLE IF NOT EXISTS exam_vaults (
  vault_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  academic_year_id    TEXT NOT NULL,
  scope_id            TEXT NOT NULL,
  visibility_mode     TEXT NOT NULL CHECK (visibility_mode IN ('OPEN_PREVIEW','AUDITED_PREVIEW','STRICT_BLIND')),
  seal_manifest       JSONB NOT NULL,
  policy_snapshot     JSONB NOT NULL,
  shift_packs_json    JSONB NOT NULL,
  reserve_pack_json   JSONB,
  created_by          UUID NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Dot khao sat Lop chu nhiem (2 luong song song)
CREATE TABLE IF NOT EXISTS homeroom_campaigns (
  campaign_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  academic_year_id    TEXT NOT NULL,
  class_id            TEXT NOT NULL,
  homeroom_uid        UUID NOT NULL,
  title               TEXT NOT NULL,
  slots_json          JSONB NOT NULL DEFAULT '[]',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Phien lam bai (Khoa phien don + PIN chuyen may) & Bai nop
CREATE TABLE IF NOT EXISTS exam_sessions (
  session_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  shift_no            SMALLINT NOT NULL,
  exam_code           TEXT NOT NULL,
  student_sbd         TEXT NOT NULL,
  class_id            TEXT NOT NULL,
  active_lease_id     TEXT NOT NULL,
  watermark_code      TEXT NOT NULL,
  extra_time_sec      INT NOT NULL DEFAULT 0,
  draft_answers_json  JSONB NOT NULL DEFAULT '{}',
  transfer_pin_hash   TEXT,
  transfer_pin_exp    TIMESTAMPTZ,
  status              TEXT NOT NULL CHECK (status IN ('ACTIVE','SUBMITTED','LOCKED')),
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at        TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS submissions (
  submission_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  session_id          UUID NOT NULL REFERENCES exam_sessions(session_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  student_sbd         TEXT NOT NULL,
  class_id            TEXT NOT NULL,
  phach_id            TEXT NOT NULL,
  objective_score     NUMERIC(6,2) NOT NULL DEFAULT 0,
  essay_score         NUMERIC(6,2),
  total_score         NUMERIC(6,2) NOT NULL DEFAULT 0,
  grading_state       TEXT NOT NULL,
  breakdown_json      JSONB NOT NULL,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Nhat ky Kiem toan Bat bien (Append-Only Hash Chain)
CREATE TABLE IF NOT EXISTS audit_logs (
  seq_id              BIGSERIAL PRIMARY KEY,
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  actor_uid           UUID NOT NULL,
  action              TEXT NOT NULL,
  target_id           TEXT,
  detail_json         JSONB NOT NULL DEFAULT '{}',
  prev_hash           CHAR(64) NOT NULL,
  entry_hash          CHAR(64) NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- BAT & CUONG CHE ROW-LEVEL SECURITY (RLS) TREN TOAN BO BANG DA TRUONG
-- ==============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'academic_years', 'policy_bundles', 'qbank_meta', 'qbank_content', 'qbank_keys',
    'exam_vaults', 'homeroom_campaigns', 'exam_sessions', 'submissions', 'audit_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (school_id = current_setting(''app.current_school_id'', true)::uuid) WITH CHECK (school_id = current_setting(''app.current_school_id'', true)::uuid);',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Chan UPDATE/DELETE len audit_logs ngay tang CSDL
CREATE OR REPLACE FUNCTION es_deny_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_mutate ON audit_logs;
CREATE TRIGGER trg_audit_no_mutate
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION es_deny_audit_mutation();