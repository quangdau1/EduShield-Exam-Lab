-- EDUSHIELD v7.5 FULL POSTGRESQL 16 RLS BUNDLE (001 + 002 + 003 + PILOT TENANT SEED)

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

-- EduShield v7.1-Essay PostgreSQL Schema with Mandatory FORCE Row-Level Security (RLS)
-- Ke thua 001_v70_core_rls.sql (tenants, exam_vaults, submissions, audit_logs)

-- 1. Bai lam Tu luan Hop nhat (Composite Answer: typed + direct_photos + scanned_pages)
CREATE TABLE IF NOT EXISTS essay_answers (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  submission_id       UUID REFERENCES submissions(submission_id),
  phach_id            TEXT NOT NULL,
  question_id         UUID NOT NULL,
  typed_content_json  JSONB,
  direct_photos_json  JSONB NOT NULL DEFAULT '[]',
  scanned_pages_json  JSONB NOT NULL DEFAULT '[]',
  grace_synced        BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, phach_id, question_id)
);

-- 2. Lo Scan PDF bai giay hang loat (QR Phach)
CREATE TABLE IF NOT EXISTS scan_batches (
  batch_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  shift_no            SMALLINT NOT NULL,
  total_pages         INT NOT NULL DEFAULT 0,
  stitched_phachs     INT NOT NULL DEFAULT 0,
  auto_rotated_pages  INT NOT NULL DEFAULT 0,
  exceptions_json     JSONB NOT NULL DEFAULT '{}',
  uploaded_by         UUID NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Bai mau neo hieu chuan AI (Few-Shot Anchor Calibration: 3-5 bai / cau)
CREATE TABLE IF NOT EXISTS grading_anchors (
  anchor_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  question_id         UUID NOT NULL,
  sample_answer_text  TEXT NOT NULL,
  teacher_score       NUMERIC(6,2) NOT NULL,
  max_score           NUMERIC(6,2) NOT NULL,
  teacher_note        TEXT,
  calibrated_by       UUID NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Hang doi Cham Tu luan 3 tang & Roc phach an danh
CREATE TABLE IF NOT EXISTS essay_grading_jobs (
  job_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  phach_id            TEXT NOT NULL,
  question_id         UUID NOT NULL,
  tier_used           TEXT NOT NULL CHECK (tier_used IN ('T1_CAS','T1_CODE_SANDBOX','T2_RUBRIC_AI','T3_MANUAL')),
  route_state         TEXT NOT NULL CHECK (route_state IN (
                        'AUTO_FINALIZED','ONE_TAP_APPROVE_READY','STANDARD_HUMAN_REVIEW',
                        'PRIORITY_MANUAL_GRADING','FLAGGED_CHEATING_REVIEW','HUMAN_APPROVED'
                      )),
  priority_rank       SMALLINT NOT NULL DEFAULT 3,
  prompt_injection    BOOLEAN NOT NULL DEFAULT FALSE,
  confidence          NUMERIC(4,3) NOT NULL DEFAULT 0,
  ai_score            NUMERIC(6,2),
  final_score         NUMERIC(6,2),
  evaluation_json     JSONB NOT NULL DEFAULT '{}',
  reviewed_by         UUID,
  reviewed_at         TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, phach_id, question_id)
);

-- Bat & cuong che FORCE ROW LEVEL SECURITY tren ca 4 bang Vong 3
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'essay_answers', 'scan_batches', 'grading_anchors', 'essay_grading_jobs'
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

-- EduShield v7.2-Scale PostgreSQL Schema: Stimuli, Parametric Templates, Campus Relays & Cell Sharding Registry

-- 1. Bang dinh tuyen Khoang du lieu (Global Tenant Shard Registry — cap cum truong / So GD)
CREATE TABLE IF NOT EXISTS tenant_registry (
  school_id           UUID PRIMARY KEY REFERENCES tenants(school_id),
  cell_id             TEXT NOT NULL DEFAULT 'cell_01',
  db_shard_dsn_alias  TEXT NOT NULL,
  region_code         TEXT NOT NULL DEFAULT 'vn-hanoi',
  max_concurrent_stu  INT NOT NULL DEFAULT 5000,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Cum Ngu lieu Chum (Doc hieu Van / Tieng Anh / KHTN)
CREATE TABLE IF NOT EXISTS stimuli (
  stimulus_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  subject_code        TEXT NOT NULL,
  grade               SMALLINT NOT NULL,
  title               TEXT NOT NULL,
  passage_html        TEXT NOT NULL,
  asset_hashes        TEXT[] NOT NULL DEFAULT '{}',
  created_by          UUID NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Mau Cau hoi Tham so hoa (Parametric Templates)
CREATE TABLE IF NOT EXISTS parametric_templates (
  template_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  subject_code        TEXT NOT NULL,
  grade               SMALLINT NOT NULL,
  q_type              TEXT NOT NULL,
  template_json       JSONB NOT NULL,
  created_by          UUID NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Tram Dem LAN Diem truong (Campus Relay) & Phien dong bo ngoai tuyen
CREATE TABLE IF NOT EXISTS campus_relays (
  relay_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  campus_id           TEXT NOT NULL,
  relay_public_key    TEXT NOT NULL,
  last_sync_at        TIMESTAMPTZ,
  status              TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS relay_sync_batches (
  sync_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES tenants(school_id),
  relay_id            TEXT NOT NULL,
  vault_id            UUID NOT NULL REFERENCES exam_vaults(vault_id),
  submission_count    INT NOT NULL,
  batch_sha256        CHAR(64) NOT NULL,
  synced_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bat & cuong che FORCE ROW LEVEL SECURITY tren toan bo bang thuoc tung truong
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'stimuli', 'parametric_templates', 'campus_relays', 'relay_sync_batches'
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
-- KHOI TAO BAN GHI TRUONG MAC DINH CHO PILOT (EDUSHIELD LAB)
INSERT INTO tenants (school_id, school_code, school_name, kms_key_alias, status)
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'EDUSHIELD_LAB',
  'Trường TH & THCS (EduShield Lab Pilot)',
  'hkdf-local-v7',
  'active'
)
ON CONFLICT (school_id) DO NOTHING;

-- =============================================================================
-- MIGRATION 004 (v7.9 Production Survival): Dong bo truong v7.7/v7.8 & Danh ba ma phong ES-XXXX
-- =============================================================================
ALTER TABLE exam_sessions
  ADD COLUMN IF NOT EXISTS phach_id TEXT,
  ADD COLUMN IF NOT EXISTS server_deadline_ms BIGINT,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS answered_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS draft_essay_answers_json JSONB DEFAULT '{}'::jsonb;

ALTER TABLE submissions
  ADD COLUMN IF NOT EXISTS late_submission BOOLEAN DEFAULT FALSE;

-- Danh ba ma phong 6 ky tu toan cuc (0 byte de/dap an/PII — chi anh xa room_code -> school_id de dinh vi truoc khi mo giao dich RLS)
CREATE TABLE IF NOT EXISTS room_code_directory (
  room_code TEXT PRIMARY KEY,
  school_id UUID NOT NULL,
  vault_id UUID NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_room_code_dir_vault ON room_code_directory (vault_id);

-- Danh sach lop hoc sinh (phuc vu nhap/xuat diem VnEdu/SMAS tren PostgreSQL da truong)
CREATE TABLE IF NOT EXISTS class_rosters (
  school_id UUID NOT NULL,
  class_id TEXT NOT NULL,
  students_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (school_id, class_id)
);
ALTER TABLE class_rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_rosters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_class_rosters ON class_rosters;
CREATE POLICY tenant_isolation_class_rosters ON class_rosters
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

-- =============================================================================
-- MIGRATION 005 (v8.5 Real PostgreSQL Hardening):
-- 1. Chuyen cac cot UID nguoi dung tu UUID -> TEXT (tuong thich Firebase Auth UID & system UID)
-- 2. Bo sung UNIQUE INDEX chong tranh chap dong thoi (trung SBD / nop bai dup) ngay tang CSDL
-- =============================================================================
ALTER TABLE policy_bundles ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE qbank_meta ALTER COLUMN author_uid TYPE TEXT USING author_uid::text;
ALTER TABLE qbank_meta ALTER COLUMN reviewer_uid TYPE TEXT USING reviewer_uid::text;
ALTER TABLE exam_vaults ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE homeroom_campaigns ALTER COLUMN homeroom_uid TYPE TEXT USING homeroom_uid::text;
ALTER TABLE audit_logs ALTER COLUMN actor_uid TYPE TEXT USING actor_uid::text;
ALTER TABLE scan_batches ALTER COLUMN uploaded_by TYPE TEXT USING uploaded_by::text;
ALTER TABLE grading_anchors ALTER COLUMN calibrated_by TYPE TEXT USING calibrated_by::text;
ALTER TABLE essay_grading_jobs ALTER COLUMN reviewed_by TYPE TEXT USING reviewed_by::text;
ALTER TABLE stimuli ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE parametric_templates ALTER COLUMN created_by TYPE TEXT USING created_by::text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exam_sessions_sbd ON exam_sessions (school_id, vault_id, shift_no, student_sbd);
CREATE UNIQUE INDEX IF NOT EXISTS uq_submissions_session ON submissions (school_id, session_id);

-- =============================================================================
-- MIGRATION 006 (EduShield v8.7 Root Integrity & Compact Evidence Ledger):
-- 1. session_evidence_ledger: So cai bang chung chuoi bam SHA-256 sieu nhe (~30B/vi pham)
-- 2. student_behavior_baselines: Ho so hanh vi doc ca nhan (~90B/HS qua ca nam hoc)
-- 3. verification_cases: Ho so cho xac thuc diem (PENDING_VERIFICATION & Bao ve 2 phut)
-- Tat ca ap dung FORCE ROW LEVEL SECURITY co lap da truong bang app.current_school_id
-- =============================================================================

CREATE TABLE IF NOT EXISTS session_evidence_ledger (
  school_id            UUID NOT NULL,
  session_id           TEXT NOT NULL,
  vault_id             TEXT NOT NULL,
  student_sbd          TEXT NOT NULL,
  last_ev_seq          INTEGER NOT NULL DEFAULT 0,
  last_ev_head         TEXT NOT NULL DEFAULT 'GENESIS',
  expected_hb_nonce    TEXT NOT NULL DEFAULT '',
  hb_missed_nonce_cnt  INTEGER NOT NULL DEFAULT 0,
  tamper_flag          BOOLEAN NOT NULL DEFAULT FALSE,
  honeypot_token       TEXT NOT NULL DEFAULT '',
  honeypot_hit         BOOLEAN NOT NULL DEFAULT FALSE,
  stale_photo_count    INTEGER NOT NULL DEFAULT 0,
  violations_count     INTEGER NOT NULL DEFAULT 0,
  away_total_ms        INTEGER NOT NULL DEFAULT 0,
  events_compact_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  item_timings_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  essay_vector_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_summary_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, session_id)
);
CREATE INDEX IF NOT EXISTS idx_ev_ledger_vault
  ON session_evidence_ledger (school_id, vault_id, tamper_flag, honeypot_hit);

ALTER TABLE session_evidence_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_evidence_ledger FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_session_evidence_ledger ON session_evidence_ledger;
CREATE POLICY tenant_isolation_session_evidence_ledger ON session_evidence_ledger
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

CREATE TABLE IF NOT EXISTS student_behavior_baselines (
  school_id            UUID NOT NULL,
  student_sbd          TEXT NOT NULL,
  subject_code         TEXT NOT NULL DEFAULT 'ALL',
  exams_completed      INTEGER NOT NULL DEFAULT 0,
  ewma_sec_nb          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_sec_th          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_sec_vd          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_sec_vdc         DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_acc_nb          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_acc_th          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_acc_vd          DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_acc_vdc         DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_wpm             DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_bs_ratio        DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, student_sbd, subject_code)
);

ALTER TABLE student_behavior_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_behavior_baselines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_student_behavior_baselines ON student_behavior_baselines;
CREATE POLICY tenant_isolation_student_behavior_baselines ON student_behavior_baselines
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

CREATE TABLE IF NOT EXISTS verification_cases (
  school_id            UUID NOT NULL,
  case_id              TEXT NOT NULL,
  vault_id             TEXT NOT NULL,
  session_id           TEXT NOT NULL,
  phach_id             TEXT NOT NULL,
  student_sbd          TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION'
                       CHECK (status IN ('PENDING_VERIFICATION', 'VERIFIED_CLEARED', 'CONFIRMED_VIOLATION', 'RETEST_REQUIRED')),
  composite_risk       DOUBLE PRECISION NOT NULL DEFAULT 0,
  trigger_signals_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  psychometric_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  defense_note         TEXT NOT NULL DEFAULT '',
  resolved_by_uid      TEXT NOT NULL DEFAULT '',
  resolved_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, case_id),
  UNIQUE (school_id, session_id)
);
CREATE INDEX IF NOT EXISTS idx_verif_cases_vault_status
  ON verification_cases (school_id, vault_id, status);

ALTER TABLE verification_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_verification_cases ON verification_cases;
CREATE POLICY tenant_isolation_verification_cases ON verification_cases
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

-- =============================================================================
-- MIGRATION 007 (EduShield v8.8 3-Tier Question Bank & 100% Group Consensus):
-- 1. subject_group_members: Danh sach thanh vien Nhom mon / Phan mon (khoa cheo mon)
-- 2. qbank_tier_state: Vong doi 3 Tang (PERSONAL -> GROUP_PENDING -> GROUP_APPROVED/SCHOOL <-> NEEDS_REVISION)
-- 3. question_usage_log: Nhat ky chong boc trung 2 chieu (Kiem tra lop <-> Thi chung toan truong)
-- Tat ca ap dung FORCE ROW LEVEL SECURITY co lap da truong bang app.current_school_id
-- =============================================================================

CREATE TABLE IF NOT EXISTS subject_group_members (
  school_id            UUID NOT NULL,
  subject_group        TEXT NOT NULL,
  user_uid             TEXT NOT NULL,
  display_name         TEXT NOT NULL DEFAULT '',
  role_in_group        TEXT NOT NULL DEFAULT 'member' CHECK (role_in_group IN ('member', 'lead')),
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, subject_group, user_uid)
);
CREATE INDEX IF NOT EXISTS idx_sgm_active
  ON subject_group_members (school_id, subject_group, is_active);

ALTER TABLE subject_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE subject_group_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_subject_group_members ON subject_group_members;
CREATE POLICY tenant_isolation_subject_group_members ON subject_group_members
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

CREATE TABLE IF NOT EXISTS qbank_tier_state (
  school_id            UUID NOT NULL,
  question_id          UUID NOT NULL REFERENCES qbank_meta(id) ON DELETE CASCADE,
  author_uid           TEXT NOT NULL,
  subject_group        TEXT NOT NULL,
  grade                SMALLINT NOT NULL,
  tier                 TEXT NOT NULL DEFAULT 'PERSONAL'
                       CHECK (tier IN ('PERSONAL', 'GROUP_PENDING', 'GROUP_APPROVED', 'NEEDS_REVISION')),
  school_published     BOOLEAN NOT NULL DEFAULT FALSE,
  current_rev          INTEGER NOT NULL DEFAULT 1,
  approvals_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_reports_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_hash         TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_qbank_tier_group
  ON qbank_tier_state (school_id, subject_group, grade, tier, school_published);
CREATE INDEX IF NOT EXISTS idx_qbank_tier_author
  ON qbank_tier_state (school_id, author_uid, tier);

ALTER TABLE qbank_tier_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE qbank_tier_state FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qbank_tier_state ON qbank_tier_state;
CREATE POLICY tenant_isolation_qbank_tier_state ON qbank_tier_state
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

CREATE TABLE IF NOT EXISTS question_usage_log (
  school_id            UUID NOT NULL,
  usage_id             TEXT NOT NULL,
  question_id          UUID NOT NULL,
  exam_kind            TEXT NOT NULL CHECK (exam_kind IN ('CLASS_EXAM', 'SCHOOL_COMMON_EXAM')),
  vault_id             TEXT NOT NULL,
  class_id             TEXT NOT NULL DEFAULT '',
  subject_group        TEXT NOT NULL DEFAULT '',
  grade                SMALLINT NOT NULL DEFAULT 0,
  used_by_uid          TEXT NOT NULL DEFAULT '',
  used_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, usage_id)
);
CREATE INDEX IF NOT EXISTS idx_q_usage_dedup
  ON question_usage_log (school_id, exam_kind, question_id);
CREATE INDEX IF NOT EXISTS idx_q_usage_class
  ON question_usage_log (school_id, class_id, question_id);

ALTER TABLE question_usage_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_usage_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_question_usage_log ON question_usage_log;
CREATE POLICY tenant_isolation_question_usage_log ON question_usage_log
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

-- =============================================================================
-- MIGRATION 008 (EduShield v8.8 Exam Council Room Plans & Dynamic PROCTOR_DUTY_LOCK):
-- 1. exam_room_plans: So do phan phong co dinh 1 lan dung nhieu mon/ca thi
-- 2. proctor_duty_locks: Lich coi thi & Khoa Vai tro Dong (chan Ngan hang/Cham bai khi dang coi thi)
-- Tat ca ap dung FORCE ROW LEVEL SECURITY co lap da truong bang app.current_school_id
-- =============================================================================

CREATE TABLE IF NOT EXISTS exam_room_plans (
  school_id            UUID NOT NULL,
  plan_id              TEXT NOT NULL,
  academic_year_id     TEXT NOT NULL DEFAULT '2026-2027',
  title                TEXT NOT NULL DEFAULT '',
  split_mode           TEXT NOT NULL DEFAULT 'max_per_room',
  total_students       INTEGER NOT NULL DEFAULT 0,
  rooms_json           JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by           TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, plan_id)
);

ALTER TABLE exam_room_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_room_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_exam_room_plans ON exam_room_plans;
CREATE POLICY tenant_isolation_exam_room_plans ON exam_room_plans
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

CREATE TABLE IF NOT EXISTS proctor_duty_locks (
  school_id            UUID NOT NULL,
  duty_id              TEXT NOT NULL,
  vault_id             TEXT NOT NULL,
  shift_no             SMALLINT NOT NULL DEFAULT 1,
  room_label           TEXT NOT NULL DEFAULT '',
  proctor_uid          TEXT NOT NULL,
  proctor_name         TEXT NOT NULL DEFAULT '',
  subject_code         TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'SCHEDULED'
                       CHECK (status IN ('SCHEDULED', 'ACTIVE', 'RELEASED')),
  conflict_warning     BOOLEAN NOT NULL DEFAULT FALSE,
  conflict_reason      TEXT NOT NULL DEFAULT '',
  activated_at         TIMESTAMPTZ,
  released_at          TIMESTAMPTZ,
  created_by           TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, duty_id)
);
CREATE INDEX IF NOT EXISTS idx_proctor_duty_active
  ON proctor_duty_locks (school_id, proctor_uid, status);
CREATE INDEX IF NOT EXISTS idx_proctor_duty_vault
  ON proctor_duty_locks (school_id, vault_id, status);

ALTER TABLE proctor_duty_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE proctor_duty_locks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_proctor_duty_locks ON proctor_duty_locks;
CREATE POLICY tenant_isolation_proctor_duty_locks ON proctor_duty_locks
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

-- =============================================================================
-- MIGRATION 009 (EduShield v8.8 Stage E1 — Zero-Copy 3-Tier & 4-Level Tree RLS):
-- 1. qbank_tier_state.content_hash: Chan trung noi dung giua T1 / T2 / T3
-- 2. qbank_tree_nodes: Cay thu muc 4 cap chuan (Chuong -> Bai -> Muc) do To truong/Admin quan ly
-- =============================================================================

ALTER TABLE qbank_tier_state
  ADD COLUMN IF NOT EXISTS content_hash TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_qbank_tier_content_hash
  ON qbank_tier_state (school_id, subject_group, grade, content_hash);

CREATE TABLE IF NOT EXISTS qbank_tree_nodes (
  school_id            UUID NOT NULL,
  node_id              TEXT NOT NULL,
  subject_group        TEXT NOT NULL,
  grade                SMALLINT NOT NULL,
  parent_id            TEXT NOT NULL DEFAULT '',
  title                TEXT NOT NULL,
  sort_order           INT NOT NULL DEFAULT 0,
  depth                SMALLINT NOT NULL DEFAULT 1 CHECK (depth BETWEEN 1 AND 4),
  created_by           TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, node_id)
);
CREATE INDEX IF NOT EXISTS idx_qbank_tree_scope
  ON qbank_tree_nodes (school_id, subject_group, grade, parent_id, sort_order);

ALTER TABLE qbank_tree_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE qbank_tree_nodes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qbank_tree_nodes ON qbank_tree_nodes;
CREATE POLICY tenant_isolation_qbank_tree_nodes ON qbank_tree_nodes
  USING (school_id = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK (school_id = current_setting('app.current_school_id', true)::uuid);

-- [v9.0] 010_v90_platform_campus_features.sql
-- EduShield v9.0 — Migration 010: Platform Multi-School Levels, Campuses & 4-Tier Feature Flags
-- Strictly additive on top of 001..009; preserves all v8.8 tables and FORCE RLS guarantees.

CREATE TABLE IF NOT EXISTS tenant_profiles (
  school_id                  UUID PRIMARY KEY REFERENCES tenants(school_id) ON DELETE CASCADE,
  prov_id                    TEXT NOT NULL DEFAULT '',
  ward_id                    TEXT NOT NULL DEFAULT '',
  school_levels              JSONB NOT NULL DEFAULT '["LOWER_SECONDARY"]'::jsonb,
  allow_cross_campus         BOOLEAN NOT NULL DEFAULT FALSE,
  allow_cross_level_proctor  BOOLEAN NOT NULL DEFAULT FALSE,
  proctor_rules_json         JSONB NOT NULL DEFAULT '{"small_max":12,"large_min":31,"small_count":1,"standard_count":2,"large_count":3}'::jsonb,
  updated_by                 TEXT NOT NULL DEFAULT '',
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tenant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_tenant_profiles ON tenant_profiles;
CREATE POLICY tenant_isolation_tenant_profiles ON tenant_profiles
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS school_campuses (
  school_id    UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  campus_id    TEXT NOT NULL,
  campus_code  TEXT NOT NULL DEFAULT '',
  campus_name  TEXT NOT NULL,
  address      TEXT NOT NULL DEFAULT '',
  is_main      BOOLEAN NOT NULL DEFAULT FALSE,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, campus_id)
);

CREATE INDEX IF NOT EXISTS idx_school_campuses_active ON school_campuses (school_id, is_active, sort_order);
ALTER TABLE school_campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_campuses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_school_campuses ON school_campuses;
CREATE POLICY tenant_isolation_school_campuses ON school_campuses
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS feature_flag_policies (
  policy_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_level  TEXT NOT NULL CHECK (scope_level IN ('PROVINCE', 'WARD', 'SCHOOL', 'USER')),
  scope_id     TEXT NOT NULL,
  school_id    UUID REFERENCES tenants(school_id) ON DELETE CASCADE,
  feature_key  TEXT NOT NULL,
  rule_state   TEXT NOT NULL CHECK (rule_state IN ('ALLOW', 'DENY', 'INHERIT', 'ALLOW_PILOT')),
  note         TEXT NOT NULL DEFAULT '',
  updated_by   TEXT NOT NULL DEFAULT '',
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scope_level, scope_id, feature_key)
);

CREATE INDEX IF NOT EXISTS idx_ff_scope ON feature_flag_policies (scope_level, scope_id);
CREATE INDEX IF NOT EXISTS idx_ff_school ON feature_flag_policies (school_id) WHERE school_id IS NOT NULL;
ALTER TABLE feature_flag_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE feature_flag_policies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ff_select_policy ON feature_flag_policies;
CREATE POLICY ff_select_policy ON feature_flag_policies FOR SELECT
  USING (current_setting('app.is_super_admin', true) = 'true' OR scope_level IN ('PROVINCE', 'WARD') OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);
DROP POLICY IF EXISTS ff_write_policy ON feature_flag_policies;
CREATE POLICY ff_write_policy ON feature_flag_policies FOR ALL
  USING (current_setting('app.is_super_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true');

-- [v9.0] 011_v90_auth_reset_enrollments.sql
-- EduShield v9.0 — Migration 011: Auth Accounts, 2-Layer Password Reset, Student Enrollments & Roster Snapshots
-- Additive only; all tables enforce FORCE ROW LEVEL SECURITY.

CREATE TABLE IF NOT EXISTS user_accounts (
  uid                   TEXT PRIMARY KEY,
  school_id             UUID REFERENCES tenants(school_id) ON DELETE CASCADE,
  email                 TEXT UNIQUE NOT NULL,
  username              TEXT UNIQUE NOT NULL,
  display_name          TEXT NOT NULL DEFAULT '',
  password_hash         TEXT NOT NULL,
  roles_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
  scopes_json           JSONB NOT NULL DEFAULT '[]'::jsonb,
  campus_id             TEXT NOT NULL DEFAULT 'CS1',
  token_version         INTEGER NOT NULL DEFAULT 1,
  must_change_password  BOOLEAN NOT NULL DEFAULT FALSE,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'disabled')),
  last_login_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_accounts_school ON user_accounts (school_id, status);
ALTER TABLE user_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_user_accounts ON user_accounts;
CREATE POLICY tenant_isolation_user_accounts ON user_accounts
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uid            TEXT NOT NULL REFERENCES user_accounts(uid) ON DELETE CASCADE,
  school_id      UUID REFERENCES tenants(school_id) ON DELETE CASCADE,
  channel        TEXT NOT NULL CHECK (channel IN ('EMAIL_OTP', 'ADMIN_ONE_TIME')),
  code_hash      TEXT NOT NULL,
  attempts       SMALLINT NOT NULL DEFAULT 0,
  max_attempts   SMALLINT NOT NULL DEFAULT 5,
  expires_at     TIMESTAMPTZ NOT NULL,
  used_at        TIMESTAMPTZ,
  issued_by      TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_uid ON password_reset_tokens (uid, channel, expires_at DESC);
ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_reset_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pwd_reset_super_only ON password_reset_tokens;
CREATE POLICY pwd_reset_super_only ON password_reset_tokens
  USING (current_setting('app.is_super_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true');

CREATE TABLE IF NOT EXISTS student_enrollments (
  school_id          UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  academic_year_id   TEXT NOT NULL,
  student_id         TEXT NOT NULL,
  student_code       TEXT NOT NULL DEFAULT '',
  full_name          TEXT NOT NULL,
  class_name         TEXT NOT NULL DEFAULT '',
  grade              SMALLINT,
  campus_id          TEXT NOT NULL DEFAULT 'CS1',
  status             TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'TRANSFERRED_OUT', 'GRADUATED', 'INACTIVE')),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, academic_year_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_enrollments_lookup ON student_enrollments (school_id, academic_year_id, campus_id, class_name);
ALTER TABLE student_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_enrollments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_student_enrollments ON student_enrollments;
CREATE POLICY tenant_isolation_student_enrollments ON student_enrollments
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS student_roster_snapshots (
  snapshot_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  academic_year_id   TEXT NOT NULL,
  mode               TEXT NOT NULL CHECK (mode IN ('MERGE', 'REPLACE', 'ROLLOVER')),
  roster_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by         TEXT NOT NULL DEFAULT '',
  expires_at         TIMESTAMPTZ NOT NULL,
  restored_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_roster_snapshots_school ON student_roster_snapshots (school_id, created_at DESC);
ALTER TABLE student_roster_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_roster_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_roster_snapshots ON student_roster_snapshots;
CREATE POLICY tenant_isolation_roster_snapshots ON student_roster_snapshots
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

-- [v9.0] 012_v90_matrix_scoring_regrade.sql
-- EduShield v9.0 — Migration 012: Exam Matrices, Scoring Policies & Regrade Requests
-- Additive only; all tables enforce FORCE ROW LEVEL SECURITY.

CREATE TABLE IF NOT EXISTS exam_matrices (
  school_id          UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  matrix_id          TEXT NOT NULL,
  subject_code       TEXT NOT NULL,
  grade              SMALLINT NOT NULL CHECK (grade BETWEEN 1 AND 12),
  duration_min       INTEGER NOT NULL DEFAULT 45 CHECK (duration_min BETWEEN 5 AND 300),
  max_score          NUMERIC(5,2) NOT NULL DEFAULT 10.00,
  ratio_json         JSONB NOT NULL DEFAULT '{"NB":40,"TH":30,"VD":20,"VDC":10}'::jsonb,
  cells_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  status             TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'LOCKED')),
  created_by         TEXT NOT NULL DEFAULT '',
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, matrix_id)
);

ALTER TABLE exam_matrices ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_matrices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_exam_matrices ON exam_matrices;
CREATE POLICY tenant_isolation_exam_matrices ON exam_matrices
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS scoring_policies (
  school_id          UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  matrix_id          TEXT NOT NULL,
  policy_name        TEXT NOT NULL DEFAULT 'STANDARD_025_05_1',
  weights_json       JSONB NOT NULL DEFAULT '{"MCQ":0.25,"TF_GROUP":0.5,"ESSAY":1.0}'::jsonb,
  rounding_step      NUMERIC(4,2) NOT NULL DEFAULT 0.25,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (school_id, matrix_id)
);

ALTER TABLE scoring_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE scoring_policies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_scoring_policies ON scoring_policies;
CREATE POLICY tenant_isolation_scoring_policies ON scoring_policies
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS regrade_requests (
  request_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          UUID NOT NULL REFERENCES tenants(school_id) ON DELETE CASCADE,
  submission_id      TEXT NOT NULL,
  student_id         TEXT NOT NULL,
  reason             TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'REVIEWING', 'RESOLVED', 'REJECTED')),
  score_before       NUMERIC(6,2),
  score_after        NUMERIC(6,2),
  reviewer_uid       TEXT NOT NULL DEFAULT '',
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regrade_school_status ON regrade_requests (school_id, status, updated_at DESC);
ALTER TABLE regrade_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE regrade_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_regrade_requests ON regrade_requests;
CREATE POLICY tenant_isolation_regrade_requests ON regrade_requests
  USING (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);
