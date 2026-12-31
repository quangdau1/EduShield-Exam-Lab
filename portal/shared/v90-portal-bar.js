(function () {
  const pathname = String((window.location && window.location.pathname) || "").toLowerCase();
  const isLoginIndex = pathname.endsWith("/portal/") || pathname.endsWith("/portal/index.html") || pathname === "/index.html" || pathname === "/";
  if (isLoginIndex) return;
  if (document.getElementById("v90PortalBar")) return;

  const jwt = localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
  const isCenter = pathname.includes("v90-center.html");
  const isBilling = pathname.includes("goi-dich-vu.html");

  const bar = document.createElement("div");
  bar.id = "v90PortalBar";
  bar.style.cssText = "position:sticky;top:0;z-index:9998;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:8px 16px;background:linear-gradient(90deg,#0f172a,#1e3a8a);color:#f8fafc;font:600 13px/1.35 system-ui,-apple-system,sans-serif;border-bottom:2px solid #38bdf8;box-shadow:0 2px 10px rgba(15,23,42,.2)";

  const left = document.createElement("span");
  left.style.cssText = "display:flex;align-items:center;gap:8px";
  const dot = document.createElement("span");
  dot.style.cssText = "width:8px;height:8px;border-radius:50%;display:inline-block;background:" + (jwt ? "#22c55e" : "#f59e0b");
  const title = document.createElement("span");
  title.textContent = jwt ? "EduShield v9.0 • Đã kết nối phiên làm việc" : "EduShield v9.0 • Cổng Nhà trường";
  left.appendChild(dot);
  left.appendChild(title);

  const right = document.createElement("span");
  right.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
  const mkLink = (href, label, bg, bd) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = label;
    a.style.cssText = "color:#fff;padding:4px 11px;border-radius:6px;text-decoration:none;font-size:12.5px;border:1px solid " + bd + ";background:" + bg;
    return a;
  };

  if (jwt && !isCenter) right.appendChild(mkLink("./v90-center.html", "Trung tâm Nghiệp vụ", "#0284c7", "#38bdf8"));
  if (!isBilling) right.appendChild(mkLink("./goi-dich-vu.html", "Gói & Gia hạn", "#0f766e", "#2dd4bf"));
  right.appendChild(mkLink("./index.html", "← Cổng chính", "rgba(255,255,255,.14)", "rgba(255,255,255,.25)"));

  bar.appendChild(left);
  bar.appendChild(right);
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

// Dong bo dang xuat da tab cho cac trang phan he con
(function bindMultiTabLogoutGuard() {
  if (typeof window === "undefined" || window.__edushieldMultiTabGuardBound) return;
  window.__edushieldMultiTabGuardBound = true;
  const pathname = String((window.location && window.location.pathname) || "").toLowerCase();
  const isLoginIndex = pathname.endsWith("/portal/") || pathname.endsWith("/portal/index.html") || pathname === "/index.html" || pathname === "/";
  if (isLoginIndex) return;
  window.addEventListener("storage", function (ev) {
    if (!ev) return;
    if (ev.key === "edushield_v90_logout_ts" || (ev.key === "edushield_v90_jwt" && !ev.newValue)) {
      try { sessionStorage.removeItem("es_cloud_jwt"); } catch {}
      window.location.href = "./index.html";
    }
  });
})();
