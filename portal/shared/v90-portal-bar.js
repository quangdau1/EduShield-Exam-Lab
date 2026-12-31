(function () {
  if (document.getElementById("v90PortalBar")) return;
  const bar = document.createElement("div");
  bar.id = "v90PortalBar";
  bar.style.cssText = "position:sticky;top:0;z-index:9999;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:9px 16px;background:linear-gradient(90deg,#0f172a,#1e3a8a);color:#f8fafc;font:600 13px/1.35 system-ui,-apple-system,sans-serif;border-bottom:2px solid #38bdf8;box-shadow:0 2px 10px rgba(15,23,42,.25)";
  const jwt = localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
  const badgeColor = jwt ? "#22c55e" : "#f59e0b";
  const modeTxt = jwt ? "EduShield v9.0 • Đã kết nối JWT Cloud Core" : "EduShield v9.0 • Sẵn sàng (chưa đăng nhập 1 cửa)";
  const btnStyle = "color:#fff;background:rgba(255,255,255,.14);padding:4px 10px;border-radius:6px;text-decoration:none;border:1px solid rgba(255,255,255,.22)";
  bar.innerHTML = `<span style="display:flex;align-items:center;gap:8px"><span style="width:9px;height:9px;border-radius:50%;background:${badgeColor};display:inline-block"></span><span>${modeTxt}</span></span><span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><a href="./v90-center.html" style="${btnStyle};background:#0284c7;border-color:#38bdf8">Trung tâm v9.0</a><a href="./superadmin.html" style="${btnStyle};background:#b45309;border-color:#fbbf24">SuperAdmin Đa trường</a><a href="./index.html" style="${btnStyle}">Cổng chính</a></span>`;
  document.body.prepend(bar);
})();
