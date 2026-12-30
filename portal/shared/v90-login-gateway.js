// EduShield v9.0 — Single-Door Cloud Core Login, 2-Layer Password Reset & Dynamic Role/Feature Portals
import { getCloudCoreConfig } from "./cloud-core-client.js";

const JWT_STORAGE_KEY = "edushield_v90_jwt";
const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[c]));
}

function getCloudBase() {
  const cfg = getCloudCoreConfig();
  return String(cfg.cloudUrl || window.location.origin).replace(/\/+$/, "");
}

async function api(method, p, body, token = "") {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(getCloudBase() + p, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP_" + res.status));
  return data;
}

function setMsg(text, isErr = false) {
  const box = $("msgBox");
  if (!box) return;
  box.textContent = text;
  box.style.display = text ? "block" : "none";
  box.style.background = isErr ? "#fee2e2" : "#dcfce7";
  box.style.color = isErr ? "#991b1b" : "#166534";
  box.style.padding = "10px 12px";
  box.style.borderRadius = "8px";
  box.style.marginBottom = "12px";
}

function renderCloudDashboard(meData) {
  const user = meData.user || meData.account || {};
  const portals = Array.isArray(meData.allowed_portals) ? meData.allowed_portals : [];
  const scopes = Array.isArray(user.scopes) ? user.scopes : [];

  $("loginCard")?.classList.add("hidden");
  $("bootstrapCard")?.classList.add("hidden");
  $("dashCard")?.classList.remove("hidden");
  $("userBar")?.classList.remove("hidden");
  if ($("userEmailTxt")) $("userEmailTxt").textContent = user.email || user.uid || "";
  if ($("welcomeName")) $("welcomeName").textContent = user.display_name || user.email || "Cán bộ / Giáo viên";
  if ($("roleBadges")) {
    $("roleBadges").innerHTML = scopes.map(s => `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#e0e7ff;color:#1e3a8a;font-size:12px;font-weight:700;margin-right:6px">${esc(s)}</span>`).join("");
  }
  if ($("scopeSummary")) {
    $("scopeSummary").textContent = `Phiên Cloud Core v9.0 • Trường: ${user.school_id || "Toàn hệ thống (SuperAdmin)"} • Điểm: ${user.campus_id || "CS1"} • Tính năng bật: ${(meData.effective_features || []).length}`;
  }
  const grid = $("moduleGrid");
  if (grid) {
    grid.innerHTML = portals.map(pt => {
      const badge = pt.id === "superadmin" ? "SUPERADMIN" : "CỔNG v9.0";
      return `<a href="${esc(pt.href)}" style="display:block;text-decoration:none;background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:16px;color:#0f172a;box-shadow:0 1px 3px rgba(15,23,42,.06)">`
        + `<div style="font-size:11px;font-weight:700;color:#1d4ed8;margin-bottom:4px">${badge}</div>`
        + `<div style="font-size:15px;font-weight:700">${esc(pt.label)}</div>`
        + `<div style="font-size:12px;color:#64748b;margin-top:4px">${esc(pt.href)}</div>`
        + `</a>`;
    }).join("") || "<div style=\"padding:12px;color:#64748b\">Tài khoản chưa được cấp cổng nào.</div>";
  }
}

function injectGatewayUi() {
  const loginCard = $("loginCard");
  if (!loginCard || $("v90GatewayBox")) return;

  const box = document.createElement("div");
  box.id = "v90GatewayBox";
  box.style.marginTop = "12px";
  box.style.paddingTop = "12px";
  box.style.borderTop = "1px dashed #cbd5e1";
  box.innerHTML = [
    "<div style=\"display:flex;gap:8px;flex-wrap:wrap;align-items:center\">",
    "  <button id=\"btnV90CloudLogin\" type=\"button\" style=\"background:#0f766e;color:#fff;border:0;padding:9px 14px;border-radius:8px;font-weight:600;cursor:pointer\">Đăng nhập 1 cửa Cloud Core (v9.0)</button>",
    "  <button id=\"btnV90ToggleReset\" type=\"button\" style=\"background:transparent;color:#1d4ed8;border:1px solid #93c5fd;padding:8px 12px;border-radius:8px;font-weight:600;cursor:pointer\">Quên mật khẩu (2 lớp)</button>",
    "</div>",
    "<div id=\"v90ResetPanel\" style=\"display:none;margin-top:12px;padding:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px\">",
    "  <div style=\"font-weight:700;font-size:13px;margin-bottom:8px\">Khôi phục mật khẩu 2 lớp (Email OTP 15 phút / Mã Admin 30 phút)</div>",
    "  <div style=\"display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px\">",
    "    <input id=\"v90ResetId\" placeholder=\"Email hoặc tên đăng nhập\" style=\"flex:1;min-width:180px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:7px\">",
    "    <button id=\"btnV90ReqOtp\" type=\"button\" style=\"background:#1d4ed8;color:#fff;border:0;padding:7px 12px;border-radius:7px;font-weight:600;cursor:pointer\">Gửi OTP Email</button>",
    "  </div>",
    "  <div style=\"display:flex;gap:8px;flex-wrap:wrap\">",
    "    <input id=\"v90ResetCode\" placeholder=\"Mã OTP 6 số hoặc Mã Admin 8 ký tự\" style=\"flex:1;min-width:160px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:7px\">",
    "    <input id=\"v90ResetNewPass\" type=\"password\" placeholder=\"Mật khẩu mới (>=8 ký tự, chữ+số)\" style=\"flex:1;min-width:180px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:7px\">",
    "    <button id=\"btnV90ConfirmReset\" type=\"button\" style=\"background:#047857;color:#fff;border:0;padding:7px 12px;border-radius:7px;font-weight:600;cursor:pointer\">Đặt lại mật khẩu</button>",
    "  </div>",
    "</div>"
  ].join("\n");
  loginCard.appendChild(box);

  $("btnV90ToggleReset")?.addEventListener("click", () => {
    const p = $("v90ResetPanel");
    if (!p) return;
    p.style.display = p.style.display === "none" ? "block" : "none";
    if ($("inpEmail")?.value && !$("v90ResetId").value) $("v90ResetId").value = $("inpEmail").value;
  });

  $("btnV90CloudLogin")?.addEventListener("click", async () => {
    const btn = $("btnV90CloudLogin");
    const identifier = ($("inpEmail")?.value || "").trim();
    const password = $("inpPass")?.value || "";
    if (!identifier || !password) { setMsg("Vui lòng nhập Email/Tên đăng nhập và mật khẩu.", true); return; }
    btn.disabled = true;
    try {
      const out = await api("POST", "/v1/auth/login", { identifier, password });
      localStorage.setItem(JWT_STORAGE_KEY, out.access_token);
      setMsg("Đăng nhập Cloud Core v9.0 thành công.", false);
      renderCloudDashboard(out);
    } catch (err) {
      setMsg("Đăng nhập Cloud Core thất bại: " + err.message, true);
    } finally { btn.disabled = false; }
  });

  $("btnV90ReqOtp")?.addEventListener("click", async () => {
    const id = ($("v90ResetId")?.value || "").trim();
    if (!id) { setMsg("Nhập Email hoặc tên đăng nhập để nhận OTP.", true); return; }
    try {
      const out = await api("POST", "/v1/auth/forgot-password/request", { identifier: id });
      setMsg(out.message || "Đã gửi yêu cầu OTP Email (hiệu lực 15 phút).", false);
    } catch (err) { setMsg("Lỗi gửi OTP: " + err.message, true); }
  });

  $("btnV90ConfirmReset")?.addEventListener("click", async () => {
    const id = ($("v90ResetId")?.value || "").trim();
    const code = ($("v90ResetCode")?.value || "").trim();
    const newPass = $("v90ResetNewPass")?.value || "";
    if (!id || !code || !newPass) { setMsg("Vui lòng nhập đủ tài khoản, mã xác thực và mật khẩu mới.", true); return; }
    try {
      await api("POST", "/v1/auth/forgot-password/confirm", { identifier: id, code, new_password: newPass });
      setMsg("Đặt lại mật khẩu thành công! Mọi phiên cũ đã bị thu hồi. Hãy đăng nhập lại.", false);
      if ($("v90ResetPanel")) $("v90ResetPanel").style.display = "none";
    } catch (err) { setMsg("Đặt lại mật khẩu thất bại: " + err.message, true); }
  });
}

async function restoreCloudSessionIfAny() {
  const token = localStorage.getItem(JWT_STORAGE_KEY);
  if (!token) return;
  try {
    const me = await api("GET", "/v1/auth/me", undefined, token);
    renderCloudDashboard(me);
  } catch (_) {
    localStorage.removeItem(JWT_STORAGE_KEY);
  }
}

$("btnLogout")?.addEventListener("click", () => {
  localStorage.removeItem(JWT_STORAGE_KEY);
  $("dashCard")?.classList.add("hidden");
  $("loginCard")?.classList.remove("hidden");
});

injectGatewayUi();
restoreCloudSessionIfAny();
