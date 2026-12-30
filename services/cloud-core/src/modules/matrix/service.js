// EduShield v9.0 — Matrix & Scoring Policy Service
import { validateMatrixInput, validateScoringPolicyInput, validateBankCoverage } from "./validator.js";

export function createMatrixService({ pgPool = null } = {}) {
  if (!pgPool) {
    const matrices = new Map(); // school_id::matrix_id -> row
    const policies = new Map(); // school_id::matrix_id -> row
    const k = (sid, mid) => sid + "::" + mid;
    return {
      async listMatrices(schoolId) {
        const prefix = String(schoolId) + "::";
        return [...matrices.entries()].filter(([key]) => key.startsWith(prefix)).map(([, v]) => v);
      },
      async createMatrix(actorUid, schoolId, body) {
        const d = validateMatrixInput(body);
        const row = { school_id: schoolId, ...d, status: "DRAFT", created_by: actorUid || "", updated_at: new Date().toISOString() };
        matrices.set(k(schoolId, d.matrix_id), row);
        return row;
      },
      async setScoringPolicy(schoolId, matrixId, body) {
        const key = k(schoolId, String(matrixId || "").trim());
        if (!matrices.has(key)) throw new Error("MATRIX_NOT_FOUND");
        const p = validateScoringPolicyInput(body);
        const row = { school_id: schoolId, matrix_id: String(matrixId).trim(), ...p, updated_at: new Date().toISOString() };
        policies.set(key, row);
        return row;
      },
      async validateBank(schoolId, matrixId, bankCountsByKey = {}) {
        const m = matrices.get(k(schoolId, String(matrixId || "").trim()));
        if (!m) throw new Error("MATRIX_NOT_FOUND");
        return validateBankCoverage(m, bankCountsByKey);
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
    async listMatrices(schoolId) {
      return withSchoolTx(schoolId, async (c) => (await c.query("SELECT * FROM exam_matrices WHERE school_id = $1 ORDER BY updated_at DESC", [schoolId])).rows);
    },
    async createMatrix(actorUid, schoolId, body) {
      const d = validateMatrixInput(body);
      return withSchoolTx(schoolId, async (c) => {
        const res = await c.query(
          "INSERT INTO exam_matrices (school_id, matrix_id, subject_code, grade, duration_min, max_score, ratio_json, cells_json, status, created_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'DRAFT',$9,NOW()) ON CONFLICT (school_id, matrix_id) DO UPDATE SET subject_code=EXCLUDED.subject_code, grade=EXCLUDED.grade, duration_min=EXCLUDED.duration_min, max_score=EXCLUDED.max_score, ratio_json=EXCLUDED.ratio_json, cells_json=EXCLUDED.cells_json, updated_at=NOW() RETURNING *",
          [schoolId, d.matrix_id, d.subject_code, d.grade, d.duration_min, d.max_score, JSON.stringify(d.ratio_json), JSON.stringify(d.cells_json), actorUid || ""]
        );
        return res.rows[0];
      });
    },
    async setScoringPolicy(schoolId, matrixId, body) {
      const p = validateScoringPolicyInput(body);
      const mid = String(matrixId || "").trim();
      return withSchoolTx(schoolId, async (c) => {
        const ex = (await c.query("SELECT matrix_id FROM exam_matrices WHERE school_id = $1 AND matrix_id = $2", [schoolId, mid])).rows[0];
        if (!ex) throw new Error("MATRIX_NOT_FOUND");
        const res = await c.query(
          "INSERT INTO scoring_policies (school_id, matrix_id, policy_name, weights_json, rounding_step, updated_at) VALUES ($1,$2,$3,$4::jsonb,$5,NOW()) ON CONFLICT (school_id, matrix_id) DO UPDATE SET policy_name=EXCLUDED.policy_name, weights_json=EXCLUDED.weights_json, rounding_step=EXCLUDED.rounding_step, updated_at=NOW() RETURNING *",
          [schoolId, mid, p.policy_name, JSON.stringify(p.weights_json), p.rounding_step]
        );
        return res.rows[0];
      });
    },
    async validateBank(schoolId, matrixId, bankCountsByKey = {}) {
      const mid = String(matrixId || "").trim();
      return withSchoolTx(schoolId, async (c) => {
        const m = (await c.query("SELECT * FROM exam_matrices WHERE school_id = $1 AND matrix_id = $2", [schoolId, mid])).rows[0];
        if (!m) throw new Error("MATRIX_NOT_FOUND");
        return validateBankCoverage(m, bankCountsByKey);
      });
    }
  };
}
