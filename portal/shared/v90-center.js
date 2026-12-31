import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";

const JWT_KEY = "edushield_v90_jwt";
const $ = (id) => document.getElementById(id);

function readCfg() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig || cloudClient.readCloudCoreConfig;
  if (typeof fn === "function") {
    try { return fn() || {}; } catch {}
  }
  return { cloudUrl: localStorage.getItem("es_v7_cloud_url") || DEFAULT_V7_CLOUD_URL || "", manualJwt: "" };
}

function saveCfg(cloudUrl) {
  if (typeof cloudClient.saveCloudCoreConfig === "function") {
    try { cloudClient.saveCloudCoreConfig({ cloudUrl }); return; } catch {}
  }
  localStorage.setItem("es_v7_cloud_url", cloudUrl);
}

function setStatus(msg, kind = "") {
  const el = $("globalStatus");
  if (!el) return;
  el.textContent = msg;
  el.className = "status" + (kind ? " " + kind : "");
}

function showOut(data) {
  const el = $("v90Out");
  if (!el) return;
  el.textContent = typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

function getBase() {
  return String($("v90CloudUrl").value || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}

function getJwt() {
  return String($("v90Jwt").value || localStorage.getItem(JWT_KEY) || sessionStorage.getItem("es_cloud_jwt") || "").trim();
}

async function api(method, pathUrl, body, withAuth = true) {
  const base = getBase();
  if (!base) throw new Error("Vui lòng nhập URL Cloud Core v9.0");
  setStatus(`Đang gửi ${method} ${pathUrl} tới ${base}... (nếu máy chủ Render vừa ngủ có thể mất 15-45 giây)`);
  showOut(`// Đang chờ phản hồi từ ${base}${pathUrl} ...`);
  const headers = { "content-type": "application/json" };
  if (withAuth && getJwt()) headers.authorization = "Bearer " + getJwt();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(base + pathUrl, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: ctrl.signal
    });
    const raw = await res.text();
    let data;
    try { data = JSON.parse(raw); } catch { data = { raw_status: res.status, raw_head: raw.slice(0, 300) }; }
    showOut({ status: res.status, url: base + pathUrl, data });
    if (!res.ok) {
      setStatus(`Lỗi ${res.status} (${pathUrl}): ${(data && data.error) || "Request failed"}`, "err");
    } else {
      setStatus(`Thành công ${res.status} (${pathUrl})`, "ok");
    }
    return { status: res.status, data };
  } catch (err) {
    const msg = err && err.name === "AbortError" ? "Quá thời gian chờ 60 giây (máy chủ không phản hồi)" : (err && err.message ? err.message : String(err));
    setStatus(`Không kết nối được (${pathUrl}): ${msg}`, "err");
    showOut({ error: msg, url: base + pathUrl });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function initTabs() {
  const buttons = document.querySelectorAll("#v90Tabs .tab");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      buttons.forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      const target = $("tab-" + btn.dataset.tab);
      if (target) target.classList.add("active");
    });
  });
}

function bindAction(id, fn) {
  const el = $(id);
  if (!el) return;
  el.addEventListener("click", async () => {
    const oldDisabled = el.disabled;
    el.disabled = true;
    try { await fn(); } catch (err) {
      if (!$("globalStatus").classList.contains("err")) {
        const msg = err && err.message ? err.message : String(err);
        setStatus("Lỗi thao tác: " + msg, "err");
        showOut({ error: msg });
      }
    } finally {
      el.disabled = oldDisabled;
    }
  });
}

function init() {
  window.__V90_CENTER_READY__ = true;
  initTabs();
  const cfg = readCfg();
  $("v90CloudUrl").value = cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "";
  $("v90Jwt").value = localStorage.getItem(JWT_KEY) || cfg.manualJwt || sessionStorage.getItem("es_cloud_jwt") || "";
  setStatus("Đã nạp Trung tâm v9.0 — sẵn sàng kết nối tới " + getBase(), "ok");

  bindAction("btnSaveCfg", async () => {
    saveCfg(getBase());
    if ($("v90Jwt").value.trim()) localStorage.setItem(JWT_KEY, $("v90Jwt").value.trim());
    setStatus("Đã lưu cấu hình Cloud Core v9.0: " + getBase(), "ok");
  });
  bindAction("btnHealth", () => api("GET", "/v1/health", undefined, false));

  // Tab 1: Auth
  bindAction("btnV90Login", async () => {
    const res = await api("POST", "/v1/auth/login", { identifier: $("authId").value.trim(), password: $("authPw").value }, false);
    if (res.status === 200 && res.data && res.data.access_token) {
      localStorage.setItem(JWT_KEY, res.data.access_token);
      $("v90Jwt").value = res.data.access_token;
    }
  });
  bindAction("btnV90Me", () => api("GET", "/v1/auth/me"));
  bindAction("btnV90Logout", async () => {
    localStorage.removeItem(JWT_KEY);
    $("v90Jwt").value = "";
    setStatus("Đã xóa JWT v9.0 khỏi trình duyệt", "ok");
  });
  bindAction("btnFpReq", () => api("POST", "/v1/auth/forgot-password/request", { identifier: $("fpId").value.trim() }, false));
  bindAction("btnFpConfirm", () => api("POST", "/v1/auth/forgot-password/confirm", { identifier: $("fpId").value.trim(), code: $("fpCode").value.trim(), new_password: $("fpNewPw").value }, false));

  // Tab 2: Student Bank
  const parseStudents = () => JSON.parse($("sbJson").value);
  bindAction("btnSbPreview", () => api("POST", "/v1/students/import/preview", { academic_year_id: $("sbYear").value.trim(), mode: $("sbMode").value, students: parseStudents() }));
  bindAction("btnSbCommit", () => api("POST", "/v1/students/import/commit", { academic_year_id: $("sbYear").value.trim(), mode: $("sbMode").value, students: parseStudents() }));
  bindAction("btnSbList", () => api("GET", "/v1/students?academic_year_id=" + encodeURIComponent($("sbYear").value.trim())));
  bindAction("btnSbSnaps", () => api("GET", "/v1/students/snapshots"));
  bindAction("btnSbRestore", () => api("POST", "/v1/students/snapshots/" + encodeURIComponent($("sbSnapId").value.trim()) + "/restore", {}));
  bindAction("btnSbRollover", () => api("POST", "/v1/students/rollover", { from_year: $("sbFromYear").value.trim(), to_year: $("sbToYear").value.trim() }));

  // Tab 3: Adaptive Duty Guard
  bindAction("btnDutyPlan", () => api("POST", "/v1/council/proctor-plan", JSON.parse($("dutyJson").value)));

  // Tab 4: Matrix
  bindAction("btnMtCreate", () => api("POST", "/v1/matrices", {
    matrix_id: $("mtId").value.trim(),
    subject_code: $("mtSubj").value.trim(),
    grade: Number($("mtGrade").value),
    duration_min: Number($("mtDur").value),
    cells_json: JSON.parse($("mtCells").value)
  }));
  bindAction("btnMtList", () => api("GET", "/v1/matrices"));
  bindAction("btnMtPolicy", () => api("POST", "/v1/matrices/" + encodeURIComponent($("mtId").value.trim()) + "/scoring-policy", { weights_json: JSON.parse($("mtWeights").value) }));
  bindAction("btnMtValidate", () => api("POST", "/v1/matrices/" + encodeURIComponent($("mtId").value.trim()) + "/validate-bank", { bank_counts: JSON.parse($("mtBank").value) }));

  // Tab 5: Exam Incident & QR
  bindAction("btnExRecover", () => api("POST", "/v1/exam/incident-recovery", { session_id: $("exSession").value.trim(), action: $("exAction").value, extension_sec: Number($("exExt").value) }));
  bindAction("btnQrManifest", () => api("POST", "/v1/essays/qr-sheet-manifest", { exam_id: $("qrExamId").value.trim(), sheets: JSON.parse($("qrSheets").value) }));

  // Tab 6: Regrade
  bindAction("btnRgCreate", async () => {
    const r = await api("POST", "/v1/regrade/requests", { submission_id: $("rgSub").value.trim(), student_id: $("rgStu").value.trim(), score_before: Number($("rgBefore").value), reason: $("rgReason").value.trim() });
    if (r.data && r.data.request && r.data.request.request_id) $("rgId").value = r.data.request.request_id;
  });
  bindAction("btnRgList", () => api("GET", "/v1/regrade/requests"));
  bindAction("btnRgResolve", () => api("POST", "/v1/regrade/requests/" + encodeURIComponent($("rgId").value.trim()) + "/resolve", { status: $("rgStatus").value, score_after: Number($("rgAfter").value) }));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
