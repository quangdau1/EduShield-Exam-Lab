(function () {
  if (document.getElementById("v90PortalBar")) return;
  const bar = document.createElement("div");
  bar.id = "v90PortalBar";
  bar.style.cssText = "position:sticky;top:0;z-index:9999;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:8px 14px;background:#0f172a;color:#f8fafc;font:600 12px/1.3 system-ui,sans-serif;border-bottom:1px solid #334155";
  const jwt = localStorage.getItem("edushield_v90_jwt") || sessionStorage.getItem("es_cloud_jwt") || "";
  const modeTxt = jwt ? "Cloud Core v9.0: JWT sẵn sàng" : "Cloud Core v9.0: Chế độ legacy/chưa đăng nhập 1 cửa";
  bar.innerHTML = `<span>${modeTxt}</span><span style="display:flex;gap:10px;flex-wrap:wrap"><a href="./index.html" style="color:#93c5fd;text-decoration:none">Cổng chính</a><a href="./superadmin.html" style="color:#fde68a;text-decoration:none">SuperAdmin</a></span>`;
  document.body.prepend(bar);
})();