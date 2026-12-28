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
  },
  session_evidence_ledger: {
    table: "session_evidence_ledger",
    conflictKey: "school_id, session_id",
    columns: [
      "school_id", "session_id", "vault_id", "student_sbd",
      "last_ev_seq", "last_ev_head", "expected_hb_nonce", "hb_missed_nonce_cnt",
      "tamper_flag", "honeypot_token", "honeypot_hit", "stale_photo_count",
      "violations_count", "away_total_ms", "events_compact_json",
      "item_timings_json", "essay_vector_json", "risk_summary_json"
    ],
    updateColumns: [
      "last_ev_seq", "last_ev_head", "expected_hb_nonce", "hb_missed_nonce_cnt",
      "tamper_flag", "honeypot_hit", "stale_photo_count",
      "violations_count", "away_total_ms", "events_compact_json",
      "item_timings_json", "essay_vector_json", "risk_summary_json"
    ]
  },
  student_behavior_baselines: {
    table: "student_behavior_baselines",
    conflictKey: "school_id, student_sbd, subject_code",
    columns: [
      "school_id", "student_sbd", "subject_code", "exams_completed",
      "ewma_sec_nb", "ewma_sec_th", "ewma_sec_vd", "ewma_sec_vdc",
      "ewma_acc_nb", "ewma_acc_th", "ewma_acc_vd", "ewma_acc_vdc",
      "ewma_wpm", "ewma_bs_ratio"
    ],
    updateColumns: [
      "exams_completed",
      "ewma_sec_nb", "ewma_sec_th", "ewma_sec_vd", "ewma_sec_vdc",
      "ewma_acc_nb", "ewma_acc_th", "ewma_acc_vd", "ewma_acc_vdc",
      "ewma_wpm", "ewma_bs_ratio"
    ]
  },
  verification_cases: {
    table: "verification_cases",
    conflictKey: "school_id, session_id",
    columns: [
      "school_id", "case_id", "vault_id", "session_id", "phach_id", "student_sbd",
      "status", "composite_risk", "trigger_signals_json", "psychometric_json",
      "defense_note", "resolved_by_uid", "resolved_at"
    ],
    updateColumns: [
      "status", "composite_risk", "trigger_signals_json", "psychometric_json",
      "defense_note", "resolved_by_uid", "resolved_at"
    ]
  },
  subject_group_members: {
    table: "subject_group_members",
    conflictKey: "school_id, subject_group, user_uid",
    columns: [
      "school_id", "subject_group", "user_uid", "display_name",
      "role_in_group", "is_active"
    ],
    updateColumns: ["display_name", "role_in_group", "is_active"]
  },
  qbank_tier_state: {
    table: "qbank_tier_state",
    conflictKey: "school_id, question_id",
    columns: [
      "school_id", "question_id", "author_uid", "subject_group", "grade",
      "tier", "school_published", "current_rev", "approvals_json", "error_reports_json", "content_hash", "content_hash"
    ],
    updateColumns: [
      "subject_group", "grade", "tier", "school_published",
      "current_rev", "approvals_json", "error_reports_json"
    ]
  },
  question_usage_log: {
    table: "question_usage_log",
    conflictKey: "school_id, usage_id",
    columns: [
      "school_id", "usage_id", "question_id", "exam_kind", "vault_id",
      "class_id", "subject_group", "grade", "used_by_uid"
    ],
    updateColumns: ["exam_kind", "vault_id", "class_id", "subject_group", "grade", "used_by_uid"]
  },
  exam_room_plans: {
    table: "exam_room_plans",
    conflictKey: "school_id, plan_id",
    columns: [
      "school_id", "plan_id", "academic_year_id", "title", "split_mode",
      "total_students", "rooms_json", "created_by"
    ],
    updateColumns: ["academic_year_id", "title", "split_mode", "total_students", "rooms_json", "created_by"]
  },
  proctor_duty_locks: {
    table: "proctor_duty_locks",
    conflictKey: "school_id, duty_id",
    columns: [
      "school_id", "duty_id", "vault_id", "shift_no", "room_label",
      "proctor_uid", "proctor_name", "subject_code", "status",
      "conflict_warning", "conflict_reason", "activated_at", "released_at", "created_by"
    ],
    updateColumns: [
      "vault_id", "shift_no", "room_label", "proctor_uid", "proctor_name",
      "subject_code", "status", "conflict_warning", "conflict_reason",
      "activated_at", "released_at", "created_by"
    ]
  },
  qbank_tree_nodes: {
    table: "qbank_tree_nodes",
    conflictKey: "school_id, node_id",
    columns: [
      "school_id", "node_id", "subject_group", "grade",
      "parent_id", "title", "sort_order", "depth", "created_by"
    ],
    updateColumns: ["subject_group", "grade", "parent_id", "title", "sort_order", "depth", "created_by"]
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
