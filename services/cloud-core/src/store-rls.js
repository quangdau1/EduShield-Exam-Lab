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
    this.evidenceLedgers = new Map();     // `${school_id}:${session_id}` -> ledger
    this.behaviorBaselines = new Map();   // `${school_id}:${sbd}:${subject}` -> baseline
    this.verificationCases = new Map();   // `${school_id}:${case_id}` -> case
    this.subjectGroupMembers = new Map(); // `${school_id}:${subject_group}:${user_uid}`
    this.qbankTierStates = new Map();     // `${school_id}:${question_id}`
    this.qbankTreeNodes = new Map();      // `${school_id}:${node_id}`
    this.questionUsageLogs = new Map();   // `${school_id}:${usage_id}`
    this.examRoomPlans = new Map();       // `${school_id}:${plan_id}`
    this.proctorDutyLocks = new Map();    // `${school_id}:${duty_id}`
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

  // ---- v8.7: EVIDENCE LEDGER, BEHAVIOR BASELINES & VERIFICATION CASES ----
  getEvidenceLedger(ctx, sessionId) {
    const school_id = this._requireSchool(ctx);
    return this._clone(this.evidenceLedgers.get(`${school_id}:${sessionId}`) || null);
  }

  upsertEvidenceLedger(ctx, ledger) {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${ledger.session_id}`;
    const prev = this.evidenceLedgers.get(key) || {};
    const rec = {
      ...prev,
      ...ledger,
      school_id,
      last_ev_seq: Number(ledger.last_ev_seq ?? prev.last_ev_seq ?? 0),
      last_ev_head: String(ledger.last_ev_head ?? prev.last_ev_head ?? "GENESIS"),
      expected_hb_nonce: String(ledger.expected_hb_nonce ?? prev.expected_hb_nonce ?? ""),
      hb_missed_nonce_cnt: Number(ledger.hb_missed_nonce_cnt ?? prev.hb_missed_nonce_cnt ?? 0),
      tamper_flag: Boolean(ledger.tamper_flag ?? prev.tamper_flag ?? false),
      honeypot_token: String(ledger.honeypot_token ?? prev.honeypot_token ?? ""),
      honeypot_hit: Boolean(ledger.honeypot_hit ?? prev.honeypot_hit ?? false),
      stale_photo_count: Number(ledger.stale_photo_count ?? prev.stale_photo_count ?? 0),
      violations_count: Number(ledger.violations_count ?? prev.violations_count ?? 0),
      away_total_ms: Number(ledger.away_total_ms ?? prev.away_total_ms ?? 0),
      events_compact: Array.isArray(ledger.events_compact) ? ledger.events_compact : (prev.events_compact || []),
      item_timings: ledger.item_timings || prev.item_timings || {},
      essay_vector: ledger.essay_vector || prev.essay_vector || {},
      risk_summary: ledger.risk_summary || prev.risk_summary || {},
      updated_at: new Date().toISOString()
    };
    this.evidenceLedgers.set(key, this._clone(rec));
    return this._clone(rec);
  }

  listEvidenceByVault(ctx, vaultId) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const row of this.evidenceLedgers.values()) {
      if (row.school_id !== school_id) continue;
      if (vaultId && row.vault_id !== vaultId) continue;
      out.push(this._clone(row));
    }
    return out;
  }

  getStudentBaseline(ctx, studentSbd, subjectCode = "ALL") {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${String(studentSbd || "").trim().toUpperCase()}:${String(subjectCode || "ALL").trim().toUpperCase()}`;
    return this._clone(this.behaviorBaselines.get(key) || null);
  }

  upsertStudentBaseline(ctx, baseline) {
    const school_id = this._requireSchool(ctx);
    const sbdUp = String(baseline.student_sbd || "").trim().toUpperCase();
    const subUp = String(baseline.subject_code || "ALL").trim().toUpperCase();
    const key = `${school_id}:${sbdUp}:${subUp}`;
    const rec = {
      school_id,
      student_sbd: sbdUp,
      subject_code: subUp,
      exams_completed: Number(baseline.exams_completed || 0),
      ewma_sec_nb: Number(baseline.ewma_sec_nb || 0),
      ewma_sec_th: Number(baseline.ewma_sec_th || 0),
      ewma_sec_vd: Number(baseline.ewma_sec_vd || 0),
      ewma_sec_vdc: Number(baseline.ewma_sec_vdc || 0),
      ewma_acc_nb: Number(baseline.ewma_acc_nb || 0),
      ewma_acc_th: Number(baseline.ewma_acc_th || 0),
      ewma_acc_vd: Number(baseline.ewma_acc_vd || 0),
      ewma_acc_vdc: Number(baseline.ewma_acc_vdc || 0),
      ewma_wpm: Number(baseline.ewma_wpm || 0),
      ewma_bs_ratio: Number(baseline.ewma_bs_ratio || 0),
      updated_at: new Date().toISOString()
    };
    this.behaviorBaselines.set(key, this._clone(rec));
    return this._clone(rec);
  }

  listBaselinesBySchool(ctx, subjectCode = "") {
    const school_id = this._requireSchool(ctx);
    const subUp = subjectCode ? String(subjectCode).trim().toUpperCase() : "";
    const out = [];
    for (const row of this.behaviorBaselines.values()) {
      if (row.school_id !== school_id) continue;
      if (subUp && row.subject_code !== subUp) continue;
      out.push(this._clone(row));
    }
    return out;
  }

  upsertVerificationCase(ctx, vCase) {
    const school_id = this._requireSchool(ctx);
    let existingKey = null;
    for (const [k, row] of this.verificationCases.entries()) {
      if (row.school_id === school_id && row.session_id === vCase.session_id) { existingKey = k; break; }
    }
    const prev = existingKey ? this.verificationCases.get(existingKey) : null;
    const caseId = prev ? prev.case_id : (vCase.case_id || ("VC-" + crypto.randomUUID().slice(0, 12).toUpperCase()));
    const rec = {
      school_id,
      case_id: caseId,
      vault_id: vCase.vault_id || (prev && prev.vault_id) || "",
      session_id: vCase.session_id,
      phach_id: vCase.phach_id || (prev && prev.phach_id) || "",
      student_sbd: vCase.student_sbd || (prev && prev.student_sbd) || "",
      status: vCase.status || (prev && prev.status) || "PENDING_VERIFICATION",
      composite_risk: Number(vCase.composite_risk ?? (prev && prev.composite_risk) ?? 0),
      trigger_signals: Array.isArray(vCase.trigger_signals) ? vCase.trigger_signals : ((prev && prev.trigger_signals) || []),
      psychometric: vCase.psychometric || (prev && prev.psychometric) || {},
      defense_note: String(vCase.defense_note ?? (prev && prev.defense_note) ?? ""),
      resolved_by_uid: String(vCase.resolved_by_uid ?? (prev && prev.resolved_by_uid) ?? ""),
      resolved_at: vCase.resolved_at !== undefined ? vCase.resolved_at : ((prev && prev.resolved_at) || null),
      created_at: (prev && prev.created_at) || new Date().toISOString()
    };
    this.verificationCases.set(`${school_id}:${caseId}`, this._clone(rec));
    return this._clone(rec);
  }

  listVerificationCases(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const row of this.verificationCases.values()) {
      if (row.school_id !== school_id) continue;
      if (filters.vault_id && row.vault_id !== filters.vault_id) continue;
      if (filters.status && row.status !== filters.status) continue;
      if (filters.session_id && row.session_id !== filters.session_id) continue;
      out.push(this._clone(row));
    }
    return out.sort((a, b) => Number(b.composite_risk || 0) - Number(a.composite_risk || 0));
  }

  resolveVerificationCase(ctx, caseId, patch = {}) {
    const school_id = this._requireSchool(ctx);
    const key = `${school_id}:${caseId}`;
    const prev = this.verificationCases.get(key);
    if (!prev) return null;
    const rec = {
      ...prev,
      status: patch.status || prev.status,
      defense_note: patch.defense_note !== undefined ? String(patch.defense_note) : prev.defense_note,
      resolved_by_uid: String(patch.resolved_by_uid || ctx.uid || ""),
      resolved_at: new Date().toISOString()
    };
    this.verificationCases.set(key, this._clone(rec));
    return this._clone(rec);
  }

  // ---- v8.8: 3-TIER QBANK + GROUP CONSENSUS + USAGE DEDUP ----
  upsertSubjectGroupMember(ctx, member) {
    const school_id = this._requireSchool(ctx);
    const subject_group = String(member.subject_group || "").trim().toUpperCase();
    const user_uid = String(member.user_uid || "").trim();
    const key = `${school_id}:${subject_group}:${user_uid}`;
    const rec = {
      school_id,
      subject_group,
      user_uid,
      display_name: String(member.display_name || ""),
      role_in_group: member.role_in_group === "lead" ? "lead" : "member",
      is_active: member.is_active !== false,
      updated_at: new Date().toISOString()
    };
    this.subjectGroupMembers.set(key, this._clone(rec));
    return this._clone(rec);
  }

  listSubjectGroupMembers(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const sg = filters.subject_group ? String(filters.subject_group).trim().toUpperCase() : "";
    const out = [];
    for (const row of this.subjectGroupMembers.values()) {
      if (row.school_id !== school_id) continue;
      if (sg && row.subject_group !== sg) continue;
      if (filters.active_only && !row.is_active) continue;
      if (filters.user_uid && row.user_uid !== String(filters.user_uid)) continue;
      out.push(this._clone(row));
    }
    return out.sort((a, b) => a.user_uid.localeCompare(b.user_uid));
  }

  upsertQbankTierState(ctx, state) {
    const school_id = this._requireSchool(ctx);
    const qid = String(state.question_id);
    const key = `${school_id}:${qid}`;
    const prev = this.qbankTierStates.get(key) || {};
    const rec = {
      school_id,
      question_id: qid,
      author_uid: String(state.author_uid || prev.author_uid || ctx.uid || ""),
      subject_group: String(state.subject_group || prev.subject_group || "").trim().toUpperCase(),
      grade: Number(state.grade ?? prev.grade ?? 8),
      tier: String(state.tier || prev.tier || "PERSONAL"),
      school_published: Boolean(state.school_published ?? prev.school_published ?? false),
      current_rev: Number(state.current_rev ?? prev.current_rev ?? 1),
      approvals: this._clone(Array.isArray(state.approvals) ? state.approvals : (prev.approvals || [])),
      error_reports: this._clone(Array.isArray(state.error_reports) ? state.error_reports : (prev.error_reports || [])),
      content_hash: String(state.content_hash !== undefined ? state.content_hash : (prev.content_hash || "")),
      updated_at: new Date().toISOString()
    };
    this.qbankTierStates.set(key, this._clone(rec));
    return this._clone(rec);
  }

  getQbankTierState(ctx, questionId) {
    const school_id = this._requireSchool(ctx);
    const rec = this.qbankTierStates.get(`${school_id}:${questionId}`);
    return rec ? this._clone(rec) : null;
  }

  listQbankTierStates(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const sg = filters.subject_group ? String(filters.subject_group).trim().toUpperCase() : "";
    const out = [];
    for (const row of this.qbankTierStates.values()) {
      if (row.school_id !== school_id) continue;
      if (sg && row.subject_group !== sg) continue;
      if (filters.grade !== undefined && filters.grade !== null && filters.grade !== "" && Number(row.grade) !== Number(filters.grade)) continue;
      if (filters.author_uid && row.author_uid !== String(filters.author_uid)) continue;
      if (filters.tier && row.tier !== filters.tier) continue;
      if (Array.isArray(filters.tiers) && filters.tiers.length && !filters.tiers.includes(row.tier)) continue;
      if (filters.school_published !== undefined && Boolean(row.school_published) !== Boolean(filters.school_published)) continue;
      if (filters.content_hash && row.content_hash !== String(filters.content_hash)) continue;
      out.push(this._clone(row));
    }
    return out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  updateQuestionRevision(ctx, questionId, { content = {}, keys = {}, metaPatch = {} } = {}) {
    const school_id = this._requireSchool(ctx);
    const meta = this.qbankMeta.get(questionId);
    if (!meta || meta.school_id !== school_id) return null;
    const prevRev = Number(meta.verified_rev || 1);
    const nextRev = prevRev + 1;
    const prevContent = this.qbankContent.get(`${questionId}:v${prevRev}`) || {};
    const prevKeys = this.qbankKeys.get(`${questionId}:v${prevRev}`) || {};

    const newContent = {
      question_id: questionId,
      rev: nextRev,
      school_id,
      stem_html: content.stem_html !== undefined ? String(content.stem_html) : String(prevContent.stem_html || ""),
      options_json: content.options_json !== undefined ? this._clone(content.options_json) : this._clone(prevContent.options_json || null),
      asset_hashes: Array.isArray(content.asset_hashes) ? [...content.asset_hashes] : [...(prevContent.asset_hashes || [])],
      essay_input_modes: Array.isArray(content.essay_input_modes) ? [...content.essay_input_modes] : [...(prevContent.essay_input_modes || [])],
      autofix_log: Array.isArray(content.autofix_log) ? this._clone(content.autofix_log) : this._clone(prevContent.autofix_log || [])
    };
    const newKeys = {
      question_id: questionId,
      rev: nextRev,
      school_id,
      answer_payload: keys.answer_payload !== undefined ? this._clone(keys.answer_payload) : this._clone(prevKeys.answer_payload || {}),
      structured_rubric: keys.structured_rubric !== undefined ? this._clone(keys.structured_rubric) : this._clone(prevKeys.structured_rubric || null),
      hdg_html: keys.hdg_html !== undefined ? String(keys.hdg_html) : String(prevKeys.hdg_html || "")
    };
    meta.verified_rev = nextRev;
    if (metaPatch.taxonomy_tags) meta.taxonomy_tags = this._clone(metaPatch.taxonomy_tags);
    if (metaPatch.estimated_sec !== undefined) meta.estimated_sec = Number(metaPatch.estimated_sec);
    if (metaPatch.status) meta.status = String(metaPatch.status);
    if (metaPatch.folder_path && Array.isArray(metaPatch.folder_path)) meta.folder_path = [...metaPatch.folder_path];

    this.qbankContent.set(`${questionId}:v${nextRev}`, newContent);
    this.qbankKeys.set(`${questionId}:v${nextRev}`, newKeys);
    this.qbankMeta.set(questionId, meta);
    return { meta: this._clone(meta), content: this._clone(newContent), keys: this._clone(newKeys), rev: nextRev };
  }

  deletePersonalQuestion(ctx, questionId, authorUid) {
    const school_id = this._requireSchool(ctx);
    const meta = this.qbankMeta.get(questionId);
    if (!meta || meta.school_id !== school_id) return false;
    if (String(meta.author_uid) !== String(authorUid)) return false;
    this.qbankMeta.delete(questionId);
    for (const k of [...this.qbankContent.keys()]) { if (k.startsWith(questionId + ":v")) this.qbankContent.delete(k); }
    for (const k of [...this.qbankKeys.keys()]) { if (k.startsWith(questionId + ":v")) this.qbankKeys.delete(k); }
    this.qbankTierStates.delete(`${school_id}:${questionId}`);
    return true;
  }

  recordQuestionUsages(ctx, usageRows = []) {
    const school_id = this._requireSchool(ctx);
    const saved = [];
    for (const u of (usageRows || [])) {
      if (!u || !u.question_id) continue;
      const usage_id = u.usage_id || ("QU-" + crypto.randomUUID().slice(0, 12).toUpperCase());
      const rec = {
        school_id,
        usage_id,
        question_id: String(u.question_id),
        exam_kind: u.exam_kind === "CLASS_EXAM" ? "CLASS_EXAM" : "SCHOOL_COMMON_EXAM",
        vault_id: String(u.vault_id || ""),
        class_id: String(u.class_id || "").toUpperCase(),
        subject_group: String(u.subject_group || "").toUpperCase(),
        grade: Number(u.grade || 0),
        used_by_uid: String(u.used_by_uid || ctx.uid || ""),
        used_at: new Date().toISOString()
      };
      this.questionUsageLogs.set(`${school_id}:${usage_id}`, this._clone(rec));
      saved.push(this._clone(rec));
    }
    return saved;
  }

  listQuestionUsages(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const qSet = Array.isArray(filters.question_ids) && filters.question_ids.length ? new Set(filters.question_ids.map(String)) : null;
    const out = [];
    for (const row of this.questionUsageLogs.values()) {
      if (row.school_id !== school_id) continue;
      if (filters.exam_kind && row.exam_kind !== filters.exam_kind) continue;
      if (filters.class_id && row.class_id !== String(filters.class_id).toUpperCase()) continue;
      if (filters.subject_group && row.subject_group !== String(filters.subject_group).toUpperCase()) continue;
      if (filters.grade && Number(row.grade) !== Number(filters.grade)) continue;
      if (qSet && !qSet.has(row.question_id)) continue;
      out.push(this._clone(row));
    }
    return out;
  }

  // ---- v8.8 STAGE C: EXAM ROOM PLANS & DYNAMIC PROCTOR DUTY LOCK ----
  upsertExamRoomPlan(ctx, plan) {
    const school_id = this._requireSchool(ctx);
    const plan_id = String(plan.plan_id || ("RP-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
    const rooms = Array.isArray(plan.rooms) ? plan.rooms : [];
    const total = Number(plan.total_students ?? rooms.reduce((s, r) => s + ((r && Array.isArray(r.students)) ? r.students.length : 0), 0));
    const rec = {
      school_id,
      plan_id,
      academic_year_id: String(plan.academic_year_id || ctx.academic_year_id || "2026-2027"),
      title: String(plan.title || "Sơ đồ phân phòng thi"),
      split_mode: String(plan.split_mode || "max_per_room"),
      total_students: total,
      rooms: this._clone(rooms),
      created_by: String(plan.created_by || ctx.uid || ""),
      updated_at: new Date().toISOString()
    };
    this.examRoomPlans.set(`${school_id}:${plan_id}`, this._clone(rec));
    return this._clone(rec);
  }

  listExamRoomPlans(ctx) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const row of this.examRoomPlans.values()) {
      if (row.school_id === school_id) out.push(this._clone(row));
    }
    return out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  upsertProctorDuty(ctx, duty) {
    const school_id = this._requireSchool(ctx);
    const duty_id = String(duty.duty_id || ("DT-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
    const key = `${school_id}:${duty_id}`;
    const prev = this.proctorDutyLocks.get(key) || {};
    const status = ["SCHEDULED", "ACTIVE", "RELEASED"].includes(duty.status) ? duty.status : (prev.status || "SCHEDULED");
    const rec = {
      school_id,
      duty_id,
      vault_id: String(duty.vault_id || prev.vault_id || ""),
      shift_no: Number(duty.shift_no ?? prev.shift_no ?? 1),
      room_label: String(duty.room_label || prev.room_label || ""),
      proctor_uid: String(duty.proctor_uid || prev.proctor_uid || ""),
      proctor_name: String(duty.proctor_name || prev.proctor_name || ""),
      subject_code: String(duty.subject_code || prev.subject_code || "").toUpperCase(),
      status,
      conflict_warning: Boolean(duty.conflict_warning ?? prev.conflict_warning ?? false),
      conflict_reason: String(duty.conflict_reason ?? prev.conflict_reason ?? ""),
      activated_at: status === "ACTIVE" ? (duty.activated_at || prev.activated_at || new Date().toISOString()) : (prev.activated_at || null),
      released_at: status === "RELEASED" ? (duty.released_at || new Date().toISOString()) : (prev.released_at || null),
      created_by: String(duty.created_by || prev.created_by || ctx.uid || ""),
      updated_at: new Date().toISOString()
    };
    this.proctorDutyLocks.set(key, this._clone(rec));
    return this._clone(rec);
  }

  listProctorDuties(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const out = [];
    for (const row of this.proctorDutyLocks.values()) {
      if (row.school_id !== school_id) continue;
      if (filters.vault_id && row.vault_id !== String(filters.vault_id)) continue;
      if (filters.proctor_uid && row.proctor_uid !== String(filters.proctor_uid)) continue;
      if (filters.status && row.status !== String(filters.status)) continue;
      if (filters.shift_no !== undefined && filters.shift_no !== null && filters.shift_no !== "" && Number(row.shift_no) !== Number(filters.shift_no)) continue;
      out.push(this._clone(row));
    }
    return out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  setProctorDutiesStatus(ctx, filter = {}, nextStatus = "RELEASED") {
    const school_id = this._requireSchool(ctx);
    const updated = [];
    const nowIso = new Date().toISOString();
    for (const [k, row] of this.proctorDutyLocks.entries()) {
      if (row.school_id !== school_id) continue;
      if (filter.duty_id && row.duty_id !== String(filter.duty_id)) continue;
      if (filter.vault_id && row.vault_id !== String(filter.vault_id)) continue;
      if (filter.proctor_uid && row.proctor_uid !== String(filter.proctor_uid)) continue;
      if (filter.shift_no !== undefined && filter.shift_no !== null && Number(row.shift_no) !== Number(filter.shift_no)) continue;
      if (filter.only_current_status && row.status !== filter.only_current_status) continue;
      const next = {
        ...row,
        status: nextStatus,
        activated_at: nextStatus === "ACTIVE" ? (row.activated_at || nowIso) : row.activated_at,
        released_at: nextStatus === "RELEASED" ? nowIso : row.released_at,
        updated_at: nowIso
      };
      this.proctorDutyLocks.set(k, this._clone(next));
      updated.push(this._clone(next));
    }
    return updated;
  }

  getActiveProctorDutyForUser(ctx, userUid) {
    const school_id = this._requireSchool(ctx);
    const uid = String(userUid || "");
    if (!uid) return null;
    for (const row of this.proctorDutyLocks.values()) {
      if (row.school_id === school_id && row.proctor_uid === uid && row.status === "ACTIVE") {
        return this._clone(row);
      }
    }
    return null;
  }

  upsertQbankTreeNode(ctx, node) {
    const school_id = this._requireSchool(ctx);
    const node_id = String(node.node_id || ("NODE-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
    const key = `${school_id}:${node_id}`;
    const prev = this.qbankTreeNodes.get(key) || {};
    const rec = {
      school_id,
      node_id,
      subject_group: String(node.subject_group || prev.subject_group || "").trim().toUpperCase(),
      grade: Number(node.grade ?? prev.grade ?? 8),
      parent_id: String(node.parent_id !== undefined ? node.parent_id : (prev.parent_id || "")),
      title: String(node.title || prev.title || "").trim(),
      sort_order: Number(node.sort_order ?? prev.sort_order ?? 0),
      depth: Number(node.depth ?? prev.depth ?? 1),
      created_by: String(node.created_by || prev.created_by || ctx.uid || ""),
      updated_at: new Date().toISOString()
    };
    this.qbankTreeNodes.set(key, this._clone(rec));
    return this._clone(rec);
  }

  listQbankTreeNodes(ctx, filters = {}) {
    const school_id = this._requireSchool(ctx);
    const sg = filters.subject_group ? String(filters.subject_group).trim().toUpperCase() : "";
    const out = [];
    for (const row of this.qbankTreeNodes.values()) {
      if (row.school_id !== school_id) continue;
      if (sg && row.subject_group !== sg) continue;
      if (filters.grade !== undefined && filters.grade !== null && filters.grade !== "" && Number(row.grade) !== Number(filters.grade)) continue;
      if (filters.parent_id !== undefined && row.parent_id !== String(filters.parent_id)) continue;
      out.push(this._clone(row));
    }
    return out.sort((a, b) => (Number(a.depth) - Number(b.depth)) || (Number(a.sort_order) - Number(b.sort_order)) || String(a.title).localeCompare(String(b.title), "vi"));
  }

  deleteQbankTreeNode(ctx, nodeId) {
    const school_id = this._requireSchool(ctx);
    const id = String(nodeId || "");
    if (!id || !this.qbankTreeNodes.has(`${school_id}:${id}`)) return { deleted_ids: [] };
    const toDelete = new Set([id]);
    let added = true;
    while (added) {
      added = false;
      for (const row of this.qbankTreeNodes.values()) {
        if (row.school_id === school_id && row.parent_id && toDelete.has(row.parent_id) && !toDelete.has(row.node_id)) {
          toDelete.add(row.node_id);
          added = true;
        }
      }
    }
    for (const delId of toDelete) this.qbankTreeNodes.delete(`${school_id}:${delId}`);
    return { deleted_ids: [...toDelete] };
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

  // ---- v8.7: EVIDENCE LEDGER, BEHAVIOR BASELINES & VERIFICATION CASES (POSTGRESQL 16 + FORCE RLS) ----
  _hydratePgEvidence(row) {
    if (!row) return null;
    return {
      school_id: row.school_id,
      session_id: row.session_id,
      vault_id: row.vault_id,
      student_sbd: row.student_sbd,
      last_ev_seq: Number(row.last_ev_seq || 0),
      last_ev_head: row.last_ev_head || "GENESIS",
      expected_hb_nonce: row.expected_hb_nonce || "",
      hb_missed_nonce_cnt: Number(row.hb_missed_nonce_cnt || 0),
      tamper_flag: Boolean(row.tamper_flag),
      honeypot_token: row.honeypot_token || "",
      honeypot_hit: Boolean(row.honeypot_hit),
      stale_photo_count: Number(row.stale_photo_count || 0),
      violations_count: Number(row.violations_count || 0),
      away_total_ms: Number(row.away_total_ms || 0),
      events_compact: Array.isArray(row.events_compact_json) ? row.events_compact_json : [],
      item_timings: row.item_timings_json || {},
      essay_vector: row.essay_vector_json || {},
      risk_summary: row.risk_summary_json || {},
      updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null
    };
  }

  async getEvidenceLedger(ctx, sessionId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM session_evidence_ledger WHERE school_id = $1 AND session_id = $2", [sid, String(sessionId)]);
      return this._hydratePgEvidence(r.rows && r.rows[0]);
    });
  }

  async upsertEvidenceLedger(ctx, ledger) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const sql = buildUpsertSql("session_evidence_ledger") + ", updated_at = now() RETURNING *";
      const r = await c.query(sql, [
        sid,
        String(ledger.session_id),
        String(ledger.vault_id || ""),
        String(ledger.student_sbd || ""),
        Number(ledger.last_ev_seq || 0),
        String(ledger.last_ev_head || "GENESIS"),
        String(ledger.expected_hb_nonce || ""),
        Number(ledger.hb_missed_nonce_cnt || 0),
        Boolean(ledger.tamper_flag),
        String(ledger.honeypot_token || ""),
        Boolean(ledger.honeypot_hit),
        Number(ledger.stale_photo_count || 0),
        Number(ledger.violations_count || 0),
        Number(ledger.away_total_ms || 0),
        JSON.stringify(Array.isArray(ledger.events_compact) ? ledger.events_compact : []),
        JSON.stringify(ledger.item_timings || {}),
        JSON.stringify(ledger.essay_vector || {}),
        JSON.stringify(ledger.risk_summary || {})
      ]);
      return this._hydratePgEvidence(r.rows && r.rows[0]);
    });
  }

  async listEvidenceByVault(ctx, vaultId) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (vaultId) { args.push(String(vaultId)); where.push("vault_id = $" + args.length); }
      const r = await c.query("SELECT * FROM session_evidence_ledger WHERE " + where.join(" AND "), args);
      return (r.rows || []).map(row => this._hydratePgEvidence(row));
    });
  }

  _hydratePgBaseline(row) {
    if (!row) return null;
    return {
      school_id: row.school_id,
      student_sbd: row.student_sbd,
      subject_code: row.subject_code,
      exams_completed: Number(row.exams_completed || 0),
      ewma_sec_nb: Number(row.ewma_sec_nb || 0),
      ewma_sec_th: Number(row.ewma_sec_th || 0),
      ewma_sec_vd: Number(row.ewma_sec_vd || 0),
      ewma_sec_vdc: Number(row.ewma_sec_vdc || 0),
      ewma_acc_nb: Number(row.ewma_acc_nb || 0),
      ewma_acc_th: Number(row.ewma_acc_th || 0),
      ewma_acc_vd: Number(row.ewma_acc_vd || 0),
      ewma_acc_vdc: Number(row.ewma_acc_vdc || 0),
      ewma_wpm: Number(row.ewma_wpm || 0),
      ewma_bs_ratio: Number(row.ewma_bs_ratio || 0),
      updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null
    };
  }

  async getStudentBaseline(ctx, studentSbd, subjectCode = "ALL") {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        "SELECT * FROM student_behavior_baselines WHERE school_id = $1 AND student_sbd = $2 AND subject_code = $3",
        [sid, String(studentSbd || "").trim().toUpperCase(), String(subjectCode || "ALL").trim().toUpperCase()]
      );
      return this._hydratePgBaseline(r.rows && r.rows[0]);
    });
  }

  async upsertStudentBaseline(ctx, baseline) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const sql = buildUpsertSql("student_behavior_baselines") + ", updated_at = now() RETURNING *";
      const r = await c.query(sql, [
        sid,
        String(baseline.student_sbd || "").trim().toUpperCase(),
        String(baseline.subject_code || "ALL").trim().toUpperCase(),
        Number(baseline.exams_completed || 0),
        Number(baseline.ewma_sec_nb || 0),
        Number(baseline.ewma_sec_th || 0),
        Number(baseline.ewma_sec_vd || 0),
        Number(baseline.ewma_sec_vdc || 0),
        Number(baseline.ewma_acc_nb || 0),
        Number(baseline.ewma_acc_th || 0),
        Number(baseline.ewma_acc_vd || 0),
        Number(baseline.ewma_acc_vdc || 0),
        Number(baseline.ewma_wpm || 0),
        Number(baseline.ewma_bs_ratio || 0)
      ]);
      return this._hydratePgBaseline(r.rows && r.rows[0]);
    });
  }

  async listBaselinesBySchool(ctx, subjectCode = "") {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (subjectCode) { args.push(String(subjectCode).trim().toUpperCase()); where.push("subject_code = $" + args.length); }
      const r = await c.query("SELECT * FROM student_behavior_baselines WHERE " + where.join(" AND "), args);
      return (r.rows || []).map(row => this._hydratePgBaseline(row));
    });
  }

  _hydratePgVerificationCase(row) {
    if (!row) return null;
    return {
      school_id: row.school_id,
      case_id: row.case_id,
      vault_id: row.vault_id,
      session_id: row.session_id,
      phach_id: row.phach_id,
      student_sbd: row.student_sbd,
      status: row.status,
      composite_risk: Number(row.composite_risk || 0),
      trigger_signals: Array.isArray(row.trigger_signals_json) ? row.trigger_signals_json : [],
      psychometric: row.psychometric_json || {},
      defense_note: row.defense_note || "",
      resolved_by_uid: row.resolved_by_uid || "",
      resolved_at: row.resolved_at ? new Date(row.resolved_at).toISOString() : null,
      created_at: row.created_at ? new Date(row.created_at).toISOString() : null
    };
  }

  async upsertVerificationCase(ctx, vCase) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const caseId = vCase.case_id || ("VC-" + crypto.randomUUID().slice(0, 12).toUpperCase());
      const sql = buildUpsertSql("verification_cases") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        caseId,
        String(vCase.vault_id || ""),
        String(vCase.session_id),
        String(vCase.phach_id || ""),
        String(vCase.student_sbd || ""),
        vCase.status || "PENDING_VERIFICATION",
        Number(vCase.composite_risk || 0),
        JSON.stringify(Array.isArray(vCase.trigger_signals) ? vCase.trigger_signals : []),
        JSON.stringify(vCase.psychometric || {}),
        String(vCase.defense_note || ""),
        String(vCase.resolved_by_uid || ""),
        vCase.resolved_at || null
      ]);
      return this._hydratePgVerificationCase(r.rows && r.rows[0]);
    });
  }

  async listVerificationCases(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.vault_id) { args.push(String(filters.vault_id)); where.push("vault_id = $" + args.length); }
      if (filters.status) { args.push(String(filters.status)); where.push("status = $" + args.length); }
      if (filters.session_id) { args.push(String(filters.session_id)); where.push("session_id = $" + args.length); }
      const r = await c.query("SELECT * FROM verification_cases WHERE " + where.join(" AND ") + " ORDER BY composite_risk DESC", args);
      return (r.rows || []).map(row => this._hydratePgVerificationCase(row));
    });
  }

  async resolveVerificationCase(ctx, caseId, patch = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        `UPDATE verification_cases
         SET status = $3, defense_note = $4, resolved_by_uid = $5, resolved_at = now()
         WHERE school_id = $1 AND case_id = $2
         RETURNING *`,
        [sid, String(caseId), String(patch.status || "VERIFIED_CLEARED"), String(patch.defense_note || ""), String(patch.resolved_by_uid || ctx.uid || "")]
      );
      return this._hydratePgVerificationCase(r.rows && r.rows[0]);
    });
  }

  // ---- v8.8: 3-TIER QBANK + GROUP CONSENSUS + USAGE DEDUP (POSTGRESQL 16 RLS) ----
  _hydratePgTierState(row) {
    if (!row) return null;
    return {
      school_id: row.school_id,
      question_id: row.question_id,
      author_uid: row.author_uid,
      subject_group: row.subject_group,
      grade: Number(row.grade),
      tier: row.tier,
      school_published: Boolean(row.school_published),
      current_rev: Number(row.current_rev || 1),
      approvals: Array.isArray(row.approvals_json) ? row.approvals_json : [],
      error_reports: Array.isArray(row.error_reports_json) ? row.error_reports_json : [],
      content_hash: row.content_hash || "",
      updated_at: row.updated_at
    };
  }

  async upsertSubjectGroupMember(ctx, member) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const sql = buildUpsertSql("subject_group_members") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        String(member.subject_group || "").trim().toUpperCase(),
        String(member.user_uid || "").trim(),
        String(member.display_name || ""),
        member.role_in_group === "lead" ? "lead" : "member",
        member.is_active !== false
      ]);
      return r.rows && r.rows[0];
    });
  }

  async listSubjectGroupMembers(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.subject_group) { args.push(String(filters.subject_group).trim().toUpperCase()); where.push("subject_group = $" + args.length); }
      if (filters.active_only) { where.push("is_active = TRUE"); }
      if (filters.user_uid) { args.push(String(filters.user_uid)); where.push("user_uid = $" + args.length); }
      const r = await c.query("SELECT * FROM subject_group_members WHERE " + where.join(" AND ") + " ORDER BY user_uid ASC", args);
      return r.rows || [];
    });
  }

  async upsertQbankTierState(ctx, state) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const sql = buildUpsertSql("qbank_tier_state") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        String(state.question_id),
        String(state.author_uid || ctx.uid || ""),
        String(state.subject_group || "").trim().toUpperCase(),
        Number(state.grade || 8),
        String(state.tier || "PERSONAL"),
        Boolean(state.school_published),
        Number(state.current_rev || 1),
        JSON.stringify(Array.isArray(state.approvals) ? state.approvals : []),
        JSON.stringify(Array.isArray(state.error_reports) ? state.error_reports : []),
        String(state.content_hash || "")
      ]);
      return this._hydratePgTierState(r.rows && r.rows[0]);
    });
  }

  async getQbankTierState(ctx, questionId) {
    if (!isUuid(questionId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM qbank_tier_state WHERE school_id = $1 AND question_id = $2", [sid, questionId]);
      return this._hydratePgTierState(r.rows && r.rows[0]);
    });
  }

  async listQbankTierStates(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.subject_group) { args.push(String(filters.subject_group).trim().toUpperCase()); where.push("subject_group = $" + args.length); }
      if (filters.grade !== undefined && filters.grade !== null && filters.grade !== "") { args.push(Number(filters.grade)); where.push("grade = $" + args.length); }
      if (filters.author_uid) { args.push(String(filters.author_uid)); where.push("author_uid = $" + args.length); }
      if (filters.tier) { args.push(String(filters.tier)); where.push("tier = $" + args.length); }
      if (Array.isArray(filters.tiers) && filters.tiers.length) { args.push(filters.tiers); where.push("tier = ANY($" + args.length + "::text[])"); }
      if (filters.school_published !== undefined) { args.push(Boolean(filters.school_published)); where.push("school_published = $" + args.length); }
      if (filters.content_hash) { args.push(String(filters.content_hash)); where.push("content_hash = $" + args.length); }
      const r = await c.query("SELECT * FROM qbank_tier_state WHERE " + where.join(" AND ") + " ORDER BY updated_at DESC", args);
      return (r.rows || []).map(row => this._hydratePgTierState(row));
    });
  }

  async updateQuestionRevision(ctx, questionId, { content = {}, keys = {}, metaPatch = {} } = {}) {
    if (!isUuid(questionId)) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const mRes = await c.query("SELECT * FROM qbank_meta WHERE school_id = $1 AND id = $2 FOR UPDATE", [sid, questionId]);
      const meta = mRes.rows && mRes.rows[0];
      if (!meta) return null;
      const prevRev = Number(meta.verified_rev || 1);
      const nextRev = prevRev + 1;
      const cRes = await c.query("SELECT * FROM qbank_content WHERE school_id = $1 AND question_id = $2 AND rev = $3", [sid, questionId, prevRev]);
      const kRes = await c.query("SELECT * FROM qbank_keys WHERE school_id = $1 AND question_id = $2 AND rev = $3", [sid, questionId, prevRev]);
      const prevContent = (cRes.rows && cRes.rows[0]) || {};
      const prevKeys = (kRes.rows && kRes.rows[0]) || {};

      const stemHtml = content.stem_html !== undefined ? String(content.stem_html) : String(prevContent.stem_html || "");
      const optsJson = content.options_json !== undefined ? content.options_json : (prevContent.options_json || null);
      const assetHashes = Array.isArray(content.asset_hashes) ? content.asset_hashes : (prevContent.asset_hashes || []);
      const essayModes = Array.isArray(content.essay_input_modes) ? content.essay_input_modes : (prevContent.essay_input_modes || []);
      const autofixLog = Array.isArray(content.autofix_log) ? content.autofix_log : (prevContent.autofix_log || []);

      const ansPayload = keys.answer_payload !== undefined ? keys.answer_payload : (prevKeys.answer_payload || {});
      const rubric = keys.structured_rubric !== undefined ? keys.structured_rubric : (prevKeys.structured_rubric || null);
      const hdgHtml = keys.hdg_html !== undefined ? String(keys.hdg_html) : String(prevKeys.hdg_html || "");

      await c.query(
        "INSERT INTO qbank_content (question_id, rev, school_id, stem_html, options_json, asset_hashes, essay_input_modes, autofix_log) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [questionId, nextRev, sid, stemHtml, JSON.stringify(optsJson), assetHashes, essayModes, JSON.stringify(autofixLog)]
      );
      await c.query(
        "INSERT INTO qbank_keys (question_id, rev, school_id, answer_payload, structured_rubric, hdg_html) VALUES ($1,$2,$3,$4,$5,$6)",
        [questionId, nextRev, sid, JSON.stringify(ansPayload), rubric ? JSON.stringify(rubric) : null, hdgHtml]
      );
      const uRes = await c.query(
        `UPDATE qbank_meta
         SET verified_rev = $3,
             taxonomy_tags = COALESCE($4::jsonb, taxonomy_tags),
             estimated_sec = COALESCE($5::int, estimated_sec),
             status = COALESCE($6::text, status),
             folder_path = COALESCE($7::text[], folder_path)
         WHERE school_id = $1 AND id = $2
         RETURNING *`,
        [
          sid, questionId, nextRev,
          metaPatch.taxonomy_tags ? JSON.stringify(metaPatch.taxonomy_tags) : null,
          metaPatch.estimated_sec !== undefined ? Number(metaPatch.estimated_sec) : null,
          metaPatch.status ? String(metaPatch.status) : null,
          Array.isArray(metaPatch.folder_path) ? metaPatch.folder_path.map(String) : null
        ]
      );
      return {
        meta: uRes.rows && uRes.rows[0],
        content: { question_id: questionId, rev: nextRev, school_id: sid, stem_html: stemHtml, options_json: optsJson, asset_hashes: assetHashes, essay_input_modes: essayModes, autofix_log: autofixLog },
        keys: { question_id: questionId, rev: nextRev, school_id: sid, answer_payload: ansPayload, structured_rubric: rubric, hdg_html: hdgHtml },
        rev: nextRev
      };
    });
  }

  async deletePersonalQuestion(ctx, questionId, authorUid) {
    if (!isUuid(questionId)) return false;
    return this.withTenantTx(ctx, async (c, sid) => {
      await c.query("DELETE FROM qbank_tier_state WHERE school_id = $1 AND question_id = $2 AND author_uid = $3", [sid, questionId, String(authorUid)]);
      const r = await c.query("DELETE FROM qbank_meta WHERE school_id = $1 AND id = $2 AND author_uid = $3 RETURNING id", [sid, questionId, String(authorUid)]);
      return Boolean(r.rows && r.rows.length > 0);
    });
  }

  async recordQuestionUsages(ctx, usageRows = []) {
    if (!Array.isArray(usageRows) || !usageRows.length) return [];
    return this.withTenantTx(ctx, async (c, sid) => {
      const sql = buildUpsertSql("question_usage_log") + " RETURNING *";
      const out = [];
      for (const u of usageRows) {
        if (!u || !u.question_id || !isUuid(u.question_id)) continue;
        const usageId = u.usage_id || ("QU-" + crypto.randomUUID().slice(0, 12).toUpperCase());
        const r = await c.query(sql, [
          sid,
          usageId,
          String(u.question_id),
          u.exam_kind === "CLASS_EXAM" ? "CLASS_EXAM" : "SCHOOL_COMMON_EXAM",
          String(u.vault_id || ""),
          String(u.class_id || "").toUpperCase(),
          String(u.subject_group || "").toUpperCase(),
          Number(u.grade || 0),
          String(u.used_by_uid || ctx.uid || "")
        ]);
        if (r.rows && r.rows[0]) out.push(r.rows[0]);
      }
      return out;
    });
  }

  async listQuestionUsages(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.exam_kind) { args.push(String(filters.exam_kind)); where.push("exam_kind = $" + args.length); }
      if (filters.class_id) { args.push(String(filters.class_id).toUpperCase()); where.push("class_id = $" + args.length); }
      if (filters.subject_group) { args.push(String(filters.subject_group).toUpperCase()); where.push("subject_group = $" + args.length); }
      if (filters.grade) { args.push(Number(filters.grade)); where.push("grade = $" + args.length); }
      if (Array.isArray(filters.question_ids) && filters.question_ids.length) {
        const valid = filters.question_ids.filter(isUuid);
        if (!valid.length) return [];
        args.push(valid);
        where.push("question_id = ANY($" + args.length + "::uuid[])");
      }
      const r = await c.query("SELECT * FROM question_usage_log WHERE " + where.join(" AND "), args);
      return r.rows || [];
    });
  }

  // ---- v8.8 STAGE C: EXAM ROOM PLANS & DYNAMIC PROCTOR DUTY LOCK (PG 16 RLS) ----
  async upsertExamRoomPlan(ctx, plan) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const planId = String(plan.plan_id || ("RP-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
      const rooms = Array.isArray(plan.rooms) ? plan.rooms : [];
      const total = Number(plan.total_students ?? rooms.reduce((s, r) => s + ((r && Array.isArray(r.students)) ? r.students.length : 0), 0));
      const sql = buildUpsertSql("exam_room_plans") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        planId,
        String(plan.academic_year_id || ctx.academic_year_id || "2026-2027"),
        String(plan.title || "Sơ đồ phân phòng thi"),
        String(plan.split_mode || "max_per_room"),
        total,
        JSON.stringify(rooms),
        String(plan.created_by || ctx.uid || "")
      ]);
      const row = r.rows && r.rows[0];
      return row ? { ...row, rooms: Array.isArray(row.rooms_json) ? row.rooms_json : [] } : null;
    });
  }

  async listExamRoomPlans(ctx) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query("SELECT * FROM exam_room_plans WHERE school_id = $1 ORDER BY updated_at DESC", [sid]);
      return (r.rows || []).map(row => ({ ...row, rooms: Array.isArray(row.rooms_json) ? row.rooms_json : [] }));
    });
  }

  async upsertProctorDuty(ctx, duty) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const dutyId = String(duty.duty_id || ("DT-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
      const status = ["SCHEDULED", "ACTIVE", "RELEASED"].includes(duty.status) ? duty.status : "SCHEDULED";
      const sql = buildUpsertSql("proctor_duty_locks") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        dutyId,
        String(duty.vault_id || ""),
        Number(duty.shift_no ?? 1),
        String(duty.room_label || ""),
        String(duty.proctor_uid || ""),
        String(duty.proctor_name || ""),
        String(duty.subject_code || "").toUpperCase(),
        status,
        Boolean(duty.conflict_warning),
        String(duty.conflict_reason || ""),
        status === "ACTIVE" ? (duty.activated_at || new Date().toISOString()) : (duty.activated_at || null),
        status === "RELEASED" ? (duty.released_at || new Date().toISOString()) : (duty.released_at || null),
        String(duty.created_by || ctx.uid || "")
      ]);
      return r.rows && r.rows[0];
    });
  }

  async listProctorDuties(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.vault_id) { args.push(String(filters.vault_id)); where.push("vault_id = $" + args.length); }
      if (filters.proctor_uid) { args.push(String(filters.proctor_uid)); where.push("proctor_uid = $" + args.length); }
      if (filters.status) { args.push(String(filters.status)); where.push("status = $" + args.length); }
      if (filters.shift_no !== undefined && filters.shift_no !== null && filters.shift_no !== "") { args.push(Number(filters.shift_no)); where.push("shift_no = $" + args.length); }
      const r = await c.query("SELECT * FROM proctor_duty_locks WHERE " + where.join(" AND ") + " ORDER BY updated_at DESC", args);
      return r.rows || [];
    });
  }

  async setProctorDutiesStatus(ctx, filter = {}, nextStatus = "RELEASED") {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid, String(nextStatus)];
      if (filter.duty_id) { args.push(String(filter.duty_id)); where.push("duty_id = $" + args.length); }
      if (filter.vault_id) { args.push(String(filter.vault_id)); where.push("vault_id = $" + args.length); }
      if (filter.proctor_uid) { args.push(String(filter.proctor_uid)); where.push("proctor_uid = $" + args.length); }
      if (filter.shift_no !== undefined && filter.shift_no !== null) { args.push(Number(filter.shift_no)); where.push("shift_no = $" + args.length); }
      if (filter.only_current_status) { args.push(String(filter.only_current_status)); where.push("status = $" + args.length); }
      const tsPatch = nextStatus === "ACTIVE"
        ? "activated_at = COALESCE(activated_at, now()), updated_at = now()"
        : (nextStatus === "RELEASED" ? "released_at = now(), updated_at = now()" : "updated_at = now()");
      const r = await c.query(
        `UPDATE proctor_duty_locks SET status = $2, ${tsPatch} WHERE ${where.join(" AND ")} RETURNING *`,
        args
      );
      return r.rows || [];
    });
  }

  async getActiveProctorDutyForUser(ctx, userUid) {
    const uid = String(userUid || "");
    if (!uid) return null;
    return this.withTenantTx(ctx, async (c, sid) => {
      const r = await c.query(
        "SELECT * FROM proctor_duty_locks WHERE school_id = $1 AND proctor_uid = $2 AND status = 'ACTIVE' LIMIT 1",
        [sid, uid]
      );
      return (r.rows && r.rows[0]) || null;
    });
  }

  async upsertQbankTreeNode(ctx, node) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const nodeId = String(node.node_id || ("NODE-" + crypto.randomUUID().slice(0, 10).toUpperCase()));
      const sql = buildUpsertSql("qbank_tree_nodes") + " RETURNING *";
      const r = await c.query(sql, [
        sid,
        nodeId,
        String(node.subject_group || "").trim().toUpperCase(),
        Number(node.grade || 8),
        String(node.parent_id || ""),
        String(node.title || "").trim(),
        Number(node.sort_order || 0),
        Number(node.depth || 1),
        String(node.created_by || ctx.uid || "")
      ]);
      return (r.rows && r.rows[0]) || null;
    });
  }

  async listQbankTreeNodes(ctx, filters = {}) {
    return this.withTenantTx(ctx, async (c, sid) => {
      const where = ["school_id = $1"];
      const args = [sid];
      if (filters.subject_group) { args.push(String(filters.subject_group).trim().toUpperCase()); where.push("subject_group = $" + args.length); }
      if (filters.grade !== undefined && filters.grade !== null && filters.grade !== "") { args.push(Number(filters.grade)); where.push("grade = $" + args.length); }
      if (filters.parent_id !== undefined) { args.push(String(filters.parent_id)); where.push("parent_id = $" + args.length); }
      const r = await c.query(
        "SELECT * FROM qbank_tree_nodes WHERE " + where.join(" AND ") + " ORDER BY depth ASC, sort_order ASC, title ASC",
        args
      );
      return r.rows || [];
    });
  }

  async deleteQbankTreeNode(ctx, nodeId) {
    const id = String(nodeId || "");
    if (!id) return { deleted_ids: [] };
    return this.withTenantTx(ctx, async (c, sid) => {
      const allRes = await c.query("SELECT node_id, parent_id FROM qbank_tree_nodes WHERE school_id = $1", [sid]);
      const rows = allRes.rows || [];
      if (!rows.some(r => r.node_id === id)) return { deleted_ids: [] };
      const toDelete = new Set([id]);
      let added = true;
      while (added) {
        added = false;
        for (const r of rows) {
          if (r.parent_id && toDelete.has(r.parent_id) && !toDelete.has(r.node_id)) {
            toDelete.add(r.node_id);
            added = true;
          }
        }
      }
      const delArr = [...toDelete];
      await c.query("DELETE FROM qbank_tree_nodes WHERE school_id = $1 AND node_id = ANY($2::text[])", [sid, delArr]);
      return { deleted_ids: delArr };
    });
  }

}
