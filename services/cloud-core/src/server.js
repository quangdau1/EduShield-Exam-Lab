import http from "node:http";
import { buildCorsHeaders, jsonRes, readJsonBody, sanitizeCsvCell, hasScope, isSpecialistForSubject, createSlidingRateLimiter } from "./middleware/guards.js";
import { createAsyncGradingPool, createEssayReconciler } from "./workers/grading-pool.js";
import { createQueueGate, normalizeQueuePolicy } from "./queue-gate.js";
import { createPlatformService } from "./modules/platform/service.js";
import { handlePlatformRoutes } from "./modules/platform/routes.js";
import { createSaasService } from "./modules/saas/service.js";
import { handlePublicSaasRoutes, handleSaasRoutes } from "./modules/saas/routes.js";
import { createAuthService } from "./modules/auth/service.js";
import { handlePublicAuthRoutes, handleProtectedAuthRoutes } from "./modules/auth/routes.js";
import { createStudentBankService } from "./modules/student-bank/service.js";
import { handleStudentBankRoutes } from "./modules/student-bank/routes.js";
import { planAdaptiveProctorDuties } from "./modules/council/adaptive-duty-guard.js";
import { createMatrixService } from "./modules/matrix/service.js";
import { handleMatrixRoutes } from "./modules/matrix/routes.js";
import { computeIncidentRecovery, buildQrSheetManifest } from "./modules/exam/blind-vault-guard.js";
import { createRegradeService } from "./modules/reports/regrade-service.js";
import crypto from "node:crypto";
import { verifyEspkg } from "../../../packages/core/schema-v2.js";
import { buildSchoolPolicyJson } from "../../../packages/core/curriculum-gdpt2018.js";
import {
  sha256Hex,
  canonicalJson,
  signJwt,
  verifyJwt,
  envelopeEncrypt,
  envelopeDecrypt,
  unwrapShiftDek,
  buildForensicWatermark
} from "./crypto.js";
import { MemoryRlsStore } from "./store-rls.js";
import { assembleMultiShiftVaults, assembleDirectWordPacks, assembleDirectWordMatrixMix } from "./assembler.js";
import { gradeObjectiveSubmission } from "./grader.js";
import {
  makeSubjectGroupKey, isSchoolExamAdmin, getUserSubjectGroups, getUserTeachingScopes,
  canTeacherAccessTier3Scope, isMemberOfSubjectGroup, evaluateGroupConsensus,
  formatTierQuestionBundle, buildUsageExclusionSet, createErrorReportEntry,
  computeQuestionContentHash,
  isTreeAdminForSubjectGroup
} from "./qbank-3tier.js";
import { INTEROP_PROFILES, parseRosterCsv, exportGradesVnEduCsv, exportGradesByProfileCsv, formatScoreDecimal } from "./interop.js";
import { parseStructuredRubricFromHdg } from "../../../packages/core/rubric-parser.js";
import { mergeCompositeAnswer, processScanBatch, evaluateEssayJobAsync } from "./essay-engine.js";
import { FirebaseAuthBridge } from "./firebase-auth.js";
import { createConfiguredStorage } from "./store-factory.js";
import { recomputeVaultItemAnalytics } from "./analytics.js";
import {
  buildSecurityPolicy,
  publicSecurityPolicy,
  computeRollingBeacon,
  verifyRollingBeacon,
  isIpInAllowlist,
  verifySebHeader,
  generateHbNonce,
  generateSessionHoneypot,
  checkHoneypotHit,
  mergeEvidenceDelta
} from "./integrity-v87.js";
import { runVaultPsychometrics, extractSessionMetrics, computeUpdatedBaseline } from "./psychometrics-v87.js";

const DEFAULT_SCORING_POLICY = {
  mc_pts: 0.25,
  tf_mode: "progressive",
  tf_steps: [0.1, 0.25, 0.5, 1.0],
  tf_max_pts: 1.0,
  short_pts: 0.5,
  essay_pts: 1.0
};

function makeRoomCode(vaultId) {
  const h = sha256Hex("RC|" + String(vaultId)).toUpperCase();
  const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += alpha[parseInt(h.slice(i * 2, i * 2 + 2), 16) % alpha.length];
  return "ES-" + code;
}

function makeVisualSeal(vault) {
  const src = (vault && vault.seal_manifest && (vault.seal_manifest.manifest_hash || vault.seal_manifest.bundle_sha256)) || (vault && vault.vault_id) || "00000000";
  const h = sha256Hex("SEAL|" + String(src)).toUpperCase();
  return "🛡️ " + h.slice(0, 4) + "-" + h.slice(4, 8);
}

function describeAuditVietnamese(ev) {
  const a = String(ev.action || "").toUpperCase();
  const d = ev.detail || ev.detail_json || {};
  let icon = "📌", text = a;
  if (a.includes("ASSEMBLE") || a.includes("SEAL") || a.includes("VAULT_CREATE")) { icon = "🔐"; text = `Niêm phong Két sắt (${d.visibility_mode || "STRICT_BLIND"}) • 0 byte đề lộ ra trình duyệt`; }
  else if (a.includes("PREVIEW")) { icon = "👁️"; text = `Xem trước đề có kiểm toán (Ca ${d.shift_no || 1})`; }
  else if (a.includes("RELEASE")) { icon = "🚀"; text = `Mở khóa & phát đề Ca ${d.shift_no || 1} cho phòng thi`; }
  else if (a.includes("BREAK_GLASS") && (a.includes("OPEN") || d.unlocked)) { icon = "🚨"; text = `Mở Đập kính thành công (2/2 chìa đã ký) — Ca ${d.shift_no || 1}`; }
  else if (a.includes("BREAK_GLASS")) { icon = "🔑"; text = `Yêu cầu Đập kính chìa 1/2 — Lý do: ${d.reason || "khẩn cấp"}`; }
  else if (a.includes("TRANSFER_PIN")) { icon = "🆘"; text = `Giám thị cấp mã cứu hộ đổi máy (+${d.compensate_sec || 0}s bù giờ)`; }
  else if (a.includes("TRANSFER")) { icon = "🔄"; text = `Thí sinh chuyển máy thành công — đã khóa máy cũ & giữ nguyên bài nháp`; }
  else if (a.includes("CALIBRAT")) { icon = "✨"; text = `Tự học chuẩn chấm từ ${d.calibrated_from || 3} bài đầu & hiệu chuẩn ${d.recalibrated_remaining || 0} bài còn lại`; }
  else if (a.includes("REVIEW")) { icon = "✅"; text = `Chốt điểm Tự luận rọc phách (${d.final_score ?? ""}đ)`; }
  else if (a.includes("SCAN")) { icon = "🖨️"; text = `Xử lý lô Scan QR Phách (${d.stitched || d.total_pages || 0} bài/trang)`; }
  else if (a.includes("RELAY")) { icon = "📡"; text = `Đồng bộ bài thi từ Trạm Đệm LAN (đã xác thực SHA-256)`; }
  const ts = ev.created_at ? new Date(ev.created_at) : new Date();
  const hh = String(ts.getHours()).padStart(2, "0");
  const mm = String(ts.getMinutes()).padStart(2, "0");
  return { ts: ts.toISOString(), time_str: `${hh}:${mm}`, icon, action: a, message: text, actor_uid: ev.actor_uid || "" };
}

function buildExplainableEvaluation(job, ansBody, keyRow) {
  const existing = (job && job.evaluation && Array.isArray(job.evaluation.criteria_scores) && job.evaluation.criteria_scores) ||
    (Array.isArray(job && job.criteria_scores) && job.criteria_scores) ||
    (Array.isArray(job && job.criteria_breakdown) && job.criteria_breakdown) || [];
  if (existing.length) return { criteria_scores: existing };
  const rubric = keyRow && keyRow.structured_rubric;
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) return { criteria_scores: [] };
  const lowBody = String(ansBody || "").toLowerCase();
  const criteria_scores = rubric.criteria.map(c => {
    const kws = Array.isArray(c.keywords) ? c.keywords : [];
    const hitKw = kws.find(k => lowBody.includes(String(k).toLowerCase()));
    const matched = Boolean(hitKw) && !job.prompt_injection;
    return {
      criterion_id: c.id || c.label,
      label: c.label || c.id,
      max: Number(c.max_pts || 0),
      score: matched ? Number(c.max_pts || 0) : 0,
      evidence: matched ? `Tìm thấy "${hitKw}" trong bài làm` : (job.prompt_injection ? "Bị treo do cờ thao túng AI" : "Chưa thấy ý này trong bài làm")
    };
  });
  return { criteria_scores };
}

export function createCloudCoreServer({
  store = new MemoryRlsStore(),
  jwtSecret = process.env.JWT_SECRET || "dev-edushield-v7-jwt-secret",
  masterKey = process.env.KMS_MASTER_KEY || "dev-edushield-v7-master-kms-key-32b",
  aiProvider = undefined,
  storage = null,
  firebaseAuth = new FirebaseAuthBridge(),
  allowedOrigins = (process.env.NODE_ENV === "production" ? (process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",").map(s => s.trim()).filter(Boolean) : ["https://edushield-exam-edu.web.app", "https://edushield-exam-edu.firebaseapp.com"]) : ["*"]),
  runtimeInfo = { store_mode: "memory_rls", storage_mode: "local_disk_cas", ai_provider: "local_deterministic_rubric" },
  readinessCheck = async () => ({ ready: true }),
  onDeliverOtp = null
} = {}) {
  if (process.env.NODE_ENV === "production") {
    if (!jwtSecret || jwtSecret === "dev-edushield-v7-jwt-secret" || String(jwtSecret).length < 16) {
      throw new Error("INSECURE_PRODUCTION_SECRET: JWT_SECRET must be set to a strong secret in production");
    }
    if (!masterKey || masterKey === "dev-edushield-v7-master-kms-key-32b" || String(masterKey).length < 16) {
      throw new Error("INSECURE_PRODUCTION_SECRET: KMS_MASTER_KEY must be set to a strong secret in production");
    }
  }
  const objStorage = storage || createConfiguredStorage();
  const gradingPool = createAsyncGradingPool(4, { maxRetries: 3, baseBackoffMs: 40 });
  const failLimiter = createSlidingRateLimiter({ windowMs: 60000, maxFailures: 12 });
  const queueGate = createQueueGate({ secret: jwtSecret });
  const platformService = createPlatformService({ pgPool: store && store.pool ? store.pool : null });
  const authService = createAuthService({ pgPool: store && store.pool ? store.pool : null, resetPepper: jwtSecret, onDeliverOtp });
  const saasService = createSaasService({ pgPool: store && store.pool ? store.pool : null, platformService, authService });
  const studentBankService = createStudentBankService({ pgPool: store && store.pool ? store.pool : null });
  const matrixService = createMatrixService({ pgPool: store && store.pool ? store.pool : null });
  const regradeService = createRegradeService({ pgPool: store && store.pool ? store.pool : null });
  const vaultQueuePolicyCache = new Map(); // vault_id -> { exp, policy }
  const sessionQueueMetaCache = new Map(); // session_id -> { exp, vault_id, shift_no, server_deadline_ms, active_lease_id }
  const setCacheWithCap = (map, key, val, maxCap = 12000) => {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    if (map.size > maxCap) {
      const now = Date.now();
      for (const [k, v] of map.entries()) {
        if (v && v.exp && v.exp <= now) map.delete(k);
        if (map.size <= maxCap) break;
      }
      while (map.size > maxCap) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === undefined) break;
        map.delete(oldestKey);
      }
    }
  };

  // ---- v8.6: Security sanitizer + Short-TTL RAM Caches (khu N+1 & giam tai JOIN/SUBMIT 5-8x) ----
  function parseTfBool(v) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1;
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return s === "true" || s === "1" || s === "d" || s === "đ" || s === "đúng" || s === "dung" || s === "t";
}

function parseTfFromHdgFallback(hdgHtml, expectedLen = 4) {
  const plain = String(hdgHtml || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!plain) return null;
  const mSeq = plain.match(/(?:đáp án|dap an|kq|kết quả)\s*[:.]?\s*([đdsĐDS]{2,6})(?=$|[\s.,;)\]])/i);
  if (mSeq) {
    return mSeq[1].split("").map(ch => ch.toUpperCase() === "D" || ch.toUpperCase() === "Đ");
  }
  const letters = ["a", "b", "c", "d", "e", "f"].slice(0, Math.max(4, expectedLen || 4));
  const out = [];
  let hits = 0;
  for (const k of letters) {
    const re = new RegExp("(?:^|[\\n\\s.;,(])" + k + "[)\\.:\\-]+\\s*[^\\n]{0,200}?(?:^|[\\s:(\\[.,;\\-])(đúng|dung|sai)(?=$|[\\s.,;:)\\]])", "i");
    const m = plain.match(re);
    if (m) {
      hits++;
      out.push(/^đ|^d/i.test(m[1]));
    } else {
      out.push(false);
    }
  }
  return hits >= 2 ? out.slice(0, expectedLen || 4) : null;
}

function resolveWordTfAnswers(rawTf, tfAnswersIn, hdgHtml = "") {
  const stmts = Array.isArray(rawTf) ? rawTf : [];
  let fromTfIn = null;
  if (Array.isArray(tfAnswersIn) && tfAnswersIn.length) {
    fromTfIn = tfAnswersIn.map(parseTfBool);
  } else if (tfAnswersIn && typeof tfAnswersIn === "object") {
    const keys = stmts.length
      ? stmts.map((s, i) => String((s && s.key) || ["a", "b", "c", "d"][i] || i).toLowerCase())
      : Object.keys(tfAnswersIn);
    if (keys.length) fromTfIn = keys.map(k => parseTfBool(tfAnswersIn[k] ?? tfAnswersIn[k.toUpperCase()]));
  }
  const fromStmts = stmts.length
    ? stmts.map(s => Boolean(s && (parseTfBool(s.is_true) || parseTfBool(s.ans) || parseTfBool(s.correct))))
    : null;

  if (fromTfIn && fromTfIn.some(Boolean)) return fromTfIn;
  if (fromStmts && fromStmts.some(Boolean)) return fromStmts;
  const fromHdg = parseTfFromHdgFallback(hdgHtml, (fromTfIn && fromTfIn.length) || stmts.length || 4);
  if (fromHdg && fromHdg.some(Boolean)) return fromHdg;
  return fromTfIn || fromStmts || [];
}

function stripOptionSecrets(qType, opts) {
    if (!Array.isArray(opts)) return opts || [];
    if (String(qType || "").toLowerCase() === "tf") {
      return opts.map((st, idx) => {
        if (st && typeof st === "object") {
          const { is_true, ans, answer, correct, ...safe } = st;
          return { key: safe.key || String.fromCharCode(97 + idx), ...safe };
        }
        return st;
      });
    }
    return opts;
  }
  function sanitizeQuestionsForStudent(questions) {
    if (!Array.isArray(questions)) return [];
    return questions.map(q => {
      if (!q || typeof q !== "object") return q;
      const { correct_index, short_answer, tf_answers, accepted, answer_payload, hdg, hdg_html, ...rest } = q;
      return {
        ...rest,
        options_json: stripOptionSecrets(q.q_type || q.type, q.options_json)
      };
    });
  }
  const decryptedPackCache = new Map();
  const shiftKeysCache = new Map();
  const releasedRoomCache = new Map();
  const rosterCache = new Map();
  function cacheSetBounded(map, key, val, maxSize = 250) {
    if (map.size >= maxSize) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, val);
  }
  function getDecryptedShiftPack(schoolId, vaultId, shiftNo, targetPack) {
    const envTag = (targetPack && targetPack.envelope && (targetPack.envelope.tag || targetPack.envelope.iv)) || "";
    const k = `${schoolId}:${vaultId}:${shiftNo}:${envTag}`;
    const now = Date.now();
    const hit = decryptedPackCache.get(k);
    if (hit && hit.exp > now) return hit;
    const dec = envelopeDecrypt(schoolId, targetPack.envelope, masterKey);
    const codes = (dec.codes || []).map(cp => ({
      ...cp,
      clean_questions: sanitizeQuestionsForStudent(cp.clean_questions || [])
    }));
    const byCode = new Map(codes.map(c => [c.exam_code, c]));
    const entry = { exp: now + 5 * 60 * 1000, codes, byCode };
    cacheSetBounded(decryptedPackCache, k, entry);
    return entry;
  }
  async function getShiftKeysMap(ctx, vaultId, shiftNo, questionIds = []) {
    const k = `${ctx.school_id}:${vaultId}:${shiftNo}`;
    const now = Date.now();
    const hit = shiftKeysCache.get(k);
    if (hit && hit.exp > now && questionIds.every(id => Object.prototype.hasOwnProperty.call(hit.keysByQid, id))) {
      return hit.keysByQid;
    }
    const keysByQid = {};
    if (typeof store.getInternalQuestionBundlesBatch === "function") {
      const bundles = await store.getInternalQuestionBundlesBatch(ctx, questionIds);
      for (const qid of questionIds) {
        if (bundles[qid]) keysByQid[qid] = bundles[qid].keys;
      }
    } else {
      for (const qid of questionIds) {
        const b = await store.getInternalQuestionBundle(ctx, qid);
        if (b) keysByQid[qid] = b.keys;
      }
    }
    cacheSetBounded(shiftKeysCache, k, { exp: now + 5 * 60 * 1000, keysByQid });
    return keysByQid;
  }
  async function getCachedRoster(ctx, classId) {
    const k = `${ctx.school_id}:${String(classId || "").trim().toUpperCase()}`;
    const now = Date.now();
    const hit = rosterCache.get(k);
    if (hit && hit.exp > now) return hit.roster;
    const roster = await (store.getRoster ? store.getRoster(ctx, classId) : []) || [];
    cacheSetBounded(rosterCache, k, { exp: now + 30 * 1000, roster });
    return roster;
  }
  function clearAllRuntimeCaches() {
    decryptedPackCache.clear();
    shiftKeysCache.clear();
    releasedRoomCache.clear();
  }
  const submittingLocks = new Map();
  const reconcilePendingEssays = createEssayReconciler({ store, gradingPool, evaluateEssayJobAsync, aiProvider });

  const server = http.createServer(async (req, res) => {
    const corsH = buildCorsHeaders(req, allowedOrigins);
    const apiSecH = {
      ...corsH,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store"
    };
    const reqExtraH = {};
    const sendJson = (st, d) => jsonRes(res, st, d, { ...apiSecH, ...reqExtraH });
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const p = url.pathname;
      const m = req.method || "GET";
      if (m === "OPTIONS") { res.writeHead(204, corsH); return res.end(); }

      if (m === "GET" && p === "/v1/health") {
        return sendJson(200, { ok: true, service: "edushield-cloud-core", version: "7.5.0", ...runtimeInfo });
      }
      if (m === "GET" && p === "/v1/ready") {
        try {
          const chk = await readinessCheck();
          return sendJson(200, { ok: true, ...chk });
        } catch (err) {
          return sendJson(503, { ok: false, ready: false, error: err.message || "NOT_READY" });
        }
      }

      // ---- 0a. v9.0 Module #02: Dang nhap 1 cua & Quen mat khau 2 lop (Public Auth) ----
    if (p.startsWith("/v1/public/")) {
      if (await handlePublicSaasRoutes({ req, m, p, sendJson, saasService })) return;
    }
    if (p === "/v1/auth/login" || p === "/v1/auth/forgot-password/request" || p === "/v1/auth/forgot-password/confirm") {
      const handled = await handlePublicAuthRoutes({ req, res, m, p, sendJson, authService, platformService, store, jwtSecret, failLimiter });
      if (handled) return;
    }

    // ---- 0. CAU NOI FIREBASE AUTH -> CLOUD CORE JWT (KHONG CAN DANG NHAP 2 LAN) ----
      if (m === "POST" && p === "/v1/auth/exchange-firebase") {
        const body = await readJsonBody(req);
        const claims = await firebaseAuth.exchangeToCloudClaims(body.firebase_id_token);
        if (typeof store.ensureTenant === "function") {
          await store.ensureTenant(claims.school_id, claims.school_name || "");
        }
        const access_token = signJwt(claims, jwtSecret, 3600);
        await store.appendAudit(claims, "AUTH_EXCHANGE_FIREBASE", claims.uid, { email: claims.email, scopes_count: claims.scopes.length });
        return sendJson(200, { ok: true, token_type: "Bearer", expires_in: 3600, access_token, claims });
      }

      // ---- 0c. v7.7: VAO THI 1 QUET QR CHIEU LOP (KHONG CAN DANG NHAP JWT TRUOC) ----
      if (m === "POST" && p === "/v1/sessions/join-room") {
        const clientIp = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "local").split(",")[0].trim();
        const rlKey = "join:" + clientIp;
        let rl = failLimiter.isBlocked(rlKey);
        if (rl.blocked) {
          res.setHeader("Retry-After", String(rl.retryAfterSec));
          return sendJson(429, { error: "RATE_LIMITED_TOO_MANY_FAILED_ATTEMPTS", retry_after_sec: rl.retryAfterSec });
        }
        const body = await readJsonBody(req);
        rl = failLimiter.isBlocked(rlKey);
        if (rl.blocked) {
          res.setHeader("Retry-After", String(rl.retryAfterSec));
          return sendJson(429, { error: "RATE_LIMITED_TOO_MANY_FAILED_ATTEMPTS", retry_after_sec: rl.retryAfterSec });
        }
        const rc = String(body.room_code || body.vault_id || "").trim().toUpperCase();
        const sbd = String(body.student_sbd || "").trim();
        if (!rc || !sbd) {
          failLimiter.recordFailure(rlKey);
          return sendJson(400, { error: "MISSING_ROOM_CODE_OR_SBD" });
        }
        const shiftNo = Number(body.shift_no ?? 1);
        const rcCacheKey = `${rc}:${shiftNo}`;
        const cachedRoom = releasedRoomCache.get(rcCacheKey);
        let vault = (cachedRoom && cachedRoom.exp > Date.now()) ? cachedRoom.vault : null;
        if (!vault) {
          vault = await (store.findVaultByRoomCodeGlobal
            ? store.findVaultByRoomCodeGlobal(rc, body.school_id || "")
            : null);
          if (!vault && body.school_id && store.findVaultByRoomCodeGlobal) {
            vault = await store.findVaultByRoomCodeGlobal(rc, "");
          }
        }
        if (!vault) {
          failLimiter.recordFailure(rlKey);
          return sendJson(404, { error: "ROOM_NOT_FOUND" });
        }
        const targetPack = shiftNo === 0 ? vault.reserve_pack : (vault.shift_packs || []).find(x => x.shift_no === shiftNo);
        if (!targetPack || targetPack.state !== "RELEASED") {
          return sendJson(403, { error: "SHIFT_NOT_RELEASED" });
        }
        if (!cachedRoom || cachedRoom.exp <= Date.now()) {
          cacheSetBounded(releasedRoomCache, rcCacheKey, { exp: Date.now() + 30 * 1000, vault });
        }
        const secPol = (vault.policy_snapshot && vault.policy_snapshot.security_policy) || null;
        const addEnh = (secPol && secPol.additive_enhancements) || {};
        if (addEnh.subnet_allowlist && addEnh.subnet_allowlist.length > 0 && !isIpInAllowlist(clientIp, addEnh.subnet_allowlist)) {
          return sendJson(403, { error: "CLIENT_SUBNET_NOT_ALLOWED" });
        }
        if (addEnh.require_seb_config_key_hash && !verifySebHeader(req.headers, addEnh.require_seb_config_key_hash)) {
          return sendJson(403, { error: "SEB_CONFIG_KEY_REQUIRED" });
        }
        if (addEnh.rolling_beacon_30s && !body.queue_ticket) {
          if (!verifyRollingBeacon(secPol.beacon_secret, vault.vault_id, shiftNo, body.room_beacon)) {
            failLimiter.recordFailure(rlKey);
            return sendJson(403, { error: "INVALID_OR_EXPIRED_ROOM_BEACON" });
          }
        }
        const qPol = normalizeQueuePolicy(vault.queue_policy || (vault.seal_manifest && vault.seal_manifest.queue_policy));
        setCacheWithCap(vaultQueuePolicyCache, vault.vault_id, { exp: Date.now() + 60 * 1000, policy: qPol }, 2000);
        const jGate = queueGate.evaluate({
          phase: "JOIN",
          vaultId: vault.vault_id,
          shiftNo,
          actorKey: sbd,
          policyRaw: qPol,
          ticketToken: body.queue_ticket || ""
        });
        if (!jGate.admit) {
          res.setHeader("Retry-After", String(jGate.response.retry_after_sec || 2));
          return sendJson(202, jGate.response);
        }
        const jCtx = {
          uid: "stu_qr_" + sbd,
          school_id: vault.school_id,
          academic_year_id: vault.academic_year_id || "2026-2027",
          scopes: ["student"]
        };
        const classId = String(body.class_id || "UNKNOWN").trim();
        const sbdUp = sbd.toUpperCase();
        const sameSbd = typeof store.listSessionsBySbd === "function"
          ? await store.listSessionsBySbd(jCtx, vault.vault_id, sbd)
          : (await store.listSessions(jCtx, { vault_id: vault.vault_id }) || []).filter(x => String(x.student_sbd || "").trim().toUpperCase() === sbdUp);
        if (sameSbd.some(x => x.status === "SUBMITTED")) {
          return sendJson(409, { error: "ALREADY_SUBMITTED" });
        }
        const activePrev = sameSbd.find(x => x.status === "ACTIVE" || x.status === "IN_PROGRESS");
        if (activePrev) {
          return sendJson(409, { error: "SESSION_ALREADY_ACTIVE_REQUIRE_PROCTOR_RESCUE", session_id: activePrev.session_id });
        }
        const requireRosterFlag = Boolean(vault.require_roster === true || (vault.seal_manifest && vault.seal_manifest.require_roster === true) || body.strict_roster === true);
        let rosterVerified = false;
        try {
          const roster = await getCachedRoster(jCtx, classId);
          if (roster.length) {
            rosterVerified = roster.some(st => String(st.sbd || "").trim().toUpperCase() === sbdUp);
          }
        } catch {}
        if (requireRosterFlag && !rosterVerified) {
          return sendJson(403, { error: "STUDENT_NOT_IN_CLASS_ROSTER" });
        }

        const dec = getDecryptedShiftPack(jCtx.school_id, vault.vault_id, shiftNo, targetPack);
        const codeIdx = Math.abs(parseInt(sha256Hex(sbd).slice(0, 8), 16)) % dec.codes.length;
        const chosenCode = dec.codes[codeIdx];
        const sessionId = crypto.randomUUID();
        const leaseId = crypto.randomUUID();
        const durationMin = Number((vault.policy_snapshot && vault.policy_snapshot.duration_min) || vault.duration_min || 45);
        const serverDeadlineMs = Date.now() + durationMin * 60 * 1000;
        const watermarkCode = buildForensicWatermark(jCtx.school_id, vault.vault_id, shiftNo, sbd, sessionId);
        const phachId = "PH-" + sha256Hex(`${jCtx.school_id}|${sessionId}|${sbd}`).slice(0, 8).toUpperCase();
        await store.saveSession(jCtx, {
          session_id: sessionId,
          vault_id: vault.vault_id,
          shift_no: shiftNo,
          exam_code: chosenCode.exam_code,
          student_sbd: sbd,
          class_id: classId,
          active_lease_id: leaseId,
          watermark_code: watermarkCode,
          phach_id: phachId,
          extra_time_sec: 0,
          server_deadline_ms: serverDeadlineMs,
          last_heartbeat_at: new Date().toISOString(),
          answered_count: 0,
          draft_answers: {},
          draft_essay_answers: {},
          transfer_pin_hash: null,
          transfer_pin_exp: null,
          status: "ACTIVE",
          started_at: new Date().toISOString()
        });
        setCacheWithCap(sessionQueueMetaCache, sessionId, {
          exp: Math.max(Date.now() + 3600000, serverDeadlineMs + 900000),
          vault_id: vault.vault_id,
          shift_no: shiftNo,
          server_deadline_ms: serverDeadlineMs,
          active_lease_id: leaseId
        }, 12000);
        const initHbNonce = generateHbNonce();
        const hpObj = (addEnh.ai_dom_honeypot !== false && body.screen_reader_exempt !== true)
          ? generateSessionHoneypot(sessionId, sbd)
          : { token: "", snippet: "" };
        await store.upsertEvidenceLedger(jCtx, {
          session_id: sessionId,
          vault_id: vault.vault_id,
          student_sbd: sbd,
          last_ev_seq: 0,
          last_ev_head: "GENESIS",
          expected_hb_nonce: initHbNonce,
          honeypot_token: hpObj.token
        });
        const student_token = signJwt({ ...jCtx, bound_session_id: sessionId }, jwtSecret, Math.max(3600, durationMin * 60 + 1800));
        return sendJson(201, {
          ok: true,
          joined_via: "QR_ROOM_CODE",
          roster_verified: rosterVerified,
          student_token,
          session_id: sessionId,
          lease_id: leaseId,
          vault_id: vault.vault_id,
          room_code: vault.room_code || (vault.seal_manifest && vault.seal_manifest.room_code) || rc,
          exam_code: chosenCode.exam_code,
          watermark_code: watermarkCode,
          phach_id: phachId,
          duration_min: durationMin,
          duration_sec: durationMin * 60,
          server_deadline_ms: serverDeadlineMs,
          queue_policy: qPol,
          security_policy: publicSecurityPolicy(secPol),
          hb_nonce: initHbNonce,
          honeypot_snippet: hpObj.snippet,
          questions: chosenCode.clean_questions
        });
      }

      // ---- 0b. v7.6: DOI MAY 1 QUET QR / SBD + PIN 6 SO (KHONG CAN SESSION_ID HAY DANG NHAP LAI) ----
      if (m === "POST" && p === "/v1/sessions/claim-by-sbd") {
        const cIp = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "local").split(",")[0].trim();
        const cKey = "claim:" + cIp;
        let cRl = failLimiter.isBlocked(cKey);
        if (cRl.blocked) {
          res.setHeader("Retry-After", String(cRl.retryAfterSec));
          return sendJson(429, { error: "RATE_LIMITED_TOO_MANY_FAILED_ATTEMPTS", retry_after_sec: cRl.retryAfterSec });
        }
        const body = await readJsonBody(req);
        cRl = failLimiter.isBlocked(cKey);
        if (cRl.blocked) {
          res.setHeader("Retry-After", String(cRl.retryAfterSec));
          return sendJson(429, { error: "RATE_LIMITED_TOO_MANY_FAILED_ATTEMPTS", retry_after_sec: cRl.retryAfterSec });
        }
        let authSchool = body.school_id || "";
        const authHdr = String(req.headers.authorization || "");
        if (authHdr.startsWith("Bearer ")) {
          try {
            const c = verifyJwt(authHdr.slice(7).trim(), jwtSecret);
            if (c && c.school_id) authSchool = c.school_id;
          } catch {}
        }
        const sess = await store.findSessionForPinTransfer({
          school_id: authSchool || undefined,
          vault_id: body.vault_id || "",
          room_code: body.room_code || "",
          student_sbd: body.student_sbd || ""
        });
        if (!sess) return sendJson(404, { error: "ACTIVE_SESSION_NOT_FOUND_FOR_SBD" });
        const rCtx = { uid: "stu_rescue_" + sess.student_sbd, school_id: sess.school_id, academic_year_id: "2026-2027", scopes: ["student"] };
        const pinStr = String(body.pin || "").trim();
        if (!sess.transfer_pin_hash || !sess.transfer_pin_exp || Date.now() > new Date(sess.transfer_pin_exp).getTime()) {
          return sendJson(400, { error: "TRANSFER_PIN_EXPIRED_OR_MISSING" });
        }
        if (sha256Hex(pinStr) !== sess.transfer_pin_hash) {
          sess.transfer_pin_attempts = Number(sess.transfer_pin_attempts || 0) + 1;
          if (sess.transfer_pin_attempts >= 5) {
            sess.transfer_pin_hash = null;
            sess.transfer_pin_exp = null;
          }
          await store.saveSession(rCtx, sess);
          failLimiter.recordFailure(cKey);
          return sendJson(403, { error: "INVALID_TRANSFER_PIN", locked: sess.transfer_pin_attempts >= 5 });
        }
        const newLease = crypto.randomUUID();
        sess.active_lease_id = newLease;
        sess.transfer_pin_hash = null;
        sess.transfer_pin_exp = null;
        sess.transfer_pin_attempts = 0;
        await store.saveSession(rCtx, sess);
        await store.appendAudit(rCtx, "SESSION_TRANSFERRED", sess.vault_id, { session_id: sess.session_id, student_sbd: sess.student_sbd, mode: "SBD_PIN_RESCUE" });

        let resumeQuestions = [];
        let durationMin = 45;
        let roomCode = "";
        try {
          const v = await store.getVault(rCtx, sess.vault_id);
          if (v) {
            durationMin = Number((v.policy_snapshot && v.policy_snapshot.duration_min) || v.duration_min || 45);
            roomCode = v.room_code || (v.seal_manifest && v.seal_manifest.room_code) || makeRoomCode(v.vault_id);
          }
          const tp = v && (sess.shift_no === 0 ? v.reserve_pack : (v.shift_packs || []).find(x => x.shift_no === sess.shift_no));
          if (tp && tp.envelope) {
            const dec = getDecryptedShiftPack(rCtx.school_id, sess.vault_id, sess.shift_no, tp);
            const cp = dec.byCode.get(sess.exam_code);
            if (cp && Array.isArray(cp.clean_questions)) resumeQuestions = cp.clean_questions;
          }
        } catch {}
        const phachId = sess.phach_id || ("PH-" + sha256Hex(`${rCtx.school_id}|${sess.session_id}|${sess.student_sbd}`).slice(0, 8).toUpperCase());
        const student_token = signJwt({ ...rCtx, bound_session_id: sess.session_id }, jwtSecret, 7200);
        return sendJson(200, {
          ok: true,
          session_id: sess.session_id,
          lease_id: newLease,
          student_token,
          vault_id: sess.vault_id,
          room_code: roomCode,
          shift_no: sess.shift_no,
          exam_code: sess.exam_code,
          student_sbd: sess.student_sbd,
          class_id: sess.class_id,
          duration_min: durationMin,
          phach_id: phachId,
          extra_time_sec: Number(sess.extra_time_sec || 0),
          server_deadline_ms: Number(sess.server_deadline_ms || (Date.now() + durationMin * 60000)) + Number(sess.extra_time_sec || 0) * 1000,
          draft_answers: sess.draft_answers || {},
          watermark_code: sess.watermark_code,
          questions: resumeQuestions
        });
      }

      // Zero-Trust JWT Auth: chi lay school_id/uid/scopes tu Token da ky, bo qua moi school_id tu client
      const auth = String(req.headers.authorization || "");
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const ctx = verifyJwt(token, jwtSecret);
      if (!ctx) return sendJson(401, { error: "UNAUTHORIZED" });
    if (ctx.tv !== undefined && !(await authService.isTokenVersionValid(ctx.uid, ctx.tv))) {
      return sendJson(401, { ok: false, error: "TOKEN_REVOKED" });
    }
      if (ctx.bound_session_id) {
        if (m === "POST" && p === "/v1/sessions/start") {
          return sendJson(403, { error: "TOKEN_BOUND_TO_SINGLE_SESSION" });
        }
        const mBound = p.match(/^\/v1\/sessions\/([^/]+)\//);
        if (mBound && mBound[1] !== ctx.bound_session_id) {
          return sendJson(403, { error: "TOKEN_SESSION_MISMATCH" });
        }
      }

      // v9.0 Module #02: Protected Auth (/v1/auth/me, change-password, accounts, admin reset code)
    if (p.startsWith("/v1/auth/")) {
      const handled = await handleProtectedAuthRoutes({ req, m, p, ctx, sendJson, authService, platformService, store, jwtSecret });
      if (handled) return;
    }
    // v9.0 Module #12: Regrade Workflow (/v1/regrade/requests)
    if (m === "GET" && p === "/v1/regrade/requests") {
      if (!ctx.school_id) return sendJson(400, { ok: false, error: "SCHOOL_CONTEXT_REQUIRED" });
      const list = await regradeService.list(ctx.school_id);
      return sendJson(200, { ok: true, requests: list });
    }
    if (m === "POST" && p === "/v1/regrade/requests") {
      if (!ctx.school_id) return sendJson(400, { ok: false, error: "SCHOOL_CONTEXT_REQUIRED" });
      const body = await readJsonBody(req);
      const reqRow = await regradeService.create(ctx.school_id, body);
      return sendJson(201, { ok: true, request: reqRow });
    }
    const mRg = p.match(/^\/v1\/regrade\/requests\/([^/]+)\/resolve$/);
    if (m === "POST" && mRg) {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead")) {
        return sendJson(403, { ok: false, error: "REGRADE_REVIEWER_REQUIRED" });
      }
      const body = await readJsonBody(req);
      const row = await regradeService.resolve(ctx.school_id, decodeURIComponent(mRg[1]), ctx.uid, body);
      if (typeof store.appendAudit === "function") await store.appendAudit(ctx, "REGRADE_RESOLVED", row.request_id, { status: row.status, score_after: row.score_after });
      return sendJson(200, { ok: true, request: row });
    }
    // v9.0 Module #09/#11: Incident Recovery & A4 QR Essay Sheet Manifest
    if (m === "POST" && p === "/v1/exam/incident-recovery") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor")) { return sendJson(403, { ok: false, error: "INCIDENT_ROLE_REQUIRED" }); }
      const body = await readJsonBody(req);
      const rec = computeIncidentRecovery(body);
      if (typeof store.appendAudit === "function") await store.appendAudit(ctx, "EXAM_INCIDENT_RECOVERY", body.session_id || "session", rec);
      return sendJson(200, { ok: true, recovery: rec });
    }
    if (m === "POST" && p === "/v1/essays/qr-sheet-manifest") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "examiner")) { return sendJson(403, { ok: false, error: "ESSAY_ROLE_REQUIRED" }); }
      const body = await readJsonBody(req);
      const manifest = buildQrSheetManifest({ schoolId: ctx.school_id, examId: body.exam_id, sheets: body.sheets, secret: jwtSecret });
      return sendJson(200, { ok: true, manifest });
    }
    // v9.0 Module #08: Exam Matrix, Scoring Policy & Bank Coverage
    if (p.startsWith("/v1/matrices")) {
      const handled = await handleMatrixRoutes({ req, m, p, ctx, sendJson, matrixService, platformService, store });
      if (handled) return;
    }
    // v9.0 Module #10: Adaptive Duty Guard (1-3 Proctors/Room + 5-Tier Cross-Subject Allocation)
    if (m === "POST" && p === "/v1/council/proctor-plan") {
      if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board")) { return sendJson(403, { ok: false, error: "COUNCIL_ACCESS_REQUIRED" }); }
      const body = await readJsonBody(req);
      const plan = planAdaptiveProctorDuties(body);
      if (typeof store.appendAudit === "function") await store.appendAudit(ctx, "COUNCIL_PROCTOR_PLAN", "shift", { rooms: plan.rooms_count, assigned: plan.total_assigned, warnings: plan.warnings_count });
      return sendJson(200, { ok: true, plan });
    }
    // v9.0 Module #04: Student Bank (Merge/Replace Diff Preview, 24h Snapshot Restore, Academic Year Rollover)
    // v9.0 Tenant Subscription Status Guard (tu dong ap trang thai SUSPENDED / EXPIRED / GRACE)
    const isSubscriptionExempt = hasScope(ctx, "super_admin") || !ctx.school_id || p.startsWith("/v1/billing/") || p.startsWith("/v1/auth/") || p.startsWith("/v1/platform/") || p.startsWith("/v1/public/");
    if (!isSubscriptionExempt && saasService && typeof saasService.getTenantSubscription === "function") {
      try {
        const subState = await saasService.getTenantSubscription(ctx.school_id);
        if (subState && subState.effective_status) {
          reqExtraH["X-EduShield-Subscription-Status"] = String(subState.effective_status);
          reqExtraH["Access-Control-Expose-Headers"] = "X-EduShield-Subscription-Status, X-EduShield-Days-Left";
          if (subState.days_left !== undefined && subState.days_left !== null) {
            reqExtraH["X-EduShield-Days-Left"] = String(subState.days_left);
          }
          if (subState.effective_status === "SUSPENDED") {
            return sendJson(403, {
              ok: false,
              error: "TENANT_SUSPENDED",
              effective_status: "SUSPENDED",
              reason: subState.suspended_reason || "Đơn vị đang bị tạm khóa"
            });
          }
          const isWriteMethod = m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
          if (subState.effective_status === "EXPIRED" && isWriteMethod) {
            return sendJson(402, {
              ok: false,
              error: "SUBSCRIPTION_EXPIRED",
              effective_status: "EXPIRED",
              expires_at: subState.expires_at,
              days_left: subState.days_left
            });
          }
        }
      } catch (_) {}
    }

    if (p.startsWith("/v1/students/")) {
      const handled = await handleStudentBankRoutes({ req, m, p, url, ctx, sendJson, studentBankService, saasService, store });
      if (handled) return;
    }
    // v9.0 Module #01: Platform Multi-School, Inter-Level, Campuses & 4-Tier Feature Flags
    if (p.startsWith("/v1/billing/") || p.startsWith("/v1/platform/saas")) {
      if (await handleSaasRoutes({ req, m, p, ctx, sendJson, saasService })) return;
    }
    if (p.startsWith("/v1/platform/")) {
      const handled = await handlePlatformRoutes({ req, m, p, url, ctx, sendJson, platformService, store });
      if (handled) return;
    }
    // v8.8 STAGE C: Khoa Vai tro Dong (PROCTOR_DUTY_LOCK)
      // Khi GV dang coi thi (status=ACTIVE), chi cho phep API coi thi phong thi; chan cung Ngan hang, Xem truoc de, Dap kinh va Cham bai
      if (!ctx.bound_session_id) {
        const activeDuty = await store.getActiveProctorDutyForUser(ctx, ctx.uid);
        if (activeDuty) {
          const isDeniedSensitive =
            p.startsWith("/v1/qbank/") ||
            p.startsWith("/v1/grading/") ||
            p.startsWith("/v1/essays/") ||
            p.startsWith("/v1/analytics/") ||
            /^\/v1\/vaults\/[^/]+\/(preview|break-glass|paper-export)/.test(p);
          const isAllowedProctorRoute =
            p === "/v1/duty/my-status" ||
            p === "/v1/duty/release" ||
            p === "/v1/duty/list" ||
            p === "/v1/sessions" ||
            p.startsWith("/v1/sessions/") ||
            p.startsWith("/v1/proctor/") ||
            p.startsWith("/v1/attend/") ||
            p.startsWith("/v1/relay/") ||
            (m === "GET" && p === "/v1/vaults") ||
            /^\/v1\/vaults\/[^/]+\/(release-shift|queue-policy|queue-monitor|attend-otp|monitor|verification-cases)/.test(p);
          if (isDeniedSensitive || !isAllowedProctorRoute) {
            await store.appendAudit(ctx, "PROCTOR_DUTY_LOCK_BLOCKED", activeDuty.duty_id, { path: p, method: m, room: activeDuty.room_label });
            return sendJson(403, {
              error: "PROCTOR_DUTY_LOCKED",
              message: `Tài khoản đang trong ca coi thi (${activeDuty.room_label || activeDuty.vault_id}). Toàn bộ quyền Ngân hàng đề, Xem đề và Chấm bài bị tạm khóa cho tới khi Hội đồng kết thúc ca.`,
              active_duty: activeDuty
            });
          }
        }
      }

      // ---- 1. POLICIES ----
      if (m === "GET" && p === "/v1/policies/bundle") {
        const scope = url.searchParams.get("scope_id") || "school";
        return sendJson(200, { school_id: ctx.school_id, policies: await store.getLatestPolicies(ctx, scope) });
      }

      if (m === "POST" && p.startsWith("/v1/policies/")) {
        const policyType = p.split("/")[3];
        if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "cohort_lead")) {
          return sendJson(403, { error: "FORBIDDEN_POLICY_WRITE" });
        }
        const body = await readJsonBody(req);
        const saved = await store.savePolicy(ctx, {
          scope_id: body.scope_id || "school",
          policy_type: policyType,
          policy_version: body.policy_version || "2026.1",
          payload: body.payload || {}
        });
        await store.appendAudit(ctx, "POLICY_SAVE", saved.id, { policy_type: policyType, version: saved.policy_version });
        return sendJson(201, saved);
      }

      if (m === "GET" && p === "/v1/policies/offline-export") {
        const bundle = await store.getLatestPolicies(ctx, "school");
        const customSubs = (bundle.curriculum_pack && bundle.curriculum_pack.payload && bundle.curriculum_pack.payload.subjects) || null;
        const pol = buildSchoolPolicyJson(customSubs, null, { school_name: ctx.school_name || ctx.school_id });
        return sendJson(200, pol);
      }

      // ---- 2. QBANK (ZERO-TRUST IMPORT + SPLIT-NODE + MANUAL VARIANT LOCK) ----
      if (m === "POST" && p === "/v1/qbank/import-espkg") {
        const body = await readJsonBody(req);
        const pkg = body.espkg;
        const ver = await verifyEspkg(pkg);
        if (!ver.ok || !ver.audit_passed) {
          return sendJson(400, { error: "ESPKG_ZERO_TRUST_REJECTED", details: ver });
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
          const __src = (it && it.source && typeof it.source === "object") ? it.source : {};
          const __comp = (it && it.compiled && typeof it.compiled === "object") ? it.compiled : {};
          const __qType = String(it.type || __src.type || "mc").toLowerCase();
          const __rawTf = Array.isArray(it.tf_statements) ? it.tf_statements : (Array.isArray(__src.tf_statements) ? __src.tf_statements : []);
          const __rawOpts = (Array.isArray(it.options) && it.options.length)
            ? it.options
            : ((Array.isArray(__comp.options) && __comp.options.length) ? __comp.options : (Array.isArray(__src.options) ? __src.options : []));
          const __correctIdx = it.correct_index !== undefined ? it.correct_index : __src.correct_index;
          const __shortAns = it.short_answer !== undefined ? it.short_answer : __src.short_answer;
          const __hdg = it.hdg || __comp.hdg || __src.hdg || "";
          const __rubricTxt = it.essay_rubric || __src.essay_rubric || "";
          const __tfAnswers = __qType === "tf"
            ? (__rawTf.length ? __rawTf.map(s => Boolean(s && (s.is_true ?? s.ans))) : (Array.isArray(it.tf_answers) ? it.tf_answers : (Array.isArray(__src.tf_answers) ? __src.tf_answers : [])))
            : undefined;
          const meta = await store.insertSplitQuestion(ctx, {
            meta: {
              scope_id: body.scope_id || "school",
              pool_visibility: poolVis,
              grade: body.grade || (pkg.meta && pkg.meta.grade) || 8,
              subject_code: String(body.subject_code || (pkg.meta && pkg.meta.subject_code) || "TOAN").toUpperCase(),
              folder_path: it.folder_path || __src.folder_path || body.folder_path || ["Chung"],
              stimulus_id: it.stimulus_id || __src.stimulus_id || null,
              stimulus_order: Number(it.stimulus_order || __src.stimulus_order || 0),
              q_type: __qType,
              taxonomy_tags: { bloom: it.level || __src.level || "NB", ...(it.taxonomy_tags || {}) },
              variant_group_id: it.variant_group_id || __src.variant_group_id || null,
              exclusion_group_id: it.exclusion_group_id || __src.exclusion_group_id || null,
              estimated_sec: it.estimated_sec || __src.time_budget_sec || __src.estimated_sec || 90,
              empirical_p: it.empirical_p ?? null,
              precheck_sha256: pkg.integrity_sha256,
              stem_hash: it.stem_hash || (it.fingerprints && it.fingerprints.stem_hash) || null,
              status,
              approval_mode: approvalMode,
              author_uid: ctx.uid,
              reviewer_uid: reviewerUid
            },
            content: {
              stem_html: it.stem_html || __comp.stem_html || __src.stem_html || "",
              options_json: __qType === "tf" ? stripOptionSecrets("tf", __rawTf) : __rawOpts,
              asset_hashes: it.asset_hashes || __src.asset_hashes || [],
              essay_input_modes: it.essay_input_modes || __src.essay_input_modes || ["typed", "direct_photo", "paper_scan"]
            },
            keys: {
              answer_payload: {
                correct_index: __correctIdx,
                tf_answers: __tfAnswers,
                short_answer: __shortAns,
                accepted: it.accepted || __src.accepted || (__shortAns != null ? [__shortAns] : []),
                cas_expected_expr: it.cas_expected_expr || __src.cas_expected_expr || null,
                test_cases: it.test_cases || __src.test_cases || null,
                entry_fn: it.entry_fn || __src.entry_fn || "solve"
              },
              structured_rubric: it.structured_rubric || (__qType === "essay" ? parseStructuredRubricFromHdg(__hdg || __rubricTxt, it.max_pts || 1.0) : null),
              hdg_html: __hdg
            }
          });
          imported.push(meta);
        }
        await store.appendAudit(ctx, "QBANK_IMPORT_ESPKG", pkg.integrity_sha256, { count: imported.length, status, pool_visibility: poolVis });
        return sendJson(201, { ok: true, status, imported_count: imported.length, meta_items: imported });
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
        const rawItems = await store.listQbankMeta(ctx, filters);
        const isDirectWordIsolatedMeta = (x) => String((x && x.scope_id) || "").startsWith("direct_exam:") || (x && x.approval_mode === "direct_word_council");
        const items = rawItems.filter(x => !isDirectWordIsolatedMeta(x));
        return sendJson(200, { ok: true, blind_filtered: isHomeroomOnly, count: items.length, items });
      }

      // ---- 2B. v8.8: NGAN HANG 3 TANG (PERSONAL -> GROUP 100% CONSENSUS -> SCHOOL AUTO-SYNC) ----
      if (m === "POST" && p === "/v1/qbank/groups/members") {
        const body = await readJsonBody(req);
        const sg = makeSubjectGroupKey(body.subject_group || body.subject_code, body.sub_subject);
        if (!sg) return sendJson(400, { error: "MISSING_SUBJECT_GROUP" });
        const canManage = isSchoolExamAdmin(ctx) || (hasScope(ctx, "dept_lead") && getUserSubjectGroups(ctx).includes(sg));
        if (!canManage) return sendJson(403, { error: "FORBIDDEN_GROUP_MEMBER_ADMIN" });
        const members = Array.isArray(body.members) ? body.members : [body];
        const saved = [];
        for (const mem of members) {
          if (!mem || !mem.user_uid) continue;
          saved.push(await store.upsertSubjectGroupMember(ctx, {
            subject_group: sg,
            user_uid: String(mem.user_uid),
            display_name: mem.display_name || "",
            role_in_group: mem.role_in_group || "member",
            is_active: mem.is_active !== false
          }));
        }
        await store.appendAudit(ctx, "QBANK_GROUP_MEMBERS_SYNC", sg, { count: saved.length });
        return sendJson(200, { ok: true, subject_group: sg, members: saved });
      }

      if (m === "GET" && p === "/v1/qbank/groups/members") {
        const sg = makeSubjectGroupKey(url.searchParams.get("subject_group") || url.searchParams.get("subject_code") || "", url.searchParams.get("sub_subject") || "");
        if (sg && !isSchoolExamAdmin(ctx)) {
          const okMem = await isMemberOfSubjectGroup(store, ctx, sg);
          if (!okMem) return sendJson(403, { error: "FORBIDDEN_SUBJECT_GROUP" });
        }
        const activeOnly = url.searchParams.get("active_only") === "1";
        const items = await store.listSubjectGroupMembers(ctx, { subject_group: sg || undefined, active_only: activeOnly });
        return sendJson(200, { ok: true, count: items.length, items });
      }

      if (m === "POST" && p === "/v1/qbank/personal/import") {
        const body = await readJsonBody(req);
        const itemsIn = Array.isArray(body.items) ? body.items : (body.espkg && Array.isArray(body.espkg.items) ? body.espkg.items : []);
        if (!itemsIn.length) return sendJson(400, { error: "EMPTY_QUESTIONS" });
        if (body.espkg) {
          const ver = await verifyEspkg(body.espkg);
          if (!ver.ok || !ver.audit_passed) return sendJson(400, { error: "ESPKG_ZERO_TRUST_REJECTED", details: ver });
        }
        const rawSub = String(body.subject_code || (body.espkg && body.espkg.meta && body.espkg.meta.subject_code) || "TOAN").toUpperCase();
        const rawSubTrack = body.sub_subject || (body.espkg && body.espkg.meta && body.espkg.meta.sub_subject) || "";
        const sg = makeSubjectGroupKey(body.subject_group || rawSub, rawSubTrack);
        const grade = Number(body.grade || (body.espkg && body.espkg.meta && body.espkg.meta.grade) || 8);
        const existingStates = await store.listQbankTierStates(ctx, { subject_group: sg, grade });
        const seenContentHashes = new Set();
        for (const es of existingStates) {
          if (!es.content_hash) continue;
          if (es.tier !== "PERSONAL" || es.author_uid === ctx.uid) {
            seenContentHashes.add(es.content_hash);
          }
        }
        const created = [];
        const skippedDuplicates = [];
        for (const it of itemsIn) {
          const src = (it && it.source && typeof it.source === "object") ? it.source : {};
          const comp = (it && it.compiled && typeof it.compiled === "object") ? it.compiled : {};
          const qType = String(it.type || it.q_type || src.type || "mc").toLowerCase();
          const rawTf = Array.isArray(it.tf_statements) ? it.tf_statements : (Array.isArray(src.tf_statements) ? src.tf_statements : []);
          const rawOpts = (Array.isArray(it.options) && it.options.length)
            ? it.options
            : ((Array.isArray(it.options_json) && it.options_json.length) ? it.options_json : ((Array.isArray(comp.options) && comp.options.length) ? comp.options : (Array.isArray(src.options) ? src.options : [])));
          const correctIdx = it.correct_index !== undefined ? it.correct_index : src.correct_index;
          const shortAns = it.short_answer !== undefined ? it.short_answer : src.short_answer;
          const hdg = it.hdg || it.hdg_html || comp.hdg || src.hdg || "";
          const rubricTxt = it.essay_rubric || src.essay_rubric || "";
          const tfAns = qType === "tf"
            ? (rawTf.length ? rawTf.map(s => Boolean(s && (s.is_true ?? s.ans))) : (Array.isArray(it.tf_answers) ? it.tf_answers : (Array.isArray(src.tf_answers) ? src.tf_answers : [])))
            : undefined;
          const stemHtmlVal = it.stem_html || it.stem || comp.stem_html || src.stem_html || "";
          const optsVal = qType === "tf" ? stripOptionSecrets("tf", rawTf) : rawOpts;
          const ansPayloadVal = it.answer_payload || {
            correct_index: correctIdx,
            tf_answers: tfAns,
            short_answer: shortAns,
            accepted: it.accepted || src.accepted || (shortAns != null ? [shortAns] : [])
          };
          const contentHash = computeQuestionContentHash({
            q_type: qType,
            stem_html: stemHtmlVal,
            options_json: optsVal,
            answer_payload: ansPayloadVal
          });
          if (seenContentHashes.has(contentHash)) {
            skippedDuplicates.push({ stem_preview: stemHtmlVal.replace(/<[^>]+>/g, " ").trim().slice(0, 90), content_hash: contentHash });
            continue;
          }
          seenContentHashes.add(contentHash);
          const preHash = String(it.precheck_sha256 || (body.espkg && body.espkg.integrity_sha256) || sha256Hex(canonicalJson({ stem: stemHtmlVal, sg, grade, uid: ctx.uid, h: contentHash })));
          const meta = await store.insertSplitQuestion(ctx, {
            meta: {
              scope_id: "personal:" + ctx.uid,
              pool_visibility: "open_practice",
              grade,
              subject_code: sg.split(":")[0],
              sub_subject: sg.includes(":") ? sg.split(":")[1] : null,
              folder_path: (Array.isArray(it.folder_path) && it.folder_path.length ? it.folder_path : (Array.isArray(src.folder_path) && src.folder_path.length ? src.folder_path : (Array.isArray(body.folder_path) && body.folder_path.length ? body.folder_path : ["Chưa phân loại"]))),
              q_type: qType,
              taxonomy_tags: { bloom: it.level || src.level || (it.taxonomy_tags && it.taxonomy_tags.bloom) || "NB", ...(it.taxonomy_tags || {}) },
              variant_group_id: it.variant_group_id || src.variant_group_id || null,
              exclusion_group_id: it.exclusion_group_id || src.exclusion_group_id || null,
              estimated_sec: Number(it.estimated_sec || src.estimated_sec || 90),
              precheck_sha256: preHash,
              stem_hash: it.stem_hash || (it.fingerprints && it.fingerprints.stem_hash) || null,
              status: "approved",
              approval_mode: "personal",
              author_uid: ctx.uid,
              reviewer_uid: null
            },
            content: {
              stem_html: it.stem_html || it.stem || comp.stem_html || src.stem_html || "",
              options_json: qType === "tf" ? stripOptionSecrets("tf", rawTf) : rawOpts,
              asset_hashes: it.asset_hashes || src.asset_hashes || [],
              essay_input_modes: it.essay_input_modes || src.essay_input_modes || ["typed", "direct_photo", "paper_scan"],
              autofix_log: it.autofix_log || []
            },
            keys: {
              answer_payload: it.answer_payload || {
                correct_index: correctIdx,
                tf_answers: tfAns,
                short_answer: shortAns,
                accepted: it.accepted || src.accepted || (shortAns != null ? [shortAns] : [])
              },
              structured_rubric: it.structured_rubric || (qType === "essay" ? parseStructuredRubricFromHdg(hdg || rubricTxt, it.max_pts || 1.0) : null),
              hdg_html: hdg
            }
          });
          const tierState = await store.upsertQbankTierState(ctx, {
            question_id: meta.id,
            author_uid: ctx.uid,
            subject_group: sg,
            grade,
            tier: "PERSONAL",
            school_published: false,
            current_rev: 1,
            approvals: [],
            error_reports: [],
            content_hash: contentHash
          });
          const bundle = await store.getInternalQuestionBundle(ctx, meta.id);
          created.push(formatTierQuestionBundle(tierState, bundle, { includeBody: true, canEdit: true, canDelete: true }));
        }
        await store.appendAudit(ctx, "QBANK_PERSONAL_IMPORT", sg, { count: created.length, grade });
        return sendJson(201, { ok: true, tier: "PERSONAL", subject_group: sg, grade, imported_count: created.length, skipped_duplicates: skippedDuplicates.length, duplicates: skippedDuplicates, items: created });
      }

      if (m === "GET" && p === "/v1/qbank/tier/personal") {
        // TANG 1 (ZERO-COPY DISJOINT): Chi tra cau dang o trang thai PERSONAL cua chinh tac gia (T1 ^ T2 = T1 ^ T3 = rong)
        const sg = url.searchParams.get("subject_group") ? makeSubjectGroupKey(url.searchParams.get("subject_group")) : undefined;
        const grade = url.searchParams.get("grade") || undefined;
        const allMine = await store.listQbankTierStates(ctx, { author_uid: ctx.uid, subject_group: sg, grade });
        const summaryCounts = { personal: 0, group_pending: 0, needs_revision: 0, school_published: 0 };
        for (const s of allMine) {
          if (s.tier === "PERSONAL") summaryCounts.personal++;
          else if (s.tier === "GROUP_PENDING") summaryCounts.group_pending++;
          else if (s.tier === "NEEDS_REVISION") summaryCounts.needs_revision++;
          else if (s.tier === "GROUP_APPROVED" && s.school_published) summaryCounts.school_published++;
        }
        const states = allMine.filter(s => s.tier === "PERSONAL");
        const bundlesMap = await store.getInternalQuestionBundlesBatch(ctx, states.map(s => s.question_id));
        const items = states.map(st => formatTierQuestionBundle(st, bundlesMap[st.question_id], {
          includeBody: true,
          canEdit: true,
          canDelete: true
        }));
        return sendJson(200, { ok: true, tier: "PERSONAL", count: items.length, summary_counts: summaryCounts, items });
      }

      if (m === "GET" && p === "/v1/qbank/tier/group") {
        // TANG 2: Khoa chat theo dung Mon / Phan mon — ngoai nhom mon bi chan 403
        const sg = makeSubjectGroupKey(url.searchParams.get("subject_group") || url.searchParams.get("subject_code") || "", url.searchParams.get("sub_subject") || "");
        if (!sg) return sendJson(400, { error: "MISSING_SUBJECT_GROUP" });
        const isMember = await isMemberOfSubjectGroup(store, ctx, sg);
        if (!isMember) return sendJson(403, { error: "FORBIDDEN_SUBJECT_GROUP" });
        const grade = url.searchParams.get("grade") || undefined;
        const states = await store.listQbankTierStates(ctx, {
          subject_group: sg,
          grade,
          tiers: ["GROUP_PENDING", "NEEDS_REVISION"]
        });
        const bundlesMap = await store.getInternalQuestionBundlesBatch(ctx, states.map(s => s.question_id));
        const items = [];
        for (const st of states) {
          const cons = await evaluateGroupConsensus(store, ctx, st);
          items.push(formatTierQuestionBundle(st, bundlesMap[st.question_id], {
            includeBody: true,
            consensus: cons,
            canEdit: st.author_uid === ctx.uid && st.tier === "NEEDS_REVISION",
            canDelete: false
          }));
        }
        return sendJson(200, { ok: true, tier: "GROUP", subject_group: sg, count: items.length, items });
      }

      if (m === "GET" && p === "/v1/qbank/tier/school") {
        // TANG 3: Tu dong day tu Tang 2. GVBM chi xem/lay dung cap (Mon/Phan mon, Khoi) duoc phan cong (khong sua/xoa).
        const sg = url.searchParams.get("subject_group") ? makeSubjectGroupKey(url.searchParams.get("subject_group"), url.searchParams.get("sub_subject") || "") : "";
        const gradeParam = url.searchParams.get("grade") || "";
        const mode = url.searchParams.get("mode") || "teacher";
        const mineOnly = url.searchParams.get("mine_only") === "1" || url.searchParams.get("mine_only") === "true";
        const excludeUsedIn = url.searchParams.get("exclude_used_in") || "";
        const excludeClassId = url.searchParams.get("exclude_class_id") || "";

        if (mode === "coverage") {
          if (!isSchoolExamAdmin(ctx) && !(sg && await isMemberOfSubjectGroup(store, ctx, sg))) {
            return sendJson(403, { error: "FORBIDDEN_SCHOOL_COVERAGE" });
          }
          const states = await store.listQbankTierStates(ctx, {
            subject_group: sg || undefined,
            grade: gradeParam || undefined,
            tier: "GROUP_APPROVED",
            school_published: true
          });
          const bundlesMap = await store.getInternalQuestionBundlesBatch(ctx, states.map(s => s.question_id));
          const byFolder = {};
          const byBloom = {};
          const byType = {};
          for (const st of states) {
            const b = bundlesMap[st.question_id];
            const fp = (b?.meta?.folder_path || ["Chưa phân loại"]).join(" / ");
            const bl = String(b?.meta?.taxonomy_tags?.bloom || "NB").toUpperCase();
            const qt = String(b?.meta?.q_type || "mc").toLowerCase();
            byFolder[fp] = (byFolder[fp] || 0) + 1;
            byBloom[bl] = (byBloom[bl] || 0) + 1;
            byType[qt] = (byType[qt] || 0) + 1;
          }
          return sendJson(200, {
            ok: true,
            tier: "SCHOOL",
            mode: "coverage",
            subject_group: sg || null,
            grade: gradeParam ? Number(gradeParam) : null,
            total_count: states.length,
            by_folder: byFolder,
            by_bloom: byBloom,
            by_type: byType
          });
        }

        if (mode === "matrix") {
          if (!isSchoolExamAdmin(ctx)) return sendJson(403, { error: "FORBIDDEN_SCHOOL_MATRIX" });
          const states = await store.listQbankTierStates(ctx, {
            subject_group: sg || undefined,
            grade: gradeParam || undefined,
            tier: "GROUP_APPROVED",
            school_published: true
          });
          const usages = excludeUsedIn ? await store.listQuestionUsages(ctx, { exam_kind: excludeUsedIn }) : [];
          const exSet = buildUsageExclusionSet(usages, { excludeExamKind: excludeUsedIn, excludeClassId });
          const filtered = states.filter(s => !exSet.has(s.question_id));
          const bundlesMap = await store.getInternalQuestionBundlesBatch(ctx, filtered.map(s => s.question_id));
          // Che do mu hoan toan (0 byte noi dung / dap an) cho Hoi dong thi
          const metaOnly = filtered.map(st => formatTierQuestionBundle(st, bundlesMap[st.question_id], { includeBody: false, canEdit: false, canDelete: false }));
          return sendJson(200, { ok: true, tier: "SCHOOL", mode: "matrix", excluded_count: states.length - filtered.length, count: metaOnly.length, items: metaOnly });
        }

        // Che do giao vien lay de cho lop rieng & chua bai (duoc xem noi dung, cam sua/xoa)
        if (!sg || !gradeParam) return sendJson(400, { error: "MISSING_SUBJECT_GROUP_OR_GRADE" });
        const allowed = canTeacherAccessTier3Scope(ctx, sg, gradeParam);
        if (!allowed) {
          return sendJson(403, {
            error: "FORBIDDEN_TEACHING_SCOPE",
            message: `Tài khoản không được phân công giảng dạy ${sg} Khối ${gradeParam}`,
            allowed_teaching_scopes: getUserTeachingScopes(ctx)
          });
        }
        const states = await store.listQbankTierStates(ctx, {
          subject_group: sg,
          grade: Number(gradeParam),
          tier: "GROUP_APPROVED",
          school_published: true
        });
        const usages = (excludeUsedIn || excludeClassId) ? await store.listQuestionUsages(ctx, { subject_group: sg, grade: Number(gradeParam) }) : [];
        const exSet = buildUsageExclusionSet(usages, { excludeExamKind: excludeUsedIn, excludeClassId });
        const filtered = states.filter(s => !exSet.has(s.question_id) && (!mineOnly || s.author_uid === ctx.uid));
        const bundlesMap = await store.getInternalQuestionBundlesBatch(ctx, filtered.map(s => s.question_id));
        const items = filtered.map(st => formatTierQuestionBundle(st, bundlesMap[st.question_id], { includeBody: true, canEdit: false, canDelete: false }));
        return sendJson(200, { ok: true, tier: "SCHOOL", subject_group: sg, grade: Number(gradeParam), mine_only: mineOnly, excluded_count: states.length - filtered.length, count: items.length, items });
      }

      const mTierShare = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)\/share$/);
      if (m === "POST" && mTierShare) {
        const qid = mTierShare[1];
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        if (st.author_uid !== ctx.uid) return sendJson(403, { error: "FORBIDDEN_NOT_AUTHOR" });
        if (st.tier !== "PERSONAL" && st.tier !== "NEEDS_REVISION") {
          return sendJson(409, { error: "INVALID_TIER_TRANSITION", current_tier: st.tier });
        }
        const shareBody = await readJsonBody(req).catch(() => ({}));
        const curBundle = await store.getInternalQuestionBundle(ctx, qid);
        let curFolder = curBundle?.meta?.folder_path || ["Chưa phân loại"];
        if (Array.isArray(shareBody.folder_path) && shareBody.folder_path.length) {
          await store.updateQuestionRevision(ctx, qid, { metaPatch: { folder_path: shareBody.folder_path } });
          curFolder = shareBody.folder_path;
        }
        const stdTreeNodes = await store.listQbankTreeNodes(ctx, { subject_group: st.subject_group, grade: st.grade });
        if (stdTreeNodes.length > 0) {
          const isUnassigned = !curFolder.length || curFolder[0] === "Chưa phân loại" || curFolder[0] === "Kho cá nhân" || curFolder[0] === "Chung";
          if (isUnassigned) {
            return sendJson(400, { error: "MUST_ASSIGN_STANDARD_FOLDER", message: "Vui lòng gán câu hỏi vào 1 nhánh Chương/Bài chuẩn của Tổ trước khi gửi thẩm định." });
          }
        }
        const cHash = st.content_hash || computeQuestionContentHash({
          q_type: curBundle?.meta?.q_type,
          stem_html: curBundle?.content?.stem_html,
          options_json: curBundle?.content?.options_json,
          answer_payload: curBundle?.keys?.answer_payload
        });
        if (cHash) {
          const dupStates = await store.listQbankTierStates(ctx, { subject_group: st.subject_group, grade: st.grade, content_hash: cHash });
          const conflict = dupStates.find(d => d.question_id !== qid && d.tier !== "PERSONAL");
          if (conflict) {
            return sendJson(409, { error: "DUPLICATE_IN_SHARED_BANK", duplicate_question_id: conflict.question_id, duplicate_tier: conflict.tier });
          }
        }
        const approvals = [{ uid: ctx.uid, name: ctx.name || ctx.email || ctx.uid, rev: st.current_rev, approved_at: new Date().toISOString() }];
        const nextDraft = { ...st, tier: "GROUP_PENDING", school_published: false, approvals, content_hash: cHash || st.content_hash || "" };
        const cons = await evaluateGroupConsensus(store, ctx, nextDraft);
        if (cons.consensus_reached) {
          nextDraft.tier = "GROUP_APPROVED";
          nextDraft.school_published = true;
        }
        const saved = await store.upsertQbankTierState(ctx, nextDraft);
        await store.appendAudit(ctx, "QBANK_SHARE_TO_GROUP", qid, { subject_group: st.subject_group, tier: saved.tier, school_published: saved.school_published, consensus: cons });
        return sendJson(200, { ok: true, state: saved, consensus: cons });
      }

      const mTierApprove = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)\/approve$/);
      if (m === "POST" && mTierApprove) {
        const qid = mTierApprove[1];
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        const isMember = await isMemberOfSubjectGroup(store, ctx, st.subject_group);
        if (!isMember) return sendJson(403, { error: "FORBIDDEN_SUBJECT_GROUP" });
        if (st.tier !== "GROUP_PENDING") return sendJson(409, { error: "QUESTION_NOT_PENDING_REVIEW", current_tier: st.tier });
        const approvals = (st.approvals || []).filter(a => !(a.uid === ctx.uid && Number(a.rev) === Number(st.current_rev)));
        approvals.push({ uid: ctx.uid, name: ctx.name || ctx.email || ctx.uid, rev: st.current_rev, approved_at: new Date().toISOString() });
        const nextState = { ...st, approvals };
        const cons = await evaluateGroupConsensus(store, ctx, nextState);
        if (cons.consensus_reached) {
          nextState.tier = "GROUP_APPROVED";
          nextState.school_published = true;
        }
        const saved = await store.upsertQbankTierState(ctx, nextState);
        await store.appendAudit(ctx, "QBANK_GROUP_APPROVE", qid, { subject_group: st.subject_group, rev: st.current_rev, consensus: cons, auto_synced_tier3: saved.school_published });
        return sendJson(200, { ok: true, state: saved, consensus: cons });
      }

      const mTierErr = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)\/report-error$/);
      if (m === "POST" && mTierErr) {
        const qid = mTierErr[1];
        const body = await readJsonBody(req);
        const reason = String(body.reason || "").trim();
        if (!reason) return sendJson(400, { error: "MISSING_ERROR_REASON" });
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        const isMember = await isMemberOfSubjectGroup(store, ctx, st.subject_group);
        if (!isMember) return sendJson(403, { error: "FORBIDDEN_SUBJECT_GROUP" });
        if (st.tier === "PERSONAL") return sendJson(403, { error: "FORBIDDEN_PERSONAL_POOL" });
        const reports = [...(st.error_reports || []), createErrorReportEntry(ctx, reason, st.current_rev)];
        // Tam dung boc vao de moi o ca Tang 2 & Tang 3 cho den khi tac gia sua & 100% nhom duyet lai
        const saved = await store.upsertQbankTierState(ctx, {
          ...st,
          tier: "NEEDS_REVISION",
          school_published: false,
          approvals: [],
          error_reports: reports
        });
        await store.appendAudit(ctx, "QBANK_REPORT_ERROR", qid, { subject_group: st.subject_group, reason });
        return sendJson(200, { ok: true, state: saved });
      }

      const mTierItem = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)$/);
      if (m === "PUT" && mTierItem) {
        const qid = mTierItem[1];
        const body = await readJsonBody(req);
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        if (st.author_uid !== ctx.uid) return sendJson(403, { error: "FORBIDDEN_NOT_AUTHOR" });
        if (st.tier === "GROUP_APPROVED") return sendJson(409, { error: "MUST_REPORT_ERROR_BEFORE_EDIT" });

        const updated = await store.updateQuestionRevision(ctx, qid, {
          content: {
            stem_html: body.stem_html,
            options_json: body.options_json,
            asset_hashes: body.asset_hashes,
            essay_input_modes: body.essay_input_modes,
            autofix_log: body.autofix_log
          },
          keys: {
            answer_payload: body.answer_payload,
            structured_rubric: body.structured_rubric,
            hdg_html: body.hdg_html
          },
          metaPatch: {
            taxonomy_tags: body.taxonomy_tags,
            estimated_sec: body.estimated_sec,
            folder_path: Array.isArray(body.folder_path) && body.folder_path.length ? body.folder_path : undefined
          }
        });
        if (!updated) return sendJson(404, { error: "QUESTION_NOT_FOUND" });

        const wasNeedsRevision = st.tier === "NEEDS_REVISION" || st.tier === "GROUP_PENDING";
        const resolvedReports = (st.error_reports || []).map(r => ({ ...r, resolved: true }));
        let nextTier = st.tier;
        let schoolPub = false;
        let approvals = [];
        let cons = null;

        if (wasNeedsRevision && body.resubmit_group !== false) {
          nextTier = "GROUP_PENDING";
          approvals = [{ uid: ctx.uid, name: ctx.name || ctx.email || ctx.uid, rev: updated.rev, approved_at: new Date().toISOString() }];
          cons = await evaluateGroupConsensus(store, ctx, { ...st, current_rev: updated.rev, approvals });
          if (cons.consensus_reached) {
            nextTier = "GROUP_APPROVED";
            schoolPub = true;
          }
        }
        const newContentHash = computeQuestionContentHash({
          q_type: updated.meta?.q_type,
          stem_html: updated.content?.stem_html,
          options_json: updated.content?.options_json,
          answer_payload: updated.keys?.answer_payload
        });
        const saved = await store.upsertQbankTierState(ctx, {
          ...st,
          tier: nextTier,
          school_published: schoolPub,
          current_rev: updated.rev,
          approvals,
          error_reports: resolvedReports,
          content_hash: newContentHash
        });
        await store.appendAudit(ctx, "QBANK_AUTHOR_REVISE", qid, { new_rev: updated.rev, tier: saved.tier, school_published: saved.school_published });
        return sendJson(200, { ok: true, state: saved, consensus: cons, question: formatTierQuestionBundle(saved, updated, { includeBody: true, consensus: cons, canEdit: saved.tier === "PERSONAL", canDelete: saved.tier === "PERSONAL" }) });
      }

      if (m === "DELETE" && mTierItem) {
        const qid = mTierItem[1];
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        if (st.author_uid !== ctx.uid) return sendJson(403, { error: "FORBIDDEN_NOT_AUTHOR" });
        if (st.tier !== "PERSONAL") return sendJson(409, { error: "CANNOT_DELETE_SHARED_QUESTION" });
        const okDel = await store.deletePersonalQuestion(ctx, qid, ctx.uid);
        if (!okDel) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        await store.appendAudit(ctx, "QBANK_PERSONAL_DELETE", qid, { subject_group: st.subject_group });
        return sendJson(200, { ok: true, deleted_id: qid });
      }

      const mTierReject = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)\/reject$/);
      if (m === "POST" && mTierReject) {
        const qid = mTierReject[1];
        const body = await readJsonBody(req);
        const reason = String(body.reason || "").trim();
        if (!reason) return sendJson(400, { error: "MISSING_REJECT_REASON" });
        const st = await store.getQbankTierState(ctx, qid);
        if (!st) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        const isMember = await isMemberOfSubjectGroup(store, ctx, st.subject_group);
        if (!isMember) return sendJson(403, { error: "FORBIDDEN_SUBJECT_GROUP" });
        if (st.tier !== "GROUP_PENDING") return sendJson(409, { error: "ONLY_PENDING_CAN_REJECT_TO_PERSONAL", current_tier: st.tier });
        const entry = { ...createErrorReportEntry(ctx, reason, st.current_rev), kind: "REJECT_TO_PERSONAL" };
        const saved = await store.upsertQbankTierState(ctx, {
          ...st,
          tier: "PERSONAL",
          school_published: false,
          approvals: [],
          error_reports: [...(st.error_reports || []), entry]
        });
        await store.appendAudit(ctx, "QBANK_GROUP_REJECT_TO_PERSONAL", qid, { subject_group: st.subject_group, reason });
        return sendJson(200, { ok: true, state: saved });
      }

      const mTierClone = p.match(/^\/v1\/qbank\/tier\/questions\/([^/]+)\/clone-variant$/);
      if (m === "POST" && mTierClone) {
        const srcQid = mTierClone[1];
        const body = await readJsonBody(req).catch(() => ({}));
        const srcState = await store.getQbankTierState(ctx, srcQid);
        if (!srcState) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        if (srcState.tier !== "GROUP_APPROVED" || !srcState.school_published) {
          return sendJson(409, { error: "ONLY_SCHOOL_SEALED_CAN_CLONE_VARIANT", current_tier: srcState.tier });
        }
        const okScope = canTeacherAccessTier3Scope(ctx, srcState.subject_group, srcState.grade)
          || await isMemberOfSubjectGroup(store, ctx, srcState.subject_group);
        if (!okScope) return sendJson(403, { error: "FORBIDDEN_CLONE_VARIANT" });
        const srcBundle = await store.getInternalQuestionBundle(ctx, srcQid);
        if (!srcBundle) return sendJson(404, { error: "QUESTION_NOT_FOUND" });
        const vgId = srcBundle.meta?.variant_group_id || ("VG-" + crypto.randomUUID().slice(0, 10).toUpperCase());
        if (!srcBundle.meta?.variant_group_id) {
          await store.updateVariantLock(ctx, [srcQid], vgId);
        }
        const nextStem = body.stem_html !== undefined
          ? String(body.stem_html)
          : (String(srcBundle.content?.stem_html || "") + " [Biến thể mới — sửa số liệu trước khi gửi Nhóm]");
        const nextOpts = body.options_json !== undefined ? body.options_json : (srcBundle.content?.options_json || null);
        const nextAns = body.answer_payload !== undefined ? body.answer_payload : (srcBundle.keys?.answer_payload || {});
        const nextHdg = body.hdg_html !== undefined ? String(body.hdg_html) : String(srcBundle.keys?.hdg_html || "");
        const cHash = computeQuestionContentHash({
          q_type: srcBundle.meta?.q_type || "mc",
          stem_html: nextStem,
          options_json: nextOpts,
          answer_payload: nextAns
        });
        const newMeta = await store.insertSplitQuestion(ctx, {
          meta: {
            scope_id: "personal:" + ctx.uid,
            pool_visibility: "open_practice",
            grade: srcState.grade,
            subject_code: srcBundle.meta.subject_code,
            sub_subject: srcBundle.meta.sub_subject || null,
            folder_path: Array.isArray(body.folder_path) && body.folder_path.length ? body.folder_path : (srcBundle.meta.folder_path || ["Chưa phân loại"]),
            q_type: srcBundle.meta.q_type || "mc",
            taxonomy_tags: body.taxonomy_tags || srcBundle.meta.taxonomy_tags || { bloom: "NB" },
            variant_group_id: vgId,
            exclusion_group_id: srcBundle.meta.exclusion_group_id || null,
            estimated_sec: Number(srcBundle.meta.estimated_sec || 90),
            precheck_sha256: sha256Hex(canonicalJson({ parent: srcQid, stem: nextStem, uid: ctx.uid, ts: Date.now() })),
            status: "approved",
            approval_mode: "personal",
            author_uid: ctx.uid,
            reviewer_uid: null
          },
          content: {
            stem_html: nextStem,
            options_json: nextOpts,
            asset_hashes: srcBundle.content?.asset_hashes || [],
            essay_input_modes: srcBundle.content?.essay_input_modes || ["typed", "direct_photo", "paper_scan"],
            autofix_log: []
          },
          keys: {
            answer_payload: nextAns,
            structured_rubric: srcBundle.keys?.structured_rubric || null,
            hdg_html: nextHdg
          }
        });
        const newTierState = await store.upsertQbankTierState(ctx, {
          question_id: newMeta.id,
          author_uid: ctx.uid,
          subject_group: srcState.subject_group,
          grade: srcState.grade,
          tier: "PERSONAL",
          school_published: false,
          current_rev: 1,
          approvals: [],
          error_reports: [],
          content_hash: cHash
        });
        const newBundle = await store.getInternalQuestionBundle(ctx, newMeta.id);
        await store.appendAudit(ctx, "QBANK_CLONE_VARIANT", newMeta.id, { source_question_id: srcQid, variant_group_id: vgId });
        return sendJson(201, {
          ok: true,
          source_question_id: srcQid,
          variant_group_id: vgId,
          question: formatTierQuestionBundle(newTierState, newBundle, { includeBody: true, canEdit: true, canDelete: true })
        });
      }

      if (m === "POST" && p === "/v1/qbank/tier/questions/bulk-folder") {
        const body = await readJsonBody(req);
        const qids = Array.isArray(body.question_ids) ? body.question_ids.filter(Boolean) : [];
        const folderPath = Array.isArray(body.folder_path) ? body.folder_path.map(s => String(s || "").trim()).filter(Boolean) : [];
        if (!qids.length || !folderPath.length) return sendJson(400, { error: "MISSING_QUESTION_IDS_OR_FOLDER_PATH" });
        let updatedCount = 0;
        for (const qid of qids) {
          const st = await store.getQbankTierState(ctx, qid);
          if (!st) continue;
          const canMove = (st.author_uid === ctx.uid && st.tier === "PERSONAL")
            || await isTreeAdminForSubjectGroup(store, ctx, st.subject_group);
          if (!canMove) continue;
          const upd = await store.updateQuestionRevision(ctx, qid, { metaPatch: { folder_path: folderPath } });
          if (upd) {
            await store.upsertQbankTierState(ctx, { ...st, current_rev: upd.rev });
            updatedCount++;
          }
        }
        await store.appendAudit(ctx, "QBANK_BULK_FOLDER", folderPath.join("/"), { updated_count: updatedCount });
        return sendJson(200, { ok: true, updated_count: updatedCount, folder_path: folderPath });
      }

      if (m === "GET" && p === "/v1/qbank/tree") {
        const sg = makeSubjectGroupKey(url.searchParams.get("subject_group") || url.searchParams.get("subject_code") || "", url.searchParams.get("sub_subject") || "");
        const grade = url.searchParams.get("grade") || undefined;
        const nodes = await store.listQbankTreeNodes(ctx, { subject_group: sg || undefined, grade });
        const canManage = sg ? await isTreeAdminForSubjectGroup(store, ctx, sg) : isSchoolExamAdmin(ctx);
        return sendJson(200, { ok: true, subject_group: sg || null, grade: grade ? Number(grade) : null, can_manage_tree: canManage, count: nodes.length, nodes });
      }

      if (m === "POST" && p === "/v1/qbank/tree") {
        const body = await readJsonBody(req);
        const sg = makeSubjectGroupKey(body.subject_group || body.subject_code || "", body.sub_subject || "");
        const grade = Number(body.grade || 0);
        const title = String(body.title || "").trim();
        if (!sg || !grade || !title) return sendJson(400, { error: "MISSING_TREE_FIELDS" });
        const canManage = await isTreeAdminForSubjectGroup(store, ctx, sg);
        if (!canManage) return sendJson(403, { error: "FORBIDDEN_TREE_ADMIN_ONLY" });
        const parentId = String(body.parent_id || "").trim();
        let depth = 1;
        if (parentId) {
          const existing = await store.listQbankTreeNodes(ctx, { subject_group: sg, grade });
          const parent = existing.find(n => n.node_id === parentId);
          if (!parent) return sendJson(404, { error: "PARENT_NODE_NOT_FOUND" });
          depth = Number(parent.depth || 1) + 1;
          if (depth > 4) return sendJson(400, { error: "MAX_TREE_DEPTH_4_EXCEEDED" });
        }
        const saved = await store.upsertQbankTreeNode(ctx, {
          node_id: body.node_id || undefined,
          subject_group: sg,
          grade,
          parent_id: parentId,
          title,
          sort_order: Number(body.sort_order ?? 0),
          depth,
          created_by: ctx.uid
        });
        await store.appendAudit(ctx, "QBANK_TREE_UPSERT", saved.node_id, { subject_group: sg, grade, title, depth });
        return sendJson(200, { ok: true, node: saved });
      }

      const mTreeDel = p.match(/^\/v1\/qbank\/tree\/([^/]+)$/);
      if (m === "DELETE" && mTreeDel) {
        const nodeId = decodeURIComponent(mTreeDel[1]);
        const allNodes = await store.listQbankTreeNodes(ctx, {});
        const target = allNodes.find(n => n.node_id === nodeId);
        if (!target) return sendJson(404, { error: "TREE_NODE_NOT_FOUND" });
        const canManage = await isTreeAdminForSubjectGroup(store, ctx, target.subject_group);
        if (!canManage) return sendJson(403, { error: "FORBIDDEN_TREE_ADMIN_ONLY" });
        const resDel = await store.deleteQbankTreeNode(ctx, nodeId);
        await store.appendAudit(ctx, "QBANK_TREE_DELETE", nodeId, { subject_group: target.subject_group, deleted_count: resDel.deleted_ids.length });
        return sendJson(200, { ok: true, ...resDel });
      }

      if (m === "POST" && p === "/v1/qbank/usage/record") {
        const body = await readJsonBody(req);
        const qids = Array.isArray(body.question_ids) ? body.question_ids.filter(Boolean) : [];
        if (!qids.length) return sendJson(400, { error: "EMPTY_QUESTION_IDS" });
        const examKind = body.exam_kind === "SCHOOL_COMMON_EXAM" ? "SCHOOL_COMMON_EXAM" : "CLASS_EXAM";
        if (examKind === "SCHOOL_COMMON_EXAM" && !isSchoolExamAdmin(ctx)) {
          return sendJson(403, { error: "FORBIDDEN_SCHOOL_USAGE_LOG" });
        }
        const sg = makeSubjectGroupKey(body.subject_group || body.subject_code || "", body.sub_subject || "");
        const rows = qids.map(qid => ({
          question_id: String(qid),
          exam_kind: examKind,
          vault_id: String(body.vault_id || body.session_id || "quick_" + Date.now()),
          class_id: String(body.class_id || "").toUpperCase(),
          subject_group: sg,
          grade: Number(body.grade || 0),
          used_by_uid: ctx.uid
        }));
        const saved = await store.recordQuestionUsages(ctx, rows);
        await store.appendAudit(ctx, "QBANK_USAGE_RECORDED", String(body.vault_id || body.session_id || examKind), { exam_kind: examKind, count: saved.length, class_id: body.class_id || "" });
        return sendJson(201, { ok: true, count: saved.length, items: saved });
      }

      if (m === "POST" && p === "/v1/qbank/variants/lock") {
        const body = await readJsonBody(req);
        const updated = await store.updateVariantLock(ctx, body.question_ids || [], body.variant_group_id || null);
        await store.appendAudit(ctx, "QBANK_VARIANT_LOCK", body.variant_group_id || "split", { count: updated.length });
        return sendJson(200, { ok: true, updated });
      }

      // ---- 3. HOMEROOM DUAL-FLOW CAMPAIGNS ----
      if (m === "POST" && p === "/v1/homeroom/campaigns") {
        if (!hasScope(ctx, "homeroom") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_HOMEROOM" });
        }
        const body = await readJsonBody(req);
        const camp = await store.saveCampaign(ctx, {
          campaign_id: crypto.randomUUID(),
          academic_year_id: ctx.academic_year_id || "2026-2027",
          class_id: body.class_id,
          homeroom_uid: ctx.uid,
          title: body.title || "Khảo sát lớp chủ nhiệm",
          slots: Array.isArray(body.slots) ? body.slots : []
        });
        await store.appendAudit(ctx, "HOMEROOM_CAMPAIGN_CREATE", camp.campaign_id, { class_id: camp.class_id });
        return sendJson(201, camp);
      }

      if (m === "POST" && /^\/v1\/homeroom\/campaigns\/[^/]+\/attach$/.test(p)) {
        const campId = p.split("/")[4];
        const camp = await store.getCampaign(ctx, campId);
        if (!camp) return sendJson(404, { error: "CAMPAIGN_NOT_FOUND" });
        const body = await readJsonBody(req);
        let vault = body.vault_id ? await store.getVault(ctx, body.vault_id) : null;
        if (!vault && (body.room_code || body.vault_id)) {
          vault = await store.findVaultByRoomCode(ctx, body.room_code || body.vault_id);
        }
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        body.vault_id = vault.vault_id;
        camp.slots.push({
          subject_code: String(body.subject_code || "").toUpperCase(),
          mode: body.mode || "GVBM_ATTACHED",
          vault_id: vault.vault_id,
          attached_by: ctx.uid,
          attached_at: new Date().toISOString()
        });
        const saved = await store.saveCampaign(ctx, camp);
        await store.appendAudit(ctx, "HOMEROOM_SLOT_ATTACH", campId, { subject_code: body.subject_code, vault_id: vault.vault_id });
        return sendJson(200, saved);
      }

      // ---- 4. VAULT ASSEMBLY (3 VISIBILITY MODES + MULTI-SHIFT ISOMORPHIC + ENVELOPE CRYPTO) ----
      // ---- v7.6: DANH SACH KY THI (0 BYTE DE) & DONG THOI GIAN MINH BACH TIENG VIET ----
      if (m === "POST" && p === "/v1/vaults/cleanup-drills") {
        const deleted = await (store.deleteDrillVaults ? store.deleteDrillVaults(ctx) : 0);
        return sendJson(200, { ok: true, deleted_drills: deleted });
      }

      if (m === "GET" && p === "/v1/vaults") {
        const includeDrills = url.searchParams.get("include_drills") === "1";
        const allList = await store.listVaults(ctx);
        const drillCount = allList.filter(v => v.is_drill === true || (v.seal_manifest && v.seal_manifest.is_drill === true)).length;
        const list = includeDrills ? allList : allList.filter(v => !(v.is_drill === true || (v.seal_manifest && v.seal_manifest.is_drill === true)));
        const items = list.map(v => ({
          is_drill: Boolean(v.is_drill || (v.seal_manifest && v.seal_manifest.is_drill)),
          vault_id: v.vault_id,
          school_id: v.school_id,
          title: v.title || (v.seal_manifest && v.seal_manifest.title) || v.vault_id,
          room_code: v.room_code || (v.seal_manifest && v.seal_manifest.room_code) || makeRoomCode(v.vault_id),
          visual_seal: v.visual_seal || (v.seal_manifest && v.seal_manifest.visual_seal) || makeVisualSeal(v),
          visibility_mode: v.visibility_mode,
          duration_min: Number((v.policy_snapshot && v.policy_snapshot.duration_min) || v.duration_min || 45),
          scheduled_start_at: v.scheduled_start_at || (v.seal_manifest && v.seal_manifest.scheduled_start_at) || null,
          auto_stream_grading: Boolean(v.auto_stream_grading || (v.seal_manifest && v.seal_manifest.auto_stream_grading)),
          campus_id: String(v.campus_id || (v.seal_manifest && v.seal_manifest.campus_id) || "ALL"),
          campus_name: String(v.campus_name || (v.seal_manifest && v.seal_manifest.campus_name) || ""),
          grade: Number(v.grade || (v.policy_snapshot && v.policy_snapshot.grade) || (v.seal_manifest && v.seal_manifest.grade) || 0) || null,
          subject_code: String(v.subject_code || (v.policy_snapshot && v.policy_snapshot.subject_code) || (v.seal_manifest && v.seal_manifest.subject_code) || "").toUpperCase() || null,
          exam_kind: String(v.exam_kind || (v.policy_snapshot && v.policy_snapshot.exam_kind) || (v.seal_manifest && v.seal_manifest.exam_kind) || "SCHOOL_COMMON_EXAM"),
          source_mode: String((v.policy_snapshot && v.policy_snapshot.source_mode) || ""),
          source_tier: String(v.source_tier || (v.seal_manifest && v.seal_manifest.source_tier) || ""),
          created_at: v.created_at || (v.seal_manifest && v.seal_manifest.sealed_at) || null,
          shifts: (v.shift_packs || []).map(sp => ({ shift_no: sp.shift_no, state: sp.state })),
          has_reserve: Boolean(v.reserve_pack)
        }));
        return sendJson(200, { ok: true, count: items.length, drill_count: drillCount, items });
      }

      const mTimeline = p.match(/^\/v1\/vaults\/([^/]+)\/timeline$/);
      if (m === "GET" && mTimeline) {
        const vid = mTimeline[1];
        const v = await store.getVault(ctx, vid);
        if (!v) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const logs = await store.listAuditLogs(ctx, vid);
        const sessions = await store.listSessions(ctx, { vault_id: vid });
        const subs = await store.listSubmissions(ctx, { vault_id: vid });
        const jobs = await store.listGradingJobs(ctx, { vault_id: vid });
        const events = logs.map(describeAuditVietnamese);
        const releasedCount = (v.shift_packs || []).filter(sp => sp.state === "RELEASED").length;
        const finalizedCount = subs.filter(x => x.grading_state === "FINALIZED").length;
        const stage = finalizedCount > 0 && finalizedCount === subs.length
          ? "FINALIZED"
          : (jobs.length > 0 ? "GRADING" : (releasedCount > 0 ? "RELEASED" : "SEALED"));
        return sendJson(200, {
          ok: true,
          vault_id: vid,
          title: v.title || (v.seal_manifest && v.seal_manifest.title) || vid,
          room_code: v.room_code || (v.seal_manifest && v.seal_manifest.room_code) || makeRoomCode(vid),
          visual_seal: v.visual_seal || (v.seal_manifest && v.seal_manifest.visual_seal) || makeVisualSeal(v),
          stage,
          integrity: {
            preview_count: logs.filter(l => String(l.action || "").includes("PREVIEW")).length,
            break_glass_count: logs.filter(l => String(l.action || "").includes("BREAK_GLASS") && String(l.action || "").includes("OPEN")).length,
            active_sessions: sessions.length,
            total_submissions: subs.length,
            finalized_count: finalizedCount,
            graded_jobs_count: jobs.length
          },
          events
        });
      }

      // ---- 3A. v8.8 STAGE C: PHAN PHONG CO DINH, KHOA VAI TRO DONG & LAP KET SAT TU 1 TEP WORD ----
      if (m === "POST" && p === "/v1/council/room-plans") {
        if (!isSchoolExamAdmin(ctx)) return sendJson(403, { error: "FORBIDDEN_COUNCIL_ONLY" });
        const body = await readJsonBody(req);
        const saved = await store.upsertExamRoomPlan(ctx, {
          plan_id: body.plan_id,
          academic_year_id: body.academic_year_id || ctx.academic_year_id || "2026-2027",
          title: body.title || "Sơ đồ phân phòng thi",
          split_mode: body.split_mode || "max_per_room",
          rooms: Array.isArray(body.rooms) ? body.rooms : [],
          created_by: ctx.uid
        });
        // Dong bo tu dong danh sach thi sinh theo tung phong vao class_rosters de xac thuc vao phong
        for (const rm of (saved.rooms || [])) {
          if (rm && rm.room_label && Array.isArray(rm.students) && rm.students.length) {
            await store.saveRoster(ctx, String(rm.room_label), rm.students);
          }
        }
        await store.appendAudit(ctx, "COUNCIL_ROOM_PLAN_SAVED", saved.plan_id, { rooms: (saved.rooms || []).length, total_students: saved.total_students });
        return sendJson(201, { ok: true, plan: saved });
      }

      if (m === "GET" && p === "/v1/council/room-plans") {
        if (!isSchoolExamAdmin(ctx) && !hasScope(ctx, "proctor")) return sendJson(403, { error: "FORBIDDEN_COUNCIL_READ" });
        const plans = await store.listExamRoomPlans(ctx);
        return sendJson(200, { ok: true, count: plans.length, items: plans });
      }

      if (m === "GET" && p === "/v1/duty/my-status") {
        const active = await store.getActiveProctorDutyForUser(ctx, ctx.uid);
        const allMine = await store.listProctorDuties(ctx, { proctor_uid: ctx.uid });
        return sendJson(200, { ok: true, locked: Boolean(active), active_duty: active, duties: allMine });
      }

      if (m === "GET" && p === "/v1/duty/list") {
        if (!isSchoolExamAdmin(ctx) && !hasScope(ctx, "proctor")) return sendJson(403, { error: "FORBIDDEN_DUTY_LIST" });
        const vaultId = url.searchParams.get("vault_id") || undefined;
        const status = url.searchParams.get("status") || undefined;
        const items = await store.listProctorDuties(ctx, { vault_id: vaultId, status });
        return sendJson(200, { ok: true, count: items.length, items });
      }

      if (m === "POST" && p === "/v1/duty/assign") {
        if (!isSchoolExamAdmin(ctx)) return sendJson(403, { error: "FORBIDDEN_COUNCIL_ONLY" });
        const body = await readJsonBody(req);
        const vaultId = String(body.vault_id || "");
        const subjectCode = String(body.subject_code || "").trim().toUpperCase();
        const assignments = Array.isArray(body.assignments) ? body.assignments : [body];
        if (!vaultId || !assignments.length) return sendJson(400, { error: "MISSING_VAULT_OR_ASSIGNMENTS" });
        const saved = [];
        for (const a of assignments) {
          if (!a || !a.proctor_uid) continue;
          // Tu dong canh bao neu giao vien duoc phan cong coi thi dung mon minh day
          const taughtSubs = Array.isArray(a.proctor_subjects) ? a.proctor_subjects.map(x => String(x).toUpperCase()) : [];
          let conflict = false;
          let reason = "";
          if (subjectCode && taughtSubs.some(s => s === subjectCode || s.startsWith(subjectCode + ":"))) {
            conflict = true;
            reason = `Giám thị đang giảng dạy môn ${subjectCode} (trùng môn thi)`;
          } else if (subjectCode) {
            const grpMem = await store.listSubjectGroupMembers(ctx, { user_uid: String(a.proctor_uid), active_only: true });
            if (grpMem.some(mRow => mRow.subject_group === subjectCode || mRow.subject_group.startsWith(subjectCode + ":"))) {
              conflict = true;
              reason = `Giám thị thuộc Nhóm môn ${subjectCode} (trùng môn thi)`;
            }
          }
          saved.push(await store.upsertProctorDuty(ctx, {
            duty_id: a.duty_id,
            vault_id: vaultId,
            shift_no: Number(a.shift_no ?? body.shift_no ?? 1),
            room_label: String(a.room_label || "Phòng 01"),
            proctor_uid: String(a.proctor_uid),
            proctor_name: String(a.proctor_name || a.proctor_uid),
            subject_code: subjectCode,
            status: body.activate_now ? "ACTIVE" : "SCHEDULED",
            conflict_warning: conflict,
            conflict_reason: reason,
            created_by: ctx.uid
          }));
        }
        await store.appendAudit(ctx, "PROCTOR_DUTY_ASSIGNED", vaultId, { count: saved.length, conflicts: saved.filter(x => x.conflict_warning).length });
        return sendJson(201, { ok: true, count: saved.length, items: saved });
      }

      if (m === "POST" && p === "/v1/duty/activate") {
        if (!isSchoolExamAdmin(ctx)) return sendJson(403, { error: "FORBIDDEN_COUNCIL_ONLY" });
        const body = await readJsonBody(req);
        const updated = await store.setProctorDutiesStatus(ctx, {
          duty_id: body.duty_id,
          vault_id: body.vault_id,
          proctor_uid: body.proctor_uid,
          shift_no: body.shift_no
        }, "ACTIVE");
        await store.appendAudit(ctx, "PROCTOR_DUTY_ACTIVATED", String(body.vault_id || body.duty_id || "all"), { count: updated.length });
        return sendJson(200, { ok: true, count: updated.length, items: updated });
      }

      if (m === "POST" && p === "/v1/duty/release") {
        if (!isSchoolExamAdmin(ctx)) return sendJson(403, { error: "FORBIDDEN_COUNCIL_ONLY" });
        const body = await readJsonBody(req);
        const updated = await store.setProctorDutiesStatus(ctx, {
          duty_id: body.duty_id,
          vault_id: body.vault_id,
          proctor_uid: body.proctor_uid,
          shift_no: body.shift_no
        }, "RELEASED");
        await store.appendAudit(ctx, "PROCTOR_DUTY_RELEASED", String(body.vault_id || body.duty_id || "all"), { count: updated.length });
        return sendJson(200, { ok: true, count: updated.length, items: updated });
      }

      if (m === "POST" && p === "/v1/vaults/assemble-direct-word") {
        if (!isSchoolExamAdmin(ctx) && !hasScope(ctx, "dept_lead")) {
          return sendJson(403, { error: "FORBIDDEN_DIRECT_WORD_VAULT" });
        }
        const body = await readJsonBody(req);
        const wordMatrixMixIn = body.word_matrix_mix && Array.isArray(body.word_matrix_mix.file_groups) && body.word_matrix_mix.file_groups.length ? body.word_matrix_mix : null;
        const shiftGroupsIn = Array.isArray(body.shift_groups) && body.shift_groups.length ? body.shift_groups : null;
        const itemsIn = Array.isArray(body.items) ? body.items : [];
        if (!itemsIn.length && !shiftGroupsIn && !wordMatrixMixIn) return sendJson(400, { error: "EMPTY_WORD_QUESTIONS" });

        const vaultId = crypto.randomUUID();
        const subjectCode = String(body.subject_code || "TOAN").trim().toUpperCase();
        const grade = Number(body.grade || 8);
        const bundles = [];
        for (const it of itemsIn) {
          const qType = String(it.type || it.q_type || "mc").toLowerCase();
          const rawTf = Array.isArray(it.tf_statements) ? it.tf_statements : [];
          const rawOpts = Array.isArray(it.options) ? it.options : (Array.isArray(it.options_json) ? it.options_json : []);
          const tfAns = qType === "tf"
            ? resolveWordTfAnswers(rawTf, it.tf_answers, it.hdg || it.hdg_html || "")
            : undefined;
          const hdg = it.hdg || it.hdg_html || "";
          const meta = await store.insertSplitQuestion(ctx, {
            meta: {
              scope_id: "direct_exam:" + vaultId,
              pool_visibility: "exam_restricted",
              grade,
              subject_code: subjectCode,
              sub_subject: it.sub_subject || body.sub_subject || null,
              folder_path: ["Đề Word trực tiếp", body.title || vaultId.slice(0, 8)],
              q_type: qType,
              taxonomy_tags: { bloom: it.level || "NB" },
              stimulus_id: it.stimulus_id || null,
              stimulus_order: Number(it.stimulus_order || 0),
              estimated_sec: Number(it.estimated_sec || 90),
              precheck_sha256: sha256Hex(canonicalJson({ stem: it.stem_html || it.stem || "", vaultId })),
              status: "approved",
              approval_mode: "direct_word_council",
              author_uid: ctx.uid,
              reviewer_uid: ctx.uid
            },
            content: {
              stem_html: it.stem_html || it.stem || "",
              options_json: qType === "tf" ? stripOptionSecrets("tf", rawTf) : rawOpts,
              asset_hashes: it.asset_hashes || [],
              essay_input_modes: it.essay_input_modes || ["typed", "direct_photo", "paper_scan"],
              autofix_log: it.autofix_log || []
            },
            keys: {
              answer_payload: it.answer_payload || {
                correct_index: it.correct_index,
                tf_answers: tfAns,
                short_answer: it.short_answer,
                accepted: it.accepted || (it.short_answer != null ? [it.short_answer] : [])
              },
              structured_rubric: it.structured_rubric || (qType === "essay" ? parseStructuredRubricFromHdg(hdg || it.essay_rubric || "", it.max_pts || 1.0) : null),
              hdg_html: hdg
            }
          });
          const b = await store.getInternalQuestionBundle(ctx, meta.id);
          if (b) bundles.push(b);
        }

        let shiftPacksRaw = [];
        let wordSimilarPairsDetected = 0;
        if (wordMatrixMixIn) {
          const builtFileGroups = [];
          for (let fi = 0; fi < wordMatrixMixIn.file_groups.length; fi++) {
            const fg = wordMatrixMixIn.file_groups[fi];
            const gItems = Array.isArray(fg && fg.items) ? fg.items : [];
            const gBundles = [];
            for (let qi = 0; qi < gItems.length; qi++) {
              const it = gItems[qi];
              const qType = String(it.type || it.q_type || "mc").toLowerCase();
              const rawTf = Array.isArray(it.tf_statements) ? it.tf_statements : [];
              const rawOpts = Array.isArray(it.options) ? it.options : (Array.isArray(it.options_json) ? it.options_json : []);
              const tfAns = qType === "tf"
                ? resolveWordTfAnswers(rawTf, it.tf_answers, it.hdg || it.hdg_html || "")
                : undefined;
              const hdg = it.hdg || it.hdg_html || "";
              const meta = await store.insertSplitQuestion(ctx, {
                meta: {
                  scope_id: "direct_exam:" + vaultId,
                  pool_visibility: "exam_restricted",
                  grade,
                  subject_code: subjectCode,
                  sub_subject: it.sub_subject || body.sub_subject || null,
                  folder_path: ["Đề Word trực tiếp", fg.file_name || ("Đề gốc " + (fi + 1))],
                  q_type: qType,
                  taxonomy_tags: { bloom: it.level || "NB", orig_q_no: Number(it.orig_q_no || (qi + 1)) },
                  stimulus_id: it.stimulus_id || null,
                  stimulus_order: Number(it.stimulus_order || 0),
                  estimated_sec: Number(it.estimated_sec || 90),
                  precheck_sha256: sha256Hex(canonicalJson({ stem: it.stem_html || it.stem || "", vaultId, fi, qi })),
                  status: "approved",
                  approval_mode: "direct_word_council",
                  author_uid: ctx.uid,
                  reviewer_uid: ctx.uid
                },
                content: {
                  stem_html: it.stem_html || it.stem || "",
                  options_json: qType === "tf" ? stripOptionSecrets("tf", rawTf) : rawOpts,
                  asset_hashes: it.asset_hashes || [],
                  essay_input_modes: it.essay_input_modes || ["typed", "direct_photo", "paper_scan"],
                  autofix_log: it.autofix_log || []
                },
                keys: {
                  answer_payload: it.answer_payload || {
                    correct_index: it.correct_index,
                    tf_answers: tfAns,
                    short_answer: it.short_answer,
                    accepted: it.accepted || (it.short_answer != null ? [it.short_answer] : [])
                  },
                  structured_rubric: it.structured_rubric || (qType === "essay" ? parseStructuredRubricFromHdg(hdg || it.essay_rubric || "", it.max_pts || 1.0) : null),
                  hdg_html: hdg
                }
              });
              const b = await store.getInternalQuestionBundle(ctx, meta.id);
              if (b) gBundles.push(b);
            }
            builtFileGroups.push({ file_index: fi, file_name: fg.file_name || ("Đề gốc " + (fi + 1)), bundles: gBundles });
          }
          const mixed = assembleDirectWordMatrixMix({
            fileGroups: builtFileGroups,
            matrixCells: Array.isArray(wordMatrixMixIn.matrix_cells) ? wordMatrixMixIn.matrix_cells : [],
            shiftCount: Number(body.shift_count || 1),
            codesPerShift: Number(body.codes_per_shift || 2),
            includeReserve: Boolean(body.include_reserve),
            collapseAboveVd: Boolean(wordMatrixMixIn.collapse_above_vd),
            similarityThreshold: Number(wordMatrixMixIn.similarity_threshold || 0.75),
            linkSameOrderAcrossFiles: Boolean(wordMatrixMixIn.link_same_order_across_files),
            shuffleQuestions: body.shuffle_questions !== false,
            shuffleOptions: body.shuffle_options !== false,
            seed: body.seed || Date.now()
          });
          if (!mixed.ok) return sendJson(409, mixed);
          shiftPacksRaw = mixed.shifts;
          wordSimilarPairsDetected = mixed.similar_pairs_detected || 0;
        } else if (shiftGroupsIn) {
          let shiftIdx = 0;
          for (const grp of shiftGroupsIn) {
            const gItems = Array.isArray(grp && grp.items) ? grp.items : [];
            if (!gItems.length) continue;
            const gBundles = [];
            for (const it of gItems) {
              const qType = String(it.type || it.q_type || "mc").toLowerCase();
              const rawTf = Array.isArray(it.tf_statements) ? it.tf_statements : [];
              const rawOpts = Array.isArray(it.options) ? it.options : (Array.isArray(it.options_json) ? it.options_json : []);
              const tfAns = qType === "tf"
                ? resolveWordTfAnswers(rawTf, it.tf_answers, it.hdg || it.hdg_html || "")
                : undefined;
              const hdg = it.hdg || it.hdg_html || "";
              const meta = await store.insertSplitQuestion(ctx, {
                meta: {
                  scope_id: "direct_exam:" + vaultId,
                  pool_visibility: "exam_restricted",
                  grade,
                  subject_code: subjectCode,
                  sub_subject: it.sub_subject || body.sub_subject || null,
                  folder_path: ["Đề Word trực tiếp", body.title || vaultId.slice(0, 8)],
                  q_type: qType,
                  taxonomy_tags: { bloom: it.level || "NB" },
                  stimulus_id: it.stimulus_id || null,
                  stimulus_order: Number(it.stimulus_order || 0),
                  estimated_sec: Number(it.estimated_sec || 90),
                  precheck_sha256: sha256Hex(canonicalJson({ stem: it.stem_html || it.stem || "", vaultId, g: grp.label || shiftIdx })),
                  status: "approved",
                  approval_mode: "direct_word_council",
                  author_uid: ctx.uid,
                  reviewer_uid: ctx.uid
                },
                content: {
                  stem_html: it.stem_html || it.stem || "",
                  options_json: qType === "tf" ? stripOptionSecrets("tf", rawTf) : rawOpts,
                  asset_hashes: it.asset_hashes || [],
                  essay_input_modes: it.essay_input_modes || ["typed", "direct_photo", "paper_scan"],
                  autofix_log: it.autofix_log || []
                },
                keys: {
                  answer_payload: it.answer_payload || {
                    correct_index: it.correct_index,
                    tf_answers: tfAns,
                    short_answer: it.short_answer,
                    accepted: it.accepted || (it.short_answer != null ? [it.short_answer] : [])
                  },
                  structured_rubric: it.structured_rubric || (qType === "essay" ? parseStructuredRubricFromHdg(hdg || it.essay_rubric || "", it.max_pts || 1.0) : null),
                  hdg_html: hdg
                }
              });
              const b = await store.getInternalQuestionBundle(ctx, meta.id);
              if (b) gBundles.push(b);
            }
            const gAsm = assembleDirectWordPacks({
              bundles: gBundles,
              codesPerShift: Number(body.codes_per_shift || 2),
              shuffleQuestions: body.shuffle_questions !== false,
              shuffleOptions: body.shuffle_options !== false,
              seed: Number(body.seed || Date.now()) + shiftIdx * 97
            });
            if (!gAsm.ok) return sendJson(400, gAsm);
            const isRes = Boolean(grp && grp.is_reserve);
            shiftIdx += 1;
            const sObj = { ...gAsm.shifts[0], shift_no: isRes ? 0 : shiftIdx, is_reserve: isRes };
            shiftPacksRaw.push(sObj);
          }
          if (!shiftPacksRaw.length) return sendJson(400, { error: "EMPTY_WORD_QUESTIONS" });
        } else {
          const assembled = assembleDirectWordPacks({
            bundles,
            codesPerShift: Number(body.codes_per_shift || 2),
            shuffleQuestions: body.shuffle_questions !== false,
            shuffleOptions: body.shuffle_options !== false,
            seed: body.seed || Date.now()
          });
          if (!assembled.ok) return sendJson(400, assembled);
          shiftPacksRaw = assembled.shifts;
        }

        let visMode = String(body.visibility_mode || "STRICT_BLIND").toUpperCase();
        if (!["OPEN_PREVIEW", "AUDITED_PREVIEW", "STRICT_BLIND"].includes(visMode)) visMode = "STRICT_BLIND";

        const livePolicies = await store.getLatestPolicies(ctx, "school");
        const scoringPolicy = body.scoring_policy_override || (livePolicies.scoring_policy && livePolicies.scoring_policy.payload) || DEFAULT_SCORING_POLICY;
        const policy_snapshot = {
          policy_version: (livePolicies.scoring_policy && livePolicies.scoring_policy.policy_version) || "2026.1",
          scoring_policy: scoringPolicy,
          duration_min: Number(body.duration_min || 45),
          strict_exam_no_phone: body.strict_exam_no_phone !== false,
          essay_grading_mode: body.essay_grading_mode || "AI_DRAFT_HUMAN_APPROVE",
          grace_sync_sec: Number(body.grace_sync_sec ?? 120),
          security_policy: buildSecurityPolicy(body),
          subject_code: subjectCode,
          grade,
          source_mode: wordMatrixMixIn ? "DIRECT_WORD_MATRIX_MIX_ISOLATED" : "DIRECT_WORD_ISOLATED",
          similar_pairs_excluded: wordSimilarPairsDetected,
          exam_campaign: body.exam_campaign || null,
          scheduled_at: body.scheduled_at || null
        };

        const shift_packs = shiftPacksRaw.map(s => ({
          shift_no: s.shift_no,
          is_reserve: Boolean(s.is_reserve),
          state: "SEALED",
          exam_codes: s.codes.map(c => c.exam_code),
          question_count: s.question_ids.length,
          total_estimated_sec: s.total_estimated_sec,
          avg_empirical_p: s.avg_empirical_p,
          envelope: envelopeEncrypt(ctx.school_id, s, masterKey, `${vaultId}:shift_${s.shift_no}`)
        }));

        const roomCode = makeRoomCode(vaultId);
        const visualSeal = makeVisualSeal({ vault_id: vaultId });
        const queuePolicy = normalizeQueuePolicy(body.queue_policy || { preset: body.queue_preset });
        const vault = await store.saveVault(ctx, {
          vault_id: vaultId,
          academic_year_id: ctx.academic_year_id || "2026-2027",
          scope_id: "school",
          title: body.title || `Thi chung (Đề Word) ${subjectCode} Khối ${grade}`,
          room_code: roomCode,
          visual_seal: visualSeal,
          duration_min: Number(body.duration_min || 45),
          scheduled_start_at: body.scheduled_start_at || null,
          auto_stream_grading: body.auto_stream_grading !== false,
          is_drill: body.is_drill === true,
          require_roster: body.require_roster === true,
          queue_policy: queuePolicy,
          visibility_mode: visMode,
          authorized_reviewer_uid: body.authorized_reviewer_uid || null,
          seal_manifest: {
            sealed_at: new Date().toISOString(),
            source_mode: "DIRECT_WORD",
            subject_code: subjectCode,
            grade,
            room_code: roomCode,
            visual_seal: visualSeal,
            title: body.title || `Thi chung (Đề Word) ${subjectCode} Khối ${grade}`,
            duration_min: Number(body.duration_min || 45),
            auto_stream_grading: body.auto_stream_grading !== false,
            is_drill: body.is_drill === true,
            require_roster: body.require_roster === true,
            queue_policy: queuePolicy,
            break_glass_approvals: [],
            zero_preview_verified: visMode === "STRICT_BLIND",
            campus_id: String(body.campus_id || "ALL"),
            campus_name: String(body.campus_name || ""),
            preview_audit: [],
            pool_depth_ratio: 1,
            pool_depth_warning: false,
            matrix_checksum: sha256Hex(canonicalJson({ source: "DIRECT_WORD", count: bundles.length }))
          },
          policy_snapshot,
          shift_packs,
          reserve_pack: null,
          break_glass_approvals: [],
          created_by: ctx.uid
        });

        await store.appendAudit(ctx, "VAULT_ASSEMBLE_DIRECT_WORD", vaultId, { subject_code: subjectCode, grade, question_count: bundles.length, codes: shift_packs[0].exam_codes });
        return sendJson(201, {
          ok: true,
          source_mode: "DIRECT_WORD",
          vault_id: vault.vault_id,
          room_code: roomCode,
          visual_seal: visualSeal,
          title: vault.title,
          duration_min: Number(body.duration_min || 45),
          school_id: ctx.school_id,
          visibility_mode: vault.visibility_mode,
          seal_manifest: vault.seal_manifest,
          policy_snapshot: vault.policy_snapshot,
          shifts: shift_packs.map(({ envelope, ...pub }) => pub)
        });
      }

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

        const rawMetaList = await store.listQbankMeta(ctx, {
          status: "approved",
          pool_visibility: isCrossSubjectHomeroom ? "open_practice" : (body.pool_visibility || undefined),
          only_auto_gradable: isCrossSubjectHomeroom
        });
        // v8.8: Luon chan cau dang bi bao loi NEEDS_REVISION & ap dung co chong boc trung 2 chieu
        const tierStatesAll = await store.listQbankTierStates(ctx, {});
        const tierById = new Map(tierStatesAll.map(t => [t.question_id, t]));
        const examKind = body.exam_kind === "CLASS_EXAM" ? "CLASS_EXAM" : "SCHOOL_COMMON_EXAM";
        const sourceTier = String(body.source_tier || "").toUpperCase();
        if (examKind === "SCHOOL_COMMON_EXAM" && (sourceTier === "PERSONAL" || sourceTier === "MIXED_TEACHER")) {
          return sendJson(403, { error: "FORBIDDEN_PERSONAL_POOL_IN_SCHOOL_EXAM", message: "Thi chung toàn trường chỉ được rút từ Kho Toàn trường hoặc Kho Tổ chuyên môn đã đồng thuận 100%." });
        }
        const expectedSubject = String(body.subject_code || "").trim().toUpperCase();
        const expectedGrade = Number(body.grade || 0);
        const allowCrossGrade = body.allow_cross_grade === true;
        for (const c of (body.cells || [])) {
          const cSub = String((c && c.subject_code) || "").trim().toUpperCase();
          const cGr = Number((c && c.grade) || 0);
          if (expectedSubject && cSub && cSub !== expectedSubject) {
            return sendJson(400, { error: "SUBJECT_OR_GRADE_MISMATCH", detail: { expected_subject: expectedSubject, cell_subject: cSub } });
          }
          if (expectedGrade > 0 && cGr > 0 && cGr !== expectedGrade && !allowCrossGrade) {
            return sendJson(400, { error: "SUBJECT_OR_GRADE_MISMATCH", detail: { expected_grade: expectedGrade, cell_grade: cGr } });
          }
        }
        let excludedUsageSet = new Set();
        if (body.exclude_used_in_class_exams || body.exclude_used_in_school_exams || body.exclude_used_in_class_id) {
          const allUsages = await store.listQuestionUsages(ctx, {});
          if (body.exclude_used_in_class_exams) {
            for (const qid of buildUsageExclusionSet(allUsages, { excludeExamKind: "CLASS_EXAM" })) excludedUsageSet.add(qid);
          }
          if (body.exclude_used_in_school_exams) {
            for (const qid of buildUsageExclusionSet(allUsages, { excludeExamKind: "SCHOOL_COMMON_EXAM" })) excludedUsageSet.add(qid);
          }
          if (body.exclude_used_in_class_id) {
            for (const qid of buildUsageExclusionSet(allUsages, { excludeClassId: body.exclude_used_in_class_id })) excludedUsageSet.add(qid);
          }
        }
        const metaList = rawMetaList.filter(mItem => {
          if (String(mItem.scope_id || "").startsWith("direct_exam:") || mItem.approval_mode === "direct_word_council") return false;
          if (excludedUsageSet.has(mItem.id)) return false;
          const ts = tierById.get(mItem.id);
          if (!ts) return !sourceTier; // Tuong thich nguoc 100% voi du lieu cu khi khong bat source_tier
          if (ts.tier === "NEEDS_REVISION") return false;
          if (sourceTier === "PERSONAL") return ts.tier === "PERSONAL" && ts.author_uid === ctx.uid;
          if (sourceTier === "GROUP") return ts.tier === "GROUP_APPROVED";
          if (sourceTier === "SCHOOL") return ts.tier === "GROUP_APPROVED" && ts.school_published === true;
          if (sourceTier === "MIXED_TEACHER") {
            if (ts.tier === "PERSONAL") return ts.author_uid === ctx.uid;
            if (ts.tier === "GROUP_APPROVED" && ts.school_published === true) return canTeacherAccessTier3Scope(ctx, ts.subject_group, ts.grade);
            return false;
          }
          // Mac dinh thi chung khong boc cau PERSONAL cua rieng giao vien hoac cau dang cho duyet
          if (ts.tier === "PERSONAL" || ts.tier === "GROUP_PENDING") return ts.author_uid === ctx.uid && examKind === "CLASS_EXAM";
          return true;
        });
        const bundles = (await Promise.all(metaList.map(mItem => store.getInternalQuestionBundle(ctx, mItem.id)))).filter(Boolean);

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
        if (!assembled.ok) return sendJson(409, assembled);

        // Dong bang Policy Snapshot tai giay phut niem phong
        const livePolicies = await store.getLatestPolicies(ctx, scopeId);
        const scoringPolicy = body.scoring_policy_override ||
          (livePolicies.scoring_policy && livePolicies.scoring_policy.payload) ||
          DEFAULT_SCORING_POLICY;
        const policy_snapshot = {
          policy_version: (livePolicies.scoring_policy && livePolicies.scoring_policy.policy_version) || "2026.1",
          scoring_policy: scoringPolicy,
          duration_min: Number(body.duration_min || 45),
          strict_exam_no_phone: body.strict_exam_no_phone !== false,
          essay_grading_mode: body.essay_grading_mode || "AI_DRAFT_HUMAN_APPROVE",
          grace_sync_sec: Number(body.grace_sync_sec ?? 120),
          security_policy: buildSecurityPolicy(body),
          subject_code: expectedSubject || subjectsInCells[0] || null,
          grade: expectedGrade || Number((body.cells && body.cells[0] && body.cells[0].grade) || 0) || null,
          exam_kind: examKind,
          source_tier: sourceTier || null,
          exam_campaign: body.exam_campaign || null,
          scheduled_at: body.scheduled_at || null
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

        const roomCode = makeRoomCode(vaultId);
        const visualSeal = makeVisualSeal({ vault_id: vaultId });
        const autoStreamGrading = body.auto_stream_grading === true;
        const isDrill = body.is_drill === true;
        const requireRoster = body.require_roster === true;
        const queuePolicy = normalizeQueuePolicy(body.queue_policy || {
          preset: body.queue_preset,
          join_window_sec: body.join_window_sec,
          submit_window_sec: body.submit_window_sec,
          join_rate_per_sec: body.join_rate_per_sec,
          submit_rate_per_sec: body.submit_rate_per_sec
        });
        const vault = await store.saveVault(ctx, {
          vault_id: vaultId,
          academic_year_id: ctx.academic_year_id || "2026-2027",
          scope_id: scopeId,
          title: body.title || "Kỳ kiểm tra EduShield v7.0",
          room_code: roomCode,
          visual_seal: visualSeal,
          duration_min: Number(body.duration_min || 45),
          scheduled_start_at: body.scheduled_start_at || null,
          auto_stream_grading: autoStreamGrading,
          is_drill: isDrill,
          require_roster: requireRoster,
          queue_policy: queuePolicy,
          visibility_mode: visMode,
          authorized_reviewer_uid: body.authorized_reviewer_uid || null,
          seal_manifest: {
            sealed_at: new Date().toISOString(),
            room_code: roomCode,
            visual_seal: visualSeal,
            title: body.title || "Kỳ kiểm tra EduShield v7.0",
            duration_min: Number(body.duration_min || 45),
            scheduled_start_at: body.scheduled_start_at || null,
            auto_stream_grading: autoStreamGrading,
            is_drill: isDrill,
            require_roster: requireRoster,
            authorized_reviewer_uid: body.authorized_reviewer_uid || null,
            queue_policy: queuePolicy,
            break_glass_approvals: [],
            zero_preview_verified: visMode === "STRICT_BLIND",
            campus_id: String(body.campus_id || "ALL"),
            campus_name: String(body.campus_name || ""),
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

        // Ghi nhan nhat ky su dung cau hoi (phuc vu chong boc trung 2 chieu)
        const usedQids = new Set();
        for (const sh of (assembled.shifts || [])) for (const qid of (sh.question_ids || [])) usedQids.add(qid);
        if (assembled.reserve && Array.isArray(assembled.reserve.question_ids)) {
          for (const qid of assembled.reserve.question_ids) usedQids.add(qid);
        }
        const usageRows = [...usedQids].map(qid => {
          const ts = tierById.get(qid);
          return {
            question_id: qid,
            exam_kind: examKind,
            vault_id: vaultId,
            class_id: String(body.class_id || ""),
            subject_group: ts ? ts.subject_group : "",
            grade: ts ? ts.grade : 0,
            used_by_uid: ctx.uid
          };
        });
        if (usageRows.length) await store.recordQuestionUsages(ctx, usageRows);

        await store.appendAudit(ctx, "VAULT_ASSEMBLE_SEAL", vaultId, {
          visibility_mode: visMode,
          shifts: shift_packs.length,
          has_reserve: Boolean(reserve_pack),
          pool_depth_ratio: assembled.pool_depth_ratio
        });

        // Tra ve BIEN LAI MA TRAN — 0 BYTE noi dung cau hoi hay dap an
        return sendJson(201, { room_code: roomCode, visual_seal: visualSeal, title: vault.title, duration_min: Number(body.duration_min || 45), school_id: ctx.school_id, is_drill: isDrill,
          ok: true,
          vault_id: vault.vault_id,
          visibility_mode: vault.visibility_mode,
          seal_manifest: vault.seal_manifest,
          policy_snapshot: vault.policy_snapshot,
          shifts: shift_packs.map(({ envelope, ...pub }) => pub),
          reserve: reserve_pack ? (({ envelope, ...pub }) => pub)(reserve_pack) : null
        });
      }

      // Xuat bo ma de in giay A4 2 mat & Bang dap an (CHI CHO PHEP KET SAT FILE WORD; KHOA CUNG NGAN HANG 100%)
      if (m === "GET" && /^\/v1\/vaults\/[^/]+\/paper-export$/.test(p)) {
        const vaultId = p.split("/")[3];
        if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "teacher")) {
          return sendJson(403, { error: "FORBIDDEN_PAPER_EXPORT" });
        }
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });

        const srcMode = String((vault.policy_snapshot && vault.policy_snapshot.source_mode) || "").toUpperCase();
        const isDirectWord = srcMode.startsWith("DIRECT_WORD");
        if (!isDirectWord) {
          await store.appendAudit(ctx, "VAULT_PAPER_EXPORT_DENIED_BANK", vaultId, { actor_uid: ctx.uid, source_mode: srcMode || "BANK" });
          return sendJson(403, {
            error: "BANK_VAULT_PAPER_EXPORT_FORBIDDEN",
            message: "Tuyệt đối không cho phép xuất đề/đáp án in giấy từ Ngân hàng câu hỏi. Tính năng này chỉ áp dụng cho kỳ thi lập từ file Word."
          });
        }

        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const exportType = String(url.searchParams.get("export_type") || "exam_pdf").toLowerCase();
        const allPacks = [...(vault.shift_packs || []), ...(vault.reserve_pack ? [vault.reserve_pack] : [])];
        const sp = allPacks.find(x => Number(x.shift_no) === shiftNo);
        if (!sp) return sendJson(404, { error: "SHIFT_NOT_FOUND" });

        const dec = envelopeDecrypt(ctx.school_id, sp.envelope, masterKey);
        const rawCodes = Array.isArray(dec && dec.codes) ? dec.codes : [];
        const letters = ["A", "B", "C", "D", "E", "F"];
        const bundleCache = new Map();

        const getBundle = async (qid) => {
          if (bundleCache.has(qid)) return bundleCache.get(qid);
          const b = await store.getInternalQuestionBundle(ctx, qid);
          bundleCache.set(qid, b || null);
          return b || null;
        };

        const enrichedCodes = [];
        for (const c of rawCodes) {
          const qs = Array.isArray(c.clean_questions) ? c.clean_questions : (Array.isArray(c.questions) ? c.questions : []);
          const permMap = c.option_perms || {};
          const items = [];
          for (let i = 0; i < qs.length; i++) {
            const q = qs[i];
            const b = await getBundle(q.question_id);
            const qt = String(q.q_type || (b && b.meta && b.meta.q_type) || "mc").toLowerCase();
            const ap = (b && b.keys && b.keys.answer_payload) || {};
            const hdgHtml = (b && b.keys && b.keys.hdg_html) || "";
            const rubric = (b && b.keys && b.keys.structured_rubric) || null;
            const optPerm = Array.isArray(q.option_perm) ? q.option_perm : (Array.isArray(permMap[q.question_id]) ? permMap[q.question_id] : null);

            let answerCell = "";
            if (qt === "mc") {
              const origIdx = Number(ap.correct_index);
              let dispIdx = origIdx;
              if (Array.isArray(optPerm) && Number.isInteger(origIdx)) {
                const pos = optPerm.indexOf(origIdx);
                if (pos >= 0) dispIdx = pos;
              }
              answerCell = (Number.isInteger(dispIdx) && dispIdx >= 0 && dispIdx < letters.length) ? letters[dispIdx] : "";
            } else if (qt === "tf") {
              const arr = resolveWordTfAnswers(q.options_json || [], ap.tf_answers, hdgHtml);
              answerCell = arr.map(v => (v ? "D" : "S")).join("");
            } else if (qt === "short") {
              const sv = ap.short_answer != null ? ap.short_answer : (Array.isArray(ap.accepted) && ap.accepted.length ? ap.accepted[0] : "");
              answerCell = String(sv == null ? "" : sv).trim();
            }

            items.push({
              order: Number(q.order || (i + 1)),
              question_id: q.question_id,
              q_type: qt,
              bloom: (q.taxonomy_tags && q.taxonomy_tags.bloom) || "NB",
              stem_html: q.stem_html || (b && b.content && b.content.stem_html) || "",
              options_json: Array.isArray(q.options_json) ? q.options_json : ((b && b.content && b.content.options_json) || []),
              answer_cell: answerCell,
              hdg_html: hdgHtml,
              structured_rubric: rubric
            });
          }
          enrichedCodes.push({ exam_code: String(c.exam_code || ""), questions: items });
        }

        if (!vault.seal_manifest) vault.seal_manifest = {};
        if (!Array.isArray(vault.seal_manifest.paper_export_audit)) vault.seal_manifest.paper_export_audit = [];
        vault.seal_manifest.paper_export_audit.push({
          uid: ctx.uid,
          at: new Date().toISOString(),
          shift_no: shiftNo,
          export_type: exportType,
          code_count: enrichedCodes.length
        });
        await store.saveVault(ctx, vault);
        await store.appendAudit(ctx, "VAULT_PAPER_EXPORT", vaultId, {
          actor_uid: ctx.uid,
          shift_no: shiftNo,
          export_type: exportType,
          code_count: enrichedCodes.length,
          exam_codes: enrichedCodes.map(x => x.exam_code)
        });

        let realSchoolName = ctx.school_name || "";
        let schoolLevelsPaper = [];
        let wardIdPaper = ctx.ward_id || "";
        let provIdPaper = ctx.prov_id || "";
        try {
          const allSchoolsForPaper = await platformService.listSchools();
          const schObj = (Array.isArray(allSchoolsForPaper) ? allSchoolsForPaper : []).find(s => s.school_id === (vault.school_id || ctx.school_id));
          if (schObj) {
            if (schObj.school_name) realSchoolName = schObj.school_name;
            if (Array.isArray(schObj.school_levels)) schoolLevelsPaper = schObj.school_levels;
            if (schObj.ward_id) wardIdPaper = schObj.ward_id;
            if (schObj.prov_id) provIdPaper = schObj.prov_id;
          }
        } catch (_) {}
        return sendJson(200, {
          ok: true,
          vault_id: vaultId,
          title: vault.title || vaultId,
          school_name: realSchoolName || "",
          school_levels: schoolLevelsPaper,
          ward_id: wardIdPaper,
          prov_id: provIdPaper,
          subject_code: (vault.policy_snapshot && vault.policy_snapshot.subject_code) || vault.subject_code || "",
          grade: (vault.policy_snapshot && vault.policy_snapshot.grade) || vault.grade || "",
          duration_min: Number((vault.policy_snapshot && vault.policy_snapshot.duration_min) || 45),
          shift_no: shiftNo,
          export_type: exportType,
          source_mode: srcMode,
          codes: enrichedCodes
        });
      }

      // Xem truoc de: khoa cung o STRICT_BLIND; ghi kiem toan & tat zero_preview_verified o AUDITED_PREVIEW
      if (m === "GET" && /^\/v1\/vaults\/[^/]+\/preview$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        if (vault.visibility_mode === "STRICT_BLIND") {
          await store.appendAudit(ctx, "VAULT_PREVIEW_DENIED_BLIND", vaultId, { actor_uid: ctx.uid });
          return sendJson(403, { error: "STRICT_BLIND_NO_PREVIEW" });
        }
        if (vault.visibility_mode === "AUDITED_PREVIEW") {
          const allowed = vault.authorized_reviewer_uid === ctx.uid || hasScope(ctx, "dept_lead");
          if (!allowed) return sendJson(403, { error: "NOT_AUTHORIZED_REVIEWER" });
        }
        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const sp = vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!sp) return sendJson(404, { error: "SHIFT_NOT_FOUND" });

        vault.seal_manifest.zero_preview_verified = false;
        vault.seal_manifest.preview_audit.push({ uid: ctx.uid, at: new Date().toISOString(), shift_no: shiftNo });
        await store.saveVault(ctx, vault);
        await store.appendAudit(ctx, "VAULT_PREVIEW_AUDITED", vaultId, { shift_no: shiftNo });

        const dec = envelopeDecrypt(ctx.school_id, sp.envelope, masterKey);
        return sendJson(200, {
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
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "homeroom") && !hasScope(ctx, "school_admin") && vault.created_by !== ctx.uid) {
          return sendJson(403, { error: "FORBIDDEN_RELEASE" });
        }
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack) return sendJson(404, { error: "SHIFT_NOT_FOUND" });
        targetPack.state = "RELEASED";
        targetPack.released_at = new Date().toISOString();
        targetPack.released_by = ctx.uid;
        if (body.queue_policy || body.join_window_sec !== undefined || body.submit_window_sec !== undefined) {
          const updatedQp = normalizeQueuePolicy(body.queue_policy || { preset: body.queue_preset, join_window_sec: body.join_window_sec, submit_window_sec: body.submit_window_sec });
          vault.queue_policy = updatedQp;
          vault.seal_manifest = { ...(vault.seal_manifest || {}), queue_policy: updatedQp };
          setCacheWithCap(vaultQueuePolicyCache, vaultId, { exp: Date.now() + 60 * 1000, policy: updatedQp }, 2000);
        }
        await store.saveVault(ctx, vault);
        releasedRoomCache.clear();
        const activatedDuties = await store.setProctorDutiesStatus(
          ctx,
          { vault_id: vaultId, shift_no: shiftNo, only_current_status: "SCHEDULED" },
          "ACTIVE"
        );
        await store.appendAudit(ctx, "VAULT_SHIFT_RELEASED", vaultId, { shift_no: shiftNo, activated_proctors: activatedDuties.length });
        // Giam thi bam phat de VAN MU NOI DUNG — chi nhan bien lai trang thai
        return sendJson(200, { ok: true, vault_id: vaultId, shift_no: shiftNo, state: "RELEASED" });
      }

      // Dieu chinh linh hoat Hang doi (0s -> 600s) & Giam sat Hang doi truc tiep
      if (m === "POST" && /^\/v1\/vaults\/[^/]+\/queue-policy$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "school_admin") && vault.created_by !== ctx.uid) {
          return sendJson(403, { error: "FORBIDDEN_QUEUE_POLICY" });
        }
        const body = await readJsonBody(req);
        const qp = normalizeQueuePolicy(body.queue_policy || body);
        vault.queue_policy = qp;
        vault.seal_manifest = { ...(vault.seal_manifest || {}), queue_policy: qp };
        await store.saveVault(ctx, vault);
        releasedRoomCache.clear();
        setCacheWithCap(vaultQueuePolicyCache, vaultId, { exp: Date.now() + 60 * 1000, policy: qp }, 2000);
        await store.appendAudit(ctx, "VAULT_QUEUE_POLICY_UPDATED", vaultId, qp);
        return sendJson(200, { ok: true, vault_id: vaultId, queue_policy: qp });
      }

      // ---- v8.7: ROLLING BEACON 30s, PSYCHOMETRICS & PENDING_VERIFICATION ----
      const isStudentOnly = Array.isArray(ctx.scopes) && ctx.scopes.length > 0 && ctx.scopes.every(s => s === "student");

      if (m === "GET" && /^\/v1\/vaults\/[^/]+\/beacon$/.test(p)) {
        if (isStudentOnly) return sendJson(403, { error: "FORBIDDEN_STUDENT_ROLE" });
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const secPol = (vault.policy_snapshot && vault.policy_snapshot.security_policy) || buildSecurityPolicy({});
        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const bc = computeRollingBeacon(secPol.beacon_secret, vault.vault_id, shiftNo);
        return sendJson(200, { ok: true, vault_id: vault.vault_id, shift_no: shiftNo, enabled: Boolean(secPol.additive_enhancements?.rolling_beacon_30s), ...bc });
      }

      if (m === "POST" && /^\/v1\/vaults\/[^/]+\/psychometrics\/run$/.test(p)) {
        if (isStudentOnly) return sendJson(403, { error: "FORBIDDEN_STUDENT_ROLE" });
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const body = await readJsonBody(req);
        const subjectCode = String(body.subject_code || "ALL").trim().toUpperCase();
        const [sessions, submissions, ledgers, baselines, qMetas] = await Promise.all([
          store.listSessions(ctx, { vault_id: vaultId }),
          store.listSubmissions(ctx, { vault_id: vaultId }),
          store.listEvidenceByVault(ctx, vaultId),
          store.listBaselinesBySchool(ctx, subjectCode),
          store.listQbankMeta(ctx, {})
        ]);
        const bloomByQid = {};
        for (const qm of (qMetas || [])) {
          if (qm && qm.id && qm.taxonomy_tags && qm.taxonomy_tags.bloom) bloomByQid[qm.id] = qm.taxonomy_tags.bloom;
        }
        const psy = runVaultPsychometrics({ vaultId, subjectCode, sessions, submissions, ledgers, baselines, bloomByQid });
        const savedCases = [];
        for (const vc of psy.casesToUpsert) {
          savedCases.push(await store.upsertVerificationCase(ctx, vc));
        }
        if (body.update_baselines !== false) {
          for (const bl of psy.cleanBaselines) {
            await store.upsertStudentBaseline(ctx, bl);
          }
        }
        await store.appendAudit(ctx, "PSYCHOMETRICS_RUN_V87", vaultId, {
          submissions: submissions.length,
          flagged_cases: savedCases.length,
          baselines_updated: psy.cleanBaselines.length
        });
        return sendJson(200, { ok: true, vault_id: vaultId, total_analyzed: submissions.length, flagged_count: savedCases.length, cases: savedCases, report: psy.report });
      }

      if (m === "GET" && p === "/v1/verification-cases") {
        if (isStudentOnly) return sendJson(403, { error: "FORBIDDEN_STUDENT_ROLE" });
        const vaultId = url.searchParams.get("vault_id") || undefined;
        const status = url.searchParams.get("status") || undefined;
        const list = await store.listVerificationCases(ctx, { vault_id: vaultId, status });
        const enriched = await Promise.all(list.map(async vc => {
          const led = await store.getEvidenceLedger(ctx, vc.session_id);
          return { ...vc, evidence_summary: led ? { last_ev_seq: led.last_ev_seq, last_ev_head: led.last_ev_head, tamper_flag: led.tamper_flag, honeypot_hit: led.honeypot_hit, violations_count: led.violations_count, stale_photo_count: led.stale_photo_count, events_compact: led.events_compact } : null };
        }));
        return sendJson(200, { ok: true, count: enriched.length, cases: enriched });
      }

      if (m === "POST" && /^\/v1\/verification-cases\/[^/]+\/resolve$/.test(p)) {
        if (isStudentOnly) return sendJson(403, { error: "FORBIDDEN_STUDENT_ROLE" });
        const caseId = p.split("/")[3];
        const body = await readJsonBody(req);
        const nextStatus = String(body.status || "").trim().toUpperCase();
        if (!["VERIFIED_CLEARED", "CONFIRMED_VIOLATION", "RETEST_REQUIRED"].includes(nextStatus)) {
          return sendJson(400, { error: "INVALID_VERIFICATION_STATUS" });
        }
        const resolved = await store.resolveVerificationCase(ctx, caseId, {
          status: nextStatus,
          defense_note: body.defense_note || "",
          resolved_by_uid: ctx.uid
        });
        if (!resolved) return sendJson(404, { error: "VERIFICATION_CASE_NOT_FOUND" });
        if (nextStatus === "VERIFIED_CLEARED") {
          try {
            const [subs, sess, led, prevBase] = await Promise.all([
              store.listSubmissions(ctx, { vault_id: resolved.vault_id }),
              store.getSession(ctx, resolved.session_id),
              store.getEvidenceLedger(ctx, resolved.session_id),
              store.getStudentBaseline(ctx, resolved.student_sbd, body.subject_code || "ALL")
            ]);
            const sub = (subs || []).find(x => x.session_id === resolved.session_id);
            if (sub) {
              const met = extractSessionMetrics({ submission: sub, session: sess, ledger: led });
              await store.upsertStudentBaseline(ctx, computeUpdatedBaseline(prevBase, resolved.student_sbd, body.subject_code || "ALL", met));
            }
          } catch {}
        }
        await store.appendAudit(ctx, "VERIFICATION_CASE_RESOLVED", caseId, { status: nextStatus, session_id: resolved.session_id, sbd: resolved.student_sbd });
        return sendJson(200, { ok: true, case: resolved });
      }

      if (m === "GET" && /^\/v1\/vaults\/[^/]+\/queue-status$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const qp = normalizeQueuePolicy(vault.queue_policy || (vault.seal_manifest && vault.seal_manifest.queue_policy));
        return sendJson(200, { ok: true, queue_policy: qp, ...queueGate.getStatus(vaultId, shiftNo) });
      }

      // Dap kinh 2 chia khan cap (Break-Glass): CHI hoat dong SAU khi da Phat de, can 2 tai khoan khac nhau
      if (m === "POST" && /^\/v1\/vaults\/[^/]+\/break-glass$/.test(p)) {
        const vaultId = p.split("/")[3];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_BREAK_GLASS" });
        }
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const reason = String(body.reason || "").trim();
        if (reason.length < 6) return sendJson(400, { error: "REASON_REQUIRED" });

        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack || targetPack.state !== "RELEASED") {
          return sendJson(409, { error: "BREAK_GLASS_ONLY_AFTER_RELEASE" });
        }

        const existing = vault.break_glass_approvals.filter(x => x.shift_no === shiftNo);
        if (!existing.some(x => x.uid === ctx.uid)) {
          vault.break_glass_approvals.push({ shift_no: shiftNo, uid: ctx.uid, reason, at: new Date().toISOString() });
          await store.saveVault(ctx, vault);
          await store.appendAudit(ctx, "BREAK_GLASS_APPROVAL", vaultId, { shift_no: shiftNo, reason });
        }

        const distinctSigners = [...new Set(vault.break_glass_approvals.filter(x => x.shift_no === shiftNo).map(x => x.uid))];
        if (distinctSigners.length < 2) {
          return sendJson(202, { ok: true, status: "AWAITING_SECOND_KEY", signers: distinctSigners.length });
        }

        const dec = envelopeDecrypt(ctx.school_id, targetPack.envelope, masterKey);
        await store.appendAudit(ctx, "BREAK_GLASS_UNLOCKED", vaultId, { shift_no: shiftNo, signers: distinctSigners, reason });
        return sendJson(200, { ok: true, status: "UNLOCKED_WITH_2_KEYS", signers: distinctSigners, codes: dec.codes });
      }

      // ---- 5. EXAM SESSIONS (SINGLE LEASE + TRANSFER PIN 6 SO + WATERMARK + SERVER GRADING) ----
      if (m === "GET" && p === "/v1/sessions") {
        if (!hasScope(ctx, "proctor") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_LIST_SESSIONS" });
        }
        const vid = url.searchParams.get("vault_id") || "";
        const rows = await store.listSessions(ctx, vid ? { vault_id: vid } : {});
        // Tra danh sach phien mu de 100% cho Tram Giam thi
        const items = rows.map(r => ({
          session_id: r.session_id,
          vault_id: r.vault_id,
          shift_no: r.shift_no,
          exam_code: r.exam_code,
          student_sbd: r.student_sbd,
          class_id: r.class_id,
          status: r.status,
          extra_time_sec: Number(r.extra_time_sec || 0),
          started_at: r.started_at || null,
          last_heartbeat_at: r.last_heartbeat_at || r.started_at || null,
          answered_count: Number(r.answered_count ?? (Object.keys(r.draft_answers || {}).length + Object.keys(r.draft_essay_answers || {}).length)),
          server_deadline_ms: r.server_deadline_ms || null,
          connection_state: r.status === "SUBMITTED"
            ? "SUBMITTED"
            : ((Date.now() - new Date(r.last_heartbeat_at || r.started_at || Date.now()).getTime()) > 45000 ? "STALE" : "ONLINE")
        }));
        return sendJson(200, { ok: true, count: items.length, items });
      }

      if (m === "POST" && p === "/v1/sessions/start") {
        const body = await readJsonBody(req);
        let vault = body.vault_id ? await store.getVault(ctx, body.vault_id) : null;
        if (!vault && (body.room_code || body.vault_id)) {
          vault = await store.findVaultByRoomCode(ctx, body.room_code || body.vault_id);
        }
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        body.vault_id = vault.vault_id;
        const shiftNo = Number(body.shift_no ?? 1);
        const targetPack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!targetPack || targetPack.state !== "RELEASED") {
          return sendJson(403, { error: "SHIFT_NOT_RELEASED" });
        }
        const dec = envelopeDecrypt(ctx.school_id, targetPack.envelope, masterKey);
        const codeIdx = Math.abs(parseInt(sha256Hex(body.student_sbd || ctx.uid).slice(0, 8), 16)) % dec.codes.length;
        const chosenCode = dec.codes[codeIdx];

        const sessionId = crypto.randomUUID();
        const leaseId = crypto.randomUUID();
        const watermarkCode = buildForensicWatermark(ctx.school_id, vault.vault_id, shiftNo, body.student_sbd || ctx.uid, sessionId);
        const phachId = "PH-" + sha256Hex(`${ctx.school_id}|${sessionId}|${body.student_sbd || ctx.uid}`).slice(0, 8).toUpperCase();
        const sess = await store.saveSession(ctx, {
          session_id: sessionId,
          vault_id: vault.vault_id,
          shift_no: shiftNo,
          exam_code: chosenCode.exam_code,
          student_sbd: body.student_sbd || ctx.uid,
          class_id: body.class_id || "UNKNOWN",
          active_lease_id: leaseId,
          watermark_code: watermarkCode,
          phach_id: phachId,
          extra_time_sec: 0,
          server_deadline_ms: Date.now() + Number(vault.policy_snapshot.duration_min || 45) * 60000,
          last_heartbeat_at: new Date().toISOString(),
          answered_count: 0,
          draft_answers: {},
          draft_essay_answers: {},
          transfer_pin_hash: null,
          transfer_pin_exp: null,
          status: "ACTIVE",
          started_at: new Date().toISOString()
        });

        // Chi gui noi dung sach (0 BYTE dap an / HDG) xuong may thi sinh
        return sendJson(201, {
          ok: true,
          session_id: sess.session_id,
          lease_id: leaseId,
          exam_code: chosenCode.exam_code,
          watermark_code: watermarkCode,
          phach_id: phachId,
          room_code: vault.room_code || (vault.seal_manifest && vault.seal_manifest.room_code) || makeRoomCode(vault.vault_id),
          duration_min: Number(vault.policy_snapshot.duration_min || 45),
          duration_sec: Number(vault.policy_snapshot.duration_min || 45) * 60,
          server_deadline_ms: sess.server_deadline_ms,
          questions: chosenCode.clean_questions
        });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/heartbeat$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.active_lease_id !== body.lease_id) {
          return sendJson(409, { error: "SESSION_LEASE_REVOKED" });
        }
        if (sess.server_deadline_ms && Date.now() > Number(sess.server_deadline_ms) + 15000) {
          return sendJson(409, { error: "EXAM_DEADLINE_EXCEEDED" });
        }
        sess.draft_answers = { ...(sess.draft_answers || {}), ...(body.draft_answers || {}) };
        if (body.draft_essay_answers && typeof body.draft_essay_answers === "object") {
          sess.draft_essay_answers = { ...(sess.draft_essay_answers || {}), ...body.draft_essay_answers };
        }
        sess.last_heartbeat_at = new Date().toISOString();
        sess.answered_count = Object.keys(sess.draft_answers || {}).length + Object.keys(sess.draft_essay_answers || {}).length;
        await store.saveSession(ctx, sess);
        let evAckSeq = 0, nextHbNonce = "", tamperFlag = false, liveRisk = 0;
        if (body.ev_delta || body.item_ms_delta || body.item_ts_delta || body.essay_tel || body.stale_photo_delta || body.hb_nonce) {
          const prevLed = await store.getEvidenceLedger(ctx, sessionId);
          const mergedLed = mergeEvidenceDelta(prevLed, sessionId, sess.vault_id, sess.student_sbd, body);
          const savedLed = await store.upsertEvidenceLedger(ctx, mergedLed);
          evAckSeq = savedLed.last_ev_seq;
          nextHbNonce = savedLed.expected_hb_nonce;
          tamperFlag = savedLed.tamper_flag;
          liveRisk = Number(savedLed.risk_summary?.live_risk || 0);
        }
        return sendJson(200, { ok: true, extra_time_sec: sess.extra_time_sec, server_deadline_ms: sess.server_deadline_ms || null, answered_count: sess.answered_count, ev_ack_seq: evAckSeq, next_hb_nonce: nextHbNonce, tamper_flag: tamperFlag, live_risk: liveRisk });
      }

      // ---- v7.8: KHOI PHUC PHIEN SAU KHI F5 (CHI KHI KHOP ACTIVE LEASE_ID) ----
      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/resume$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        if (sess.status === "SUBMITTED") return sendJson(409, { error: "ALREADY_SUBMITTED" });
        const body = await readJsonBody(req);
        if (sess.active_lease_id !== body.lease_id) {
          return sendJson(409, { error: "SESSION_LEASE_REVOKED" });
        }
        const vault = await store.getVault(ctx, sess.vault_id);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const targetPack = sess.shift_no === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === sess.shift_no);
        const dec = getDecryptedShiftPack(ctx.school_id, sess.vault_id, sess.shift_no, targetPack);
        const codePack = dec.byCode.get(sess.exam_code);
        sess.last_heartbeat_at = new Date().toISOString();
        await store.saveSession(ctx, sess);
        return sendJson(200, {
          ok: true,
          resumed: true,
          session_id: sess.session_id,
          lease_id: sess.active_lease_id,
          vault_id: sess.vault_id,
          room_code: vault.room_code || (vault.seal_manifest && vault.seal_manifest.room_code) || makeRoomCode(vault.vault_id),
          shift_no: sess.shift_no,
          exam_code: sess.exam_code,
          student_sbd: sess.student_sbd,
          class_id: sess.class_id,
          phach_id: sess.phach_id,
          watermark_code: sess.watermark_code,
          duration_min: Number((vault.policy_snapshot && vault.policy_snapshot.duration_min) || 45),
          extra_time_sec: Number(sess.extra_time_sec || 0),
          server_deadline_ms: Number(sess.server_deadline_ms || (Date.now() + 45 * 60000)),
          draft_answers: sess.draft_answers || {},
          draft_essay_answers: sess.draft_essay_answers || {},
          questions: (codePack && codePack.clean_questions) || []
        });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/transfer-pin$/.test(p)) {
        if (!hasScope(ctx, "proctor") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_TRANSFER_PIN" });
        }
        const sessionId = p.split("/")[3];
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        const pin = String(100000 + crypto.randomInt(900000));
        sess.transfer_pin_hash = sha256Hex(pin);
        sess.transfer_pin_exp = Date.now() + 60 * 1000;
        const addSec = Math.max(0, Number(body.compensate_sec || 0));
        sess.extra_time_sec = Number(sess.extra_time_sec || 0) + addSec;
        if (sess.server_deadline_ms) sess.server_deadline_ms = Number(sess.server_deadline_ms) + addSec * 1000;
        await store.saveSession(ctx, sess);
        await store.appendAudit(ctx, "SESSION_TRANSFER_PIN_ISSUED", sessionId, { compensate_sec: addSec });
        return sendJson(200, { ok: true, pin, expires_in_sec: 60, extra_time_sec: sess.extra_time_sec });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/claim-transfer$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        const pinExpMs = sess.transfer_pin_exp ? new Date(sess.transfer_pin_exp).getTime() : 0;
        if (!sess.transfer_pin_hash || !pinExpMs || Date.now() > pinExpMs) {
          return sendJson(410, { error: "TRANSFER_PIN_EXPIRED" });
        }
        if (sha256Hex(String(body.pin || "").trim()) !== sess.transfer_pin_hash) {
          sess.transfer_pin_attempts = Number(sess.transfer_pin_attempts || 0) + 1;
          if (sess.transfer_pin_attempts >= 5) {
            sess.transfer_pin_hash = null;
            sess.transfer_pin_exp = null;
          }
          await store.saveSession(ctx, sess);
          return sendJson(403, { error: "INVALID_TRANSFER_PIN", locked: sess.transfer_pin_attempts >= 5 });
        }
        const newLeaseId = crypto.randomUUID();
        sess.active_lease_id = newLeaseId;
        sess.transfer_pin_hash = null;
        sess.transfer_pin_exp = null;
        sess.transfer_pin_attempts = 0;
        await store.saveSession(ctx, sess);
        await store.appendAudit(ctx, "SESSION_TRANSFERRED", sessionId, { student_sbd: sess.student_sbd });
        const __baseClaim = {
          ok: true,
          lease_id: newLeaseId,
          draft_answers: sess.draft_answers,
          extra_time_sec: sess.extra_time_sec,
          watermark_code: sess.watermark_code
        };
        let __resumeQuestions = [];
        try {
          const __v = await store.getVault(ctx, sess.vault_id);
          const __tp = __v && (sess.shift_no === 0 ? __v.reserve_pack : (__v.shift_packs || []).find(x => x.shift_no === sess.shift_no));
          if (__tp && __tp.envelope) {
            const __dec = getDecryptedShiftPack(ctx.school_id, sess.vault_id, sess.shift_no, __tp);
            const __cp = __dec.byCode.get(sess.exam_code);
            if (__cp && Array.isArray(__cp.clean_questions)) __resumeQuestions = __cp.clean_questions;
          }
        } catch {}
        const __phachId = "PH-" + sha256Hex(`${ctx.school_id}|${sess.session_id}|${sess.student_sbd}`).slice(0, 8).toUpperCase();
        return sendJson(200, {
          ...__baseClaim,
          vault_id: sess.vault_id,
          shift_no: sess.shift_no,
          exam_code: sess.exam_code,
          student_sbd: sess.student_sbd,
          phach_id: __phachId,
          questions: __resumeQuestions
        });
      }

      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/submit$/.test(p)) {
        const sessionId = p.split("/")[3];
        const body = await readJsonBody(req);
        const submitAnsHash = sha256Hex(canonicalJson({ answers: body.answers || {}, essay_answers: body.essay_answers || {} }));
        let __subGateRes = null;
        const cachedSMeta = sessionQueueMetaCache.get(sessionId);
        if (cachedSMeta && cachedSMeta.exp > Date.now() && cachedSMeta.active_lease_id === body.lease_id) {
          const cachedVPol = vaultQueuePolicyCache.get(cachedSMeta.vault_id);
          if (cachedVPol && cachedVPol.exp > Date.now() && cachedVPol.policy && cachedVPol.policy.submit_window_sec > 0) {
            __subGateRes = queueGate.evaluate({
              phase: "SUBMIT",
              vaultId: cachedSMeta.vault_id,
              shiftNo: cachedSMeta.shift_no,
              actorKey: sessionId,
              policyRaw: cachedVPol.policy,
              ticketToken: body.queue_ticket || "",
              ansHash: submitAnsHash
            });
            if (!__subGateRes.admit) {
              res.setHeader("Retry-After", String(__subGateRes.response.retry_after_sec || 2));
              return sendJson(202, __subGateRes.response);
            }
          }
        }
        if (submittingLocks.has(sessionId)) {
          try { await submittingLocks.get(sessionId); } catch {}
        }
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        if (sess.active_lease_id !== body.lease_id) {
          return sendJson(409, { error: "SESSION_LEASE_REVOKED" });
        }
        if (sess.status === "SUBMITTED") {
          const prevSub = (sess.phach_id && await store.getSubmissionByPhach(ctx, sess.phach_id)) ||
            ((await store.listSubmissions(ctx, { vault_id: sess.vault_id })).find(x => x.session_id === sessionId)) || null;
          return sendJson(200, { ok: true, idempotent: true, submission: prevSub });
        }
        let __unlockSub = () => {};
        submittingLocks.set(sessionId, new Promise(res => { __unlockSub = res; }));
        try {
        const vault = await store.getVault(ctx, sess.vault_id);
        const subQPol = normalizeQueuePolicy(vault && (vault.queue_policy || (vault.seal_manifest && vault.seal_manifest.queue_policy)));
        setCacheWithCap(vaultQueuePolicyCache, sess.vault_id, { exp: Date.now() + 60 * 1000, policy: subQPol }, 2000);
        setCacheWithCap(sessionQueueMetaCache, sessionId, {
          exp: Math.max(Date.now() + 3600000, Number(sess.server_deadline_ms || Date.now()) + 900000),
          vault_id: sess.vault_id,
          shift_no: sess.shift_no,
          server_deadline_ms: sess.server_deadline_ms || 0,
          active_lease_id: sess.active_lease_id
        }, 12000);
        if (!__subGateRes && subQPol.submit_window_sec > 0) {
          __subGateRes = queueGate.evaluate({
            phase: "SUBMIT",
            vaultId: sess.vault_id,
            shiftNo: sess.shift_no,
            actorKey: sessionId,
            policyRaw: subQPol,
            ticketToken: body.queue_ticket || "",
            ansHash: submitAnsHash
          });
          if (!__subGateRes.admit) {
            res.setHeader("Retry-After", String(__subGateRes.response.retry_after_sec || 2));
            return sendJson(202, __subGateRes.response);
          }
        }
        const targetPack = sess.shift_no === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === sess.shift_no);
        const dec = getDecryptedShiftPack(ctx.school_id, sess.vault_id, sess.shift_no, targetPack);
        const codePack = dec.byCode.get(sess.exam_code);

        const NETWORK_GRACE_MS = 15000;
        const deadlineMs = Number(sess.server_deadline_ms || 0);
        const validLockedTicket = Boolean(
          __subGateRes && __subGateRes.ticket_verified && __subGateRes.hash_matched &&
          (!deadlineMs || Number(__subGateRes.locked_at_ms || 0) <= deadlineMs + NETWORK_GRACE_MS)
        );
        const lateSubmission = Boolean(deadlineMs && !validLockedTicket && Date.now() > deadlineMs + NETWORK_GRACE_MS);
        const finalAnswers = lateSubmission ? { ...(sess.draft_answers || {}) } : { ...(sess.draft_answers || {}), ...(body.answers || {}) };
        const keysByQid = await getShiftKeysMap(ctx, sess.vault_id, sess.shift_no, codePack.question_ids || []);
        const graded = gradeObjectiveSubmission({
          codePack,
          policySnapshot: vault.policy_snapshot,
          keysByQid,
          studentAnswers: finalAnswers
        });

        sess.draft_answers = finalAnswers;
        sess.answered_count = Object.keys(finalAnswers || {}).length;
        sess.status = "SUBMITTED";
        sess.submitted_at = new Date().toISOString();
        await store.saveSession(ctx, sess);
        sessionQueueMetaCache.delete(sessionId);

        const phachId = sess.phach_id || ("PH-" + sha256Hex(`${ctx.school_id}|${sessionId}|${sess.student_sbd}`).slice(0, 8).toUpperCase());
        const sub = await store.saveSubmission(ctx, {
          submission_id: crypto.randomUUID(),
          session_id: sessionId,
          vault_id: sess.vault_id,
          student_sbd: sess.student_sbd,
          class_id: sess.class_id,
          phach_id: phachId,
          ...graded,
          late_submission: lateSubmission,
          submitted_at: sess.submitted_at
        });
        const __effEssays = lateSubmission ? (sess.draft_essay_answers || {}) : { ...(sess.draft_essay_answers || {}), ...(body.essay_answers && typeof body.essay_answers === "object" ? body.essay_answers : {}) };
        if (Object.keys(__effEssays).length > 0) {
          for (const [qid, comp] of Object.entries(__effEssays)) {
            const prev = await store.getEssayAnswer(ctx, phachId, qid);
            const merged = mergeCompositeAnswer(prev && prev.composite_answer, comp || {});
            await store.saveEssayAnswer(ctx, { vault_id: sess.vault_id, submission_id: sub.submission_id, phach_id: phachId, question_id: qid, composite_answer: merged, grace_synced: false });
          }
        }
        let __verifStatus = "CLEAR";
        try {
          let __led = await store.getEvidenceLedger(ctx, sessionId);
          if (body.ev_delta || body.item_ms_delta || body.item_ts_delta || body.essay_tel || body.stale_photo_delta) {
            __led = mergeEvidenceDelta(__led, sessionId, sess.vault_id, sess.student_sbd, body);
          }
          const __hpHit = Boolean(__led && __led.honeypot_token && checkHoneypotHit(__effEssays, finalAnswers, __led.honeypot_token));
          if (__led) {
            if (__hpHit) {
              __led.honeypot_hit = true;
              __led.risk_summary = { ...(__led.risk_summary || {}), honeypot_hit: true, live_risk: Math.min(100, Number(__led.risk_summary?.live_risk || 0) + 85) };
            }
            __led = await store.upsertEvidenceLedger(ctx, __led);
            const __directSigs = [];
            if (__led.honeypot_hit) __directSigs.push("AI_HONEYPOT_HIT");
            if (__led.tamper_flag) __directSigs.push("EVIDENCE_CHAIN_TAMPERED");
            if (Number(__led.violations_count || 0) >= 2) __directSigs.push("HARD_LOCK_VIOLATIONS_" + __led.violations_count);
            if (__directSigs.length > 0) {
              __verifStatus = "PENDING_VERIFICATION";
              await store.upsertVerificationCase(ctx, {
                vault_id: sess.vault_id,
                session_id: sessionId,
                phach_id: phachId,
                student_sbd: sess.student_sbd,
                status: "PENDING_VERIFICATION",
                composite_risk: Math.min(100, Math.max(70, Number(__led.risk_summary?.live_risk || 75))),
                trigger_signals: __directSigs,
                psychometric: { live_trigger: true }
              });
            }
          }
        } catch {}
        await store.appendAudit(ctx, "SESSION_SUBMITTED", sub.submission_id, { phach_id: phachId, total_score: sub.total_score, verification_status: __verifStatus });
        let __streamQueued = 0;
        try {
          const __autoStream = Boolean(vault && (vault.auto_stream_grading || (vault.seal_manifest && vault.seal_manifest.auto_stream_grading)));
          if (__autoStream && sub.grading_state === "AWAITING_ESSAY_GRADING") {
            const __ansList = (await store.listEssayAnswersByVault(ctx, sess.vault_id)).filter(a => a.phach_id === phachId);
            const __gMode = (vault.policy_snapshot && vault.policy_snapshot.essay_grading_mode) || "AI_DRAFT_HUMAN_APPROVE";
            const __bgCtx = { ...ctx };
            const __bgVid = sess.vault_id;
            for (const __ea of __ansList) {
              __streamQueued++;
              gradingPool.enqueue(async () => {
                const __qb = await store.getInternalQuestionBundle(__bgCtx, __ea.question_id);
                const __anc = await store.getGradingAnchors(__bgCtx, __bgVid, __ea.question_id);
                const __ev = await evaluateEssayJobAsync({
                  phachId: __ea.phach_id,
                  questionId: __ea.question_id,
                  compositeAnswer: __ea.composite_answer,
                  keyRow: __qb ? __qb.keys : null,
                  anchors: __anc,
                  gradingMode: __gMode,
                  aiProvider
                });
                await store.saveGradingJob(__bgCtx, { vault_id: __bgVid, ...__ev });
              });
            }
          }
        } catch {}
        return sendJson(200, { ok: true, idempotent: false, late_submission: lateSubmission, verification_status: __verifStatus, submission: sub, stream_queued_count: __streamQueued, stream_graded_count: __streamQueued, async_grading: true });
        } finally { submittingLocks.delete(sessionId); __unlockSub(); }
      }

      // ---- 6. INTEROP (VNEDU / SMAS) & HOMEROOM ANALYTICS ----
      if (m === "POST" && p === "/v1/interop/rosters/import") {
        rosterCache.clear();
        const body = await readJsonBody(req);
        const students = parseRosterCsv(body.csv || "");
        const byClass = new Map();
        for (const st of students) {
          const cid = st.class_id || body.class_id || "DEFAULT";
          if (!byClass.has(cid)) byClass.set(cid, []);
          byClass.get(cid).push(st);
        }
        for (const [cid, list] of byClass.entries()) await store.saveRoster(ctx, cid, list);
        return sendJson(201, { ok: true, imported_students: students.length, classes: [...byClass.keys()] });
      }

      if (m === "GET" && p === "/v1/interop/profiles") {
        return sendJson(200, { ok: true, profiles: Object.values(INTEROP_PROFILES) });
      }

      if (m === "GET" && p === "/v1/interop/grades/export") {
        const vaultId = url.searchParams.get("vault_id") || "";
        const classId = url.searchParams.get("class_id") || "";
        const columnType = url.searchParams.get("column") || "GK1";
        const profile = url.searchParams.get("profile") || "vnedu";
        const decimal = url.searchParams.get("decimal") || "dot";
        const customColsRaw = url.searchParams.get("columns") || "";
        const customColumns = customColsRaw ? customColsRaw.split(",").map(x => x.trim()).filter(Boolean) : null;
        const subs = await store.listSubmissions(ctx, { vault_id: vaultId || undefined, class_id: classId || undefined });
        const roster = classId ? await store.getRoster(ctx, classId) : [];
        const rosterByKey = new Map();
        for (const r of roster) {
          if (r.sbd) rosterByKey.set(String(r.sbd).trim().toUpperCase(), r);
          if (r.moet_id) rosterByKey.set(String(r.moet_id).trim().toUpperCase(), r);
        }
        const rows = subs.map(s => {
          const info = rosterByKey.get(String(s.student_sbd || "").trim().toUpperCase()) || {};
          return {
            ...s,
            full_name: info.full_name || s.student_sbd,
            moet_id: info.moet_id || "",
            dob: info.dob || "",
            gender: info.gender || ""
          };
        });
        const csv = exportGradesByProfileCsv({ rows, profile, examTitle: vaultId || "EduShield", columnType, decimal, customColumns });
        res.writeHead(200, { ...corsH, "Content-Type": "text/csv; charset=utf-8" });
        return res.end(csv);
      }

      if (m === "GET" && /^\/v1\/analytics\/homeroom\/[^/]+$/.test(p)) {
        const classId = decodeURIComponent(p.split("/")[4]);
        const subs = await store.listSubmissions(ctx, { class_id: classId });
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
        return sendJson(200, {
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
        if (!hasScope(ctx, "school_admin") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead")) {
          return sendJson(403, { error: "FORBIDDEN_AUDIT_LOGS" });
        }
        const targetId = url.searchParams.get("target_id") || null;
        return sendJson(200, { ok: true, logs: await store.listAuditLogs(ctx, targetId) });
      }


      // ---- 7. VONG 3 (v7.1-ESSAY): COMPOSITE UPLOAD + GRACE SYNC + SCAN QR PHACH + 3-TIER GRADING ----
      if (m === "POST" && /^\/v1\/sessions\/[^/]+\/essay-upload$/.test(p)) {
        const sessionId = p.split("/")[3];
        const sess = await store.getSession(ctx, sessionId);
        if (!sess) return sendJson(404, { error: "SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.active_lease_id !== body.lease_id) {
          return sendJson(409, { error: "SESSION_LEASE_REVOKED" });
        }
        const vault = await store.getVault(ctx, sess.vault_id);
        const strictNoPhone = Boolean(vault && vault.policy_snapshot && vault.policy_snapshot.strict_exam_no_phone);
        const channel = String(body.source_channel || "typed");
        if (strictNoPhone && channel === "student_phone_qr") {
          await store.appendAudit(ctx, "ESSAY_UPLOAD_BLOCKED_PHONE", sessionId, { question_id: body.question_id });
          return sendJson(403, { error: "STRICT_EXAM_NO_PHONE_ALLOWED" });
        }

        const graceSec = Number((vault && vault.policy_snapshot && vault.policy_snapshot.grace_sync_sec) ?? 120);
        let graceSynced = false;
        if (sess.status === "SUBMITTED") {
          // Chi cho phep Grace Sync anh da ky thoi gian truoc thoi diem nop & nam trong cua so grace_sync_sec
          if (body.typed_content) return sendJson(409, { error: "SESSION_ALREADY_SUBMITTED" });
          const subMs = new Date(sess.submitted_at).getTime();
          if (Date.now() - subMs > graceSec * 1000) return sendJson(409, { error: "GRACE_SYNC_EXPIRED" });
          const photos = Array.isArray(body.direct_photos) ? body.direct_photos : [];
          if (!photos.length || photos.some(ph => !ph.asset_sha256 || !ph.captured_at || new Date(ph.captured_at).getTime() > subMs)) {
            return sendJson(409, { error: "GRACE_SYNC_INVALID_TIMESTAMP" });
          }
          graceSynced = true;
        }

        const phachId = sess.phach_id;
        const prev = await store.getEssayAnswer(ctx, phachId, body.question_id);
        const merged = mergeCompositeAnswer(prev && prev.composite_answer, {
          typed_content: body.typed_content,
          direct_photos: body.direct_photos,
          scanned_pages: body.scanned_pages
        });
        const saved = await store.saveEssayAnswer(ctx, {
          vault_id: sess.vault_id,
          submission_id: prev ? prev.submission_id : null,
          phach_id: phachId,
          question_id: body.question_id,
          composite_answer: merged,
          grace_synced: graceSynced || Boolean(prev && prev.grace_synced)
        });
        return sendJson(200, { ok: true, grace_synced: graceSynced, essay_answer: saved });
      }

      if (m === "POST" && p === "/v1/grading/scan-batches") {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_SCAN_UPLOAD" });
        }
        const body = await readJsonBody(req);
        const result = processScanBatch({
          shiftNo: body.shift_no,
          attendancePhachIds: body.attendance_phach_ids || [],
          pages: body.pages || []
        });
        await store.saveScanBatch(ctx, {
          batch_id: result.batch_id,
          vault_id: body.vault_id,
          shift_no: Number(body.shift_no || 1),
          total_pages: result.total_pages,
          stitched_phachs: result.stitched_phach_count,
          auto_rotated_pages: result.auto_rotated_pages,
          exceptions: result.exceptions,
          uploaded_by: ctx.uid
        });

        // Ghep trang scan vao Composite Answer tung phach (khong ghi de phan go may hay anh chup)
        const targetQid = body.question_id || "default_essay";
        for (const [phachId, pgs] of Object.entries(result.stitched_by_phach)) {
          const prev = await store.getEssayAnswer(ctx, phachId, targetQid);
          const merged = mergeCompositeAnswer(prev && prev.composite_answer, { scanned_pages: pgs });
          const sub = await store.getSubmissionByPhach(ctx, phachId);
          await store.saveEssayAnswer(ctx, {
            vault_id: body.vault_id,
            submission_id: sub ? sub.submission_id : (prev ? prev.submission_id : null),
            phach_id: phachId,
            question_id: targetQid,
            composite_answer: merged,
            grace_synced: Boolean(prev && prev.grace_synced)
          });
        }
        await store.appendAudit(ctx, "SCAN_BATCH_PROCESSED", result.batch_id, {
          vault_id: body.vault_id,
          total_pages: result.total_pages,
          stitched_phachs: result.stitched_phach_count,
          auto_rotated: result.auto_rotated_pages
        });
        // Tra bao cao lo scan (0 BYTE PII hoc sinh)
        return sendJson(201, {
          ok: true,
          batch_id: result.batch_id,
          total_pages: result.total_pages,
          stitched_phach_count: result.stitched_phach_count,
          auto_rotated_pages: result.auto_rotated_pages,
          exceptions: result.exceptions
        });
      }

      if (m === "POST" && p === "/v1/grading/anchors") {
        if (!hasScope(ctx, "dept_lead") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_ANCHOR_CALIBRATION" });
        }
        const body = await readJsonBody(req);
        const saved = await store.saveGradingAnchors(ctx, body.vault_id, body.question_id, body.anchors || []);
        await store.appendAudit(ctx, "GRADING_ANCHORS_SAVED", body.vault_id, { question_id: body.question_id, count: saved.length });
        return sendJson(201, { ok: true, count: saved.length });
      }

      // ---- v7.6: HOC HIEU CHUAN NGAM TU 3 BAI CHAM DAU TIEN ----
      if (m === "POST" && p === "/v1/grading/auto-calibrate") {
        if (!hasScope(ctx, "examiner") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_AUTO_CALIBRATE" });
        }
        const body = await readJsonBody(req);
        const vid = body.vault_id;
        if (!vid) return sendJson(400, { error: "MISSING_VAULT_ID" });
        const allJobs = await store.listGradingJobs(ctx, { vault_id: vid });
        const targetQid = body.question_id || (allJobs[0] && allJobs[0].question_id) || "";
        const qJobs = allJobs.filter(j => j.question_id === targetQid);
        const reviewed = qJobs.filter(j => j.final_score !== null && j.final_score !== undefined && !j.prompt_injection);
        if (reviewed.length < 3) {
          return sendJson(400, { error: "NEED_AT_LEAST_3_REVIEWED_ESSAYS", reviewed_count: reviewed.length });
        }
        const qb = await store.getInternalQuestionBundle(ctx, targetQid);
        const maxScore = Number((qb && qb.keys && qb.keys.structured_rubric && qb.keys.structured_rubric.max_pts) || 1.5);
        const picked = reviewed.slice(0, 5);
        const anchors = [];
        for (const rj of picked) {
          const ea = await store.getEssayAnswer(ctx, rj.phach_id, targetQid);
          const txt = (ea && ea.composite_answer && ea.composite_answer.typed_content && ea.composite_answer.typed_content.body) || "(Bài viết tay)";
          anchors.push({
            sample_answer_text: txt,
            teacher_score: Number(rj.final_score),
            max_score: maxScore,
            teacher_note: "Học tự động từ bài đã chấm tay"
          });
        }
        await store.saveGradingAnchors(ctx, vid, targetQid, anchors);

        const unreviewed = qJobs.filter(j => j.final_score === null || j.final_score === undefined);
        let recalCnt = 0;
        for (const uj of unreviewed) {
          const ea = await store.getEssayAnswer(ctx, uj.phach_id, targetQid);
          if (!ea) continue;
          const ev = await evaluateEssayJobAsync({
            phachId: uj.phach_id,
            questionId: targetQid,
            compositeAnswer: ea.composite_answer,
            keyRow: qb ? qb.keys : null,
            anchors,
            gradingMode: "AI_DRAFT_HUMAN_APPROVE",
            aiProvider
          });
          await store.saveGradingJob(ctx, { vault_id: vid, ...ev });
          recalCnt++;
        }
        await store.appendAudit(ctx, "ESSAY_AUTO_CALIBRATED", vid, { question_id: targetQid, calibrated_from: anchors.length, recalibrated_remaining: recalCnt });
        return sendJson(200, { ok: true, question_id: targetQid, calibrated_from: anchors.length, recalibrated_remaining: recalCnt });
      }

      // ---- v7.6: XUAT COT DIEM DAN THANG VNEDU / SMAS ----
      if (m === "GET" && p === "/v1/interop/grades/column") {
        const vid = url.searchParams.get("vault_id") || "";
        const classId = (url.searchParams.get("class_id") || "").trim().toUpperCase();
        const col = url.searchParams.get("column") || "GK1";
        const profile = url.searchParams.get("profile") || "vnedu";
        const decimal = url.searchParams.get("decimal") || "dot";
        const subs = await store.listSubmissions(ctx, { vault_id: vid || undefined, class_id: classId || undefined });
        const subBySbd = new Map();
        for (const sb of subs) subBySbd.set(String(sb.student_sbd || "").trim().toUpperCase(), sb);
        const roster = classId ? (await (store.getRoster ? store.getRoster(ctx, classId) : (store.listRoster ? store.listRoster(ctx, classId) : [])) || []) : [];
        const rows = [];
        if (roster.length) {
          roster.forEach((st, idx) => {
            const k1 = String(st.sbd || "").trim().toUpperCase();
            const k2 = String(st.moet_id || "").trim().toUpperCase();
            const sb = subBySbd.get(k1) || (k2 ? subBySbd.get(k2) : null);
            const sc = sb && sb.total_score != null ? formatScoreDecimal(sb.total_score, decimal) : "";
            rows.push({ stt: idx + 1, sbd: st.sbd, moet_id: st.moet_id || "", full_name: st.full_name || "", dob: st.dob || "", class_id: st.class_id || classId, score: sc, status: sb ? sb.grading_state : "ABSENT" });
          });
        } else {
          subs.forEach((sb, idx) => {
            const sc = sb.total_score != null ? formatScoreDecimal(sb.total_score, decimal) : "";
            rows.push({ stt: idx + 1, sbd: sb.student_sbd, moet_id: "", full_name: "", dob: "", class_id: sb.class_id || "", score: sc, status: sb.grading_state });
          });
        }
        const clipboard_text = rows.map(r => r.score).join("\n");
        return sendJson(200, { ok: true, vault_id: vid, class_id: classId, column: col, profile, decimal, count: rows.length, rows, clipboard_text });
      }

      if (m === "POST" && p === "/v1/grading/reconcile") {
        if (!hasScope(ctx, "dept_lead") && !hasScope(ctx, "examiner") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_RECONCILE" });
        }
        const body = await readJsonBody(req);
        const out = await reconcilePendingEssays(ctx, body.vault_id || "");
        return sendJson(200, out);
      }

      if (m === "POST" && p === "/v1/grading/run-queue") {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_RUN_QUEUE" });
        }
        const body = await readJsonBody(req);
        const vault = await store.getVault(ctx, body.vault_id);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const gradingMode = (vault.policy_snapshot && vault.policy_snapshot.essay_grading_mode) || "AI_DRAFT_HUMAN_APPROVE";
        const answers = await store.listEssayAnswersByVault(ctx, body.vault_id);
        const processed = [];

        for (const ans of answers) {
          const qBundle = await store.getInternalQuestionBundle(ctx, ans.question_id);
          const keyRow = qBundle ? qBundle.keys : null;
          const anchors = await store.getGradingAnchors(ctx, body.vault_id, ans.question_id);
          const evalRes = await evaluateEssayJobAsync({
            phachId: ans.phach_id,
            questionId: ans.question_id,
            compositeAnswer: ans.composite_answer,
            keyRow,
            anchors,
            gradingMode,
            aiProvider
          });
          const job = await store.saveGradingJob(ctx, { vault_id: body.vault_id, ...evalRes });
          processed.push(job);

          // Neu T1 hoac AUTO_FINALIZED -> cap nhat diem ngay vao submission
          if (job.final_score != null) {
            const sub = await store.getSubmissionByPhach(ctx, ans.phach_id);
            if (sub) {
              const allJobs = await store.listGradingJobs(ctx, { vault_id: body.vault_id, phach_id: ans.phach_id });
              if (allJobs.every(j => j.final_score != null)) {
                const essaySum = Number(allJobs.reduce((s, j) => s + Number(j.final_score || 0), 0).toFixed(2));
                sub.essay_score = essaySum;
                sub.total_score = Number((Number(sub.objective_score || 0) + essaySum).toFixed(2));
                sub.grading_state = "FINALIZED";
                await store.saveSubmission(ctx, sub);
              }
            }
          }
        }
        return sendJson(200, { ok: true, processed_count: processed.length });
      }

      if (m === "GET" && p === "/v1/grading/queue") {
        if (!hasScope(ctx, "dept_lead") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "examiner") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_GRADING_QUEUE" });
        }
        const vaultId = url.searchParams.get("vault_id") || "";
        if (gradingPool.pendingCount() > 0) await gradingPool.drain(120);
        const jobs = await store.listGradingJobs(ctx, { vault_id: vaultId || undefined });
        jobs.sort((a, b) => (a.priority_rank - b.priority_rank) || (a.confidence - b.confidence));
        // Khu N+1 DB: tai lo bai tu luan 1 lan + cache question bundle theo question_id
        const ansMap = new Map();
        if (vaultId) {
          const batchAns = await store.listEssayAnswersByVault(ctx, vaultId);
          for (const a of (batchAns || [])) ansMap.set(`${a.phach_id}:${a.question_id}`, a);
        }
        const qbCache = new Map();
        const uniqueQids = [...new Set(jobs.map(j => j.question_id).filter(Boolean))];
        await Promise.all(uniqueQids.map(async qid => {
          qbCache.set(qid, await store.getInternalQuestionBundle(ctx, qid));
        }));
        // Roc phach tuyet doi: 0 BYTE student_sbd / full_name / class_id trong hang doi cham (ke ca khi HS tu ghi SBD vao bai tu luan)
        const sbdByPhach = new Map();
        if (vaultId) {
          const subs = await store.listSubmissions(ctx, { vault_id: vaultId });
          for (const s of (subs || [])) {
            if (s && s.phach_id && s.student_sbd) sbdByPhach.set(s.phach_id, String(s.student_sbd).trim());
          }
        }
        const escRe = (s) => String(s || "").replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
        const redactVal = (val, re) => {
          if (!re || val == null) return val;
          if (typeof val === "string") return val.replace(re, "[ĐÃ ẨN SBD]");
          if (Array.isArray(val)) return val.map(x => redactVal(x, re));
          if (typeof val === "object") {
            const out = {};
            for (const [k, v] of Object.entries(val)) out[k] = redactVal(v, re);
            return out;
          }
          return val;
        };
        const blindItems = await Promise.all(jobs.map(async j => {
          const ans = ansMap.get(`${j.phach_id}:${j.question_id}`) || (vaultId ? null : await store.getEssayAnswer(ctx, j.phach_id, j.question_id));
          let sbd = sbdByPhach.get(j.phach_id) || "";
          if (!sbd && !vaultId) {
            const sub = await store.getSubmissionByPhach(ctx, j.phach_id);
            if (sub && sub.student_sbd) sbd = String(sub.student_sbd).trim();
          }
          const piiRe = sbd.length >= 4 ? new RegExp(escRe(sbd), "gi") : null;
          const qb = qbCache.get(j.question_id) || null;
          const bodyTxt = ans && ans.composite_answer && ans.composite_answer.typed_content
            ? (typeof ans.composite_answer.typed_content === "string" ? ans.composite_answer.typed_content : (ans.composite_answer.typed_content.body || ""))
            : "";
          const evaluation = buildExplainableEvaluation(j, bodyTxt, qb ? qb.keys : null);
          return {
            phach_id: j.phach_id,
            question_id: j.question_id,
            tier_used: j.tier_used,
            route_state: j.route_state,
            priority_rank: j.priority_rank,
            prompt_injection: j.prompt_injection,
            confidence: j.confidence,
            ai_score: j.ai_score,
            final_score: j.final_score,
            evaluation: redactVal(j.evaluation || evaluation || {}, piiRe),
            composite_answer: redactVal(ans ? ans.composite_answer : null, piiRe)
          };
        }));
        return sendJson(200, { ok: true, count: blindItems.length, grading_in_flight: gradingPool.pendingCount(), items: blindItems });
      }

      if (m === "POST" && /^\/v1\/grading\/reviews\/[^/]+$/.test(p)) {
        if (!hasScope(ctx, "dept_lead") && !hasScope(ctx, "exam_board") && !hasScope(ctx, "examiner") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_REVIEW" });
        }
        const phachId = decodeURIComponent(p.split("/")[4]);
        const body = await readJsonBody(req);
        const job = await store.getGradingJob(ctx, phachId, body.question_id);
        if (!job) return sendJson(404, { error: "GRADING_JOB_NOT_FOUND" });

        const approvedScore = body.approve_ai_draft ? Number(job.ai_score ?? 0) : Number(body.override_score ?? 0);
        job.final_score = Number(approvedScore.toFixed(2));
        job.route_state = "HUMAN_APPROVED";
        job.reviewed_by = ctx.uid;
        job.reviewed_at = new Date().toISOString();
        if (body.note) job.evaluation = { ...(job.evaluation || {}), reviewer_note: body.note };
        await store.saveGradingJob(ctx, job);

        let updatedSub = null;
        const sub = await store.getSubmissionByPhach(ctx, phachId);
        if (sub) {
          const allJobs = await store.listGradingJobs(ctx, { vault_id: job.vault_id, phach_id: phachId });
          const essaySum = Number(allJobs.reduce((s, j) => s + Number(j.final_score ?? 0), 0).toFixed(2));
          sub.essay_score = essaySum;
          sub.total_score = Number((Number(sub.objective_score || 0) + essaySum).toFixed(2));
          if (allJobs.every(j => j.final_score != null)) sub.grading_state = "FINALIZED";
          updatedSub = await store.saveSubmission(ctx, sub);
        }

        await store.appendAudit(ctx, "ESSAY_REVIEW_APPROVED", phachId, {
          question_id: body.question_id,
          approve_ai_draft: Boolean(body.approve_ai_draft),
          final_score: job.final_score
        });
        return sendJson(200, { ok: true, job, submission: updatedSub });
      }


      // ---- 8. VONG 4 (v7.2-SCALE): ITEM ANALYTICS (p, D) & CAMPUS RELAY SYNC ----
      if (m === "POST" && p === "/v1/analytics/items/recompute") {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "dept_lead") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_ANALYTICS" });
        }
        const body = await readJsonBody(req);
        const rep = await recomputeVaultItemAnalytics({ store, ctx, vaultId: body.vault_id });
        return sendJson(200, { ok: true, ...rep });
      }

      if (m === "GET" && /^\/v1\/relay\/vaults\/[^/]+\/encrypted-pack$/.test(p)) {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_RELAY_PREFETCH" });
        }
        const vaultId = p.split("/")[4];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const shiftNo = Number(url.searchParams.get("shift_no") || 1);
        const pack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!pack) return sendJson(404, { error: "SHIFT_NOT_FOUND" });
        // Chi gui goi da ma hoa (0 BYTE ban ro de bai / dap an)
        return sendJson(200, { room_code: vault.room_code || (vault.seal_manifest && vault.seal_manifest.room_code) || makeRoomCode(vault.vault_id),
          ok: true,
          school_id: ctx.school_id,
          vault_id: vaultId,
          shift_no: shiftNo,
          policy_snapshot: vault.policy_snapshot,
          envelope: pack.envelope
        });
      }

      if (m === "POST" && /^\/v1\/relay\/vaults\/[^/]+\/release-key$/.test(p)) {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_RELAY_KEY" });
        }
        const vaultId = p.split("/")[4];
        const vault = await store.getVault(ctx, vaultId);
        if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const pack = shiftNo === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === shiftNo);
        if (!pack || pack.state !== "RELEASED") return sendJson(403, { error: "SHIFT_NOT_RELEASED" });
        const dekB64 = unwrapShiftDek(ctx.school_id, pack.envelope, masterKey);
        await store.appendAudit(ctx, "RELAY_DEK_RELEASED", vaultId, { shift_no: shiftNo, relay_id: body.relay_id || "unknown" });
        // Chuoi khoa cuc nho (~44B base64) — gui qua 4G trong 0.1s, khong lo School KEK
        return sendJson(200, { ok: true, shift_no: shiftNo, dek_b64: dekB64 });
      }

      if (m === "POST" && p === "/v1/relay/sync-submissions") {
        if (!hasScope(ctx, "exam_board") && !hasScope(ctx, "proctor") && !hasScope(ctx, "school_admin")) {
          return sendJson(403, { error: "FORBIDDEN_RELAY_SYNC" });
        }
        const body = await readJsonBody(req, 10 * 1024 * 1024);
        const records = Array.isArray(body.records) ? body.records : [];
        const synced = [];

        for (const rec of records) {
          const expectedHash = sha256Hex(canonicalJson(rec.payload));
          if (expectedHash !== rec.relay_receipt_sha256) {
            return sendJson(400, { error: "RELAY_RECEIPT_TAMPERED", session_id: rec.payload && rec.payload.session_id });
          }
          const pl = rec.payload;
          const vault = await store.getVault(ctx, pl.vault_id);
          if (!vault) return sendJson(404, { error: "VAULT_NOT_FOUND" });
          const targetPack = pl.shift_no === 0 ? vault.reserve_pack : vault.shift_packs.find(x => x.shift_no === pl.shift_no);
          const dec = getDecryptedShiftPack(ctx.school_id, pl.vault_id, pl.shift_no, targetPack);
          const codePack = dec.byCode.get(pl.exam_code);

          const keysByQid = await getShiftKeysMap(ctx, pl.vault_id, pl.shift_no, codePack.question_ids || []);
          const graded = gradeObjectiveSubmission({
            codePack,
            policySnapshot: vault.policy_snapshot,
            keysByQid,
            studentAnswers: pl.answers || {}
          });
          const phachId = "PH-" + sha256Hex(`${ctx.school_id}|${pl.session_id}|${pl.student_sbd}`).slice(0, 8).toUpperCase();
          const __relaySess = await store.getSession(ctx, pl.session_id);
          if (!__relaySess) {
            await store.saveSession(ctx, {
              session_id: pl.session_id,
              vault_id: pl.vault_id,
              shift_no: Number(pl.shift_no ?? 1),
              exam_code: pl.exam_code || codePack.exam_code || "101",
              student_sbd: pl.student_sbd,
              class_id: pl.class_id || "LAN",
              active_lease_id: "relay-" + pl.session_id,
              watermark_code: buildForensicWatermark(ctx.school_id, pl.vault_id, Number(pl.shift_no ?? 1), pl.student_sbd, pl.session_id),
              phach_id: phachId,
              extra_time_sec: 0,
              server_deadline_ms: null,
              last_heartbeat_at: pl.submitted_at || new Date().toISOString(),
              answered_count: Object.keys(pl.answers || {}).length,
              draft_answers: pl.answers || {},
              draft_essay_answers: pl.essay_answers || {},
              transfer_pin_hash: null,
              transfer_pin_exp: null,
              status: "SUBMITTED",
              started_at: pl.submitted_at || new Date().toISOString(),
              submitted_at: pl.submitted_at || new Date().toISOString()
            });
          }
          const sub = await store.saveSubmission(ctx, {
            submission_id: crypto.randomUUID(),
            session_id: pl.session_id,
            vault_id: pl.vault_id,
            student_sbd: pl.student_sbd,
            class_id: pl.class_id || "LAN",
            phach_id: phachId,
            relay_receipt_sha256: rec.relay_receipt_sha256,
            ...graded,
            submitted_at: pl.submitted_at
          });
          if (pl.essay_answers && typeof pl.essay_answers === "object") {
            const __gMode = (vault.policy_snapshot && vault.policy_snapshot.essay_grading_mode) || "AI_DRAFT_HUMAN_APPROVE";
            const __autoStream = Boolean(vault.auto_stream_grading || (vault.seal_manifest && vault.seal_manifest.auto_stream_grading));
            for (const [qid, comp] of Object.entries(pl.essay_answers)) {
              const prev = await store.getEssayAnswer(ctx, phachId, qid);
              const merged = mergeCompositeAnswer(prev && prev.composite_answer, comp || {});
              await store.saveEssayAnswer(ctx, { vault_id: pl.vault_id, submission_id: sub.submission_id, phach_id: phachId, question_id: qid, composite_answer: merged, grace_synced: false });
              if (__autoStream && sub.grading_state === "AWAITING_ESSAY_GRADING") {
                const __bgCtx = { ...ctx };
                gradingPool.enqueue(async () => {
                  const __qb = await store.getInternalQuestionBundle(__bgCtx, qid);
                  const __anc = await store.getGradingAnchors(__bgCtx, pl.vault_id, qid);
                  const __ev = await evaluateEssayJobAsync({
                    phachId, questionId: qid, compositeAnswer: merged,
                    keyRow: __qb ? __qb.keys : null, anchors: __anc, gradingMode: __gMode, aiProvider
                  });
                  await store.saveGradingJob(__bgCtx, { vault_id: pl.vault_id, ...__ev });
                }, { phachId, qid, source: "LAN_SYNC" });
              }
            }
          }
          synced.push(sub);
        }
        await store.appendAudit(ctx, "RELAY_BATCH_SYNCED", body.vault_id || "multi", { relay_id: body.relay_id, count: synced.length });
        return sendJson(200, { ok: true, synced_count: synced.length, submissions: synced });
      }


      // ---- 9. CHANG A (v7.3): MULTI-TENANT CAS OBJECT STORAGE ----
      if (m === "POST" && p === "/v1/storage/assets") {
        const body = await readJsonBody(req, 10 * 1024 * 1024);
        const rawB64 = String(body.data_base64 || "");
        if (!rawB64) return sendJson(400, { error: "MISSING_DATA_BASE64" });
        const content = Buffer.from(rawB64, "base64");
        const saved = await objStorage.putObject({
          schoolId: ctx.school_id,
          content,
          contentType: body.content_type || "application/octet-stream",
          category: body.category || "assets"
        });
        return sendJson(201, { ok: true, ...saved });
      }

      if (m === "GET" && p.startsWith("/v1/storage/assets/")) {
        const key = decodeURIComponent(p.slice("/v1/storage/assets/".length));
        const obj = await objStorage.getObject({ schoolId: ctx.school_id, key });
        if (!obj) return sendJson(404, { error: "ASSET_NOT_FOUND" });
        res.writeHead(200, { ...corsH, "Content-Type": obj.contentType, "Cache-Control": "private, max-age=31536000, immutable" });
        return res.end(obj.content);
      }

      return sendJson(404, { error: "NOT_FOUND" });
    } catch (err) {
      if (err && err.status === 413) { try { res.setHeader("Connection", "close"); } catch {} }
      return sendJson(err.status || 500, { error: err.message || "INTERNAL_ERROR" });
    }
  });

  server.__gradingPool = gradingPool;
  server.__reconcilePendingEssays = reconcilePendingEssays;
  return server;
}

const isDirect = process.argv[1] && process.argv[1].endsWith("server.js");
if (isDirect) {
  // Defer bootstrap import until server.js ESM evaluation completes (avoids Node 22 circular top-level await exit 13)
  setImmediate(async () => {
    try {
      const { bootstrapCloudCore } = await import("./bootstrap.js");
      const port = Number(process.env.PORT || 8787);
      const app = await bootstrapCloudCore(process.env);
      app.server.listen(port, "0.0.0.0", () => {
        console.log(`[EduShield Cloud Core v8.5] Listening on http://0.0.0.0:${port} |`, JSON.stringify(app.runtimeInfo));
      });
      const shutdown = async () => {
        console.log("[EduShield Cloud Core] Graceful shutdown...");
        await app.close();
        process.exit(0);
      };
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    } catch (err) {
      console.error("[EduShield Cloud Core] Fatal startup error:", err);
      process.exit(1);
    }
  });
}