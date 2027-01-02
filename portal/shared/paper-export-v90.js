// EduShield v9.0 — Universal Publication-Grade Paper Export Engine
// (Aligned MC->TF->Short Excel Answer Key + Crisp \dfrac Fractions + Clean Clutter-Free UI + DOM-Measured 4/2/1 Columns + Zero-Clip True A4 Paginator + Smart Duplex Auto-Fit)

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

function isUuidLike(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || "").trim());
}

export function buildFooterLeftLabel(examTitle, subName, gradeNum) {
  const title = String(examTitle || "").trim();
  const sub = String(subName || "").trim();
  const gNum = Number(gradeNum || 0);
  const tLow = title.toLowerCase();
  const subCore = sub.toLowerCase().replace(/\s+học$/i, "").trim();
  const hasSub = subCore && tLow.includes(subCore);
  const hasGrade = gNum > 0 && new RegExp("\\b" + gNum + "\\b").test(tLow);
  if (hasSub && (hasGrade || !gNum)) return title;
  const parts = [title];
  if (sub && !hasSub) parts.push(sub);
  if (gNum > 0 && !hasGrade) parts.push("Khối " + gNum);
  return parts.filter(Boolean).join(" — ");
}

export function resolveManagingAuthority(exportData) {
  const direct = String((exportData && exportData.managing_authority) || "").trim();
  if (direct) return direct;
  const levels = Array.isArray(exportData && exportData.school_levels) ? exportData.school_levels : [];
  const grade = Number((exportData && exportData.grade) || 0);
  const isHighSchool = levels.includes("UPPER_SECONDARY") || (grade >= 10 && grade <= 12);
  const prov = String((exportData && exportData.prov_id) || "").trim();
  const ward = String((exportData && exportData.ward_id) || "").trim();
  if (isHighSchool) {
    return prov ? `SỞ GIÁO DỤC VÀ ĐÀO TẠO ${prov}` : "SỞ GIÁO DỤC VÀ ĐÀO TẠO";
  }
  return ward ? `UBND PHƯỜNG / XÃ ${ward}` : "UBND PHƯỜNG / XÃ";
}

// Nang phan so trong dong \frac -> \dfrac de to, ro, sac net nhu sach giao khoa
// (giu nguyen \frac neu nam trong so mu ^{...}, chi so duoi _{...} hoac phan so long nhau)
export function promoteTopLevelFractionsToDfrac(expr) {
  const s = String(expr || "");
  if (!s.includes("\\frac")) return s;
  let out = "";
  let depth = 0;
  let scriptDepth = 0;
  const scriptStack = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if ((ch === "^" || ch === "_") && s[i + 1] === "{") {
      out += ch + "{";
      depth++;
      scriptDepth++;
      scriptStack.push(depth);
      i++;
      continue;
    }
    if (ch === "{") {
      depth++;
      out += ch;
      continue;
    }
    if (ch === "}") {
      if (scriptStack.length && scriptStack[scriptStack.length - 1] === depth) {
        scriptStack.pop();
        scriptDepth--;
      }
      depth = Math.max(0, depth - 1);
      out += ch;
      continue;
    }
    if (ch === "\\" && s.slice(i, i + 5) === "\\frac" && !/[a-zA-Z]/.test(s[i + 5] || "")) {
      if (depth === 0 && scriptDepth === 0) {
        out += "\\dfrac";
      } else {
        out += "\\frac";
      }
      i += 4;
      continue;
    }
    out += ch;
  }
  return out;
}

export function sanitizeRichHtmlKeepLatex(html) {
  let s = String(html == null ? "" : html);
  s = s.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  s = s.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
  s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  s = s.replace(/&nbsp;/g, " ");
  // Chuan hoa ky tu <, >, dau phay thap phan VN (16,58 -> 16{,}58) va nang phan so \frac -> \dfrac
  s = s.replace(/\$([^$\n]+)\$/g, (_, expr) => {
    let clean = expr.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    clean = clean.replace(/(\d),(\d)/g, "$1{,}$2");
    clean = promoteTopLevelFractionsToDfrac(clean);
    return "$" + clean + "$";
  });
  // Xoa khoang trang thua ngay sau "(" hoac truoc ")" de khong ngat dong xau o cuoi dong
  s = s.replace(/\(\s+(?=[$A-Za-z0-9\u00C0-\u1EF9])/g, "(").replace(/([$A-Za-z0-9\u00C0-\u1EF9])\s+\)/g, "$1)");
  // Don the rong & <br> thua truoc/sau bang thong ke tu Word
  s = s.replace(/(?:<p[^>]*>\s*(?:<br\s*\/?>)?\s*<\/p>)+/gi, "");
  s = s.replace(/(?:<br\s*\/?>\s*){2,}/gi, "<br/>");
  s = s.replace(/(?:<br\s*\/?>\s*)+(?=<table\b)/gi, "").replace(/(<\/table>)(?:\s*<br\s*\/?>)+/gi, "$1");
  // Chong xe doi cuoi dong voi cum dieu kien toan ngan trong ngoac nhu ($H \in BC$)
  s = s.replace(/\(\$[^$\n]{1,22}\$\)/g, (m) => `<span class="es-nowrap">${m}</span>`);
  return s.trim();
}

export function estimateOptionVisualLen(rawOpt) {
  const html = typeof rawOpt === "object" ? String(rawOpt.html || rawOpt.text || "") : String(rawOpt || "");
  if (/<img|<table|<svg|<br/i.test(html)) return 999;
  const fracCount = (html.match(/\\d?frac\b/g) || []).length;
  const sqrtCount = (html.match(/\\sqrt\b/g) || []).length;
  const hasWideMath = /\\cdot|\\times|\\sum|\\int|\\begin\{/.test(html);
  const plain = html
    .replace(/<[^>]+>/g, " ")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\[{}]/g, "")
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}$\s]+/g, " ")
    .trim();
  return plain.length + fracCount * 4 + sqrtCount * 3 + (hasWideMath ? 14 : 0);
}

// Ham gom thu tu cau hoi DUNG CHUAN DONG BO giua De PDF va File Excel dap an: MC -> TF -> Short -> Essay
export function orderQuestionsForExamDisplay(questions) {
  const qs = Array.isArray(questions) ? questions : [];
  return {
    mc: qs.filter(q => String(q.q_type || "").toLowerCase() === "mc"),
    tf: qs.filter(q => String(q.q_type || "").toLowerCase() === "tf"),
    short: qs.filter(q => String(q.q_type || "").toLowerCase() === "short"),
    essay: qs.filter(q => String(q.q_type || "").toLowerCase() === "essay")
  };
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

  // Gom dung thu tu MC -> TF -> Short khop 100% thu tu cau tren ban in PDF
  const perCodeObj = codes.map(c => {
    const g = orderQuestionsForExamDisplay(c.questions);
    return [...g.mc, ...g.tf, ...g.short];
  });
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
      if (q && String(q.q_type || "").toLowerCase() === "short" && /^-?\d+$/.test(raw)) {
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
    const cls = maxLen <= 16 ? "es-opts-4" : (maxLen <= 52 ? "es-opts-2" : "es-opts-1");
    body = `<div class="${cls} es-opts-grid" data-auto-cols="1">` + opts.map((o, i) => {
      const html = sanitizeRichHtmlKeepLatex(typeof o === "object" ? (o.html || o.text || "") : o);
      return `<div class="es-opt"><span class="es-opt-lbl">${letters[i] || (i + 1)}.</span><div class="es-opt-val">${html}</div></div>`;
    }).join("") + `</div>`;
  } else if (qt === "tf") {
    const stmts = Array.isArray(q.options_json) ? q.options_json : [];
    body = `<div class="es-tf-list">` + stmts.map((st, i) => {
      const k = (st && st.key) || ["a", "b", "c", "d"][i] || String(i + 1);
      const html = sanitizeRichHtmlKeepLatex(typeof st === "object" ? (st.html || st.text || "") : st);
      return `<div class="es-tf-item"><span class="es-tf-lbl">${esc(k)})</span><div class="es-tf-val">${html}</div><span class="es-tf-boxes"><span class="es-tf-chk">Đ</span><span class="es-tf-chk">S</span></span></div>`;
    }).join("") + `</div>`;
  } else if (qt === "short") {
    body = `<div class="es-short-line"><span>Trả lời:</span><span class="es-short-box"></span></div>`;
  }
  return `<div class="es-q-item"><div class="es-q-stem"><span class="es-q-no">Câu ${displayNo}.</span> ${stem}</div>${body}</div>`;
}

function buildSafeKatexInitBlock(afterRenderFnBody) {
  return `
  <script defer src="${KATEX_JS}"><\/script>
  <script defer src="${KATEX_AUTO_JS}"><\/script>
  <script>
    window.addEventListener("load", async function() {
      try {
        if (typeof window.renderMathInElement === "function") {
          const BS = String.fromCharCode(92);
          window.renderMathInElement(document.getElementById("esMathRoot") || document.body, {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: BS + "[", right: BS + "]", display: true },
              { left: "$", right: "$", display: false },
              { left: BS + "(", right: BS + ")", display: false }
            ],
            throwOnError: false,
            strict: "ignore",
            trust: true
          });
        }
      } catch (_) {}

      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
      const imgs = Array.from(document.querySelectorAll("img"));
      await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; })));

      ${afterRenderFnBody}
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
  const rawSchool = String(exportData.school_name || "").trim();
  const schoolName = (rawSchool && !isUuidLike(rawSchool)) ? rawSchool : "TRƯỜNG PHỔ THÔNG";
  const managingAuth = resolveManagingAuthority(exportData);
  const examTitle = String(exportData.title || "KỲ KIỂM TRA ĐÁNH GIÁ").trim();
  const dur = Number(exportData.duration_min || 45);
  const gradeLabel = exportData.grade ? `Khối ${exportData.grade}` : "";
  const academicYear = String(exportData.academic_year || "").trim();

  const stagingExamsHtml = codes.map((c) => {
    const byType = orderQuestionsForExamDisplay(c.questions);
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

    return `<div class="es-src-exam" data-exam-code="${esc(c.exam_code)}">
      <div class="es-src-header">
        <header class="es-header-grid">
          <div class="es-h-left">
            <div class="es-h-auth" data-bind-auth>${esc(managingAuth)}</div>
            <div class="es-h-school" data-bind-school>${esc(schoolName)}</div>
            <div class="es-h-rule"></div>
            <div class="es-h-official">ĐỀ KIỂM TRA CHÍNH THỨC</div>
            <div class="es-h-page-hint" data-page-hint></div>
          </div>
          <div class="es-h-right">
            <div class="es-h-title">${esc(examTitle)}</div>
            ${academicYear ? `<div class="es-h-year">Năm học: ${esc(academicYear)}</div>` : ""}
            <div class="es-h-meta">Môn: <b>${esc(subName)}</b>${gradeLabel ? (" — <b>" + esc(gradeLabel) + "</b>") : ""}</div>
            <div class="es-h-dur">Thời gian làm bài: <b>${dur} phút</b> <i>(không kể thời gian phát đề)</i></div>
          </div>
          <div class="es-code-box">
            <div class="es-code-lbl">MÃ ĐỀ</div>
            <div class="es-code-num">${esc(c.exam_code)}</div>
          </div>
        </header>
        <div class="es-student-strip">
          <div class="es-st-field" style="flex:2.3"><span>Họ và tên:</span><span class="es-line"></span></div>
          <div class="es-st-field" style="flex:0.8"><span>Lớp:</span><span class="es-line"></span></div>
          <div class="es-st-field" style="flex:1"><span>SBD:</span><span class="es-line"></span></div>
        </div>
        <div class="es-direct-score-strip">
          <div class="es-score-box">Điểm</div>
          <div class="es-remark-box">Lời phê của giáo viên:</div>
        </div>
      </div>
      <div class="es-src-items">${parts.join("")}<div class="es-exam-end">——— HẾT MÃ ĐỀ ${esc(c.exam_code)} ———<div class="es-exam-note">Thí sinh không được sử dụng tài liệu. Cán bộ coi thi không giải thích gì thêm.</div></div></div>
    </div>`;
  }).join("");

  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");

  const paginatorJs = `
      const stageRoot = document.getElementById("esMathRoot");
      const outRoot = document.getElementById("esPagesOutput");
      const cbDuplex = document.getElementById("esToggleDuplex");
      const selSize = document.getElementById("esSelFontSize");
      const selLead = document.getElementById("esSelLineHeight");
      const selPreset = document.getElementById("esSelPreset");
      const cbDirect = document.getElementById("esToggleDirectMode");
      const inpAuth = document.getElementById("esInpAuth");
      const inpSchool = document.getElementById("esInpSchool");
      const footLeftTxt = ${JSON.stringify(buildFooterLeftLabel(examTitle, subName, exportData.grade))};

      function createA4Page(isLastOverall) {
        const pg = document.createElement("section");
        pg.className = "es-a4-page";
        if (isLastOverall) pg.classList.add("es-last-page");
        const body = document.createElement("div");
        body.className = "es-a4-body";
        const foot = document.createElement("footer");
        foot.className = "es-a4-footer";
        pg.appendChild(body);
        pg.appendChild(foot);
        return { pg, body, foot };
      }

      function paginateAllExams() {
        const fontSize = selSize ? selSize.value : "12pt";
        const lineHeight = selLead ? selLead.value : "1.45";
        const useDuplex = cbDuplex ? cbDuplex.checked : true;
        const authTxt = (inpAuth && inpAuth.value || "").trim();
        const schTxt = (inpSchool && inpSchool.value || "").trim();

        outRoot.style.fontSize = fontSize;
        outRoot.style.lineHeight = lineHeight;
        outRoot.innerHTML = "";

        const bodyMm = document.body.classList.contains("es-compact-mode") ? 270 : 265;
        const ruler = document.createElement("div");
        ruler.style.cssText = "position:fixed;left:-9999px;top:0;height:" + bodyMm + "mm;width:1mm;";
        document.body.appendChild(ruler);
        const maxBodyPx = ruler.getBoundingClientRect().height || 1001;
        ruler.remove();

        const srcExams = Array.from(stageRoot.querySelectorAll(".es-src-exam"));
        let totalPagesAll = 0;
        let paddedBlanks = 0;
        const allBuiltPages = [];

        function measureAndOptimizeOptionColumns(containerEl, bodyW) {
          const grids = containerEl.querySelectorAll('.es-opts-grid[data-auto-cols="1"]');
          if (!grids.length) return;
          const probeWrap = document.createElement("div");
          probeWrap.style.cssText = "position:fixed;left:-99999px;top:0;visibility:hidden;font-size:" + fontSize + ";line-height:" + lineHeight + ";font-family:inherit;";
          document.body.appendChild(probeWrap);
          for (const g of grids) {
            const opts = Array.from(g.querySelectorAll(".es-opt"));
            let maxW = 0;
            let forceOneCol = false;
            for (const o of opts) {
              if (o.querySelector("table, pre")) { forceOneCol = true; break; }
              const clone = o.cloneNode(true);
              clone.style.cssText = "display:inline-flex;white-space:nowrap;width:auto;";
              probeWrap.innerHTML = "";
              probeWrap.appendChild(clone);
              const w = clone.getBoundingClientRect().width;
              if (w > maxW) maxW = w;
            }
            g.classList.remove("es-opts-4", "es-opts-2", "es-opts-1");
            if (forceOneCol || maxW > bodyW * 0.46) g.classList.add("es-opts-1");
            else if (maxW <= bodyW * 0.225) g.classList.add("es-opts-4");
            else g.classList.add("es-opts-2");
          }
          probeWrap.remove();
        }

        srcExams.forEach((src, eIdx) => {
          const code = src.dataset.examCode || "";
          const headerNode = src.querySelector(".es-src-header").cloneNode(true);
          headerNode.querySelectorAll("[data-bind-auth]").forEach(el => { el.textContent = authTxt; el.style.display = authTxt ? "" : "none"; });
          headerNode.querySelectorAll("[data-bind-school]").forEach(el => { el.textContent = schTxt || "TRƯỜNG PHỔ THÔNG"; });

          const items = Array.from(src.querySelector(".es-src-items").children).map(el => el.cloneNode(true));
          const examPages = [];

          let cur = createA4Page(false);
          outRoot.appendChild(cur.pg);
          cur.body.appendChild(headerNode);
          examPages.push(cur);

          const bodyW = cur.body.getBoundingClientRect().width || 676;
          for (let i = 0; i < items.length; i++) {
            const node = items[i];
            measureAndOptimizeOptionColumns(node, bodyW);
            cur.body.appendChild(node);

            if (cur.body.scrollHeight > maxBodyPx + 2) {
              if (cur.body.children.length > 1) {
                cur.body.removeChild(node);
                let orphanHead = null;
                if (cur.body.lastElementChild && cur.body.lastElementChild.classList.contains("es-part-hd")) {
                  orphanHead = cur.body.lastElementChild;
                  cur.body.removeChild(orphanHead);
                }
                cur = createA4Page(false);
                outRoot.appendChild(cur.pg);
                examPages.push(cur);
                if (orphanHead) cur.body.appendChild(orphanHead);
                cur.body.appendChild(node);
              }
              if (cur.body.scrollHeight > maxBodyPx + 2) {
                const tfList = node.querySelector(".es-tf-list");
                if (tfList && tfList.children.length > 1) {
                  const overflowItems = [];
                  while (cur.body.scrollHeight > maxBodyPx + 2 && tfList.children.length > 1) {
                    overflowItems.unshift(tfList.lastElementChild);
                    tfList.removeChild(tfList.lastElementChild);
                  }
                  if (overflowItems.length) {
                    cur = createA4Page(false);
                    outRoot.appendChild(cur.pg);
                    examPages.push(cur);
                    const contWrap = document.createElement("div");
                    contWrap.className = "es-q-item";
                    const contList = document.createElement("div");
                    contList.className = "es-tf-list";
                    overflowItems.forEach(it => contList.appendChild(it));
                    contWrap.appendChild(contList);
                    cur.body.appendChild(contWrap);
                  }
                }
              }
            }
          }

          const totalForCode = examPages.length;
          const hintEl = examPages[0].pg.querySelector("[data-page-hint]");
          if (hintEl) hintEl.textContent = "(Đề gồm " + totalForCode + " trang)";

          examPages.forEach((pObj, pIdx) => {
            pObj.foot.innerHTML =
              '<span class="es-ft-left">' + footLeftTxt + '</span>' +
              '<span class="es-ft-right">Mã đề <b>' + code + '</b> — Trang <b>' + (pIdx + 1) + '/' + totalForCode + '</b></span>';
            allBuiltPages.push(pObj.pg);
          });
          totalPagesAll += totalForCode;

          if (useDuplex && totalForCode % 2 === 1 && eIdx < srcExams.length - 1) {
            const blank = document.createElement("section");
            blank.className = "es-a4-page es-duplex-blank";
            blank.innerHTML = '<div class="es-blank-box">Trang đệm in 2 mặt — Hết Mã đề ' + code + '</div>';
            outRoot.appendChild(blank);
            allBuiltPages.push(blank);
            paddedBlanks++;
          }
        });

        if (allBuiltPages.length) {
          allBuiltPages[allBuiltPages.length - 1].classList.add("es-last-page");
        }

        const totalWithBlank = totalPagesAll + paddedBlanks;
        const sheets = useDuplex ? Math.ceil(totalWithBlank / 2) : totalPagesAll;
        const info = document.getElementById("esDuplexInfo");
        if (info) {
          info.textContent = srcExams.length + " mã • " + sheets + " tờ A4";
        }
      }

      if (selPreset) {
        selPreset.onchange = () => {
          const v = selPreset.value;
          document.body.classList.toggle("es-compact-mode", v === "autofit_even");
          if (v === "autofit_even") { if (selSize) selSize.value = "11pt"; if (selLead) selLead.value = "1.34"; }
          else if (v === "large") { if (selSize) selSize.value = "13pt"; if (selLead) selLead.value = "1.55"; }
          else { if (selSize) selSize.value = "12pt"; if (selLead) selLead.value = "1.45"; }
          paginateAllExams();
        };
      }
      if (cbDirect) {
        cbDirect.onchange = () => {
          document.body.classList.toggle("es-direct-mode", cbDirect.checked);
          paginateAllExams();
        };
      }
      if (selSize) selSize.onchange = paginateAllExams;
      if (selLead) selLead.onchange = paginateAllExams;
      if (cbDuplex) cbDuplex.onchange = paginateAllExams;
      if (inpAuth) inpAuth.oninput = paginateAllExams;
      if (inpSchool) inpSchool.oninput = paginateAllExams;
      paginateAllExams();
  `;

  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>${esc(examTitle)}</title>
  <link rel="stylesheet" href="${KATEX_CSS}" />
  <style>
    @page { size: A4 portrait; margin: 0; }
    *, *::before, *::after { box-sizing: border-box; }
    body { font-family: "Times New Roman", "Liberation Serif", Georgia, serif; color: #0f172a; margin: 0; padding: 0; background: #cbd5e1; }

    .es-toolbar { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #f8fafc; padding: 8px 14px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-family: system-ui, -apple-system, sans-serif; font-size: 12px; box-shadow: 0 2px 10px rgba(0,0,0,.28); }
    .es-toolbar input[type="text"] { background: #1e293b; color: #fff; border: 1px solid #475569; border-radius: 6px; padding: 4px 8px; font-size: 12px; }
    .es-toolbar select { background: #1e293b; color: #fff; border: 1px solid #475569; border-radius: 6px; padding: 4px 7px; font-size: 12px; }
    .es-toolbar label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-weight: 600; }
    .es-pill-stat { background: #1e293b; color: #93c5fd; border: 1px solid #334155; border-radius: 999px; padding: 3px 9px; font-weight: 700; font-size: 11.5px; }
    .es-btn-print { background: #16a34a; color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; margin-left: auto; }
    .es-btn-print:hover { background: #15803d; }

    #esMathRoot { position: fixed; left: -99999px; top: 0; width: 179mm; visibility: hidden; pointer-events: none; }

    #esPagesOutput { display: flex; flex-direction: column; align-items: center; padding: 14px 0 28px; gap: 14px; font-size: 12pt; line-height: 1.45; }
    .es-a4-page { width: 210mm; height: 297mm; background: #fff; padding: 13mm 15mm 19mm 16mm; position: relative; overflow: hidden; box-shadow: 0 8px 26px rgba(15,23,42,.2); page-break-after: always; break-after: page; }
    .es-a4-page.es-last-page { page-break-after: auto; break-after: auto; }
    .es-a4-body { width: 100%; height: 265mm; overflow: hidden; }
    .es-a4-footer { position: absolute; left: 16mm; right: 15mm; bottom: 8mm; border-top: 0.75pt solid #94a3b8; padding-top: 4px; display: flex; justify-content: space-between; align-items: center; font-size: 9.5pt; color: #334155; }
    .es-ft-right { color: #0f172a; }

    .es-duplex-blank { display: flex; align-items: center; justify-content: center; }
    .es-blank-box { text-align: center; color: #94a3b8; font-style: italic; font-size: 10.5pt; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 14px 20px; }

    .es-header-grid { display: flex; align-items: stretch; gap: 10px; border-bottom: 1.6pt solid #0f172a; padding-bottom: 6px; margin-bottom: 7px; }
    .es-h-left { flex: 1.1; text-align: center; display: flex; flex-direction: column; justify-content: center; }
    .es-h-auth { font-size: 9.8pt; font-weight: 600; text-transform: uppercase; letter-spacing: .15px; color: #1e293b; }
    .es-h-school { font-size: 10.5pt; font-weight: 800; text-transform: uppercase; margin-top: 1px; color: #0f172a; }
    .es-h-rule { width: 84px; height: 0; border-bottom: 1pt solid #0f172a; margin: 3px auto; }
    .es-h-official { font-size: 9.5pt; font-weight: 700; letter-spacing: .3px; }
    .es-h-page-hint { font-size: 9pt; font-style: italic; color: #334155; margin-top: 1px; }

    .es-h-right { flex: 1.35; text-align: center; display: flex; flex-direction: column; justify-content: center; }
    .es-h-title { font-weight: 800; font-size: 11.5pt; text-transform: uppercase; }
    .es-h-year { font-size: 9.8pt; font-weight: 600; color: #1e293b; margin-top: 1px; }
    .es-h-meta { font-size: 10.8pt; margin-top: 2px; }
    .es-h-dur { font-size: 9.8pt; margin-top: 2px; color: #1e293b; }

    .es-code-box { min-width: 74px; border: 1.8pt solid #0f172a; border-radius: 6px; padding: 4px 9px; text-align: center; display: flex; flex-direction: column; justify-content: center; background: #f8fafc; }
    .es-code-lbl { font-size: 8.5pt; font-weight: 700; letter-spacing: .5px; color: #334155; }
    .es-code-num { font-size: 15pt; font-weight: 800; line-height: 1.1; color: #0f172a; }

    .es-student-strip { display: flex; gap: 12px; align-items: baseline; margin: 5px 0 9px; padding: 4px 8px; border: 0.8pt solid #94a3b8; border-radius: 5px; font-size: 10.8pt; background: #fcfcfd; }
    .es-st-field { display: flex; align-items: baseline; gap: 5px; white-space: nowrap; }
    .es-line { flex: 1; border-bottom: 1px dotted #475569; height: 11px; min-width: 28px; }

    .es-direct-score-strip { display: none; border: 0.9pt solid #334155; border-radius: 5px; margin: -4px 0 9px; min-height: 46px; }
    body.es-direct-mode .es-direct-score-strip { display: flex; }
    .es-score-box { width: 92px; border-right: 0.9pt solid #334155; padding: 4px 6px; text-align: center; font-weight: 700; font-size: 10pt; }
    .es-remark-box { flex: 1; padding: 4px 8px; font-size: 10pt; font-style: italic; color: #334155; }

    .es-part-hd { font-weight: 800; font-size: 10.8pt; text-transform: uppercase; margin: 9px 0 5px; padding: 3px 8px; background: #f1f5f9; border-left: 3pt solid #0f172a; }
    .es-part-sub { font-weight: 400; font-style: italic; text-transform: none; font-size: 9.8pt; color: #334155; }

    .es-q-item { margin-bottom: 8px; }
    .es-q-stem { text-align: justify; }
    .es-q-no { font-weight: 800; }
    .es-nowrap { white-space: nowrap; }
    .es-q-stem img, .es-opt-val img, .es-tf-val img, .es-q-stem svg { max-width: 100%; max-height: 115mm; width: auto; height: auto; object-fit: contain; display: inline-block; vertical-align: middle; margin: 3px 0; }
    .es-q-stem pre, .es-opt-val pre, .es-tf-val pre { font-family: "Consolas", "Courier New", monospace; font-size: 9.8pt; line-height: 1.35; background: #f8fafc; border: 0.7pt solid #cbd5e1; border-radius: 4px; padding: 5px 8px; white-space: pre-wrap; word-break: break-word; margin: 4px 0; }
    .es-q-stem code, .es-opt-val code { font-family: "Consolas", "Courier New", monospace; font-size: 0.92em; }
    .es-q-stem p, .es-opt-val p, .es-tf-val p { margin: 2px 0; display: inline; }

    .es-opts-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 10px; margin-top: 5px; padding-left: 10px; }
    .es-opts-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; margin-top: 5px; padding-left: 10px; }
    .es-opts-1 { display: grid; grid-template-columns: 1fr; gap: 6px; margin-top: 5px; padding-left: 10px; }
    .es-opt, .es-tf-item { display: flex; align-items: baseline; gap: 5px; }
    .es-opt-lbl, .es-tf-lbl { font-weight: 700; flex-shrink: 0; }
    .es-tf-val { flex: 1; }
    .es-tf-list { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; padding-left: 14px; }
    .es-tf-boxes { display: none; gap: 4px; flex-shrink: 0; margin-left: 8px; }
    body.es-direct-mode .es-tf-boxes { display: inline-flex; }
    .es-tf-chk { display: inline-flex; align-items: center; justify-content: center; width: 17px; height: 17px; border: 0.8pt solid #334155; border-radius: 3px; font-size: 9pt; font-weight: 700; }
    .es-short-line { display: flex; align-items: center; gap: 8px; margin-top: 5px; padding-left: 12px; font-style: italic; font-size: 10.8pt; }
    .es-short-box { display: inline-block; width: 165px; height: 20px; border: 0.8pt solid #475569; border-radius: 3px; background: #fff; }
    .es-exam-end { text-align: center; font-weight: 700; margin-top: 10px; font-size: 10.5pt; letter-spacing: .5px; color: #1e293b; }
    .es-exam-note { font-weight: 400; font-style: italic; font-size: 9.5pt; color: #334155; margin-top: 3px; letter-spacing: 0; }

    body.es-compact-mode .es-a4-page { padding: 10.5mm 13mm 16.5mm 14mm; }
    body.es-compact-mode .es-a4-body { height: 270mm; }
    body.es-compact-mode .es-a4-footer { left: 14mm; right: 13mm; bottom: 6.5mm; }
    body.es-compact-mode .es-q-item { margin-bottom: 5px; }
    body.es-compact-mode .es-part-hd { margin: 7px 0 4px; }

    .katex { font-size: 1.02em; }
    .katex .mfrac { margin: 0 1px; }
    .katex .mfrac .frac-line { border-bottom-width: 0.055em; }
    .katex .mfrac .sizing.reset-size6.size3 { font-size: 0.82em; }
    .es-q-stem table, .es-essay-stem table, .es-hdg-box table { border-collapse: collapse; margin: 5px auto 6px; max-width: 100%; font-size: 11pt; }
    .es-q-stem th, .es-q-stem td, .es-essay-stem th, .es-essay-stem td, .es-hdg-box th, .es-hdg-box td { border: 0.8pt solid #334155; padding: 3px 10px; text-align: center; vertical-align: middle; }
    .es-q-stem th, .es-essay-stem th, .es-hdg-box th { background: #f8fafc; font-weight: 700; }
    .es-q-stem td:first-child, .es-essay-stem td:first-child { font-weight: 600; text-align: left; }

    @media print {
      body { background: #fff; }
      .es-toolbar, #esMathRoot { display: none !important; }
      #esPagesOutput { padding: 0; gap: 0; display: block; }
      .es-a4-page { margin: 0; box-shadow: none; width: 210mm; height: 297mm; }
      .es-blank-box { display: none !important; }
      .es-part-hd, .es-code-box, .es-student-strip { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style></head><body>
  <div class="es-toolbar">
    <input id="esInpAuth" type="text" value="${esc(managingAuth)}" placeholder="Cấp quản lý trực tiếp" style="width:185px" />
    <input id="esInpSchool" type="text" value="${esc(schoolName)}" placeholder="Tên trường" style="width:195px" />
    <select id="esSelPreset" title="Bố cục trang">
      <option value="standard" selected>Chuẩn (12pt)</option>
      <option value="autofit_even">Tối ưu 2 mặt</option>
      <option value="large">To rõ (13pt)</option>
    </select>
    <select id="esSelFontSize" title="Cỡ chữ">
      <option value="11pt">11pt</option>
      <option value="12pt" selected>12pt</option>
      <option value="13pt">13pt</option>
    </select>
    <select id="esSelLineHeight" title="Giãn dòng">
      <option value="1.34">Giãn 1.34</option>
      <option value="1.45" selected>Giãn 1.45</option>
      <option value="1.55">Giãn 1.55</option>
    </select>
    <label><input id="esToggleDuplex" type="checkbox" ${duplexPad ? "checked" : ""} /> Đệm 2 mặt</label>
    <label><input id="esToggleDirectMode" type="checkbox" /> Làm trên đề</label>
    <span id="esDuplexInfo" class="es-pill-stat"></span>
    <button type="button" class="es-btn-print" onclick="window.print()">🖨️ In / Lưu PDF</button>
  </div>
  <div id="esMathRoot">${stagingExamsHtml}</div>
  <main id="esPagesOutput"></main>
  ${buildSafeKatexInitBlock(paginatorJs)}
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
  const rawSchool = String(exportData.school_name || "").trim();
  const schoolName = (rawSchool && !isUuidLike(rawSchool)) ? rawSchool : "TRƯỜNG PHỔ THÔNG";
  const managingAuth = resolveManagingAuthority(exportData);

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
    body { font-family: "Times New Roman", "Liberation Serif", Georgia, serif; font-size: 12pt; line-height: 1.48; color: #0f172a; margin: 0; background: #cbd5e1; }
    .es-toolbar { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #fff; padding: 9px 16px; display: flex; gap: 12px; align-items: center; font-family: system-ui, sans-serif; font-size: 13px; }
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
    .katex { font-size: 1.02em; }
    .katex .mfrac .sizing.reset-size6.size3 { font-size: 0.82em; }
    @media print {
      body { background: #fff; }
      .es-toolbar { display: none !important; }
      .es-wrap { width: auto; max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .es-rub-tbl th, .es-hdg-box { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style></head><body>
  <div class="es-toolbar">
    <span>📝 <b>Hướng dẫn chấm &amp; Biểu điểm Tự luận</b> (${essayMap.size} câu)</span>
    <button type="button" onclick="window.print()">🖨️ In / Lưu PDF</button>
  </div>
  <main class="es-wrap" id="esMathRoot">
    <div class="es-doc-head">
      <div style="font-size:10pt;font-weight:600;text-transform:uppercase">${esc(managingAuth)}</div>
      <div style="font-size:11pt;font-weight:800;text-transform:uppercase">${esc(schoolName)}</div>
      <div style="font-weight:800;font-size:13.5pt;text-transform:uppercase;margin-top:4px">HƯỚNG DẪN CHẤM &amp; BIỂU ĐIỂM TỰ LUẬN</div>
      <div style="margin-top:2px">${esc(exportData.title || "")} — Môn: <b>${esc(subName)}</b>${exportData.grade ? (" — Khối " + esc(exportData.grade)) : ""}</div>
    </div>
    ${rowsHtml}
  </main>
  ${buildSafeKatexInitBlock("")}
  </body></html>`);
  win.document.close();
  return { ok: true, essays: essayMap.size };
}

// =========================================================================
// KIEM TRA CAU TRA LOI NGAN CHO PHIEU TO TRAC NGHIEM (OMR <= 4 KI TU)
// Hop le: <= 4 ki tu (tinh ca dau am "-", dau phay ",", dau cham ".")
// Khong hop le: > 4 ki tu (VD: -1233, -1,23, 123,5, 16,58)
// =========================================================================
export function validateOmrShortAnswer(rawAnswer, maxLen = 4) {
  const raw = String(rawAnswer == null ? "" : rawAnswer);
  const parts = raw.split("|").map(part =>
    part
      .replace(/<[^>]+>/g, "")
      .replace(/\$/g, "")
      .replace(/[\u2212\u2013\u2014]/g, "-")
      .replace(/\s+/g, "")
      .trim()
  ).filter(Boolean);
  if (!parts.length) return { valid: true, normalized: "", length: 0 };
  let best = parts[0];
  for (const p of parts) {
    if (Array.from(p).length < Array.from(best).length) best = p;
  }
  const len = Array.from(best).length;
  return { valid: len <= maxLen, normalized: best, length: len };
}

function normOmrLevel(lv, collapseAboveVd) {
  const u = String(lv || "NB").trim().toUpperCase();
  if (collapseAboveVd && (u === "VDC" || u === "PT" || u === "TOH" || u === "DG" || u === "ĐG" || u === "ST")) return "VD";
  return u;
}

export function evaluateWordFilesForOmr(fileGroups, opts = {}) {
  const mode = String(opts.mode || "single_shuffle");
  const maxLen = Number(opts.maxLen || 4);
  const matrixCells = Array.isArray(opts.matrixCells) ? opts.matrixCells : [];
  const collapseAboveVd = Boolean(opts.collapseAboveVd);
  const groups = Array.isArray(fileGroups) ? fileGroups : [];

  const rejected = [];
  const filteredFileGroups = groups.map((fg, fIdx) => {
    const fileName = fg.file_name || fg.fileName || fg.label || ("File " + (fIdx + 1));
    const kept = [];
    const items = Array.isArray(fg.items) ? fg.items : [];
    items.forEach((it, idx) => {
      const qt = String(it && (it.type || it.q_type) || "").toLowerCase();
      if (qt === "short") {
        const chk = validateOmrShortAnswer(it.short_answer ?? it.answer ?? "", maxLen);
        if (!chk.valid) {
          rejected.push({
            file_index: fg.file_index !== undefined ? fg.file_index : fIdx,
            file_name: fileName,
            q_no: Number(it.orig_q_no || (idx + 1)),
            answer: chk.normalized,
            length: chk.length
          });
          return;
        }
      }
      kept.push(it);
    });
    return { ...fg, items: kept };
  });

  if (!rejected.length) {
    return { ok: true, rejected: [], filteredFileGroups, skippedCount: 0, errorMessage: "" };
  }

  const listTxt = rejected.slice(0, 8).map(r =>
    `• ${r.file_name} — Câu ${r.q_no}: đáp án "${r.answer}" (${r.length} kí tự > ${maxLen})`
  ).join("\n") + (rejected.length > 8 ? `\n… và ${rejected.length - 8} câu khác.` : "");

  // Che do 1 file goc hoac moi file 1 ca: chan ngay de tranh de bi hut cau
  if (mode !== "multi_matrix_mix") {
    return {
      ok: false,
      rejected,
      filteredFileGroups,
      skippedCount: rejected.length,
      errorMessage: `Không thể niêm phong đề làm trên phiếu trả lời trắc nghiệm vì có ${rejected.length} câu Trả lời ngắn vượt quá ${maxLen} kí tự (tính cả dấu âm, dấu phẩy):\n${listTxt}\nVui lòng sửa lại đáp án trong file Word rồi nạp lại (hoặc bỏ tích "Phiếu tô TN" nếu thi trên máy / làm trực tiếp trên đề).`
    };
  }

  // Che do nhieu file Word + Ma tran: kiem tra nguon hop le con lai co du theo Ma tran khong
  const shortages = [];
  for (const cell of matrixCells) {
    const req = Number(cell.count || cell.qty || 0);
    if (req <= 0) continue;
    const cType = String(cell.q_type || cell.type || "").toLowerCase();
    const cellCollapse = cell.collapse_above_vd !== undefined ? Boolean(cell.collapse_above_vd) : collapseAboveVd;
    const rawCellLv = cell.bloom !== undefined ? cell.bloom : cell.level;
    const hasCellLv = rawCellLv !== undefined && rawCellLv !== null && String(rawCellLv).trim() !== "";
    const cLv = hasCellLv ? normOmrLevel(rawCellLv, cellCollapse) : "";
    const rawFIdx = cell.file_index;
    const hasFileIdx = rawFIdx !== undefined && rawFIdx !== null && rawFIdx !== "" && rawFIdx !== "__ALL__" && Number.isFinite(Number(rawFIdx));
    const pool = hasFileIdx
      ? filteredFileGroups.filter((fg, idx) => Number(fg.file_index !== undefined ? fg.file_index : idx) === Number(rawFIdx))
      : filteredFileGroups;

    let avail = 0;
    for (const fg of pool) {
      for (const it of (fg.items || [])) {
        const qt = String(it && (it.type || it.q_type) || "").toLowerCase();
        const lv = normOmrLevel(it && (it.level || it.bloom), cellCollapse);
        if (qt === cType && (!hasCellLv || lv === cLv)) avail++;
      }
    }
    if (avail < req) {
      const fLbl = hasFileIdx ? ((pool[0] && (pool[0].file_name || pool[0].fileName)) || ("File #" + (Number(rawFIdx) + 1))) : "Tổng nguồn";
      const lvTag = hasCellLv ? (" - " + cLv) : "";
      shortages.push(`${fLbl} [${cType.toUpperCase()}${lvTag}]: còn ${avail}/${req} câu hợp lệ`);
    }
  }

  if (shortages.length) {
    return {
      ok: false,
      rejected,
      filteredFileGroups,
      skippedCount: rejected.length,
      errorMessage: `Đã loại ${rejected.length} câu Trả lời ngắn > ${maxLen} kí tự nên KHÔNG ĐỦ câu theo Ma trận (thiếu: ${shortages.join("; ")}).\nCác câu bị loại:\n${listTxt}\nVui lòng sửa lại các câu trên trong file Word cho phù hợp phiếu tô (≤ ${maxLen} kí tự) rồi nạp lại.`
    };
  }

  return {
    ok: true,
    rejected,
    filteredFileGroups,
    skippedCount: rejected.length,
    errorMessage: ""
  };
}
