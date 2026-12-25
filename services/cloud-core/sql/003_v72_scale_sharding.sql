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