// EduShield v9.0 — Bộ điều khiển Cổng Quản trị Hệ thống (Tách sạch Mục 4 & Mục 5, Mẫu chuyển khoản thân thiện)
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
const SA_JWT_KEY = "edushield_sa_jwt";
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const $ = (id) => document.getElementById(id);

const SECTION_META = {
  overview: { title: "Tổng quan hệ thống", hint: "Theo dõi số lượng đơn vị, cảnh báo sắp hết hạn và nhật ký thao tác gần nhất." },
  tenants: { title: "Quản lý Đơn vị", hint: "Cấp mới, gia hạn, tạm khóa hoặc tùy chỉnh chức năng riêng cho từng đơn vị." },
  inbox: { title: "Yêu cầu & Đối soát", hint: "Duyệt yêu cầu đăng ký mới và xác nhận đơn gia hạn chuyển khoản." },
  plans: { title: "Gói dịch vụ & Chính sách", hint: "Cấu hình gói cho Tổ chức / Cá nhân và quy tắc dùng thử, ân hạn." },
  settings: { title: "Liên hệ & Ngân hàng", hint: "Thông tin đầu mối hỗ trợ công khai và tài khoản ngân hàng nhận chuyển khoản." }
};

const MEMO_TEMPLATES = {
  ES_STD: "ES {SCHOOL_CODE} {ORDER_CODE}",
  GIAHAN_STD: "GIA HAN ES {SCHOOL_CODE} {ORDER_CODE}",
  TT_STD: "THANH TOAN {SCHOOL_CODE} {ORDER_CODE}",
  ORDER_ONLY: "ES {ORDER_CODE}"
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
  activePlanCode: ""
};

let toastTimer = null;
function showToast(msg, kind = "") {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast show" + (kind ? " " + kind : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4000);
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

function toAsciiUpper(s) {
  return String(s || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d")
    .toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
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
  if (!silent) setLoginStatus("Đang xác thực tài khoản quản trị...");
  try {
    const meOut = await api("GET", "/v1/auth/me");
    const u = meOut.user || meOut.claims || meOut;
    const hasSaScope = Array.isArray(u.scopes) && u.scopes.some(s => s === "super_admin" || s === "platform:manage" || (s && (s.type === "super_admin" || s.type === "platform:manage")));
    const isSa = Boolean(u.is_super_admin === true || u.role === "super_admin" || (u.roles && u.roles.super_admin === true) || hasSaScope);
    if (!isSa) {
      sessionStorage.removeItem(SA_JWT_KEY);
      state.token = "";
      showLoggedOut(`Tài khoản ${u.email || u.uid || ""} chưa được cấp quyền Quản trị Hệ thống.`, true);
      return;
    }
    state.me = u;
    showLoggedIn();
    resetIdleTimer();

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
    renderPlansForCurrentScope();
    renderPolicyBlock();
    renderSettings();
    if (!silent) showToast("Đã cập nhật dữ liệu mới nhất.", "ok");
  } catch (err) {
    const msg = translateError(err.message);
    if (/401|403|UNAUTHORIZED|SUPER_ADMIN/i.test(err.message)) {
      sessionStorage.removeItem(SA_JWT_KEY);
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
    ["Tổng đơn vị", o.total_tenants || 0, ""],
    ["Đang hoạt động", o.active_tenants || 0, "ok"],
    ["Đang dùng thử", o.trial_tenants || 0, ""],
    ["Sắp hết hạn (≤ 15 ngày)", o.expiring_soon_15d || 0, o.expiring_soon_15d > 0 ? "warn" : ""],
    ["Yêu cầu & Đơn chờ duyệt", (o.pending_leads || 0) + (o.pending_orders || 0), (o.pending_leads || 0) + (o.pending_orders || 0) > 0 ? "err" : "ok"]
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
          <small style="color:var(--muted)">Mã: ${esc(t.school_code)}${t.contact_phone ? " • SĐT: " + esc(t.contact_phone) : ""}</small>
        </td>
        <td>
          <div>${esc(tenantTypeLabel(t.tenant_type))}</div>
          <small style="color:var(--muted)">${esc(plan ? plan.plan_name : t.plan_code)}</small>
        </td>
        <td>
          <span class="pill ${st.cls}">${esc(st.label)}</span><br/>
          <small>Đến ${fmtDate(t.expires_at)} (còn <b>${t.days_left}</b> ngày)</small>
        </td>
        <td>
          <div><b>${t.max_students || 0}</b> HS</div>
          ${t.tenant_type === "INDIVIDUAL" ? "" : `<small style="color:var(--muted)">${t.max_teachers || 0} GV • ${t.max_campuses || 1} cơ sở</small>`}
        </td>
        <td>
          <div class="row">
            <button type="button" class="btn btn-sm btn-ok" data-act="openExtend" data-id="${esc(t.school_id)}">Gia hạn</button>
            <button type="button" class="btn btn-sm btn-outline" data-act="openTenantCfg" data-id="${esc(t.school_id)}">Chức năng</button>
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
          <small style="color:var(--muted)">${esc(tenantTypeLabel(l.tenant_type))} • ${l.expected_students} HS • ${esc(plan ? plan.plan_name : l.desired_plan_code)}</small>
          ${l.note ? `<div style="font-size:12px;color:#334155;margin-top:2px">${esc(l.note)}</div>` : ""}
        </td>
        <td>
          <div><b>${esc(l.contact_name)}</b></div>
          <small>${esc(l.contact_phone)} • ${esc(l.contact_email)}</small>
        </td>
        <td>
          ${l.duplicate_risk_flag
            ? `<span class="pill st-expired">Trùng dùng thử</span><div style="font-size:12px;color:#991b1b;margin-top:2px">${esc(l.duplicate_reason)}</div>`
            : `<span class="pill st-active">Chưa dùng thử</span>`}
        </td>
        <td><span class="pill ${st.cls}">${esc(st.label)}</span><br/><small style="color:var(--muted)">${fmtDate(l.created_at)}</small></td>
        <td>
          ${l.status === "NEW" || l.status === "CONTACTED"
            ? `<div class="row">
                 <button type="button" class="btn btn-sm btn-ok" data-act="openApproveLead" data-id="${esc(l.lead_id)}">Duyệt</button>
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
        <td>${esc(plan ? plan.plan_name : o.plan_code)}<br/><small>+${o.add_days} ngày</small></td>
        <td>
          <b>${fmtVnd(o.amount_vnd)}</b><br/>
          <small>ND: <code>${esc(o.transfer_memo)}</code></small>
        </td>
        <td><span class="pill ${st.cls}">${esc(st.label)}</span></td>
        <td>
          ${o.status === "PENDING_PAYMENT"
            ? `<div class="row">
                 <button type="button" class="btn btn-sm btn-ok" data-act="openConfirmOrder" data-id="${esc(o.order_id)}">Xác nhận</button>
                 <button type="button" class="btn btn-sm btn-err" data-act="rejectOrder" data-id="${esc(o.order_id)}">Từ chối</button>
               </div>`
            : `<small style="color:var(--muted)">${fmtDate(o.confirmed_at)}</small>`}
        </td>
      </tr>`;
  }).join("") || "<tr><td colspan='5' style='text-align:center;color:var(--muted);padding:24px'>Chưa có đơn gia hạn nào.</td></tr>";
}

// === MỤC 4: GÓI DỊCH VỤ & CHÍNH SÁCH ===
function getScopedPlans(scope) {
  return state.plans.filter(p => scope === "INDIVIDUAL" ? p.tenant_type === "INDIVIDUAL" : p.tenant_type !== "INDIVIDUAL");
}

function setPresetDropdown(selId, customId, val) {
  const sel = $(selId);
  const cust = $(customId);
  const str = String(val ?? "");
  if ([...sel.options].some(o => o.value === str)) {
    sel.value = str;
    cust.classList.add("hidden");
    cust.value = str;
  } else {
    sel.value = "CUSTOM";
    cust.classList.remove("hidden");
    cust.value = val ?? "";
  }
}

function getPresetValue(selId, customId, fallback, allowZero = false) {
  const sel = $(selId);
  const cust = $(customId);
  const raw = sel.value === "CUSTOM" ? Number(cust.value) : Number(sel.value);
  if (!Number.isFinite(raw)) return fallback;
  if (allowZero ? raw >= 0 : raw > 0) return raw;
  return fallback;
}

function autoPlanCodeFromName(name, scope) {
  const slug = String(name || "GOI")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d")
    .toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 18) || "MOI";
  const prefix = scope === "INDIVIDUAL" ? "IND_" : "ORG_";
  let code = prefix + slug;
  let i = 2;
  while (state.plans.some(p => p.plan_code === code)) { code = prefix + slug + "_" + (i++); }
  return code;
}

function syncKindAndFeeUi() {
  const isTrial = $("plKind").value === "TRIAL";
  $("plFeeModeCol").classList.toggle("hidden", isTrial);
  $("plInfoGrid").className = isTrial ? "grid2" : "grid3";
  const showPrice = !isTrial && $("plFeeMode").value === "REFERENCE";
  $("plPriceInputRow").classList.toggle("hidden", !showPrice);
  if (!showPrice) $("plPrice").value = 0;
  updatePlanLiveSummary();
}

function updatePlanLiveSummary() {
  const scope = state.planScope;
  const name = $("plName").value.trim() || "Gói mới";
  const days = getPresetValue("plDaysPreset", "plDaysCustom", 30);
  const stu = getPresetValue("plStuPreset", "plStuCustom", 100);
  const checkedCount = getCheckedFeatureKeys($("plFeaturesGrid"), "pl").length;
  const isTrial = $("plKind").value === "TRIAL";
  let feeTxt = "Thỏa thuận linh hoạt";
  if (isTrial) feeTxt = "Miễn phí dùng thử";
  else if ($("plFeeMode").value === "REFERENCE") {
    const p = Number($("plPrice").value || 0);
    feeTxt = p > 0 ? p.toLocaleString("vi-VN") + " đ/tháng (tham khảo)" : "Thỏa thuận linh hoạt";
  }
  $("plLiveSummary").innerHTML = `<b>${esc(name)}</b> • ${esc(tenantTypeLabel(scope))} • <b style="color:var(--pri)">${esc(feeTxt)}</b> • ${days} ngày • ${stu.toLocaleString("vi-VN")} HS • <b>${checkedCount} chức năng</b>`;
}

function renderPlansForCurrentScope() {
  const scope = state.planScope;
  const isInd = scope === "INDIVIDUAL";

  document.querySelectorAll("#planScopeTabs .seg-tab").forEach(b => b.classList.toggle("active", b.dataset.pscope === scope));
  $("plSelectLabel").textContent = isInd ? "Chọn gói Giáo viên cá nhân:" : "Chọn gói Tổ chức:";
  $("plFeatTitle").textContent = isInd ? "Chức năng dành cho Giáo viên cá nhân" : "Chức năng dành cho Tổ chức";
  $("plTeaCol").classList.toggle("hidden", isInd);
  $("plCampCol").classList.toggle("hidden", isInd);
  $("plLimitsGrid").className = isInd ? "grid2" : "grid4";

  const scopedPlans = getScopedPlans(scope);
  const opts = scopedPlans.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} (${p.is_trial ? "Dùng thử" : "Chính thức"})</option>`);
  opts.push(`<option value="__NEW__">+ Tạo gói mới cho ${isInd ? "Giáo viên cá nhân" : "Tổ chức"}...</option>`);
  $("plSelect").innerHTML = opts.join("");

  if (state.activePlanCode !== "__NEW__" && !scopedPlans.some(p => p.plan_code === state.activePlanCode)) {
    state.activePlanCode = scopedPlans[0] ? scopedPlans[0].plan_code : "__NEW__";
  }
  loadPlanIntoEditor(state.activePlanCode);
}

function loadPlanIntoEditor(codeOrNew) {
  const scope = state.planScope;
  const isInd = scope === "INDIVIDUAL";
  state.activePlanCode = codeOrNew;
  if ($("plSelect").value !== codeOrNew) $("plSelect").value = codeOrNew;

  if (codeOrNew === "__NEW__") {
    $("plModeBadge").textContent = isInd ? "Tạo gói Cá nhân mới" : "Tạo gói Tổ chức mới";
    $("plModeBadge").className = "pill st-trial";
    $("plName").value = "";
    $("plKind").value = "PAID";
    $("plFeeMode").value = "FLEXIBLE";
    $("plPrice").value = 0;
    setPresetDropdown("plDaysPreset", "plDaysCustom", isInd ? 30 : 365);
    setPresetDropdown("plStuPreset", "plStuCustom", isInd ? 300 : 1500);
    setPresetDropdown("plTeaPreset", "plTeaCustom", 120);
    setPresetDropdown("plCampPreset", "plCampCustom", 2);
    $("plDesc").value = "";
    const defKeys = isInd ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD;
    $("plFeaturesGrid").innerHTML = renderFeatureCheckboxesHtml("pl", defKeys, scope);
    bindGroupToggleButtons($("plFeaturesGrid"), updatePlanLiveSummary);
    syncKindAndFeeUi();
    return;
  }

  const plan = getScopedPlans(scope).find(p => p.plan_code === codeOrNew);
  if (!plan) return;
  $("plModeBadge").textContent = isInd ? "Gói Cá nhân" : "Gói Tổ chức";
  $("plModeBadge").className = "pill st-active";
  $("plName").value = plan.plan_name || "";
  $("plKind").value = plan.is_trial ? "TRIAL" : "PAID";
  const hasRefPrice = !plan.is_trial && Number(plan.price_monthly_vnd || 0) > 0;
  $("plFeeMode").value = hasRefPrice ? "REFERENCE" : "FLEXIBLE";
  $("plPrice").value = hasRefPrice ? Number(plan.price_monthly_vnd) : 0;
  setPresetDropdown("plDaysPreset", "plDaysCustom", plan.default_days ?? (isInd ? 30 : 365));
  setPresetDropdown("plStuPreset", "plStuCustom", plan.max_students ?? (isInd ? 300 : 1500));
  setPresetDropdown("plTeaPreset", "plTeaCustom", plan.max_teachers ?? 120);
  setPresetDropdown("plCampPreset", "plCampCustom", plan.max_campuses ?? 2);
  $("plDesc").value = plan.description || "";
  const allowed = new Set(getAllowedKeysForTenantType(scope));
  const cleanKeys = (plan.feature_keys_json || []).filter(k => allowed.has(k));
  $("plFeaturesGrid").innerHTML = renderFeatureCheckboxesHtml("pl", cleanKeys, scope);
  bindGroupToggleButtons($("plFeaturesGrid"), updatePlanLiveSummary);
  syncKindAndFeeUi();
}

function renderPolicyBlock() {
  const s = state.settings || {};
  $("polAutoTrialInd").checked = Boolean(s.auto_trial_individual);
  setPresetDropdown("polGracePreset", "polGraceCustom", s.default_grace_days ?? 5);
}

// === MỤC 5: LIÊN HỆ & NGÂN HÀNG (CHỌN NGÂN HÀNG + MẪU NỘI DUNG CK THÂN THIỆN) ===
function getCurrentBankPair() {
  const sel = $("stBankSelect").value;
  if (sel === "OTHER") {
    return { bin: $("stBankBin").value.trim().toUpperCase(), name: $("stBankName").value.trim() };
  }
  const [bin, name] = sel.split("|");
  return { bin: bin.trim(), name: name.trim() };
}

function setBankDropdownFromSettings(bin, name) {
  const normBin = String(bin || "").trim().toUpperCase();
  const sel = $("stBankSelect");
  const match = [...sel.options].find(o => o.value !== "OTHER" && o.value.split("|")[0].toUpperCase() === normBin);
  if (match) {
    sel.value = match.value;
    $("stBankCustomWrap").classList.add("hidden");
    $("stBankBin").value = match.value.split("|")[0];
    $("stBankName").value = match.value.split("|")[1];
  } else if (!normBin) {
    sel.value = "MB|Ngân hàng Quân đội (MB Bank)";
    $("stBankCustomWrap").classList.add("hidden");
  } else {
    sel.value = "OTHER";
    $("stBankCustomWrap").classList.remove("hidden");
    $("stBankBin").value = bin || "";
    $("stBankName").value = name || "";
  }
}

function getSelectedMemoTemplate() {
  const preset = $("stMemoPreset").value;
  if (preset === "CUSTOM_PREFIX") {
    const pfx = toAsciiUpper($("stMemoPrefix").value) || "EDUSHIELD";
    return `${pfx} {SCHOOL_CODE} {ORDER_CODE}`;
  }
  return MEMO_TEMPLATES[preset] || MEMO_TEMPLATES.ES_STD;
}

function setMemoPresetFromTemplate(tpl) {
  const norm = String(tpl || "").trim().replace(/\s+/g, " ");
  const foundKey = Object.keys(MEMO_TEMPLATES).find(k => MEMO_TEMPLATES[k] === norm);
  if (foundKey) {
    $("stMemoPreset").value = foundKey;
    $("stMemoPrefixWrap").classList.add("hidden");
  } else if (norm) {
    $("stMemoPreset").value = "CUSTOM_PREFIX";
    $("stMemoPrefixWrap").classList.remove("hidden");
    const pfx = norm.replace(/\{SCHOOL_CODE\}/g, "").replace(/\{ORDER_CODE\}/g, "").trim();
    $("stMemoPrefix").value = pfx || "EDUSHIELD";
  } else {
    $("stMemoPreset").value = "ES_STD";
    $("stMemoPrefixWrap").classList.add("hidden");
  }
  updateMemoLivePreview();
}

function updateMemoLivePreview() {
  const tpl = getSelectedMemoTemplate();
  const exOrg = tpl.replace(/\{SCHOOL_CODE\}/g, "THCSLELOI").replace(/\{ORDER_CODE\}/g, "DH261201");
  const exInd = tpl.replace(/\{SCHOOL_CODE\}/g, "GVNGUYENA").replace(/\{ORDER_CODE\}/g, "DH261202");
  $("stMemoPreview").innerHTML = `
    <div><b>Ví dụ nội dung chuyển khoản thực tế khách sẽ thấy:</b></div>
    <div>• Trường học: <code>${esc(exOrg)}</code></div>
    <div>• Giáo viên cá nhân: <code>${esc(exInd)}</code></div>
    <div style="color:var(--muted);font-size:11.5px;margin-top:3px">Hệ thống tự điền Mã đơn vị &amp; Mã đơn không dấu để ứng dụng ngân hàng không bị cắt chữ khi đối soát.</div>
  `;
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
  setBankDropdownFromSettings(s.bank_bin, s.bank_name);
  $("stBankAcc").value = s.bank_account_no || "";
  $("stBankOwner").value = s.bank_account_name || "";
  setMemoPresetFromTemplate(s.transfer_memo_template);
  $("stInvoiceNote").value = s.invoice_note || "";
}

function renderAccountQrCheck() {
  const { bin, name } = getCurrentBankPair();
  const acc = $("stBankAcc").value.trim().replace(/[^A-Za-z0-9]/g, "");
  const owner = $("stBankOwner").value.trim();
  if (!bin || !acc) {
    $("qrPreviewBox").innerHTML = "<div class='alert err'>Vui lòng chọn Ngân hàng và nhập Số tài khoản trước khi kiểm tra ảnh QR.</div>";
    return;
  }
  const sampleMemo = getSelectedMemoTemplate().replace(/\{SCHOOL_CODE\}/g, "THCSLELOI").replace(/\{ORDER_CODE\}/g, "DH261201");
  const qs = new URLSearchParams();
  qs.set("addInfo", sampleMemo);
  if (owner) qs.set("accountName", owner);
  const url = `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(acc)}-compact2.png?${qs.toString()}`;
  $("qrPreviewBox").innerHTML = `
    <div style="border:1px solid var(--line);border-radius:12px;padding:14px;background:#f8fafc;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <img src="${url}" alt="Ảnh QR tài khoản" style="max-width:190px;border:1px solid var(--bd);border-radius:10px;background:#fff" />
      <div style="font-size:13px;line-height:1.7">
        <div><b>Ảnh kiểm tra tài khoản thụ hưởng</b></div>
        <div>Ngân hàng: <b>${esc(name || bin)}</b></div>
        <div>Số tài khoản: <b>${esc(acc)}</b></div>
        <div>Chủ tài khoản: <b>${esc(owner || "-")}</b></div>
        <div>Nội dung mẫu: <code>${esc(sampleMemo)}</code></div>
      </div>
    </div>`;
}

function syncCreateModalPlans() {
  const tType = $("ntType").value;
  const list = getScopedPlans(tType);
  $("ntPlan").innerHTML = (list.length ? list : state.plans)
    .map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} (${p.is_trial ? "Dùng thử" : "Chính thức"})</option>`).join("");
  syncCreateModalDefaults();
}

function syncCreateModalDefaults() {
  const p = state.plans.find(x => x.plan_code === $("ntPlan").value);
  if (!p) return;
  $("ntStatus").value = p.is_trial ? "TRIAL" : "ACTIVE";
  $("ntDays").value = p.default_days;
  $("ntMaxStu").value = p.max_students;
}

const CORE_TO_SAAS_FEATURE = {
  QBANK_3TIER: "QUESTION_BANK_3TIER",
  MATRIX_BUILDER: "MATRIX_SPEC_BUILDER",
  EXAM_ONLINE_CLIENT: "FAST_TEST_MODE",
  ESSAY_PAPER_QR: "A4_QR_ESSAY_GRADING",
  AI_ESSAY_GRADING: "AI_GRADING_ASSIST",
  INTER_LEVEL_SCHOOL: "STUDENT_BANK_ROLLOVER",
  EXAM_FORMAL_COUNCIL: "ADAPTIVE_DUTY_GUARD",
  STRICT_BLIND_VAULT: "BLIND_EXAM_VAULT",
  INTEROP_REGRADE: "REGRADE_WORKFLOW",
  MULTI_CAMPUS: "MULTI_CAMPUS_INTERLEVEL"
};

function extractEnabledSaasKeys(effOut) {
  if (!effOut || typeof effOut !== "object") return [];
  const raw = [];
  if (Array.isArray(effOut.effective_features)) {
    for (const k of effOut.effective_features) raw.push(String(k));
  } else if (Array.isArray(effOut.features)) {
    for (const it of effOut.features) { if (it && it.enabled) raw.push(String(it.key || it.feature_key)); }
  } else if (effOut.features && typeof effOut.features === "object") {
    for (const [k, v] of Object.entries(effOut.features)) {
      if (v === true || (v && v.enabled === true)) raw.push(k);
    }
  }
  return [...new Set(raw.map(k => CORE_TO_SAAS_FEATURE[k] || k))];
}

async function openTenantConfigModal(schoolId) {
  const t = state.tenants.find(x => x.school_id === schoolId);
  if (!t) return;
  $("tcSchoolId").value = t.school_id;
  $("mdTcTitle").textContent = `Chức năng riêng: ${t.school_name} (${tenantTypeLabel(t.tenant_type)})`;
  $("tcResetUid").value = "adm-" + t.school_id.slice(0, 8);
  $("tcResetOut").textContent = "";
  const grid = $("tcFeaturesGrid");
  grid.innerHTML = "<p style='color:var(--muted)'>Đang tải...</p>";
  openModal("mdTenantConfig");
  try {
    const out = await api("GET", "/v1/platform/features/effective?school_id=" + encodeURIComponent(t.school_id));
    grid.innerHTML = renderFeatureCheckboxesHtml("tc", extractEnabledSaasKeys(out), t.tenant_type || "ORGANIZATION");
    bindGroupToggleButtons(grid);
  } catch {
    const p = state.plans.find(x => x.plan_code === t.plan_code);
    grid.innerHTML = renderFeatureCheckboxesHtml("tc", p ? p.feature_keys_json : [], t.tenant_type || "ORGANIZATION");
    bindGroupToggleButtons(grid);
  }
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
  sessionStorage.setItem(SA_JWT_KEY, state.token);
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

  document.querySelectorAll("#inboxSubtabs .seg-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#inboxSubtabs .seg-tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      $("sub-leads").classList.toggle("hidden", btn.dataset.sub !== "leads");
      $("sub-orders").classList.toggle("hidden", btn.dataset.sub !== "orders");
    });
  });

  // Mục 4: Gói dịch vụ & Chính sách
  document.querySelectorAll("#planScopeTabs .seg-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      state.planScope = btn.dataset.pscope;
      state.activePlanCode = "";
      renderPlansForCurrentScope();
    });
  });

  $("plSelect").addEventListener("change", () => loadPlanIntoEditor($("plSelect").value));
  $("btnNewPlan").addEventListener("click", () => loadPlanIntoEditor("__NEW__"));
  $("plKind").addEventListener("change", syncKindAndFeeUi);
  $("plFeeMode").addEventListener("change", syncKindAndFeeUi);
  $("plName").addEventListener("input", updatePlanLiveSummary);
  $("plPrice").addEventListener("input", updatePlanLiveSummary);

  [
    ["plDaysPreset", "plDaysCustom"],
    ["plStuPreset", "plStuCustom"],
    ["plTeaPreset", "plTeaCustom"],
    ["plCampPreset", "plCampCustom"],
    ["polGracePreset", "polGraceCustom"]
  ].forEach(([sId, cId]) => {
    $(sId).addEventListener("change", () => {
      $(cId).classList.toggle("hidden", $(sId).value !== "CUSTOM");
      if (sId.startsWith("pl")) updatePlanLiveSummary();
    });
    $(cId).addEventListener("input", () => { if (sId.startsWith("pl")) updatePlanLiveSummary(); });
  });

  $("btnPlPresetDefault").addEventListener("click", () => {
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", state.planScope === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD);
    updatePlanLiveSummary();
  });
  $("btnPlPresetAll").addEventListener("click", () => {
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", getAllowedKeysForTenantType(state.planScope));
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
      const scope = state.planScope;
      const isInd = scope === "INDIVIDUAL";
      const isTrial = $("plKind").value === "TRIAL";
      const planCode = state.activePlanCode === "__NEW__" ? autoPlanCodeFromName(name, scope) : state.activePlanCode;
      const allowed = new Set(getAllowedKeysForTenantType(scope));
      const checkedKeys = getCheckedFeatureKeys($("plFeaturesGrid"), "pl").filter(k => allowed.has(k));
      const priceVnd = (!isTrial && $("plFeeMode").value === "REFERENCE") ? Math.max(0, Number($("plPrice").value || 0)) : 0;
      const daysVal = getPresetValue("plDaysPreset", "plDaysCustom", isInd ? 30 : 365);
      const stuVal = getPresetValue("plStuPreset", "plStuCustom", isInd ? 300 : 1500);

      await api("POST", "/v1/platform/saas/plans", {
        plan_code: planCode,
        plan_name: name,
        tenant_type: scope,
        is_trial: isTrial,
        price_monthly_vnd: priceVnd,
        default_days: daysVal,
        max_students: stuVal,
        max_teachers: isInd ? 1 : getPresetValue("plTeaPreset", "plTeaCustom", 120),
        max_campuses: isInd ? 1 : getPresetValue("plCampPreset", "plCampCustom", 2),
        feature_keys_json: checkedKeys,
        description: $("plDesc").value.trim()
      });

      // Tự đồng bộ hạn mức mặc định khi chỉnh Gói dùng thử (1 nguồn sự thật duy nhất)
      if (isTrial && state.settings) {
        const patch = isInd
          ? { default_trial_days_ind: daysVal, default_trial_students_ind: stuVal }
          : { default_trial_days_org: daysVal, default_trial_students_org: stuVal };
        await api("PUT", "/v1/platform/saas/settings", { ...state.settings, ...patch });
      }

      state.activePlanCode = planCode;
      showToast(`Đã lưu gói "${name}".`, "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnSavePolicy").addEventListener("click", async () => {
    try {
      const grace = getPresetValue("polGracePreset", "polGraceCustom", 5, true);
      await api("PUT", "/v1/platform/saas/settings", {
        ...(state.settings || {}),
        auto_trial_individual: $("polAutoTrialInd").checked,
        default_grace_days: grace
      });
      showToast("Đã lưu chính sách Dùng thử & Ân hạn!", "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  // Mục 5: Liên hệ & Ngân hàng
  $("stBankSelect").addEventListener("change", () => {
    const isOther = $("stBankSelect").value === "OTHER";
    $("stBankCustomWrap").classList.toggle("hidden", !isOther);
  });
  $("stMemoPreset").addEventListener("change", () => {
    $("stMemoPrefixWrap").classList.toggle("hidden", $("stMemoPreset").value !== "CUSTOM_PREFIX");
    updateMemoLivePreview();
  });
  $("stMemoPrefix").addEventListener("input", updateMemoLivePreview);

  $("btnSaveSettings").addEventListener("click", async () => {
    try {
      const { bin, name } = getCurrentBankPair();
      await api("PUT", "/v1/platform/saas/settings", {
        ...(state.settings || {}),
        provider_name: $("stProviderName").value.trim(),
        contact_person: $("stContactPerson").value.trim(),
        hotline: $("stHotline").value.trim(),
        zalo_contact: $("stZalo").value.trim(),
        support_email: $("stEmail").value.trim(),
        support_hours: $("stHours").value.trim(),
        provider_address: $("stAddress").value.trim(),
        tax_code: $("stTax").value.trim(),
        broadcast_banner: $("stBanner").value.trim(),
        bank_bin: bin,
        bank_name: name,
        bank_account_no: $("stBankAcc").value.trim(),
        bank_account_name: toAsciiUpper($("stBankOwner").value),
        transfer_memo_template: getSelectedMemoTemplate(),
        invoice_note: $("stInvoiceNote").value.trim()
      });
      showToast("Đã lưu thông tin Liên hệ & Ngân hàng!", "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnPreviewQr").addEventListener("click", renderAccountQrCheck);

  // Sự kiện chung
  document.body.addEventListener("click", (ev) => {
    const closeBtn = ev.target.closest("[data-close-modal]");
    if (closeBtn) closeModal(closeBtn.dataset.closeModal);
    const qDays = ev.target.closest("[data-quick-days]");
    if (qDays) $("extDays").value = qDays.dataset.quickDays;
    const refBtn = ev.target.closest("[data-refresh-all]");
    if (refBtn) verifyAndLoadAll(false);
  });

  // Đăng nhập & Đăng xuất
  $("btnLoginFbEmail").addEventListener("click", () => loginWithFirebase(false).catch(e => setLoginStatus(translateError(e.message), "err")));
  $("btnLoginFbGoogle").addEventListener("click", () => loginWithFirebase(true).catch(e => setLoginStatus(translateError(e.message), "err")));
  $("btnLoginV90").addEventListener("click", async () => {
    try {
      state.cloudUrl = readCloudUrl();
      setLoginStatus("Đang đăng nhập...");
      const out = await api("POST", "/v1/auth/login", { identifier: $("saLoginId").value.trim(), password: $("saLoginPw").value }, false);
      state.token = out.access_token;
      sessionStorage.setItem(SA_JWT_KEY, state.token);
      await verifyAndLoadAll();
    } catch (err) { setLoginStatus(translateError(err.message), "err"); }
  });
  $("btnUseJwt").addEventListener("click", () => {
    state.token = $("saManualJwt").value.trim();
    sessionStorage.setItem(SA_JWT_KEY, state.token);
    verifyAndLoadAll();
  });
  $("btnSaLogout").addEventListener("click", () => {
    sessionStorage.removeItem(SA_JWT_KEY);
    sessionStorage.removeItem("es_cloud_jwt");
    state.token = "";
    showLoggedOut("Bạn đã đăng xuất.");
  });

  // Cấp mới đơn vị
  $("btnNewTenant").addEventListener("click", () => {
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

  // Chức năng riêng đơn vị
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
          rule_state: (allowed.has(f.key) && checked.has(f.key)) ? "ALLOW" : "DENY"
        });
      }
      closeModal("mdTenantConfig");
      showToast(`Đã lưu ${checked.size} chức năng riêng cho "${t.school_name}".`, "ok");
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnIssueReset").addEventListener("click", async () => {
    try {
      const out = await api("POST", "/v1/auth/admin/issue-reset-code", { target_uid: $("tcResetUid").value.trim() });
      $("tcResetOut").textContent = "Mã đặt lại (30 phút): " + (out.reset_code || out.code || "");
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
      showToast("Đã duyệt yêu cầu và cấp tài khoản!", "ok");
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
      showToast("Đã xác nhận thu tiền và cộng hạn!", "ok");
      await verifyAndLoadAll(true);
    } catch (err) { showToast(translateError(err.message), "err"); }
  });

  $("btnCopySlip").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("handoverSlip").textContent);
    showToast("Đã sao chép phiếu bàn giao.", "ok");
  });

  ["fltTenantType", "fltTenantStatus", "fltTenantSearch"].forEach(id => {
    $(id).addEventListener("input", renderTenants);
    $(id).addEventListener("change", renderTenants);
  });

  document.body.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    try {
      if (act === "openExtend") {
        const t = state.tenants.find(x => x.school_id === id);
        if (!t) return;
        $("extSchoolId").value = t.school_id;
        $("mdExtTitle").textContent = `Gia hạn: ${t.school_name}`;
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
        const matched = getScopedPlans(l.tenant_type);
        $("appLeadPlan").innerHTML = (matched.length ? matched : state.plans).map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)}</option>`).join("");
        const trialPlan = matched.find(p => p.is_trial);
        $("appLeadDays").value = trialPlan ? trialPlan.default_days : (l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_days_ind || 7) : (state.settings?.default_trial_days_org || 14));
        $("appLeadStu").value = trialPlan ? trialPlan.max_students : (l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_students_ind || 30) : (state.settings?.default_trial_students_org || 50));
        openModal("mdApproveLead");
      } else if (act === "rejectLead") {
        if (!confirm("Xác nhận từ chối yêu cầu đăng ký này?")) return;
        await api("POST", `/v1/platform/saas/leads/${encodeURIComponent(id)}/reject`, { reason: "Từ chối theo quyết định quản trị" });
        showToast("Đã từ chối yêu cầu.", "ok");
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
        await api("POST", `/v1/platform/saas/orders/${encodeURIComponent(id)}/reject`, { reason: "Chưa đối soát được chuyển khoản" });
        showToast("Đã từ chối đơn gia hạn.", "ok");
        await verifyAndLoadAll(true);
      }
    } catch (err) { showToast(translateError(err.message), "err"); }
  });
}

let idleTimer = null;
function resetIdleTimer() {
  clearTimeout(idleTimer);
  if (!state.token) return;
  idleTimer = setTimeout(() => {
    sessionStorage.removeItem(SA_JWT_KEY);
    sessionStorage.removeItem("es_cloud_jwt");
    state.token = "";
    showLoggedOut("Phiên quản trị đã tự động đăng xuất sau 30 phút không thao tác để đảm bảo an toàn.");
  }, IDLE_TIMEOUT_MS);
}
["click", "keydown", "mousemove", "scroll"].forEach(ev => window.addEventListener(ev, resetIdleTimer, { passive: true }));

function boot() {
  $("saCloudUrl").value = readCloudUrl();
  state.cloudUrl = readCloudUrl();
  localStorage.removeItem("edushield_v90_jwt");
  state.token = sessionStorage.getItem(SA_JWT_KEY) || "";
  initEvents();
  if (state.token) verifyAndLoadAll(false);
  else showLoggedOut("");
}

boot();