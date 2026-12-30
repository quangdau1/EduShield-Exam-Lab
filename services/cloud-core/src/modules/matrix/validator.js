// EduShield v9.0 — Matrix & Scoring Policy Validator
export const ALLOWED_LEVEL_TAGS = Object.freeze(["NB", "TH", "VD", "VDC"]);

export function normalizeRatioJson(input) {
  const src = input && typeof input === "object" ? input : {};
  const ratio = {
    NB: Number(src.NB ?? 40),
    TH: Number(src.TH ?? 30),
    VD: Number(src.VD ?? 20),
    VDC: Number(src.VDC ?? 10)
  };
  const sum = Object.values(ratio).reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || Math.abs(sum - 100) > 0.01) throw new Error("INVALID_MATRIX_RATIO_SUM_NOT_100");
  for (const v of Object.values(ratio)) { if (v < 0) throw new Error("NEGATIVE_MATRIX_RATIO"); }
  return ratio;
}

export function validateMatrixInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const subject_code = String(b.subject_code || "").trim().toUpperCase();
  if (!subject_code) throw new Error("SUBJECT_CODE_REQUIRED");
  const grade = Number(b.grade);
  if (!Number.isInteger(grade) || grade < 1 || grade > 12) throw new Error("INVALID_GRADE");
  const duration_min = Number(b.duration_min ?? 45);
  if (!Number.isFinite(duration_min) || duration_min < 5 || duration_min > 300) throw new Error("INVALID_DURATION");
  const max_score = Number(b.max_score ?? 10);
  if (!Number.isFinite(max_score) || max_score <= 0) throw new Error("INVALID_MAX_SCORE");
  const ratio_json = normalizeRatioJson(b.ratio_json);
  const cells_json = Array.isArray(b.cells_json) ? b.cells_json.map((c, idx) => ({
    cell_id: String(c.cell_id || "C" + (idx + 1)),
    topic: String(c.topic || "").trim(),
    level_tag: ALLOWED_LEVEL_TAGS.includes(String(c.level_tag || "").toUpperCase()) ? String(c.level_tag).toUpperCase() : "NB",
    question_count: Math.max(0, Number(c.question_count || 0)),
    has_hdg: Boolean(c.has_hdg)
  })) : [];
  return {
    matrix_id: String(b.matrix_id || ("MT_" + subject_code + "_G" + grade + "_" + Date.now().toString(36))).trim().toUpperCase(),
    subject_code, grade, duration_min, max_score, ratio_json, cells_json
  };
}

export function validateScoringPolicyInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const w = b.weights_json && typeof b.weights_json === "object" ? b.weights_json : {};
  const weights_json = {
    MCQ: Number(w.MCQ ?? 0.25),
    TF_GROUP: Number(w.TF_GROUP ?? 0.5),
    ESSAY: Number(w.ESSAY ?? 1.0)
  };
  for (const v of Object.values(weights_json)) {
    if (!Number.isFinite(v) || v < 0) throw new Error("INVALID_SCORING_WEIGHT");
  }
  const rounding_step = Number(b.rounding_step ?? 0.25);
  if (![0.05, 0.1, 0.25, 0.5, 1].includes(rounding_step)) throw new Error("INVALID_ROUNDING_STEP");
  return {
    policy_name: String(b.policy_name || "CUSTOM_POLICY").trim().slice(0, 64),
    weights_json,
    rounding_step
  };
}

export function validateBankCoverage(matrix, bankCountsByKey = {}) {
  const cells = Array.isArray(matrix.cells_json) ? matrix.cells_json : [];
  const gaps = [];
  for (const cell of cells) {
    const key = `${matrix.subject_code}:${matrix.grade}:${cell.level_tag}:${cell.topic}`;
    const fallbackKey = `${matrix.subject_code}:${matrix.grade}:${cell.level_tag}`;
    const available = Number(bankCountsByKey[key] ?? bankCountsByKey[fallbackKey] ?? 0);
    if (available < cell.question_count) {
      gaps.push({ cell_id: cell.cell_id, topic: cell.topic, level_tag: cell.level_tag, required: cell.question_count, available, missing: cell.question_count - available });
    }
  }
  return { ok: gaps.length === 0, gaps };
}
