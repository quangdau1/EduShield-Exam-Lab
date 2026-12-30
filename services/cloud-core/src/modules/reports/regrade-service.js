// EduShield v9.0 — Regrade Workflow Service (regrade_requests)
import crypto from "node:crypto";

const VALID_STATUSES = new Set(["PENDING", "REVIEWING", "RESOLVED", "REJECTED"]);

export function createRegradeService({ pgPool = null } = {}) {
  if (!pgPool) {
    const items = new Map(); // request_id -> row
    return {
      async list(schoolId) {
        return [...items.values()].filter(r => r.school_id === schoolId);
      },
      async create(schoolId, { submission_id, student_id, reason = "", score_before = null }) {
        if (!submission_id || !student_id) throw new Error("SUBMISSION_AND_STUDENT_REQUIRED");
        const row = {
          request_id: crypto.randomUUID(), school_id: schoolId,
          submission_id: String(submission_id).trim(), student_id: String(student_id).trim(),
          reason: String(reason || "").trim(), status: "PENDING",
          score_before: score_before === null ? null : Number(score_before), score_after: null,
          reviewer_uid: "", updated_at: new Date().toISOString()
        };
        items.set(row.request_id, row);
        return row;
      },
      async resolve(schoolId, requestId, reviewerUid, { status, score_after = null }) {
        const st = String(status || "").toUpperCase();
        if (!VALID_STATUSES.has(st) || st === "PENDING") throw new Error("INVALID_REGRADE_STATUS");
        const row = items.get(String(requestId || ""));
        if (!row || row.school_id !== schoolId) throw new Error("REGRADE_NOT_FOUND");
        row.status = st;
        row.score_after = score_after === null ? row.score_before : Number(score_after);
        row.reviewer_uid = reviewerUid || "";
        row.updated_at = new Date().toISOString();
        return row;
      }
    };
  }

  async function withSchoolTx(schoolId, fn) {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await client.query("SELECT set_config('app.current_school_id', $1, true)", [String(schoolId)]);
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  return {
    async list(schoolId) {
      return withSchoolTx(schoolId, async (c) => (await c.query("SELECT * FROM regrade_requests WHERE school_id = $1 ORDER BY updated_at DESC", [schoolId])).rows);
    },
    async create(schoolId, { submission_id, student_id, reason = "", score_before = null }) {
      if (!submission_id || !student_id) throw new Error("SUBMISSION_AND_STUDENT_REQUIRED");
      return withSchoolTx(schoolId, async (c) => {
        const res = await c.query(
          "INSERT INTO regrade_requests (school_id, submission_id, student_id, reason, status, score_before) VALUES ($1,$2,$3,$4,'PENDING',$5) RETURNING *",
          [schoolId, String(submission_id).trim(), String(student_id).trim(), String(reason || "").trim(), score_before === null ? null : Number(score_before)]
        );
        return res.rows[0];
      });
    },
    async resolve(schoolId, requestId, reviewerUid, { status, score_after = null }) {
      const st = String(status || "").toUpperCase();
      if (!VALID_STATUSES.has(st) || st === "PENDING") throw new Error("INVALID_REGRADE_STATUS");
      return withSchoolTx(schoolId, async (c) => {
        const res = await c.query(
          "UPDATE regrade_requests SET status = $3, score_after = COALESCE($4, score_before), reviewer_uid = $5, updated_at = NOW() WHERE school_id = $1 AND request_id = $2 RETURNING *",
          [schoolId, String(requestId || ""), st, score_after === null ? null : Number(score_after), reviewerUid || ""]
        );
        if (res.rows.length === 0) throw new Error("REGRADE_NOT_FOUND");
        return res.rows[0];
      });
    }
  };
}
