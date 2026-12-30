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
