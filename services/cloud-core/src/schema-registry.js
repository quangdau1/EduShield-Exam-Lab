// EduShield v8.0 — Single Source of Truth Schema Registry (PostgresRlsStore <-> sql_bundle_all.sql)
export const SCHEMA_TABLES = {
  exam_vaults: {
    table: "exam_vaults",
    conflictKey: "vault_id",
    columns: [
      "vault_id", "school_id", "academic_year_id", "scope_id", "visibility_mode",
      "seal_manifest", "policy_snapshot", "shift_packs_json", "reserve_pack_json", "created_by"
    ],
    updateColumns: ["seal_manifest", "shift_packs_json", "reserve_pack_json"]
  },
  room_code_directory: {
    table: "room_code_directory",
    conflictKey: "room_code",
    columns: ["room_code", "school_id", "vault_id"],
    updateColumns: ["school_id", "vault_id"]
  },
  exam_sessions: {
    table: "exam_sessions",
    conflictKey: "session_id",
    columns: [
      "session_id", "school_id", "vault_id", "shift_no", "exam_code",
      "student_sbd", "class_id", "active_lease_id", "watermark_code", "phach_id",
      "extra_time_sec", "server_deadline_ms", "last_heartbeat_at", "answered_count",
      "draft_answers_json", "draft_essay_answers_json",
      "transfer_pin_hash", "transfer_pin_exp", "status", "submitted_at"
    ],
    updateColumns: [
      "active_lease_id", "phach_id", "extra_time_sec", "server_deadline_ms",
      "last_heartbeat_at", "answered_count", "draft_answers_json", "draft_essay_answers_json",
      "transfer_pin_hash", "transfer_pin_exp", "status", "submitted_at"
    ]
  },
  submissions: {
    table: "submissions",
    conflictKey: "submission_id",
    columns: [
      "submission_id", "school_id", "session_id", "vault_id", "student_sbd", "class_id",
      "phach_id", "objective_score", "essay_score", "total_score",
      "grading_state", "late_submission", "breakdown_json"
    ],
    updateColumns: ["essay_score", "total_score", "grading_state", "late_submission"]
  },
  class_rosters: {
    table: "class_rosters",
    conflictKey: "school_id, class_id",
    columns: ["school_id", "class_id", "students_json"],
    updateColumns: ["students_json"]
  }
};

export function buildUpsertSql(tableKey) {
  const def = SCHEMA_TABLES[tableKey];
  if (!def) throw new Error("UNKNOWN_SCHEMA_TABLE: " + tableKey);
  const cols = def.columns.join(", ");
  const vals = def.columns.map((_, i) => "$" + (i + 1)).join(", ");
  const sets = def.updateColumns.map(c => `${c} = EXCLUDED.${c}`).join(", ");
  return `INSERT INTO ${def.table} (${cols}) VALUES (${vals}) ON CONFLICT (${def.conflictKey}) DO UPDATE SET ${sets}`;
}
