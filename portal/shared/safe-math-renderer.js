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
  // Sua thieu dau * cho tap so N^, Z^, R^, Q^, C^
  t = t.replace(/(\\(?:mathbb|mathbf)\{[NZRQC]\}|\b[NZRQC])\^(?=\s*(?:[,;.)\]\s]|$))/g, "$1^{*}");
  // Bo ^ hoac _ treo o cuoi cong thuc
  t = t.replace(/[\^_]\s*$/, "");
  // Khoi phuc cac tu tieng Viet pho bien bi loi font MathType -> ?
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
    if (!tk) return "";
    if (!tk.tex) return "";
    return tk.display ? `$$${tk.tex}$$` : `$${tk.tex}$`;
  });
}

export function sanitizeRichMathText(input) {
  const sh = shieldMath(input);
  let out = unshieldMath(sh.text, sh.tokens);
  out = out.replace(/\(\s+\$/g, "($").replace(/\$\s+\)/g, "$)").replace(/\$\s+([.,;:?!])/g, "$$1");
  return out;
}

/**
 * Chuyen moi khoi $...$ / $$...$$ thanh <span class="es-math-slot" data-d="0|1" data-b64="..."></span>
 * data-b64 chi gom [A-Za-z0-9+/=] -> tuyet doi mien nhiem voi loi trinh duyet nuot '<a' hay regex cat 'a)'!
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
    return `<span class="es-math-slot" data-d="${d}" data-b64="${b64}"></span>`;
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

/**
 * Safe-DOM Renderer: dung truc tiep katex.render() vao tung .es-math-slot va TextNode con lai
 */
export function hydrateSafeMath(rootEl, katexObj = (typeof window !== "undefined" ? window.katex : null)) {
  if (!rootEl || !katexObj || typeof katexObj.render !== "function") return;
  // 1. Dung toan bo .es-math-slot
  rootEl.querySelectorAll("span.es-math-slot[data-b64]").forEach(slot => {
    if (slot.dataset.esDone === "1") return;
    const tex = fromUtf8B64(slot.dataset.b64);
    const displayMode = slot.dataset.d === "1";
    slot.dataset.esDone = "1";
    try {
      katexObj.render(tex, slot, { displayMode, throwOnError: true, strict: false });
    } catch (err) {
      slot.className = "es-math-err";
      slot.style.cssText = "display:inline-block;padding:1px 6px;border-radius:5px;background:#fef2f2;border:1px solid #ef4444;color:#b91c1c;font-family:monospace;font-size:12px";
      slot.title = "Lỗi công thức KaTeX: " + (err && err.message ? err.message : err);
      slot.textContent = (displayMode ? "$$" : "$") + tex + (displayMode ? "$$" : "$");
    }
  });

  // 2. Quet du phong cac TextNode con chua $...$ (an toan DOM, khong dung innerHTML)
  if (typeof document !== "undefined" && document.createTreeWalker) {
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let cur;
    while ((cur = walker.nextNode())) {
      const p = cur.parentElement;
      if (!p || p.closest(".katex, .es-math-slot, .es-math-err, script, style, textarea, input, code, pre")) continue;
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
          const sp = document.createElement("span");
          sp.className = "es-math-slot";
          sp.dataset.esDone = "1";
          try {
            katexObj.render(tk.tex, sp, { displayMode: tk.display, throwOnError: true, strict: false });
          } catch (err) {
            sp.className = "es-math-err";
            sp.style.cssText = "display:inline-block;padding:1px 6px;border-radius:5px;background:#fef2f2;border:1px solid #ef4444;color:#b91c1c;font-family:monospace;font-size:12px";
            sp.title = "Lỗi KaTeX: " + (err && err.message ? err.message : err);
            sp.textContent = "$" + tk.tex + "$";
          }
          frag.appendChild(sp);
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

/**
 * Kiem dinh that (Real KaTeX Audit) cho toan bo 1 cau hoi
 */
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
  if (q.essay_rubric) fields.push({ field: "essay_rubric", label: "Biểu điểm Tự luận", val: q.essay_rubric });

  const leakedLatexRe = /\\(?:frac|sqrt|cdot|times|Rightarrow|Leftrightarrow|mathbb|left|right|le|ge|ne|in|sum|int|begin|end)\b/;
  const badQMarkRe = /(?:[a-zA-Z\u00C0-\u1EF9]\?[a-zA-Z\u00C0-\u1EF9]|_[{\s]*[a-zA-Z]*\?[a-zA-Z]*)/;

  for (const f of fields) {
    const raw = String(f.val || "");
    const sh = shieldMath(raw);
    mathCount += sh.tokens.length;

    // 1. Kiem tra dau $ bi le (sau khi da rut het cac cap hop le)
    const plainAfterShield = stripTagsPlain(sh.text).replace(/\\\$/g, "");
    if (plainAfterShield.includes("$")) {
      issues.push({ field: f.field, fieldLabel: f.label, reason: "Lẻ dấu '$' (thiếu đóng/mở công thức hoặc công thức bị ngắt dòng)", sample: plainAfterShield.slice(0, 100) });
    }
    // 2. Kiem tra lenh LaTeX lot ra ngoai cap $...$
    if (leakedLatexRe.test(plainAfterShield)) {
      const m = plainAfterShield.match(leakedLatexRe);
      issues.push({ field: f.field, fieldLabel: f.label, reason: "Lệnh LaTeX (" + m[0] + ") nằm ngoài cặp $...$", sample: plainAfterShield.slice(0, 100) });
    }
    // 3. Kiem tra tung khoi cong thuc bang KaTeX that + kiem tra loi font '?'
    for (const tk of sh.tokens) {
      if (!tk.tex) continue;
      if (badQMarkRe.test(tk.tex)) {
        issues.push({ field: f.field, fieldLabel: f.label, reason: "Nghi hỏng phông chữ tiếng Việt thành '?' trong công thức", sample: tk.tex.slice(0, 80) });
      }
      const structErr = checkStructuralLatex(tk.tex);
      if (structErr) {
        issues.push({ field: f.field, fieldLabel: f.label, reason: "Lỗi cấu trúc LaTeX: " + structErr, sample: tk.tex.slice(0, 80) });
        continue;
      }
      if (katexObj && typeof katexObj.renderToString === "function") {
        try {
          katexObj.renderToString(tk.tex, { displayMode: tk.display, throwOnError: true, strict: false });
        } catch (err) {
          issues.push({ field: f.field, fieldLabel: f.label, reason: "KaTeX báo lỗi: " + String(err && err.message ? err.message : err).replace(/^KaTeX parse error:\s*/i, "").slice(0, 110), sample: tk.tex.slice(0, 80) });
        }
      }
    }
  }

  // 4. Kiem tra phuong an cuoi MC dinh loi giai
  if (q.type === "mc" && Array.isArray(q.options) && q.options.length >= 2) {
    const lastPlain = stripTagsPlain(q.options[q.options.length - 1]);
    const otherMax = Math.max(...q.options.slice(0, -1).map(o => stripTagsPlain(o).length));
    if (lastPlain.length > 220 && lastPlain.length > otherMax * 3 && /(?:hướng\s+dẫn|lời\s+giải|giải\s+thích|đáp\s+án\s+đúng|ta\s+có\s*:|xét\s+)/i.test(lastPlain)) {
      issues.push({ field: "options." + (q.options.length - 1), fieldLabel: "Phương án cuối", reason: "Nghi dính Hướng dẫn giải trong phương án cuối", sample: lastPlain.slice(0, 90) });
    }
  }

  return { ok: issues.length === 0, needs_review: issues.length > 0, issues, mathCount };
}