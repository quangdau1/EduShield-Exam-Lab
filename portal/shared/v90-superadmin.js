// EduShield v9.0 — Standalone SuperAdmin SaaS Portal Controller (Scoped Feature Groups + Separated VietQR Pricing)
import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";
import {
  ALL_FEATURES,
  FEATURE_PRESETS,
  getAllowedKeysForTenantType,
  renderFeatureCheckboxesHtml,
  renderFeatureBadgesHtml,
  getCheckedFeatureKeys,
  setCheckedFeatureKeys,
  bindGroupToggleButtons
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

const state = {
  cloudUrl: "",
  token: "",
  me: null,
  overview: null,
  tenants: [],
  leads: [],
  orders: [],
  plans: [],
  settings: null
};

function readCloudUrl() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig;
  const cfg = typeof fn === "function" ? fn() : {};
  return String($("saCloudUrl")?.value || cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}

function setStatus(msg, kind = "") {
  const el = $("saStatus");
  if (!el) return;
  el.textContent = msg;
  el.className = "status" + (kind ? " " + kind : "");
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function fmtVnd(n) {
  return Number(n || 0).toLocaleString("vi-VN") + " đ";
}

function fmtDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("vi-VN");
}

function tenantTypeLabel(t) {
  return t === "INDIVIDUAL" ? "Cá nhân (GV)" : (t === "ANY" ? "Cả hai" : "Tổ chức (Trường)");
}

async function api(method, pathUrl, body, withAuth = true) {
  const base = state.cloudUrl || readCloudUrl();
  if (!base) throw new Error("Thiếu URL Cloud Core");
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
  $("btnSaRefresh").classList.add("hidden");
  $("btnSaLogout").classList.add("hidden");
  $("saWho").textContent = "Chưa đăng nhập";
  if (msg) setStatus(msg, isErr ? "err" : "");
}

function showLoggedIn() {
  $("saLoginGate").classList.add("hidden");
  $("saWorkspace").classList.remove("hidden");
  $("btnSaRefresh").classList.remove("hidden");
  $("btnSaLogout").classList.remove("hidden");
  $("saWho").textContent = `SuperAdmin: ${state.me?.email || state.me?.uid || "OK"}`;
}

async function verifyAndLoadAll() {
  state.cloudUrl = readCloudUrl();
  if (!state.token) {
    showLoggedOut("Vui lòng đăng nhập tài khoản SuperAdmin ngay bên dưới.");
    return;
  }
  setStatus("Đang xác thực quyền SuperAdmin và tải dữ liệu nền tảng...");
  try {
    const meOut = await api("GET", "/v1/auth/me");
    const u = meOut.user || meOut.claims || meOut;
    const hasSaScope = Array.isArray(u.scopes) && u.scopes.some(s => s === "super_admin" || s === "platform:manage" || (s && (s.type === "super_admin" || s.type === "platform:manage")));
    const isSa = Boolean(u.is_super_admin === true || u.role === "super_admin" || (u.roles && u.roles.super_admin === true) || hasSaScope);
    if (!isSa) {
      localStorage.removeItem(JWT_KEY);
      state.token = "";
      showLoggedOut(`Tài khoản ${u.email || u.uid || ""} chưa có quyền SuperAdmin hệ thống.`, true);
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

    renderOverview();
    renderTenants();
    renderLeads();
    renderOrders();
    renderPlans();
    renderSettings();
    await loadSelectedTenantFeatures();
    setStatus(`Đã đồng bộ SuperAdmin SaaS (${state.tenants.length} đơn vị, ${state.leads.length} yêu cầu, ${state.orders.length} đơn gia hạn)`, "ok");
  } catch (err) {
    if (/401|403|UNAUTHORIZED|SUPER_ADMIN/i.test(err.message)) {
      localStorage.removeItem(JWT_KEY);
      state.token = "";
      showLoggedOut("Phiên đăng nhập không hợp lệ hoặc hết hạn (" + err.message + "). Vui lòng đăng nhập lại.", true);
    } else {
      setStatus("Lỗi tải dữ liệu SuperAdmin: " + err.message, "err");
    }
  }
}

function renderOverview() {
  const o = state.overview || {};
  $("ovKpis").innerHTML = [
    ["Tổng đơn vị", o.total_tenants || 0],
    ["Đang hoạt động", o.active_tenants || 0],
    ["Đang dùng thử (TRIAL)", o.trial_tenants || 0],
    ["Sắp hết hạn (≤15 ngày)", o.expiring_soon_15d || 0],
    ["Yêu cầu ĐK chờ duyệt", o.pending_leads || 0],
    ["Đơn gia hạn chờ duyệt", o.pending_orders || 0],
    ["Doanh thu đã đối soát", fmtVnd(o.total_paid_vnd || 0)]
  ].map(([l, v]) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join("");

  const exp = state.tenants.filter(t => t.days_left <= 15 || t.effective_status === "EXPIRED" || t.effective_status === "GRACE");
  $("ovExpiringList").innerHTML = exp.length
    ? exp.map(t => `<div style="padding:6px 0;border-bottom:1px solid #e2e8f0"><b>${esc(t.school_name)}</b> (${esc(t.school_code)}) — <span class="pill ${esc(t.effective_status)}">${esc(t.effective_status)}</span> • Còn <b>${t.days_left}</b> ngày • SĐT: ${esc(t.contact_phone || "-")}</div>`).join("")
    : "<p style='color:#64748b'>Không có đơn vị nào sắp hết hạn trong 15 ngày tới.</p>";

  const aud = (o.recent_audits || []).slice(0, 12);
  $("ovAuditList").innerHTML = aud.length
    ? aud.map(a => `<div style="padding:5px 0;border-bottom:1px solid #e2e8f0;font-size:12px"><b>${esc(a.action)}</b> (${fmtDate(a.created_at)}) — ${esc(a.reason || a.target_id)}</div>`).join("")
    : "<p style='color:#64748b'>Chưa có nhật ký.</p>";
}

function syncNewTenantPlanDropdown() {
  const tType = $("ntType").value;
  const matching = state.plans.filter(p => p.tenant_type === tType || p.tenant_type === "ANY");
  const list = matching.length ? matching : state.plans;
  $("ntPlan").innerHTML = list.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} (${p.default_days}d / ${p.max_students} HS — ${p.price_monthly_vnd > 0 ? fmtVnd(p.price_monthly_vnd) + "/tháng" : "Dùng thử"})</option>`).join("");
  syncNewTenantDefaultsFromPlan();
}

function syncNewTenantDefaultsFromPlan() {
  const p = state.plans.find(x => x.plan_code === $("ntPlan").value);
  if (!p) return;
  $("ntStatus").value = p.is_trial ? "TRIAL" : "ACTIVE";
  $("ntDays").value = p.default_days;
  $("ntMaxStu").value = p.max_students;
}

function getSelectedTenant() {
  const sid = $("ffSchoolSel").value;
  return state.tenants.find(x => x.school_id === sid) || null;
}

async function loadSelectedTenantFeatures() {
  const t = getSelectedTenant();
  const grid = $("tenantFeaturesGrid");
  if (!grid) return;
  const tType = t ? (t.tenant_type || "ORGANIZATION") : "ORGANIZATION";
  if (!t) {
    grid.innerHTML = renderFeatureCheckboxesHtml("tf", [], "ORGANIZATION");
    bindGroupToggleButtons(grid);
    return;
  }
  try {
    const out = await api("GET", "/v1/platform/features/effective?school_id=" + encodeURIComponent(t.school_id));
    const enabledKeys = out.effective_features || [];
    grid.innerHTML = renderFeatureCheckboxesHtml("tf", enabledKeys, tType);
    bindGroupToggleButtons(grid);
  } catch {
    const p = state.plans.find(x => x.plan_code === t.plan_code);
    grid.innerHTML = renderFeatureCheckboxesHtml("tf", p ? p.feature_keys_json : [], tType);
    bindGroupToggleButtons(grid);
  }
}

function renderPlanFeaturesByType(selectedKeys) {
  const grid = $("plFeaturesGrid");
  const tType = $("plType").value || "ORGANIZATION";
  const allowed = new Set(getAllowedKeysForTenantType(tType));
  const cur = Array.isArray(selectedKeys)
    ? selectedKeys.filter(k => allowed.has(k))
    : getCheckedFeatureKeys(grid, "pl").filter(k => allowed.has(k));
  grid.innerHTML = renderFeatureCheckboxesHtml("pl", cur, tType);
  bindGroupToggleButtons(grid);
}

function renderTenants() {
  syncNewTenantPlanDropdown();
  const prevSid = $("ffSchoolSel").value;
  $("ffSchoolSel").innerHTML = state.tenants.map(t => `<option value="${esc(t.school_id)}">${esc(t.school_name)} (${esc(t.school_code)} • ${tenantTypeLabel(t.tenant_type)})</option>`).join("");
  if (prevSid && state.tenants.some(t => t.school_id === prevSid)) $("ffSchoolSel").value = prevSid;

  const fType = $("fltTenantType").value;
  const fSt = $("fltTenantStatus").value;
  const q = $("fltTenantSearch").value.trim().toLowerCase();

  const rows = state.tenants.filter(t => {
    if (fType !== "ALL" && t.tenant_type !== fType) return false;
    if (fSt === "EXPIRING" && !(t.days_left >= 0 && t.days_left <= 15)) return false;
    else if (fSt === "EXPIRED" && !(t.effective_status === "EXPIRED" || t.effective_status === "GRACE")) return false;
    else if (!["ALL","EXPIRING","EXPIRED"].includes(fSt) && t.effective_status !== fSt) return false;
    if (q && !(`${t.school_name} ${t.school_code} ${t.contact_phone} ${t.contact_email}`.toLowerCase().includes(q))) return false;
    return true;
  });

  $("tenantsTbody").innerHTML = rows.map(t => `
    <tr>
      <td><b>${esc(t.school_name)}</b><br/><small>${esc(t.school_code)} • ${esc(t.contact_name || "")} • ${esc(t.contact_phone || "")} • ${esc(t.contact_email || "")}</small></td>
      <td>${tenantTypeLabel(t.tenant_type)}<br/><code>${esc(t.plan_code)}</code></td>
      <td><span class="pill ${esc(t.effective_status)}">${esc(t.effective_status)}</span><br/>Hết hạn: <b>${fmtDate(t.expires_at)}</b><br/>Còn: <b>${t.days_left} ngày</b></td>
      <td>${t.max_students || 0} HS<br/>${t.max_teachers || 0} GV • ${t.max_campuses || 1} CS</td>
      <td>
        <div class="row" style="margin:0">
          <button class="sm ok" data-act="ext" data-id="${esc(t.school_id)}" data-days="30">+30 ngày</button>
          <button class="sm ok" data-act="ext" data-id="${esc(t.school_id)}" data-days="180">+180 ngày</button>
          <button class="sm ok" data-act="ext" data-id="${esc(t.school_id)}" data-days="365">+365 ngày</button>
          <button class="sm sec" data-act="extCustom" data-id="${esc(t.school_id)}">Tùy chỉnh</button>
          ${t.effective_status === "SUSPENDED"
            ? `<button class="sm warn" data-act="unlock" data-id="${esc(t.school_id)}">Mở khóa</button>`
            : `<button class="sm err" data-act="lock" data-id="${esc(t.school_id)}">Tạm khóa</button>`}
        </div>
      </td>
    </tr>
  `).join("") || "<tr><td colspan='5'>Không có đơn vị khớp bộ lọc.</td></tr>";
}

function renderLeads() {
  $("leadsTbody").innerHTML = state.leads.map(l => `
    <tr>
      <td><b>${esc(l.org_name)}</b><br/><small>${tenantTypeLabel(l.tenant_type)} • Dự kiến ${l.expected_students} HS • Gói: ${esc(l.desired_plan_code)}</small><br/><small>${esc(l.note || "")}</small></td>
      <td>${esc(l.contact_name)}<br/>SĐT: <b>${esc(l.contact_phone)}</b><br/>${esc(l.contact_email)}</td>
      <td>${l.duplicate_risk_flag ? `<span class="pill DUP">NGHI TRÙNG TRIAL</span><br/><small>${esc(l.duplicate_reason)}</small>` : "<span class='pill ACTIVE'>Sạch</span>"}</td>
      <td><span class="pill ${l.status === "APPROVED" || l.status === "AUTO_APPROVED" ? "ACTIVE" : (l.status === "REJECTED" ? "EXPIRED" : "TRIAL")}">${esc(l.status)}</span><br/><small>${fmtDate(l.created_at)}</small></td>
      <td>
        ${l.status === "NEW" || l.status === "CONTACTED" ? `
          <div class="row" style="margin:0">
            <input type="number" id="ldDays_${esc(l.lead_id)}" value="${l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_days_ind || 7) : (state.settings?.default_trial_days_org || 14)}" style="width:68px" title="Số ngày dùng thử" />
            <input type="number" id="ldStu_${esc(l.lead_id)}" value="${l.tenant_type === "INDIVIDUAL" ? (state.settings?.default_trial_students_ind || 30) : (state.settings?.default_trial_students_org || 50)}" style="width:74px" title="Hạn mức HS" />
            <button class="sm ok" data-act="approveLead" data-id="${esc(l.lead_id)}">Duyệt &amp; Mở</button>
            <button class="sm err" data-act="rejectLead" data-id="${esc(l.lead_id)}">Từ chối</button>
          </div>
        ` : `<small>${esc(l.review_note || "-")}</small>`}
      </td>
    </tr>
  `).join("") || "<tr><td colspan='5'>Chưa có yêu cầu đăng ký nào.</td></tr>";
}

function renderOrders() {
  $("ordersTbody").innerHTML = state.orders.map(o => `
    <tr>
      <td><b>${esc(o.order_code)}</b><br/><small>${esc(o.school_name)} (${esc(o.school_code)})</small></td>
      <td><code>${esc(o.plan_code)}</code><br/>+${o.add_days} ngày (${o.months} tháng)</td>
      <td><b>${fmtVnd(o.amount_vnd)}</b><br/>ND: <code>${esc(o.transfer_memo)}</code>${o.proof_ref ? "<br/><small>UNC: " + esc(o.proof_ref) + "</small>" : ""}</td>
      <td><span class="pill ${o.status === "PAID" ? "ACTIVE" : (o.status === "REJECTED" ? "EXPIRED" : "GRACE")}">${esc(o.status)}</span>${o.bank_tx_ref ? "<br/><small>GD: " + esc(o.bank_tx_ref) + "</small>" : ""}</td>
      <td>
        ${o.status === "PENDING_PAYMENT" ? `
          <div class="row" style="margin:0">
            <button class="sm ok" data-act="confirmOrder" data-id="${esc(o.order_id)}">Xác nhận thu tiền &amp; Cộng hạn</button>
            <button class="sm err" data-act="rejectOrder" data-id="${esc(o.order_id)}">Từ chối</button>
          </div>
        ` : `<small>${fmtDate(o.confirmed_at)}</small>`}
      </td>
    </tr>
  `).join("") || "<tr><td colspan='5'>Chưa có đơn gia hạn nào.</td></tr>";
}

function loadPlanIntoForm(plan) {
  $("plCode").value = plan.plan_code || "";
  $("plName").value = plan.plan_name || "";
  $("plType").value = plan.tenant_type || "ORGANIZATION";
  $("plIsTrial").value = String(Boolean(plan.is_trial));
  $("plPrice").value = plan.price_monthly_vnd ?? 0;
  $("plDays").value = plan.default_days ?? 30;
  $("plMaxStu").value = plan.max_students ?? 100;
  $("plMaxTea").value = plan.max_teachers ?? 10;
  $("plMaxCamp").value = plan.max_campuses ?? 1;
  $("plDesc").value = plan.description || "";
  renderPlanFeaturesByType(plan.feature_keys_json || []);
}

function renderPlans() {
  if (!$("plFeaturesGrid").innerHTML.trim()) {
    renderPlanFeaturesByType(FEATURE_PRESETS.SCHOOL_STD);
  }

  $("plansList").innerHTML = state.plans.map(p => `
    <div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:10px;background:#fff">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <b>${esc(p.plan_name)}</b> <span class="pill ${p.tenant_type === "INDIVIDUAL" ? "TRIAL" : "ACTIVE"}">${tenantTypeLabel(p.tenant_type)}</span>
          <div style="font-size:13px;margin-top:2px"><b>${p.price_monthly_vnd > 0 ? fmtVnd(p.price_monthly_vnd) + "/tháng" : "Miễn phí dùng thử"}</b> • ${p.default_days} ngày • ${p.max_students} HS • ${p.max_teachers} GV • ${p.max_campuses} CS</div>
        </div>
        <button type="button" class="sm sec" data-act="editPlan" data-id="${esc(p.plan_code)}">Sửa gói</button>
      </div>
      <div style="margin-top:6px">${renderFeatureBadgesHtml(p.feature_keys_json)}</div>
      <div style="font-size:12px;color:#475569;margin-top:4px">${esc(p.description || "")}</div>
    </div>
  `).join("");

  const paid = state.plans.filter(p => !p.is_trial && Number(p.price_monthly_vnd) > 0);
  const indPlans = paid.filter(p => p.tenant_type === "INDIVIDUAL");
  const orgPlans = paid.filter(p => p.tenant_type !== "INDIVIDUAL");
  const opts = [];
  if (indPlans.length) {
    opts.push(`<optgroup label="Dành cho Giáo viên Cá nhân">${indPlans.map(p => `<option value="${esc(p.plan_code)}">[Cá nhân] ${esc(p.plan_name)} — ${fmtVnd(p.price_monthly_vnd)}/tháng</option>`).join("")}</optgroup>`);
  }
  if (orgPlans.length) {
    opts.push(`<optgroup label="Dành cho Tổ chức / Trường học">${orgPlans.map(p => `<option value="${esc(p.plan_code)}">[Tổ chức] ${esc(p.plan_name)} — ${fmtVnd(p.price_monthly_vnd)}/tháng</option>`).join("")}</optgroup>`);
  }
  opts.push(`<option value="__DYNAMIC__">QR linh hoạt (không điền sẵn số tiền)</option>`);
  $("qrPreviewPlan").innerHTML = opts.join("");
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

function renderVietQrPreview() {
  const bin = $("stBankBin").value.trim();
  const acc = $("stBankAcc").value.trim();
  const owner = $("stBankOwner").value.trim();
  if (!bin || !acc) {
    $("qrPreviewBox").innerHTML = "<p style='color:#dc2626'>Vui lòng nhập Mã ngân hàng và Số tài khoản trước.</p>";
    return;
  }
  const code = $("qrPreviewPlan").value;
  const months = Number($("qrPreviewMonths").value || 1);
  const plan = state.plans.find(p => p.plan_code === code);
  const amount = plan ? Number(plan.price_monthly_vnd || 0) * months : 0;
  const sampleSchool = plan && plan.tenant_type === "INDIVIDUAL" ? "GV01" : "THCS01";
  const memo = ($("stMemoTpl").value.trim() || "ES {SCHOOL_CODE} {ORDER_CODE}")
    .replace(/\{SCHOOL_CODE\}/g, sampleSchool)
    .replace(/\{ORDER_CODE\}/g, "DH2612");
  const qs = new URLSearchParams();
  if (amount > 0) qs.set("amount", String(amount));
  qs.set("addInfo", memo);
  if (owner) qs.set("accountName", owner);
  const url = `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(acc)}-compact2.png?${qs.toString()}`;
  const summary = plan
    ? `<b>${tenantTypeLabel(plan.tenant_type)}</b> • Gói <b>${esc(plan.plan_name)}</b> × ${months} tháng = <b style="color:#16a34a">${fmtVnd(amount)}</b>`
    : `<b>QR linh hoạt</b> (khách tự nhập số tiền khi chuyển khoản)`;
  $("qrPreviewBox").innerHTML = `
    <div style="border:1px solid #cbd5e1;border-radius:10px;padding:12px;background:#fff;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <img src="${url}" alt="VietQR mẫu" style="max-width:210px;border:1px solid #e2e8f0;border-radius:8px" />
      <div style="font-size:13px">
        <div>${summary}</div>
        <div style="margin-top:4px">Ngân hàng: <b>${esc($("stBankName").value || bin)}</b> • STK: <b>${esc(acc)}</b></div>
        <div>Chủ TK: <b>${esc(owner || "-")}</b></div>
        <div>Nội dung mẫu: <code>${esc(memo)}</code></div>
      </div>
    </div>
  `;
}

async function loginWithFirebase(useGoogle) {
  if (!FIREBASE_CONFIG) throw new Error("Không tìm thấy cấu hình Firebase trên giao diện.");
  setStatus("Đang kết nối Firebase Auth...");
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
  document.querySelectorAll("#saLoginTabs .tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#saLoginTabs .tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      $("ltab-v90").classList.toggle("hidden", btn.dataset.ltab !== "v90");
      $("ltab-fb").classList.toggle("hidden", btn.dataset.ltab !== "fb");
    });
  });

  document.querySelectorAll("#saTabs .tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#saTabs .tab").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      $("tab-" + btn.dataset.tab).classList.add("active");
    });
  });

  $("btnLoginV90").addEventListener("click", async () => {
    try {
      state.cloudUrl = readCloudUrl();
      setStatus("Đang đăng nhập SuperAdmin v9.0...");
      const out = await api("POST", "/v1/auth/login", { identifier: $("saLoginId").value.trim(), password: $("saLoginPw").value }, false);
      state.token = out.access_token;
      localStorage.setItem(JWT_KEY, state.token);
      await verifyAndLoadAll();
    } catch (err) { setStatus("Đăng nhập thất bại: " + err.message, "err"); }
  });

  $("btnLoginFbEmail").addEventListener("click", () => loginWithFirebase(false).catch(e => setStatus("Lỗi Firebase: " + e.message, "err")));
  $("btnLoginFbGoogle").addEventListener("click", () => loginWithFirebase(true).catch(e => setStatus("Lỗi Google Auth: " + e.message, "err")));
  $("btnUseJwt").addEventListener("click", () => {
    state.token = $("saManualJwt").value.trim();
    localStorage.setItem(JWT_KEY, state.token);
    verifyAndLoadAll();
  });

  $("btnSaRefresh").addEventListener("click", verifyAndLoadAll);
  $("btnSaLogout").addEventListener("click", () => {
    localStorage.removeItem(JWT_KEY);
    sessionStorage.removeItem("es_cloud_jwt");
    state.token = "";
    showLoggedOut("Đã đăng xuất SuperAdmin.");
  });

  $("ntType").addEventListener("change", syncNewTenantPlanDropdown);
  $("ntPlan").addEventListener("change", syncNewTenantDefaultsFromPlan);
  $("ffSchoolSel").addEventListener("change", loadSelectedTenantFeatures);

  // Dynamically filter Plan checkboxes whenever tenant_type changes!
  $("plType").addEventListener("change", () => {
    const t = $("plType").value;
    renderPlanFeaturesByType(t === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD);
  });

  $("btnFfApplyPlan").addEventListener("click", () => {
    const t = getSelectedTenant();
    const p = t ? state.plans.find(x => x.plan_code === t.plan_code) : null;
    const def = t && t.tenant_type === "INDIVIDUAL" ? FEATURE_PRESETS.INDIVIDUAL : FEATURE_PRESETS.SCHOOL_STD;
    setCheckedFeatureKeys($("tenantFeaturesGrid"), "tf", p ? p.feature_keys_json : def);
  });
  $("btnFfAll").addEventListener("click", () => {
    const t = getSelectedTenant();
    setCheckedFeatureKeys($("tenantFeaturesGrid"), "tf", getAllowedKeysForTenantType(t ? t.tenant_type : "ORGANIZATION"));
  });
  $("btnFfNone").addEventListener("click", () => setCheckedFeatureKeys($("tenantFeaturesGrid"), "tf", []));

  $("btnSaveTenantFeatures").addEventListener("click", async () => {
    const t = getSelectedTenant();
    if (!t) return;
    const checked = new Set(getCheckedFeatureKeys($("tenantFeaturesGrid"), "tf"));
    const allowed = new Set(getAllowedKeysForTenantType(t.tenant_type || "ORGANIZATION"));
    setStatus("Đang lưu bộ chức năng cho đơn vị...");
    try {
      for (const f of ALL_FEATURES) {
        const enabled = allowed.has(f.key) && checked.has(f.key);
        await api("PUT", "/v1/platform/feature-flags", {
          scope_level: "SCHOOL",
          scope_id: t.school_id,
          school_id: t.school_id,
          feature_key: f.key,
          enabled
        });
      }
      setStatus(`Đã lưu thành công ${checked.size} chức năng phù hợp cho ${tenantTypeLabel(t.tenant_type)} "${t.school_name}".`, "ok");
    } catch (err) { setStatus("Lỗi lưu bộ chức năng: " + err.message, "err"); }
  });

  $("btnPlPresetInd").addEventListener("click", () => {
    $("plType").value = "INDIVIDUAL";
    renderPlanFeaturesByType(FEATURE_PRESETS.INDIVIDUAL);
  });
  $("btnPlPresetOrg").addEventListener("click", () => {
    $("plType").value = "ORGANIZATION";
    renderPlanFeaturesByType(FEATURE_PRESETS.SCHOOL_STD);
  });
  $("btnPlPresetAll").addEventListener("click", () => {
    const allowed = getAllowedKeysForTenantType($("plType").value || "ORGANIZATION");
    setCheckedFeatureKeys($("plFeaturesGrid"), "pl", allowed);
  });
  $("btnPlPresetClear").addEventListener("click", () => setCheckedFeatureKeys($("plFeaturesGrid"), "pl", []));

  $("btnResetPlanForm").addEventListener("click", () => {
    loadPlanIntoForm({ plan_code: "", plan_name: "", tenant_type: "ORGANIZATION", is_trial: false, price_monthly_vnd: 490000, default_days: 365, max_students: 1500, max_teachers: 120, max_campuses: 2, description: "", feature_keys_json: FEATURE_PRESETS.SCHOOL_STD });
  });

  ["fltTenantType", "fltTenantStatus", "fltTenantSearch"].forEach(id => {
    $(id).addEventListener("input", renderTenants);
    $(id).addEventListener("change", renderTenants);
  });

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
      if (out.handover_slip) {
        $("handoverSlip").textContent = out.handover_slip;
        $("handoverBox").classList.remove("hidden");
      }
      setStatus("Đã tạo đơn vị mới thành công!", "ok");
      await verifyAndLoadAll();
    } catch (err) { setStatus("Lỗi tạo đơn vị: " + err.message, "err"); }
  });

  $("btnCopySlip").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("handoverSlip").textContent);
    setStatus("Đã copy phiếu bàn giao vào Clipboard để dán gửi Zalo.", "ok");
  });

  $("btnIssueReset").addEventListener("click", async () => {
    try {
      const out = await api("POST", "/v1/auth/admin/issue-reset-code", { target_uid: $("inpResetUid").value.trim() });
      $("resetOut").textContent = "Mã Reset 1 lần (30 phút): " + (out.reset_code || out.code || JSON.stringify(out));
      setStatus("Đã cấp mã Reset 1 lần.", "ok");
    } catch (err) { setStatus("Lỗi cấp mã Reset: " + err.message, "err"); }
  });

  document.body.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    try {
      if (act === "editPlan") {
        const plan = state.plans.find(p => p.plan_code === id);
        if (plan) {
          loadPlanIntoForm(plan);
          setStatus(`Đang chỉnh sửa gói "${plan.plan_name}" (${tenantTypeLabel(plan.tenant_type)}).`, "ok");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      } else if (act === "ext") {
        const days = Number(btn.dataset.days);
        const reason = prompt(`Lý do gia hạn +${days} ngày:`, `Gia hạn +${days} ngày`);
        if (!reason) return;
        await api("POST", `/v1/platform/saas/tenants/${encodeURIComponent(id)}/extend`, { add_days: days, reason });
        await verifyAndLoadAll();
      } else if (act === "extCustom") {
        const days = Number(prompt("Nhập số ngày muốn cộng (VD: 60):", "30"));
        if (!days) return;
        const reason = prompt("Ghi rõ lý do điều chỉnh ngày:", "Gia hạn tùy chỉnh");
        if (!reason) return;
        await api("POST", `/v1/platform/saas/tenants/${encodeURIComponent(id)}/extend`, { add_days: days, reason });
        await verifyAndLoadAll();
      } else if (act === "lock" || act === "unlock") {
        const reason = prompt(act === "lock" ? "Lý do tạm khóa đơn vị:" : "Lý do mở khóa đơn vị:", act === "lock" ? "Tạm khóa theo yêu cầu quản trị" : "Mở khóa hoạt động");
        if (!reason) return;
        await api("POST", `/v1/platform/saas/tenants/${encodeURIComponent(id)}/status`, { status: act === "lock" ? "SUSPENDED" : "ACTIVE", reason });
        await verifyAndLoadAll();
      } else if (act === "approveLead") {
        const days = Number($("ldDays_" + id)?.value || 14);
        const maxStu = Number($("ldStu_" + id)?.value || 50);
        const out = await api("POST", `/v1/platform/saas/leads/${encodeURIComponent(id)}/approve`, { days, max_students: maxStu, subscription_status: "TRIAL" });
        if (out.handover_slip) {
          $("handoverSlip").textContent = out.handover_slip;
          $("handoverBox").classList.remove("hidden");
          alert("Đã duyệt và mở đơn vị! Phiếu bàn giao đã sẵn sàng ở Tab 2 (Đơn vị & Thời hạn).");
        }
        await verifyAndLoadAll();
      } else if (act === "rejectLead") {
        const reason = prompt("Lý do từ chối yêu cầu đăng ký:", "Đã dùng thử trước đây / Chưa đủ thông tin");
        if (!reason) return;
        await api("POST", `/v1/platform/saas/leads/${encodeURIComponent(id)}/reject`, { reason });
        await verifyAndLoadAll();
      } else if (act === "confirmOrder") {
        const ref = prompt("Nhập mã giao dịch ngân hàng (có thể để trống):", "");
        if (ref === null) return;
        await api("POST", `/v1/platform/saas/orders/${encodeURIComponent(id)}/confirm`, { bank_tx_ref: ref });
        await verifyAndLoadAll();
      } else if (act === "rejectOrder") {
        const reason = prompt("Lý do từ chối đơn gia hạn:", "Chưa nhận được chuyển khoản");
        if (!reason) return;
        await api("POST", `/v1/platform/saas/orders/${encodeURIComponent(id)}/reject`, { reason });
        await verifyAndLoadAll();
      }
    } catch (err) { setStatus("Lỗi thao tác: " + err.message, "err"); }
  });

  $("btnSavePlan").addEventListener("click", async () => {
    try {
      const tType = $("plType").value;
      const allowed = new Set(getAllowedKeysForTenantType(tType));
      const checkedKeys = getCheckedFeatureKeys($("plFeaturesGrid"), "pl").filter(k => allowed.has(k));
      await api("POST", "/v1/platform/saas/plans", {
        plan_code: $("plCode").value.trim(),
        plan_name: $("plName").value.trim(),
        tenant_type: tType,
        is_trial: $("plIsTrial").value === "true",
        price_monthly_vnd: Number($("plPrice").value),
        default_days: Number($("plDays").value),
        max_students: Number($("plMaxStu").value),
        max_teachers: Number($("plMaxTea").value),
        max_campuses: Number($("plMaxCamp").value),
        feature_keys_json: checkedKeys,
        description: $("plDesc").value.trim()
      });
      setStatus(`Đã lưu gói dịch vụ (${tenantTypeLabel(tType)}) với ${checkedKeys.length} chức năng.`, "ok");
      await verifyAndLoadAll();
    } catch (err) { setStatus("Lỗi lưu gói: " + err.message, "err"); }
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
      setStatus("Đã lưu cấu hình Liên hệ, Ngân hàng & Dùng thử!", "ok");
      await verifyAndLoadAll();
    } catch (err) { setStatus("Lỗi lưu cấu hình: " + err.message, "err"); }
  });

  $("btnPreviewQr").addEventListener("click", renderVietQrPreview);
  $("qrPreviewPlan").addEventListener("change", () => { if ($("qrPreviewBox").innerHTML.trim()) renderVietQrPreview(); });
  $("qrPreviewMonths").addEventListener("change", () => { if ($("qrPreviewBox").innerHTML.trim()) renderVietQrPreview(); });
}

function boot() {
  $("saCloudUrl").value = readCloudUrl();
  state.cloudUrl = readCloudUrl();
  state.token = localStorage.getItem(JWT_KEY) || sessionStorage.getItem("es_cloud_jwt") || "";
  initEvents();
  if (state.token) verifyAndLoadAll();
  else showLoggedOut("Vui lòng đăng nhập tài khoản SuperAdmin ngay bên dưới.");
}

boot();