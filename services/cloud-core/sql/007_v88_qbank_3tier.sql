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
