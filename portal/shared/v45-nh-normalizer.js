import { escapeHtml } from "./rbac.js";
import { normalizeQuestions, recomputeQuestionHealth, exportNormalizedText } from "./exam-normalizer.js";

const $ = id => document.getElementById(id);
let workingQs = [];
let workingMode = "import"; // "import" | "assembled"

function ensureModal() {
  if ($("esNormModal")) return;
  const d = document.createElement("div");
  d.id = "esNormModal";
  d.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.62);z-index:9998;align-items:center;justify-content:center;padding:14px";
  d.innerHTML = `<div style="background:#fff;width:min(940px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.3)">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">
      <div><h3 style="margin:0;color:#1e3a8a">✨ Bước Chuẩn hóa Đề thi (Dành cho đề chưa đúng chuẩn)</h3>
      <div style="font-size:12.5px;color:#475569">Tự động tách Bảng đáp án cuối đề, tách phương án dính dòng, dọn dấu chấm thừa, đồng bộ khóa Đ/S và chốt nhanh câu thiếu đáp án.</div></div>
      <button id="esNormClose" type="button" class="btn btn-outline btn-sm">✕ Đóng</button>
    </div>
    <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:12px">
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px">
        <label style="font-size:13px;font-weight:600">Mức độ bù câu thiếu:
          <select id="esNormLv" style="margin-left:4px;padding:4px 8px;border-radius:6px;border:1px solid #cbd5e1">
            <option value="NB">[NB]</option><option value="TH" selected>[TH]</option><option value="VD">[VD]</option><option value="VDC">[VDC]</option>
          </select>
        </label>
        <label id="esNormBalWrap" style="font-size:13px;font-weight:600;display:none"><input id="esNormBal10" type="checkbox" checked /> Tự cân tổng điểm về 10.00đ</label>
        <button id="esNormRunBtn" type="button" class="btn btn-primary btn-sm">⚡ Chạy chuẩn hóa lại</button>
      </div>
      <details>
        <summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:#1d4ed8">📋 Dán thêm Bảng / Chuỗi Đáp án rời (nếu đáp án nằm ở tệp riêng, VD: 1A 2B 3C... Câu 13: a-Đ, b-S, c-Đ, d-Đ)</summary>
        <textarea id="esNormExtraAns" rows="3" style="width:100%;margin-top:6px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px" placeholder="Ví dụ: 1A 2B 3C 4D ... hoặc Câu 13: a-Đ, b-S, c-Đ, d-Đ"></textarea>
      </details>
    </div>
    <div id="esNormLogBox" style="margin-bottom:12px"></div>
    <div id="esNormFixList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px"></div>
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;border-top:1px solid #e2e8f0;padding-top:12px">
      <button id="esNormDownloadTxt" type="button" class="btn btn-outline btn-sm">📥 Tải bản đề đã chuẩn hóa (.txt)</button>
      <div style="display:flex;gap:8px">
        <button id="esNormCancel" type="button" class="btn btn-outline btn-sm">Hủy</button>
        <button id="esNormApply" type="button" class="btn btn-ok">✅ Áp dụng bản đã chuẩn hóa</button>
      </div>
    </div>
  </div>`;
  document.body.appendChild(d);
  $("esNormClose").onclick = $("esNormCancel").onclick = () => { d.style.display = "none"; };
  $("esNormRunBtn").onclick = () => runNormalizePreview();
  $("esNormDownloadTxt").onclick = () => {
    const txt = exportNormalizedText(workingQs);
    const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "DeThi_DaChuanHoa_EduShield.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  $("esNormApply").onclick = applyNormalizedResult;
}

function renderFixList(result) {
  const logBox = $("esNormLogBox");
  const errCnt = result.unresolved.length;
  logBox.innerHTML = `<div style="padding:10px 12px;border-radius:10px;border:1.5px solid ${errCnt ? "#f59e0b" : "#16a34a"};background:${errCnt ? "#fffbeb" : "#f0fdf4"};font-size:13px">
    <div style="font-weight:700;color:${errCnt ? "#b45309" : "#15803d"}">${errCnt ? `⚠️ Đã chuẩn hóa tự động (${result.fixedCount} chỉnh sửa) — Còn ${errCnt} câu gốc thiếu đáp án cần bạn chọn nhanh bên dưới:` : `✅ Đề đã chuẩn hóa ĐẠT 100% (${result.questions.length} câu, 0 lỗi cấu trúc)!`}</div>
    ${result.logs.length ? `<ul style="margin:6px 0 0 18px;padding:0;color:#334155">${result.logs.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : ""}
  </div>`;

  const box = $("esNormFixList");
  if (!errCnt) { box.innerHTML = ""; return; }
  box.innerHTML = result.unresolved.map(({ idx, q }) => {
    const snippet = String(q.stem_html || "").replace(/<[^>]+>/g, " ").trim().slice(0, 140);
    let ctrl = "";
    if (q.type === "mc") {
      ctrl = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><span style="font-size:12.5px;font-weight:600">Chọn đáp án đúng:</span>` +
        ["A", "B", "C", "D"].slice(0, Math.max(2, (q.options || []).length)).map((lt, ci) =>
          `<button type="button" class="btn btn-sm ${q.correct_index === ci ? "btn-ok" : "btn-outline"}" data-nf-mc="${idx}:${ci}">${lt}</button>`
        ).join("") + `</div>`;
    } else if (q.type === "tf") {
      ctrl = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">` +
        (q.tf_statements || []).map((st, si) => {
          const v = Boolean((q.tf_answers || [])[si]);
          return `<label style="font-size:12.5px;background:#f1f5f9;padding:4px 8px;border-radius:6px"><b>${escapeHtml(st.key || "abcd"[si])})</b>
            <select data-nf-tf="${idx}:${si}"><option value="true" ${v ? "selected" : ""}>Đúng</option><option value="false" ${!v ? "selected" : ""}>Sai</option></select></label>`;
        }).join("") + `</div>`;
    } else {
      ctrl = `<div style="margin-top:6px"><input data-nf-short="${idx}" value="${escapeHtml(q.short_answer || "")}" placeholder="Nhập đáp án điền ngắn (VD: 12,5)" style="padding:5px 8px;border:1px solid #cbd5e1;border-radius:6px;width:260px" /></div>`;
    }
    return `<div style="border:1px solid #fca5a5;background:#fef2f2;border-radius:10px;padding:10px">
      <div style="font-weight:700;font-size:13px;color:#991b1b">Câu ${idx + 1} (${q.type.toUpperCase()}): ${(q.errors || []).map(escapeHtml).join(" • ")}</div>
      <div style="font-size:12.5px;color:#334155;margin-top:3px">${escapeHtml(snippet)}${snippet.length >= 140 ? "..." : ""}</div>
      ${ctrl}
    </div>`;
  }).join("");

  box.querySelectorAll("[data-nf-mc]").forEach(btn => {
    btn.onclick = () => {
      const [qi, ci] = btn.dataset.nfMc.split(":").map(Number);
      workingQs[qi].correct_index = ci;
      recomputeQuestionHealth(workingQs[qi]);
      renderFixList({ questions: workingQs, logs: ["Đã chốt đáp án thủ công cho Câu " + (qi + 1)], fixedCount: 1, unresolved: workingQs.map((q, i) => ({ idx: i, q })).filter(x => (x.q.errors || []).length > 0) });
    };
  });
  box.querySelectorAll("[data-nf-tf]").forEach(sel => {
    sel.onchange = () => {
      const [qi, si] = sel.dataset.nfTf.split(":").map(Number);
      if (!Array.isArray(workingQs[qi].tf_answers)) workingQs[qi].tf_answers = [false, false, false, false];
      workingQs[qi].tf_answers[si] = (sel.value === "true");
      recomputeQuestionHealth(workingQs[qi]);
    };
  });
  box.querySelectorAll("[data-nf-short]").forEach(inp => {
    inp.oninput = () => {
      const qi = Number(inp.dataset.nfShort);
      workingQs[qi].short_answer = inp.value.trim();
      recomputeQuestionHealth(workingQs[qi]);
    };
  });
}

function runNormalizePreview() {
  const res = normalizeQuestions(workingQs, {
    fallbackLevel: $("esNormLv").value,
    extraAnswerText: $("esNormExtraAns").value,
    balancePoints10: workingMode === "assembled" && $("esNormBal10").checked
  });
  workingQs = res.questions;
  renderFixList(res);
}

function openNormalizer(mode) {
  ensureModal();
  workingMode = mode;
  const host = window.__esNormalizerHost;
  if (!host) return;
  const src = mode === "import" ? host.getPending() : host.getAssembled();
  if (!src || !Array.isArray(src.questions) || !src.questions.length) {
    return alert("Chưa có câu hỏi nào để chuẩn hóa. Hãy nạp đề Word hoặc lắp ghép đề trước.");
  }
  workingQs = JSON.parse(JSON.stringify(src.questions));
  $("esNormExtraAns").value = "";
  $("esNormBalWrap").style.display = (mode === "assembled") ? "inline-flex" : "none";
  $("esNormModal").style.display = "flex";
  runNormalizePreview();
}

function applyNormalizedResult() {
  const host = window.__esNormalizerHost;
  if (!host) return;
  workingQs.forEach(recomputeQuestionHealth);
  if (workingMode === "import") host.applyPending(workingQs);
  else host.applyAssembled(workingQs);
  $("esNormModal").style.display = "none";
}

window.addEventListener("es:bank-import", (e) => {
  const btn = $("btnNormalizeImport");
  if (btn) btn.disabled = !(e.detail && e.detail.questions && e.detail.questions.length);
  const hint = $("esNormAutoHint");
  if (hint && e.detail && e.detail.summary) {
    const need = e.detail.summary.errorCount > 0 || (e.detail.questions || []).some(q => (q.tf_statements || []).some(st => /^\s*\./.test(st.html || "")));
    hint.style.display = need ? "flex" : "none";
  }
});

if ($("btnNormalizeImport")) $("btnNormalizeImport").addEventListener("click", () => openNormalizer("import"));
if ($("btnNormalizeAssembled")) $("btnNormalizeAssembled").addEventListener("click", () => openNormalizer("assembled"));
if ($("esNormAutoHintBtn")) $("esNormAutoHintBtn").addEventListener("click", () => openNormalizer("import"));