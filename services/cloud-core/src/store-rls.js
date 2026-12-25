import crypto from "node:crypto";
import { sha256Hex, canonicalJson } from "./crypto.js";

/**
 * MemoryRlsStore: Cuong che dung ngu nghia PostgreSQL RLS + Split-Node (qbank_meta/content/keys)
 * + Append-Only Hash-Chained Audit Log de chay & kiem dinh Cong 7 cuc bo (0 phu thuoc ngoai).
 * Khi noi PostgreSQL that: thay bang PostgresRlsStore cung interface ben duoi.
 */
export class MemoryRlsStore {
  constructor() {
    this.policies = [];
    this.qbankMeta = new Map();     // id -> meta row (0 byte content/key)
    this.qbankContent = new Map();  // `${id}:v${rev}` -> content row (0 byte key)
    this.qbankKeys = new Map();     // `${id}:v${rev}` -> key row
    this.vaults = new Map();        // vault_id -> vault row
    this.campaigns = new Map();     // campaign_id -> homeroom campaign
    this.sessions = new Map();      // session_id -> session row
    this.submissions = new Map();   // submission_id -> submission row
    this.rosters = new Map();       // `${school_id}:${class_id}` -> student[]
    this.essayAnswers = new Map();  // `${school_id}:${phach_id}:${question_id}`
    this.scanBatches = new Map();   // batch_id -> scan batch
    this.gradingAnchors = new Map();// `${school_id}:${vault_id}:${question_id}` -> anchors[]
    this.gradingJobs = new Map();   // `${school_id}:${phach_id}:${question_id}` -> job
    this.auditLogs = [];            // append-only frozen entries
  }

  _requireSchool(ctx) {
    if (!ctx || !ctx.school_id) throw Object.assign(new Error("Missing RLS tenant context"), { status: 401 });
    return String(ctx.school_id);
  }

  _clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

  // ---- AUDIT LOG (APPEND-ONLY HASH CHAIN) ----
  appendAudit(ctx, action, targetId, detail = {}) {
    const school_id = this._requireSchool(ctx);
    const schoolLogs = this.auditLogs.filter(x => x.school_id === school_id);
    const prev_hash = schoolLogs.length ? schoolLogs[schoolLogs.length - 1].entry_hash : "0".repeat(64);
    const entryBase = {
      seq_id: this.auditLogs.length + 1,
      school_id,
      actor_uid: ctx.uid,
      action,
      target_id: targetId || null,
      detail,
      prev_hash,
      created_at: new Date().toISOString()
    };
    const entry_hash = sha256Hex(canonicalJson(entryBase));
    const frozen = Object.freeze({ ...entryBase, entry_hash });
    this.auditLogs.push(frozen);
    return frozen;
  }

  listAuditLogs(ctx, targetId = null) {
    const school_id = this._requireSchool(ctx);
    return this.auditLogs
      .filter(x => x.school_id === school_id && (!targetId || x.target_id === targetId))
      .map(x => this._clone(x));
  }

  // ---- POLICIES ----
  savePolicy(ctx, rec) {
    const school_id = this._requireSchool(ctx);
    const row = {
      id: rec.id || crypto.randomUUID(),
      school_id,
      scope_id: rec.scope_id || "school",
      policy_type: rec.policy_type,
      policy_version: rec.policy_version || "2026.1",
      payload: this._clone(rec.payload || {}),
      status: rec.status || "active",
      created_by: ctx.uid,
      created_at: new Date().toISOString()
    };
    this.policies.push(row);
    return this._clone(row);
  }

  getLatestPolicies(ctx, scopeId = "school") {
    const school_id = this._requireSchool(ctx);
    const out = {};
    for (const p of this.policies) {
      if (p.school_id !== school_id || p.status !== "active") continue;
      if (p.scope_id === "school" || p.scope_id === scopeId) {
        out[p.policy_type] = this._clone(p);
      }
    }
    return out;
  }

  // ---- SPLIT-NODE QBANK ----
  insertSplitQuestion(ctx, { meta, content, keys }) {
    const school_id = this._requireSchool(ctx);
    const id = meta.id || crypto.randomUUID();
    const rev = Number(meta.verified_rev || 1);
    const metaRow = {
      id,
      school_id,
      scope_id: meta.scope_id || "school",
      pool_visibility: meta.pool_visibility === "open_practice" ? "open_practice" : "exam_restricted",
      grade: Number(meta.grade || 8),
      subject_code: String(meta.subject_code || "TOAN").toUpperCase(),
      sub_subject: meta.sub_subject || null,
      folder_path: Array.isArray(meta.folder_path) ? meta.folder_path : ["Chung"],
      q_type: String(meta.q_type || "mc").toLowerCase(),
      taxonomy_tags: this._clone(meta.taxonomy_tags || { bloom: "NB" }),
      stimulus_id: meta.stimulus_id || null,
      stimulus_order: Number(meta.stimulus_order || 0),
      variant_group_id: meta.variant_group_id || null,
      variant_locked: Boolean(meta.variant_locked),
      exclusion_group_id: meta.exclusion_group_id || null,
      estimated_sec: Number(meta.estimated_sec || 90),
      empirical_p: meta.empirical_p ?? null,
      empirical_d: meta.empirical_d ?? null,
      precheck_sha256: String(meta.precheck_sha256 || ""),
      stem_hash: meta.stem_hash || null,
      fp_version: Number(meta.fp_version || 2),
      verified_rev: rev,
      status: meta.status || "approved",
      approval_mode: meta.approval_mode || "two_eyes",
      author_uid: meta.author_uid || ctx.uid,
      reviewer_uid: meta.reviewer_uid || null,
      // Chi luu chu ky thong ke nhe phuc vu gop bien the khong chua van ban tho
      sim_sig: meta.sim_sig || null,
      created_at: new Date().toISOString()
    };
    const contentRow = {
      question_id: id,
      rev,
      school_id,
      stem_html: String(content.stem_html || ""),
      options_json: this._clone(content.options_json || null),
      asset_hashes: Array.isArray(content.asset_hashes) ? content.asset_hashes : [],
      essay_input_modes: Array.isArray(content.essay_input_modes) ? content.essay_input_modes : [],
      autofix_log: this._clone(content.autofix_log || [])
    };
    const keyRow = {
      question_id: id,
      rev,
      school_id,
      answer_payload: this._clone(keys.answer_payload || {}),
      structured_rubric: this._clone(keys.structured_rubric || null),
      hdg_html: String(keys.hdg_html || "")
    };
    this.qbankMeta.set(id, metaRow);
    this.qbankContent.set(`${id}:v${rev}`, contentRow);
    this.qbankKeys.set(`${id}:v${rev}`, keyRow);
    return this._clone(metaRow);
  }

  listQbankMeta(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const m of this.qbankMeta.values()) {
      if (m.school_id !== school_id) continue;
      if (filters.grade && m.grade !== Number(filters.grade)) continue;
      if (filters.subject_code && m.subject_code !== String(filters.subject_code).toUpperCase()) continue;
      if (filters.pool_visibility && m.pool_visibility !== filters.pool_visibility) continue;
      if (filters.status && m.status !== filters.status) continue;
      if (filters.only_auto_gradable && !["mc", "tf", "short"].includes(m.q_type)) continue;
      // Loai bo sim_sig noi bo truoc khi tra client, dam bao 0 byte noi dung/dap an
      const { sim_sig, ...safeMeta } = m;
      out.push(this._clone(safeMeta));
    }
    return out;
  }

  getInternalQuestionBundle(ctx, questionId) {
    const school_id = this._requireSchool(ctx);
    const meta = this.qbankMeta.get(questionId);
    if (!meta || meta.school_id !== school_id) return null;
    const content = this.qbankContent.get(`${meta.id}:v${meta.verified_rev}`);
    const keys = this.qbankKeys.get(`${meta.id}:v${meta.verified_rev}`);
    return {
      meta: this._clone(meta),
      content: this._clone(content),
      keys: this._clone(keys)
    };
  }

  updateQuestionAnalytics(ctx, questionId, empiricalP, empiricalD) {
    const school_id = this._requireSchool(ctx);
    const m = this.qbankMeta.get(questionId);
    if (!m || m.school_id !== school_id) return null;
    m.empirical_p = empiricalP;
    m.empirical_d = empiricalD;
    return this._clone(m);
  }

  updateVariantLock(ctx, questionIds, variantGroupId) {
    const school_id = this._requireSchool(ctx);
    const updated = [];
    for (const id of questionIds) {
      const m = this.qbankMeta.get(id);
      if (!m || m.school_id !== school_id) continue;
      m.variant_group_id = variantGroupId || null;
      m.variant_locked = true;
      updated.push(m.id);
    }
    return updated;
  }

  // ---- VAULTS ----
  saveVault(ctx, vault) {
    const school_id = this._requireSchool(ctx);
    const rec = { ...this._clone(vault), school_id };
    this.vaults.set(rec.vault_id, rec);
    return this._clone(rec);
  }

  getVault(ctx, vaultId) {
    const school_id = this._requireSchool(ctx);
    const v = this.vaults.get(vaultId);
    if (!v || v.school_id !== school_id) return null;
    return this._clone(v);
  }

  // ---- HOMEROOM CAMPAIGNS ----
  saveCampaign(ctx, camp) {
    const school_id = this._requireSchool(ctx);
    const rec = { ...this._clone(camp), school_id };
    this.campaigns.set(rec.campaign_id, rec);
    return this._clone(rec);
  }

  getCampaign(ctx, campaignId) {
    const school_id = this._requireSchool(ctx);
    const c = this.campaigns.get(campaignId);
    if (!c || c.school_id !== school_id) return null;
    return this._clone(c);
  }

  // ---- SESSIONS & SUBMISSIONS ----
  saveSession(ctx, sess) {
    const school_id = this._requireSchool(ctx);
    const rec = { ...this._clone(sess), school_id };
    this.sessions.set(rec.session_id, rec);
    return this._clone(rec);
  }

  getSession(ctx, sessionId) {
    const school_id = this._requireSchool(ctx);
    const s = this.sessions.get(sessionId);
    if (!s || s.school_id !== school_id) return null;
    return this._clone(s);
  }

  saveSubmission(ctx, sub) {
    const school_id = this._requireSchool(ctx);
    const rec = { ...this._clone(sub), school_id };
    this.submissions.set(rec.submission_id, rec);
    return this._clone(rec);
  }

  listSubmissions(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const s of this.submissions.values()) {
      if (s.school_id !== school_id) continue;
      if (filters.vault_id && s.vault_id !== filters.vault_id) continue;
      if (filters.class_id && s.class_id !== filters.class_id) continue;
      out.push(this._clone(s));
    }
    return out;
  }

  // ---- ROSTERS ----
  saveRoster(ctx, classId, students) {
    const school_id = this._requireSchool(ctx);
    this.rosters.set(`${school_id}:${classId}`, this._clone(students));
    return students.length;
  }

  getRoster(ctx, classId) {
    const school_id = this._requireSchool(ctx);
    return this._clone(this.rosters.get(`${school_id}:${classId}`) || []);
  }
  getSubmissionByPhach(ctx, phachId) {
    const school_id = this._requireSchool(ctx);
    for (const sub of this.submissions.values()) {
      if (sub.school_id === school_id && sub.phach_id === phachId) return this._clone(sub);
    }
    return null;
  }

  saveEssayAnswer(ctx, rec) {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${rec.phach_id}:${rec.question_id}`;
    const row = { ...this._clone(rec), school_id, updated_at: new Date().toISOString() };
    this.essayAnswers.set(key, row);
    return this._clone(row);
  }

  getEssayAnswer(ctx, phachId, questionId) {
    const school_id = this._requireSchool(ctx);
    return this._clone(this.essayAnswers.get(`${school_id}:${phachId}:${questionId}`) || null);
  }

  listEssayAnswersByVault(ctx, vaultId) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const r of this.essayAnswers.values()) {
      if (r.school_id === school_id && r.vault_id === vaultId) out.push(this._clone(r));
    }
    return out;
  }

  saveScanBatch(ctx, batch) {
    const school_id = this._requireSchool(ctx);
    const rec = { ...this._clone(batch), school_id, created_at: new Date().toISOString() };
    this.scanBatches.set(rec.batch_id, rec);
    return this._clone(rec);
  }

  saveGradingAnchors(ctx, vaultId, questionId, anchors) {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${vaultId}:${questionId}`;
    const rows = anchors.map(a => ({ ...this._clone(a), calibrated_by: ctx.uid, created_at: new Date().toISOString() }));
    this.gradingAnchors.set(key, rows);
    return this._clone(rows);
  }

  getGradingAnchors(ctx, vaultId, questionId) {
    const school_id = this._requireSchool(ctx);
    return this._clone(this.gradingAnchors.get(`${school_id}:${vaultId}:${questionId}`) || []);
  }

  saveGradingJob(ctx, job) {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${job.phach_id}:${job.question_id}`;
    const row = { ...this._clone(job), school_id, updated_at: new Date().toISOString() };
    this.gradingJobs.set(key, row);
    return this._clone(row);
  }

  getGradingJob(ctx, phachId, questionId) {
    const school_id = this._requireSchool(ctx);
    return this._clone(this.gradingJobs.get(`${school_id}:${phachId}:${questionId}`) || null);
  }

  listGradingJobs(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const j of this.gradingJobs.values()) {
      if (j.school_id !== school_id) continue;
      if (filters.vault_id && j.vault_id !== filters.vault_id) continue;
      if (filters.phach_id && j.phach_id !== filters.phach_id) continue;
      out.push(this._clone(j));
    }
    return out;
  }

}

/**
 * PostgresRlsStore: Adapter san sang gan pg.Pool khi noi PostgreSQL that (Cloud SQL / Supabase / Neon / VN Cloud).
 * Luon thiet lap set_config('app.current_school_id', ctx.school_id, true) trong moi transaction.
 */
export class PostgresRlsStore {
  constructor(pgPool) {
    this.pool = pgPool;
  }
  async withTenantTx(ctx, fn) {
    if (!ctx || !ctx.school_id) throw Object.assign(new Error("Missing RLS tenant context"), { status: 401 });
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_school_id', $1, true)", [String(ctx.school_id)]);
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
}