// Nguon chan ly duy nhat cho Danh muc Mon GDPT 2018+ & 5 Ho luat Kiem dinh (v6.2)
export const CURRICULUM_PACK_VERSION = "3.1.0";

export const RULE_FAMILIES = {
  stem: {
    id: "stem",
    label: "1. Khoa học Tự nhiên & Kỹ thuật",
    enable_math_font_repairs: true,
    enable_math_evaporation: true,
    guard_excel_refs: true,
    guard_currency_dollar: false,
    preserve_code_indent: false,
    preserve_poetry_breaks: false
  },
  informatics: {
    id: "informatics",
    label: "2. Tin học",
    enable_math_font_repairs: false,
    enable_math_evaporation: false,
    guard_excel_refs: true,
    guard_currency_dollar: true,
    preserve_code_indent: true,
    preserve_poetry_breaks: false
  },
  foreign_lang: {
    id: "foreign_lang",
    label: "3. Ngoại ngữ",
    enable_math_font_repairs: false,
    enable_math_evaporation: false,
    guard_excel_refs: true,
    guard_currency_dollar: true,
    preserve_code_indent: false,
    preserve_poetry_breaks: false
  },
  social_humanities: {
    id: "social_humanities",
    label: "4. Xã hội & Nhân văn",
    enable_math_font_repairs: false,
    enable_math_evaporation: false,
    guard_excel_refs: true,
    guard_currency_dollar: true,
    preserve_code_indent: false,
    preserve_poetry_breaks: true
  },
  arts_practice: {
    id: "arts_practice",
    label: "5. Năng khiếu & Thực hành",
    enable_math_font_repairs: false,
    enable_math_evaporation: false,
    guard_excel_refs: true,
    guard_currency_dollar: true,
    preserve_code_indent: false,
    preserve_poetry_breaks: true
  }
};

export const DEFAULT_GDPT2018_SUBJECTS = {
  TOAN:       { name: "Toán",                      icon: "📐", family: "stem",              levels: ["TH", "THCS"], type: "single",     tracks: { core: "Toán học" } },
  KHTN:       { name: "Khoa học tự nhiên",         icon: "🧪", family: "stem",              levels: ["THCS"],       type: "integrated", tracks: { vat_li: "Vật lí", hoa_hoc: "Hóa học", sinh_hoc: "Sinh học" } },
  CN:         { name: "Công nghệ",                 icon: "⚙️", family: "stem",              levels: ["TH", "THCS"], type: "single",     tracks: { core: "Công nghệ" } },
  KH:         { name: "Khoa học (Tiểu học)",       icon: "🔬", family: "stem",              levels: ["TH"],         type: "single",     tracks: { core: "Khoa học" } },
  TIN:        { name: "Tin học",                   icon: "💻", family: "informatics",       levels: ["TH", "THCS"], type: "single",     tracks: { core: "Tin học" } },
  ANH:        { name: "Tiếng Anh",                 icon: "🇬🇧", family: "foreign_lang",      levels: ["TH", "THCS"], type: "single",     tracks: { core: "Tiếng Anh" } },
  VAN:        { name: "Ngữ văn",                   icon: "📖", family: "social_humanities", levels: ["THCS"],       type: "single",     tracks: { core: "Ngữ văn" } },
  TIENG_VIET: { name: "Tiếng Việt (Tiểu học)",     icon: "📝", family: "social_humanities", levels: ["TH"],         type: "single",     tracks: { core: "Tiếng Việt" } },
  LSDL:       { name: "Lịch sử và Địa lí",         icon: "🗺️", family: "social_humanities", levels: ["TH", "THCS"], type: "integrated", tracks: { lich_su: "Lịch sử", dia_li: "Địa lí" } },
  GDCD:       { name: "Giáo dục công dân",         icon: "⚖️", family: "social_humanities", levels: ["THCS"],       type: "single",     tracks: { core: "GDCD" } },
  DAO_DUC:    { name: "Đạo đức (Tiểu học)",        icon: "🌱", family: "social_humanities", levels: ["TH"],         type: "single",     tracks: { core: "Đạo đức" } },
  TNXH:       { name: "Tự nhiên và Xã hội",        icon: "🌿", family: "social_humanities", levels: ["TH"],         type: "single",     tracks: { core: "Tự nhiên và Xã hội" } },
  AM_NHAC:    { name: "Âm nhạc",                   icon: "🎵", family: "arts_practice",     levels: ["TH", "THCS"], type: "single",     tracks: { core: "Âm nhạc" } },
  MI_THUAT:   { name: "Mĩ thuật",                  icon: "🎨", family: "arts_practice",     levels: ["TH", "THCS"], type: "single",     tracks: { core: "Mĩ thuật" } },
  GDTC:       { name: "Giáo dục thể chất",         icon: "🏃", family: "arts_practice",     levels: ["TH", "THCS"], type: "single",     tracks: { core: "Giáo dục thể chất" } },
  HDTN:       { name: "HĐTN, hướng nghiệp",        icon: "🧭", family: "arts_practice",     levels: ["TH", "THCS"], type: "single",     tracks: { core: "Hoạt động trải nghiệm" } },
  GDDP:       { name: "Giáo dục địa phương",       icon: "🏛️", family: "arts_practice",     levels: ["THCS"],       type: "single",     tracks: { core: "Giáo dục địa phương" } }
};

export function toSchoolSubjectsConfig(customSubjects = null) {
  const out = {};
  const src = { ...DEFAULT_GDPT2018_SUBJECTS, ...(customSubjects || {}) };
  for (const [code, s] of Object.entries(src)) {
    if (!s || typeof s !== "object") continue;
    out[code] = {
      name: s.name || code,
      type: s.type || (s.tracks && Object.keys(s.tracks).length > 1 ? "integrated" : "single"),
      family: s.family || "stem",
      icon: s.icon || "📘",
      levels: Array.isArray(s.levels) ? s.levels : ["THCS"],
      tracks: s.tracks || { core: s.name || code }
    };
  }
  return out;
}

export function buildSchoolPolicyJson(schoolSubjects = null, baseRulePack = null, meta = {}) {
  const subjects = toSchoolSubjectsConfig(schoolSubjects);
  return {
    policy_schema: "edushield-school-policy-v1",
    curriculum_version: CURRICULUM_PACK_VERSION,
    rule_pack_version: (baseRulePack && baseRulePack.rule_pack_version) || CURRICULUM_PACK_VERSION,
    exported_at: new Date().toISOString(),
    school_name: meta.school_name || "EduShield GDPT 2018+",
    rule_families: (baseRulePack && baseRulePack.rule_families) || RULE_FAMILIES,
    subjects,
    custom_subject_overrides: (baseRulePack && baseRulePack.subject_profiles) || {}
  };
}

export function mergeSchoolPolicyIntoRulePack(baseRulePack, policyJson) {
  const base = JSON.parse(JSON.stringify(baseRulePack || {}));
  if (!policyJson || typeof policyJson !== "object") return base;
  base.rule_families = { ...RULE_FAMILIES, ...(base.rule_families || {}), ...(policyJson.rule_families || {}) };
  base.subject_profiles = { ...(base.subject_profiles || {}) };
  const overrides = policyJson.custom_subject_overrides || {};
  const subjs = policyJson.subjects || {};
  for (const [rawCode, s] of Object.entries(subjs)) {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code || !s) continue;
    const prev = base.subject_profiles[code] || {};
    const ov = overrides[code] || {};
    base.subject_profiles[code] = {
      label: s.name || ov.label || prev.label || code,
      icon: s.icon || ov.icon || prev.icon || "📘",
      family: s.family || ov.family || prev.family || "stem",
      levels: s.levels || ov.levels || prev.levels || ["THCS"],
      extra_math_font_repairs: ov.extra_math_font_repairs || prev.extra_math_font_repairs || [],
      extra_evaporation_rules: ov.extra_evaporation_rules || prev.extra_evaporation_rules || [],
      ...(ov.option_leak_regex || prev.option_leak_regex ? { option_leak_regex: ov.option_leak_regex || prev.option_leak_regex } : {})
    };
  }
  base.policy_synced_school = policyJson.school_name || "";
  base.policy_synced_at = policyJson.exported_at || new Date().toISOString();
  return base;
}