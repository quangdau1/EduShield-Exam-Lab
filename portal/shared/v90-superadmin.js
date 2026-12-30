// EduShield v9.0 — SuperAdmin Portal Controller (Multi-School, Inter-Level, Campuses, 4-Tier Feature Flags)
import { getCloudCoreConfig } from "./cloud-core-client.js";

const $ = (id) => document.getElementById(id);
const state = { cloudUrl: "", token: "", schools: [], catalog: [], rules: [] };

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[c]));
}

function showStatus(msg, ok = true) {
  const el = $("saStatus");
  if (!el) return;
  el.textContent = msg;
  el.className = "sa-status show " + (ok ? "ok" : "err");
}

function loadSession() {
  const cfg = getCloudCoreConfig();
  state.cloudUrl = String(cfg.cloudUrl || window.location.origin).replace(/\/+$/, "");
  state.token = localStorage.getItem("edushield_v90_jwt") || cfg.manualJwt || sessionStorage.getItem("es_cloud_jwt") || "";
}

async function api(method, pathUrl, body) {
  const headers = { "content-type": "application/json" };
  if (state.token) headers.authorization = "Bearer " + state.token;
  const res = await fetch(state.cloudUrl + pathUrl, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP_" + res.status));
  return data;
}

function fillSchoolSelects() {
  const opts = state.schools.map(s => `<option value="${esc(s.school_id)}">${esc(s.school_code)} — ${esc(s.school_name)}</option>`).join("");
  for (const id of ["selCampusSchool", "selCheckSchool", "selAccSchool"]) {
    const el = $(id);
    if (el) el.innerHTML = opts || "<option value=\"\">-- Chưa có trường --</option>";
  }
  const ffSch = $("selFfSchool");
  if (ffSch) ffSch.innerHTML = "<option value=\"\">(Không gắn trường — cấp Sở/Phòng)</option>" + opts;
}

function renderSchools() {
  const tb = $("tbSchools");
  if (!tb) return;
  if (!state.schools.length) { tb.innerHTML = "<tr><td colspan=\"4\">Chưa có trường nào.</td></tr>"; return; }
  tb.innerHTML = state.schools.map(s => {
    const pr = s.proctor_rules_json || { small_count: 1, standard_count: 2, large_count: 3 };
    const lvText = (s.school_levels || []).join(", ");
    const grades = (s.grades || []).join(",");
    return `<tr>`
      + `<td><strong>${esc(s.school_code)}</strong><br>${esc(s.school_name)}<br><small style="color:#64748b">${esc(s.school_id)}</small></td>`
      + `<td>${esc(lvText)}<br><small>Khối: ${esc(grades)}</small></td>`
      + `<td>${esc(pr.small_count)} / ${esc(pr.standard_count)} / ${esc(pr.large_count)} GT</td>`
      + `<td>${(s.campuses || []).length} điểm</td>`
      + `</tr>`;
  }).join("");
}

async function loadCampusesForSelected() {
  const sid = $("selCampusSchool")?.value;
  const tb = $("tbCampuses");
  if (!sid || !tb) return;
  const out = await api("GET", "/v1/platform/campuses?school_id=" + encodeURIComponent(sid));
  const list = out.campuses || [];
  tb.innerHTML = list.map(c => `<tr><td><strong>${esc(c.campus_id)}</strong></td><td>${esc(c.campus_name)}</td><td>${esc(c.address || "-")}</td><td>${c.is_main ? "<span class=\"sa-badge b-allow\">Điểm chính</span>" : "Điểm lẻ"}</td></tr>`).join("") || "<tr><td colspan=\"4\">Chưa có điểm trường.</td></tr>";
}

function renderFeatureCatalogAndRules() {
  const selKey = $("selFfKey");
  if (selKey) {
    selKey.innerHTML = state.catalog.map(f => `<option value="${esc(f.key)}">${esc(f.key)} — ${esc(f.label)}</option>`).join("");
  }
  const tb = $("tbFfRules");
  if (!tb) return;
  const clsMap = { ALLOW: "b-allow", DENY: "b-deny", ALLOW_PILOT: "b-pilot", INHERIT: "b-inherit" };
  tb.innerHTML = state.rules.map(r => `<tr><td>${esc(r.scope_level)}</td><td><code>${esc(r.scope_id)}</code></td><td>${esc(r.feature_key)}</td><td><span class="sa-badge ${clsMap[r.rule_state] || "b-inherit"}">${esc(r.rule_state)}</span></td></tr>`).join("") || "<tr><td colspan=\"4\">Đang áp dụng mặc định hệ thống.</td></tr>";
}

async function refreshAll() {
  loadSession();
  if (!state.token) { showStatus("Vui lòng đăng nhập tài khoản SuperAdmin tại Cổng chính trước.", false); return; }
  try {
    const me = await api("GET", "/v1/auth/me");
    $("saIdentity").textContent = `${me.user.display_name || me.user.email} (${(me.user.scopes || []).join(", ")}) — ${state.cloudUrl}`;
    const [scRes, catRes, ruleRes] = await Promise.all([
      api("GET", "/v1/platform/schools"),
      api("GET", "/v1/platform/features/catalog"),
      api("GET", "/v1/platform/feature-flags")
    ]);
    state.schools = scRes.schools || [];
    state.catalog = catRes.features || [];
    state.rules = ruleRes.rules || [];
    fillSchoolSelects();
    renderSchools();
    renderFeatureCatalogAndRules();
    await loadCampusesForSelected();
    showStatus(`Đã đồng bộ ${state.schools.length} trường và ${state.rules.length} luật phân quyền.`, true);
  } catch (err) {
    showStatus("Lỗi đồng bộ SuperAdmin: " + err.message, false);
  }
}

function bindEvents() {
  document.querySelectorAll(".sa-tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sa-tab").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".sa-pane").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      const pane = $(btn.dataset.pane);
      if (pane) pane.classList.add("active");
    });
  });
  $("btnSaRefresh")?.addEventListener("click", refreshAll);
  $("selCampusSchool")?.addEventListener("change", () => loadCampusesForSelected().catch(e => showStatus(e.message, false)));

  $("frmCreateSchool")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const levels = [...document.querySelectorAll("input[name=schLevel]:checked")].map(x => x.value);
      await api("POST", "/v1/platform/schools", {
        school_code: $("inpSchCode").value,
        school_name: $("inpSchName").value,
        prov_id: $("inpProvId").value,
        ward_id: $("inpWardId").value,
        main_campus_name: $("inpMainCampus").value,
        school_levels: levels,
        allow_cross_campus: $("chkCrossCampus").checked,
        allow_cross_level_proctor: $("chkCrossLevel").checked,
        proctor_rules_json: {
          small_max: Number($("inpSmallMax").value), small_count: Number($("inpSmallCnt").value),
          standard_count: Number($("inpStdCnt").value), large_min: Number($("inpLargeMin").value),
          large_count: Number($("inpLargeCnt").value)
        }
      });
      $("frmCreateSchool").reset();
      await refreshAll();
      showStatus("Đã tạo trường thành công.", true);
    } catch (err) { showStatus("Không thể tạo trường: " + err.message, false); }
  });

  $("frmCampus")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("POST", "/v1/platform/campuses", {
        school_id: $("selCampusSchool").value,
        campus_id: $("inpCampId").value,
        campus_name: $("inpCampName").value,
        address: $("inpCampAddr").value,
        sort_order: Number($("inpCampOrder").value),
        is_main: $("chkCampMain").checked
      });
      await loadCampusesForSelected();
      showStatus("Đã lưu điểm trường.", true);
    } catch (err) { showStatus("Lỗi lưu điểm trường: " + err.message, false); }
  });

  $("frmFeatureRule")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const scLv = $("selFfScope").value;
      const schId = $("selFfSchool").value || null;
      await api("PUT", "/v1/platform/feature-flags", {
        scope_level: scLv, scope_id: $("inpFfScopeId").value, school_id: schId,
        feature_key: $("selFfKey").value, rule_state: $("selFfState").value, note: $("inpFfNote").value
      });
      await refreshAll();
      showStatus("Đã cập nhật luật Feature Flag 4 tầng.", true);
    } catch (err) { showStatus("Lỗi cập nhật luật: " + err.message, false); }
  });

  $("btnCheckEff")?.addEventListener("click", async () => {
    try {
      const qs = new URLSearchParams({ school_id: $("selCheckSchool").value || "", uid: $("inpCheckUid").value || "" });
      const out = await api("GET", "/v1/platform/features/effective?" + qs.toString());
      const rows = Object.values(out.details || {}).map(d => `<div><code>${esc(d.key)}</code>: <strong>${d.enabled ? "BẬT" : "TẮT"}</strong> <small>(nguồn: ${esc(d.source)}${d.locked_by ? ", khóa bởi: " + esc(d.locked_by) : ""})</small></div>`).join("");
      $("boxEffResult").innerHTML = rows || "Không có dữ liệu.";
    } catch (err) { showStatus("Lỗi tra cứu: " + err.message, false); }
  });

  $("frmCreateAccount")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const roles = {};
      document.querySelectorAll("input[name=accRole]:checked").forEach(x => { roles[x.value] = true; });
      const res = await api("POST", "/v1/auth/accounts", {
        school_id: $("selAccSchool").value,
        display_name: $("inpAccName").value,
        email: $("inpAccEmail").value,
        password: $("inpAccPass").value,
        roles
      });
      $("frmCreateAccount").reset();
      showStatus(`Đã tạo tài khoản ${res.account.email} (UID: ${res.account.uid}).`, true);
    } catch (err) { showStatus("Lỗi tạo tài khoản: " + err.message, false); }
  });

  $("frmAdminReset")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const out = await api("POST", "/v1/auth/admin/issue-reset-code", { target_uid: $("inpResetUid").value.trim() });
      $("boxResetOut").innerHTML = `<div class="sa-status show ok">Mã đặt lại 1 lần cho <strong>${esc(out.email)}</strong>: <code style="font-size:16px">${esc(out.one_time_code)}</code> (hết hạn: ${esc(out.expires_at)})</div>`;
    } catch (err) { showStatus("Lỗi phát mã reset: " + err.message, false); }
  });
}

bindEvents();
refreshAll();
