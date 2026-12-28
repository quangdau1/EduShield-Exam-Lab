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
