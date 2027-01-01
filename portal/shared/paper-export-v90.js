// EduShield v9.0 — Shared Paper Export Module (Duplex-Safe A4 Exam PDF + Standard Answer Key XLSX + Essay Rubric PDF)
// Chi ap dung cho Ky thi lap tu file Word; khoa cung voi Ket sat Ngan hang.

const SUB_NAMES = {
  TOAN: "Toán học", TVIET: "Tiếng Việt", NVAN: "Ngữ văn", ANH: "Tiếng Anh",
  KHOA_HOC: "Khoa học", TNXH: "Tự nhiên & Xã hội", DAO_DUC: "Đạo đức", TIN_CN: "Tin học & Công nghệ",
  KHTN: "Khoa học Tự nhiên", LS_DL: "Lịch sử & Địa lí", LSDL: "Lịch sử & Địa lí", TIN: "Tin học",
  GDCD: "Giáo dục công dân", CN: "Công nghệ", VAT_LI: "Vật lí", HOA_HOC: "Hóa học",
  SINH_HOC: "Sinh học", LICH_SU: "Lịch sử", DIA_LI: "Địa lí", GDKTPL: "GD KT & Pháp luật"
};

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderPrintMath(html) {
  const s = String(html || "");
  return s.replace(/\$\$([^$]+)\$\$|\$([^$]+)\$/g, (_, d1, d2) => {
    let m = String(d1 || d2 || "").trim();
    m = m
      .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1)/($2)")
      .replace(/\\sqrt\{([^}]+)\}/g, "√($1)")
      .replace(/\\le(?:q)?\b/g, "≤").replace(/\\ge(?:q)?\b/g, "≥").replace(/\\ne(?:q)?\b/g, "≠")
      .replace(/\\times\b/g, "×").replace(/\\cdot\b/g, "·").replace(/\\pm\b/g, "±")
      .replace(/\\infty\b/g, "∞").replace(/\\pi\b/g, "π")
      .replace(/\\left|\\right/g, "")
      .replace(/\^\{([^}]+)\}/g, "<sup>$1</sup>").replace(/\^([0-9a-zA-Z+-])/g, "<sup>$1</sup>")
      .replace(/_\{([^}]+)\}/g, "<sub>$1</sub>").replace(/_([0-9a-zA-Z])/g, "<sub>$1</sub>");
    return `<span class="es-math">${m}</span>`;
  });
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
  const stem = renderPrintMath(q.stem_html || "");
  let body = "";

  if (qt === "mc") {
    const opts = Array.isArray(q.options_json) ? q.options_json : [];
    const shortAll = opts.every(o => String(o || "").replace(/<[^>]+>/g, "").length <= 28);
    const cls = shortAll ? "es-opts-4" : "es-opts-2";
    body = `<div class="${cls}">` + opts.map((o, i) => `<div class="es-opt"><b>${letters[i] || (i + 1)}.</b> ${renderPrintMath(typeof o === "object" ? (o.html || o.text || "") : o)}</div>`).join("") + `</div>`;
  } else if (qt === "tf") {
    const stmts = Array.isArray(q.options_json) ? q.options_json : [];
    body = `<div class="es-tf-list">` + stmts.map((st, i) => {
      const k = (st && st.key) || ["a", "b", "c", "d"][i] || String(i + 1);
      const txt = typeof st === "object" ? (st.html || st.text || "") : st;
      return `<div class="es-tf-item"><b>${esc(k)})</b> ${renderPrintMath(txt)}</div>`;
    }).join("") + `</div>`;
  } else if (qt === "short") {
    body = `<div class="es-short-line"><i>Trả lời: ............................................................</i></div>`;
  }
  return `<div class="es-q-item"><div class="es-q-stem"><b>Câu ${displayNo}.</b> ${stem}</div>${body}</div>`;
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
    const addPart = (title, list) => {
      if (!list.length) return;
      parts.push(`<div class="es-part-hd">PHẦN ${roman[pIdx - 1] || pIdx}. ${title}</div>`);
      pIdx++;
      for (const q of list) {
        parts.push(renderExamQuestionHtml(q, qNo++));
      }
    };
    addPart("Câu trắc nghiệm nhiều phương án lựa chọn", byType.mc);
    addPart("Câu trắc nghiệm Đúng – Sai", byType.tf);
    addPart("Câu trắc nghiệm trả lời ngắn", byType.short);
    addPart("Tự luận", byType.essay);

    return `<section class="es-exam-block" data-exam-code="${esc(c.exam_code)}" data-is-last="${cIdx === codes.length - 1 ? "1" : "0"}">
      <div class="es-header-grid">
        <div class="es-h-left">
          <div style="font-weight:700;text-transform:uppercase">${esc(schoolName)}</div>
          <div style="font-size:11pt">ĐỀ KIỂM TRA CHÍNH THỨC</div>
        </div>
        <div class="es-h-right">
          <div style="font-weight:800;text-transform:uppercase">${esc(exportData.title || "KỲ KIỂM TRA")}</div>
          <div>Môn: <b>${esc(subName)}</b> ${exportData.grade ? ("— Khối " + esc(exportData.grade)) : ""} • Thời gian: <b>${dur} phút</b></div>
        </div>
      </div>
      <div class="es-meta-bar">
        <div>Họ và tên: ............................................................ Lớp: .............. SBD: ....................</div>
        <div class="es-code-box">MÃ ĐỀ: ${esc(c.exam_code)}</div>
      </div>
      <div class="es-exam-body">${parts.join("")}</div>
      <div class="es-exam-end">——— HẾT MÃ ĐỀ ${esc(c.exam_code)} ———</div>
    </section>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");

  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>Bộ mã đề in A4 — ${esc(exportData.title || "EduShield")}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 15mm 14mm 15mm; }
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: "Times New Roman", Georgia, serif; font-size: 12pt; line-height: 1.42; color: #000; margin: 0; padding: 0; background: #e2e8f0; }
    .es-toolbar { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-family: system-ui, sans-serif; font-size: 13px; }
    .es-toolbar button { background: #16a34a; color: #fff; border: 0; border-radius: 7px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
    .es-paper-root { max-width: 210mm; margin: 12px auto; background: #fff; padding: 14mm 15mm; box-shadow: 0 6px 24px rgba(0,0,0,.15); }
    .es-exam-block { page-break-after: always; break-after: page; padding-bottom: 6mm; }
    .es-exam-block[data-is-last="1"] { page-break-after: auto; break-after: auto; }
    .es-duplex-blank { page-break-after: always; break-after: page; min-height: 245mm; display: flex; align-items: center; justify-content: center; border: 1px dashed #cbd5e1; color: #64748b; font-style: italic; font-size: 11pt; }
    .es-header-grid { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1.5px solid #000; padding-bottom: 6px; margin-bottom: 8px; text-align: center; }
    .es-h-left { width: 42%; } .es-h-right { width: 58%; }
    .es-meta-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 11.5pt; }
    .es-code-box { border: 2px solid #000; padding: 3px 10px; font-weight: 800; font-size: 12.5pt; white-space: nowrap; }
    .es-part-hd { font-weight: 800; text-transform: uppercase; margin: 10px 0 6px; font-size: 11.5pt; }
    .es-q-item { margin-bottom: 8px; page-break-inside: avoid; break-inside: avoid; }
    .es-opts-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px 10px; margin-top: 3px; padding-left: 12px; }
    .es-opts-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px 14px; margin-top: 3px; padding-left: 12px; }
    .es-tf-list { padding-left: 14px; margin-top: 3px; }
    .es-tf-item { margin-bottom: 2px; }
    .es-short-line { margin-top: 3px; padding-left: 12px; }
    .es-exam-end { text-align: center; font-weight: 700; margin-top: 12px; font-size: 11pt; }
    .es-math { font-family: Cambria, "Times New Roman", serif; font-style: italic; }
    @media print {
      body { background: #fff; }
      .es-toolbar { display: none !important; }
      .es-paper-root { max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .es-duplex-blank { border: none; color: #94a3b8; }
    }
  </style></head><body>
  <div class="es-toolbar">
    <span>🖨️ <b>${codes.length} mã đề chuẩn A4</b> (${duplexPad ? "Đã bật chống dính mã khi in 2 mặt" : "In 1 mặt"})</span>
    <span id="esDuplexInfo" style="color:#86efac"></span>
    <button type="button" onclick="window.print()">🖨️ In / Lưu PDF ngay (Ctrl+P)</button>
  </div>
  <div class="es-paper-root" id="esPaperRoot">${sectionsHtml}</div>
  <script>
    (function() {
      const duplexPad = ${duplexPad ? "true" : "false"};
      if (!duplexPad) return;
      const A4_PAGE_PX = 1016;
      const blocks = Array.from(document.querySelectorAll(".es-exam-block"));
      let padded = 0;
      for (const blk of blocks) {
        if (blk.dataset.isLast === "1") continue;
        const pages = Math.max(1, Math.ceil(blk.scrollHeight / A4_PAGE_PX));
        if (pages % 2 === 1) {
          const blank = document.createElement("div");
          blank.className = "es-duplex-blank";
          blank.textContent = "— Trang đệm tự động cho in 2 mặt A4 (Hết Mã đề " + blk.dataset.examCode + " • " + pages + " trang) —";
          blk.insertAdjacentElement("afterend", blank);
          padded++;
        }
      }
      const info = document.getElementById("esDuplexInfo");
      if (info) info.textContent = padded > 0 ? ("• Đã tự chèn " + padded + " trang đệm để không dính mã đề khi in 2 mặt.") : "• Tất cả mã đề đều có số trang chẵn, sẵn sàng in 2 mặt.";
    })();
  <\/script></body></html>`);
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
      if (!essayMap.has(qid)) {
        essayMap.set(qid, { q, codes: [], ordSample: idx + 1 });
      }
      essayMap.get(qid).codes.push(`${c.exam_code} (Câu TL ${idx + 1})`);
    });
  }

  if (!essayMap.size) {
    throw new Error("Kỳ thi này không có câu Tự luận nào để xuất Hướng dẫn giải & Biểu điểm.");
  }

  const subName = SUB_NAMES[String(exportData.subject_code || "").toUpperCase()] || exportData.subject_code || "";
  const rowsHtml = Array.from(essayMap.values()).map((entry, i) => {
    const q = entry.q;
    const rub = q.structured_rubric;
    let rubHtml = "";
    if (rub && Array.isArray(rub.criteria) && rub.criteria.length) {
      rubHtml = `<table class="es-rub-tbl"><thead><tr><th style="width:78%">Nội dung cần đạt / Bước giải</th><th style="width:22%">Điểm</th></tr></thead><tbody>` +
        rub.criteria.map(cr => `<tr><td>${renderPrintMath(cr.desc || cr.label || cr.step || "")}</td><td style="text-align:center;font-weight:700">${esc(cr.pts ?? cr.max_pts ?? "")}</td></tr>`).join("") +
        `</tbody></table>`;
    } else if (q.hdg_html) {
      rubHtml = `<div class="es-hdg-box">${renderPrintMath(q.hdg_html)}</div>`;
    } else {
      rubHtml = `<div style="color:#64748b;font-style:italic">Chưa có [HDG] chi tiết trong file Word gốc.</div>`;
    }

    return `<div class="es-essay-card">
      <div class="es-essay-hd">Bài Tự luận ${i + 1} <span style="font-weight:400;font-size:10.5pt;color:#334155">— Xuất hiện ở: ${esc(entry.codes.slice(0, 12).join(", "))}${entry.codes.length > 12 ? (" … (+" + (entry.codes.length - 12) + " mã)") : ""}</span></div>
      <div class="es-essay-stem"><b>Đề bài:</b> ${renderPrintMath(q.stem_html || "")}</div>
      <div style="margin-top:6px"><b>Hướng dẫn chấm &amp; Biểu điểm:</b>${rubHtml}</div>
    </div>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");

  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>Hướng dẫn chấm & Biểu điểm Tự luận — ${esc(exportData.title || "EduShield")}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body { font-family: "Times New Roman", Georgia, serif; font-size: 12pt; line-height: 1.45; color: #000; margin: 0; background: #e2e8f0; }
    .es-toolbar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; gap: 10px; align-items: center; font-family: system-ui, sans-serif; font-size: 13px; }
    .es-toolbar button { background: #2563eb; color: #fff; border: 0; border-radius: 7px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
    .es-wrap { max-width: 210mm; margin: 12px auto; background: #fff; padding: 15mm; box-shadow: 0 6px 24px rgba(0,0,0,.15); }
    .es-essay-card { border: 1px solid #94a3b8; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }
    .es-essay-hd { font-weight: 800; font-size: 12.5pt; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 6px; }
    .es-rub-tbl { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11.5pt; }
    .es-rub-tbl th, .es-rub-tbl td { border: 1px solid #64748b; padding: 5px 8px; }
    .es-rub-tbl th { background: #f1f5f9; }
    .es-hdg-box { margin-top: 4px; padding: 6px 8px; background: #f8fafc; border-left: 3px solid #2563eb; }
    .es-math { font-family: Cambria, "Times New Roman", serif; font-style: italic; }
    @media print { body { background: #fff; } .es-toolbar { display: none !important; } .es-wrap { max-width: none; margin: 0; padding: 0; box-shadow: none; } }
  </style></head><body>
  <div class="es-toolbar">
    <span>📝 <b>Hướng dẫn giải &amp; Biểu điểm Tự luận</b> (${essayMap.size} câu)</span>
    <button type="button" onclick="window.print()">🖨️ In / Lưu PDF ngay (Ctrl+P)</button>
  </div>
  <div class="es-wrap">
    <div style="text-align:center;border-bottom:1.5px solid #000;padding-bottom:8px;margin-bottom:12px">
      <div style="font-weight:800;font-size:13.5pt;text-transform:uppercase">HƯỚNG DẪN CHẤM &amp; BIỂU ĐIỂM TỰ LUẬN</div>
      <div>${esc(exportData.title || "")} — Môn: <b>${esc(subName)}</b> ${exportData.grade ? ("— Khối " + esc(exportData.grade)) : ""}</div>
    </div>
    ${rowsHtml}
  </div></body></html>`);
  win.document.close();
  return { ok: true, essays: essayMap.size };
}
