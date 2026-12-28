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
