(function () {
  if (document.getElementById("v90PortalBar")) return;
  const bar = document.createElement("div");
  bar.id = "v90PortalBar";
  bar.style.cssText = "position:sticky;top:0;z-index:9999;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:9px 16px;background:linear-gradient(90deg,#0f172a,#1e3a8a);color:#f8fafc;font:600 13px/1.35 system-ui,-apple-system,sans-serif;border-bottom:2px solid #38bdf8;box-shadow:0 2px 10px rgba(15,23,42,.25)";
  const jwt = localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
  const badgeColor = jwt ? "#22c55e" : "#f59e0b";
  const modeTxt = jwt ? "EduShield v9.0 • Cổng Nhà trường (Đã kết nối)" : "EduShield v9.0 • Cổng Nhà trường";
  const btnStyle = "color:#fff;background:rgba(255,255,255,.14);padding:4px 10px;border-radius:6px;text-decoration:none;border:1px solid rgba(255,255,255,.22)";
  bar.innerHTML = `<span style="display:flex;align-items:center;gap:8px"><span style="width:9px;height:9px;border-radius:50%;background:${badgeColor};display:inline-block"></span><span>${modeTxt}</span></span><span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><a href="./v90-center.html" style="${btnStyle};background:#0284c7;border-color:#38bdf8">Trung tâm v9.0</a><a href="./goi-dich-vu.html" style="${btnStyle};background:#0f766e;border-color:#2dd4bf">Gói &amp; Gia hạn</a><a href="./index.html" style="${btnStyle}">Cổng chính</a></span>`;
  document.body.prepend(bar);
})();

// v9.0 Tu dong nap thanh canh bao trang thai thue bao (An han / Het han / Tam khoa)
(function loadSubBanner() {
  if (typeof document === "undefined" || window.__edushieldSubBannerLoaded) return;
  if (document.querySelector('script[src*="v90-sub-banner.js"]')) return;
  const s = document.createElement("script");
  s.src = "./shared/v90-sub-banner.js?v=913";
  s.defer = true;
  document.head.appendChild(s);
})();
