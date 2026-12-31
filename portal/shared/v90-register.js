import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";
import { renderFeatureBadgesHtml, formatPlanPriceText, translateError } from "./v90-feature-catalog.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
let allPlans = [];

function getBase() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig;
  const cfg = typeof fn === "function" ? fn() : {};
  return String(cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}

function syncPlanDropdown() {
  const t = $("rgType").value;
  const filtered = allPlans.filter(p => p.tenant_type === t || p.tenant_type === "ANY");
  const list = filtered.length ? filtered : allPlans;
  $("rgPlan").innerHTML = list.map(p => `<option value="${esc(p.plan_code)}">${esc(p.plan_name)} — ${esc(formatPlanPriceText(p))}</option>`).join("");
  $("lblOrgName").textContent = t === "INDIVIDUAL" ? "Họ tên Giáo viên / Lớp dạy" : "Tên Trường / Trung tâm";
}

function renderPlanCards(plans) {
  const renderList = (arr) => arr.map(p => `
    <div style="border-bottom:1px solid #e2e8f0;padding:10px 0">
      <b>${esc(p.plan_name)}</b> — <b style="color:#0369a1">${esc(formatPlanPriceText(p))}</b><br/>
      <small>Quy mô gợi ý: tối đa ${p.max_students} HS • ${esc(p.description)}</small>
      <div style="margin-top:5px">${renderFeatureBadgesHtml(p.feature_keys_json)}</div>
    </div>
  `).join("");
  const orgs = plans.filter(p => p.tenant_type !== "INDIVIDUAL");
  const inds = plans.filter(p => p.tenant_type === "INDIVIDUAL");
  return `
    <div style="margin-bottom:14px">
      <div style="font-weight:800;font-size:13px;color:#0f172a;background:#e2e8f0;padding:5px 10px;border-radius:7px">A. Dành cho Tổ chức (Trường học / Trung tâm)</div>
      ${renderList(orgs)}
    </div>
    <div>
      <div style="font-weight:800;font-size:13px;color:#0f172a;background:#dbeafe;padding:5px 10px;border-radius:7px">B. Dành cho Giáo viên cá nhân</div>
      ${renderList(inds)}
    </div>
  `;
}

async function loadInfo() {
  try {
    const res = await fetch(getBase() + "/v1/public/platform-info", { cache: "no-store" });
    const d = await res.json();
    const rawZalo = String(d.zalo_contact || "").trim();
    const zaloHref = rawZalo ? (/^https?:\/\//i.test(rawZalo) ? rawZalo : (rawZalo.replace(/[^0-9]/g, "") ? "https://zalo.me/" + rawZalo.replace(/[^0-9]/g, "") : "")) : "";
    $("contactBody").innerHTML = `
      <div><b>${esc(d.provider_name || "EduShield")}</b></div>
      <div>Phụ trách: ${esc(d.contact_person || "-")}</div>
      <div>Đường dây nóng: ${d.hotline ? `<a href="tel:${esc(d.hotline)}"><b>${esc(d.hotline)}</b></a>` : "Chưa cập nhật"}</div>
      <div>Zalo: ${zaloHref ? `<a href="${esc(zaloHref)}" target="_blank" rel="noopener noreferrer"><b>${esc(d.zalo_contact)}</b></a>` : "Chưa cập nhật"}</div>
      <div>Email: ${d.support_email ? `<a href="mailto:${esc(d.support_email)}">${esc(d.support_email)}</a>` : "Chưa cập nhật"}</div>
      <div>Giờ hỗ trợ: ${esc(d.support_hours || "-")}</div>
      ${d.bank_account_no ? `<hr style="border:0;border-top:1px solid #e2e8f0;margin:10px 0"/><div><b>Thanh toán:</b> ${esc(d.bank_name)}<br/>Số TK: <b>${esc(d.bank_account_no)}</b><br/>Chủ TK: ${esc(d.bank_account_name)}</div>` : ""}
      ${d.invoice_note ? `<p style="font-size:12px;color:#475569;margin-top:8px">${esc(d.invoice_note)}</p>` : ""}
    `;
    allPlans = d.plans || [];
    syncPlanDropdown();
    $("publicPlans").innerHTML = renderPlanCards(allPlans);
  } catch (e) {
    $("contactBody").textContent = "Không tải được thông tin liên hệ: " + translateError(e.message);
  }
}

$("rgType").addEventListener("change", syncPlanDropdown);

$("btnSubmitReg").addEventListener("click", async () => {
  const box = $("rgResult");
  box.innerHTML = "<div class='status'>Đang gửi thông tin đăng ký...</div>";
  try {
    const res = await fetch(getBase() + "/v1/public/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        tenant_type: $("rgType").value,
        desired_plan_code: $("rgPlan").value,
        org_name: $("rgOrgName").value.trim(),
        prov_id: $("rgProv").value.trim(),
        expected_students: Number($("rgStu").value),
        contact_name: $("rgContact").value.trim(),
        contact_phone: $("rgPhone").value.trim(),
        contact_email: $("rgEmail").value.trim(),
        note: $("rgNote").value.trim()
      })
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("HTTP " + res.status));
    if (out.mode === "AUTO_ACTIVATED") {
      box.innerHTML = `<div class="status ok"><b>Kích hoạt dùng thử thành công!</b> Bạn có thể đăng nhập ngay bằng thông tin bên dưới:</div><pre>${esc(out.handover_slip)}</pre><a href="./v90-center.html" style="display:inline-block;margin-top:8px;font-weight:700">→ Vào Cổng Nhà trường đăng nhập ngay</a>`;
    } else {
      box.innerHTML = `<div class="status ${out.duplicate_blocked_auto_trial ? "warn" : "ok"}"><b>${esc(out.message)}</b></div>`;
    }
  } catch (e) {
    box.innerHTML = `<div class="status err">Lỗi gửi đăng ký: ${esc(translateError(e.message))}</div>`;
  }
});

loadInfo();