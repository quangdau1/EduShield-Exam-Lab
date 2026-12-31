// EduShield v9.0 — Thanh canh bao trang thai thue bao (An han / Het han / Tam khoa / Vuot han muc)
(function () {
  if (typeof window === "undefined" || window.__edushieldSubBannerLoaded) return;
  window.__edushieldSubBannerLoaded = true;

  const BANNER_ID = "es-v90-sub-status-banner";
  const STYLES = {
    GRACE: {
      bg: "#fef3c7",
      border: "#f59e0b",
      text: "#92400e",
      badge: "ĐANG ÂN HẠN",
      btnBg: "#d97706"
    },
    EXPIRED: {
      bg: "#ffedd5",
      border: "#ea580c",
      text: "#9a3412",
      badge: "HẾT HẠN — CHỈ ĐỌC",
      btnBg: "#ea580c"
    },
    SUSPENDED: {
      bg: "#fee2e2",
      border: "#dc2626",
      text: "#991b1b",
      badge: "ĐANG TẠM KHÓA",
      btnBg: "#dc2626"
    },
    QUOTA: {
      bg: "#fef2f2",
      border: "#ef4444",
      text: "#991b1b",
      badge: "VƯỢT HẠN MỨC HỌC SINH",
      btnBg: "#dc2626"
    }
  };

  function buildMessage(kind, info) {
    const days = Number(info && info.daysLeft);
    if (kind === "GRACE") {
      const over = Number.isFinite(days) && days < 0 ? Math.abs(days) : 0;
      return over > 0
        ? "Gói dịch vụ đã quá hạn " + over + " ngày và đang trong thời gian ân hạn. Hệ thống vẫn hoạt động bình thường — vui lòng gia hạn sớm để không bị gián đoạn."
        : "Gói dịch vụ đang trong thời gian ân hạn. Vui lòng gia hạn sớm để duy trì đầy đủ tính năng.";
    }
    if (kind === "EXPIRED") {
      return "Gói dịch vụ đã hết hạn. Hệ thống đã tự động chuyển sang chế độ chỉ đọc (vẫn tra cứu và xuất dữ liệu được, tạm khóa thao tác ghi mới).";
    }
    if (kind === "SUSPENDED") {
      const r = info && info.reason ? " Lý do: " + String(info.reason) : "";
      return "Tài khoản đơn vị hiện đang bị tạm khóa." + r;
    }
    if (kind === "QUOTA") {
      const maxS = info && info.max_students ? String(info.max_students) : "?";
      const proj = info && info.projected_students ? String(info.projected_students) : "?";
      return "Danh sách học sinh dự kiến (" + proj + ") vượt quá hạn mức gói hiện tại (" + maxS + " học sinh). Vui lòng nâng cấp gói dịch vụ.";
    }
    return "";
  }

  function renderBanner(kind, info) {
    if (!STYLES[kind] || typeof document === "undefined" || !document.body) return;
    const st = STYLES[kind];
    let el = document.getElementById(BANNER_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BANNER_ID;
      el.setAttribute("role", "alert");
      document.body.insertBefore(el, document.body.firstChild);
    }
    while (el.firstChild) el.removeChild(el.firstChild);

    el.style.cssText = [
      "position:sticky", "top:0", "z-index:9999", "width:100%", "box-sizing:border-box",
      "display:flex", "flex-wrap:wrap", "align-items:center", "justify-content:space-between",
      "gap:10px", "padding:10px 16px", "font-family:system-ui,-apple-system,sans-serif",
      "font-size:13.5px", "line-height:1.45",
      "background:" + st.bg, "color:" + st.text, "border-bottom:2px solid " + st.border
    ].join(";");

    const left = document.createElement("div");
    left.style.cssText = "display:flex;align-items:center;gap:8px;flex:1;min-width:240px;";

    const badge = document.createElement("span");
    badge.textContent = st.badge;
    badge.style.cssText = "display:inline-block;padding:2px 8px;border-radius:999px;font-weight:700;font-size:11.5px;background:" + st.border + ";color:#fff;white-space:nowrap;";

    const msg = document.createElement("span");
    msg.textContent = buildMessage(kind, info);

    left.appendChild(badge);
    left.appendChild(msg);
    el.appendChild(left);

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;align-items:center;gap:8px;";

    if (!String(window.location && window.location.pathname || "").includes("goi-dich-vu.html")) {
      const link = document.createElement("a");
      link.href = "./goi-dich-vu.html";
      link.textContent = "Gia hạn / Nâng gói ngay";
      link.style.cssText = "display:inline-block;padding:6px 12px;border-radius:6px;font-weight:600;font-size:12.5px;text-decoration:none;background:" + st.btnBg + ";color:#fff;white-space:nowrap;";
      actions.appendChild(link);
    }

    if (kind === "GRACE" || kind === "QUOTA") {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = "Ẩn";
      closeBtn.style.cssText = "padding:5px 10px;border-radius:6px;border:1px solid " + st.border + ";background:transparent;color:" + st.text + ";cursor:pointer;font-size:12px;";
      closeBtn.addEventListener("click", function () { if (el && el.parentNode) el.parentNode.removeChild(el); });
      actions.appendChild(closeBtn);
    }

    el.appendChild(actions);
  }

  function clearBanner() {
    const el = typeof document !== "undefined" ? document.getElementById(BANNER_ID) : null;
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = async function () {
      const res = await origFetch.apply(this, arguments);
      try {
        const subStatus = res && res.headers ? String(res.headers.get("X-EduShield-Subscription-Status") || "").toUpperCase() : "";
        const daysLeft = res && res.headers ? res.headers.get("X-EduShield-Days-Left") : null;
        if (subStatus === "GRACE" || subStatus === "EXPIRED" || subStatus === "SUSPENDED") {
          renderBanner(subStatus, { daysLeft });
        } else if (subStatus === "ACTIVE") {
          clearBanner();
        }
        if (res && (res.status === 402 || res.status === 403)) {
          const clone = res.clone();
          clone.json().then(function (data) {
            if (!data || !data.error) return;
            if (data.error === "SUBSCRIPTION_EXPIRED") renderBanner("EXPIRED", { daysLeft: data.days_left });
            else if (data.error === "TENANT_SUSPENDED") renderBanner("SUSPENDED", { reason: data.reason });
            else if (data.error === "STUDENT_QUOTA_EXCEEDED") renderBanner("QUOTA", data);
          }).catch(function () {});
        }
      } catch (_) {}
      return res;
    };
  }

  window.__edushieldSubBanner = { renderBanner, clearBanner };
})();
