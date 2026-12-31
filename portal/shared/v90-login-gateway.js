// EduShield v9.0 — Unified Single-Button Login Gateway, 2-Layer Password Reset & Dynamic Portals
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
  box.className = "alert " + (isErr ? "alert-err" : "alert-ok");
  box.classList.toggle("hidden", !text);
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
  if ($("welcomeName")) $("welcomeName").textContent = "Xin chào, " + (user.display_name || user.email || "Cán bộ / Giáo viên");
  if ($("roleBadges")) {
    $("roleBadges").innerHTML = scopes.map(s => `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#e0e7ff;color:#1e3a8a;font-size:12px;font-weight:700;margin-right:6px">${esc(s)}</span>`).join("");
  }
  if ($("scopeSummary")) {
    $("scopeSummary").textContent = `Đơn vị: ${user.school_id || "Toàn hệ thống"} • Điểm trường: ${user.campus_id || "CS1"} • Số phân hệ được mở: ${portals.length}`;
  }
  const grid = $("moduleGrid");
  if (grid) {
    grid.innerHTML = portals.map(pt => {
      const badge = pt.id === "superadmin" ? "CHỦ NỀN TẢNG" : "ĐÃ SẴN SÀNG";
      return `<div class="mod-card">`
        + `<div><div class="mod-title"><span>🔹</span><span>${esc(pt.label)}</span></div>`
        + `<p class="mod-desc" style="margin-top:8px">Truy cập phân hệ ${esc(pt.label)} theo đúng phạm vi được phân quyền.</p></div>`
        + `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px">`
        + `<span class="badge badge-ok">${badge}</span>`
        + `<a class="btn btn-primary btn-sm" href="${esc(pt.href)}">Mở phân hệ →</a>`
        + `</div></div>`;
    }).join("") || "<div class=\"alert alert-warn\">Tài khoản chưa được cấp quyền mở phân hệ nào. Hãy liên hệ Quản trị hệ thống.</div>";
  }
}

function injectResetUi() {
  const mount = $("v90GatewayMount") || $("loginCard");
  if (!mount || $("v90GatewayBox")) return;

  const box = document.createElement("div");
  box.id = "v90GatewayBox";
  box.style.marginTop = "12px";
  box.innerHTML = [
    "<div style=\"display:flex;justify-content:flex-end\">",
    "  <button id=\"btnV90ToggleReset\" type=\"button\" style=\"background:transparent;color:#1d4ed8;border:0;padding:4px 0;font-size:13px;font-weight:700;cursor:pointer\">Quên mật khẩu?</button>",
    "</div>",
    "<div id=\"v90ResetPanel\" style=\"display:none;margin-top:10px;padding:14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px\">",
    "  <div style=\"font-weight:700;font-size:13px;margin-bottom:8px;color:#0f172a\">Khôi phục mật khẩu (OTP Email hoặc Mã Quản trị)</div>",
    "  <div style=\"display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px\">",
    "    <input id=\"v90ResetId\" placeholder=\"Email hoặc tên đăng nhập\" style=\"flex:1;min-width:170px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px\">",
    "    <button id=\"btnV90ReqOtp\" type=\"button\" style=\"background:#1d4ed8;color:#fff;border:0;padding:8px 12px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer\">Gửi mã OTP</button>",
    "  </div>",
    "  <div style=\"display:flex;gap:8px;flex-wrap:wrap\">",
    "    <input id=\"v90ResetCode\" placeholder=\"Mã OTP 6 số / Mã Admin\" style=\"flex:1;min-width:140px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px\">",
    "    <input id=\"v90ResetNewPass\" type=\"password\" placeholder=\"Mật khẩu mới (>=8 ký tự)\" style=\"flex:1;min-width:160px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px\">",
    "    <button id=\"btnV90ConfirmReset\" type=\"button\" style=\"background:#047857;color:#fff;border:0;padding:8px 12px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer\">Đặt lại mật khẩu</button>",
    "  </div>",
    "</div>"
  ].join("\n");
  mount.appendChild(box);

  $("btnV90ToggleReset")?.addEventListener("click", () => {
    const p = $("v90ResetPanel");
    if (!p) return;
    p.style.display = p.style.display === "none" ? "block" : "none";
    if ($("inpEmail")?.value && !$("v90ResetId").value) $("v90ResetId").value = $("inpEmail").value;
  });

  $("btnV90ReqOtp")?.addEventListener("click", async () => {
    const id = ($("v90ResetId")?.value || "").trim();
    if (!id) { setMsg("Vui lòng nhập Email hoặc tên đăng nhập để nhận mã OTP.", true); return; }
    try {
      const out = await api("POST", "/v1/auth/forgot-password/request", { identifier: id });
      setMsg(out.message || "Đã gửi mã OTP về Email (hiệu lực 15 phút).", false);
    } catch (err) { setMsg("Không thể gửi mã OTP: " + err.message, true); }
  });

  $("btnV90ConfirmReset")?.addEventListener("click", async () => {
    const id = ($("v90ResetId")?.value || "").trim();
    const code = ($("v90ResetCode")?.value || "").trim();
    const newPass = $("v90ResetNewPass")?.value || "";
    if (!id || !code || !newPass) { setMsg("Vui lòng nhập đủ tài khoản, mã xác thực và mật khẩu mới.", true); return; }
    try {
      await api("POST", "/v1/auth/forgot-password/confirm", { identifier: id, code, new_password: newPass });
      setMsg("Đặt lại mật khẩu thành công! Mời bạn đăng nhập bằng mật khẩu mới.", false);
      if ($("v90ResetPanel")) $("v90ResetPanel").style.display = "none";
    } catch (err) { setMsg("Đặt lại mật khẩu thất bại: " + err.message, true); }
  });
}

// Ham dang nhap thong minh duoc goi tu nut "Dang nhap" duy nhat tren portal/index.html
window.__edushieldSmartCloudLogin = async function (identifier, password) {
  const out = await api("POST", "/v1/auth/login", { identifier, password });
  localStorage.setItem(JWT_STORAGE_KEY, out.access_token);
  renderCloudDashboard(out);
  return out;
};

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

injectResetUi();
restoreCloudSessionIfAny();
