function isSafeVietQrUrl(u) { return String(u || "").trim().startsWith("https://img.vietqr.io/"); }
import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";
import { renderFeatureBadgesHtml, translateStatus, tenantTypeLabel, formatPlanPriceText, translateError } from "./v90-feature-catalog.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
let matchedPlans = [];

function getBase() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig;
  const cfg = typeof fn === "function" ? fn() : {};
  return String(cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}
function getJwt() {
  return localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
}

function updatePriceSuggestion() {
  const p = matchedPlans.find(x => x.plan_code === $("blPlan").value);
  const m = Number($("blMonths").value || 1);
  if (!p) { $("blPriceCalc").textContent = "Chưa có gói phù hợp."; return; }
  const suggested = Number(p.price_monthly_vnd || 0) * m;
  $("blAmount").value = suggested;
  const days = m === 12 ? 365 : m * 30;
  $("blPriceCalc").innerHTML = `
    <div>Thời hạn cộng thêm: <b>+${days} ngày</b> • Mức giá gói: <b>${esc(formatPlanPriceText(p))}</b></div>
    <div style="font-size:12.5px;color:#475569;margin-top:3px">Bạn có thể giữ số tiền gợi ý hoặc chỉnh lại đúng số tiền đã thỏa thuận với Ban Quản trị (để 0 để tạo mã QR mở).</div>
    <div style="margin-top:6px">${renderFeatureBadgesHtml(p.feature_keys_json)}</div>
  `;
}

async function loadBilling() {
  const jwt = getJwt();
  if (!jwt) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Vui lòng đăng nhập tại Cổng Nhà trường trước khi xem gói và tạo đơn gia hạn.";
    return;
  }
  try {
    const res = await fetch(getBase() + "/v1/billing/subscription", { headers: { authorization: "Bearer " + jwt }, cache: "no-store" });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || ("HTTP " + res.status));
    const s = d.subscription || {};
    const p = d.provider || {};
    const tenantType = s.tenant_type === "INDIVIDUAL" ? "INDIVIDUAL" : "ORGANIZATION";
    const typeText = tenantTypeLabel(tenantType);
    const st = translateStatus(s.effective_status);
    $("blStatus").className = "status ok";
    $("blStatus").textContent = `Đơn vị: ${s.school_name || s.school_id} (${typeText}) • Trạng thái: ${st.label} • Còn ${s.days_left} ngày`;
    $("blPlanLabel").textContent = `Chọn gói dành riêng cho ${typeText}`;
    $("blSubInfo").innerHTML = `
      <div><b>${esc(s.school_name)}</b> (${esc(s.school_code)}) • ${esc(typeText)}</div>
      <div>Trạng thái: <b>${esc(st.label)}</b></div>
      <div>Hạn sử dụng đến: <b>${s.expires_at ? new Date(s.expires_at).toLocaleDateString("vi-VN") : "-"}</b> (Còn <b>${s.days_left}</b> ngày)</div>
      <div>Hạn mức: <b>${s.max_students || 0} học sinh</b> • ${s.max_teachers || 0} giáo viên • ${s.max_campuses || 1} cơ sở</div>
    `;
    $("blProviderInfo").innerHTML = `
      <div><b>${esc(p.provider_name)}</b> — ${esc(p.contact_person)}</div>
      <div>Đường dây nóng: <b>${esc(p.hotline || "-")}</b> • Zalo: <b>${esc(p.zalo_contact || "-")}</b></div>
      <div>Email: ${esc(p.support_email || "-")} • ${esc(p.support_hours || "")}</div>
      <div>Ngân hàng: <b>${esc(p.bank_name)}</b> • Số TK: <b>${esc(p.bank_account_no || "Chưa cấu hình")}</b> (${esc(p.bank_account_name || "")})</div>
    `;
    const allPaid = (p.plans || []).filter(pl => !pl.is_trial);
    matchedPlans = allPaid.filter(pl => pl.tenant_type === tenantType || pl.tenant_type === "ANY");
    if (!matchedPlans.length) matchedPlans = allPaid;
    $("blPlan").innerHTML = matchedPlans.map(pl => `<option value="${esc(pl.plan_code)}">${esc(pl.plan_name)} — ${esc(formatPlanPriceText(pl))}</option>`).join("");
    updatePriceSuggestion();

    $("blOrders").innerHTML = (d.orders || []).map(o => {
      const ost = translateStatus(o.status);
      return `<tr><td><b>${esc(o.order_code)}</b></td><td>${esc(o.plan_code)} (+${o.add_days} ngày)</td><td>${Number(o.amount_vnd) > 0 ? Number(o.amount_vnd).toLocaleString("vi-VN") + " đ" : "Thỏa thuận / Mở"}</td><td><code>${esc(o.transfer_memo)}</code></td><td><b>${esc(ost.label)}</b></td></tr>`;
    }).join("") || "<tr><td colspan='5' style='text-align:center;color:#64748b'>Chưa có đơn gia hạn nào.</td></tr>";
  } catch (e) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Lỗi tải thông tin gói: " + translateError(e.message);
  }
}

$("blPlan").addEventListener("change", updatePriceSuggestion);
$("blMonths").addEventListener("change", updatePriceSuggestion);

$("btnCreateOrder").addEventListener("click", async () => {
  try {
    const customAmount = Math.max(0, Number($("blAmount").value || 0));
    const res = await fetch(getBase() + "/v1/billing/orders", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + getJwt() },
      body: JSON.stringify({
        plan_code: $("blPlan").value,
        months: Number($("blMonths").value),
        amount_vnd: customAmount,
        proof_ref: $("blProof").value.trim()
      })
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("HTTP " + res.status));
    const o = out.order;
    $("blQrBox").innerHTML = `
      <div style="padding:12px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc">
        <div>Mã đơn: <b>${esc(o.order_code)}</b> • Số tiền: <b style="color:#16a34a">${Number(o.amount_vnd) > 0 ? Number(o.amount_vnd).toLocaleString("vi-VN") + " đ" : "Nhập số tiền thỏa thuận khi quét"}</b></div>
        <div>Nội dung chuyển khoản: <code>${esc(o.transfer_memo)}</code></div>
        ${isSafeVietQrUrl(o.vietqr_url) ? `<img src="${esc(o.vietqr_url)}" alt="Mã VietQR" style="max-width:230px;margin-top:8px;border-radius:8px;border:1px solid #e2e8f0" />` : "<p>Ban Quản trị chưa cấu hình số tài khoản ngân hàng.</p>"}
      </div>
    `;
    await loadBilling();
  } catch (e) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Lỗi tạo đơn: " + translateError(e.message);
  }
});

loadBilling();