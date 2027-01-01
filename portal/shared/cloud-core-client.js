import { DEFAULT_V7_CLOUD_URL, DEFAULT_V7_RELAY_URL } from "./v7-config.js";
// EduShield v7.4 — Shared Cloud Core & Campus Relay Browser Client
// Ho tro tu dong doi Firebase ID Token -> Cloud Core JWT va che do Local Dev JWT

const LS_CLOUD_URL = "es_v7_cloud_url";
const LS_RELAY_URL = "es_v7_relay_url";
const LS_MANUAL_JWT = "es_v7_manual_jwt";

export function getCloudCoreConfig() {
  const qs = new URLSearchParams(location.search || "");
  const cloudUrl = (qs.get("v7_core") || localStorage.getItem(LS_CLOUD_URL) || DEFAULT_V7_CLOUD_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
  const relayUrl = (qs.get("v7_relay") || localStorage.getItem(LS_RELAY_URL) || DEFAULT_V7_RELAY_URL || "http://127.0.0.1:8790").replace(/\/+$/, "");
  const manualJwt = qs.get("v7_token") || localStorage.getItem(LS_MANUAL_JWT) || "";
  return { cloudUrl, relayUrl, manualJwt };
}

export function saveCloudCoreConfig({ cloudUrl, relayUrl, manualJwt }) {
  if (cloudUrl !== undefined) localStorage.setItem(LS_CLOUD_URL, String(cloudUrl).trim().replace(/\/+$/, ""));
  if (relayUrl !== undefined) localStorage.setItem(LS_RELAY_URL, String(relayUrl).trim().replace(/\/+$/, ""));
  if (manualJwt !== undefined) localStorage.setItem(LS_MANUAL_JWT, String(manualJwt).trim());
}

export class CloudCoreClient {
  constructor(opts = {}) {
    const cfg = getCloudCoreConfig();
    this.cloudUrl = (opts.cloudUrl || cfg.cloudUrl).replace(/\/+$/, "");
    this.relayUrl = (opts.relayUrl || cfg.relayUrl).replace(/\/+$/, "");
    this.jwt = opts.jwt || cfg.manualJwt || "";
    this.claims = null;
  }

  setEndpoints({ cloudUrl, relayUrl, jwt }) {
    if (cloudUrl) this.cloudUrl = String(cloudUrl).trim().replace(/\/+$/, "");
    if (relayUrl) this.relayUrl = String(relayUrl).trim().replace(/\/+$/, "");
    if (jwt !== undefined) this.jwt = String(jwt).trim();
  }

  getJwtClaims() {
    if (!this.jwt || !this.jwt.includes(".")) return null;
    try {
      const b64 = this.jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
      return JSON.parse(decodeURIComponent(escape(atob(b64 + pad))));
    } catch {
      return null;
    }
  }

  isJwtUsable(minRemainSec = 30) {
    const c = this.getJwtClaims();
    if (!c) return false;
    if (c.exp && Number(c.exp) <= Math.floor(Date.now() / 1000) + minRemainSec) return false;
    return true;
  }

  async exchangeFirebaseUser(firebaseUser) {
    if (!firebaseUser || typeof firebaseUser.getIdToken !== "function") {
      throw new Error("Tài khoản Firebase chưa đăng nhập.");
    }
    const idToken = await firebaseUser.getIdToken();
    const res = await this.rawFetch(this.cloudUrl, "POST", "/v1/auth/exchange-firebase", { firebase_id_token: idToken }, false);
    this.jwt = res.access_token;
    this.authUser = {
      uid: firebaseUser.uid || "",
      email: firebaseUser.email || "",
      displayName: firebaseUser.displayName || ""
    };
    this.lastAuthError = "";
    return res;
  }

  async ensureFirebaseAuth({ timeoutMs = 4000, force = false } = {}) {
    if (!force && this.jwt && this.isJwtUsable(30)) {
      return { ok: true, mode: "existing_jwt", claims: this.getJwtClaims() };
    }
    if (this._authInFlight && !force) return await this._authInFlight;
    this._authInFlight = (async () => {
      try {
        const fb = await import("./firebase-core.js");
        if (!fb || !fb.auth) {
          this.lastAuthError = "Không tìm thấy mô-đun Firebase Auth.";
          return { ok: false, reason: "NO_FIREBASE_AUTH", message: this.lastAuthError };
        }
        let fbUser = fb.auth.currentUser;
        if (!fbUser && typeof fb.auth.authStateReady === "function") {
          await Promise.race([fb.auth.authStateReady(), new Promise(r => setTimeout(r, timeoutMs))]);
          fbUser = fb.auth.currentUser;
        }
        if (!fbUser && typeof fb.onAuthStateChanged === "function") {
          fbUser = await new Promise(resolve => {
            let done = false;
            const finish = (u) => { if (done) return; done = true; clearTimeout(timer); try { unsub(); } catch {} resolve(u || null); };
            const timer = setTimeout(() => finish(fb.auth.currentUser || null), timeoutMs);
            const unsub = fb.onAuthStateChanged(fb.auth, u => finish(u));
          });
        }
        if (!fbUser) {
          this.lastAuthError = "Chưa đăng nhập tài khoản nhà trường (hãy về Cổng chính đăng nhập trước).";
          return { ok: false, reason: "NOT_SIGNED_IN", message: this.lastAuthError };
        }
        const res = await this.exchangeFirebaseUser(fbUser);
        return { ok: true, mode: "firebase_exchange", user: this.authUser, claims: this.getJwtClaims(), res };
      } catch (e) {
        this.lastAuthError = e?.message || String(e);
        return { ok: false, reason: "EXCHANGE_FAILED", message: this.lastAuthError };
      } finally {
        this._authInFlight = null;
      }
    })();
    return await this._authInFlight;
  }

  async rawFetch(baseUrl, method, pathUrl, body = null, useAuth = true) {
    const headers = {};
    if (useAuth && this.jwt) headers["Authorization"] = `Bearer ${this.jwt}`;
    if (body !== null) headers["Content-Type"] = "application/json";
    const resp = await fetch(baseUrl + pathUrl, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const ct = resp.headers.get("content-type") || "";
    const text = await resp.text();
    const data = ct.includes("application/json") ? (text ? JSON.parse(text) : {}) : text;
    if (!resp.ok) {
      const msg = (data && typeof data === "object" && (data.error || data.message)) || `HTTP ${resp.status}`;
      const err = new Error(msg);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // Cloud Core REST API v1
  health() { return this.rawFetch(this.cloudUrl, "GET", "/v1/health", null, false); }
  listMeta(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/meta" + (q ? `?${q}` : "")); }
  syncSubjectGroupMembers(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/groups/members", payload); }
  listSubjectGroupMembers(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/groups/members" + (q ? `?${q}` : "")); }
  importPersonalQuestions(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/personal/import", payload); }
  listPersonalQuestions(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/tier/personal" + (q ? `?${q}` : "")); }
  listGroupQuestions(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/tier/group" + (q ? `?${q}` : "")); }
  listSchoolQuestions(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/tier/school" + (q ? `?${q}` : "")); }
  shareQuestionToGroup(questionId, payload = {}) { return this.rawFetch(this.cloudUrl, "POST", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}/share`, payload); }
  approveGroupQuestion(questionId) { return this.rawFetch(this.cloudUrl, "POST", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}/approve`, {}); }
  rejectGroupQuestion(questionId, reason) { return this.rawFetch(this.cloudUrl, "POST", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}/reject`, { reason }); }
  cloneVariantQuestion(questionId, payload = {}) { return this.rawFetch(this.cloudUrl, "POST", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}/clone-variant`, payload); }
  bulkMoveQuestionFolder(questionIds, folderPath) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/tier/questions/bulk-folder", { question_ids: questionIds, folder_path: folderPath }); }
  getMySchoolProfile() { return this.rawFetch(this.cloudUrl, "GET", "/v1/platform/my-school"); }
  listPlatformCampuses() { return this.rawFetch(this.cloudUrl, "GET", "/v1/platform/campuses"); }
  listQbankTree(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/qbank/tree" + (q ? `?${q}` : "")); }
  upsertQbankTreeNode(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/tree", payload); }
  deleteQbankTreeNode(nodeId) { return this.rawFetch(this.cloudUrl, "DELETE", `/v1/qbank/tree/${encodeURIComponent(nodeId)}`); }
  reportGroupQuestionError(questionId, reason) { return this.rawFetch(this.cloudUrl, "POST", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}/report-error`, { reason }); }
  reviseQuestion(questionId, payload) { return this.rawFetch(this.cloudUrl, "PUT", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}`, payload); }
  recordQuestionUsages(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/usage/record", payload); }
    deletePersonalQuestion(questionId) { return this.rawFetch(this.cloudUrl, "DELETE", `/v1/qbank/tier/questions/${encodeURIComponent(questionId)}`); }
  importEspkg(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/qbank/import-espkg", payload); }
  listVaults(includeDrills = false) { return this.rawFetch(this.cloudUrl, "GET", "/v1/vaults" + (includeDrills ? "?include_drills=1" : "")); }
  cleanupDrills() { return this.rawFetch(this.cloudUrl, "POST", "/v1/vaults/cleanup-drills", {}); }
  getVaultTimeline(vaultId) { return this.rawFetch(this.cloudUrl, "GET", `/v1/vaults/${encodeURIComponent(vaultId)}/timeline`); }
  autoCalibrateGrading(vaultId, questionId = "") { return this.rawFetch(this.cloudUrl, "POST", "/v1/grading/auto-calibrate", { vault_id: vaultId, question_id: questionId || undefined }); }
  listInteropProfiles() {
    return this.rawFetch(this.cloudUrl, "GET", "/v1/interop/profiles");
  }
  getVneduColumn(vaultId, classId = "", column = "GK1", opts = {}) {
    const q = new URLSearchParams({
      vault_id: vaultId || "", class_id: classId || "", column: column || "GK1",
      profile: opts.profile || "vnedu", decimal: opts.decimal || "dot"
    });
    return this.rawFetch(this.cloudUrl, "GET", `/v1/interop/grades/column?${q.toString()}`);
  }
  saveCouncilRoomPlan(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/council/room-plans", payload); }
  listCouncilRoomPlans() { return this.rawFetch(this.cloudUrl, "GET", "/v1/council/room-plans"); }
  getMyProctorDuty() { return this.rawFetch(this.cloudUrl, "GET", "/v1/duty/my-status"); }
  listProctorDuties(q = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/duty/list" + (q ? `?${q}` : "")); }
  assignProctorDuties(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/duty/assign", payload); }
  activateProctorDuties(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/duty/activate", payload); }
  releaseProctorDuties(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/duty/release", payload); }
  assembleDirectWordVault(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/vaults/assemble-direct-word", payload); }
    assembleVault(payload) {
    if (payload && !payload.queue_policy && typeof document !== "undefined") {
      const jEl = document.getElementById("vJoinWinSec");
      const sEl = document.getElementById("vSubmitWinSec");
      const pEl = document.getElementById("vQueuePreset");
      if (jEl || sEl) {
        payload = { ...payload, queue_policy: { preset: pEl ? pEl.value : "custom", join_window_sec: Number(jEl ? jEl.value : 0) || 0, submit_window_sec: Number(sEl ? sEl.value : 0) || 0 } };
      }
    }
    return this.rawFetch(this.cloudUrl, "POST", "/v1/vaults/assemble", payload);
  }
  updateQueuePolicy(vaultId, queuePolicy) { return this.rawFetch(this.cloudUrl, "POST", `/v1/vaults/${encodeURIComponent(vaultId)}/queue-policy`, { queue_policy: queuePolicy }); }
  getQueueStatus(vaultId, shiftNo = 1) { return this.rawFetch(this.cloudUrl, "GET", `/v1/vaults/${encodeURIComponent(vaultId)}/queue-status?shift_no=${Number(shiftNo)}`); }
  previewVault(vaultId, shiftNo = 1) { return this.rawFetch(this.cloudUrl, "GET", `/v1/vaults/${encodeURIComponent(vaultId)}/preview?shift_no=${shiftNo}`); }
  exportVaultPaper(vaultId, shiftNo = 1, exportType = "exam_pdf") { return this.rawFetch(this.cloudUrl, "GET", `/v1/vaults/${encodeURIComponent(vaultId)}/paper-export?shift_no=${encodeURIComponent(shiftNo)}&export_type=${encodeURIComponent(exportType)}`); }
  releaseShift(vaultId, shiftNo = 1) { return this.rawFetch(this.cloudUrl, "POST", `/v1/vaults/${encodeURIComponent(vaultId)}/release-shift`, { shift_no: Number(shiftNo) }); }
  breakGlass(vaultId, shiftNo, reason) { return this.rawFetch(this.cloudUrl, "POST", `/v1/vaults/${encodeURIComponent(vaultId)}/break-glass`, { shift_no: Number(shiftNo), reason }); }

  createHomeroomCampaign(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/homeroom/campaigns", payload); }
  attachHomeroomSlot(campaignId, payload) { return this.rawFetch(this.cloudUrl, "POST", `/v1/homeroom/campaigns/${encodeURIComponent(campaignId)}/attach`, payload); }
  getHomeroomAnalytics(classId) { return this.rawFetch(this.cloudUrl, "GET", `/v1/analytics/homeroom/${encodeURIComponent(classId)}`); }

  listSessions(vaultId = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/sessions" + (vaultId ? `?vault_id=${encodeURIComponent(vaultId)}` : "")); }
  issueTransferPin(sessionId, compensateSec = 120) { return this.rawFetch(this.cloudUrl, "POST", `/v1/sessions/${encodeURIComponent(sessionId)}/transfer-pin`, { compensate_sec: Number(compensateSec) }); }
  uploadScanBatch(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/grading/scan-batches", payload); }
  saveGradingAnchors(payload) { return this.rawFetch(this.cloudUrl, "POST", "/v1/grading/anchors", payload); }
  runGradingQueue(vaultId) { return this.rawFetch(this.cloudUrl, "POST", "/v1/grading/run-queue", { vault_id: vaultId }); }
  getGradingQueue(vaultId) { return this.rawFetch(this.cloudUrl, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(vaultId)}`); }
  reviewEssay(phachId, payload) { return this.rawFetch(this.cloudUrl, "POST", `/v1/grading/reviews/${encodeURIComponent(phachId)}`, payload); }

  importRosterCsv(csv) { return this.rawFetch(this.cloudUrl, "POST", "/v1/interop/rosters/import", { csv }); }
  exportGradesCsv(vaultId, classId = "", column = "GK1", opts = {}) {
    const q = new URLSearchParams({
      vault_id: vaultId || "", class_id: classId || "", column: column || "GK1",
      profile: opts.profile || "vnedu", decimal: opts.decimal || "dot"
    });
    if (opts.columns) q.set("columns", opts.columns);
    return this.rawFetch(this.cloudUrl, "GET", `/v1/interop/grades/export?${q.toString()}`);
  }
  recomputeItemAnalytics(vaultId) { return this.rawFetch(this.cloudUrl, "POST", "/v1/analytics/items/recompute", { vault_id: vaultId }); }
  getAuditLogs(targetId = "") { return this.rawFetch(this.cloudUrl, "GET", "/v1/audit-logs" + (targetId ? `?target_id=${encodeURIComponent(targetId)}` : "")); }

  // v8.7: Rolling Room Beacon 30s, Psychometrics 5 chi so & PENDING_VERIFICATION
  getRollingBeacon(vaultId, shiftNo = 1) { return this.rawFetch(this.cloudUrl, "GET", `/v1/vaults/${encodeURIComponent(vaultId)}/beacon?shift_no=${Number(shiftNo)}`); }
  runPsychometrics(vaultId, payload = {}) { return this.rawFetch(this.cloudUrl, "POST", `/v1/vaults/${encodeURIComponent(vaultId)}/psychometrics/run`, payload); }
  listVerificationCases(vaultId = "", status = "") {
    const q = new URLSearchParams();
    if (vaultId) q.set("vault_id", vaultId);
    if (status) q.set("status", status);
    const qs = q.toString();
    return this.rawFetch(this.cloudUrl, "GET", "/v1/verification-cases" + (qs ? "?" + qs : ""));
  }
  resolveVerificationCase(caseId, payload = {}) { return this.rawFetch(this.cloudUrl, "POST", `/v1/verification-cases/${encodeURIComponent(caseId)}/resolve`, payload); }

  // Campus Relay LAN API
  relayHealth() { return this.rawFetch(this.relayUrl, "GET", "/lan/health", null, false); }
  relayPrefetch(vaultId, shiftNo = 1) { return this.rawFetch(this.relayUrl, "POST", "/lan/admin/prefetch", { vault_id: vaultId, shift_no: Number(shiftNo), cloud_token: this.jwt }, false); }
  relayUnlockKey(vaultId, shiftNo = 1) { return this.rawFetch(this.relayUrl, "POST", "/lan/admin/unlock-key", { vault_id: vaultId, shift_no: Number(shiftNo), cloud_token: this.jwt }, false); }
  relaySyncToCloud(vaultId) { return this.rawFetch(this.relayUrl, "POST", "/lan/admin/sync-to-cloud", { vault_id: vaultId, cloud_token: this.jwt }, false); }
}