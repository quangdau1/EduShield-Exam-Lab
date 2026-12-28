// EduShield v8.8 — 3-Tier Question Bank Engine (Personal -> Subject-Group 100% Consensus -> School Auto-Sync)
import crypto from "node:crypto";

export function normCode(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

export function makeSubjectGroupKey(subjectCode, subSubject = "") {
  const raw = String(subjectCode || "").trim().toUpperCase();
  if (raw.includes(":")) {
    const [s, t] = raw.split(":").map(normCode);
    return t && t !== "CORE" && t !== "ALL" ? `${s}:${t}` : s;
  }
  const s = normCode(raw);
  const t = normCode(subSubject);
  if (!s) return "";
  if (t && t !== "CORE" && t !== "ALL") return `${s}:${t}`;
  return s;
}

export function isSchoolExamAdmin(ctx) {
  const sc = Array.isArray(ctx?.scopes) ? ctx.scopes : [];
  return sc.includes("school_admin") || sc.includes("exam_board");
}

export function getUserSubjectGroups(ctx) {
  const set = new Set();
  if (Array.isArray(ctx?.subject_groups)) {
    for (const g of ctx.subject_groups) {
      const k = makeSubjectGroupKey(g);
      if (k) set.add(k);
    }
  }
  const sc = Array.isArray(ctx?.scopes) ? ctx.scopes : [];
  for (const s of sc) {
    if (s && typeof s === "object" && s.type === "subject_group" && s.target) {
      const k = makeSubjectGroupKey(s.target);
      if (k) set.add(k);
    }
  }
  // Fallback cho JWT cu chua co subject_group
  if (set.size === 0) {
    for (const s of sc) {
      if (s && typeof s === "object" && (s.type === "subject" || s.type === "dept") && s.target) {
        const k = makeSubjectGroupKey(s.target);
        if (k) set.add(k);
      }
    }
  }
  return [...set].sort();
}

export function getUserTeachingScopes(ctx) {
  const set = new Set();
  if (Array.isArray(ctx?.teaching_scopes)) {
    for (const ts of ctx.teaching_scopes) {
      const cleaned = String(ts || "").trim().toUpperCase().replace(/[^A-Z0-9_:]/g, "");
      if (cleaned) set.add(cleaned);
    }
  }
  const sc = Array.isArray(ctx?.scopes) ? ctx.scopes : [];
  for (const s of sc) {
    if (s && typeof s === "object" && s.type === "teaching_scope" && s.target) {
      const cleaned = String(s.target).trim().toUpperCase().replace(/[^A-Z0-9_:]/g, "");
      if (cleaned) set.add(cleaned);
    }
  }
  return [...set].sort();
}

export function canTeacherAccessTier3Scope(ctx, subjectGroup, grade) {
  const sg = makeSubjectGroupKey(subjectGroup);
  const gr = Number(grade);
  if (!sg || !Number.isFinite(gr)) return false;
  const scopes = getUserTeachingScopes(ctx);
  return scopes.includes(`${sg}:${gr}`);
}

export function normalizeTextForContentHash(raw) {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function computeQuestionContentHash({ q_type = "mc", stem_html = "", options_json = null, answer_payload = {} } = {}) {
  const normStem = normalizeTextForContentHash(stem_html);
  const qt = String(q_type || "mc").trim().toLowerCase();
  let normOpts = [];
  if (Array.isArray(options_json)) {
    normOpts = options_json.map(o => {
      if (typeof o === "string") return normalizeTextForContentHash(o);
      if (o && typeof o === "object") return normalizeTextForContentHash(o.html || o.text || o.label || "");
      return "";
    });
  }
  const ap = answer_payload && typeof answer_payload === "object" ? answer_payload : {};
  const payload = JSON.stringify({
    t: qt,
    s: normStem,
    o: normOpts,
    a: {
      ci: ap.correct_index ?? null,
      tf: Array.isArray(ap.tf_answers) ? ap.tf_answers.map(Boolean) : null,
      sa: ap.short_answer != null ? normalizeTextForContentHash(ap.short_answer) : null
    }
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export async function isTreeAdminForSubjectGroup(store, ctx, subjectGroup) {
  if (isSchoolExamAdmin(ctx)) return true;
  const sg = makeSubjectGroupKey(subjectGroup);
  if (!sg) return false;
  const sc = Array.isArray(ctx?.scopes) ? ctx.scopes : [];
  const hasDeptLeadScope = sc.includes("dept_lead") || sc.includes("dept_head") || sc.some(s => s && typeof s === "object" && (s.type === "dept_lead" || s.type === "dept_head"));
  if (hasDeptLeadScope && getUserSubjectGroups(ctx).includes(sg)) return true;
  const rows = await store.listSubjectGroupMembers(ctx, { subject_group: sg, user_uid: ctx.uid, active_only: true });
  return rows.some(r => String(r.role_in_group || "").toLowerCase() === "lead");
}

export async function isMemberOfSubjectGroup(store, ctx, subjectGroup) {
  const sg = makeSubjectGroupKey(subjectGroup);
  if (!sg) return false;
  if (getUserSubjectGroups(ctx).includes(sg)) return true;
  const rows = await store.listSubjectGroupMembers(ctx, { subject_group: sg, user_uid: ctx.uid, active_only: true });
  return rows.length > 0;
}

export async function evaluateGroupConsensus(store, ctx, state) {
  const sg = makeSubjectGroupKey(state.subject_group);
  const activeMembers = await store.listSubjectGroupMembers(ctx, { subject_group: sg, active_only: true });
  // Chi tinh thanh vien dang active; neu nhom chua khai bao danh sach thi mac dinh gom tac gia (1/1)
  const requiredUids = activeMembers.length
    ? [...new Set(activeMembers.map(m => String(m.user_uid)))]
    : [String(state.author_uid)];
  const currentRev = Number(state.current_rev || 1);
  const approvedSet = new Set(
    (state.approvals || [])
      .filter(a => Number(a.rev || 1) === currentRev)
      .map(a => String(a.uid))
  );
  const missingUids = requiredUids.filter(uid => !approvedSet.has(uid));
  const consensusReached = requiredUids.length > 0 && missingUids.length === 0;
  return {
    required_uids: requiredUids,
    required_count: requiredUids.length,
    approved_count: requiredUids.length - missingUids.length,
    missing_uids: missingUids,
    consensus_reached: consensusReached
  };
}

export function formatTierQuestionBundle(state, bundle, opts = {}) {
  const meta = bundle?.meta || {};
  const content = bundle?.content || {};
  const keys = bundle?.keys || {};
  const includeBody = opts.includeBody !== false;
  const base = {
    question_id: state.question_id,
    author_uid: state.author_uid,
    subject_group: state.subject_group,
    subject_code: meta.subject_code || state.subject_group.split(":")[0],
    sub_subject: meta.sub_subject || (state.subject_group.includes(":") ? state.subject_group.split(":")[1] : null),
    grade: Number(state.grade ?? meta.grade ?? 8),
    tier: state.tier,
    school_published: Boolean(state.school_published),
    current_rev: Number(state.current_rev || meta.verified_rev || 1),
    q_type: meta.q_type || "mc",
    taxonomy_tags: meta.taxonomy_tags || { bloom: "NB" },
    folder_path: meta.folder_path || ["Chung"],
    variant_group_id: meta.variant_group_id || null,
    estimated_sec: Number(meta.estimated_sec || 90),
    precheck_sha256: meta.precheck_sha256 || "",
    content_hash: state.content_hash || "",
    approvals: state.approvals || [],
    error_reports: state.error_reports || [],
    consensus: opts.consensus || null,
    can_edit: Boolean(opts.canEdit),
    can_delete: Boolean(opts.canDelete),
    updated_at: state.updated_at
  };
  if (includeBody) {
    base.stem_html = content.stem_html || "";
    base.options_json = content.options_json || null;
    base.asset_hashes = content.asset_hashes || [];
    base.essay_input_modes = content.essay_input_modes || [];
    base.autofix_log = content.autofix_log || [];
    base.answer_payload = keys.answer_payload || {};
    base.structured_rubric = keys.structured_rubric || null;
    base.hdg_html = keys.hdg_html || "";
  }
  return base;
}

export function buildUsageExclusionSet(usages = [], { excludeExamKind = "", excludeClassId = "" } = {}) {
  const excluded = new Set();
  for (const u of (usages || [])) {
    if (excludeExamKind && u.exam_kind === excludeExamKind) excluded.add(String(u.question_id));
    if (excludeClassId && u.class_id && String(u.class_id).toUpperCase() === String(excludeClassId).toUpperCase()) {
      excluded.add(String(u.question_id));
    }
  }
  return excluded;
}

export function createErrorReportEntry(ctx, reason, rev) {
  return {
    report_id: "ERR-" + crypto.randomUUID().slice(0, 10).toUpperCase(),
    uid: String(ctx.uid || ""),
    name: String(ctx.name || ctx.email || ctx.uid || ""),
    reason: String(reason || "").trim(),
    rev: Number(rev || 1),
    created_at: new Date().toISOString(),
    resolved: false
  };
}
