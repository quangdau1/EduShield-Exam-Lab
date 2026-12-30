// EduShield v9.0 — Adaptive Duty Guard (1-3 Proctors/Room + 5-Tier Cross-Subject Allocation with Audit)
import { normalizeProctorRules } from "../platform/validator.js";

export function requiredProctorsForHeadcount(studentCount, rulesInput = {}) {
  const n = Math.max(0, Number(studentCount) || 0);
  const r = normalizeProctorRules(rulesInput);
  if (n <= r.small_max) return r.small_count;
  if (n >= r.large_min) return r.large_count;
  return r.standard_count;
}

function scoreCandidate(staff, room, examSubject, policy) {
  const sameCampus = String(staff.campus_id || "CS1") === String(room.campus_id || "CS1");
  const sameLevel = !room.level || !staff.level || String(staff.level) === String(room.level);
  const sameSubject = examSubject && String(staff.subject_code || "").toUpperCase() === String(examSubject).toUpperCase();

  if (sameCampus && sameLevel && !sameSubject) {
    return { tier: 1, warning: false, reason: "TIER_1_SAME_CAMPUS_DIFF_SUBJECT" };
  }
  if (!sameCampus && policy.allow_cross_campus && sameLevel && !sameSubject) {
    return { tier: 2, warning: true, reason: "TIER_2_CROSS_CAMPUS_DIFF_SUBJECT" };
  }
  if (sameCampus && !sameLevel && policy.allow_cross_level_proctor && !sameSubject) {
    return { tier: 3, warning: true, reason: "TIER_3_CROSS_LEVEL_DIFF_SUBJECT" };
  }
  if (sameCampus && sameLevel && sameSubject) {
    return { tier: 4, warning: true, reason: "TIER_4_SAME_SUBJECT_AUDIT_WARNING" };
  }
  if (!sameCampus && !policy.allow_cross_campus) {
    return null;
  }
  if (!sameLevel && !policy.allow_cross_level_proctor) {
    return null;
  }
  return { tier: 5, warning: true, reason: "TIER_5_FALLBACK_OVERRIDE_WARNING" };
}

export function planAdaptiveProctorDuties({ rooms = [], staffPool = [], policy = {}, alreadyAssignedUids = [] }) {
  if (!Array.isArray(rooms) || rooms.length === 0) throw new Error("ROOMS_REQUIRED");
  const rules = normalizeProctorRules(policy.proctor_rules_json);
  const pol = {
    allow_cross_campus: Boolean(policy.allow_cross_campus),
    allow_cross_level_proctor: Boolean(policy.allow_cross_level_proctor),
    proctor_rules_json: rules
  };

  const usedInShift = new Set((alreadyAssignedUids || []).map(String));
  const dutyLoad = new Map();
  for (const st of (staffPool || [])) dutyLoad.set(String(st.uid), Number(st.shift_count || 0));

  const assignments = [];
  const shortages = [];
  const warnings = [];

  for (const room of rooms) {
    const needed = requiredProctorsForHeadcount(room.student_count, rules);
    const roomId = String(room.room_id || room.room_label || "");
    const examSubject = String(room.subject_code || "").toUpperCase();
    const picked = [];

    for (let slot = 1; slot <= needed; slot++) {
      const candidates = (staffPool || [])
        .filter(st => st && st.uid && st.active !== false && !usedInShift.has(String(st.uid)))
        .map(st => ({ st, meta: scoreCandidate(st, room, examSubject, pol) }))
        .filter(x => x.meta !== null)
        .sort((a, b) => {
          if (a.meta.tier !== b.meta.tier) return a.meta.tier - b.meta.tier;
          const la = dutyLoad.get(String(a.st.uid)) || 0;
          const lb = dutyLoad.get(String(b.st.uid)) || 0;
          if (la !== lb) return la - lb;
          return String(a.st.uid).localeCompare(String(b.st.uid));
        });

      if (candidates.length === 0) {
        shortages.push({ room_id: roomId, slot, needed, reason: "NO_ELIGIBLE_PROCTOR_AVAILABLE" });
        continue;
      }

      const chosen = candidates[0];
      const uid = String(chosen.st.uid);
      usedInShift.add(uid);
      dutyLoad.set(uid, (dutyLoad.get(uid) || 0) + 1);

      const role_in_room = slot === 1 ? "PRIMARY" : "CO_PROCTOR";
      const row = {
        room_id: roomId,
        campus_id: String(room.campus_id || "CS1"),
        slot,
        role_in_room,
        proctor_uid: uid,
        proctor_name: String(chosen.st.name || uid),
        tier: chosen.meta.tier,
        conflict_warning: chosen.meta.warning,
        conflict_reason: chosen.meta.reason
      };
      picked.push(row);
      if (row.conflict_warning) warnings.push(row);
    }

    assignments.push({ room_id: roomId, student_count: Number(room.student_count || 0), needed_proctors: needed, assigned: picked });
  }

  return {
    policy: pol,
    rooms_count: rooms.length,
    total_assigned: assignments.reduce((acc, r) => acc + r.assigned.length, 0),
    shortages_count: shortages.length,
    warnings_count: warnings.length,
    assignments,
    shortages,
    warnings
  };
}
