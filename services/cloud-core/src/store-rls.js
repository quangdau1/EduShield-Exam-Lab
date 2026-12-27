import { buildUpsertSql } from "./schema-registry.js";
import crypto from "node:crypto";
import { sha256Hex, canonicalJson } from "./crypto.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(v) { return UUID_RE.test(String(v || "").trim()); }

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

  getInternalQuestionBundlesBatch(ctx, questionIds = []) {
    const out = {};
    for (const qid of [...new Set((questionIds || []).filter(Boolean))]) {
      const b = this.getInternalQuestionBundle(ctx, qid);
      if (b) out[qid] = b;
    }
    return out;
  }

  listSessionsBySbd(ctx, vaultId, studentSbd) {
    const school_id = this._requireSchool(ctx);
    const target = String(studentSbd || "").trim().toUpperCase();
    return [...this.sessions.values()]
      .filter(s => s.school_id === school_id && s.vault_id === vaultId && String(s.student_sbd || "").trim().toUpperCase() === target)
      .map(s => this._clone(s));
  }

  ensureTenant(schoolId) { return String(schoolId || ""); }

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

  _iterMapValues(mapObj, school_id = "") {
    if (!mapObj || typeof mapObj.entries !== "function") return [];
    const out = [];
    for (const [k, v] of mapObj.entries()) {
      if (v instanceof Map) {
        if (school_id && k !== school_id) continue;
        for (const item of v.values()) {
          if (item && typeof item === "object") out.push(item.school_id ? item : { ...item, school_id: k });
        }
      } else if (v && typeof v === "object") {
        const keyStr = String(k || "");
        const inferredSchool = v.school_id || (keyStr.includes(":") ? keyStr.split(":")[0] : "");
        if (!school_id || inferredSchool === school_id) {
          out.push(v.school_id ? v : { ...v, school_id: inferredSchool });
        }
      }
    }
    return out;
  }

  listVaults(ctx) {
    const school_id = this._requireSchool(ctx);
    return this._iterMapValues(this.vaults, school_id).map(v => this._clone(v));
  }

  findVaultByRoomCode(ctx, code) {
    const school_id = this._requireSchool(ctx);
    const target = String(code || "").trim().toUpperCase();
    const all = this._iterMapValues(this.vaults, school_id);
    for (const v of all) {
      const rc = String(v.room_code || (v.seal_manifest && v.seal_manifest.room_code) || "").trim().toUpperCase();
      if (rc && rc === target) return this._clone(v);
    }
    return null;
  }

  findSessionForPinTransfer({ school_id, vault_id, room_code, student_sbd }) {
    const sbd = String(student_sbd || "").trim().toUpperCase();
    const rcTarget = String(room_code || "").trim().toUpperCase();
    const allSess = this._iterMapValues(this.sessions, school_id || "");
    for (const sess of allSess) {
      if (String(sess.student_sbd || "").trim().toUpperCase() !== sbd) continue;
      if (sess.status !== "ACTIVE" && sess.status !== "IN_PROGRESS") continue;
      if (vault_id && sess.vault_id === vault_id) return this._clone(sess);
      if (rcTarget) {
        const allV = this._iterMapValues(this.vaults, sess.school_id || school_id || "");
        const v = allV.find(x => x.vault_id === sess.vault_id);
        const vRc = String((v && (v.room_code || (v.seal_manifest && v.seal_manifest.room_code))) || "").trim().toUpperCase();
        if (vRc && vRc === rcTarget) return this._clone(sess);
      }
      if (!vault_id && !rcTarget) return this._clone(sess);
    }
    return null;
  }

  findVaultByRoomCodeGlobal(code, schoolId = "") {
    const target = String(code || "").trim().toUpperCase();
    const all = this._iterMapValues(this.vaults, schoolId || "");
    for (const v of all) {
      const rc = String(v.room_code || (v.seal_manifest && v.seal_manifest.room_code) || "").trim().toUpperCase();
      if (rc && rc === target) return this._clone(v);
    }
    return null;
  }

  deleteDrillVaults(ctx) {
    const school_id = this._requireSchool(ctx);
    const drillIds = new Set();
    for (const [k, v] of [...this.vaults.entries()]) {
      if (v && v.school_id === school_id && (v.is_drill === true || (v.seal_manifest && v.seal_manifest.is_drill === true))) {
        drillIds.add(k);
        this.vaults.delete(k);
      }
    }
    if (drillIds.size > 0) {
      for (const [k, v] of [...this.sessions.entries()]) if (v && v.school_id === school_id && drillIds.has(v.vault_id)) this.sessions.delete(k);
      for (const [k, v] of [...this.submissions.entries()]) if (v && v.school_id === school_id && drillIds.has(v.vault_id)) this.submissions.delete(k);
      for (const [k, v] of [...this.essayAnswers.entries()]) if (v && v.school_id === school_id && drillIds.has(v.vault_id)) this.essayAnswers.delete(k);
      for (const [k, v] of [...this.gradingJobs.entries()]) if (v && v.school_id === school_id && drillIds.has(v.vault_id)) this.gradingJobs.delete(k);
      for (const [k, v] of [...this.scanBatches.entries()]) if (v && v.school_id === school_id && drillIds.has(v.vault_id)) this.scanBatches.delete(k);
      for (const [k] of [...this.gradingAnchors.entries()]) {
        const parts = String(k).split(":");
        if (parts[0] === school_id && drillIds.has(parts[1])) this.gradingAnchors.delete(k);
      }
    }
    return drillIds.size;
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

  listSessions(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const sess of this.sessions.values()) {
      if (sess.school_id !== school_id) continue;
      if (filters.vault_id && sess.vault_id !== filters.vault_id) continue;
      if (filters.status && sess.status !== filters.status) continue;
      out.push(this._clone(sess));
    }
    return out;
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
 * PostgresRlsStore: Thuc thi truc tiep tren PostgreSQL 16 (Cloud SQL / Supabase / Neon / VN Cloud).
 * MOI phuong thuc deu chay qua withTenantTx -> set_config('app.current_school_id', ctx.school_id, true)
 * de PostgreSQL FORCE ROW LEVEL SECURITY cuong che cach ly da truong o tang CSDL.
 */
export class PostgresRlsStore {
  constructor(pgPool) {
    this.pool = pgPool;
    this._ensuredTenants = new Set();
  }

  async ensureTenant(schoolId, label = "") {
    const sid = String(schoolId || "").trim();
    if (!isUuid(sid)) throw Object.assign(new Error("INVALID_SCHOOL_ID_FORMAT"), { status: 400 });
    if (this._ensuredTenants.has(sid)) return sid;
    const client = await this.pool.connect();
    try {
      const shortCode = "SCH-" + sid.slice(-12).toUpperCase();
      await client.query(
        `INSERT INTO tenants (school_id, school_code, school_name, kms_key_alias, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (school_id) DO NOTHING`,
        [sid, shortCode, label || ("EduShield School " + shortCode), "kms-local-" + shortCode]
      );
      this._ensuredTenants.add(sid);
      return sid;
    } finally {
      client.release();
    }
  }

  async withTenantTx(ctx, fn) {
    if (!ctx || !ctx.school_id) throw Object.assign(new Error("Missing RLS tenant context"), { status: 401 });
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_school_id', $1, true)", [String(ctx.school_id)]);
      const res = await fn(client, String(ctx.school_id));
      await client.query("COMMIT");
      return res;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async appendAudit(ctx, action, targetId, detail = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const prevRes = await c.query("SELECT entry_hash FROM audit_logs WHERE school_id = $1 ORDER BY seq_id DESC LIMIT 1", [sid]);
      const prev_hash = prevRes.rows && prevRes.rows[0] ? prevRes.rows[0].entry_hash : "0".repeat(64);
      const created_at = new Date().toISOString();
      const entry_hash = sha256Hex(canonicalJson({ school_id: sid, actor_uid: ctx.uid, action, target_id: targetId || null, detail, prev_hash, created_at }));
      const ins = await c.query(
        "INSERT INTO audit_logs (school_id, actor_uid, action, target_id, detail_json, prev_hash, entry_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
        [sid, ctx.uid, action, targetId || null, JSON.stringify(detail), prev_hash, entry_hash]
      );
      return ins.rows && ins.rows[0];
    });
  }

  async listAuditLogs(ctx, targetId = null) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = targetId
        ? await c.query("SELECT * FROM audit_logs WHERE school_id = $1 AND target_id = $2 ORDER BY seq_id ASC", [sid, targetId])
        : await c.query("SELECT * FROM audit_logs WHERE school_id = $1 ORDER BY seq_id ASC", [sid]);
      return r.rows || [];
    });
  }

  async savePolicy(ctx, rec) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const id = rec.id || crypto.randomUUID();
      const r = await c.query(
        "INSERT INTO policy_bundles (id, school_id, scope_id, policy_type, policy_version, payload_json, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
        [id, sid, rec.scope_id || "school", rec.policy_type, rec.policy_version || "2026.1", JSON.stringify(rec.payload || {}), rec.status || "active", ctx.uid]
      );
      const row = (r.rows && r.rows[0]) || { id, ...rec };
      return { ...row, payload: row.payload_json || rec.payload || {} };
    });
  }

  async getLatestPolicies(ctx, scopeId = "school") {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        "SELECT * FROM policy_bundles WHERE school_id = $1 AND status = 'active' AND (scope_id = 'school' OR scope_id = $2) ORDER BY created_at ASC",
        [sid, scopeId]
      );
      const out = {};
      for (const row of r.rows || []) out[row.policy_type] = { ...row, payload: row.payload_json };
      return out;
    });
  }

  async insertSplitQuestion(ctx, { meta, content, keys }) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const id = meta.id || crypto.randomUUID();
      const rev = Number(meta.verified_rev || 1);
      await c.query(
        `INSERT INTO qbank_meta (id, school_id, scope_id, pool_visibility, grade, subject_code, sub_subject, folder_path, q_type, taxonomy_tags, stimulus_id, variant_group_id, variant_locked, exclusion_group_id, estimated_sec, precheck_sha256, verified_rev, status, approval_mode, author_uid, reviewer_uid)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [id, sid, meta.scope_id || "school", meta.pool_visibility || "exam_restricted", Number(meta.grade || 8), String(meta.subject_code || "TOAN").toUpperCase(), meta.sub_subject || null, meta.folder_path || ["Chung"], meta.q_type || "mc", JSON.stringify(meta.taxonomy_tags || { bloom: "NB" }), meta.stimulus_id || null, meta.variant_group_id || null, Boolean(meta.variant_locked), meta.exclusion_group_id || null, Number(meta.estimated_sec || 90), String(meta.precheck_sha256 || ""), rev, meta.status || "approved", meta.approval_mode || "two_eyes", meta.author_uid || ctx.uid, meta.reviewer_uid || null]
      );
      await c.query(
        "INSERT INTO qbank_content (question_id, rev, school_id, stem_html, options_json, asset_hashes, essay_input_modes, autofix_log) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [id, rev, sid, String(content.stem_html || ""), JSON.stringify(content.options_json || null), content.asset_hashes || [], content.essay_input_modes || [], JSON.stringify(content.autofix_log || [])]
      );
      await c.query(
        "INSERT INTO qbank_keys (question_id, rev, school_id, answer_payload, structured_rubric, hdg_html) VALUES ($1,$2,$3,$4,$5,$6)",
        [id, rev, sid, JSON.stringify(keys.answer_payload || {}), keys.structured_rubric ? JSON.stringify(keys.structured_rubric) : null, String(keys.hdg_html || "")]
      );
      return { id, school_id: sid, ...meta, verified_rev: rev };
    });
  }

  async listQbankMeta(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      const add = (expr, val) => { args.push(val); where.push(expr.replace("?", "$" + args.length)); };
      if (filters.grade) add("grade = ?", Number(filters.grade));
      if (filters.subject_code) add("subject_code = ?", String(filters.subject_code).toUpperCase());
      if (filters.pool_visibility) add("pool_visibility = ?", filters.pool_visibility);
      if (filters.status) add("status = ?", filters.status);
      if (filters.only_auto_gradable) where.push("q_type IN ('mc','tf','short')");
      const sql = "SELECT * FROM qbank_meta" + (where.length ? (" WHERE " + where.join(" AND ")) : "") + " ORDER BY created_at ASC";
      const r = await c.query(sql, args);
      return r.rows || [];
    });
  }

  async getInternalQuestionBundle(ctx, questionId) {
    if (!isUuid(questionId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const mRes = await c.query("SELECT * FROM qbank_meta WHERE school_id = $1 AND id = $2", [sid, questionId]);
      const meta = mRes.rows && mRes.rows[0];
      if (!meta) return null;
      const cRes = await c.query("SELECT * FROM qbank_content WHERE school_id = $1 AND question_id = $2 AND rev = $3", [sid, questionId, meta.verified_rev]);
      const kRes = await c.query("SELECT * FROM qbank_keys WHERE school_id = $1 AND question_id = $2 AND rev = $3", [sid, questionId, meta.verified_rev]);
      return { meta, content: cRes.rows && cRes.rows[0], keys: kRes.rows && kRes.rows[0] };
    });
  }

  async getInternalQuestionBundlesBatch(ctx, questionIds = []) {
    const validIds = [...new Set((questionIds || []).filter(id => isUuid(id)))];
    if (!validIds.length) return {};
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        `SELECT
           to_jsonb(m) AS meta_row,
           to_jsonb(ct) AS content_row,
           to_jsonb(k) AS keys_row
         FROM qbank_meta m
         LEFT JOIN qbank_content ct ON ct.school_id = m.school_id AND ct.question_id = m.id AND ct.rev = m.verified_rev
         LEFT JOIN qbank_keys k ON k.school_id = m.school_id AND k.question_id = m.id AND k.rev = m.verified_rev
         WHERE m.school_id = $1 AND m.id = ANY($2::uuid[])`,
        [sid, validIds]
      );
      const out = {};
      for (const row of (r.rows || [])) {
        if (row.meta_row && row.meta_row.id) {
          out[row.meta_row.id] = {
            meta: row.meta_row,
            content: row.content_row || null,
            keys: row.keys_row || null
          };
        }
      }
      return out;
    });
  }

  async updateQuestionAnalytics(ctx, questionId, empiricalP, empiricalD) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("UPDATE qbank_meta SET empirical_p = $3, empirical_d = $4 WHERE school_id = $1 AND id = $2 RETURNING *", [sid, questionId, empiricalP, empiricalD]);
      return (r.rows && r.rows[0]) || null;
    });
  }

  async updateVariantLock(ctx, questionIds, variantGroupId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("UPDATE qbank_meta SET variant_group_id = $3, variant_locked = TRUE WHERE school_id = $1 AND id = ANY($2::uuid[]) RETURNING id", [sid, questionIds, variantGroupId || null]);
      return (r.rows || []).map(x => x.id);
    });
  }

  async saveVault(ctx, vault) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const sm = vault.seal_manifest || {};
      const manifestToSave = {
        ...sm,
        require_roster: Boolean(vault.require_roster ?? sm.require_roster),
        authorized_reviewer_uid: vault.authorized_reviewer_uid !== undefined ? vault.authorized_reviewer_uid : (sm.authorized_reviewer_uid ?? null),
        queue_policy: vault.queue_policy !== undefined ? vault.queue_policy : (sm.queue_policy || null),
        break_glass_approvals: Array.isArray(vault.break_glass_approvals)
          ? vault.break_glass_approvals
          : (Array.isArray(sm.break_glass_approvals) ? sm.break_glass_approvals : [])
      };
      await c.query(
        buildUpsertSql("exam_vaults"),
        [vault.vault_id, sid, vault.academic_year_id, vault.scope_id, vault.visibility_mode, JSON.stringify(manifestToSave), JSON.stringify(vault.policy_snapshot), JSON.stringify(vault.shift_packs), vault.reserve_pack ? JSON.stringify(vault.reserve_pack) : null, vault.created_by || ctx.uid]
      );
      const rc = String(vault.room_code || manifestToSave.room_code || "").trim().toUpperCase();
      if (rc) {
        await c.query(
          buildUpsertSql("room_code_directory"),
          [rc, sid, vault.vault_id]
        );
      }
      return { ...vault, seal_manifest: manifestToSave, school_id: sid };
    });
  }

  _hydratePgVault(row) {
    if (!row) return null;
    const sm = row.seal_manifest || {};
    return {
      ...row,
      room_code: sm.room_code,
      visual_seal: sm.visual_seal,
      title: sm.title || row.vault_id,
      duration_min: sm.duration_min || 45,
      auto_stream_grading: Boolean(sm.auto_stream_grading),
      is_drill: Boolean(sm.is_drill),
      require_roster: Boolean(sm.require_roster),
      authorized_reviewer_uid: sm.authorized_reviewer_uid || null,
      queue_policy: sm.queue_policy || null,
      shift_packs: row.shift_packs_json,
      reserve_pack: row.reserve_pack_json,
      break_glass_approvals: Array.isArray(row.break_glass_approvals)
        ? row.break_glass_approvals
        : (Array.isArray(sm.break_glass_approvals) ? sm.break_glass_approvals : [])
    };
  }

  async listVaults(ctx) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM exam_vaults WHERE school_id = $1 ORDER BY created_at DESC", [sid]);
      return (r.rows || []).map(row => this._hydratePgVault(row));
    });
  }

  async findVaultByRoomCode(ctx, code) {
    const target = String(code || "").trim().toUpperCase();
    if (!target) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM exam_vaults WHERE school_id = $1 AND UPPER(seal_manifest->>'room_code') = $2 ORDER BY created_at DESC LIMIT 1", [sid, target]);
      return this._hydratePgVault(r.rows && r.rows[0]);
    });
  }

  async findSessionForPinTransfer({ school_id, vault_id, room_code, student_sbd }) {
    if (!school_id) return null;
    const ctx = { school_id, uid: "system_pin_lookup" };
    let vid = vault_id || "";
    if (!vid && room_code) {
      const v = await this.findVaultByRoomCode(ctx, room_code);
      if (v) vid = v.vault_id;
    }
    const list = await this.listSessions(ctx, { vault_id: vid || undefined, status: "ACTIVE" });
    const sbd = String(student_sbd || "").trim().toUpperCase();
    return list.find(x => String(x.student_sbd || "").trim().toUpperCase() === sbd) || null;
  }

  async findVaultByRoomCodeGlobal(code, schoolId = "") {
    const target = String(code || "").trim().toUpperCase();
    if (!target) return null;
    let sid = String(schoolId || "").trim();
    let vid = "";
    if (this.pool && typeof this.pool.connect === "function") {
      const client = await this.pool.connect();
      try {
        const r = await client.query("SELECT school_id, vault_id FROM room_code_directory WHERE room_code = $1 LIMIT 1", [target]);
        if (r && r.rows && r.rows[0]) {
          const dirSid = String(r.rows[0].school_id || "");
          if (!sid || sid === dirSid) {
            sid = dirSid;
            vid = String(r.rows[0].vault_id || "");
          }
        }
      } finally {
        client.release();
      }
    }
    if (!sid) return null;
    if (vid && isUuid(vid)) {
      const v = await this.getVault({ school_id: sid, uid: "system_room_join" }, vid);
      if (v) return v;
    }
    return this.findVaultByRoomCode({ school_id: sid, uid: "system_room_join" }, target);
  }

  async deleteDrillVaults(ctx) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const vRes = await c.query("SELECT vault_id FROM exam_vaults WHERE school_id = $1 AND (seal_manifest->>'is_drill') = 'true'", [sid]);
      const ids = (vRes.rows || []).map(r => r.vault_id);
      if (!ids.length) return 0;
      await c.query("DELETE FROM essay_grading_jobs WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM grading_anchors WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM scan_batches WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM essay_answers WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM relay_sync_batches WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM submissions WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM exam_sessions WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      await c.query("DELETE FROM room_code_directory WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      const r = await c.query("DELETE FROM exam_vaults WHERE school_id = $1 AND vault_id = ANY($2::uuid[])", [sid, ids]);
      return Number(r.rowCount || 0);
    });
  }

  async getVault(ctx, vaultId) {
    if (!isUuid(vaultId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM exam_vaults WHERE school_id = $1 AND vault_id = $2", [sid, vaultId]);
      return this._hydratePgVault(r.rows && r.rows[0]);
    });
  }

  async saveCampaign(ctx, camp) {
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query(
        `INSERT INTO homeroom_campaigns (campaign_id, school_id, academic_year_id, class_id, homeroom_uid, title, slots_json)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (campaign_id) DO UPDATE SET slots_json = EXCLUDED.slots_json`,
        [camp.campaign_id, sid, camp.academic_year_id, camp.class_id, camp.homeroom_uid, camp.title, JSON.stringify(camp.slots || [])]
      );
      return { ...camp, school_id: sid };
    });
  }

  async getCampaign(ctx, campaignId) {
    if (!isUuid(campaignId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM homeroom_campaigns WHERE school_id = $1 AND campaign_id = $2", [sid, campaignId]);
      const row = r.rows && r.rows[0];
      return row ? { ...row, slots: row.slots_json || [] } : null;
    });
  }

  _hydratePgSession(row) {
    if (!row) return null;
    const rawPin = row.transfer_pin_hash || null;
    let transfer_pin_hash = rawPin;
    let transfer_pin_attempts = Number(row.transfer_pin_attempts || 0);
    if (typeof rawPin === "string" && rawPin.includes(":")) {
      const [h, cnt] = rawPin.split(":");
      transfer_pin_hash = h || null;
      transfer_pin_attempts = Number(cnt || 0);
    }
    return {
      ...row,
      transfer_pin_hash,
      transfer_pin_attempts,
      draft_answers: row.draft_answers_json || {},
      draft_essay_answers: row.draft_essay_answers_json || {},
      server_deadline_ms: row.server_deadline_ms ? Number(row.server_deadline_ms) : null,
      answered_count: Number(row.answered_count || 0)
    };
  }

  async saveSession(ctx, sess) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const baseHash = sess.transfer_pin_hash ? String(sess.transfer_pin_hash).split(":")[0] : null;
      const attempts = Number(sess.transfer_pin_attempts || 0);
      const encodedPinHash = baseHash ? (attempts > 0 ? `${baseHash}:${attempts}` : baseHash) : null;
      await c.query(
        buildUpsertSql("exam_sessions"),
        [
          sess.session_id, sid, sess.vault_id, sess.shift_no, sess.exam_code, sess.student_sbd, sess.class_id,
          sess.active_lease_id, sess.watermark_code, sess.phach_id || null,
          Number(sess.extra_time_sec || 0), sess.server_deadline_ms ? Number(sess.server_deadline_ms) : null,
          sess.last_heartbeat_at ? new Date(sess.last_heartbeat_at) : new Date(), Number(sess.answered_count || 0),
          JSON.stringify(sess.draft_answers || {}), JSON.stringify(sess.draft_essay_answers || {}),
          encodedPinHash, sess.transfer_pin_exp ? new Date(sess.transfer_pin_exp) : null,
          sess.status, sess.submitted_at || null
        ]
      );
      return { ...sess, transfer_pin_hash: baseHash, transfer_pin_attempts: attempts, school_id: sid };
    });
  }

  async listSessions(ctx, filters = {}) {
    if (filters.vault_id && !isUuid(filters.vault_id)) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"]; const args = [sid];
      if (filters.vault_id) { args.push(filters.vault_id); where.push("vault_id = $" + args.length); }
      if (filters.status) { args.push(filters.status); where.push("status = $" + args.length); }
      const r = await c.query("SELECT * FROM exam_sessions" + (where.length ? (" WHERE " + where.join(" AND ")) : "") + " ORDER BY started_at DESC", args);
      return (r.rows || []).map(row => this._hydratePgSession(row));
    });
  }

  async listSessionsBySbd(ctx, vaultId, studentSbd) {
    if (!isUuid(vaultId)) return [];
    const target = String(studentSbd || "").trim().toUpperCase();
    if (!target) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        "SELECT * FROM exam_sessions WHERE school_id = $1 AND vault_id = $2 AND UPPER(TRIM(student_sbd)) = $3",
        [sid, vaultId, target]
      );
      return (r.rows || []).map(row => this._hydratePgSession(row));
    });
  }

  async getSession(ctx, sessionId) {
    if (!isUuid(sessionId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM exam_sessions WHERE school_id = $1 AND session_id = $2", [sid, sessionId]);
      const row = r.rows && r.rows[0];
      return this._hydratePgSession(row);
    });
  }

  async saveSubmission(ctx, sub) {
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query("SAVEPOINT sp_save_sub");
      try {
        await c.query(
          buildUpsertSql("submissions"),
          [sub.submission_id, sid, sub.session_id, sub.vault_id, sub.student_sbd, sub.class_id, sub.phach_id, sub.objective_score, sub.essay_score, sub.total_score, sub.grading_state, Boolean(sub.late_submission), JSON.stringify(sub.breakdown || [])]
        );
        await c.query("RELEASE SAVEPOINT sp_save_sub");
        return { ...sub, school_id: sid };
      } catch (e) {
        if (e && e.code === "23505") {
          await c.query("ROLLBACK TO SAVEPOINT sp_save_sub");
          const existing = await c.query("SELECT * FROM submissions WHERE school_id = $1 AND session_id = $2 LIMIT 1", [sid, sub.session_id]);
          if (existing.rows && existing.rows[0]) return this._hydratePgSubmission(existing.rows[0]);
        }
        throw e;
      }
    });
  }

  async saveRoster(ctx, classId, students) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const list = Array.isArray(students) ? students : [];
      await c.query(
        buildUpsertSql("class_rosters"),
        [sid, String(classId || "").trim(), JSON.stringify(list)]
      );
      return list;
    });
  }

  async getRoster(ctx, classId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT students_json FROM class_rosters WHERE school_id = $1 AND class_id = $2 LIMIT 1", [sid, String(classId || "").trim()]);
      return (r.rows && r.rows[0] && Array.isArray(r.rows[0].students_json)) ? r.rows[0].students_json : [];
    });
  }

  _hydratePgSubmission(row) {
    if (!row) return null;
    return {
      ...row,
      objective_score: row.objective_score != null ? Number(row.objective_score) : 0,
      essay_score: row.essay_score != null ? Number(row.essay_score) : null,
      total_score: row.total_score != null ? Number(row.total_score) : 0,
      late_submission: Boolean(row.late_submission),
      breakdown: row.breakdown_json || []
    };
  }

  async getSubmissionByPhach(ctx, phachId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM submissions WHERE school_id = $1 AND phach_id = $2 LIMIT 1", [sid, phachId]);
      return this._hydratePgSubmission(r.rows && r.rows[0]);
    });
  }

  async listSubmissions(ctx, filters = {}) {
    if (filters.vault_id && !isUuid(filters.vault_id)) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"]; const args = [sid];
      if (filters.vault_id) { args.push(filters.vault_id); where.push("vault_id = $" + args.length); }
      if (filters.class_id) { args.push(filters.class_id); where.push("class_id = $" + args.length); }
      const r = await c.query("SELECT * FROM submissions" + (where.length ? (" WHERE " + where.join(" AND ")) : ""), args);
      return (r.rows || []).map(row => this._hydratePgSubmission(row));
    });
  }

  async saveEssayAnswer(ctx, rec) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const ca = rec.composite_answer || {};
      await c.query(
        `INSERT INTO essay_answers (school_id, vault_id, submission_id, phach_id, question_id, typed_content_json, direct_photos_json, scanned_pages_json, grace_synced)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (school_id, phach_id, question_id) DO UPDATE SET typed_content_json = EXCLUDED.typed_content_json, direct_photos_json = EXCLUDED.direct_photos_json, scanned_pages_json = EXCLUDED.scanned_pages_json, grace_synced = EXCLUDED.grace_synced, updated_at = now()`,
        [sid, rec.vault_id, rec.submission_id || null, rec.phach_id, rec.question_id, ca.typed_content ? JSON.stringify(ca.typed_content) : null, JSON.stringify(ca.direct_photos || []), JSON.stringify(ca.scanned_pages || []), Boolean(rec.grace_synced)]
      );
      return { ...rec, school_id: sid };
    });
  }

  async getEssayAnswer(ctx, phachId, questionId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM essay_answers WHERE school_id = $1 AND phach_id = $2 AND question_id = $3", [sid, phachId, questionId]);
      const row = r.rows && r.rows[0];
      if (!row) return null;
      return { ...row, composite_answer: { typed_content: row.typed_content_json, direct_photos: row.direct_photos_json || [], scanned_pages: row.scanned_pages_json || [] } };
    });
  }

  async listEssayAnswersByVault(ctx, vaultId) {
    if (!isUuid(vaultId)) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM essay_answers WHERE school_id = $1 AND vault_id = $2", [sid, vaultId]);
      return (r.rows || []).map(row => ({ ...row, composite_answer: { typed_content: row.typed_content_json, direct_photos: row.direct_photos_json || [], scanned_pages: row.scanned_pages_json || [] } }));
    });
  }

  async saveScanBatch(ctx, batch) {
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query(
        "INSERT INTO scan_batches (batch_id, school_id, vault_id, shift_no, total_pages, stitched_phachs, auto_rotated_pages, exceptions_json, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [batch.batch_id, sid, batch.vault_id, batch.shift_no, batch.total_pages, batch.stitched_phachs, batch.auto_rotated_pages, JSON.stringify(batch.exceptions || {}), batch.uploaded_by || ctx.uid]
      );
      return { ...batch, school_id: sid };
    });
  }

  async saveGradingAnchors(ctx, vaultId, questionId, anchors) {
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query("DELETE FROM grading_anchors WHERE school_id = $1 AND vault_id = $2 AND question_id = $3", [sid, vaultId, questionId]);
      for (const a of anchors) {
        await c.query(
          "INSERT INTO grading_anchors (school_id, vault_id, question_id, sample_answer_text, teacher_score, max_score, teacher_note, calibrated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [sid, vaultId, questionId, a.sample_answer_text, a.teacher_score, a.max_score, a.teacher_note || null, ctx.uid]
        );
      }
      return anchors;
    });
  }

  async getGradingAnchors(ctx, vaultId, questionId) {
    if (!isUuid(vaultId)) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM grading_anchors WHERE school_id = $1 AND vault_id = $2 AND question_id = $3 ORDER BY created_at ASC", [sid, vaultId, questionId]);
      return r.rows || [];
    });
  }

  async saveGradingJob(ctx, job) {
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query(
        `INSERT INTO essay_grading_jobs (school_id, vault_id, phach_id, question_id, tier_used, route_state, priority_rank, prompt_injection, confidence, ai_score, final_score, evaluation_json, reviewed_by, reviewed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (school_id, phach_id, question_id) DO UPDATE SET route_state = EXCLUDED.route_state, priority_rank = EXCLUDED.priority_rank, confidence = EXCLUDED.confidence, ai_score = EXCLUDED.ai_score, final_score = EXCLUDED.final_score, evaluation_json = EXCLUDED.evaluation_json, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, updated_at = now()`,
        [sid, job.vault_id, job.phach_id, job.question_id, job.tier_used, job.route_state, job.priority_rank, Boolean(job.prompt_injection), Number(job.confidence || 0), job.ai_score, job.final_score, JSON.stringify(job.evaluation || {}), job.reviewed_by || null, job.reviewed_at || null]
      );
      return { ...job, school_id: sid };
    });
  }

  _hydratePgGradingJob(row) {
    if (!row) return null;
    return {
      ...row,
      confidence: row.confidence != null ? Number(row.confidence) : 0,
      ai_score: row.ai_score != null ? Number(row.ai_score) : null,
      final_score: row.final_score != null ? Number(row.final_score) : null,
      evaluation: row.evaluation_json || {}
    };
  }

  async getGradingJob(ctx, phachId, questionId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM essay_grading_jobs WHERE school_id = $1 AND phach_id = $2 AND question_id = $3", [sid, phachId, questionId]);
      return this._hydratePgGradingJob(r.rows && r.rows[0]);
    });
  }

  async listGradingJobs(ctx, filters = {}) {
    if (filters.vault_id && !isUuid(filters.vault_id)) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"]; const args = [sid];
      if (filters.vault_id) { args.push(filters.vault_id); where.push("vault_id = $" + args.length); }
      if (filters.phach_id) { args.push(filters.phach_id); where.push("phach_id = $" + args.length); }
      const r = await c.query("SELECT * FROM essay_grading_jobs" + (where.length ? (" WHERE " + where.join(" AND ")) : ""), args);
      return (r.rows || []).map(row => this._hydratePgGradingJob(row));
    });
  }
}
