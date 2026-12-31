// EduShield v9.0 — Platform Module Validator (Multi-School, Inter-Level, Campus, Feature Flags)
import { FEATURE_KEYS, VALID_SCOPE_LEVELS, VALID_RULE_STATES, normalizeFeatureKey } from "../../middleware/feature-gate.js";

export const CANONICAL_LEVELS = Object.freeze(["PRIMARY", "LOWER_SECONDARY", "UPPER_SECONDARY"]);
const LEVEL_ORDER = new Map(CANONICAL_LEVELS.map((lv, idx) => [lv, idx]));

export const DEFAULT_PROCTOR_RULES = Object.freeze({
  small_max: 12,
  large_min: 31,
  small_count: 1,
  standard_count: 2,
  large_count: 3
});

export function normalizeSchoolLevels(input) {
  const raw = Array.isArray(input) ? input : (typeof input === "string" && input.trim() ? [input.trim()] : []);
  const uniq = new Set();
  for (const item of raw) {
    const code = String(item || "").trim().toUpperCase();
    if (!LEVEL_ORDER.has(code)) {
      throw new Error("INVALID_SCHOOL_LEVEL:" + code);
    }
    uniq.add(code);
  }
  if (uniq.size === 0) throw new Error("SCHOOL_LEVELS_REQUIRED");
  return [...uniq].sort((a, b) => LEVEL_ORDER.get(a) - LEVEL_ORDER.get(b));
}

export function getGradesForLevels(levels) {
  const norm = normalizeSchoolLevels(levels);
  const out = [];
  if (norm.includes("PRIMARY")) out.push(1, 2, 3, 4, 5);
  if (norm.includes("LOWER_SECONDARY")) out.push(6, 7, 8, 9);
  if (norm.includes("UPPER_SECONDARY")) out.push(10, 11, 12);
  return out;
}

export function getEvaluationCircular(level) {
  const code = String(level || "").trim().toUpperCase();
  if (code === "PRIMARY") return "TT27";
  if (code === "LOWER_SECONDARY" || code === "UPPER_SECONDARY") return "TT22";
  throw new Error("INVALID_SCHOOL_LEVEL:" + code);
}

export function normalizeProctorRules(input) {
  const src = input && typeof input === "object" ? input : {};
  const smallMax = Number.isInteger(Number(src.small_max)) ? Number(src.small_max) : DEFAULT_PROCTOR_RULES.small_max;
  const largeMin = Number.isInteger(Number(src.large_min)) ? Number(src.large_min) : DEFAULT_PROCTOR_RULES.large_min;
  const smallCnt = Number.isInteger(Number(src.small_count)) ? Number(src.small_count) : DEFAULT_PROCTOR_RULES.small_count;
  const stdCnt = Number.isInteger(Number(src.standard_count)) ? Number(src.standard_count) : DEFAULT_PROCTOR_RULES.standard_count;
  const largeCnt = Number.isInteger(Number(src.large_count)) ? Number(src.large_count) : DEFAULT_PROCTOR_RULES.large_count;
  if (smallMax < 1 || largeMin <= smallMax) throw new Error("INVALID_PROCTOR_THRESHOLDS");
  for (const c of [smallCnt, stdCnt, largeCnt]) {
    if (c < 1 || c > 3) throw new Error("INVALID_PROCTOR_COUNT");
  }
  return { small_max: smallMax, large_min: largeMin, small_count: smallCnt, standard_count: stdCnt, large_count: largeCnt };
}

export function validateCreateSchoolInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const school_code = String(b.school_code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const school_name = String(b.school_name || "").trim();
  if (school_code.length < 2 || school_code.length > 48) throw new Error("INVALID_SCHOOL_CODE");
  if (school_name.length < 2 || school_name.length > 160) throw new Error("INVALID_SCHOOL_NAME");
  const school_levels = normalizeSchoolLevels(b.school_levels || ["LOWER_SECONDARY"]);
  const prov_id = String(b.prov_id || "").trim();
  const ward_id = String(b.ward_id || "").trim();
  const main_campus_name = String(b.main_campus_name || "Diem chinh").trim();
  const main_campus_address = String(b.main_campus_address || "").trim();
  const allow_cross_campus = Boolean(b.allow_cross_campus);
  const allow_cross_level_proctor = Boolean(b.allow_cross_level_proctor);
  const proctor_rules_json = normalizeProctorRules(b.proctor_rules_json);
  return {
    school_code, school_name, school_levels, prov_id, ward_id,
    main_campus_name, main_campus_address,
    allow_cross_campus, allow_cross_level_proctor, proctor_rules_json
  };
}

export function validateCampusInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const campus_id = String(b.campus_id || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const campus_name = String(b.campus_name || "").trim();
  if (!campus_id || campus_id.length > 32) throw new Error("INVALID_CAMPUS_ID");
  if (campus_name.length < 2 || campus_name.length > 120) throw new Error("INVALID_CAMPUS_NAME");
  return {
    campus_id,
    campus_code: String(b.campus_code || campus_id).trim().toUpperCase(),
    campus_name,
    address: String(b.address || "").trim(),
    is_main: Boolean(b.is_main),
    is_active: b.is_active === undefined ? true : Boolean(b.is_active),
    sort_order: Number.isFinite(Number(b.sort_order)) ? Math.max(0, Math.floor(Number(b.sort_order))) : 0
  };
}

export function validateFeatureFlagRuleInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const scope_level = String(b.scope_level || "").trim().toUpperCase();
  const scope_id = String(b.scope_id || "").trim();
  const feature_key = normalizeFeatureKey(b.feature_key);
  const rawState = String(b.rule_state || "").trim().toUpperCase();
  const rule_state = rawState || (typeof b.enabled === "boolean" ? (b.enabled ? "ALLOW" : "DENY") : "");
  if (!VALID_SCOPE_LEVELS.includes(scope_level)) throw new Error("INVALID_SCOPE_LEVEL");
  if (!scope_id) throw new Error("INVALID_SCOPE_ID");
  if (!FEATURE_KEYS.has(feature_key)) throw new Error("INVALID_FEATURE_KEY");
  if (!VALID_RULE_STATES.includes(rule_state)) throw new Error("INVALID_RULE_STATE");
  const school_id = b.school_id ? String(b.school_id).trim() : null;
  if ((scope_level === "SCHOOL" || scope_level === "USER") && !school_id) {
    throw new Error("SCHOOL_ID_REQUIRED_FOR_SCOPE");
  }
  return {
    scope_level, scope_id, school_id, feature_key, rule_state,
    note: String(b.note || "").trim().slice(0, 240)
  };
}
