import { escapeHtml } from "./rbac.js";
import { normalizeQuestions, recomputeQuestionHealth, exportNormalizedText, normalizeTfAnswersArray } from "./exam-normalizer.js";

const $ = id => document.getElementById(id);
let workingQs = [];

function countOddLatex(htmlStr) {
  const plain = String(htmlStr || "").replace(/<[^>]+>/g, " ").replace(/\\\$/g, "").replace(/\$\$/g, "");
  const m = plain.match(/\$/g);
  return m ? (m.length % 2 !== 0) : false;
}

function auditQuickQuestions(qs) {
  const errors = [], warnings = [];
  if (!Array.isArray(qs) || !qs.length) errors.push("Chưa có câu hỏi nào.");
  (qs || []).forEach((q, idx) => {
    const label = `Câu ${idx + 1}`;
    const stem = String(q.stem_html || q.text || "").trim();
    if (!stem) errors.push(`${label}: Trống nội dung đề bài.`);
    if (countOddLatex(stem)) warnings.push(`${label}: Có dấu LaTeX $ lẻ.`);
    if (q.type === "mc") {
      const opts = Array.isArray(q.options) ? q.options : [];
      if (opts.length < 2) errors.push(`${label} (TN): Thiếu phương án (< 2).`);
      const corOk = (Number.isInteger(q.correct_index) && q.correct_index >= 0 && q.correct_index < opts.length) ||
                    /^[A-D]$/i.test(String(q.answer || "").trim());
      if (!corOk) errors.push(`${label} (TN): Chưa có đáp án đúng.`);
    } else if (q.type === "tf") {
      const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
      if (sts.length !== 4) errors.push(`${label} (Đ/S): Có ${sts.length}/4 ý (cần đủ 4 ý a–d).`);
      const tfRaw = q.tf_answers;
      sts.forEach((st, si) => {
        const k = String(st.key || "abcd"[si] || "").toLowerCase();
        const hasArr = Array.isArray(tfRaw) && si < tfRaw.length && (typeof tfRaw[si] === "boolean" || String(tfRaw[si] ?? "").trim() !== "");
        const hasObj = !Array.isArray(tfRaw) && tfRaw && typeof tfRaw === "object" && (tfRaw[k] !== undefined || tfRaw[k.toUpperCase()] !== undefined);
        const hasSt  = st.is_true !== undefined || st.correct !== undefined || Boolean(st.answer);
        if (!hasArr && !hasObj && !hasSt) errors.push(`${label} (Đ/S ý ${st.key || "abcd"[si]}): Thiếu khóa Đúng/Sai.`);
      });
    } else {
      if (q.type !== "essay" && !String(q.short_answer || q.answer || "").trim()) errors.push(`${label} (Điền ngắn): Chưa có đáp án.`);
    }
  });
  return { errors, warnings };
}

function renderQuickAudit(qs) {
  const box = $("qQuickAuditBox");
  if (!box) return;
  if (!Array.isArray(qs) || !qs.length) { box.innerHTML = ""; box.style.display = "none"; return; }
  const r = auditQuickQuestions(qs);
  const mc = qs.filter(q => q.type === "mc").length;
  const tf = qs.filter(q => q.type === "tf").length;
  const sh = qs.filter(q => q.type === "short").length;
  const hasDot = qs.some(q => (q.tf_statements || []).some(st => /^\s*\./.test(String(st.html || ""))));
  const ok = r.errors.length === 0 && !hasDot;
  box.style.display = "block";
  box.style.cssText = `display:block;margin-top:8px;padding:9px 11px;border-radius:8px;font-size:12.5px;border:1.5px solid ${ok ? "#16a34a" : (r.errors.length ? "#dc2626" : "#f59e0b")};background:${ok ? "#f0fdf4" : (r.errors.length ? "#fef2f2" : "#fffbeb")}`;
  box.innerHTML = `<div style="font-weight:700;color:${ok ? "#15803d" : (r.errors.length ? "#b91c1c" : "#b45309")}">` +
    (ok ? `✅ Kiểm định ĐẠT 100% — ${qs.length} câu (${mc} TN • ${tf} Đ/S • ${sh} Điền ngắn) sẵn sàng phát đề!`
        : `⚠️ Kiểm định phát hiện ${r.errors.length} lỗi${hasDot ? " + lỗi dấu chấm thừa" : ""} (${qs.length} câu: ${mc} TN • ${tf} Đ/S • ${sh} Điền ngắn) — Nên bấm [✨ Chuẩn hóa đề].`) +
    `</div>` +
    (r.errors.length ? `<ul style="margin:5px 0 0 18px;padding:0;color:#b91c1c">${r.errors.slice(0, 12).map(e => `<li>${escapeHtml(e)}</li>`).join("")}${r.errors.length > 12 ? `<li>... và ${r.errors.length - 12} lỗi khác.</li>` : ""}</ul>` : "") +
    (r.warnings.length ? `<ul style="margin:5px 0 0 18px;padding:0;color:#92400e">${r.warnings.slice(0, 6).map(w => `<li>${escapeHtml(w)}</li>`).join("")}</ul>` : "");
}

function openStudentPreview(title, qs) {
  if (!Array.isArray(qs) || !qs.length) return alert("Chưa có đề nào để xem trước.");
  const w = window.open("", "_blank");
  if (!w) return alert("Trình duyệt đang chặn cửa sổ bật lên (Pop-up). Hãy cho phép mở cửa sổ mới.");
  const qHtml = qs.map((q, idx) => {
    const stem = q.stem_html || q.text || "";
    let body = "";
    if (q.type === "mc") {
      body = `<div class="opts">` + (q.options || []).map((o, oi) => {
        const txt = typeof o === "object" && o !== null ? (o.html || o.text || "") : o;
        return `<label class="opt"><input type="radio" name="q_${idx}" /> <b>${"ABCD"[oi] || oi + 1}.</b> <span>${txt}</span></label>`;
      }).join("") + `</div>`;
    } else if (q.type === "tf") {
      body = `<table class="tf-tbl"><thead><tr><th>Mệnh đề</th><th style="width:70px;text-align:center">Đúng</th><th style="width:70px;text-align:center">Sai</th></tr></thead><tbody>` +
        (q.tf_statements || []).map((st, si) =>
          `<tr><td><b>${escapeHtml(st.key || "abcd"[si])})</b> ${st.html || st.text || ""}</td><td style="text-align:center"><input type="radio" name="tf_${idx}_${si}" /></td><td style="text-align:center"><input type="radio" name="tf_${idx}_${si}" /></td></tr>`
        ).join("") + `</tbody></table>`;
    } else if (q.type === "essay") {
      body = `<textarea rows="5" placeholder="Học sinh trình bày bài làm Tự luận tại đây..." style="width:100%;padding:10px;border:1px solid #94a3b8;border-radius:8px;font-family:inherit;font-size:14px"></textarea>`;
    } else {
      body = `<input type="text" placeholder="Học sinh nhập đáp án ngắn tại đây..." style="width:100%;max-width:340px;padding:8px 10px;border:1px solid #94a3b8;border-radius:8px" />`;
    }
    return `<div class="qcard"><div class="qhead"><b>Câu ${idx + 1}</b> <span class="lv">${escapeHtml(q.level || "TH")}</span></div><div class="qstem">${stem}</div>${body}</div>`;
  }).join("");

  w.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8" /><title>Xem trước như Học sinh — ${escapeHtml(title || "Đề kiểm tra")}</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"><\/script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:false});"><\/script>
    <style>body{font-family:Segoe UI,Arial,sans-serif;background:#f1f5f9;margin:0;padding:16px;color:#0f172a}.wrap{max-width:860px;margin:0 auto}.bar{background:#1e3a8a;color:#fff;padding:12px 16px;border-radius:12px;display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.qcard{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:12px}.qhead{display:flex;justify-content:space-between;margin-bottom:8px;color:#1e3a8a}.lv{font-size:12px;background:#e0e7ff;color:#1e40af;padding:2px 8px;border-radius:99px;font-weight:700}.qstem{margin-bottom:10px;line-height:1.55}.qstem img,.opt img{max-width:100%;height:auto}.qstem table{width:100%;border-collapse:collapse;margin:8px 0;font-size:13.5px}.qstem th,.qstem td{border:1px solid #94a3b8;padding:6px 8px;text-align:left}.qstem th{background:#f1f5f9;font-weight:700}.opts{display:grid;gap:8px}.opt{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;cursor:pointer}.tf-tbl{width:100%;border-collapse:collapse;font-size:13.5px}.tf-tbl th,.tf-tbl td{border:1px solid #cbd5e1;padding:6px 8px}.tf-tbl th{background:#f8fafc}</style>
  </head><body><div class="wrap"><div class="bar"><div><b>👁️ XEM TRƯỚC GIAO DIỆN HỌC SINH (ẨN 100% ĐÁP ÁN)</b><div style="font-size:13px;opacity:.9">${escapeHtml(title || "Đề kiểm tra")} • ${qs.length} câu</div></div><button onclick="window.close()" style="padding:6px 12px;border-radius:8px;border:none;font-weight:700;cursor:pointer">Đóng xem trước</button></div>${qHtml}</div></body></html>`);
  w.document.close();
}

function ensureNormModal() {
  if ($("esKtNormModal")) return;
  const d = document.createElement("div");
  d.id = "esKtNormModal";
  d.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.62);z-index:9998;align-items:center;justify-content:center;padding:14px";
  d.innerHTML = `<div style="background:#fff;width:min(920px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.3)">
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">
      <div><h3 style="margin:0;color:#1e3a8a">✨ Chuẩn hóa Đề thi (Ngoài Ngân hàng / Chưa đúng chuẩn)</h3>
      <div style="font-size:12.5px;color:#475569">Tự tách Bảng đáp án cuối đề, tách phương án dính dòng, dọn dấu chấm thừa, đồng bộ khóa Đ/S và chốt câu thiếu đáp án.</div></div>
      <button id="esKtNormClose" type="button" class="btn btn-outline btn-sm">✕ Đóng</button>
    </div>
    <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:12px">
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px">
        <label style="font-size:13px;font-weight:600">Mức độ bù câu thiếu:
          <select id="esKtNormLv" style="margin-left:4px;padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1">
            <option value="NB">[NB]</option><option value="TH" selected>[TH]</option><option value="VD">[VD]</option><option value="VDC">[VDC]</option>
          </select>
        </label>
        <button id="esKtNormRun" type="button" class="btn btn-primary btn-sm">⚡ Chạy chuẩn hóa lại</button>
      </div>
      <details>
        <summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:#1d4ed8">📋 Dán thêm Bảng / Chuỗi Đáp án rời (VD: 1A 2B 3C... Câu 13: a-Đ, b-S, c-Đ, d-Đ)</summary>
        <textarea id="esKtNormExtra" rows="3" style="width:100%;margin-top:6px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px" placeholder="Dán chuỗi đáp án từ tệp riêng nếu có..."></textarea>
      </details>
    </div>
    <div id="esKtNormLog" style="margin-bottom:12px"></div>
    <div id="esKtNormFix" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px"></div>
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;border-top:1px solid #e2e8f0;padding-top:12px">
      <button id="esKtNormTxt" type="button" class="btn btn-outline btn-sm">📥 Tải bản đề đã chuẩn hóa (.txt)</button>
      <div style="display:flex;gap:8px">
        <button id="esKtNormCancel" type="button" class="btn btn-outline btn-sm">Hủy</button>
        <button id="esKtNormApply" type="button" class="btn btn-ok">✅ Áp dụng vào Phòng thi (Zero-Leak)</button>
      </div>
    </div>
  </div>`;
  document.body.appendChild(d);
  $("esKtNormClose").onclick = $("esKtNormCancel").onclick = () => { d.style.display = "none"; };
  $("esKtNormRun").onclick = () => runKtNorm();
  $("esKtNormTxt").onclick = () => {
    const blob = new Blob([exportNormalizedText(workingQs)], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "DeKiemTraNhanh_ChuanHoa.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  $("esKtNormApply").onclick = () => {
    workingQs.forEach(recomputeQuestionHealth);
    if (window.__esQuickPaperHost) window.__esQuickPaperHost.applyNormalized(workingQs);
    d.style.display = "none";
  };
}

function renderKtNorm(res) {
  const errCnt = res.unresolved.length;
  $("esKtNormLog").innerHTML = `<div style="padding:10px 12px;border-radius:10px;border:1.5px solid ${errCnt ? "#f59e0b" : "#16a34a"};background:${errCnt ? "#fffbeb" : "#f0fdf4"};font-size:13px">
    <div style="font-weight:700;color:${errCnt ? "#b45309" : "#15803d"}">${errCnt ? `⚠️ Đã tự sửa ${res.fixedCount} lỗi — Còn ${errCnt} câu thiếu đáp án cần chọn nhanh:` : `✅ Đề đã chuẩn hóa ĐẠT 100% (${res.questions.length} câu, 0 lỗi)!`}</div>
    ${res.logs.length ? `<ul style="margin:6px 0 0 18px;padding:0;color:#334155">${res.logs.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : ""}
  </div>`;
  const box = $("esKtNormFix");
  if (!errCnt) { box.innerHTML = ""; return; }
  box.innerHTML = res.unresolved.map(({ idx, q }) => {
    let optPreview = "";
    if (q.type === "mc" && (q.options || []).length) {
      optPreview = '<div style="margin-top:6px;display:grid;gap:4px;font-size:12.5px">' +
        (q.options || []).map((o, oi) => '<div style="padding:4px 8px;background:#fff;border:1px solid #e2e8f0;border-radius:6px"><b>' + ("ABCD"[oi] || (oi + 1)) + '.</b> ' + o + '</div>').join("") + '</div>';
    } else if (q.type === "tf" && (q.tf_statements || []).length) {
      optPreview = '<div style="margin-top:6px;display:grid;gap:4px;font-size:12.5px">' +
        (q.tf_statements || []).map((st, si) => '<div style="padding:4px 8px;background:#fff;border:1px solid #e2e8f0;border-radius:6px"><b>' + escapeHtml(st.key || "abcd"[si]) + ')</b> ' + (st.html || "") + '</div>').join("") + '</div>';
    }
    const hdgPreview = q.hdg
      ? '<div style="margin-top:6px;padding:7px 9px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:7px;font-size:12.5px"><b style="color:#1e3a8a">[HDG] Hướng dẫn giải gốc:</b><div style="margin-top:3px">' + q.hdg + '</div></div>'
      : '<div style="margin-top:5px;font-size:12px;color:#64748b;font-style:italic">[HDG] Câu gốc chưa có phần Hướng dẫn giải.</div>';
    const toEssayBtn = q.type === "short"
      ? ' <button type="button" class="btn btn-outline btn-sm" data-to-essay="' + idx + '" style="margin-left:6px">Chuyển sang Tự luận [TL]</button>' : '';
    return '<div style="border:1px solid #fca5a5;background:#fef2f2;border-radius:10px;padding:12px">' +
      '<div style="font-weight:700;font-size:13px;color:#991b1b;margin-bottom:6px">Câu ' + (idx + 1) + ' (' + q.type.toUpperCase() + '): ' + (q.errors || []).map(escapeHtml).join(" - ") + toEssayBtn + '</div>' +
      '<div style="background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;font-size:13px;line-height:1.55">' + (q.stem_html || "(Trống đề bài)") + '</div>' +
      optPreview + hdgPreview + ctrl + '</div>';
  }).join("");

  box.querySelectorAll("[data-kt-mc]").forEach(b => {
    b.onclick = () => {
      const [qi, ci] = b.dataset.ktMc.split(":").map(Number);
      workingQs[qi].correct_index = ci;
      recomputeQuestionHealth(workingQs[qi]);
      renderKtNorm({ questions: workingQs, logs: ["Đã chọn đáp án Câu " + (qi + 1)], fixedCount: 1, unresolved: workingQs.map((q, i) => ({ idx: i, q })).filter(x => (x.q.errors || []).length > 0) });
    };
  });
  box.querySelectorAll("[data-kt-tf]").forEach(s => {
    s.onchange = () => {
      const [qi, si] = s.dataset.ktTf.split(":").map(Number);
      if (!Array.isArray(workingQs[qi].tf_answers)) workingQs[qi].tf_answers = [false, false, false, false];
      workingQs[qi].tf_answers[si] = (s.value === "true");
      recomputeQuestionHealth(workingQs[qi]);
    };
  });
  box.querySelectorAll("[data-to-essay]").forEach(btn => {
    btn.onclick = () => {
      const qi = Number(btn.dataset.toEssay);
      workingQs[qi].type = "essay";
      workingQs[qi].essay_rubric = workingQs[qi].hdg || "";
      recomputeQuestionHealth(workingQs[qi]);
      renderKtNorm({ questions: workingQs, logs: ["Đã chuyển Câu " + (qi + 1) + " sang dạng Tự luận [TL]."], fixedCount: 1, unresolved: workingQs.map((q, i) => ({ idx: i, q })).filter(x => (x.q.errors || []).length > 0) });
    };
  });
  if (typeof window.renderMathInElement === "function") {
    window.renderMathInElement(box, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }, { left: "\\(", right: "\\)", display: false }, { left: "\\[", right: "\\]", display: true }], throwOnError: false });
  }
  box.querySelectorAll("[data-kt-sh]").forEach(inp => {
    inp.oninput = () => {
      const qi = Number(inp.dataset.ktSh);
      workingQs[qi].short_answer = inp.value.trim();
      recomputeQuestionHealth(workingQs[qi]);
    };
  });
}

function runKtNorm() {
  const res = normalizeQuestions(workingQs, {
    fallbackLevel: $("esKtNormLv").value,
    extraAnswerText: $("esKtNormExtra").value
  });
  workingQs = res.questions;
  renderKtNorm(res);
}

window.addEventListener("es:quick-paper", (e) => {
  const qs = (e.detail && e.detail.rawQuestions) || [];
  const has = qs.length > 0;
  ["btnKtNormalize", "btnKtAudit", "btnKtPreview"].forEach(id => { if ($(id)) $(id).disabled = !has; });
  renderQuickAudit(qs);
});

if ($("btnKtNormalize")) $("btnKtNormalize").addEventListener("click", () => {
  const host = window.__esQuickPaperHost;
  const cur = host && host.getRaw();
  if (!cur || !cur.questions || !cur.questions.length) return alert("Hãy nạp tệp đề hoặc lấy từ Két sắt trước.");
  ensureNormModal();
  workingQs = JSON.parse(JSON.stringify(cur.questions));
  $("esKtNormExtra").value = "";
  $("esKtNormModal").style.display = "flex";
  runKtNorm();
});
if ($("btnKtAudit")) $("btnKtAudit").addEventListener("click", () => {
  const cur = window.__esQuickPaperHost && window.__esQuickPaperHost.getRaw();
  if (cur && cur.questions) renderQuickAudit(cur.questions);
});
if ($("btnKtPreview")) $("btnKtPreview").addEventListener("click", () => {
  const cur = window.__esQuickPaperHost && window.__esQuickPaperHost.getRaw();
  if (cur && cur.questions) openStudentPreview(cur.title, cur.questions);
});