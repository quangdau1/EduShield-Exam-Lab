// EduShield v9.0 — Student Bank Validator (Diff Preview, Merge/Replace, Academic Year Rollover)
export const VALID_IMPORT_MODES = Object.freeze(["MERGE", "REPLACE"]);
export const VALID_STUDENT_STATUS = Object.freeze(["ACTIVE", "TRANSFERRED_OUT", "GRADUATED", "INACTIVE"]);

export function normalizeAcademicYear(v) {
  const s = String(v || "").trim();
  if (!/^\d{4}-\d{4}$/.test(s)) throw new Error("INVALID_ACADEMIC_YEAR");
  return s;
}

export function inferGradeFromClass(className, fallbackGrade = null) {
  const m = String(className || "").trim().match(/^(\d{1,2})/);
  if (m) {
    const g = Number(m[1]);
    if (g >= 1 && g <= 12) return g;
  }
  const fg = Number(fallbackGrade);
  return Number.isInteger(fg) && fg >= 1 && fg <= 12 ? fg : null;
}

export function normalizeStudentRow(raw, idx = 0) {
  const r = raw && typeof raw === "object" ? raw : {};
  const student_id = String(r.student_id || r.student_code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const full_name = String(r.full_name || "").trim().slice(0, 120);
  if (!student_id || student_id.length > 48) throw new Error("INVALID_STUDENT_ID_ROW_" + (idx + 1));
  if (full_name.length < 2) throw new Error("INVALID_FULL_NAME_ROW_" + (idx + 1));
  const class_name = String(r.class_name || "").trim().toUpperCase().slice(0, 32);
  const grade = inferGradeFromClass(class_name, r.grade);
  const campus_id = String(r.campus_id || "CS1").trim().toUpperCase() || "CS1";
  const st = String(r.status || "ACTIVE").trim().toUpperCase();
  const status = VALID_STUDENT_STATUS.includes(st) ? st : "ACTIVE";
  return {
    student_id,
    student_code: String(r.student_code || student_id).trim().toUpperCase().slice(0, 48),
    full_name,
    class_name,
    grade,
    campus_id,
    status
  };
}

export function normalizeStudentBatch(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("EMPTY_STUDENT_ROWS");
  const seen = new Map();
  for (let i = 0; i < rows.length; i++) {
    const norm = normalizeStudentRow(rows[i], i);
    if (seen.has(norm.student_id)) throw new Error("DUPLICATE_STUDENT_ID:" + norm.student_id);
    seen.set(norm.student_id, norm);
  }
  return [...seen.values()];
}

export function computeImportDiff(existingRows, incomingRows, mode) {
  const m = String(mode || "MERGE").trim().toUpperCase();
  if (!VALID_IMPORT_MODES.includes(m)) throw new Error("INVALID_IMPORT_MODE");
  const exMap = new Map((existingRows || []).map(r => [r.student_id, r]));
  const inMap = new Map((incomingRows || []).map(r => [r.student_id, r]));

  const to_add = [];
  const to_update = [];
  const unchanged = [];
  const to_remove = [];

  for (const [sid, inc] of inMap.entries()) {
    const prev = exMap.get(sid);
    if (!prev) {
      to_add.push(inc);
    } else {
      const changed =
        prev.full_name !== inc.full_name ||
        prev.class_name !== inc.class_name ||
        Number(prev.grade || 0) !== Number(inc.grade || 0) ||
        prev.campus_id !== inc.campus_id ||
        prev.status !== inc.status ||
        prev.student_code !== inc.student_code;
      if (changed) to_update.push({ before: prev, after: inc });
      else unchanged.push(inc);
    }
  }

  if (m === "REPLACE") {
    for (const [sid, prev] of exMap.entries()) {
      if (!inMap.has(sid)) to_remove.push(prev);
    }
  }

  return {
    mode: m,
    counts: {
      existing: exMap.size,
      incoming: inMap.size,
      to_add: to_add.length,
      to_update: to_update.length,
      to_remove: to_remove.length,
      unchanged: unchanged.length
    },
    to_add, to_update, to_remove
  };
}

export function promoteClassName(className, nextGrade) {
  const cn = String(className || "").trim().toUpperCase();
  if (!cn || !nextGrade) return cn;
  if (/^\d{1,2}/.test(cn)) return cn.replace(/^\d{1,2}/, String(nextGrade));
  return String(nextGrade) + cn;
}

export function buildRolloverPlan(sourceRows, { graduateGrades = [5, 9, 12] } = {}) {
  const gradSet = new Set((Array.isArray(graduateGrades) ? graduateGrades : [5, 9, 12]).map(Number));
  const promoted = [];
  const graduated = [];
  const skipped = [];
  for (const r of (sourceRows || [])) {
    if (r.status !== "ACTIVE") { skipped.push(r); continue; }
    const g = inferGradeFromClass(r.class_name, r.grade);
    if (g && gradSet.has(g)) {
      graduated.push({ ...r, status: "GRADUATED" });
    } else {
      const nextG = g ? g + 1 : null;
      promoted.push({
        student_id: r.student_id,
        student_code: r.student_code,
        full_name: r.full_name,
        class_name: promoteClassName(r.class_name, nextG),
        grade: nextG,
        campus_id: r.campus_id,
        status: "ACTIVE"
      });
    }
  }
  return { promoted, graduated, skipped };
}
