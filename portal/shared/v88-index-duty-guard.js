// EduShield v8.8 Stage C2 — Hien thanh Khoa Vai tro Dong (PROCTOR_DUTY_LOCK) ngay tren Cong chinh
import { CloudCoreClient } from "./cloud-core-client.js";
import { escapeHtml } from "./rbac.js";

async function checkIndexDutyLock() {
  try {
    const client = new CloudCoreClient();
    const authRes = await client.ensureFirebaseAuth({ timeoutMs: 3000 });
    if (!authRes.ok || !client.jwt) return;
    const st = await client.getMyProctorDuty();
    if (!st || !st.locked || !st.active_duty) return;

    const grid = document.getElementById("moduleGrid");
    if (!grid) return;
    if (!document.getElementById("idxDutyBanner")) {
      const b = document.createElement("div");
      b.id = "idxDutyBanner";
      b.className = "alert alert-err";
      b.style.cssText = "border:2px solid #dc2626;background:#fef2f2;color:#991b1b;font-weight:700;margin-bottom:14px";
      b.innerHTML = `🔒 <b>ĐANG TRONG CA COI THI (${escapeHtml(st.active_duty.room_label || st.active_duty.vault_id)}):</b> Hệ thống đã kích hoạt <b>Khóa Vai trò Động</b> — các phân hệ Ngân hàng đề, Kiểm tra nhanh và Báo cáo tạm khóa cho tới khi Hội đồng kết thúc ca thi. Hãy vào <b>Trạm Giám thị</b> để coi thi.`;
      grid.insertAdjacentElement("beforebegin", b);
    }
    grid.querySelectorAll(".mod-card").forEach(card => {
      const link = card.querySelector("a[href]");
      const href = link ? link.getAttribute("href") : "";
      const allowedDuringDuty = href.includes("giamthi.html") || href.includes("trungtam-v7.html");
      if (!allowedDuringDuty) {
        card.style.opacity = "0.45";
        card.style.pointerEvents = "none";
        if (link) link.textContent = "🔒 Tạm khóa khi coi thi";
      }
    });
  } catch {}
}

setTimeout(checkIndexDutyLock, 1200);
