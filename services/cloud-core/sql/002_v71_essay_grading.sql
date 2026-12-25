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