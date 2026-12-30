// EduShield v9.0 — Student Bank Service (Merge/Replace + 24h Snapshot Restore + Academic Year Rollover)
import crypto from "node:crypto";
import {
  normalizeAcademicYear, normalizeStudentBatch, computeImportDiff, buildRolloverPlan
} from "./validator.js";

const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;

function sortStudents(list) {
  return [...list].sort((a, b) => (a.class_name || "").localeCompare(b.class_name || "") || a.student_id.localeCompare(b.student_id));
}

export function createStudentBankService({ pgPool = null } = {}) {
  if (!pgPool) {
    // In-memory store keyed by school_id::academic_year_id
    const enrollments = new Map(); // key -> Map<student_id, row>
    const snapshots = new Map();   // snapshot_id -> row
    const yKey = (sid, yr) => sid + "::" + yr;
    const getYearList = (sid, yr) => {
      const m = enrollments.get(yKey(sid, yr));
      return m ? sortStudents(m.values()) : [];
    };

    return {
      async listEnrollments(schoolId, academicYearId, filters = {}) {
        const yr = normalizeAcademicYear(academicYearId);
        let list = getYearList(schoolId, yr);
        if (filters.campus_id) list = list.filter(r => r.campus_id === String(filters.campus_id).trim().toUpperCase());
        if (filters.class_name) list = list.filter(r => r.class_name === String(filters.class_name).trim().toUpperCase());
        if (filters.status) list = list.filter(r => r.status === String(filters.status).trim().toUpperCase());
        return list;
      },
      async previewImport(schoolId, academicYearId, mode, rows) {
        const yr = normalizeAcademicYear(academicYearId);
        const incoming = normalizeStudentBatch(rows);
        const existing = getYearList(schoolId, yr);
        return { academic_year_id: yr, ...computeImportDiff(existing, incoming, mode) };
      },
      async commitImport(actorUid, schoolId, academicYearId, mode, rows) {
        const yr = normalizeAcademicYear(academicYearId);
        const incoming = normalizeStudentBatch(rows);
        const existing = getYearList(schoolId, yr);
        const diff = computeImportDiff(existing, incoming, mode);
        const now = Date.now();
        const snap = {
          snapshot_id: crypto.randomUUID(), school_id: schoolId, academic_year_id: yr, mode: diff.mode,
          roster_json: existing, summary_json: diff.counts, created_by: actorUid || "",
          expires_at: new Date(now + SNAPSHOT_TTL_MS).toISOString(), restored_at: null, created_at: new Date(now).toISOString()
        };
        snapshots.set(snap.snapshot_id, snap);

        const m = diff.mode === "REPLACE" ? new Map() : new Map(existing.map(r => [r.student_id, { ...r }]));
        for (const inc of incoming) {
          m.set(inc.student_id, { school_id: schoolId, academic_year_id: yr, ...inc, updated_at: new Date(now).toISOString() });
        }
        enrollments.set(yKey(schoolId, yr), m);
        return { academic_year_id: yr, mode: diff.mode, counts: diff.counts, snapshot_id: snap.snapshot_id, snapshot_expires_at: snap.expires_at, total_after: m.size };
      },
      async listSnapshots(schoolId, academicYearId = null) {
        const yr = academicYearId ? normalizeAcademicYear(academicYearId) : null;
        return [...snapshots.values()]
          .filter(s => s.school_id === schoolId && (!yr || s.academic_year_id === yr))
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
          .map(({ roster_json, ...meta }) => ({ ...meta, snapshot_count: Array.isArray(roster_json) ? roster_json.length : 0 }));
      },
      async restoreSnapshot(actorUid, schoolId, snapshotId) {
        const snap = snapshots.get(String(snapshotId || ""));
        if (!snap || snap.school_id !== schoolId) throw new Error("SNAPSHOT_NOT_FOUND");
        if (snap.restored_at) throw new Error("SNAPSHOT_ALREADY_RESTORED");
        if (Date.parse(snap.expires_at) <= Date.now()) throw new Error("SNAPSHOT_EXPIRED");
        const m = new Map();
        for (const r of (snap.roster_json || [])) m.set(r.student_id, { ...r, updated_at: new Date().toISOString() });
        enrollments.set(yKey(schoolId, snap.academic_year_id), m);
        snap.restored_at = new Date().toISOString();
        return { snapshot_id: snap.snapshot_id, academic_year_id: snap.academic_year_id, restored_count: m.size, restored_at: snap.restored_at };
      },
      async rolloverAcademicYear(actorUid, schoolId, { from_year, to_year, graduate_grades = [5, 9, 12] }) {
        const fy = normalizeAcademicYear(from_year);
        const ty = normalizeAcademicYear(to_year);
        if (fy === ty) throw new Error("ROLLOVER_SAME_YEAR");
        const src = getYearList(schoolId, fy);
        if (src.length === 0) throw new Error("SOURCE_YEAR_EMPTY");
        const plan = buildRolloverPlan(src, { graduateGrades: graduate_grades });
        const prevTarget = getYearList(schoolId, ty);
        const now = Date.now();
        const snap = {
          snapshot_id: crypto.randomUUID(), school_id: schoolId, academic_year_id: ty, mode: "ROLLOVER",
          roster_json: prevTarget, summary_json: { from_year: fy, promoted: plan.promoted.length, graduated: plan.graduated.length },
          created_by: actorUid || "", expires_at: new Date(now + SNAPSHOT_TTL_MS).toISOString(), restored_at: null, created_at: new Date(now).toISOString()
        };
        snapshots.set(snap.snapshot_id, snap);

        // Mark graduated students in source year & insert promoted students into target year with SAME student_id
        const srcMap = enrollments.get(yKey(schoolId, fy)) || new Map();
        for (const g of plan.graduated) {
          srcMap.set(g.student_id, { ...g, school_id: schoolId, academic_year_id: fy, updated_at: new Date(now).toISOString() });
        }
        const dstMap = new Map(prevTarget.map(r => [r.student_id, { ...r }]));
        for (const p of plan.promoted) {
          dstMap.set(p.student_id, { ...p, school_id: schoolId, academic_year_id: ty, updated_at: new Date(now).toISOString() });
        }
        enrollments.set(yKey(schoolId, ty), dstMap);
        return {
          from_year: fy, to_year: ty,
          promoted_count: plan.promoted.length, graduated_count: plan.graduated.length, skipped_count: plan.skipped.length,
          snapshot_id: snap.snapshot_id
        };
      }
    };
  }

  // PostgreSQL 16 FORCE RLS-backed implementation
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

  async function fetchYearRows(c, schoolId, yr) {
    return (await c.query(
      "SELECT school_id, academic_year_id, student_id, student_code, full_name, class_name, grade, campus_id, status FROM student_enrollments WHERE school_id = $1 AND academic_year_id = $2 ORDER BY class_name ASC, student_id ASC",
      [schoolId, yr]
    )).rows;
  }

  return {
    async listEnrollments(schoolId, academicYearId, filters = {}) {
      const yr = normalizeAcademicYear(academicYearId);
      return withSchoolTx(schoolId, async (c) => {
        const conds = ["school_id = $1", "academic_year_id = $2"];
        const params = [schoolId, yr];
        if (filters.campus_id) { params.push(String(filters.campus_id).trim().toUpperCase()); conds.push("campus_id = $" + params.length); }
        if (filters.class_name) { params.push(String(filters.class_name).trim().toUpperCase()); conds.push("class_name = $" + params.length); }
        if (filters.status) { params.push(String(filters.status).trim().toUpperCase()); conds.push("status = $" + params.length); }
        return (await c.query("SELECT * FROM student_enrollments WHERE " + conds.join(" AND ") + " ORDER BY class_name ASC, student_id ASC", params)).rows;
      });
    },
    async previewImport(schoolId, academicYearId, mode, rows) {
      const yr = normalizeAcademicYear(academicYearId);
      const incoming = normalizeStudentBatch(rows);
      return withSchoolTx(schoolId, async (c) => {
        const existing = await fetchYearRows(c, schoolId, yr);
        return { academic_year_id: yr, ...computeImportDiff(existing, incoming, mode) };
      });
    },
    async commitImport(actorUid, schoolId, academicYearId, mode, rows) {
      const yr = normalizeAcademicYear(academicYearId);
      const incoming = normalizeStudentBatch(rows);
      return withSchoolTx(schoolId, async (c) => {
        const existing = await fetchYearRows(c, schoolId, yr);
        const diff = computeImportDiff(existing, incoming, mode);
        const exp = new Date(Date.now() + SNAPSHOT_TTL_MS).toISOString();
        const snapRes = await c.query(
          "INSERT INTO student_roster_snapshots (school_id, academic_year_id, mode, roster_json, summary_json, created_by, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7) RETURNING snapshot_id, expires_at",
          [schoolId, yr, diff.mode, JSON.stringify(existing), JSON.stringify(diff.counts), actorUid || "", exp]
        );
        if (diff.mode === "REPLACE") {
          await c.query("DELETE FROM student_enrollments WHERE school_id = $1 AND academic_year_id = $2", [schoolId, yr]);
        }
        for (const inc of incoming) {
          await c.query(
            "INSERT INTO student_enrollments (school_id, academic_year_id, student_id, student_code, full_name, class_name, grade, campus_id, status, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()) ON CONFLICT (school_id, academic_year_id, student_id) DO UPDATE SET student_code=EXCLUDED.student_code, full_name=EXCLUDED.full_name, class_name=EXCLUDED.class_name, grade=EXCLUDED.grade, campus_id=EXCLUDED.campus_id, status=EXCLUDED.status, updated_at=NOW()",
            [schoolId, yr, inc.student_id, inc.student_code, inc.full_name, inc.class_name, inc.grade, inc.campus_id, inc.status]
          );
        }
        const cnt = Number((await c.query("SELECT COUNT(*)::int AS n FROM student_enrollments WHERE school_id = $1 AND academic_year_id = $2", [schoolId, yr])).rows[0].n);
        return { academic_year_id: yr, mode: diff.mode, counts: diff.counts, snapshot_id: snapRes.rows[0].snapshot_id, snapshot_expires_at: snapRes.rows[0].expires_at, total_after: cnt };
      });
    },
    async listSnapshots(schoolId, academicYearId = null) {
      const yr = academicYearId ? normalizeAcademicYear(academicYearId) : null;
      return withSchoolTx(schoolId, async (c) => {
        const q = yr
          ? ["SELECT snapshot_id, school_id, academic_year_id, mode, summary_json, created_by, expires_at, restored_at, created_at, jsonb_array_length(roster_json) AS snapshot_count FROM student_roster_snapshots WHERE school_id = $1 AND academic_year_id = $2 ORDER BY created_at DESC", [schoolId, yr]]
          : ["SELECT snapshot_id, school_id, academic_year_id, mode, summary_json, created_by, expires_at, restored_at, created_at, jsonb_array_length(roster_json) AS snapshot_count FROM student_roster_snapshots WHERE school_id = $1 ORDER BY created_at DESC", [schoolId]];
        return (await c.query(q[0], q[1])).rows;
      });
    },
    async restoreSnapshot(actorUid, schoolId, snapshotId) {
      return withSchoolTx(schoolId, async (c) => {
        const r = (await c.query("SELECT * FROM student_roster_snapshots WHERE school_id = $1 AND snapshot_id = $2 FOR UPDATE", [schoolId, String(snapshotId || "")])).rows[0];
        if (!r) throw new Error("SNAPSHOT_NOT_FOUND");
        if (r.restored_at) throw new Error("SNAPSHOT_ALREADY_RESTORED");
        if (Date.parse(r.expires_at) <= Date.now()) throw new Error("SNAPSHOT_EXPIRED");
        await c.query("DELETE FROM student_enrollments WHERE school_id = $1 AND academic_year_id = $2", [schoolId, r.academic_year_id]);
        const roster = Array.isArray(r.roster_json) ? r.roster_json : [];
        for (const item of roster) {
          await c.query(
            "INSERT INTO student_enrollments (school_id, academic_year_id, student_id, student_code, full_name, class_name, grade, campus_id, status, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())",
            [schoolId, r.academic_year_id, item.student_id, item.student_code || item.student_id, item.full_name, item.class_name || "", item.grade || null, item.campus_id || "CS1", item.status || "ACTIVE"]
          );
        }
        const up = await c.query("UPDATE student_roster_snapshots SET restored_at = NOW() WHERE snapshot_id = $1 RETURNING restored_at", [r.snapshot_id]);
        return { snapshot_id: r.snapshot_id, academic_year_id: r.academic_year_id, restored_count: roster.length, restored_at: up.rows[0].restored_at };
      });
    },
    async rolloverAcademicYear(actorUid, schoolId, { from_year, to_year, graduate_grades = [5, 9, 12] }) {
      const fy = normalizeAcademicYear(from_year);
      const ty = normalizeAcademicYear(to_year);
      if (fy === ty) throw new Error("ROLLOVER_SAME_YEAR");
      return withSchoolTx(schoolId, async (c) => {
        const src = await fetchYearRows(c, schoolId, fy);
        if (src.length === 0) throw new Error("SOURCE_YEAR_EMPTY");
        const plan = buildRolloverPlan(src, { graduateGrades: graduate_grades });
        const prevTarget = await fetchYearRows(c, schoolId, ty);
        const exp = new Date(Date.now() + SNAPSHOT_TTL_MS).toISOString();
        const snapRes = await c.query(
          "INSERT INTO student_roster_snapshots (school_id, academic_year_id, mode, roster_json, summary_json, created_by, expires_at) VALUES ($1,$2,'ROLLOVER',$3::jsonb,$4::jsonb,$5,$6) RETURNING snapshot_id",
          [schoolId, ty, JSON.stringify(prevTarget), JSON.stringify({ from_year: fy, promoted: plan.promoted.length, graduated: plan.graduated.length }), actorUid || "", exp]
        );
        for (const g of plan.graduated) {
          await c.query("UPDATE student_enrollments SET status = 'GRADUATED', updated_at = NOW() WHERE school_id = $1 AND academic_year_id = $2 AND student_id = $3", [schoolId, fy, g.student_id]);
        }
        for (const p of plan.promoted) {
          await c.query(
            "INSERT INTO student_enrollments (school_id, academic_year_id, student_id, student_code, full_name, class_name, grade, campus_id, status, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE',NOW()) ON CONFLICT (school_id, academic_year_id, student_id) DO UPDATE SET class_name=EXCLUDED.class_name, grade=EXCLUDED.grade, campus_id=EXCLUDED.campus_id, status='ACTIVE', updated_at=NOW()",
            [schoolId, ty, p.student_id, p.student_code, p.full_name, p.class_name, p.grade, p.campus_id]
          );
        }
        return {
          from_year: fy, to_year: ty,
          promoted_count: plan.promoted.length, graduated_count: plan.graduated.length, skipped_count: plan.skipped.length,
          snapshot_id: snapRes.rows[0].snapshot_id
        };
      });
    }
  };
}
