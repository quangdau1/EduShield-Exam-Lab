// EduShield v9.0 — Publication-Grade Paper Export Engine (KaTeX Math + Duplex-Safe A4 PDF + Standard Excel Answer Key + Essay Rubric PDF)
// Chi ap dung cho Ky thi lap tu file Word; khoa cung voi Ket sat Ngan hang.

const SUB_NAMES = {
  TOAN: "Toán học", TVIET: "Tiếng Việt", NVAN: "Ngữ văn", ANH: "Tiếng Anh",
  KHOA_HOC: "Khoa học", TNXH: "Tự nhiên & Xã hội", DAO_DUC: "Đạo đức", TIN_CN: "Tin học & Công nghệ",
  KHTN: "Khoa học Tự nhiên", LS_DL: "Lịch sử & Địa lí", LSDL: "Lịch sử & Địa lí", TIN: "Tin học",
  GDCD: "Giáo dục công dân", CN: "Công nghệ", VAT_LI: "Vật lí", HOA_HOC: "Hóa học",
  SINH_HOC: "Sinh học", LICH_SU: "Lịch sử", DIA_LI: "Địa lí", GDKTPL: "GD KT & Pháp luật"
};

const KATEX_CSS = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css";
const KATEX_JS = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js";
const KATEX_AUTO_JS = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js";

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function sanitizeRichHtmlKeepLatex(html) {
  let s = String(html == null ? "" : html);
  // Go script/iframe nguy hiem nhung giu nguyen 100% LaTeX ($...$, $$...$$, \(...\), \[...\]) de KaTeX render chuan
  s = s.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  s = s.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
  s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  // Chuan hoa truong hop LaTeX bi boc trong span/code hoac ky tu &nbsp; thua
  s = s.replace(/&nbsp;/g, " ");
  return s.trim();
}

function estimateOptionVisualLen(rawOpt) {
  const html = typeof rawOpt === "object" ? String(rawOpt.html || rawOpt.text || "") : String(rawOpt || "");
  if (/<img|<table|<svg|<br/i.test(html)) return 999;
  const hasTallMath = /\\frac|\\dfrac|\\sqrt|\\sum|\\int|\\begin\{/.test(html);
  const plain = html
    .replace(/<[^>]+>/g, " ")
    .replace(/\\[a-zA-Z]+/g, "x")
    .replace(/[{}$\s]+/g, " ")
    .trim();
  return plain.length + (hasTallMath ? 18 : 0);
}

async function ensureSheetJs() {
  if (window.XLSX) return window.XLSX;
  await new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    sc.onload = () => resolve();
    sc.onerror = () => reject(new Error("Không tải được thư viện SheetJS (.xlsx)."));
    document.head.appendChild(sc);
  });
  return window.XLSX;
}

export function buildObjectiveAnswerAoa(exportData, selectedCodes = null) {
  const allCodes = Array.isArray(exportData && exportData.codes) ? exportData.codes : [];
  const codes = (Array.isArray(selectedCodes) && selectedCodes.length)
    ? allCodes.filter(c => selectedCodes.includes(String(c.exam_code)))
    : allCodes;
  if (!codes.length) return [[""]];

  const perCodeObj = codes.map(c => (c.questions || []).filter(q => String(q.q_type || "").toLowerCase() !== "essay"));
  const maxQ = Math.max(0, ...perCodeObj.map(arr => arr.length));

  const aoa = [["", ...codes.map(c => {
    const n = Number(c.exam_code);
    return Number.isFinite(n) && String(n) === String(c.exam_code).trim() ? n : String(c.exam_code);
  })]];

  for (let i = 0; i < maxQ; i++) {
    const row = [i + 1];
    for (let k = 0; k < perCodeObj.length; k++) {
      const q = perCodeObj[k][i];
      const raw = q ? String(q.answer_cell == null ? "" : q.answer_cell).trim() : "";
      if (q && q.q_type === "short" && /^-?\d+$/.test(raw)) {
        row.push(Number(raw));
      } else {
        row.push(raw);
      }
    }
    aoa.push(row);
  }
  return aoa;
}

export async function exportAnswerKeyXlsx(exportData, opts = {}) {
  const aoa = buildObjectiveAnswerAoa(exportData, opts.selectedCodes || null);
  const subName = SUB_NAMES[String(exportData.subject_code || "").toUpperCase()] || exportData.subject_code || "DeThi";
  const baseName = (opts.fileBase || `Dap_an_${subName}_K${exportData.grade || ""}_Ca${exportData.shift_no || 1}`).replace(/[^0-9a-zA-Z_\-\u00C0-\u1EF9]+/g, "_");

  try {
    const XLSX = await ensureSheetJs();
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = aoa[0].map((_, idx) => ({ wch: idx === 0 ? 7 : 12 }));
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    XLSX.writeFile(wb, `${baseName}.xlsx`);
    return { ok: true, format: "xlsx", rows: aoa.length - 1, codes: aoa[0].length - 1 };
  } catch (_) {
    const csv = "\uFEFF" + aoa.map(r => r.map(v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${baseName}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    return { ok: true, format: "csv_fallback", rows: aoa.length - 1, codes: aoa[0].length - 1 };
  }
}

function renderExamQuestionHtml(q, displayNo) {
  const qt = String(q.q_type || "mc").toLowerCase();
  const letters = ["A", "B", "C", "D", "E", "F"];
  const stem = sanitizeRichHtmlKeepLatex(q.stem_html || "");
  let body = "";

  if (qt === "mc") {
    const opts = Array.isArray(q.options_json) ? q.options_json : [];
    const maxLen = Math.max(0, ...opts.map(estimateOptionVisualLen));
    const cls = maxLen <= 22 ? "es-opts-4" : (maxLen <= 56 ? "es-opts-2" : "es-opts-1");
    body = `<div class="${cls}">` + opts.map((o, i) => {
      const html = sanitizeRichHtmlKeepLatex(typeof o === "object" ? (o.html || o.text || "") : o);
      return `<div class="es-opt"><span class="es-opt-lbl">${letters[i] || (i + 1)}.</span><div class="es-opt-val">${html}</div></div>`;
    }).join("") + `</div>`;
  } else if (qt === "tf") {
    const stmts = Array.isArray(q.options_json) ? q.options_json : [];
    body = `<div class="es-tf-list">` + stmts.map((st, i) => {
      const k = (st && st.key) || ["a", "b", "c", "d"][i] || String(i + 1);
      const html = sanitizeRichHtmlKeepLatex(typeof st === "object" ? (st.html || st.text || "") : st);
      return `<div class="es-tf-item"><span class="es-tf-lbl">${esc(k)})</span><div class="es-tf-val">${html}</div></div>`;
    }).join("") + `</div>`;
  } else if (qt === "short") {
    body = `<div class="es-short-line"><span>Trả lời:</span><span class="es-dots"></span></div>`;
  }
  return `<div class="es-q-item"><div class="es-q-stem"><span class="es-q-no">Câu ${displayNo}.</span> ${stem}</div>${body}</div>`;
}

function buildKatexBootScript(extraAfterRenderJs = "") {
  return `
  <script defer src="${KATEX_JS}"><\/script>
  <script defer src="${KATEX_AUTO_JS}"><\/script>
  <script>
    window.addEventListener("load", async function() {
      const statusEl = document.getElementById("esMathStatus");
      function setStatus(txt) { if (statusEl) statusEl.textContent = txt; }

      // 1. Render toan bo cong thuc Toan bang KaTeX ($, $$, \\(\\), \\[\\])
      try {
        if (typeof window.renderMathInElement === "function") {
          window.renderMathInElement(document.getElementById("esPrintContent") || document.body, {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: "\\[", right: "\\]", display: true },
              { left: "$", right: "$", display: false },
              { left: "\\(", right: "\\)", display: false }
            ],
            throwOnError: false,
            strict: "ignore",
            trust: true
          });
          setStatus("✓ Công thức Toán (KaTeX) đã hiển thị chuẩn");
        } else {
          setStatus("⚠️ Không tải được KaTeX (mất mạng)");
        }
      } catch (e) {
        setStatus("⚠️ Lỗi dựng công thức: " + (e && e.message || e));
      }

      // 2. Cho font KaTeX va toan bo hinh anh tai xong truoc khi do trang in 2 mat
      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
      const imgs = Array.from(document.querySelectorAll("img"));
      await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; })));

      ${extraAfterRenderJs}
    });
  <\/script>`;
}

export function printDuplexExamPackPdf(exportData, opts = {}) {
  const allCodes = Array.isArray(exportData && exportData.codes) ? exportData.codes : [];
  const codes = (Array.isArray(opts.selectedCodes) && opts.selectedCodes.length)
    ? allCodes.filter(c => opts.selectedCodes.includes(String(c.exam_code)))
    : allCodes;
  if (!codes.length) throw new Error("Không có mã đề nào trong dải đã chọn.");

  const duplexPad = opts.duplexPad !== false;
  const subName = SUB_NAMES[String(exportData.subject_code || "").toUpperCase()] || exportData.subject_code || "";
  const schoolName = exportData.school_name || "TRƯỜNG PHỔ THÔNG";
  const dur = Number(exportData.duration_min || 45);

  const sectionsHtml = codes.map((c, cIdx) => {
    const qs = Array.isArray(c.questions) ? c.questions : [];
    const byType = {
      mc: qs.filter(q => q.q_type === "mc"),
      tf: qs.filter(q => q.q_type === "tf"),
      short: qs.filter(q => q.q_type === "short"),
      essay: qs.filter(q => q.q_type === "essay")
    };
    const parts = [];
    let qNo = 1;
    let pIdx = 1;
    const roman = ["I", "II", "III", "IV"];
    const addPart = (title, desc, list) => {
      if (!list.length) return;
      parts.push(`<div class="es-part-hd"><span>PHẦN ${roman[pIdx - 1] || pIdx}. ${title}</span>${desc ? ` <span class="es-part-sub">(${desc})</span>` : ""}</div>`);
      pIdx++;
      for (const q of list) parts.push(renderExamQuestionHtml(q, qNo++));
    };
    addPart("Trắc nghiệm nhiều phương án lựa chọn", "Mỗi câu chọn 1 phương án đúng", byType.mc);
    addPart("Trắc nghiệm Đúng – Sai", "Trong mỗi ý a), b), c), d) ở mỗi câu, chọn Đúng hoặc Sai", byType.tf);
    addPart("Trắc nghiệm trả lời ngắn", "Ghi kết quả vào ô trả lời", byType.short);
    addPart("Tự luận", "Trình bày chi tiết lời giải", byType.essay);

    return `<section class="es-exam-block" data-exam-code="${esc(c.exam_code)}" data-is-last="${cIdx === codes.length - 1 ? "1" : "0"}">
      <header class="es-header-grid">
        <div class="es-h-left">
          <div class="es-h-school">${esc(schoolName)}</div>
          <div class="es-h-sub">ĐỀ KIỂM TRA CHÍNH THỨC</div>
          <div class="es-h-rule"></div>
          <div class="es-h-page-hint" data-page-hint="${esc(c.exam_code)}"></div>
        </div>
        <div class="es-h-right">
          <div class="es-h-title">${esc(exportData.title || "KỲ KIỂM TRA ĐÁNH GIÁ")}</div>
          <div class="es-h-meta">Môn: <b>${esc(subName)}</b>${exportData.grade ? (" — Khối <b>" + esc(exportData.grade) + "</b>") : ""}</div>
          <div class="es-h-dur">Thời gian làm bài: <b>${dur} phút</b> <i>(không kể thời gian phát đề)</i></div>
        </div>
        <div class="es-code-box">
          <div class="es-code-lbl">MÃ ĐỀ</div>
          <div class="es-code-num">${esc(c.exam_code)}</div>
        </div>
      </header>
      <div class="es-student-strip">
        <div class="es-st-field" style="flex:2.2"><span>Họ và tên:</span><span class="es-line"></span></div>
        <div class="es-st-field" style="flex:0.8"><span>Lớp:</span><span class="es-line"></span></div>
        <div class="es-st-field" style="flex:1"><span>SBD:</span><span class="es-line"></span></div>
      </div>
      <div class="es-exam-body">${parts.join("")}</div>
      <footer class="es-exam-end">——— HẾT MÃ ĐỀ ${esc(c.exam_code)} ———</footer>
    </section>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");

  const duplexJs = `
      const cbDuplex = document.getElementById("esToggleDuplex");
      const selSize = document.getElementById("esSelFontSize");
      const selLead = document.getElementById("esSelLineHeight");
      const paperRoot = document.getElementById("esPrintContent");

      function rebuildDuplexPadding() {
        document.querySelectorAll(".es-duplex-blank").forEach(el => el.remove());
        const useDuplex = cbDuplex ? cbDuplex.checked : true;
        // Do chinh xac chieu cao kha dung cua 1 trang A4 (297mm - 26mm le = 271mm) bang thuoc do mm thuc te
        const probe = document.createElement("div");
        probe.style.cssText = "position:absolute;visibility:hidden;height:271mm;width:1mm;";
        document.body.appendChild(probe);
        const pageH = probe.getBoundingClientRect().height || 1024;
        probe.remove();

        const blocks = Array.from(document.querySelectorAll(".es-exam-block"));
        let padded = 0;
        let totalSheets = 0;
        for (const blk of blocks) {
          const h = blk.getBoundingClientRect().height;
          const pages = Math.max(1, Math.ceil((h - 6) / pageH));
          const hint = blk.querySelector("[data-page-hint]");
          if (hint) hint.textContent = "(Đề gồm " + pages + " trang)";
          if (useDuplex && pages % 2 === 1) {
            totalSheets += Math.ceil((pages + 1) / 2);
            if (blk.dataset.isLast !== "1") {
              const blank = document.createElement("div");
              blank.className = "es-duplex-blank";
              blank.innerHTML = '<div class="es-blank-inner">Trang đệm tự động cho in 2 mặt A4 — Hết Mã đề <b>' + blk.dataset.examCode + '</b> (' + pages + ' trang)</div>';
              blk.insertAdjacentElement("afterend", blank);
              padded++;
            }
          } else {
            totalSheets += useDuplex ? Math.ceil(pages / 2) : pages;
          }
        }
        const info = document.getElementById("esDuplexInfo");
        if (info) {
          info.textContent = useDuplex
            ? (padded > 0
                ? ("• Đã tự chèn " + padded + " trang đệm (ước tính " + totalSheets + " tờ A4 in 2 mặt, tuyệt đối không dính mã đề).")
                : ("• Tất cả mã đề đều chẵn trang (ước tính " + totalSheets + " tờ A4 in 2 mặt)."))
            : ("• Chế độ in 1 mặt (ước tính " + totalSheets + " tờ A4).");
        }
      }

      if (selSize) selSize.onchange = () => { paperRoot.style.fontSize = selSize.value; rebuildDuplexPadding(); };
      if (selLead) selLead.onchange = () => { paperRoot.style.lineHeight = selLead.value; rebuildDuplexPadding(); };
      if (cbDuplex) cbDuplex.onchange = rebuildDuplexPadding;
      rebuildDuplexPadding();
  `;

  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>Bộ mã đề in A4 — ${esc(exportData.title || "EduShield")}</title>
  <link rel="stylesheet" href="${KATEX_CSS}" />
  <style>
    @page { size: A4 portrait; margin: 13mm 14mm 13mm 16mm; }
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: "Times New Roman", "Liberation Serif", Georgia, serif; color: #0f172a; margin: 0; padding: 0; background: #cbd5e1; }
    .es-toolbar { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #f8fafc; padding: 10px 16px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-family: system-ui, -apple-system, sans-serif; font-size: 12.5px; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
    .es-toolbar select { background: #1e293b; color: #fff; border: 1px solid #475569; border-radius: 6px; padding: 4px 8px; font-size: 12px; }
    .es-toolbar label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-weight: 600; }
    .es-btn-print { background: #16a34a; color: #fff; border: 0; border-radius: 8px; padding: 7px 15px; font-weight: 700; cursor: pointer; margin-left: auto; }
    .es-btn-print:hover { background: #15803d; }
    .es-paper-root { width: 210mm; max-width: 100%; margin: 14px auto; background: #fff; padding: 13mm 14mm 13mm 16mm; font-size: 12pt; line-height: 1.42; box-shadow: 0 8px 30px rgba(15,23,42,.18); }
    .es-exam-block { page-break-after: always; break-after: page; padding-bottom: 4mm; }
    .es-exam-block[data-is-last="1"] { page-break-after: auto; break-after: auto; }
    .es-duplex-blank { page-break-after: always; break-after: page; height: 268mm; display: flex; align-items: center; justify-content: center; border: 1px dashed #cbd5e1; border-radius: 6px; margin: 4mm 0; }
    .es-blank-inner { color: #94a3b8; font-style: italic; font-size: 10.5pt; text-align: center; }

    .es-header-grid { display: flex; align-items: stretch; gap: 10px; border-bottom: 1.8px solid #0f172a; padding-bottom: 7px; margin-bottom: 8px; }
    .es-h-left { flex: 1.05; text-align: center; display: flex; flex-direction: column; justify-content: center; }
    .es-h-school { font-weight: 700; font-size: 11pt; text-transform: uppercase; letter-spacing: .2px; }
    .es-h-sub { font-size: 10.5pt; font-weight: 700; margin-top: 2px; }
    .es-h-rule { width: 72px; height: 1px; background: #0f172a; margin: 4px auto 2px; }
    .es-h-page-hint { font-size: 9.5pt; font-style: italic; color: #334155; }
    .es-h-right { flex: 1.45; text-align: center; display: flex; flex-direction: column; justify-content: center; }
    .es-h-title { font-weight: 800; font-size: 11.5pt; text-transform: uppercase; }
    .es-h-meta { font-size: 11pt; margin-top: 2px; }
    .es-h-dur { font-size: 10pt; margin-top: 2px; color: #1e293b; }
    .es-code-box { min-width: 78px; border: 2px solid #0f172a; border-radius: 6px; padding: 4px 10px; text-align: center; display: flex; flex-direction: column; justify-content: center; background: #f8fafc; }
    .es-code-lbl { font-size: 8.5pt; font-weight: 700; letter-spacing: .6px; color: #334155; }
    .es-code-num { font-size: 15pt; font-weight: 800; line-height: 1.1; color: #0f172a; }

    .es-student-strip { display: flex; gap: 14px; align-items: baseline; margin: 6px 0 10px; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 11pt; background: #fcfcfd; }
    .es-st-field { display: flex; align-items: baseline; gap: 5px; white-space: nowrap; }
    .es-line { flex: 1; border-bottom: 1px dotted #475569; height: 12px; min-width: 30px; }

    .es-part-hd { font-weight: 800; font-size: 11pt; text-transform: uppercase; margin: 11px 0 6px; padding: 3px 8px; background: #f1f5f9; border-left: 3.5px solid #0f172a; }
    .es-part-sub { font-weight: 400; font-style: italic; text-transform: none; font-size: 10pt; color: #334155; }
    .es-q-item { margin-bottom: 8px; page-break-inside: avoid; break-inside: avoid; }
    .es-q-stem { text-align: justify; }
    .es-q-no { font-weight: 800; }
    .es-q-stem img, .es-opt-val img, .es-tf-val img { max-width: 100%; height: auto; display: inline-block; vertical-align: middle; margin: 4px 0; }
    .es-q-stem p, .es-opt-val p, .es-tf-val p { margin: 2px 0; display: inline; }

    .es-opts-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px 10px; margin-top: 4px; padding-left: 10px; }
    .es-opts-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; margin-top: 4px; padding-left: 10px; }
    .es-opts-1 { display: grid; grid-template-columns: 1fr; gap: 4px; margin-top: 4px; padding-left: 10px; }
    .es-opt, .es-tf-item { display: flex; align-items: baseline; gap: 5px; }
    .es-opt-lbl, .es-tf-lbl { font-weight: 700; flex-shrink: 0; }
    .es-tf-list { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; padding-left: 14px; }
    .es-short-line { display: flex; align-items: baseline; gap: 8px; margin-top: 5px; padding-left: 12px; font-style: italic; font-size: 11pt; }
    .es-dots { width: 170px; border-bottom: 1px dotted #334155; display: inline-block; }
    .es-exam-end { text-align: center; font-weight: 700; margin-top: 12px; font-size: 10.5pt; letter-spacing: .5px; color: #1e293b; }

    .katex { font-size: 1.04em; }
    @media print {
      body { background: #fff; }
      .es-toolbar { display: none !important; }
      .es-paper-root { width: auto; max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .es-duplex-blank { border: none; margin: 0; height: 264mm; }
      .es-part-hd, .es-code-box, .es-student-strip { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style></head><body>
  <div class="es-toolbar">
    <span>🖨️ <b>${codes.length} mã đề chuẩn A4</b></span>
    <span id="esMathStatus" style="color:#93c5fd">⏳ Đang dựng công thức Toán...</span>
    <label>Cỡ chữ:
      <select id="esSelFontSize">
        <option value="11pt">11pt (gọn)</option>
        <option value="12pt" selected>12pt (chuẩn)</option>
        <option value="13pt">13pt (to rõ)</option>
      </select>
    </label>
    <label>Giãn dòng:
      <select id="esSelLineHeight">
        <option value="1.32">1.32 (tiết kiệm giấy)</option>
        <option value="1.42" selected>1.42 (chuẩn)</option>
        <option value="1.55">1.55 (thoáng)</option>
      </select>
    </label>
    <label><input id="esToggleDuplex" type="checkbox" ${duplexPad ? "checked" : ""} /> Đệm trang in 2 mặt</label>
    <span id="esDuplexInfo" style="color:#86efac"></span>
    <button type="button" class="es-btn-print" onclick="window.print()">🖨️ In / Lưu PDF ngay (Ctrl+P)</button>
  </div>
  <main class="es-paper-root" id="esPrintContent">${sectionsHtml}</main>
  ${buildKatexBootScript(duplexJs)}
  </body></html>`);
  win.document.close();
  return { ok: true, count: codes.length };
}

export function printEssayRubricPdf(exportData, opts = {}) {
  const allCodes = Array.isArray(exportData && exportData.codes) ? exportData.codes : [];
  const codes = (Array.isArray(opts.selectedCodes) && opts.selectedCodes.length)
    ? allCodes.filter(c => opts.selectedCodes.includes(String(c.exam_code)))
    : allCodes;

  const essayMap = new Map();
  for (const c of codes) {
    const essays = (c.questions || []).filter(q => String(q.q_type || "").toLowerCase() === "essay");
    essays.forEach((q, idx) => {
      const qid = q.question_id || (q.stem_html || "").slice(0, 80);
      if (!essayMap.has(qid)) essayMap.set(qid, { q, codes: [] });
      essayMap.get(qid).codes.push(`${c.exam_code} (Câu TL ${idx + 1})`);
    });
  }

  if (!essayMap.size) {
    throw new Error("Kỳ thi này không có câu Tự luận nào để xuất Hướng dẫn giải & Biểu điểm.");
  }

  const subName = SUB_NAMES[String(exportData.subject_code || "").toUpperCase()] || exportData.subject_code || "";
  const schoolName = exportData.school_name || "TRƯỜNG PHỔ THÔNG";
  const rowsHtml = Array.from(essayMap.values()).map((entry, i) => {
    const q = entry.q;
    const rub = q.structured_rubric;
    let rubHtml = "";
    if (rub && Array.isArray(rub.criteria) && rub.criteria.length) {
      rubHtml = `<table class="es-rub-tbl"><thead><tr><th style="width:80%">Nội dung cần đạt / Bước giải</th><th style="width:20%">Biểu điểm</th></tr></thead><tbody>` +
        rub.criteria.map(cr => `<tr><td>${sanitizeRichHtmlKeepLatex(cr.desc || cr.label || cr.step || "")}</td><td style="text-align:center;font-weight:700">${esc(cr.pts ?? cr.max_pts ?? "")}</td></tr>`).join("") +
        `</tbody></table>`;
    } else if (q.hdg_html) {
      rubHtml = `<div class="es-hdg-box">${sanitizeRichHtmlKeepLatex(q.hdg_html)}</div>`;
    } else {
      rubHtml = `<div style="color:#64748b;font-style:italic">Chưa có [HDG] chi tiết trong file Word gốc.</div>`;
    }

    return `<article class="es-essay-card">
      <div class="es-essay-hd">
        <span>Bài Tự luận ${i + 1}</span>
        <span class="es-essay-codes">Áp dụng cho: ${esc(entry.codes.slice(0, 14).join(", "))}${entry.codes.length > 14 ? (" … (+" + (entry.codes.length - 14) + " mã)") : ""}</span>
      </div>
      <div class="es-essay-stem"><b>Đề bài:</b> ${sanitizeRichHtmlKeepLatex(q.stem_html || "")}</div>
      <div class="es-essay-sol"><b>Hướng dẫn chấm &amp; Biểu điểm:</b>${rubHtml}</div>
    </article>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");

  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>Hướng dẫn chấm & Biểu điểm Tự luận — ${esc(exportData.title || "EduShield")}</title>
  <link rel="stylesheet" href="${KATEX_CSS}" />
  <style>
    @page { size: A4 portrait; margin: 14mm 15mm; }
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: "Times New Roman", "Liberation Serif", Georgia, serif; font-size: 12pt; line-height: 1.45; color: #0f172a; margin: 0; background: #cbd5e1; }
    .es-toolbar { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; gap: 12px; align-items: center; font-family: system-ui, sans-serif; font-size: 13px; }
    .es-toolbar button { background: #2563eb; color: #fff; border: 0; border-radius: 8px; padding: 7px 15px; font-weight: 700; cursor: pointer; margin-left: auto; }
    .es-wrap { width: 210mm; max-width: 100%; margin: 14px auto; background: #fff; padding: 14mm 15mm; box-shadow: 0 8px 30px rgba(15,23,42,.18); }
    .es-doc-head { text-align: center; border-bottom: 1.8px solid #0f172a; padding-bottom: 8px; margin-bottom: 14px; }
    .es-essay-card { border: 1px solid #94a3b8; border-radius: 8px; padding: 10px 13px; margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }
    .es-essay-hd { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 6px; font-weight: 800; font-size: 12pt; border-bottom: 1px solid #cbd5e1; padding-bottom: 5px; margin-bottom: 7px; }
    .es-essay-codes { font-weight: 400; font-size: 10pt; color: #334155; }
    .es-essay-stem img, .es-hdg-box img { max-width: 100%; height: auto; }
    .es-essay-sol { margin-top: 7px; }
    .es-rub-tbl { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11.5pt; }
    .es-rub-tbl th, .es-rub-tbl td { border: 1px solid #475569; padding: 6px 9px; vertical-align: top; }
    .es-rub-tbl th { background: #f1f5f9; text-align: center; }
    .es-hdg-box { margin-top: 5px; padding: 7px 10px; background: #f8fafc; border-left: 3.5px solid #2563eb; border-radius: 4px; }
    .katex { font-size: 1.04em; }
    @media print {
      body { background: #fff; }
      .es-toolbar { display: none !important; }
      .es-wrap { width: auto; max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .es-rub-tbl th, .es-hdg-box { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style></head><body>
  <div class="es-toolbar">
    <span>📝 <b>Hướng dẫn chấm &amp; Biểu điểm Tự luận</b> (${essayMap.size} câu)</span>
    <span id="esMathStatus" style="color:#93c5fd">⏳ Đang dựng công thức Toán...</span>
    <button type="button" onclick="window.print()">🖨️ In / Lưu PDF ngay (Ctrl+P)</button>
  </div>
  <main class="es-wrap" id="esPrintContent">
    <div class="es-doc-head">
      <div style="font-size:11pt;font-weight:700;text-transform:uppercase">${esc(schoolName)}</div>
      <div style="font-weight:800;font-size:13.5pt;text-transform:uppercase;margin-top:2px">HƯỚNG DẪN CHẤM &amp; BIỂU ĐIỂM TỰ LUẬN</div>
      <div style="margin-top:2px">${esc(exportData.title || "")} — Môn: <b>${esc(subName)}</b>${exportData.grade ? (" — Khối " + esc(exportData.grade)) : ""}</div>
    </div>
    ${rowsHtml}
  </main>
  ${buildKatexBootScript("")}
  </body></html>`);
  win.document.close();
  return { ok: true, essays: essayMap.size };
}
