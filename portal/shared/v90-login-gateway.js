// EduShield v9.0 — Unified Smart Login Gateway (Race-Safe Session, Multi-Tab Logout, Role VI, Safe URLs)
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";

const JWT_KEY = "edushield_v90_jwt";
const LOGOUT_EVENT_KEY = "edushield_v90_logout_ts";
const $ = (id) => document.getElementById(id);

const ROLE_LABELS_VI = {
  super_admin: "Chủ nền tảng",
  sys_admin: "Quản trị trường",
  school_admin: "Quản trị trường",
  exam_board: "Hội đồng thi",
  dept_head: "Tổ trưởng chuyên môn",
  subject_teacher: "Giáo viên bộ môn",
  homeroom_teacher: "Giáo viên chủ nhiệm",
  proctor: "Giám thị coi thi",
  staff: "Cán bộ nhà trường"
};

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafePortalHref(href) {
  const raw = String(href || "").trim();
  if (!raw) return false;
  if (/^(?:javascript|data|vbscript):/i.test(raw)) return false;
  if (raw.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return false;
  return raw.startsWith("./") || raw.startsWith("/");
}

function translateRoleKey(k) {
  const key = String(k || "").trim().toLowerCase();
  return ROLE_LABELS_VI[key] || k;
}

function classifyCloudLoginError(status, rawErr, retryAfterSec) {
  const code = String(rawErr || "").toUpperCase();
  if (status === 429 || code.includes("RATE_LIMITED")) {
    const sec = Number(retryAfterSec) || 60;
    const e = new Error("Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau " + sec + " giây.");
    e.fatal = true;
    e.code = "RATE_LIMITED_LOGIN";
    return e;
  }
  if (code.includes("TENANT_SUSPENDED") || code.includes("SUSPENDED")) {
    const e = new Error("Đơn vị của bạn hiện đang tạm ngưng hoạt động. Vui lòng liên hệ Quản trị hệ thống.");
    e.fatal = true;
    e.code = "TENANT_SUSPENDED";
    return e;
  }
  if (code.includes("ACCOUNT_DISABLED") || code.includes("DISABLED")) {
    const e = new Error("Tài khoản của bạn hiện đang bị tạm khóa. Vui lòng liên hệ Quản trị nhà trường.");
    e.fatal = true;
    e.code = "ACCOUNT_DISABLED";
    return e;
  }
  if (code.includes("SUBSCRIPTION_EXPIRED") || code.includes("EXPIRED")) {
    const e = new Error("Gói dịch vụ của đơn vị đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.");
    e.fatal = true;
    e.code = "SUBSCRIPTION_EXPIRED";
    return e;
  }
  const e = new Error(rawErr || "INVALID_CREDENTIALS");
  e.fatal = false;
  e.code = code || "INVALID_CREDENTIALS";
  return e;
}

function getCloudBase() {
  const saved = localStorage.getItem("es_v7_cloud_url") || "";
  return String(saved || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}

async function api(method, p, body, token = "") {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(getCloudBase() + p, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = classifyCloudLoginError(res.status, data.error || ("HTTP_" + res.status), data.retry_after_sec);
    err.status = res.status;
    throw err;
  }
  return data;
}

function setMsg(text, isErr = false) {
  const box = $("msgBox");
  if (!box) return;
  box.className = "alert " + (isErr ? "alert-err" : "alert-ok");
  box.textContent = text;
  box.classList.remove("hidden");
}

function hasActiveCloudSession() {
  try {
    return Boolean(window.__edushieldCloudSessionActive || localStorage.getItem(JWT_KEY) || sessionStorage.getItem("es_cloud_jwt"));
  } catch {
    return false;
  }
}

function clearCloudSession(broadcast = true) {
  window.__edushieldCloudSessionActive = false;
  try { localStorage.removeItem(JWT_KEY); } catch {}
  try { sessionStorage.removeItem("es_cloud_jwt"); } catch {}
  if (window.__edushieldSubBanner && typeof window.__edushieldSubBanner.clearBanner === "function") {
    try { window.__edushieldSubBanner.clearBanner(); } catch {}
  }
  if (broadcast) {
    try { localStorage.setItem(LOGOUT_EVENT_KEY, String(Date.now())); } catch {}
  }
}

function clearLoginInputs(clearEmail = true) {
  const em = $("inpEmail");
  const pw = $("inpPass");
  const tg = $("btnTogglePass");
  const cl = $("capsLockWarn");
  if (clearEmail && em) em.value = "";
  if (pw) { pw.value = ""; pw.type = "password"; }
  if (tg) tg.textContent = "Hiện";
  if (cl) cl.style.display = "none";
  ["v90FpId", "v90FpCode", "v90FpNewPw"].forEach((id) => {
    const el = $(id);
    if (el) el.value = "";
  });
  const fp = $("v90FpPanel");
  if (fp) fp.style.display = "none";
}

function resetUiToLogin(notice = "") {
  const ub = $("userBar"); if (ub) ub.classList.add("hidden");
  const dc = $("dashCard"); if (dc) dc.classList.add("hidden");
  const bc = $("bootstrapCard"); if (bc) bc.classList.add("hidden");
  clearLoginInputs(true);
  const lc = $("loginCard"); if (lc) lc.classList.remove("hidden");
  setTimeout(() => clearLoginInputs(true), 80);
  const mb = $("msgBox");
  if (mb) {
    if (notice) {
      mb.className = "alert alert-info";
      mb.textContent = notice;
      mb.classList.remove("hidden");
    } else {
      mb.classList.add("hidden");
    }
  }
}

function renderCloudDashboard(meData) {
  const u = (meData && meData.user) || {};
  const portals = Array.isArray(meData && meData.allowed_portals) ? meData.allowed_portals : [];
  window.__edushieldCloudSessionActive = true;
  clearLoginInputs(true);

  if ($("loginCard")) $("loginCard").classList.add("hidden");
  if ($("bootstrapCard")) $("bootstrapCard").classList.add("hidden");
  if ($("dashCard")) $("dashCard").classList.remove("hidden");
  if ($("userBar")) $("userBar").classList.remove("hidden");
  if ($("userEmailTxt")) $("userEmailTxt").textContent = u.email || u.display_name || u.uid || "";
  if ($("welcomeName")) $("welcomeName").textContent = "Xin chào, " + (u.display_name || u.email || u.uid || "Cán bộ");

  const roles = Object.keys(u.roles || {}).filter((k) => u.roles[k]);
  if ($("roleBadges")) {
    $("roleBadges").innerHTML = roles.length
      ? roles.map((r) => '<span class="badge badge-ok" style="margin-right:6px">' + esc(translateRoleKey(r)) + "</span>").join("")
      : '<span class="badge badge-muted">Tài khoản EduShield</span>';
  }
  if ($("scopeSummary")) {
    const unitLabel = u.school_id ? ("Đơn vị: " + u.school_id + " • Điểm trường: " + (u.campus_id || "CS1")) : "Phạm vi quản trị toàn nền tảng";
    $("scopeSummary").textContent = unitLabel;
  }

  const grid = $("moduleGrid");
  if (!grid) return;
  const safePortals = portals.filter((pt) => isSafePortalHref(pt && pt.href));
  if (!safePortals.length) {
    grid.innerHTML = '<div class="alert alert-warn">Tài khoản chưa được cấp quyền mở phân hệ nào. Vui lòng liên hệ Quản trị nhà trường.</div>';
    return;
  }
  grid.innerHTML = safePortals.map((pt) => `
    <div class="mod-card">
      <div>
        <div class="mod-title"><span>${esc(pt.icon || "📘")}</span><span>${esc(pt.title || pt.id)}</span></div>
        <p class="mod-desc" style="margin-top:8px">${esc(pt.desc || "Phân hệ được cấp theo vai trò hiện tại của tài khoản.")}</p>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px">
        <span class="badge badge-ok">Đã sẵn sàng</span>
        <a class="btn btn-primary btn-sm" href="${esc(pt.href)}">Mở phân hệ →</a>
      </div>
    </div>`).join("");
}

function enhancePasswordUx() {
  const emailInput = $("inpEmail");
  if (emailInput) emailInput.setAttribute("autocomplete", "off");
  const passInput = $("inpPass");
  if (!passInput || $("btnTogglePass")) return;
  passInput.setAttribute("autocomplete", "new-password");
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;display:flex;align-items:center";
  passInput.parentNode.insertBefore(wrap, passInput);
  wrap.appendChild(passInput);
  passInput.style.paddingRight = "68px";

  const btn = document.createElement("button");
  btn.id = "btnTogglePass";
  btn.type = "button";
  btn.textContent = "Hiện";
  btn.style.cssText = "position:absolute;right:8px;background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;border-radius:7px;padding:4px 9px;font-size:12px;font-weight:700;cursor:pointer";
  btn.addEventListener("click", () => {
    const isHidden = passInput.type === "password";
    passInput.type = isHidden ? "text" : "password";
    btn.textContent = isHidden ? "Ẩn" : "Hiện";
    passInput.focus();
  });
  wrap.appendChild(btn);

  const caps = document.createElement("div");
  caps.id = "capsLockWarn";
  caps.style.cssText = "display:none;margin-top:5px;font-size:12px;font-weight:700;color:#b45309";
  caps.textContent = "⚠️ Đang bật phím Caps Lock (viết hoa).";
  wrap.parentNode.appendChild(caps);

  const checkCaps = (ev) => {
    if (ev && typeof ev.getModifierState === "function") {
      caps.style.display = ev.getModifierState("CapsLock") ? "block" : "none";
    }
  };
  passInput.addEventListener("keydown", checkCaps);
  passInput.addEventListener("keyup", checkCaps);
  passInput.addEventListener("blur", () => { caps.style.display = "none"; });
}

function injectResetUi() {
  const loginCard = $("loginCard");
  if (!loginCard || $("v90FpLink")) return;
  const loginBtn = $("btnLogin");
  const holder = (loginBtn && loginBtn.parentElement) || loginCard;

  const row = document.createElement("div");
  row.style.cssText = "margin-top:12px;text-align:center;font-size:13px";
  row.innerHTML = '<button type="button" id="v90FpLink" style="background:none;border:0;color:#1d4ed8;font-weight:700;cursor:pointer;padding:2px 4px">Quên mật khẩu?</button>';
  holder.appendChild(row);

  const fp = document.createElement("div");
  fp.id = "v90FpPanel";
  fp.style.cssText = "display:none;margin-top:12px;padding:12px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;text-align:left";
  fp.innerHTML = `
    <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:8px">Khôi phục mật khẩu qua Email (OTP 2 lớp)</div>
    <input id="v90FpId" type="text" placeholder="Nhập Email hoặc Tên đăng nhập" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:8px;font-size:13px" />
    <button id="btnV90FpReq" type="button" class="btn btn-outline btn-sm" style="width:100%;margin-bottom:10px">Gửi mã xác thực OTP</button>
    <input id="v90FpCode" type="text" placeholder="Mã OTP 6 số hoặc Mã 1 lần Admin cấp" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:8px;font-size:13px" />
    <input id="v90FpNewPw" type="password" placeholder="Mật khẩu mới (tối thiểu 8 ký tự)" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:8px;font-size:13px" />
    <button id="btnV90FpConfirm" type="button" class="btn btn-ok btn-sm" style="width:100%">Xác nhận đặt lại mật khẩu</button>
  `;
  holder.appendChild(fp);

  $("v90FpLink").addEventListener("click", () => {
    const show = fp.style.display === "none";
    fp.style.display = show ? "block" : "none";
    if (show && $("inpEmail") && $("inpEmail").value.trim() && !$("v90FpId").value.trim()) {
      $("v90FpId").value = $("inpEmail").value.trim();
    }
  });

  $("btnV90FpReq").addEventListener("click", async () => {
    const btn = $("btnV90FpReq");
    const identifier = ($("v90FpId").value || ($("inpEmail") && $("inpEmail").value) || "").trim();
    if (!identifier) return setMsg("Vui lòng nhập Email hoặc Tên đăng nhập để nhận mã OTP.", true);
    btn.disabled = true;
    const oldTxt = btn.textContent;
    btn.textContent = "Đang gửi mã OTP...";
    try {
      await api("POST", "/v1/auth/forgot-password/request", { identifier });
      setMsg("Nếu tài khoản hợp lệ, mã OTP 6 số (hiệu lực 15 phút) đã được gửi tới Email của bạn.");
    } catch (e) {
      setMsg("Không thể gửi yêu cầu khôi phục lúc này: " + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  });

  $("btnV90FpConfirm").addEventListener("click", async () => {
    const btn = $("btnV90FpConfirm");
    const identifier = ($("v90FpId").value || ($("inpEmail") && $("inpEmail").value) || "").trim();
    const code = $("v90FpCode").value.trim();
    const new_password = $("v90FpNewPw").value;
    if (!identifier || !code || new_password.length < 8) {
      return setMsg("Vui lòng nhập đủ tài khoản, mã xác thực và mật khẩu mới từ 8 ký tự.", true);
    }
    btn.disabled = true;
    const oldTxt = btn.textContent;
    btn.textContent = "Đang cập nhật...";
    try {
      await api("POST", "/v1/auth/forgot-password/confirm", { identifier, code, new_password });
      $("v90FpCode").value = "";
      $("v90FpNewPw").value = "";
      fp.style.display = "none";
      setMsg("Đặt lại mật khẩu thành công và đã thu hồi các phiên cũ. Bạn có thể đăng nhập bằng mật khẩu mới.");
    } catch (e) {
      setMsg("Không thể đặt lại mật khẩu: " + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  });
}

// Hook dang nhap thong minh duoc goi tu nut Dang nhap duy nhat tren portal/index.html
window.__edushieldSmartCloudLogin = async function (identifier, password) {
  const res = await api("POST", "/v1/auth/login", { identifier, password });
  localStorage.setItem(JWT_KEY, res.access_token);
  sessionStorage.setItem("es_cloud_jwt", res.access_token);
  const me = await api("GET", "/v1/auth/me", undefined, res.access_token);
  renderCloudDashboard(me);
  return me;
};

window.__edushieldHasActiveCloudSession = hasActiveCloudSession;
window.__edushieldClearCloudSession = clearCloudSession;
window.__edushieldClearLoginInputs = clearLoginInputs;
window.__edushieldIsSafePortalHref = isSafePortalHref;

// Dong bo dang xuat da tab (neu tab khac bam Dang xuat -> khoa ngay tab nay)
window.addEventListener("storage", (ev) => {
  if (!ev) return;
  if (ev.key === LOGOUT_EVENT_KEY || (ev.key === JWT_KEY && !ev.newValue)) {
    clearCloudSession(false);
    resetUiToLogin("Phiên làm việc đã được đăng xuất ở một tab khác.");
  }
});

async function restoreCloudSessionIfAny() {
  const tk = localStorage.getItem(JWT_KEY) || sessionStorage.getItem("es_cloud_jwt") || "";
  if (!tk) return;
  window.__edushieldCloudSessionActive = true;
  try {
    const me = await api("GET", "/v1/auth/me", undefined, tk);
    localStorage.setItem(JWT_KEY, tk);
    sessionStorage.setItem("es_cloud_jwt", tk);
    renderCloudDashboard(me);
  } catch (_) {
    clearCloudSession(false);
  }
}

enhancePasswordUx();
injectResetUi();
restoreCloudSessionIfAny();
