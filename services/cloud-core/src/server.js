import http from "node:http";
import crypto from "node:crypto";
import { verifyEspkg } from "../../../packages/core/schema-v2.js";
import { buildSchoolPolicyJson } from "../../../packages/core/curriculum-gdpt2018.js";
import {
  sha256Hex,
  canonicalJson,
  verifyJwt,
  envelopeEncrypt,
  envelopeDecrypt,
  buildForensicWatermark
} from "./crypto.js";
import { MemoryRlsStore } from "./store-rls.js";
import { assembleMultiShiftVaults } from "./assembler.js";
import { gradeObjectiveSubmission } from "./grader.js";
import { parseRosterCsv, exportGradesVnEduCsv } from "./interop.js";

const DEFAULT_SCORING_POLICY = {
  mc_pts: 0.25,
  tf_mode: "progressive",
  tf_steps: [0.1, 0.25, 0.5, 1.0],
  tf_max_pts: 1.0,
  short_pts: 0.5,
  essay_pts: 1.0
};

function jsonRes(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function hasScope(ctx, type, target = null) {
  const scopes = Array.isArray(ctx && ctx.scopes) ? ctx.scopes : [];
  return scopes.some(s => {
    if (typeof s === "string") return s === type || (target && s === `${type}:${target}`);
    if (s && s.type === type) return !target || !s.target || s.target === target;
    return false;
  });
}

function isSpecialistForSubject(ctx, subjectCode) {
  const sub = String(subjectCode || "").toUpperCase();
  return hasScope(ctx, "school_admin") ||
    hasScope(ctx, "exam_board") ||
    hasScope(ctx, "dept", sub) ||
    hasScope(ctx, "subject", sub) ||
    hasScope(ctx, "cohort_subject", sub);
}

export function createCloudCoreServer({
  store = new MemoryRlsStore(),
  jwtSecret = process.env.JWT_SECRET || "dev-edushield-v7-jwt-secret",
  masterKey = process.env.KMS_MASTER_KEY || "dev-edushield-v7-master-kms-key-32b"
} = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const p = url.pathname;
      const m = req.method || "GET";

      if (m === "GET" && p === "/v1/health") {
        return jsonRes(res, 200, { ok: true, service: "edushield-cloud-core", version: "7.0.0-core" });
      }

      // Zero-Trust JWT Auth: chi lay school_id/uid/scopes tu Token da ky, bo qua moi school_id tu client
      const auth = String(req.headers.authorization || "");
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const ctx = verifyJwt(token, jwtSecret);
      if (!ctx) return jsonRes(res, 401, { error: "UNAUTHORIZED" });

      // ---- 1. POLICIES ----
      if (m === "GET" && p === "/v1/policies/bundle") {
        const scope = url.searchParams.get("scope_id") || "school";
        return jsonRes(res, 200, { school_id: ctx.school_id, policies: store.getLatestPolicies(ctx, scope) });
      }

      if (m === "POST" && p.startsWith("/v1/policies/")) {
        const policyType = p.split("/")[3];
        if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "cohort_lead")) {
          return jsonRes(res, 403, { error: "FORBIDDEN_POLICY_WRITE" });
        }
        const body = await readJsonBody(req);
        const saved = store.savePolicy(ctx, {
          scope_id: body.scope_id || "school",
          policy_type: policyType,
          policy_version: body.policy_version || "2026.1",
          payload: body.payload || {}
        });
        store.appendAudit(ctx, "POLICY_SAVE", saved.id, { policy_type: policyType, version: saved.policy_version });
        return jsonRes(res, 201, saved);
      }

      if (m === "GET" && p === "/v1/policies/offline-export") {
        const bundle = store.getLatestPolicies(ctx, "school");
        const customSubs = (bundle.curriculum_pack && bundle.curriculum_pack.payload && bundle.curriculum_pack.payload.subjects) || null;
        const pol = buildSchoolPolicyJson(customSubs, null, { school_name: ctx.school_name || ctx.school_id });
        return jsonRes(res, 200, pol);
      }

      // ---- 2. QBANK (ZERO-TRUST IMPORT + SPLIT-NODE + MANUAL VARIANT LOCK) ----
      if (m === "POST" && p === "/v1/qbank/import-espkg") {
        const body = await readJsonBody(req);
        const pkg = body.espkg;
        const ver = await verifyEspkg(pkg);
        if (!ver.ok || !ver.audit_passed) {
          return jsonRes(res, 400, { error: "ESPKG_ZERO_TRUST_REJECTED", details: ver });
        }
        const approvalMode = body.approval_mode || "two_eyes";
        const poolVis = body.pool_visibility === "open_practice" ? "open_practice" : "exam_restricted";
        const reviewerUid = body.reviewer_uid || null;

        // Cong duyet thich ung (Adaptive Approval Gate)
        let status = "approved";
        if (poolVis === "exam_restricted") {
          if (approvalMode === "two_eyes") {
            if (!reviewerUid || reviewerUid === ctx.uid) status = "pending";
          } else if (approvalMode === "single_teacher_admin_sign") {
            if (!reviewerUid) status = "pending";
          }
        }

        const imported = [];
        for (const it of pkg.items) {
          const meta = store.insertSplitQuestion(ctx, {
            meta: {
              scope_id: body.scope_id || "school",
              pool_visibility: poolVis,
              grade: body.grade || (pkg.meta && pkg.meta.grade) || 8,
              subject_code: body.subject_code || (pkg.meta && pkg.meta.subject_code) || "TOAN",
              folder_path: it.folder_path || body.folder_path || ["Chung"],
              q_type: it.type || "mc",
              taxonomy_tags: { bloom: it.level || "NB", ...(it.taxonomy_tags || {}) },
              variant_group_id: it.variant_group_id || null,
              exclusion_group_id: it.exclusion_group_id || null,
              estimated_sec: it.estimated_sec || 90,
              empirical_p: it.empirical_p ?? null,
              precheck_sha256: pkg.integrity_sha256,
              stem_hash: it.stem_hash || (it.fingerprints && it.fingerprints.stem_hash) || null,
              status,
              approval_mode: approvalMode,
              author_uid: ctx.uid,
              reviewer_uid: reviewerUid
            },
            content: {
              stem_html: it.stem_html || (it.compiled && it.compiled.stem_html) || "",
              options_json: it.type === "tf" ? (it.tf_statements || []) : (it.options || []),
              asset_hashes: it.asset_hashes || [],
              essay_input_modes: it.essay_input_modes || ["typed", "direct_photo", "paper_scan"]
            },
            keys: {
              answer_payload: {
                correct_index: it.correct_index,
                tf_answers: Array.isArray(it.tf_statements) ? it.tf_statements.map(s => Boolean(s.is_true ?? s.ans)) : undefined,
                short_answer: it.short_answer,
                accepted: it.accepted || (it.short_answer != null ? [it.short_answer] : [])
              },
              structured_rubric: it.structured_rubric || null,
              hdg_html: it.hdg || ""
            }
          });
          imported.push(meta);
        }
        store.appendAudit(ctx, "QBANK_IMPORT_ESPKG", pkg.integrity_sha256, { count: imported.length, status, pool_visibility: poolVis });
        return jsonRes(res, 201, { ok: true, status, imported_count: imported.length, meta_items: imported });
      }

      if (m === "GET" && p === "/v1/qbank/meta") {
        const subject_code = url.searchParams.get("subject_code") || "";
        const grade = url.searchParams.get("grade") || "";
        const requestedVis = url.searchParams.get("pool_visibility") || "";
        const isHomeroomOnly = hasScope(ctx, "homeroom") && !isSpecialistForSubject(ctx, subject_code);

        // GVCN khac chuyen mon CHI thay open_practice + approved + cham tu dong
        const filters = {
          grade: grade ? Number(grade) : undefined,
          subject_code: subject_code || undefined,
          pool_visibility: isHomeroomOnly ? "open_practice" : (requestedVis || undefined),
          status: isHomeroomOnly ? "approved" : (url.searchParams.get("status") || undefined),
          only_auto_gradable: isHomeroomOnly
        };
        const items = store.listQbankMeta(ctx, filters);
        return jsonRes(res, 200, { ok: true, blind_filtered: isHomeroomOnly, count: items.length, items });
      }

      if (m === "POST" && p === "/v1/qbank/variants/lock") {
        const body = await readJsonBody(req);
        const updated = store.updateVariantLock(ctx, body.question_ids || [], body.variant_group_id || null);
        store.appendAudit(ctx, "QBANK_VARIANT_LOCK", body.variant_group_id || "split", { count: updated.length });
        return jsonRes(res, 200, { ok: true, updated });
      }

      // ---- 3. HOMEROOM DUAL-FLOW CAMPAIGNS ----
      if (m === "POST" && p === "/v1/homeroom/campaigns") {
        if (!hasScope(ctx, "homeroom") && !hasScope(ctx, "school_admin")) {
          return jsonRes(res, 403, { error: "FORBIDDEN_HOMEROOM" });
        }
        const body = await readJsonBody(req);
        const camp = store.saveCampaign(ctx, {
          campaign_id: crypto.randomUUID(),
          academic_year_id: ctx.academic_year_id || "2026-2027",
          class_id: body.class_id,
          homeroom_uid: ctx.uid,
          title: body.title || "Khảo sát lớp chủ nhiệm",
          slots: Array.isArray(body.slots) ? body.slots : []
        });
        store.appendAudit(ctx, "HOMEROOM_CAMPAIGN_CREATE", camp.campaign_id, { class_id: camp.class_id });
        return jsonRes(res, 201, camp);
      }

      if (m === "POST" && /^\/v1\/homeroom\/campaigns\/[^/]+\/attach$/.test(p)) {
        const campId = p.split("/")[4];
        const camp = store.getCampaign(ctx, campId);
        if (!camp) return jsonRes(res, 404, { error: "CAMPAIGN_NOT_FOUND" });
        const body = await readJsonBody(req);
        const vault = store.getVault(ctx, body.vault_id);
        if (!vault) return jsonRes(res, 404, { error: "VAULT_NOT_FOUND" });
        camp.slots.push({
          subject_code: String(body.subject_code || "").toUpperCase(),
          mode: body.mode || "GVBM_ATTACHED",
          vault_id: vault.vault_id,
          attached_by: ctx.uid,
          attached_at: new Date().toISOString()
        });
        const saved = store.saveCampaign(ctx, camp);
        store.appendAudit(ctx, "HOMEROOM_SLOT_ATTACH", campId, { subject_code: body.subject_code, vault_id: vault.vault_id });
        return jsonRes(res, 200, saved);
      }

      // ---- 4. VAULT ASSEMBLY (3 VISIBILITY MODES + MULTI-SHIFT ISOMORPHIC + ENVELOPE CRYPTO) ----
      if (m === "POST" && p === "/v1/vaults/assemble") {
        const body = await readJsonBody(req);
        const scopeId = body.scope_id || "school";
        const isHomeroomScope = scopeId.startsWith("homeroom:");
        const subjectsInCells = [...new Set((body.cells || []).map(c => String(c.subject_code || "").toUpperCase()).filter(Boolean))];
        const isCrossSubjectHomeroom = isHomeroomScope && subjectsInCells.some(sub => !isSpecialistForSubject(ctx, sub));

        // Scope Ceiling: GVCN rut cheo mon bat buoc STRICT_BLIND + chi lay open_practice + cham tu dong
        let visMode = String(body.visibility_mode || "STRICT_BLIND").toUpperCase();
        if (!["OPEN_PREVIEW", "AUDITED_PREVIEW", "STRICT_BLIND"].includes(visMode)) visMode = "STRICT_BLIND";
        if (isCrossSubjectHomeroom) visMode = "STRICT_BLIND";

        const metaList = store.listQbankMeta(ctx, {
          status: "approved",
          pool_visibility: isCrossSubjectHomeroom ? "open_practice" : (body.pool_visibility || undefined),
          only_auto_gradable: isCrossSubjectHomeroom
        });
        const bundles = metaList.map(mItem => store.getInternalQuestionBundle(ctx, mItem.id)).filter(Boolean);

        const assembled = assembleMultiShiftVaults({
          bundles,
          cells: body.cells || [],
          shiftCount: Number(body.shift_count || 1),
          codesPerShift: Number(body.codes_per_shift || 2),
          includeReserve: body.include_reserve !== false,
          allowDupCells: body.allow_dup_cells || [],
          targetDurationSec: Number(body.duration_min || 45) * 60,
          seed: body.seed || Date.now()
        });
        if (!assembled.ok) return jsonRes(res, 409, assembled);

        // Dong bang Policy Snapshot tai giay phut niem phong
        const livePolicies = store.getLatestPolicies(ctx, scopeId);
        const scoringPolicy = body.scoring_policy_override ||
          (livePolicies.scoring_policy && livePolicies.scoring_policy.payload) ||
          DEFAULT_SCORING_POLICY;
        const policy_snapshot = {
          policy_version: (livePolicies.scoring_policy && livePolicies.scoring_policy.policy_version) || "2026.1",
          scoring_policy: scoringPolicy,
          duration_min: Number(body.duration_min || 45),
          strict_exam_no_phone: body.strict_exam_no_phone !== false
        };

        const vaultId = crypto.randomUUID();
        const encryptPack = (packObj, label) => ({
          shift_no: packObj.shift_no,
          is_reserve: packObj.is_reserve,
          state: "SEALED",
          exam_codes: packObj.codes.map(c => c.exam_code),
          question_count: packObj.question_ids.length,
          total_estimated_sec: packObj.total_estimated_sec,
          avg_empirical_p: packObj.avg_empirical_p,
          envelope: envelopeEncrypt(ctx.school_id, packObj, masterKey, `${vaultId}:${label}`)
        });

        const shift_packs = assembled.shifts.map(s => encryptPack(s, `shift_${s.shift_no}`));
        const reserve_pack = assembled.reserve ? encryptPack(assembled.reserve, "reserve") : null;

        const vault = store.saveVault(ctx, {
          vault_id: vaultId,
          academic_year_id: ctx.academic_year_id || "2026-2027",
          scope_id: scopeId,
          title: body.title || "Kỳ kiểm tra EduShield v7.0",
          visibility_mode: visMode,
          authorized_reviewer_uid: body.authorized_reviewer_uid || null,
          seal_manifest: {
            sealed_at: new Date().toISOString(),
            zero_preview_verified: visMode === "STRICT_BLIND",
            preview_audit: [],
            pool_depth_ratio: assembled.pool_depth_ratio,
            pool_depth_warning: assembled.pool_depth_warning,
            matrix_checksum: sha256Hex(canonicalJson(body.cells || []))
          },
          policy_snapshot,
          shift_packs,
          reserve_pack,
          break_glass_approvals: [],
          created_by: ctx.uid
        });

        store.appendAudit(ctx, "VAULT_ASSEMBLE_SEAL", vaultId, {
          visibility_mode: visMode,
          shifts: shift_packs.length,
          has_reserve: Boolean(reserve_pack),
          pool_depth_ratio: assembled.pool_depth_ratio
        });

        // Tra ve BIEN LAI MA TRAN — 0 BYTE noi dung cau hoi hay dap an
        return jsonRes(res, 201, {
          ok: true,
          vault_id: vault.vault_id,
          visibility_mode: vault.visibility_mode,
          seal_manifest: vault.seal_manifest,
          policy_snapshot: vault.policy_snapshot,
          shifts: shift_packs.map(({ envelope, ...pub }) => pub),
          reserve: reserve_pack ? (({ envelope, ...pub }) => pub)(reserve_pack) : null
        });
      }

      // Xem truoc de: khoa cung o STRICT_BLIND; ghi kiem toan & tat zero_preview_verified o AUDITED_PREVIEW
      if (m === "GET" && /^\/v1\/vaults\/[^/]+\/preview$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = store.getVault(ctx, vaultId);
        if (!vault) return jsonRes(res, 404, { error: "VAULT_NOT_FOUND" });
        if (vault.visibility_mode === "STRICT_BLIND") {
          store.appendAudit(ctx, "VAULT_PREVIEW_DENIED_BLIND", vaultId, { actor_uid: ctx.uid });
          return jsonRes(res, 403, { error: "STRICT_BLIND_NO_PREVIEW" });
        }
        if (vault.visibility_mode === "AUDITED_PREVIEW") {
          const allowed = vault.authorized_reviewer_uid === ctx.uid || hasScope(ctx, "dept_lead");
          if (!allowed) return jsonRes(res, 403, { error: "NOT_AUTHORIZED_REVIEWER" });
        }
        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const sp = vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!sp) return jsonRes(res, 404, { error: "SHIFT_NOT_FOUND" });

        vault.seal_manifest.zero_preview_verified = false;
        vault.seal_manifest.preview_audit.push({ uid: ctx.uid, at: new Date().toISOString(), shift_no: shiftNo });
        store.saveVault(ctx, vault);
        store.appendAudit(ctx, "VAULT_PREVIEW_AUDITED", vaultId, { shift_no: shiftNo });

        const dec = envelopeDecrypt(ctx.school_id, sp.envelope, masterKey);
        return jsonRes(res, 200, {
          ok: true,
          visibility_mode: vault.visibility_mode,
          zero_preview_verified: vault.seal_manifest.zero_preview_verified,
          preview_audit: vault.seal_manifest.preview_audit,
          shift_no: shiftNo,
          codes: dec.codes
        });
      }

      // Phat de theo ca (Time-Gated Release): chi mo dung ca duoc bam, ca khac van SEALED
      if (m === "POST" && /^\/v1\/vaults\/[^/]+\/release-shift$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = store.getVault(ctx, vaultId);
        if (!vault) return jsonRes(res, 404, { error: "VAULT_NOT_FOUND" });
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "homeroom") && !hasScope(ctx, "school_admin") && vault.created_by !== ctx.uid) {
          return jsonRes(res, 403, { error: "FORBIDDEN_RELEASE" });
        }
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack) return jsonRes(res, 404, { error: "SHIFT_NOT_FOUND" });
        targetPack.state = "RELEASED";
        targetPack.released_at = new Date().toISOString();
        targetPack.released_by = ctx.uid;
        store.saveVault(ctx, vault);
        store.appendAudit(ctx, "VAULT_SHIFT_RELEASED", vaultId, { shift_no: shiftNo });
        // Giam thi bam phat de VAN MU NOI DUNG — chi nhan bien lai trang thai
        return jsonRes(res, 200, { ok: true, vault_id: vaultId, shift_no: shiftNo, state: "RELEASED" });
      }

      // Dap kinh 2 chia khan cap (Break-Glass): CHI hoat dong SAU khi da Phat de, can 2 tai khoan khac nhau
      if (m === "POST" && /^\/v1\/vaults\/[^/]+\/break-glass$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = store.getVault(ctx, vaultId);
        if (!vault) return jsonRes(res, 404, { error: "VAULT_NOT_FOUND" });
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "school_admin")) {
          return jsonRes(res, 403, { error: "FORBIDDEN_BREAK_GLASS" });
        }
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const reason = String(body.reason || "").trim();
        if (reason.length < 6) return jsonRes(res, 400, { error: "REASON_REQUIRED" });

        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack || targetPack.state !== "RELEASED") {
          return jsonRes(res, 409, { error: "BREAK_GLASS_ONLY_AFTER_RELEASE" });
        }

        const existing = vault.break_glass_approvals.filter(x => x.shift_no === shiftNo);
        if (!existing.some(x => x.uid === ctx.uid)) {
          vault.break_glass_approvals.push({ shift_no: shiftNo, uid: ctx.uid, reason, at: new Date().toISOString() });
          store.saveVault(ctx, vault);
          store.appendAudit(ctx, "BREAK_GLASS_APPROVAL", vaultId, { shift_no: shiftNo, reason });
        }

        const distinctSigners = [...new Set(vault.break_glass_approvals.filter(x => x.shift_no === shiftNo).map(x => x.uid))];
        if (distinctSigners.length < 2) {
          return jsonRes(res, 202, { ok: true, status: "AWAITING_SECOND_KEY", signers: distinctSigners.length });
        }

        const dec = envelopeDecrypt(ctx.school_id, targetPack.envelope, masterKey);
        store.appendAudit(ctx, "BREAK_GLASS_UNLOCKED", vaultId, { shift_no: shiftNo, signers: distinctSigners, reason });
        return jsonRes(res, 200, { ok: true, status: "UNLOCKED_WITH_2_KEYS", signers: distinctSigners, codes: dec.codes });
      }

      // ---- 5. EXAM SESSIONS (SINGLE LEASE + TRANSFER PIN 6 SO + WATERMARK + SERVER GRADING) ----
      if (m === "POST" && p === "/v1/sessions/start") {
        const body = await readJsonBody(req);
        const vault = store.getVault(ctx, body.vault_id);
        if (!vault) return jsonRes(res, 404, { error: "VAULT_NOT_FOUND" });
        const shiftNo = Number(body.shift_no ?? 1);
        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack || targetPack.state !== "RELEASED") {
          return jsonRes(res, 403, { error: "SHIFT_NOT_RELEASED" });
        }
        const dec = envelopeDecrypt(ctx.school_id, targetPack.envelope, masterKey);
        const codeIdx = Math.abs(parseInt(sha256Hex(body.student_sbd || ctx.uid).slice(0, 8), 16)) % dec.codes.length;
        const chosenCode = dec.codes[codeIdx];

        const sessionId = crypto.randomUUID();
        const leaseId = crypto.randomUUID();
        const watermarkCode = buildForensicWatermark(ctx.school_id, vault.vault_id, shiftNo, body.student_sbd || ctx.uid, sessionId);
        const sess = store.saveSession(ctx, {
          session_id: sessionId,
          vault_id: vault.vault_id,
          shift_no: shiftNo,
          exam_code: chosenCode.exam_code,
          student_sbd: body.student_sbd || ctx.uid,
          class_id: body.class_id || "UNKNOWN",
          active_lease_id: leaseId,
          watermark_code: watermarkCode,
          extra_time_sec: 0,
          draft_answers: {},
          transfer_pin_hash: null,
          transfer_pin_exp: null,
          status: "ACTIVE",
          started_at: new Date().toISOString()
        });

        // Chi gui noi dung sach (0 BYTE dap an / HDG) xuong may thi sinh
        return jsonRes(res, 201, {
          ok: true,
          session_id: sess.session_id,
          lease_id: leaseId,
          exam_code: chosenCode.exam_code,
          watermark_code: watermarkCode,
          duration_sec: Number(vault.policy_snapshot.duration_min || 45) * 60,
          questions: chosenCode.clean_questions
        });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/heartbeat$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = store.getSession(ctx, sessionId);
        if (!sess) return jsonRes(res, 404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.active_lease_id !== body.lease_id) {
          return jsonRes(res, 409, { error: "SESSION_LEASE_REVOKED" });
        }
        sess.draft_answers = { ...sess.draft_answers, ...(body.draft_answers || {}) };
        store.saveSession(ctx, sess);
        return jsonRes(res, 200, { ok: true, extra_time_sec: sess.extra_time_sec });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/transfer-pin$/.test(p)) {
        if (!hasScope(ctx, "proctor") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return jsonRes(res, 403, { error: "FORBIDDEN_TRANSFER_PIN" });
        }
        const sessionId = p.split("/")[3];
        const sess = store.getSession(ctx, sessionId);
        if (!sess) return jsonRes(res, 404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        const pin = String(100000 + crypto.randomInt(900000));
        sess.transfer_pin_hash = sha256Hex(pin);
        sess.transfer_pin_exp = Date.now() + 60 * 1000;
        const addSec = Math.max(0, Number(body.compensate_sec || 0));
        sess.extra_time_sec = Number(sess.extra_time_sec || 0) + addSec;
        store.saveSession(ctx, sess);
        store.appendAudit(ctx, "SESSION_TRANSFER_PIN_ISSUED", sessionId, { compensate_sec: addSec });
        return jsonRes(res, 200, { ok: true, pin, expires_in_sec: 60, extra_time_sec: sess.extra_time_sec });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/claim-transfer$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = store.getSession(ctx, sessionId);
        if (!sess) return jsonRes(res, 404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (!sess.transfer_pin_hash || Date.now() > Number(sess.transfer_pin_exp || 0)) {
          return jsonRes(res, 410, { error: "TRANSFER_PIN_EXPIRED" });
        }
        if (sha256Hex(String(body.pin || "")) !== sess.transfer_pin_hash) {
          return jsonRes(res, 403, { error: "INVALID_TRANSFER_PIN" });
        }
        const newLeaseId = crypto.randomUUID();
        sess.active_lease_id = newLeaseId;
        sess.transfer_pin_hash = null;
        sess.transfer_pin_exp = null;
        store.saveSession(ctx, sess);
        store.appendAudit(ctx, "SESSION_TRANSFERRED", sessionId, { student_sbd: sess.student_sbd });
        return jsonRes(res, 200, {
          ok: true,
          lease_id: newLeaseId,
          draft_answers: sess.draft_answers,
          extra_time_sec: sess.extra_time_sec,
          watermark_code: sess.watermark_code
        });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/submit$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = store.getSession(ctx, sessionId);
        if (!sess) return jsonRes(res, 404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.active_lease_id !== body.lease_id) {
          return jsonRes(res, 409, { error: "SESSION_LEASE_REVOKED" });
        }
        const vault = store.getVault(ctx, sess.vault_id);
        const targetPack = sess.shift_no === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === sess.shift_no);
        const dec = envelopeDecrypt(ctx.school_id, targetPack.envelope, masterKey);
        const codePack = dec.codes.find(c => c.exam_code === sess.exam_code);

        const finalAnswers = { ...sess.draft_answers, ...(body.answers || {}) };
        const keysByQid = {};
        for (const qid of codePack.question_ids) {
          const b = store.getInternalQuestionBundle(ctx, qid);
          if (b) keysByQid[qid] = b.keys;
        }
        const graded = gradeObjectiveSubmission({
          codePack,
          policySnapshot: vault.policy_snapshot,
          keysByQid,
          studentAnswers: finalAnswers
        });

        sess.status = "SUBMITTED";
        sess.submitted_at = new Date().toISOString();
        store.saveSession(ctx, sess);

        const phachId = "PH-" + sha256Hex(`${ctx.school_id}|${sessionId}|${sess.student_sbd}`).slice(0, 8).toUpperCase();
        const sub = store.saveSubmission(ctx, {
          submission_id: crypto.randomUUID(),
          session_id: sessionId,
          vault_id: sess.vault_id,
          student_sbd: sess.student_sbd,
          class_id: sess.class_id,
          phach_id: phachId,
          ...graded,
          submitted_at: sess.submitted_at
        });
        store.appendAudit(ctx, "SESSION_SUBMITTED", sub.submission_id, { phach_id: phachId, total_score: sub.total_score });
        return jsonRes(res, 200, { ok: true, submission: sub });
      }

      // ---- 6. INTEROP (VNEDU / SMAS) & HOMEROOM ANALYTICS ----
      if (m === "POST" && p === "/v1/interop/rosters/import") {
        const body = await readJsonBody(req);
        const students = parseRosterCsv(body.csv || "");
        const byClass = new Map();
        for (const st of students) {
          const cid = st.class_id || body.class_id || "DEFAULT";
          if (!byClass.has(cid)) byClass.set(cid, []);
          byClass.get(cid).push(st);
        }
        for (const [cid, list] of byClass.entries()) store.saveRoster(ctx, cid, list);
        return jsonRes(res, 201, { ok: true, imported_students: students.length, classes: [...byClass.keys()] });
      }

      if (m === "GET" && p === "/v1/interop/grades/export") {
        const vaultId = url.searchParams.get("vault_id") || "";
        const classId = url.searchParams.get("class_id") || "";
        const columnType = url.searchParams.get("column") || "GK1";
        const subs = store.listSubmissions(ctx, { vault_id: vaultId || undefined, class_id: classId || undefined });
        const roster = classId ? store.getRoster(ctx, classId) : [];
        const nameMap = Object.fromEntries(roster.map(r => [r.sbd, r.full_name]));
        const rows = subs.map(s => ({ ...s, full_name: nameMap[s.student_sbd] || s.student_sbd }));
        const csv = exportGradesVnEduCsv({ rows, examTitle: vaultId || "EduShield", columnType });
        res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" });
        return res.end(csv);
      }

      if (m === "GET" && /^\/v1\/analytics\/homeroom\/[^/]+$/.test(p)) {
        const classId = decodeURIComponent(p.split("/")[4]);
        const subs = store.listSubmissions(ctx, { class_id: classId });
        const byUnit = {};
        const byStudent = {};
        for (const s of subs) {
          if (!byStudent[s.student_sbd]) byStudent[s.student_sbd] = { student_sbd: s.student_sbd, scores: [] };
          byStudent[s.student_sbd].scores.push({ vault_id: s.vault_id, total_score: s.total_score });
          for (const b of s.breakdown || []) {
            const unit = Array.isArray(b.folder_path) ? b.folder_path.join(" / ") : "Chung";
            if (!byUnit[unit]) byUnit[unit] = { unit, earned: 0, max: 0, count: 0 };
            if (b.earned != null) {
              byUnit[unit].earned += Number(b.earned);
              byUnit[unit].max += Number(b.max || 0);
              byUnit[unit].count++;
            }
          }
        }
        // Chi tra thong ke diem & muc do dat don vi kien thuc — 0 BYTE noi dung de
        return jsonRes(res, 200, {
          ok: true,
          class_id: classId,
          submission_count: subs.length,
          students: Object.values(byStudent),
          knowledge_units: Object.values(byUnit).map(u => ({
            ...u,
            mastery_pct: u.max > 0 ? Math.round((u.earned / u.max) * 100) : 0
          }))
        });
      }

      if (m === "GET" && p === "/v1/audit-logs") {
        const targetId = url.searchParams.get("target_id") || null;
        return jsonRes(res, 200, { ok: true, logs: store.listAuditLogs(ctx, targetId) });
      }

      return jsonRes(res, 404, { error: "NOT_FOUND" });
    } catch (err) {
      return jsonRes(res, err.status || 500, { error: err.message || "INTERNAL_ERROR" });
    }
  });

  return server;
}

const isDirect = process.argv[1] && process.argv[1].endsWith("server.js");
if (isDirect) {
  const port = Number(process.env.PORT || 8787);
  const srv = createCloudCoreServer();
  srv.listen(port, "0.0.0.0", () => {
    console.log(`[EduShield Cloud Core v7.0] Listening on http://0.0.0.0:${port}`);
  });
}