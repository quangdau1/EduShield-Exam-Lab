-- =============================================================================
-- MIGRATION 005 (v8.5 Real PostgreSQL Hardening):
-- 1. Chuyen cac cot UID nguoi dung tu UUID -> TEXT (tuong thich Firebase Auth UID & system UID)
-- 2. Bo sung UNIQUE INDEX chong tranh chap dong thoi (trung SBD / nop bai dup) ngay tang CSDL
-- =============================================================================
ALTER TABLE policy_bundles ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE qbank_meta ALTER COLUMN author_uid TYPE TEXT USING author_uid::text;
ALTER TABLE qbank_meta ALTER COLUMN reviewer_uid TYPE TEXT USING reviewer_uid::text;
ALTER TABLE exam_vaults ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE homeroom_campaigns ALTER COLUMN homeroom_uid TYPE TEXT USING homeroom_uid::text;
ALTER TABLE audit_logs ALTER COLUMN actor_uid TYPE TEXT USING actor_uid::text;
ALTER TABLE scan_batches ALTER COLUMN uploaded_by TYPE TEXT USING uploaded_by::text;
ALTER TABLE grading_anchors ALTER COLUMN calibrated_by TYPE TEXT USING calibrated_by::text;
ALTER TABLE essay_grading_jobs ALTER COLUMN reviewed_by TYPE TEXT USING reviewed_by::text;
ALTER TABLE stimuli ALTER COLUMN created_by TYPE TEXT USING created_by::text;
ALTER TABLE parametric_templates ALTER COLUMN created_by TYPE TEXT USING created_by::text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exam_sessions_sbd ON exam_sessions (school_id, vault_id, shift_no, student_sbd);
CREATE UNIQUE INDEX IF NOT EXISTS uq_submissions_session ON submissions (school_id, session_id);
