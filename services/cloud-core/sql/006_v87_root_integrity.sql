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
