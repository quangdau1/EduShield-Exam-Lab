import * as cloudClient from "./cloud-core-client.js";
import { DEFAULT_V7_CLOUD_URL } from "./v7-config.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

function getBase() {
  const fn = cloudClient.getCloudCoreConfig || cloudClient.loadCloudCoreConfig;
  const cfg = typeof fn === "function" ? fn() : {};
  return String(cfg.cloudUrl || DEFAULT_V7_CLOUD_URL || "").trim().replace(/\/+$/, "");
}
function getJwt() {
  return localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
}

async function loadBilling() {
  const jwt = getJwt();
  if (!jwt) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Vui lòng đăng nhập tại Trung tâm v9.0 trước khi xem gói và tạo đơn gia hạn.";
    return;
  }
  try {
    const res = await fetch(getBase() + "/v1/billing/subscription", { headers: { authorization: "Bearer " + jwt }, cache: "no-store" });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || ("HTTP " + res.status));
    const s = d.subscription || {};
    const p = d.provider || {};
    $("blStatus").className = "status ok";
    $("blStatus").textContent = `Đơn vị: ${s.school_name || s.school_id} • Trạng thái: ${s.effective_status} • Còn ${s.days_left} ngày`;
    $("blSubInfo").innerHTML = `
      <div><b>${esc(s.school_name)}</b> (${esc(s.school_code)})</div>
      <div>Gói: <code>${esc(s.plan_code)}</code> • Trạng thái: <b>${esc(s.effective_status)}</b></div>
      <div>Hạn sử dụng: <b>${s.expires_at ? new Date(s.expires_at).toLocaleDateString("vi-VN") : "-"}</b> (Còn <b>${s.days_left}</b> ngày)</div>
      <div>Hạn mức: <b>${s.max_students || 0} HS</b> • ${s.max_teachers || 0} GV • ${s.max_campuses || 1} điểm trường</div>
    `;
    $("blProviderInfo").innerHTML = `
      <div>${esc(p.provider_name)} — ${esc(p.contact_person)}</div>
      <div>Hotline: <b>${esc(p.hotline || "-")}</b> • Zalo: <b>${esc(p.zalo_contact || "-")}</b></div>
      <div>Email: ${esc(p.support_email || "-")} • ${esc(p.support_hours || "")}</div>
      <div>Ngân hàng: <b>${esc(p.bank_name)}</b> • STK: <b>${esc(p.bank_account_no || "Chưa cấu hình")}</b> (${esc(p.bank_account_name || "")})</div>
    `;
    const paidPlans = (p.plans || []).filter(pl => !pl.is_trial);
    $("blPlan").innerHTML = paidPlans.map(pl => `<option value="${esc(pl.plan_code)}">${esc(pl.plan_name)} — ${Number(pl.price_monthly_vnd).toLocaleString("vi-VN")} đ/tháng</option>`).join("");
    $("blOrders").innerHTML = (d.orders || []).map(o => `
      <tr><td><b>${esc(o.order_code)}</b></td><td>${esc(o.plan_code)} (+${o.add_days}d)</td><td>${Number(o.amount_vnd).toLocaleString("vi-VN")} đ</td><td><code>${esc(o.transfer_memo)}</code></td><td><b>${esc(o.status)}</b></td></tr>
    `).join("") || "<tr><td colspan='5'>Chưa có đơn gia hạn nào.</td></tr>";
  } catch (e) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Lỗi tải thông tin gói: " + e.message;
  }
}

$("btnCreateOrder").addEventListener("click", async () => {
  try {
    const res = await fetch(getBase() + "/v1/billing/orders", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + getJwt() },
      body: JSON.stringify({ plan_code: $("blPlan").value, months: Number($("blMonths").value), proof_ref: $("blProof").value.trim() })
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("HTTP " + res.status));
    const o = out.order;
    $("blQrBox").innerHTML = `
      <div style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc">
        <div>Mã đơn: <b>${esc(o.order_code)}</b> • Số tiền: <b>${Number(o.amount_vnd).toLocaleString("vi-VN")} đ</b></div>
        <div>Nội dung CK: <code>${esc(o.transfer_memo)}</code></div>
        ${o.vietqr_url ? `<img src="${esc(o.vietqr_url)}" alt="VietQR" style="max-width:230px;margin-top:8px;border-radius:8px" />` : "<p>Chưa cấu hình STK ngân hàng nhận tiền ở SuperAdmin.</p>"}
      </div>
    `;
    await loadBilling();
  } catch (e) {
    $("blStatus").className = "status err";
    $("blStatus").textContent = "Lỗi tạo đơn: " + e.message;
  }
});

loadBilling();