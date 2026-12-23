import { auditQuestionMath } from "./safe-math-renderer.js";
import { escapeHtml } from "./rbac.js";

const $ = id => document.getElementById(id);
let lastReport = { errors: [], warnings: [], sizeKB: 0 };

function countOddLatex(htmlStr) {
  const plain = String(htmlStr || "").replace(/<[^>]+>/g, " ").replace(/\\\$/g, "").replace(/\$\$/g, "");
  const m = plain.match(/\$/g);
  return m ? (m.length % 2 !== 0) : false;
}

function analyzeExam(examObj) {
  const errors = [], warnings = [];
  const qs = (examObj && Array.isArray(examObj.questions)) ? examObj.questions : [];
  if (!qs.length) errors.push("Đề thi chưa có câu hỏi nào.");

  const totPts = qs.reduce((s, q) => s + Number(q.points || 0), 0);
  if (qs.length && Math.abs(totPts - 10) > 0.01) {
    warnings.push(`Tổng điểm hiện tại là ${totPts.toFixed(2)}đ (lệch chuẩn 10.0đ).`);
  }

  qs.forEach((q, idx) => {
    const label = `Câu ${idx + 1}`;
    const stem = String(q.stem_html || q.text || "").trim();
    if (!stem) errors.push(`${label}: Trống nội dung đề bài.`);
    if (countOddLatex(stem)) warnings.push(`${label}: Có dấu LaTeX $ lẻ (có thể lỗi hiển thị công thức).`);

    if (q.type === "mc") {
      const opts = Array.isArray(q.options) ? q.options : [];
      if (opts.length < 2) errors.push(`${label} (TN): Thiếu phương án lựa chọn (< 2).`);
      else if (opts.length < 4) warnings.push(`${label} (TN): Chỉ có ${opts.length} phương án.`);
      const corOk = (Number.isInteger(q.correct_index) && q.correct_index >= 0 && q.correct_index < opts.length) ||
                    /^[A-D]$/i.test(String(q.answer || "").trim());
      if (!corOk) errors.push(`${label} (TN): Chưa có đáp án đúng hợp lệ.`);
      opts.forEach((o, oi) => {
        const s = typeof o === "object" && o !== null ? (o.html || o.text || "") : o;
        if (countOddLatex(s)) warnings.push(`${label} - PA ${"ABCD"[oi] || oi + 1}: Dấu $ lẻ.`);
      });
    } else if (q.type === "tf") {
      const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
      if (sts.length !== 4) errors.push(`${label} (Đ/S): Có ${sts.length}/4 ý (bắt buộc đủ 4 ý a–d).`);
      const tfRaw = q.tf_answers;
      sts.forEach((st, si) => {
        const k = String(st.key || "abcd"[si] || "").toLowerCase();
        const hasArrKey = Array.isArray(tfRaw) && si < tfRaw.length && (typeof tfRaw[si] === "boolean" || tfRaw[si] === 0 || tfRaw[si] === 1 || String(tfRaw[si] ?? "").trim() !== "");
        const hasObjKey = !Array.isArray(tfRaw) && tfRaw && typeof tfRaw === "object" && (
          (tfRaw[k] !== undefined && tfRaw[k] !== null && tfRaw[k] !== "") ||
          (tfRaw[k.toUpperCase()] !== undefined && tfRaw[k.toUpperCase()] !== null && tfRaw[k.toUpperCase()] !== "")
        );
        const hasStKey = (st.is_true !== undefined && st.is_true !== null) || (st.correct !== undefined && st.correct !== null) || Boolean(st.answer);
        if (!hasArrKey && !hasObjKey && !hasStKey) {
          errors.push(`${label} (Đ/S ý ${st.key || "abcd"[si]}): Thiếu khóa Đúng/Sai.`);
        }
        if (countOddLatex(st.html || st.text || "")) warnings.push(`${label} (Đ/S ý ${st.key || "abcd"[si]}): Dấu $ lẻ.`);
      });
    } else {
      const ans = String(q.short_answer ?? q.answer ?? q.answer_key ?? "").trim();
      if (q.type !== "essay" && !ans) errors.push(`${label} (Điền ngắn): Chưa có khóa đáp án.`);
    const mAud = auditQuestionMath(q, window.katex);
    if (q.needs_review || !mAud.ok) errors.push(`${label}: Lỗi công thức / Cần rà soát (${(mAud.issues[0] && mAud.issues[0].reason) || "needs_review"}).`);
    }
  });

  const bytes = new Blob([JSON.stringify(qs)]).size;
  const sizeKB = Math.max(1, Math.round(bytes / 1024));
  if (sizeKB > 1500) warnings.push(`Dung lượng gói đề khá lớn (${sizeKB} KB) — nên kiểm tra lại ảnh quá lớn.`);
  return { errors, warnings, sizeKB, totalQs: qs.length, totPts };
}

function renderAuditBox(examObj) {
  const listEl = $("examReviewList");
  if (!listEl) return;
  let box = $("v45AuditBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "v45AuditBox";
    box.style.cssText = "border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px";
    listEl.parentNode.insertBefore(box, listEl);
  }
  const rep = analyzeExam(examObj);
  lastReport = rep;

  if (rep.errors.length === 0 && rep.warnings.length === 0) {
    box.style.background = "#f0fdf4";
    box.style.border = "1px solid #86efac";
    box.innerHTML = `<b style="color:#15803d">✅ Pre-Seal Audit ĐẠT 100%:</b> ${rep.totalQs} câu • ${rep.totPts.toFixed(2).replace(/\.00$/, "")}đ • Dung lượng gói đề: <b>${rep.sizeKB} KB</b> (tối ưu Wi-Fi). Sẵn sàng Niêm phong!`;
    return;
  }
  const hasErr = rep.errors.length > 0;
  box.style.background = hasErr ? "#fef2f2" : "#fffbeb";
  box.style.border = `1px solid ${hasErr ? "#fca5a5" : "#fcd34d"}`;
  box.innerHTML = `<div style="font-weight:700;color:${hasErr ? "#b91c1c" : "#92400e"};margin-bottom:4px">
    ${hasErr ? `⛔ Pre-Seal Audit phát hiện ${rep.errors.length} lỗi nghiêm trọng` : `⚠️ Pre-Seal Audit có ${rep.warnings.length} lưu ý`} • Dung lượng gói đề: ${rep.sizeKB} KB
  </div>` +
  (rep.errors.length ? `<ul style="margin:4px 0 4px 18px;color:#b91c1c">${rep.errors.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : "") +
  (rep.warnings.length ? `<ul style="margin:4px 0 0 18px;color:#92400e">${rep.warnings.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : "");
}

function openStudentPreview(examObj) {
  if (!examObj || !(examObj.questions || []).length) { alert("Chưa có đề lắp ghép để xem trước."); return; }
  const qHtml = examObj.questions.map((q, idx) => {
    let body = "";
    if (q.type === "mc") {
      body = `<div class="opts">` + (q.options || []).map((o, i) => {
        const t = typeof o === "object" && o !== null ? (o.html || o.text || "") : o;
        return `<label class="opt"><input type="radio" name="q${idx}" /> <b>${"ABCD"[i] || i + 1}.</b> <span>${t}</span></label>`;
      }).join("") + `</div>`;
    } else if (q.type === "tf") {
      body = `<table class="tf-tbl"><thead><tr><th>Mệnh đề</th><th style="width:65px">Đúng</th><th style="width:65px">Sai</th></tr></thead><tbody>` +
        (q.tf_statements || []).map((st, i) => `<tr><td><b>${st.key || "abcd"[i]})</b> ${st.html || st.text || ""}</td><td style="text-align:center"><input type="radio" name="q${idx}_${i}" /></td><td style="text-align:center"><input type="radio" name="q${idx}_${i}" /></td></tr>`).join("") +
        `</tbody></table>`;
    } else if (q.type === "essay") {
      body = `<textarea rows="5" placeholder="Học sinh trình bày bài làm Tự luận tại đây..." style="width:100%;padding:10px;border:1px solid #94a3b8;border-radius:8px;font-family:inherit;font-size:14px"></textarea>`;
    } else {
      body = `<input type="text" placeholder="Học sinh gõ đáp án ngắn tại đây..." style="width:100%;max-width:340px;padding:8px 10px;border:1.5px solid #94a3b8;border-radius:8px" />`;
    }
    return `<div class="qcard"><div class="qh"><b>Câu ${idx + 1}</b> <span class="tag">${q.type === "mc" ? "Trắc nghiệm" : (q.type === "tf" ? "Đúng/Sai" : (q.type === "essay" ? "Tự luận" : "Điền ngắn"))}</span> ${q.points ? `<span class="tag">${Number(q.points).toFixed(2).replace(/\.00$/, "")}đ</span>` : ""}</div><div class="qstem">${q.stem_html || q.text || ""}</div>${body}</div>`;
  }).join("");

  const w = window.open("", "_blank");
  if (!w) { alert("Trình duyệt đang chặn cửa sổ Pop-up."); return; }
  w.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Xem trước như Học sinh — ${escapeHtml(examObj.title || "")}</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"><\/script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}]});"><\/script>
    <style>body{font-family:Segoe UI,Arial,sans-serif;background:#f1f5f9;margin:0;padding:18px;color:#0f172a}.wrap{max-width:860px;margin:0 auto}.bar{background:#1e3a8a;color:#fff;padding:14px 18px;border-radius:12px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px}.qcard{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:12px}.qh{margin-bottom:8px;font-size:14px}.tag{background:#e2e8f0;color:#334155;font-size:11.5px;padding:2px 7px;border-radius:999px;margin-left:4px}.qstem{margin-bottom:10px;line-height:1.55}.qstem img,.opt img{max-width:100%;height:auto}.qstem table{width:100%;border-collapse:collapse;margin:8px 0;font-size:13.5px}.qstem th,.qstem td{border:1px solid #94a3b8;padding:6px 8px;text-align:left}.qstem th{background:#f1f5f9;font-weight:700}.opts{display:flex;flex-direction:column;gap:7px}.opt{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;cursor:pointer}.tf-tbl{width:100%;border-collapse:collapse;font-size:13.5px}.tf-tbl th,.tf-tbl td{border:1px solid #cbd5e1;padding:6px 8px}.tf-tbl th{background:#f8fafc}</style>
    </head><body><div class="wrap"><div class="bar"><div><b>👁️ XEM TRƯỚC GIAO DIỆN HỌC SINH (ẨN 100% ĐÁP ÁN)</b><div style="font-size:13px;opacity:.9">${escapeHtml(examObj.title || "")} • ${examObj.questions.length} câu</div></div><button onclick="window.close()" style="padding:6px 12px;border-radius:8px;border:none;font-weight:700;cursor:pointer">Đóng xem trước</button></div>${qHtml}</div></body></html>`);
  w.document.close();
}

window.addEventListener("es:assembled", (e) => renderAuditBox(e.detail));

if ($("btnAuditExam")) {
  $("btnAuditExam").addEventListener("click", () => {
    if (window.__esAssembledExam) renderAuditBox(window.__esAssembledExam);
  });
}
if ($("btnPreviewStudent")) {
  $("btnPreviewStudent").addEventListener("click", () => openStudentPreview(window.__esAssembledExam));
}
if ($("btnSealVault")) {
  $("btnSealVault").addEventListener("click", (e) => {
    if (window.__esAssembledExam) renderAuditBox(window.__esAssembledExam);
    if (lastReport.errors.length > 0) {
      const ok = confirm(`⛔ Pre-Seal Audit phát hiện ${lastReport.errors.length} lỗi nghiêm trọng trong đề (xem hộp đỏ phía trên).\n\nBạn có CHẮC CHẮN vẫn muốn tiếp tục Niêm phong không?`);
      if (!ok) { e.preventDefault(); e.stopImmediatePropagation(); }
    }
  }, true);
}