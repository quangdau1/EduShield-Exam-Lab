// EduShield v9.0 — Bộ điều khiển Cổng Quản trị Hệ thống (Mục Gói dịch vụ chọn qua menu đổ xuống, công tắc gạt 2 cột)
import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";
import {
  ALL_FEATURES,
  FEATURE_PRESETS,
  getAllowedKeysForTenantType,
  renderFeatureCheckboxesHtml,
  getCheckedFeatureKeys,
  setCheckedFeatureKeys,
  bindGroupToggleButtons,
  translateStatus,
  translateAuditAction,
  tenantTypeLabel,
  formatPlanPriceText,
  translateError
} from "./v90-feature-catalog.js";

const FIREBASE_CONFIG = {
        apiKey: "AIzaSyA4WGe5Yj2RZekhSLVuOIWwcs4WARjQmpU",
        authDomain: "edushield-lab.firebaseapp.com",
        databaseURL: "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
        projectId: "edushield-lab",
        storageBucket: "edushield-lab.firebasestorage.app",
        messagingSenderId: "835780357575",
        appId: "1:835780357575:web:6eb9a2941939de8b94fde2"
    };
const FIREBASE_SDK_VER = "10.7.1";
const JWT_KEY = "edushield_v90_jwt";
const $ = (id) => document.getElementById(id);

const SECTION_META = {
  overview: { title: "Tổng quan hệ thống", hint: "Theo dõi số lượng đơn vị, cảnh báo sắp hết hạn và nhật ký thao tác gần nhất." },
  tenants: { title: "Quản lý Đơn vị sử dụng", hint: "Cấp mới, gia hạn thời gian, tạm khóa hoặc tùy chỉnh chức năng riêng cho từng đơn vị." },
  inbox: { title: "Yêu cầu đăng ký & Đối soát tiền", hint: "Duyệt yêu cầu đăng ký mới từ trang công khai và xác nhận đơn gia hạn chuyển khoản." },
  plans: { title: "Gói dịch vụ & Bảng giá", hint: "Chọn gói từ menu đổ xuống để chỉnh mức phí, hạn mức và bật/tắt nhóm chức năng." },
  settings: { title: "Liên hệ, Ngân hàng & Dùng thử", hint: "Thiết lập Hotline, Zalo, tài khoản ngân hàng VietQR và quy tắc cấp dùng thử." }
};

const state = {
  cloudUrl: "",
  token: "",
  me: null,
  overview: null,
  tenants: [],
  leads: [],
  orders: [],
  plans: [],
  settings: null,
  planScope: "ORGANIZATION",
  activePlanCode: "",
  planPriceMode: "FLEXIBLE"
};

let toastTimer = null;
function showToast(msg, kind = "") {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast show" + (kind ? " " + kind : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4200);
}

function setLoginStatus(msg, kind = "") {
  const el = $("saLoginStatus");
  if (!el) return;
  if (!msg) { el.classList.add("hidden"); return; }
  el.textContent = msg;
  el.className = "alert" + (kind ? " " + kind : "");
  el.classList.remove("hidden");
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function fmtVnd(n) {
  const v = Number(n || 0);
  return v > 0 ? v.toLocaleString("vi-VN") + " đ" : "Thỏa thuận / Mở";
}

function fmtDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("vi-VN");
}

function openModal(id) { $(id)?.classList.remove("hidden"); }
function closeModal(id) { $(id)?.classList.add("hidden"); }

function readCloudUrl() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig;
  const cfg = typeof fn === "function" ? fn() : {};
  return String($("saCloudUrl")?.value || cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}

async function api(method, pathUrl, body, withAuth = true) {
  const base = state.cloudUrl || readCloudUrl();
  if (!base) throw new Error("Thiếu địa chỉ máy chủ nền tảng.");
  const headers = { "content-type": "application/json" };
  if (withAuth && state.token) headers.authorization = "Bearer " + state.token;
  const res = await fetch(base + pathUrl, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });
  const data = await res.json().catch(() => ({ error: "HTTP_" + res.status }));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function showLoggedOut(msg, isErr = false) {
  $("saLoginGate").classList.remove("hidden");
  $("saWorkspace").classList.add("hidden");
  if (msg) setLoginStatus(msg, isErr ? "err" : "");
}

function showLoggedIn() {
  $("saLoginGate").classList.add("hidden");
  $("saWorkspace").classList.remove("hidden");
  $("saWho").textContent = state.me?.email || state.me?.uid || "Quản trị viên";
}

function switchSection(sec) {
  document.querySelectorAll("#saNav .nav-btn").forEach(b => b.classList.toggle("active", b.dataset.sec === sec));
  document.querySelectorAll(".section").forEach(s => s.classList.toggle("active", s.id === "sec-" + sec));
  const meta = SECTION_META[sec] || SECTION_META.overview;
  $("pageTitle").textContent = meta.title;
  $("pageHint").textContent = meta.hint;
}

async function verifyAndLoadAll(silent = false) {
  state.cloudUrl = readCloudUrl();
  if (!state.token) { showLoggedOut(""); return; }
  if (!silent) setLoginStatus("Đang xác thực quyền Quản trị Hệ thống...");
  try {
    const meOut = await api("GET", "/v1/auth/me");
    const u = meOut.user || meOut.claims || meOut;
    const hasSaScope = Array.isArray(u.scopes) && u.scopes.some(s => s === "super_admin" || s === "platform:manage" || (s && (s.type === "super_admin" || s.type === "platform:manage")));
    const isSa = Boolean(u.is_super_admin === true || u.role === "super_admin" || (u.roles && u.roles.super_admin === true) || hasSaScope);
    if (!isSa) {
      localStorage.removeItem(JWT_KEY);
      state.token = "";
      showLoggedOut(`Tài khoản ${u.email || u.uid || ""} chưa được cấp quyền Quản trị Hệ thống.`, true);
      return;
    }
    state.me = u;
    showLoggedIn();

    const [ov, tn, ld, od, pl, st] = await Promise.all([
      api("GET", "/v1/platform/saas/overview"),
      api("GET", "/v1/platform/saas/tenants"),
      api("GET", "/v1/platform/saas/leads"),
      api("GET", "/v1/platform/saas/orders"),
      api("GET", "/v1/platform/saas/plans"),
      api("GET", "/v1/platform/saas/settings")
    ]);
    state.overview = ov.overview;
    state.tenants = tn.tenants || [];
    state.leads = ld.leads || [];
    state.orders = od.orders || [];
    state.plans = pl.plans || [];
    state.settings = st.settings || {};

    renderBadges();
    renderOverview();
    renderTenants();
    renderLeads();
    renderOrders();
    renderPlans();
    renderSettings();
    if (!silent) showToast(`Đã đồng bộ dữ liệu mới nhất (${state.tenants.length} đơn vị).`, "ok");
  } catch (err) {
    const msg = translateError(err.message);
    if (/401|403|UNAUTHORIZED|SUPER_ADMIN/i.test(err.message)) {
      localStorage.removeItem(JWT_KEY);
      state.token = "";
      showLoggedOut(msg, true);
    } else {
      showToast("Lỗi tải dữ liệu: " + msg, "err");
    }
  }
}

function renderBadges() {
  const o = state.overview || {};
  const expCount = Number(o.expiring_soon_15d || 0) + Number(o.expired_or_grace || 0);
  $("navBadgeExp").textContent = expCount;
  $("navBadgeExp").classList.toggle("hidden", expCount <= 0);

  const pendLeads = Number(o.pending_leads || 0);
  const pendOrders = Number(o.pending_orders || 0);
  const inboxTotal = pendLeads + pendOrders;
  $("navBadgeInbox").textContent = inboxTotal;
  $("navBadgeInbox").classList.toggle("hidden", inboxTotal <= 0);
  $("cntLeadsPending").textContent = pendLeads;
  $("cntOrdersPending").textContent = pendOrders;
}

function renderOverview() {
  const o = state.overview || {};
  $("ovKpis").innerHTML = [
    ["Tổng số đơn vị", o.total_tenants || 0, ""],
    ["Đang hoạt động chính thức", o.active_tenants || 0, "ok"],
    ["Đang dùng thử", o.trial_tenants || 0, ""],
    ["Sắp hết hạn (≤ 15 ngày)", o.expiring_soon_15d || 0, "warn"],
    ["Yêu cầu & Đơn chờ duyệt", (o.pending_leads || 0) + (o.pending_orders || 0), (o.pending_leads || 0) + (o.pending_orders || 0) > 0 ? "err" : "ok"],
    ["Tổng tiền đã đối soát", Number(o.total_paid_vnd || 0).toLocaleString("vi-VN") + " đ", "ok"]
  ].map(([lbl, val, cls]) => `<div class="kpi ${cls}"><div class="val">${esc(val)}</div><div class="lbl">${esc(lbl)}</div></div>`).join("");

  const exp = state.tenants.filter(t => t.days_left <= 15 || t.effective_status === "EXPIRED" || t.effective_status === "GRACE");
  $("ovExpiringList").innerHTML = exp.length
    ? exp.map(t => {
        const st = translateStatus(t.effective_status);
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid var(--line)">
            <div>
              <b>${esc(t.school_name)}</b> <small style="color:var(--muted)">(${esc(t.school_code)})</small><br/>
              <span class="pill ${st.cls}">${esc(st.label)}</span> • Còn <b>${t.days_left} ngày</b> • SĐT: ${esc(t.contact_phone || "Chưa có")}
            </div>
            <button type="button" class="btn btn-sm btn-ok" data-act="openExtend" data-id="${esc(t.school_id)}">Gia hạn</button>
          </div>`;
      }).join("")
    : "<p style='color:var(--muted);margin:0'>Tất cả đơn vị đều còn thời hạn an toàn trên 15 ngày.</p>";

  const aud = (o.recent_audits || []).slice(0, 10);
  $("ovAuditList").innerHTML = aud.length
    ? aud.map(a => `
        <div style="padding:8px 0;border-bottom:1px solid var(--line);font-size:13px">
          <b>${esc(translateAuditAction(a.action))}</b> <small style="color:var(--muted)">(${fmtDate(a.created_at)})</small>
          <div style="color:var(--muted);font-size:12px">${esc(a.reason || "")}</div>
        </div>`).join("")
    : "<p style='color:var(--muted);margin:0'>Chưa có nhật ký thao tác.</p>";
}

function renderTenants() {
  const fType = $("fltTenantType").value;
  const fSt = $("fltTenantStatus").value;
  const q = $("fltTenantSearch").value.trim().toLowerCase();

  const rows = state.tenants.filter(t => {
    if (fType !== "ALL" && t.tenant_type !== fType) return false;
    if (fSt === "EXPIRING" && !(t.days_left >= 0 && t.days_left <= 15)) return false;
    else if (fSt === "EXPIRED" && !(t.effective_status === "EXPIRED" || t.effective_status === "GRACE")) return false;
    else if (!["ALL", "EXPIRING", "EXPIRED"].includes(fSt) && t.effective_status !== fSt) return false;
    if (q && !(`${t.school_name} ${t.school_code} ${t.contact_phone} ${t.contact_email}`.toLowerCase().includes(q))) return false;
    return true;
  });

  $("tenantsTbody").innerHTML = rows.map(t => {
    const st = translateStatus(t.effective_status);
    const plan = state.plans.find(p => p.plan_code === t.plan_code);
    return `
      <tr>
        <td>
          <b>${esc(t.school_name)}</b><br/>
          <small style="color:var(--muted)">Mã: ${esc(t.school_code)}${t.contact_name ? " • " + esc(t.contact_name) : ""}${t.contact_phone ? " • SĐT: " + esc(t.contact_phone) : ""}</small>
        </td>
        <td>
          <div>${esc(tenantTypeLabel(t.tenant_type))}</div>
          <small style="color:var(--muted)">${esc(plan ? plan.plan_name : t.plan_code)}</small>
        </td>
        <td>
          <span class="pill ${st.cls}">${esc(st.label)}</span><br/>
          <small>Hạn đến: <b>${fmtDate(t.expires_at)}</b> (Còn <b>${t.days_left}</b> ngày)</small>
        </td>
        <td>
          <div><b>${t.max_students || 0}</b> học sinh</div>
          <small style="color:var(--muted)">${t.max_teachers || 0} GV • ${t.max_campuses || 1} cơ sở</small>
        </td>
        <td>
          <div class="row">
            <button type="button" class="btn btn-sm btn-ok" data-act="openExtend" data-id="${esc(t.school_id)}">Gia hạn</button>
            <button type="button" class="btn btn-sm btn-outline" data-act="openTenantCfg" data-id="${esc(t.school_id)}">Chức năng riêng</button>
            ${t.effective_status === "SUSPENDED"
              ? `<button type="button" class="btn btn-sm btn-warn" data-act="unlock" data-id="${esc(t.school_id)}">Mở khóa</button>`
              : `<button type="button" class="btn btn-sm btn-err" data-act="lock" data-id="${esc(t.school_id)}">Tạm khóa</button>`}
          </div>
        </td>
      </tr>`;
  }).join("") || "<tr><td colspan='5' style='text-align:center;color:var(--muted);padding:24px'>Chưa có đơn vị nào khớp bộ lọc.</td></tr>";
}

function renderLeads() {
  $("leadsTbody").innerHTML = state.leads.map(l => {
    const st = translateStatus(l.status);
    const plan = state.plans.find(p => p.plan_code === l.desired_plan_code);
    return `
      <tr>
        <td>
          <b>${esc(l.org_name)}</b><br/>
          <small style="color:var(--muted)">${esc(tenantTypeLabel(l.tenant_type))} • Dự kiến ${l.expected_students} HS • Quan tâm: ${esc(plan ? plan.plan_name : l.desired_plan_code)}</small>
          ${l.note ? `<div style="font-size:12px;color:#334155;margin-top:2px">Ghi chú: ${esc(l.note)}</div>` : ""}
        </td>
        <td>
          <div><b>${esc(l.contact_name)}</b></div>
          <small>SĐT/Zalo: <b>${esc(l.contact_phone)}</b><br/>${esc(l.contact_email)}</small>
        </td>
        <td>
          ${l.duplicate_risk_flag
            ? `<span class="pill st-expired">Cảnh báo trùng dùng thử</span><div style="font-size:12px;color:#991b1b;margin-top:3px">${esc(l.duplicate_reason)}</div>`
            : `<span class="pill st-active">Chưa từng dùng thử</span>`}
        </td>
        <td><span class="pill ${st.cls}">${esc(st.label)}</span><br/><small style="color:var(--muted)">${fmtDate(l.created_at)}</small></td>
        <td>
          ${l.status === "NEW" || l.status === "CONTACTED"
            ? `<div class="row">
                 <button type="button" class="btn btn-sm btn-ok" data-act="openApproveLead" data-id="${esc(l.lead_id)}">Duyệt &amp; Cấp</button>
                 <button type="button" class="btn btn-sm btn-err" data-act="rejectLead" data-id="${esc(l.lead_id)}">Từ chối</button>
               </div>`
            : `<small style="color:var(--muted)">${esc(l.review_note || "Đã xử lý")}</small>`}
        </td>
      </tr>`;
  }).join("") || "<tr><td colspan='5' style='text-align:center;color:var(--muted);padding:24px'>Chưa có yêu cầu đăng ký nào.</td></tr>";
}

function renderOrders() {
  $("ordersTbody").innerHTML = state.orders.map(o => {
    const st = translateStatus(o.status);
    const plan = state.plans.find(p => p.plan_code === o.plan_code);
    return `
      <tr>
        <td><b>${esc(o.order_code)}</b><br/><small style="color:var(--muted)">${esc(o.school_name)} (${esc(o.school_code)})</small></td>
        <td>${esc(plan ? plan.plan_name : o.plan_code)}<br/><small>+${o.add_days} ngày (${o.months} tháng)</small></td>
        <td>
          <b>${fmtVnd(o.amount_vnd)}</b><br/>
          <small>Nội dung CK: <code>${esc(o.transfer_memo)}</code></small>
          ${o.proof_ref ? `<div style="font-size:12px;color:var(--muted)">Chứng từ: ${esc(o.proof_ref)}</div>` : ""}
        </td>
        <td>
          <span class="pill ${st.cls}">${esc(st.label)}</span>
          ${o.bank_tx_ref ? `<div style="font-size:12px;color:var(--muted)">Mã GD: ${esc(o.bank_tx_ref)}</div>` : ""}
        </td>
        <td>
          ${o.status === "PENDING_PAYMENT"
            ? `<div class="row">
                 <button type="button" class="btn btn-sm btn-ok" data-act="openConfirmOrder" data-id="${esc(o.order_id)}">Xác nhận thu tiền</button>
                 <button type="button" class="btn btn-sm btn-err" data-act="rejectOrder" data-id="${esc(o.order_id)}">Từ chối</button>
               </div>`
            : `<small style="color:var(--muted)">${fmtDate(o.confirmed_at)}</small>`}
        </td>
      </tr>`;
  }).join("") || "<tr><td colspan='5' style='text-align:center;color:var(--muted);padding:24px'>Chưa có đơn gia hạn nào.</td></tr>";
}

// === MỤC 4: GÓI DỊCH VỤ & GIÁ (CHỌN QUA MENU ĐỔ XUỐNG + THẺ TỐI GIẢN) ===
function setPresetDropdown(selId, customId, val) {
  const sel = $(selId);
  const cust = $(customId);
  const str = String(val ?? "");
  const hasOpt = [...sel.options].some(o => o.value === str);
  if (hasOpt) {
    sel.value = str;
    cust.classList.add("hidden");
    cust.value = str;
  } else {
    sel.value = "CUSTOM";
    cust.classList.remove("hidden");
    cust.value = val || "";
  }
}

function getPresetValue(selId, customId, fallback) {
  const sel = $(selId);
  const cust = $(customId);
  const raw = sel.value === "CUSTOM" ? Number(cust.value) : Number(sel.value);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function autoPlanCodeFromName(name, tenantType) {
  const slug = String(name || "GOI")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 18) || "MOI";
  const prefix = tenantType === "INDIVIDUAL" ? "IND_" : "ORG_";
  let code = prefix + slug;
  let i = 2;
  while (state.plans.some(p => p.plan_code === code)) { code = prefix + slug + "_" + (i++); }
  return code;
}

function setPlanPriceMode(mode) {
  state.planPriceMode = mode;
  document.querySelectorAll("#plPriceModeCards .pm-card").forEach(b => b.classList.toggle("active", b.dataset.pmode === mode));
  $("plPriceWrap").classList.toggle("hidden", mode !== "FIXED");
  if (mode !== "FIXED") $("plPrice").value = 0;
  updatePlanLiveSummary();
}

function syncLimitsColsByType() {
  const isInd = $("plType").value === "INDIVIDUAL";
  $("plTeaCol").classList.toggle("hidden", isInd);
  $("plCampCol").classList.toggle("hidden", isInd);
  $("plLimitsGrid").className = isInd ? "grid2" : "grid4";
}

function renderPlanFeaturesByType(selectedKeys) {
  const grid = $("plFeaturesGrid");
  const tType = $("plType").value || "ORGANIZATION";
  const allowed = new Set(getAllowedKeysForTenantType(tType));
  const cur = Array.isArray(selectedKeys)
    ? selectedKeys.filter(k => allowed.has(k))
    : getCheckedFeatureKeys(grid, "pl").filter(k => allowed.has(k));
  grid.innerHTML = renderFeatureCheckboxesHtml("pl", cur, tType);
  bindGroupToggleButtons(grid, updatePlanLiveSummary);
  updatePlanLiveSummary();
}

function updatePlanLiveSummary() {
  const name = $("plName").value.trim() || "Gói chưa đặt tên";
  const tType = $("plType").value;
  const days = getPresetValue("plDaysPreset", "plDaysCustom", 30);
  const stu = getPresetValue("plStuPreset", "plStuCustom", 100);
  const checkedCount = getCheckedFeatureKeys($("plFeaturesGrid"), "pl").length;
  let priceStr = "Giá linh hoạt / Thỏa thuận";
  if (state.planPriceMode === "TRIAL") priceStr = "Miễn phí dùng thử";
  else if (state.planPriceMode === "FIXED") {
    const p = Number($("plPrice").value || 0);
    priceStr = p > 0 ? p.toLocaleString("vi-VN") + " đ/tháng" : "Giá linh hoạt";
  }
  $("plLiveSummary").innerHTML = `<b>${esc(name)}</b> (${esc(tenantTypeLabel(tType))}) • <b style="color:var(--pri)">${esc(priceStr)}</b> • ${days} ngày • ${stu.toLocaleString("vi-VN")} HS • Đang bật <b>${checkedCount} chức năng</b>`;
}

function populatePlanDropdown() {
  const orgs = state.plans.filter(p => p.tenant_type !== "INDIVIDUAL");
  const inds = state.plans.filter(p => p.tenant_type === "INDIVIDUAL");
  const opts = [];
  if (orgs.length) {
    opts.push(`<optgroup label="Tổ chức (Trường học / Trung tâm)">${orgs.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} — ${esc(formatPlanPriceText(p))}</option>`).join("")}</optgroup>`);
  }
  if (inds.length) {
    opts.push(`<optgroup label="Giáo viên cá nhân">${inds.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} — ${esc(formatPlanPriceText(p))}</option>`).join("")}</optgroup>`);
  }
  opts.push(`<option value="__NEW__">+ Tạo gói dịch vụ mới...</option>`);
  $("plSelect").innerHTML = opts.join("");
}

function renderPlanCardsStrip() {
  document.querySelectorAll("#planScopeTabs .seg-tab").forEach(b => b.classList.toggle("active", b.dataset.pscope === state.planScope));
  const list = state.plans.filter(p => state.planScope === "INDIVIDUAL" ? p.tenant_type === "INDIVIDUAL" : p.tenant_type !== "INDIVIDUAL");
  $("planCardsStrip").innerHTML = list.map(p => {
    const isSel = p.plan_code === state.activePlanCode;
    const fCount = Array.isArray(p.feature_keys_json) ? p.feature_keys_json.length : 0;
    return `
      <button type="button" class="plan-tile ${isSel ? "active" : ""}" data-act="selectPlanCard" data-id="${esc(p.plan_code)}">
        <div class="plan-tile-top">
          <span class="plan-tile-name">${esc(p.plan_name)}</span>
          <span class="pill ${p.is_trial ? "st-trial" : "st-active"}">${p.is_trial ? "Dùng thử" : "Chính thức"}</span>
        </div>
        <div class="plan-tile-price">${esc(formatPlanPriceText(p))}</div>
        <div class="plan-tile-meta">
          <span>${p.default_days} ngày</span>•
          <span>Tối đa ${Number(p.max_students || 0).toLocaleString("vi-VN")} HS</span>•
          <span>${fCount} chức năng</span>
        </div>
      </button>
    `;
  }).join("") || "<p style='color:var(--muted)'>Chưa có gói nào trong nhóm này.</p>";
}

function loadPlanIntoEditor(codeOrNew) {
  state.activePlanCode = codeOrNew;
  if ($("plSelect").value !== codeOrNew) $("plSelect").value = codeOrNew;

  if (codeOrNew === "__NEW__") {
    const tType = state.planScope || "ORGANIZATION";
    $("plModeBadge").textContent = "Đang tạo gói mới";
    $("plModeBadge").className = "pill st-trial";
    $("plCodeHint").textContent = "Mã gói sẽ tự động sinh khi lưu";
    $("plName").value = "";
    $("plType").value = tType;
    setPlanPriceMode("FLEXIBLE");
    $("plPrice").value = 0;
    syncLimitsColsByType();
    setPresetDropdown("plDaysPreset", "plDaysCustom", tType === "INDIVIDUAL" ? 30 : 365);
    setPresetDropdown("plStuPreset", "plStuCustom", tType === "INDIVIDUAL" ? 300 : 1500);
    setPresetDropdown("plTeaPreset", "plTeaCustom", 120);
    setPresetDropdown("plCampPreset", "plCampCustom", 2);
    $("plDesc").value = "";
    renderPlanFeaturesByType(tType === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD);
    renderPlanCardsStrip();
    return;
  }

  const plan = state.plans.find(p => p.plan_code === codeOrNew);
  if (!plan) return;
  state.planScope = plan.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
  $("plModeBadge").textContent = "Đang cấu hình gói";
  $("plModeBadge").className = "pill st-active";
  $("plCodeHint").textContent = "Mã tham chiếu: " + plan.plan_code;
  $("plName").value = plan.plan_name || "";
  $("plType").value = plan.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
  syncLimitsColsByType();
  if (plan.is_trial) setPlanPriceMode("TRIAL");
  else if (Number(plan.price_monthly_vnd || 0) > 0) setPlanPriceMode("FIXED");
  else setPlanPriceMode("FLEXIBLE");
  $("plPrice").value = plan.price_monthly_vnd ?? 0;
  setPresetDropdown("plDaysPreset", "plDaysCustom", plan.default_days ?? 30);
  setPresetDropdown("plStuPreset", "plStuCustom", plan.max_students ?? 100);
  setPresetDropdown("plTeaPreset", "plTeaCustom", plan.max_teachers ?? 120);
  setPresetDropdown("plCampPreset", "plCampCustom", plan.max_campuses ?? 2);
  $("plDesc").value = plan.description || "";
  renderPlanFeaturesByType(plan.feature_keys_json || []);
  renderPlanCardsStrip();
}

function renderPlans() {
  populatePlanDropdown();
  if (!state.activePlanCode || (state.activePlanCode !== "__NEW__" && !state.plans.some(p => p.plan_code === state.activePlanCode))) {
    const first = state.plans.find(p => state.planScope === "INDIVIDUAL" ? p.tenant_type === "INDIVIDUAL" : p.tenant_type !== "INDIVIDUAL") || state.plans[0];
    state.activePlanCode = first ? first.plan_code : "__NEW__";
  }
  loadPlanIntoEditor(state.activePlanCode);
}

function renderSettings() {
  const s = state.settings || {};
  $("stProviderName").value = s.provider_name || "";
  $("stContactPerson").value = s.contact_person || "";
  $("stHotline").value = s.hotline || "";
  $("stZalo").value = s.zalo_contact || "";
  $("stEmail").value = s.support_email || "";
  $("stHours").value = s.support_hours || "";
  $("stAddress").value = s.provider_address || "";
  $("stTax").value = s.tax_code || "";
  $("stBanner").value = s.broadcast_banner || "";
  $("stBankBin").value = s.bank_bin || "";
  $("stBankName").value = s.bank_name || "";
  $("stBankAcc").value = s.bank_account_no || "";
  $("stBankOwner").value = s.bank_account_name || "";
  $("stMemoTpl").value = s.transfer_memo_template || "";
  $("stInvoiceNote").value = s.invoice_note || "";
  $("stAutoTrialInd").checked = Boolean(s.auto_trial_individual);
  $("stTrialDaysOrg").value = s.default_trial_days_org ?? 14;
  $("stTrialStuOrg").value = s.default_trial_students_org ?? 50;
  $("stTrialDaysInd").value = s.default_trial_days_ind ?? 7;
  $("stTrialStuInd").value = s.default_trial_students_ind ?? 30;
  $("stGraceDays").value = s.default_grace_days ?? 5;
}

function syncCreateModalPlans() {
  const tType = $("ntType").value;
  const matched = state.plans.filter(p => p.tenant_type === tType || p.tenant_type === "ANY");
  const list = matched.length ? matched : state.plans;
  $("ntPlan").innerHTML = list.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} (Gợi ý ${p.default_days} ngày • ${p.max_students} HS)</option>`).join("");
  syncCreateModalDefaults();
}

function syncCreateModalDefaults() {
  const p = state.plans.find(x => x.plan_code === $("ntPlan").value);
  if (!p) return;
  $("ntStatus").value = p.is_trial ? "TRIAL" : "ACTIVE";
  $("ntDays").value = p.default_days;
  $("ntMaxStu").value = p.max_students;
}

async function openTenantConfigModal(schoolId) {
  const t = state.tenants.find(x => x.school_id === schoolId);
  if (!t) return;
  $("tcSchoolId").value = t.school_id;
  $("mdTcTitle").textContent = `Tùy chỉnh chức năng: ${t.school_name} (${tenantTypeLabel(t.tenant_type)})`;
  $("tcResetUid").value = "adm-" + t.school_id.slice(0, 8);
  $("tcResetOut").textContent = "";
  const grid = $("tcFeaturesGrid");
  grid.innerHTML = "<p style='color:var(--muted)'>Đang tải danh sách chức năng hiện hành...</p>";
  openModal("mdTenantConfig");
  try {
    const out = await api("GET", "/v1/platform/features/effective?school_id=" + encodeURIComponent(t.school_id));
    grid.innerHTML = renderFeatureCheckboxesHtml("tc", out.effective_features || [], t.tenant_type || "ORGANIZATION");
    bindGroupToggleButtons(grid);
  } catch {
    const p = state.plans.find(x => x.plan_code === t.plan_code);
    grid.innerHTML = renderFeatureCheckboxesHtml("tc", p ? p.feature_keys_json : [], t.tenant_type || "ORGANIZATION");
    bindGroupToggleButtons(grid);
  }
}

function renderVietQrPreview() {
  const bin = $("stBankBin").value.trim();
  const acc = $("stBankAcc").value.trim();
  const owner = $("stBankOwner").value.trim();
  if (!bin || !acc) {
    $("qrPreviewBox").innerHTML = "<div class='alert err'>Vui lòng nhập Mã ngân hàng và Số tài khoản trước khi tạo mã QR.</div>";
    return;
  }
  const amount = Math.max(0, Number($("qrCustomAmount").value || 0));
  const code = ($("qrCustomCode").value.trim() || "DONVI").toUpperCase();
  const memo = ($("stMemoTpl").value.trim() || "ES {SCHOOL_CODE} {ORDER_CODE}")
    .replace(/\{SCHOOL_CODE\}/g, code)
    .replace(/\{ORDER_CODE\}/g, "TT");
  const qs = new URLSearchParams();
  if (amount > 0) qs.set("amount", String(Math.round(amount)));
  qs.set("addInfo", memo);
  if (owner) qs.set("accountName", owner);
  const url = `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(acc)}-compact2.png?${qs.toString()}`;
  $("qrPreviewBox").innerHTML = `
    <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:#f8fafc;display:flex;gap:16px;flex-wrap:wrap;align-items:center">
      <img src="${url}" alt="Mã VietQR" style="max-width:210px;border:1px solid var(--bd);border-radius:10px;background:#fff" />
      <div style="font-size:13px;line-height:1.7">
        <div>Hình thức: <b>${amount > 0 ? "Điền sẵn " + amount.toLocaleString("vi-VN") + " đ" : "Mã QR mở (khách tự nhập số tiền thỏa thuận)"}</b></div>
        <div>Ngân hàng: <b>${esc($("stBankName").value || bin)}</b> • STK: <b>${esc(acc)}</b></div>
        <div>Chủ tài khoản: <b>${esc(owner || "-")}</b></div>
        <div>Nội dung chuyển khoản: <code>${esc(memo)}</code></div>
      </div>
    </div>`;
}

async function loginWithFirebase(useGoogle) {
  if (!FIREBASE_CONFIG) throw new Error("Chưa cấu hình kết nối đăng nhập.");
  setLoginStatus("Đang xác thực tài khoản quản trị...");
  const [{ initializeApp, getApps }, { getAuth, signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup }] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VER}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VER}/firebase-auth.js`)
  ]);
  const app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
  const auth = getAuth(app);
  const cred = useGoogle
    ? await signInWithPopup(auth, new GoogleAuthProvider())
    : await signInWithEmailAndPassword(auth, $("saFbEmail").value.trim(), $("saFbPw").value);
  const idToken = await cred.user.getIdToken(true);
  state.cloudUrl = readCloudUrl();
  const ex = await api("POST", "/v1/auth/exchange-firebase", { firebase_id_token: idToken }, false);
  state.token = ex.access_token;
  localStorage.setItem(JWT_KEY, state.token);
  await verifyAndLoadAll();
}

function initEvents() {
  document.querySelectorAll("#saLoginTabs .seg-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#saLoginTabs .seg-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      $("ltab-fb").classList.toggle("hidden", btn.dataset.ltab !== "fb");
      $("ltab-v90").classList.toggle("hidden", btn.dataset.ltab !== "v90");
    });
  });

  document.querySelectorAll("#saNav .nav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchSection(btn.dataset.sec));
  });

  document.querySelectorAll("#inboxSubtabs .subtab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#inboxSubtabs .subtab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      $("sub-leads").classList.toggle("hidden", btn.dataset.sub !== "leads");
      $("sub-orders").classList.toggle("hidden", btn.dataset.sub !== "orders");
    });
  });

  // Scope tabs & Dropdown cho Mục 4 (Gói dịch vụ)
  document.querySelectorAll("#planScopeTabs .seg-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      state.planScope = btn.dataset.pscope;
      const first = state.plans.find(p => state.planScope === "INDIVIDUAL" ? p.tenant_type === "INDIVIDUAL" : p.tenant_type !== "INDIVIDUAL");
      loadPlanIntoEditor(first ? first.plan_code : "__NEW__");
    });
  });

  $("plSelect").addEventListener("change", () => loadPlanIntoEditor($("plSelect").value));
  $("btnNewPlan").addEventListener("click", () => loadPlanIntoEditor("__NEW__"));

  document.querySelectorAll("#plPriceModeCards .pm-card").forEach(btn => {
    btn.addEventListener("click", () => setPlanPriceMode(btn.dataset.pmode));
  });

  $("plType").addEventListener("change", () => {
    syncLimitsColsByType();
    renderPlanFeaturesByType($("plType").value === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD);
  });

  [["plDaysPreset", "plDaysCustom"], ["plStuPreset", "plStuCustom"], ["plTeaPreset", "plTeaCustom"], ["plCampPreset", "plCampCustom"]].forEach(([sId, cId]) => {
    $(sId).addEventListener("change", () => {
      $(cId).classList.toggle("hidden", $(sId).value !== "CUSTOM");
      updatePlanLiveSummary();
    });
    $(cId).addEventListener("input", updatePlanLiveSummary);
  });
  $("plName").addEventListener("input", updatePlanLiveSummary);
  $("plPrice").addEventListener("input", updatePlanLiveSummary);

  $("btnPlPresetDefault").addEventListener("click", () => {
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", $("plType").value === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD);
    updatePlanLiveSummary();
  });
  $("btnPlPresetAll").addEventListener("click", () => {
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", getAllowedKeysForTenantType($("plType").value));
    updatePlanLiveSummary();
  });
  $("btnPlPresetClear").addEventListener("click", () => {
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", []);
    updatePlanLiveSummary();
  });

  $("btnSavePlan").addEventListener("click", async () => {
    try {
      const name = $("plName").value.trim();
      if (!name) { showToast("Vui lòng nhập tên gói hiển thị.", "err"); return; }
      const tType = $("plType").value;
      const isInd = tType === "INDIVIDUAL";
      const planCode = state.activePlanCode === "__NEW__" ? autoPlanCodeFromName(name, tType) : state.activePlanCode;
      const allowed = new Set(getAllowedKeysForTenantType(tType));
      const checkedKeys = getCheckedFeatureKeys($("plFeaturesGrid"), "pl").filter(k => allowed.has(k));

      await api("POST", "/v1/platform/saas/plans", {
        plan_code: planCode,
        plan_name: name,
        tenant_type: tType,
        is_trial: state.planPriceMode === "TRIAL",
        price_monthly_vnd: state.planPriceMode === "FIXED" ? Math.max(0, Number($("plPrice").value || 0)) : 0,
        default_days: getPresetValue("plDaysPreset", "plDaysCustom", isInd ? 30 : 365),
        max_students: getPresetValue("plStuPreset", "plStuCustom", isInd ? 300 : 1500),
        max_teachers: isInd ? 1 : getPresetValue("plTeaPreset", "plTeaCustom", 120),
        max_campuses: isInd ? 1 : getPresetValue("plCampPreset", "plCampCustom", 2),
        feature_keys_json: checkedKeys,
        description: $("plDesc").value.trim()
      });
      state.activePlanCode = planCode;
      state.planScope = tType;
      showToast(`Đã lưu cấu hình gói "${name}" thành công!`, "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  // Đóng modal + nút chọn nhanh
  document.body.addEventListener("click", (ev) => {
    const closeBtn = ev.target.closest("[data-close-modal]");
    if (closeBtn) closeModal(closeBtn.dataset.closeModal);
    const qDays = ev.target.closest("[data-quick-days]");
    if (qDays) $("extDays").value = qDays.dataset.quickDays;
    const qPrice = ev.target.closest("[data-quick-price]");
    if (qPrice) { $("plPrice").value = qPrice.dataset.quickPrice; updatePlanLiveSummary(); }
  });

  // Đăng nhập
  $("btnLoginFbEmail").addEventListener("click", () => loginWithFirebase(false).catch(e => setLoginStatus(translateError(e.message), "err")));
  $("btnLoginFbGoogle").addEventListener("click", () => loginWithFirebase(true).catch(e => setLoginStatus(translateError(e.message), "err")));
  $("btnLoginV90").addEventListener("click", async () => {
    try {
      state.cloudUrl = readCloudUrl();
      setLoginStatus("Đang đăng nhập tài khoản nội bộ...");
      const out = await api("POST", "/v1/auth/login", { identifier: $("saLoginId").value.trim(), password: $("saLoginPw").value }, false);
      state.token = out.access_token;
      localStorage.setItem(JWT_KEY, state.token);
      await verifyAndLoadAll();
    } catch (err) { setLoginStatus(translateError(err.message), "err"); }
  });
  $("btnUseJwt").addEventListener("click", () => {
    state.token = $("saManualJwt").value.trim();
    localStorage.setItem(JWT_KEY, state.token);
    verifyAndLoadAll();
  });

  $("btnSaRefresh").addEventListener("click", () => verifyAndLoadAll(false));
  $("btnSaLogout").addEventListener("click", () => {
    localStorage.removeItem(JWT_KEY);
    sessionStorage.removeItem("es_cloud_jwt");
    state.token = "";
    showLoggedOut("Bạn đã đăng xuất khỏi hệ thống.");
  });

  $("btnQuickNewTenant").addEventListener("click", () => {
    syncCreateModalPlans();
    $("ntName").value = "";
    $("ntCode").value = "";
    $("ntContactName").value = "";
    $("ntPhone").value = "";
    $("ntEmail").value = "";
    openModal("mdCreateTenant");
  });
  $("ntType").addEventListener("change", syncCreateModalPlans);
  $("ntPlan").addEventListener("change", syncCreateModalDefaults);

  $("btnCreateTenant").addEventListener("click", async () => {
    try {
      const out = await api("POST", "/v1/platform/saas/tenants", {
        tenant_type: $("ntType").value,
        plan_code: $("ntPlan").value,
        school_name: $("ntName").value.trim(),
        school_code: $("ntCode").value.trim() || undefined,
        subscription_status: $("ntStatus").value,
        days: Number($("ntDays").value),
        max_students: Number($("ntMaxStu").value),
        contact_name: $("ntContactName").value.trim(),
        contact_phone: $("ntPhone").value.trim(),
        contact_email: $("ntEmail").value.trim(),
        admin_email: $("ntEmail").value.trim()
      });
      closeModal("mdCreateTenant");
      showToast("Đã cấp mới đơn vị thành công!", "ok");
      await verifyAndLoadAll(true);
      if (out.handover_slip) {
        $("handoverSlip").textContent = out.handover_slip;
        openModal("mdSlip");
      }
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnTcApplyPlan").addEventListener("click", () => {
    const t = state.tenants.find(x => x.school_id === $("tcSchoolId").value);
    const p = t ? state.plans.find(x => x.plan_code === t.plan_code) : null;
    const def = t && t.tenant_type === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD;
    setCheckedFeatureKeys($("tcFeaturesGrid"), "tc", p ? p.feature_keys_json : def);
  });
  $("btnTcAll").addEventListener("click", () => {
    const t = state.tenants.find(x => x.school_id === $("tcSchoolId").value);
    setCheckedFeatureKeys($("tcFeaturesGrid"), "tc", getAllowedKeysForTenantType(t ? t.tenant_type : "ORGANIZATION"));
  });
  $("btnTcNone").addEventListener("click", () => setCheckedFeatureKeys($("tcFeaturesGrid"), "tc", []));

  $("btnSaveTenantFeatures").addEventListener("click", async () => {
    const t = state.tenants.find(x => x.school_id === $("tcSchoolId").value);
    if (!t) return;
    const checked = new Set(getCheckedFeatureKeys($("tcFeaturesGrid"), "tc"));
    const allowed = new Set(getAllowedKeysForTenantType(t.tenant_type || "ORGANIZATION"));
    try {
      for (const f of ALL_FEATURES) {
        await api("PUT", "/v1/platform/feature-flags", {
          scope_level: "SCHOOL",
          scope_id: t.school_id,
          school_id: t.school_id,
          feature_key: f.key,
          enabled: allowed.has(f.key) && checked.has(f.key)
        });
      }
      closeModal("mdTenantConfig");
      showToast(`Đã lưu ${checked.size} chức năng riêng cho "${t.school_name}".`, "ok");
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnIssueReset").addEventListener("click", async () => {
    try {
      const out = await api("POST", "/v1/auth/admin/issue-reset-code", { target_uid: $("tcResetUid").value.trim() });
      $("tcResetOut").textContent = "Mã đặt lại mật khẩu 1 lần (hiệu lực 30 phút): " + (out.reset_code || out.code || "");
      showToast("Đã cấp mã đặt lại mật khẩu.", "ok");
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnConfirmExtend").addEventListener("click", async () => {
    try {
      const sid = $("extSchoolId").value;
      const days = Number($("extDays").value);
      const reason = $("extReason").value.trim() || `Gia hạn thêm ${days} ngày`;
      await api("POST", `/v1/platform/saas/tenants/${encodeURIComponent(sid)}/extend`, { add_days: days, reason });
      closeModal("mdExtend");
      showToast(`Đã cộng thêm ${days} ngày sử dụng.`, "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnConfirmApproveLead").addEventListener("click", async () => {
    try {
      const lid = $("appLeadId").value;
      const out = await api("POST", `/v1/platform/saas/leads/${encodeURIComponent(lid)}/approve`, {
        subscription_status: $("appLeadStatus").value,
        plan_code: $("appLeadPlan").value,
        days: Number($("appLeadDays").value),
        max_students: Number($("appLeadStu").value),
        review_note: $("appLeadNote").value.trim()
      });
      closeModal("mdApproveLead");
      showToast("Đã duyệt yêu cầu và mở tài khoản thành công!", "ok");
      await verifyAndLoadAll(true);
      if (out.handover_slip) {
        $("handoverSlip").textContent = out.handover_slip;
        openModal("mdSlip");
      }
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnSubmitConfirmOrder").addEventListener("click", async () => {
    try {
      const oid = $("confOrderId").value;
      await api("POST", `/v1/platform/saas/orders/${encodeURIComponent(oid)}/confirm`, {
        bank_tx_ref: $("confBankRef").value.trim(),
        note: $("confOrderNote").value.trim()
      });
      closeModal("mdConfirmOrder");
      showToast("Đã xác nhận thu tiền và tự động cộng ngày cho đơn vị!", "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnCopySlip").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("handoverSlip").textContent);
    showToast("Đã sao chép phiếu bàn giao để gửi Zalo.", "ok");
  });

  ["fltTenantType", "fltTenantStatus", "fltTenantSearch"].forEach(id => {
    $(id).addEventListener("input", renderTenants);
    $(id).addEventListener("change", renderTenants);
  });

  $("btnSaveSettings").addEventListener("click", async () => {
    try {
      await api("PUT", "/v1/platform/saas/settings", {
        provider_name: $("stProviderName").value.trim(),
        contact_person: $("stContactPerson").value.trim(),
        hotline: $("stHotline").value.trim(),
        zalo_contact: $("stZalo").value.trim(),
        support_email: $("stEmail").value.trim(),
        support_hours: $("stHours").value.trim(),
        provider_address: $("stAddress").value.trim(),
        tax_code: $("stTax").value.trim(),
        broadcast_banner: $("stBanner").value.trim(),
        bank_bin: $("stBankBin").value.trim(),
        bank_name: $("stBankName").value.trim(),
        bank_account_no: $("stBankAcc").value.trim(),
        bank_account_name: $("stBankOwner").value.trim(),
        transfer_memo_template: $("stMemoTpl").value.trim(),
        invoice_note: $("stInvoiceNote").value.trim(),
        auto_trial_individual: $("stAutoTrialInd").checked,
        default_trial_days_org: Number($("stTrialDaysOrg").value),
        default_trial_students_org: Number($("stTrialStuOrg").value),
        default_trial_days_ind: Number($("stTrialDaysInd").value),
        default_trial_students_ind: Number($("stTrialStuInd").value),
        default_grace_days: Number($("stGraceDays").value)
      });
      showToast("Đã lưu cấu hình liên hệ & ngân hàng!", "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });
  $("btnPreviewQr").addEventListener("click", renderVietQrPreview);

  document.body.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    try {
      if (act === "selectPlanCard") {
        loadPlanIntoEditor(id);
      } else if (act === "openExtend") {
        const t = state.tenants.find(x => x.school_id === id);
        if (!t) return;
        $("extSchoolId").value = t.school_id;
        $("mdExtTitle").textContent = `Gia hạn cho: ${t.school_name}`;
        $("extDays").value = 30;
        $("extReason").value = "Gia hạn thời gian sử dụng";
        openModal("mdExtend");
      } else if (act === "openTenantCfg") {
        await openTenantConfigModal(id);
      } else if (act === "lock" || act === "unlock") {
        const t = state.tenants.find(x => x.school_id === id);
        const msg = act === "lock"
          ? `Xác nhận tạm khóa đơn vị "${t?.school_name || ""}"?`
          : `Xác nhận mở khóa hoạt động cho "${t?.school_name || ""}"?`;
        if (!confirm(msg)) return;
        await api("POST", `/v1/platform/saas/tenants/${encodeURIComponent(id)}/status`, {
          status: act === "lock" ? "SUSPENDED" : "ACTIVE",
          reason: act === "lock" ? "Tạm khóa theo quyết định quản trị" : "Mở khóa hoạt động trở lại"
        });
        showToast(act === "lock" ? "Đã tạm khóa đơn vị." : "Đã mở khóa đơn vị.", "ok");
        await verifyAndLoadAll(true);
      } else if (act === "openApproveLead") {
        const l = state.leads.find(x => x.lead_id === id);
        if (!l) return;
        $("appLeadId").value = l.lead_id;
        $("mdLeadTitle").textContent = `Duyệt đăng ký: ${l.org_name}`;
        const warn = $("appLeadWarn");
        if (l.duplicate_risk_flag) {
          warn.textContent = "Cảnh báo trùng dùng thử: " + l.duplicate_reason;
          warn.classList.remove("hidden");
        } else {
          warn.classList.add("hidden");
        }
        const matched = state.plans.filter(p => p.tenant_type === l.tenant_type || p.tenant_type === "ANY");
        $("appLeadPlan").innerHTML = (matched.length ? matched : state.plans).map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)}</option>`).join("");
        $("appLeadDays").value = l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_days_ind || 7) : (state.settings?.default_trial_days_org || 14);
        $("appLeadStu").value = l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_students_ind || 30) : (state.settings?.default_trial_students_org || 50);
        openModal("mdApproveLead");
      } else if (act === "rejectLead") {
        if (!confirm("Xác nhận từ chối yêu cầu đăng ký này?")) return;
        await api("POST", `/v1/platform/saas/leads/${encodeURIComponent(id)}/reject`, { reason: "Từ chối do không đủ điều kiện hoặc đã dùng thử trước đây" });
        showToast("Đã từ chối yêu cầu đăng ký.", "ok");
        await verifyAndLoadAll(true);
      } else if (act === "openConfirmOrder") {
        const o = state.orders.find(x => x.order_id === id);
        if (!o) return;
        $("confOrderId").value = o.order_id;
        $("confOrderInfo").innerHTML = `Đơn <b>${esc(o.order_code)}</b> — <b>${esc(o.school_name)}</b><br/>Số tiền: <b>${fmtVnd(o.amount_vnd)}</b> • Cộng thêm: <b>+${o.add_days} ngày</b>`;
        $("confBankRef").value = "";
        $("confOrderNote").value = "";
        openModal("mdConfirmOrder");
      } else if (act === "rejectOrder") {
        if (!confirm("Xác nhận từ chối đơn gia hạn này?")) return;
        await api("POST", `/v1/platform/saas/orders/${encodeURIComponent(id)}/reject`, { reason: "Chưa đối soát được giao dịch chuyển khoản" });
        showToast("Đã từ chối đơn gia hạn.", "ok");
        await verifyAndLoadAll(true);
      }
    } catch (err) { showToast(translateError(err.message), "err"); }
  });
}

function boot() {
  $("saCloudUrl").value = readCloudUrl();
  state.cloudUrl = readCloudUrl();
  state.token = localStorage.getItem(JWT_KEY) || sessionStorage.getItem("es_cloud_jwt") || "";
  initEvents();
  if (state.token) verifyAndLoadAll(false);
  else showLoggedOut("");
}

boot();