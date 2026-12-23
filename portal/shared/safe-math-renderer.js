const MATH_TOKEN_RE = /(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\$)\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$))/g;

const VI_MATH_FIXES = [
  [/\bm\?i\b/gi, "\\text{mới}"],
  [/\bt\?ng\b/gi, "\\text{tổng}"],
  [/\bc\?(?=[\s},.)\]_^]|$)/gi, "\\text{cũ}"],
  [/\b[đd]\?u\b/gi, "\\text{đầu}"],
  [/\bl\?n\b/gi, "\\text{lớn}"],
  [/\bnh\?(?=[\s},.)\]_^]|$)/gi, "\\text{nhỏ}"],
  [/\bt\?i\b/gi, "\\text{tối}"],
  [/\bth\?c\b/gi, "\\text{thực}"],
  [/\bhi\?u\b/gi, "\\text{hiệu}"],
  [/\bch\?nh\b/gi, "\\text{chính}"],
  [/\bnh\?t\b/gi, "\\text{nhất}"],
  [/\bg\?c\b/gi, "\\text{gốc}"],
  [/\btr\?c\b/gi, "\\text{trước}"],
  [/\bk\?t\b/gi, "\\text{kết}"],
  [/\bqu\?(?=[\s},.)\]_^]|$)/gi, "\\text{quả}"],
  [/\bb\?c\b/gi, "\\text{bậc}"],
  [/\bc\?p\b/gi, "\\text{cấp}"],
  [/\bph\?(?=[\s},.)\]_^]|$)/gi, "\\text{phụ}"]
];

export function toUtf8B64(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  if (typeof btoa === "function") return btoa(bin);
  return Buffer.from(bytes).toString("base64");
}

export function fromUtf8B64(b64) {
  try {
    let bytes;
    if (typeof atob === "function") {
      const bin = atob(String(b64 || ""));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = Buffer.from(String(b64 || ""), "base64");
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

export function cleanMathExpr(rawTex) {
  let t = String(rawTex || "");
  t = t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  t = t.replace(/^(?:\s|\\(?:quad|qquad|enspace|thinspace|medspace|thickspace|;|,|:|!)|~)+/, "");
  t = t.replace(/(?:\s|\\(?:quad|qquad|enspace|thinspace|medspace|thickspace|;|,|:|!)|~)+$/, "");
  t = t.replace(/(\\(?:mathbb|mathbf)\{[NZRQC]\}|\b[NZRQC])\^(?=\s*(?:[,;.)\]\s]|$))/g, "$1^{*}");
  t = t.replace(/[\^_]\s*$/, "");
  for (const [re, rep] of VI_MATH_FIXES) {
    t = t.replace(re, rep);
  }
  return t.trim();
}

export function shieldMath(input) {
  const tokens = [];
  const text = String(input || "").replace(MATH_TOKEN_RE, (full, d1, d2, i1, i2) => {
    const display = d1 !== undefined || d2 !== undefined;
    const raw = d1 ?? d2 ?? i1 ?? i2 ?? "";
    const tex = cleanMathExpr(raw);
    const idx = tokens.length;
    tokens.push({ display, tex, raw });
    return `⟪ESMATH_${idx}⟫`;
  });
  return { text, tokens };
}

export function unshieldMath(text, tokens) {
  if (!tokens || !tokens.length) return String(text || "");
  return String(text || "").replace(/⟪ESMATH_(\d+)⟫/g, (_, idxStr) => {
    const tk = tokens[Number(idxStr)];
    if (!tk || !tk.tex) return "";
    return tk.display ? `$$${tk.tex}$$` : `$${tk.tex}$`;
  });
}

export function sanitizeRichMathText(input) {
  const sh = shieldMath(input);
  let out = unshieldMath(sh.text, sh.tokens);
  out = out.replace(/\(\s+\$/g, "($").replace(/\$\s+\)/g, "$)").replace(/\$\s+([.,;:?!])/g, "$$$1");
  return out;
}

/**
 * Chuyen moi khoi $...$ / $$...$$ thanh Web Component tu chu <es-math d="0|1" b64="..."></es-math>
 * Tu dung KaTeX ngay khi vao DOM (khong phu thuoc trang cha goi ham) & mien nhiem 100% voi loi nuot '<a'
 */
export function protectMathForHtml(input) {
  const s = String(input || "");
  if (!s) return "";
  const sh = shieldMath(s);
  let out = sh.text;
  out = out.replace(/\(\s+(⟪ESMATH_\d+⟫)/g, "($1").replace(/(⟪ESMATH_\d+⟫)\s+\)/g, "$1)").replace(/(⟪ESMATH_\d+⟫)\s+([.,;:?!])/g, "$1$2");
  return out.replace(/⟪ESMATH_(\d+)⟫/g, (_, idxStr) => {
    const tk = sh.tokens[Number(idxStr)];
    if (!tk || !tk.tex) return "";
    const b64 = toUtf8B64(tk.tex);
    const d = tk.display ? "1" : "0";
    return `<es-math d="${d}" b64="${b64}"></es-math>`;
  });
}

export function protectQuestionForRender(q) {
  if (!q || typeof q !== "object") return q;
  const p = v => protectMathForHtml(v);
  const copy = { ...q };
  if (copy.stem_html) copy.stem_html = p(copy.stem_html);
  if (copy.hdg) copy.hdg = p(copy.hdg);
  if (copy.essay_rubric) copy.essay_rubric = p(copy.essay_rubric);
  if (Array.isArray(copy.options)) copy.options = copy.options.map(p);
  if (Array.isArray(copy.tf_statements)) {
    copy.tf_statements = copy.tf_statements.map(st => st ? ({ ...st, html: p(st.html || "") }) : st);
  }
  return copy;
}

function renderSlotWithKatex(el, tex, displayMode, katexObj) {
  if (!el || !katexObj || typeof katexObj.render !== "function") return false;
  el.dataset.esDone = "1";
  try {
    katexObj.render(tex, el, { displayMode: Boolean(displayMode), throwOnError: true, strict: false });
    el.classList.remove("es-math-err");
    return true;
  } catch (err) {
    el.classList.add("es-math-err");
    el.style.cssText = "display:inline-block;padding:1px 6px;border-radius:5px;background:#fef2f2;border:1px solid #ef4444;color:#b91c1c;font-family:monospace;font-size:12px";
    el.title = "Lỗi công thức KaTeX: " + (err && err.message ? err.message : err);
    el.textContent = (displayMode ? "$$" : "$") + tex + (displayMode ? "$$" : "$");
    return true;
  }
}

// ===== WEB COMPONENT TU CHU <es-math> =====
const PENDING_ES_MATH = new Set();
let katexPollTimer = null;

function flushPendingEsMath() {
  if (typeof window === "undefined" || !window.katex || typeof window.katex.render !== "function") return false;
  for (const el of Array.from(PENDING_ES_MATH)) {
    PENDING_ES_MATH.delete(el);
    if (el && typeof el._renderNow === "function") el._renderNow(window.katex);
  }
  if (katexPollTimer) {
    clearInterval(katexPollTimer);
    katexPollTimer = null;
  }
  return true;
}

function scheduleEsMathFlush() {
  if (flushPendingEsMath() || katexPollTimer || typeof window === "undefined") return;
  let tries = 0;
  katexPollTimer = setInterval(() => {
    tries++;
    if (flushPendingEsMath() || tries > 300) {
      clearInterval(katexPollTimer);
      katexPollTimer = null;
    }
  }, 50);
}

export function ensureEsMathElement() {
  if (typeof window === "undefined" || typeof HTMLElement === "undefined" || !window.customElements) return;
  if (!document.getElementById("es-math-base-css") && document.head) {
    const st = document.createElement("style");
    st.id = "es-math-base-css";
    st.textContent = 'es-math{display:inline} es-math[d="1"]{display:block;margin:6px 0}';
    document.head.appendChild(st);
  }
  if (!window.customElements.get("es-math")) {
    class EsMathElement extends HTMLElement {
      static get observedAttributes() { return ["b64", "d"]; }
      connectedCallback() {
        this._renderNow(window.katex);
      }
      attributeChangedCallback() {
        if (this.isConnected) {
          this.dataset.esDone = "0";
          this._renderNow(window.katex);
        }
      }
      _renderNow(katexObj) {
        if (this.dataset.esDone === "1" && this.querySelector(".katex")) return;
        const b64 = this.getAttribute("b64") || this.dataset.b64 || "";
        if (!b64) return;
        const tex = fromUtf8B64(b64);
        const displayMode = (this.getAttribute("d") || this.dataset.d) === "1";
        if (katexObj && typeof katexObj.render === "function") {
          renderSlotWithKatex(this, tex, displayMode, katexObj);
        } else {
          // Hien chu goc tam thoi va xep hang cho KaTeX (khong bao gio trang tinh)
          this.textContent = (displayMode ? "$$" : "$") + tex + (displayMode ? "$$" : "$");
          PENDING_ES_MATH.add(this);
          scheduleEsMathFlush();
        }
      }
    }
    window.customElements.define("es-math", EsMathElement);
    window.addEventListener("load", flushPendingEsMath, { once: true });
  }
}

if (typeof window !== "undefined") {
  ensureEsMathElement();
}

/**
 * Safe-DOM Renderer: dung truc tiep katex.render() cho <es-math>, .es-math-slot cu va TextNode con sot $...$
 */
export function hydrateSafeMath(rootEl, katexObj = (typeof window !== "undefined" ? window.katex : null)) {
  if (!rootEl) return;
  ensureEsMathElement();
  const kx = katexObj || (typeof window !== "undefined" ? window.katex : null);

  // 1. Dung toan bo <es-math> va span.es-math-slot cu
  rootEl.querySelectorAll("es-math[b64], span.es-math-slot[data-b64]").forEach(slot => {
    if (slot.dataset.esDone === "1" && slot.querySelector(".katex")) return;
    const b64 = slot.getAttribute("b64") || slot.dataset.b64 || "";
    const tex = fromUtf8B64(b64);
    const displayMode = (slot.getAttribute("d") || slot.dataset.d) === "1";
    if (kx && typeof kx.render === "function") {
      renderSlotWithKatex(slot, tex, displayMode, kx);
    } else if (typeof slot._renderNow === "function") {
      PENDING_ES_MATH.add(slot);
      scheduleEsMathFlush();
    }
  });

  if (!kx || typeof kx.render !== "function") return;

  // 2. Quet du phong cac TextNode con chua $...$ (an toan DOM, khong dung innerHTML)
  if (typeof document !== "undefined" && document.createTreeWalker) {
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let cur;
    while ((cur = walker.nextNode())) {
      const p = cur.parentElement;
      if (!p || p.closest(".katex, es-math, .es-math-slot, .es-math-err, script, style, textarea, input, code, pre")) continue;
      if (cur.nodeValue && (cur.nodeValue.includes("$") || cur.nodeValue.includes("\\(") || cur.nodeValue.includes("\\["))) {
        nodes.push(cur);
      }
    }
    for (const tn of nodes) {
      const sh = shieldMath(tn.nodeValue);
      if (!sh.tokens.length) continue;
      const frag = document.createDocumentFragment();
      const parts = sh.text.split(/(⟪ESMATH_\d+⟫)/);
      for (const part of parts) {
        const m = part.match(/^⟪ESMATH_(\d+)⟫$/);
        if (m) {
          const tk = sh.tokens[Number(m[1])];
          const el = document.createElement("es-math");
          el.setAttribute("d", tk.display ? "1" : "0");
          el.setAttribute("b64", toUtf8B64(tk.tex));
          renderSlotWithKatex(el, tk.tex, tk.display, kx);
          frag.appendChild(el);
        } else if (part) {
          frag.appendChild(document.createTextNode(part));
        }
      }
      if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    }
  }
}

export function renderSafeRichText(el, rawHtml, katexObj = (typeof window !== "undefined" ? window.katex : null)) {
  if (!el) return;
  el.innerHTML = protectMathForHtml(rawHtml);
  hydrateSafeMath(el, katexObj);
}

if (typeof window !== "undefined") {
  window.hydrateSafeMath = hydrateSafeMath;
  window.protectMathForHtml = protectMathForHtml;
  window.renderSafeRichText = renderSafeRichText;
}

function checkStructuralLatex(tex) {
  let depth = 0;
  for (let i = 0; i < tex.length; i++) {
    const ch = tex[i];
    if (ch === "\\" && i + 1 < tex.length) { i++; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) return "Thừa dấu ngoặc nhọn đóng '}'";
    }
  }
  if (depth > 0) return "Thiếu " + depth + " dấu ngoặc nhọn đóng '}'";
  const lefts = (tex.match(/\\left(?![a-zA-Z])/g) || []).length;
  const rights = (tex.match(/\\right(?![a-zA-Z])/g) || []).length;
  if (lefts !== rights) return "Lệch cặp \\left (" + lefts + ") và \\right (" + rights + ")";
  if (/[\^_]\s*$/.test(tex)) return "Dấu mũ/chỉ số (^ hoặc _) thiếu nội dung phía sau";
  return "";
}

function stripTagsPlain(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function auditQuestionMath(q, katexObj = (typeof window !== "undefined" ? window.katex : null)) {
  const issues = [];
  let mathCount = 0;
  if (!q || typeof q !== "object") return { ok: true, needs_review: false, issues, mathCount: 0 };

  const fields = [];
  if (q.stem_html) fields.push({ field: "stem_html", label: "Đề bài", val: q.stem_html });
  if (Array.isArray(q.options)) {
    q.options.forEach((o, i) => fields.push({ field: "options." + i, label: "Phương án " + String.fromCharCode(65 + i), val: o || "" }));
  }
  if (Array.isArray(q.tf_statements)) {
    q.tf_statements.forEach((st, i) => fields.push({ field: "tf." + i, label: "Ý Đ/S " + "abcd"[i] + ")", val: (st && st.html) || "" }));
  }
  if (q.hdg) fields.push({ field: "hdg", label: "Hướng dẫn giải [HDG]", val: q.hdg });
  if (q.essay_rubric && q.essay_rubric !== q.hdg) fields.push({ field: "essay_rubric", label: "Biểu điểm Tự luận", val: q.essay_rubric });

  const mathSpanRe = /(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\$)\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$))/g;
  const leakedLatexRe = /\\(?:frac|sqrt|cdot|times|Rightarrow|Leftrightarrow|mathbb|left|right|le|ge|ne|in|sum|int|begin|end)\b/g;
  const badQMarkRe = /(?:[a-zA-Z\u00C0-\u1EF9]\?[a-zA-Z\u00C0-\u1EF9]|_[{\s]*[a-zA-Z]*\?[a-zA-Z]*)/;
  const maskLen = (str, re) => str.replace(re, m => " ".repeat(m.length));
  const snippetAt = (str, idx, len = 12) => {
    const a = Math.max(0, idx - 18);
    const b = Math.min(str.length, idx + Math.max(len, 12) + 22);
    return str.slice(a, b).replace(/\s+/g, " ").trim();
  };

  for (const f of fields) {
    const raw = String(f.val || "");
    const sh = shieldMath(raw);
    mathCount += sh.tokens.length;

    // Quet vi tri goc cua tung khoi cong thuc de co offset (start, end) chinh xac 1-1 voi textarea
    const rawSpans = [];
    mathSpanRe.lastIndex = 0;
    let mm;
    while ((mm = mathSpanRe.exec(raw)) !== null) {
      rawSpans.push({ start: mm.index, end: mm.index + mm[0].length, full: mm[0] });
    }
    const maskedOut = maskLen(maskLen(maskLen(raw, mathSpanRe), /<[^>]+>/g), /\\\$/g);

    const oddIdx = maskedOut.indexOf("$");
    if (oddIdx >= 0) {
      issues.push({
        code: "ODD_DOLLAR",
        field: f.field,
        fieldLabel: f.label,
        reason: "Lẻ dấu '$' (thiếu đóng/mở công thức hoặc công thức bị ngắt dòng)",
        sample: snippetAt(raw, oddIdx, 1),
        needle: "$",
        start: oddIdx,
        end: oddIdx + 1
      });
    }
    leakedLatexRe.lastIndex = 0;
    const lm = leakedLatexRe.exec(maskedOut);
    if (lm) {
      issues.push({
        code: "LEAKED_LATEX",
        field: f.field,
        fieldLabel: f.label,
        reason: "Lệnh LaTeX (" + lm[0] + ") nằm ngoài cặp $...$",
        sample: snippetAt(raw, lm.index, lm[0].length),
        needle: lm[0],
        start: lm.index,
        end: lm.index + lm[0].length
      });
    }

    let searchCursor = 0;
    for (let ti = 0; ti < sh.tokens.length; ti++) {
      const tk = sh.tokens[ti];
      if (!tk || !tk.tex) continue;
      let sp = rawSpans[ti];
      if (!sp) {
        const key = tk.raw || tk.tex;
        const pos = raw.indexOf(key, searchCursor);
        sp = pos >= 0 ? { start: pos, end: pos + key.length, full: key } : { start: -1, end: -1, full: tk.tex };
      }
      if (sp.end > searchCursor) searchCursor = sp.end;

      if (badQMarkRe.test(tk.tex)) {
        issues.push({
          code: "FONT_CORRUPT_QMARK",
          field: f.field,
          fieldLabel: f.label,
          reason: "Nghi hỏng phông chữ tiếng Việt thành '?' trong công thức",
          sample: tk.tex.slice(0, 80),
          needle: sp.full || tk.tex,
          start: sp.start,
          end: sp.end
        });
      }
      const structErr = checkStructuralLatex(tk.tex);
      if (structErr) {
        issues.push({
          code: "LATEX_STRUCT",
          field: f.field,
          fieldLabel: f.label,
          reason: "Lỗi cấu trúc LaTeX: " + structErr,
          sample: tk.tex.slice(0, 80),
          needle: sp.full || tk.tex,
          start: sp.start,
          end: sp.end
        });
        continue;
      }
      if (katexObj && typeof katexObj.renderToString === "function") {
        try {
          katexObj.renderToString(tk.tex, { displayMode: tk.display, throwOnError: true, strict: false });
        } catch (err) {
          issues.push({
            code: "KATEX_ERROR",
            field: f.field,
            fieldLabel: f.label,
            reason: "KaTeX báo lỗi: " + String(err && err.message ? err.message : err).replace(/^KaTeX parse error:\s*/i, "").slice(0, 110),
            sample: tk.tex.slice(0, 80),
            needle: sp.full || tk.tex,
            start: sp.start,
            end: sp.end
          });
        }
      }
    }
  }

  if (q.type === "mc" && Array.isArray(q.options) && q.options.length >= 2) {
    const lastPlain = stripTagsPlain(q.options[q.options.length - 1]);
    const otherMax = Math.max(...q.options.slice(0, -1).map(o => stripTagsPlain(o).length));
    if (lastPlain.length > 220 && lastPlain.length > otherMax * 3 && /(?:hướng\s+dẫn|lời\s+giải|giải\s+thích|đáp\s+án\s+đúng|ta\s+có\s*:|xét\s+)/i.test(lastPlain)) {
      issues.push({
        code: "MC_OPT_LEAK",
        field: "options." + (q.options.length - 1),
        fieldLabel: "Phương án cuối",
        reason: "Nghi dính Hướng dẫn giải trong phương án cuối",
        sample: lastPlain.slice(0, 90),
        needle: lastPlain.slice(0, 40),
        start: 0,
        end: Math.min(80, String(q.options[q.options.length - 1] || "").length)
      });
    }
  }

  return { ok: issues.length === 0, needs_review: issues.length > 0, issues, mathCount };
}
