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
