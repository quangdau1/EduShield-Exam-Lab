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
