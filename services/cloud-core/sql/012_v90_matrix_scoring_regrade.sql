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
