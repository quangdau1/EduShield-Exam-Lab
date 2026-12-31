// EduShield v9.0 — 4-Tier Hierarchical Feature Gate (PROVINCE -> WARD -> SCHOOL -> USER)
// Supports top-down hard DENY lock and SuperAdmin ALLOW_PILOT override for individual teachers.

export const FEATURE_CATALOG = Object.freeze([
  { key: "MULTI_CAMPUS",        group: "org",     defaultEnabled: true,  label: "Quan ly nhieu diem truong" },
  { key: "INTER_LEVEL_SCHOOL",  group: "org",     defaultEnabled: true,  label: "Quan ly truong lien cap (TH/THCS/THPT)" },
  { key: "QBANK_3TIER",         group: "qbank",   defaultEnabled: true,  label: "Ngan hang cau hoi 3 tang" },
  { key: "QBANK_WORD_IMPORT",   group: "qbank",   defaultEnabled: true,  label: "Nap cau hoi tu file mau Word" },
  { key: "MATRIX_BUILDER",      group: "exam",    defaultEnabled: true,  label: "Dung Ma tran - Dac ta & xuat Word" },
  { key: "STRICT_BLIND_VAULT",  group: "exam",    defaultEnabled: true,  label: "Ket sat de thi mu tuyet doi 2/2 chia" },
  { key: "EXAM_ONLINE_CLIENT",  group: "exam",    defaultEnabled: true,  label: "Trang thi Online/Offline AES & Cuu ho" },
  { key: "EXAM_FORMAL_COUNCIL", group: "council", defaultEnabled: true,  label: "Hoi dong thi, Adaptive Duty Guard & Radar" },
  { key: "ESSAY_PAPER_QR",      group: "essay",   defaultEnabled: true,  label: "Phieu tu luan QR co dinh & Scan che phach" },
  { key: "AI_ESSAY_GRADING",    group: "essay",   defaultEnabled: true,  label: "AI cham tu luan so khao 3 mau" },
  { key: "AI_BYOK_TEACHER",     group: "ai",      defaultEnabled: false, label: "Cho phep GV gan API Key AI ca nhan" },
  { key: "INTEROP_REGRADE",     group: "report",  defaultEnabled: true,  label: "Xuat CSV CSDL Nganh & Phuc khao" }
]);

export const FEATURE_KEYS = new Set(FEATURE_CATALOG.map(f => f.key));
export const VALID_SCOPE_LEVELS = Object.freeze(["PROVINCE", "WARD", "SCHOOL", "USER"]);
export const VALID_RULE_STATES = Object.freeze(["ALLOW", "DENY", "INHERIT", "ALLOW_PILOT"]);

// Anh xa 1-1 giua ma chuc nang Goi dich vu SaaS va ma chuc nang loi 4 tang
export const SAAS_FEATURE_ALIAS_MAP = Object.freeze({
  QUESTION_BANK_3TIER:     "QBANK_3TIER",
  MATRIX_SPEC_BUILDER:     "MATRIX_BUILDER",
  FAST_TEST_MODE:          "EXAM_ONLINE_CLIENT",
  A4_QR_ESSAY_GRADING:     "ESSAY_PAPER_QR",
  AI_GRADING_ASSIST:       "AI_ESSAY_GRADING",
  STUDENT_BANK_ROLLOVER:   "INTER_LEVEL_SCHOOL",
  ADAPTIVE_DUTY_GUARD:     "EXAM_FORMAL_COUNCIL",
  BLIND_EXAM_VAULT:        "STRICT_BLIND_VAULT",
  REGRADE_WORKFLOW:        "INTEROP_REGRADE",
  MULTI_CAMPUS_INTERLEVEL: "MULTI_CAMPUS"
});
export function normalizeFeatureKey(rawKey) {
  const k = String(rawKey || "").trim().toUpperCase();
  return SAAS_FEATURE_ALIAS_MAP[k] || k;
}

export function resolveFeatureState(featureDef, context, ruleIndex) {
  const ctx = context || {};
  const key = featureDef.key;
  let enabled = Boolean(featureDef.defaultEnabled);
  let hardDeniedBy = null;
  let schoolDenied = false;
  let source = "DEFAULT";

  const pick = (level, id) => {
    if (!id) return null;
    return ruleIndex.get(level + "::" + String(id).trim() + "::" + key) || null;
  };

  const provRule = pick("PROVINCE", ctx.prov_id);
  if (provRule === "DENY") { enabled = false; hardDeniedBy = "PROVINCE"; source = "PROVINCE"; }
  else if (provRule === "ALLOW") { enabled = true; source = "PROVINCE"; }

  const wardRule = pick("WARD", ctx.ward_id);
  if (wardRule === "DENY") { enabled = false; hardDeniedBy = "WARD"; source = "WARD"; }
  else if (wardRule === "ALLOW" && !hardDeniedBy) { enabled = true; source = "WARD"; }

  const schoolRule = pick("SCHOOL", ctx.school_id);
  if (schoolRule === "DENY") { enabled = false; schoolDenied = true; source = "SCHOOL"; }
  else if (schoolRule === "ALLOW" && !hardDeniedBy) { enabled = true; source = "SCHOOL"; }

  const userRule = pick("USER", ctx.uid);
  if (userRule === "DENY") {
    enabled = false;
    source = "USER";
  } else if (userRule === "ALLOW_PILOT") {
    enabled = true;
    source = "USER_PILOT";
  } else if (userRule === "ALLOW" && !hardDeniedBy && !schoolDenied) {
    enabled = true;
    source = "USER";
  }

  return { key, enabled, source, locked_by: enabled ? null : (hardDeniedBy || (schoolDenied ? "SCHOOL" : source === "USER" ? "USER" : null)) };
}

export function resolveAllFeatures(context, rules = []) {
  const ruleIndex = new Map();
  for (const r of (rules || [])) {
    if (!r || r.rule_state === "INHERIT") continue;
    const mapKey = String(r.scope_level || "").toUpperCase() + "::" + String(r.scope_id || "").trim() + "::" + String(r.feature_key || "").trim();
    ruleIndex.set(mapKey, String(r.rule_state || "").toUpperCase());
  }
  const details = {};
  const enabledKeys = [];
  for (const def of FEATURE_CATALOG) {
    const res = resolveFeatureState(def, context, ruleIndex);
    details[def.key] = res;
    if (res.enabled) enabledKeys.push(def.key);
  }
  return { effective_features: enabledKeys, details };
}

export async function ensureFeatureAllowed(featureKey, context, evaluateOrLoadRulesFn, sendJson) {
  if (!FEATURE_KEYS.has(featureKey)) {
    sendJson(400, { ok: false, error: "UNKNOWN_FEATURE_KEY", feature_key: featureKey });
    return false;
  }
  const res = await evaluateOrLoadRulesFn(context);
  const resolved = Array.isArray(res) ? resolveAllFeatures(context, res) : res;
  const st = resolved && resolved.details ? resolved.details[featureKey] : null;
  if (!st || !st.enabled) {
    sendJson(403, {
      ok: false,
      error: "FEATURE_DISABLED",
      feature_key: featureKey,
      locked_by: st ? st.locked_by : "POLICY"
    });
    return false;
  }
  return true;
}
