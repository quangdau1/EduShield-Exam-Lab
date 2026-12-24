export const SCHEMA_VERSION = "2.0";
export const DEFAULT_KATEX_VERSION = "0.16.11";

const MATH_TOKEN_RE = /(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\$)\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$))/g;
const DATA_IMG_RE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(data:image\/([a-zA-Z0-9.+-]+);base64,([^"']+))\2/gi;

export const DEFAULT_RULE_PACK = {
  rule_pack_version: "2.0.0",
  math_font_repairs: [
    { pattern: "\\bm\\?i\\b", flags: "gi", replace: "\\text{mới}" },
    { pattern: "\\bt\\?ng\\b", flags: "gi", replace: "\\text{tổng}" },
    { pattern: "\\bc\\?(?=[\\s},.)\\]_^]|$)", flags: "gi", replace: "\\text{cũ}" },
    { pattern: "\\b[đd]\\?u\\b", flags: "gi", replace: "\\text{đầu}" },
    { pattern: "\\bl\\?n\\b", flags: "gi", replace: "\\text{lớn}" },
    { pattern: "\\bnh\\?(?=[\\s},.)\\]_^]|$)", flags: "gi", replace: "\\text{nhỏ}" },
    { pattern: "\\bt\\?i\\b", flags: "gi", replace: "\\text{tối}" },
    { pattern: "\\bth\\?c\\b", flags: "gi", replace: "\\text{thực}" },
    { pattern: "\\bhi\\?u\\b", flags: "gi", replace: "\\text{hiệu}" },
    { pattern: "\\bch\\?nh\\b", flags: "gi", replace: "\\text{chính}" },
    { pattern: "\\bnh\\?t\\b", flags: "gi", replace: "\\text{nhất}" },
    { pattern: "\\bg\\?c\\b", flags: "gi", replace: "\\text{gốc}" },
    { pattern: "\\btr\\?c\\b", flags: "gi", replace: "\\text{trước}" },
    { pattern: "\\bk\\?t\\b", flags: "gi", replace: "\\text{kết}" },
    { pattern: "\\bqu\\?(?=[\\s},.)\\]_^]|$)", flags: "gi", replace: "\\text{quả}" },
    { pattern: "\\bb\\?c\\b", flags: "gi", replace: "\\text{bậc}" },
    { pattern: "\\bc\\?p\\b", flags: "gi", replace: "\\text{cấp}" },
    { pattern: "\\bph\\?(?=[\\s},.)\\]_^]|$)", flags: "gi", replace: "\\text{phụ}" }
  ],
  semantic_evaporation_rules: [
    { id: "EVAP_SUBITEM_DOT", pattern: "(?:^|\\n|\\s)[a-d]\\)(?:\\.\\s+|\\s+)(?:\\[[A-ZĐ]{1,4}\\]\\s*)?\\.(?:\\s|$)", flags: "gi", message: "Nghi bốc hơi công thức: ý con chỉ còn dấu chấm ngay sau nhãn a)/b)/c)/d)." },
    { id: "EVAP_COLON_DOT", pattern: "(?:phương\\s+trình|biểu\\s+thức|thay\\s+vào|ta\\s+có|suy\\s+ra|kết\\s+quả|tính)\\s*:\\s*\\.(?:\\s|$)", flags: "gi", message: "Nghi bốc hơi công thức: sau dấu hai chấm không có biểu thức." },
    { id: "EVAP_DANGLING_NOUN_DOT", pattern: "\\b(?:tổng|hiệu|tích|thương|đơn\\s+thức|đa\\s+thức|giá\\s+trị\\s+của\\s+đơn\\s+thức)\\s+\\.", flags: "gi", message: "Nghi bốc hơi công thức: khoảng trắng bất thường trước dấu chấm." },
    { id: "EVAP_SO_SANH_VA", pattern: "\\bso\\s+sánh\\s+và\\s*:\\s*và\\s*\\.", flags: "gi", message: "Nghi bốc hơi công thức: cụm 'So sánh ... và ...' bị mất biểu thức." }
  ],
  option_leak_regex: "(?:hướng\\s+dẫn|lời\\s+giải|giải\\s+thích|đáp\\s+án\\s+đúng|ta\\s+có\\s*:|xét\\s+)",
  limits: { max_image_kb: 450, min_leak_length: 220, max_option_len_ratio: 3.0 }
};

function toUtf8B64(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  if (typeof btoa === "function") return btoa(bin);
  return Buffer.from(bytes).toString("base64");
}

export async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  const hashBuf = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

export function canonicalJson(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonicalJson(val[k])).join(",") + "}";
}

export function cleanMathWithPack(rawTex, rulePack = DEFAULT_RULE_PACK) {
  let t = String(rawTex || "");
  t = t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  t = t.replace(/^(?:\s|\\(?:quad|qquad|enspace|thinspace|medspace|thickspace|;|,|:|!)|~)+/, "");
  t = t.replace(/(?:\s|\\(?:quad|qquad|enspace|thinspace|medspace|thickspace|;|,|:|!)|~)+$/, "");
  t = t.replace(/(\\(?:mathbb|mathbf)\{[NZRQC]\}|\b[NZRQC])\^(?=\s*(?:[,;.)\]\s]|$))/g, "$1^{*}");
  t = t.replace(/[\^_]\s*$/, "");
  const repairs = (rulePack && Array.isArray(rulePack.math_font_repairs)) ? rulePack.math_font_repairs : DEFAULT_RULE_PACK.math_font_repairs;
  for (const r of repairs) {
    try {
      t = t.replace(new RegExp(r.pattern, r.flags || "gi"), r.replace);
    } catch {}
  }
  return t.trim();
}

export function shieldMathWithPack(input, rulePack = DEFAULT_RULE_PACK) {
  const tokens = [];
  const text = String(input || "").replace(MATH_TOKEN_RE, (full, d1, d2, i1, i2) => {
    const display = d1 !== undefined || d2 !== undefined;
    const raw = d1 ?? d2 ?? i1 ?? i2 ?? "";
    const tex = cleanMathWithPack(raw, rulePack);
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

export function normalizeSourceText(rawHtml, rulePack = DEFAULT_RULE_PACK) {
  const sh = shieldMathWithPack(rawHtml, rulePack);
  let out = unshieldMath(sh.text, sh.tokens);
  out = out.replace(/\(\s+\$/g, "($").replace(/\$\s+\)/g, "$)").replace(/\$\s+([.,;:?!])/g, "$$$1");
  return out;
}

/**
 * Bien dich Dual-Layer: Chuyen $...$ thanh HTML/MathML tinh bang KaTeX renderToString()
 * Neu moi truong khong co KaTeX -> tu dong ha cap ve the tu chu <es-math>
 */
export function compileRichHtml(rawHtml, katexObj = null, rulePack = DEFAULT_RULE_PACK, opts = {}) {
  const s = String(rawHtml || "");
  if (!s) return { html: "", mathCount: 0, compileErrors: [] };
  const sh = shieldMathWithPack(s, rulePack);
  let work = sh.text;
  work = work
    .replace(/\(\s+(⟪ESMATH_\d+⟫)/g, "($1")
    .replace(/(⟪ESMATH_\d+⟫)\s+\)/g, "$1)")
    .replace(/(⟪ESMATH_\d+⟫)\s+([.,;:?!])/g, "$1$2");

  work = work.replace(/\r\n?/g, "\n");
  work = work.replace(/<br\s*\/?>\s*\n/gi, "<br/>").replace(/\n\s*<br\s*\/?>/gi, "<br/>").replace(/\n/g, "<br/>");
  if (opts.formatSubItems) {
    work = work.replace(/(^|<br\s*\/?>|\s+)([a-d])\)\.?\s*(\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\])?/gi, (m, pre, ltr, lvTag) => {
      const br = pre && pre.includes("<br") ? pre : (pre === "" ? "" : "<br/>");
      const lvBadge = lvTag ? ' <span class="es-lv-sub">' + lvTag + '</span>' : "";
      return br + '<b class="es-sub-lbl">' + ltr.toLowerCase() + ')</b>' + lvBadge + " ";
    });
    work = work.replace(/^(?:<br\s*\/?>\s*)+/i, "");
  }

  const compileErrors = [];
  const html = work.replace(/⟪ESMATH_(\d+)⟫/g, (_, idxStr) => {
    const tk = sh.tokens[Number(idxStr)];
    if (!tk || !tk.tex) return "";
    if (katexObj && typeof katexObj.renderToString === "function") {
      try {
        const renderTex = tk.display ? tk.tex : tk.tex.replace(/\\frac(?![a-zA-Z])/g, "\\dfrac");
        const rendered = katexObj.renderToString(renderTex, { displayMode: tk.display, throwOnError: true, strict: false });
        return `<span class="es-math-compiled" data-d="${tk.display ? "1" : "0"}">${rendered}</span>`;
      } catch (err) {
        const msg = String(err && err.message ? err.message : err).replace(/^KaTeX parse error:\s*/i, "").slice(0, 120);
        compileErrors.push({ tex: tk.tex, reason: msg });
        return `<span class="es-math-err" title="${msg.replace(/"/g, "&quot;")}">${tk.display ? "$$" : "$"}${tk.tex.replace(/</g, "&lt;")}${tk.display ? "$$" : "$"}</span>`;
      }
    }
    return `<es-math d="${tk.display ? "1" : "0"}" b64="${toUtf8B64(tk.tex)}"></es-math>`;
  });

  return { html, mathCount: sh.tokens.length, compileErrors };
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

function stripTagsKeepBreaks(s) {
  return String(s || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/**
 * Kiem dinh 2 tang: Tang 1 (Cu phap KaTeX that + Phong) & Tang 2 (Ngu nghia boc hoi cong thuc + Su pham)
 */
export function lintQuestionWithPack(q, katexObj = null, rulePack = DEFAULT_RULE_PACK) {
  if (q && q.ignore_semantic_warnings) rulePack = { ...(rulePack || DEFAULT_RULE_PACK), semantic_evaporation_rules: [] };
  const issues = [];
  let mathCount = 0;
  if (!q || typeof q !== "object") return { ok: true, needs_review: false, issues, mathCount: 0 };

  const pack = rulePack || DEFAULT_RULE_PACK;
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

  const leakedLatexRe = /\\(?:frac|sqrt|cdot|times|Rightarrow|Leftrightarrow|mathbb|left|right|le|ge|ne|in|sum|int|begin|end)\b/g;
  const badQMarkRe = /(?:[a-zA-Z\u00C0-\u1EF9]\?[a-zA-Z\u00C0-\u1EF9]|_[{\s]*[a-zA-Z]*\?[a-zA-Z]*)/;
  const evapRules = Array.isArray(pack.semantic_evaporation_rules) ? pack.semantic_evaporation_rules : DEFAULT_RULE_PACK.semantic_evaporation_rules;
  const maxImgKb = (pack.limits && pack.limits.max_image_kb) || 450;
  const maskLen = (str, re) => str.replace(re, m => " ".repeat(m.length));
  const snippetAt = (str, idx, len = 12) => {
    const a = Math.max(0, idx - 18);
    const b = Math.min(str.length, idx + Math.max(len, 12) + 22);
    return str.slice(a, b).replace(/\s+/g, " ").trim();
  };

  for (const f of fields) {
    const raw = String(f.val || "");
    const sh = shieldMathWithPack(raw, pack);
    mathCount += sh.tokens.length;

    const rawSpans = [];
    MATH_TOKEN_RE.lastIndex = 0;
    let mm;
    while ((mm = MATH_TOKEN_RE.exec(raw)) !== null) {
      rawSpans.push({ start: mm.index, end: mm.index + mm[0].length, full: mm[0] });
    }
    const maskedOut = maskLen(maskLen(maskLen(raw, MATH_TOKEN_RE), /<[^>]+>/g), /\\\$/g);

    let imgMatch;
    DATA_IMG_RE.lastIndex = 0;
    while ((imgMatch = DATA_IMG_RE.exec(raw)) !== null) {
      const approxKb = Math.round((imgMatch[5].length * 3) / 4 / 1024);
      if (approxKb > maxImgKb) {
        issues.push({ severity: "warn", code: "IMG_TOO_LARGE", field: f.field, fieldLabel: f.label, reason: `Ảnh nhúng nặng ${approxKb} KB (vượt ngưỡng ${maxImgKb} KB).`, sample: `${approxKb} KB`, needle: "", start: -1, end: -1 });
      }
    }

    const textWithPlaceholders = stripTagsKeepBreaks(sh.text.replace(/⟪ESMATH_\d+⟫/g, "[MATH]")).replace(/\\\$/g, "");
    const oddIdx = maskedOut.indexOf("$");
    if (oddIdx >= 0 || textWithPlaceholders.includes("$")) {
      issues.push({
        severity: "error", code: "ODD_DOLLAR", field: f.field, fieldLabel: f.label,
        reason: "Lẻ dấu '$' (thiếu đóng/mở công thức hoặc bị ngắt dòng).",
        sample: oddIdx >= 0 ? snippetAt(raw, oddIdx, 1) : "$",
        needle: "$", start: oddIdx, end: oddIdx >= 0 ? oddIdx + 1 : -1
      });
    }
    leakedLatexRe.lastIndex = 0;
    const lm = leakedLatexRe.exec(maskedOut);
    if (lm) {
      issues.push({
        severity: "error", code: "LEAKED_LATEX", field: f.field, fieldLabel: f.label,
        reason: `Lệnh LaTeX (${lm[0]}) nằm ngoài cặp $...$.`,
        sample: snippetAt(raw, lm.index, lm[0].length),
        needle: lm[0], start: lm.index, end: lm.index + lm[0].length
      });
    }

    for (const er of evapRules) {
      try {
        const re = new RegExp(er.pattern, er.flags || "gi");
        const em = re.exec(textWithPlaceholders);
        if (em) {
          const hitTxt = em[0].trim();
          const rawPos = hitTxt ? raw.toLowerCase().indexOf(hitTxt.toLowerCase()) : -1;
          issues.push({
            severity: "error", code: er.id || "SEMANTIC_EVAP", field: f.field, fieldLabel: f.label,
            reason: er.message, sample: hitTxt.slice(0, 60), needle: hitTxt,
            start: rawPos, end: rawPos >= 0 ? rawPos + hitTxt.length : -1
          });
        }
      } catch {}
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
          severity: "error", code: "FONT_CORRUPT_QMARK", field: f.field, fieldLabel: f.label,
          reason: `Nghi hỏng phông tiếng Việt thành '?' trong công thức`,
          sample: tk.tex.slice(0, 60), needle: sp.full || tk.tex, start: sp.start, end: sp.end
        });
      }
      const structErr = checkStructuralLatex(tk.tex);
      if (structErr) {
        issues.push({
          severity: "error", code: "LATEX_STRUCT", field: f.field, fieldLabel: f.label,
          reason: `Lỗi cấu trúc LaTeX: ${structErr}`,
          sample: tk.tex.slice(0, 60), needle: sp.full || tk.tex, start: sp.start, end: sp.end
        });
        continue;
      }
      if (katexObj && typeof katexObj.renderToString === "function") {
        try {
          katexObj.renderToString(tk.tex, { displayMode: tk.display, throwOnError: true, strict: false });
        } catch (err) {
          issues.push({
            severity: "error", code: "KATEX_ERROR", field: f.field, fieldLabel: f.label,
            reason: "KaTeX báo lỗi: " + String(err && err.message ? err.message : err).replace(/^KaTeX parse error:\s*/i, "").slice(0, 110),
            sample: tk.tex.slice(0, 60), needle: sp.full || tk.tex, start: sp.start, end: sp.end
          });
        }
      }
    }
  }

  const plainStem = stripTagsKeepBreaks(q.stem_html || "");
  if (!plainStem && !(q.stem_html || "").includes("<img") && !(q.stem_html || "").includes("<table")) {
    issues.push({ severity: "error", code: "EMPTY_STEM", field: "stem_html", fieldLabel: "Đề bài", reason: "Nội dung đề câu hỏi bị trống.", sample: "", needle: "", start: 0, end: 0 });
  }
  if (q.type === "mc") {
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.length < 2) issues.push({ severity: "error", code: "MC_FEW_OPTS", field: "options.0", fieldLabel: "Phương án", reason: "Trắc nghiệm có ít hơn 2 phương án.", sample: "", needle: "", start: -1, end: -1 });
    if (typeof q.correct_index !== "number" || q.correct_index < 0 || q.correct_index >= opts.length) {
      issues.push({ severity: "error", code: "MC_NO_KEY", field: "options.0", fieldLabel: "Đáp án đúng", reason: "Chưa xác định đáp án đúng cho câu Trắc nghiệm.", sample: "", needle: "", start: -1, end: -1 });
    }
    if (opts.length >= 2) {
      const lastPlain = stripTagsKeepBreaks(opts[opts.length - 1]);
      const otherMax = Math.max(1, ...opts.slice(0, -1).map(o => stripTagsKeepBreaks(o).length));
      const leakRe = new RegExp(pack.option_leak_regex || DEFAULT_RULE_PACK.option_leak_regex, "i");
      const minLen = (pack.limits && pack.limits.min_leak_length) || 220;
      const ratio = (pack.limits && pack.limits.max_option_len_ratio) || 3.0;
      if (lastPlain.length > minLen && lastPlain.length > otherMax * ratio && leakRe.test(lastPlain)) {
        issues.push({ severity: "error", code: "MC_OPT_LEAK", field: "options." + (opts.length - 1), fieldLabel: "Phương án cuối", reason: "Nghi dính Hướng dẫn giải trong phương án cuối.", sample: lastPlain.slice(0, 70), needle: lastPlain.slice(0, 35), start: 0, end: 60 });
      }
    }
  } else if (q.type === "short") {
    if (!String(q.short_answer || "").trim()) {
      issues.push({ severity: "error", code: "SHORT_NO_KEY", field: "short_answer", fieldLabel: "Đáp án điền ngắn", reason: "Câu Điền ngắn chưa có khóa đáp án.", sample: "", needle: "", start: 0, end: 0 });
    }
  } else if (q.type === "tf") {
    const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
    if (sts.length < 2) issues.push({ severity: "error", code: "TF_FEW_ITEMS", field: "tf.0", fieldLabel: "Ý Đúng/Sai", reason: "Câu Đúng/Sai có ít hơn 2 ý.", sample: "", needle: "", start: -1, end: -1 });
  }

  const errorCount = issues.filter(x => x.severity === "error").length;
  return { ok: errorCount === 0, needs_review: errorCount > 0, errorCount, warnCount: issues.length - errorCount, issues, mathCount };
}

async function extractCasAssetsFromString(str, assetsMap) {
  const s = String(str || "");
  if (!s.includes("data:image/")) return s;
  const matches = Array.from(s.matchAll(DATA_IMG_RE));
  if (!matches.length) return s;
  let out = "";
  let last = 0;
  for (const m of matches) {
    out += s.slice(last, m.index);
    const fullDataUrl = m[3];
    const mime = "image/" + m[4].toLowerCase();
    const b64 = m[5];
    const hash = await sha256Hex(fullDataUrl);
    if (!assetsMap[hash]) {
      assetsMap[hash] = { mime, size_bytes: Math.round((b64.length * 3) / 4), data_url: fullDataUrl };
    }
    out += `${m[1]}${m[2]}es-asset://${hash}${m[2]}`;
    last = m.index + m[0].length;
  }
  out += s.slice(last);
  return out;
}

export function hydrateAssetsInHtml(html, assetsMap) {
  const s = String(html || "");
  if (!assetsMap || !s.includes("es-asset://")) return s;
  return s.replace(/es-asset:\/\/([a-f0-9]{64})/gi, (full, h) => {
    const a = assetsMap[h.toLowerCase()];
    return (a && a.data_url) ? a.data_url : full;
  });
}

/**
 * Dong goi chuan .espkg.json (Canonical IR 2 lop: source + compiled + CAS assets + integrity_sha256)
 */
export async function buildEspkg({
  questions = [],
  fileName = "De_TienKiem.docx",
  rulePack = DEFAULT_RULE_PACK,
  katexObj = null,
  katexVersion = DEFAULT_KATEX_VERSION,
  meta = {}
} = {}) {
  const pack = rulePack || DEFAULT_RULE_PACK;
  const assets = {};
  const items = [];
  let totalMath = 0;
  let failedCount = 0;
  let warnCount = 0;

  for (let i = 0; i < questions.length; i++) {
    const rawQ = questions[i] || {};
    const stemNorm = normalizeSourceText(rawQ.stem_html || "", pack);
    const optsNorm = Array.isArray(rawQ.options) ? rawQ.options.map(o => normalizeSourceText(o || "", pack)) : [];
    const tfNorm = Array.isArray(rawQ.tf_statements)
      ? rawQ.tf_statements.map(st => ({ key: st.key || "", sub_level: st.sub_level || "", html: normalizeSourceText((st && st.html) || "", pack) }))
      : [];
    const hdgNorm = normalizeSourceText(rawQ.hdg || "", pack);
    const rubNorm = rawQ.type === "essay" ? normalizeSourceText(rawQ.essay_rubric || rawQ.hdg || "", pack) : "";

    // Kiem dinh 2 tang truoc khi rut CAS (de do duoc dung luong anh goc)
    const audit = lintQuestionWithPack({
      ...rawQ,
      stem_html: stemNorm,
      options: optsNorm,
      tf_statements: tfNorm,
      hdg: hdgNorm,
      essay_rubric: rubNorm
    }, katexObj, pack);

    totalMath += audit.mathCount;
    if (audit.needs_review) failedCount++;
    warnCount += audit.warnCount;

    // Rut anh sang bang CAS (chong trung lap SHA-256)
    const stemCas = await extractCasAssetsFromString(stemNorm, assets);
    const optsCas = [];
    for (const o of optsNorm) optsCas.push(await extractCasAssetsFromString(o, assets));
    const tfCas = [];
    for (const st of tfNorm) tfCas.push({ ...st, html: await extractCasAssetsFromString(st.html, assets) });
    const hdgCas = await extractCasAssetsFromString(hdgNorm, assets);
    const rubCas = await extractCasAssetsFromString(rubNorm, assets);

    // Bien dich san lop compiled (HTML/MathML tinh)
    const cStem = compileRichHtml(stemCas, katexObj, pack, { formatSubItems: true });
    const cOpts = optsCas.map(o => compileRichHtml(o, katexObj, pack, { formatSubItems: false }).html);
    const cTf = tfCas.map(st => ({ ...st, html: compileRichHtml(st.html, katexObj, pack, { formatSubItems: false }).html }));
    const cHdg = compileRichHtml(hdgCas, katexObj, pack, { formatSubItems: true });
    const cRub = rubCas ? compileRichHtml(rubCas, katexObj, pack, { formatSubItems: true }) : { html: "" };

    const sourceObj = {
      num: rawQ.num || (i + 1),
      type: rawQ.type || "mc",
      level: rawQ.level || "TH",
      raw_level: rawQ.raw_level || rawQ.level || "",
      level_source: rawQ.level_source || "auto",
      time_budget_sec: Number(rawQ.time_budget_sec) || 75,
      stem_html: stemCas,
      options: optsCas,
      correct_index: typeof rawQ.correct_index === "number" ? rawQ.correct_index : -1,
      pinned_indices: Array.isArray(rawQ.pinned_indices) ? rawQ.pinned_indices : [],
      tf_statements: tfCas,
      tf_answers: Array.isArray(rawQ.tf_answers) ? rawQ.tf_answers : [],
      short_answer: String(rawQ.short_answer || ""),
      essay_rubric: rubCas,
      hdg: hdgCas,
      reverse_check: rawQ.reverse_check || null,
      ignore_semantic_warnings: Boolean(rawQ.ignore_semantic_warnings)
    };

    const content_sha256 = await sha256Hex(canonicalJson(sourceObj));

    items.push({
      content_sha256,
      source: sourceObj,
      compiled: {
        katex_precompiled: Boolean(katexObj && typeof katexObj.renderToString === "function"),
        stem_html: cStem.html,
        options: cOpts,
        tf_statements: cTf,
        essay_rubric: cRub.html,
        hdg: cHdg.html
      },
      audit: {
        ok: audit.ok,
        needs_review: audit.needs_review,
        math_count: audit.mathCount,
        issues: audit.issues
      }
    });
  }

  const payload = {
    schema_version: SCHEMA_VERSION,
    rule_pack_version: pack.rule_pack_version || DEFAULT_RULE_PACK.rule_pack_version,
    katex_version: katexVersion,
    katex_precompiled: Boolean(katexObj && typeof katexObj.renderToString === "function"),
    file_name: fileName,
    created_at: new Date().toISOString(),
    meta: meta || {},
    audit_summary: {
      total: items.length,
      passed_count: items.length - failedCount,
      failed_count: failedCount,
      warn_count: warnCount,
      math_count: totalMath,
      asset_count: Object.keys(assets).length,
      audit_passed: items.length > 0 && failedCount === 0
    },
    assets,
    items
  };

  const integrity_sha256 = await sha256Hex(canonicalJson(payload));
  return { ...payload, integrity_sha256 };
}

/**
 * Xac thuc Zero-Trust goi .espkg.json truoc khi cho phep nap vao Ngan hang
 */
export async function verifyEspkg(pkg) {
  const errors = [];
  const warnings = [];
  if (!pkg || typeof pkg !== "object") {
    return { ok: false, valid_signature: false, audit_passed: false, errors: ["Gói dữ liệu rỗng hoặc không phải JSON hợp lệ."], warnings };
  }
  if (pkg.schema_version !== SCHEMA_VERSION) {
    errors.push(`Sai phiên bản lược đồ: yêu cầu ${SCHEMA_VERSION}, nhận được '${pkg.schema_version || "không có"}'.`);
  }
  if (!Array.isArray(pkg.items) || pkg.items.length === 0) {
    errors.push("Gói .espkg.json không có câu hỏi nào.");
  }
  if (!pkg.integrity_sha256 || typeof pkg.integrity_sha256 !== "string") {
    errors.push("Thiếu chữ ký toàn vẹn integrity_sha256.");
  }

  let valid_signature = false;
  if (pkg.integrity_sha256) {
    const { integrity_sha256, ...rest } = pkg;
    const expected = await sha256Hex(canonicalJson(rest));
    valid_signature = (expected === integrity_sha256);
    if (!valid_signature) {
      errors.push("Chữ ký toàn vẹn integrity_sha256 KHÔNG KHỚP (tệp có thể đã bị chỉnh sửa tay sau khi xuất).");
    }
  }

  const failedInItems = Array.isArray(pkg.items) ? pkg.items.filter(it => !it || !it.audit || it.audit.needs_review).length : 0;
  const audit_passed = Boolean(pkg.audit_summary && pkg.audit_summary.audit_passed && failedInItems === 0);
  if (!audit_passed) {
    warnings.push(`Gói vẫn còn ${failedInItems} câu trong hàng chờ rà soát (needs_review).`);
  }

  return {
    ok: errors.length === 0 && valid_signature,
    valid_signature,
    audit_passed,
    errors,
    warnings
  };
}

export function getEffectiveRulePack(basePack, subjectCode = "TOAN") {
  const pack = basePack || DEFAULT_RULE_PACK;
  const code = String(subjectCode || "TOAN").toUpperCase();
  const prof = pack.subject_profiles && pack.subject_profiles[code];
  if (!prof) return pack;
  return {
    ...pack,
    active_subject: code,
    active_subject_label: prof.label || code,
    math_font_repairs: [
      ...(Array.isArray(pack.math_font_repairs) ? pack.math_font_repairs : []),
      ...(Array.isArray(prof.extra_math_font_repairs) ? prof.extra_math_font_repairs : [])
    ],
    semantic_evaporation_rules: [
      ...(Array.isArray(pack.semantic_evaporation_rules) ? pack.semantic_evaporation_rules : []),
      ...(Array.isArray(prof.extra_evaporation_rules) ? prof.extra_evaporation_rules : [])
    ],
    option_leak_regex: prof.option_leak_regex || pack.option_leak_regex
  };
}

export const verifyEspkgV2 = verifyEspkg;
