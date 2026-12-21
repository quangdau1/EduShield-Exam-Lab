import { escapeHtml } from "./rbac.js";
const $ = id => document.getElementById(id);

function paintHeatmap(tbodyId, pctCol) {
  const tb = $(tbodyId);
  if (!tb) return;
  [...tb.querySelectorAll("tr")].forEach(tr => {
    const tds = tr.querySelectorAll("td");
    if (!tds || tds.length <= pctCol) return;
    const cell = tds[pctCol];
    const m = (cell.textContent || "").match(/(\d{1,3})\s*%/);
    if (!m) return;
    const pct = Math.max(0, Math.min(100, Number(m[1])));
    const bg = pct < 50 ? "#fef2f2" : (pct < 70 ? "#fffbeb" : "#f0fdf4");
    const col = pct < 50 ? "#dc2626" : (pct < 70 ? "#d97706" : "#16a34a");
    tr.style.background = bg;
    tds[0].style.borderLeft = `4px solid ${col}`;
    if (!cell.dataset.hm) {
      cell.dataset.hm = "1";
      cell.innerHTML = `<div style="display:flex;align-items:center;gap:6px"><b style="min-width:36px;color:${col}">${pct}%</b><div style="flex:1;min-width:52px;height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden"><div style="width:${pct}%;height:100%;background:${col}"></div></div></div>`;
    }
  });
}

["tblTopics:2", "tblItems:3"].forEach(spec => {
  const [id, col] = spec.split(":");
  const el = $(id);
  if (!el) return;
  const run = () => paintHeatmap(id, Number(col));
  run();
  new MutationObserver(run).observe(el, { childList: true });
});

function printSlipsA4() {
  const cls = ($("hrClass") && $("hrClass").value) || "";
  const thead = $("hrThead"), tbody = $("hrTbody");
  if (!thead || !tbody) return;
  const hs = [...thead.querySelectorAll("th")].map(x => (x.textContent || "").trim());
  const rows = [...tbody.querySelectorAll("tr")].map(tr =>
    [...tr.querySelectorAll("td")].map(td => ({ t: (td.textContent || "").trim(), h: td.innerHTML }))
  ).filter(r => r.length >= 6);
  if (!rows.length) { alert("Chưa có dữ liệu học sinh để in phiếu."); return; }

  const cySel = $("selCycle");
  const cyTxt = (cySel && cySel.selectedOptions[0]) ? cySel.selectedOptions[0].textContent.trim() : "";
  const subHs = hs.slice(4, Math.max(4, hs.length - 3));
  const today = new Date().toLocaleDateString("vi-VN");

  const slips = rows.map(c => {
    const sRows = subHs.map((sh, i) => {
      const cell = c[4 + i];
      const num = cell ? cell.t.match(/^\d+(?:\.\d+)?/) : null;
      const weak = num && Number(num[0]) < 5;
      return `<tr><td style="text-align:left;font-weight:600">${escapeHtml(sh)}</td><td style="text-align:center;font-weight:700;color:${weak ? "#b91c1c" : "#0f172a"}">${cell ? cell.h : "—"}</td></tr>`;
    }).join("");
    return `<div class="slip"><div class="sh"><b>PHIẾU BÁO KẾT QUẢ — LỚP ${escapeHtml(cls)}</b><br/><small>${escapeHtml(cyTxt)} • ${today}</small></div>
      <div class="st">Họ tên: <b>${escapeHtml(c[2]?.t || "")}</b> | SBD: <b>${escapeHtml(c[1]?.t || "")}</b> | NS: <b>${escapeHtml(c[3]?.t || "—")}</b></div>
      <table><thead><tr><th style="text-align:left">Môn</th><th>Điểm / Phân môn</th></tr></thead><tbody>${sRows}</tbody></table>
      <div class="sm"><span>TB: <b style="color:#1d4ed8">${escapeHtml(c[hs.length - 3]?.t || "—")}</b></span><span>XL: <b>${escapeHtml(c[hs.length - 2]?.t || "—")}</b></span><span>Ghi chú: <b>${escapeHtml(c[hs.length - 1]?.t || "")}</b></span></div>
      <div class="sg"><div>GV Chủ nhiệm<br/><small>(Ký tên)</small></div><div>Phụ huynh HS<br/><small>(Ký xác nhận)</small></div></div></div>`;
  }).join("");

  const w = window.open("", "_blank");
  if (!w) { alert("Trình duyệt đang chặn cửa sổ in (Pop-up)."); return; }
  w.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Phiếu điểm Lớp ${escapeHtml(cls)}</title>
    <style>@page{size:A4 portrait;margin:10mm}body{font-family:Segoe UI,Arial,sans-serif;margin:0;color:#0f172a}.g{display:grid;grid-template-columns:1fr 1fr;gap:7mm}.slip{border:1.5px dashed #64748b;border-radius:6px;padding:8px 10px;break-inside:avoid}.sh{text-align:center;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-bottom:5px;font-size:12px;color:#1e3a8a}.st{font-size:11px;margin-bottom:5px}table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:5px}th,td{border:1px solid #94a3b8;padding:3px 5px}th{background:#f1f5f9}.sm{display:flex;justify-content:space-between;font-size:11px;background:#f8fafc;padding:4px 6px;margin-bottom:6px}.sg{display:flex;justify-content:space-between;text-align:center;font-size:10.5px;padding-bottom:16px}@media print{.np{display:none}}</style>
    </head><body><div class="np" style="text-align:right;margin-bottom:8px"><button onclick="window.print()">🖨️ In / Lưu PDF (${rows.length} phiếu)</button></div><div class="g">${slips}</div></body></html>`);
  w.document.close();
  setTimeout(() => { try { w.print(); } catch {} }, 250);
}

const b = $("btnPrintSlipsA4");
if (b) b.addEventListener("click", printSlipsA4);