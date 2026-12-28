import { shieldMath, unshieldMath, sanitizeRichMathText } from "./safe-math-renderer.js";
// EduShield v4.5 — Bo Chuan hoa De thi chua dung chuan (Word / Van ban / De lap ghep)
const stripHtml = s => String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/[ \t]+/g, " ").trim();

export function sanitizeInlineMath(html) { return sanitizeRichMathText(html); }
function cleanLatexStr(s) { /*V482_CLEAN_MATH*/
  let t = String(s || "");
  t = t.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => `$${inner.trim()}$`);
  t = t.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `$$${inner.trim()}$$`);
  return sanitizeInlineMath(t);
}

export function cleanTfStatement(st) {
  let html = cleanLatexStr(String(st.html || st.text || "").trim());
  html = html.replace(/^(?:<\/?(?:b|strong|span)[^>]*>|\s)*[.):–-]+\s*/i, "");
  let subLevel = String(st.sub_level || "").trim().toUpperCase();
  const mLv = html.match(/^(?:<(?:b|strong)>)?\s*\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\]\s*(?:<\/(?:b|strong)>)?\s*/i);
  if (mLv) {
    if (!subLevel) subLevel = mLv[1].toUpperCase();
    html = html.slice(mLv[0].length).trim();
  }
  return { ...st, sub_level: subLevel, html };
}

export function normalizeTfAnswersArray(q) {
  const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
  const raw = q.tf_answers;
  return sts.map((st, idx) => {
    const k = String(st.key || "abcd"[idx] || "").toLowerCase();
    let v;
    if (Array.isArray(raw) && idx < raw.length && raw[idx] !== undefined && raw[idx] !== null) v = raw[idx];
    else if (raw && typeof raw === "object") v = raw[k] ?? raw[k.toUpperCase()] ?? raw[String(idx)];
    if (v === undefined || v === null) v = st.is_true ?? st.correct ?? st.answer;
    if (typeof v === "boolean") return v;
    const sv = String(v || "").trim().toUpperCase();
    if (sv === "TRUE" || sv === "Đ" || sv === "D" || sv === "ĐÚNG" || sv === "1") return true;
    return false;
  });
}

export function normalizeQuestionHeaderTagOrder(line) {
  const tagUnit = "(?:\\[(?:NB|TH|VD|VDC|PT|ToH|ĐG|DG|ST|TL)\\]|\\((?:NB|TH|VD|VDC|PT|ToH|ĐG|DG|ST|TL)\\))";
  const re = new RegExp(
    "^((?:<b>|\\[\\[U\\]\\]|\\s)*(?:Câu|Bài|Question)\\s*\\d+)\\s*((?:<\\/b>|\\[\\[\\/U\\]\\]|\\s)*)(" + tagUnit + "(?:\\s*" + tagUnit + ")*)\\s*([:.)])",
    "i"
  );
  return String(line || "").replace(re, "$1$4$2 $3");
}

export function preNormalizeRawText(rawText) {
  let text = cleanLatexStr(String(rawText ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
  const lines = text.split("\n").map(normalizeQuestionHeaderTagOrder);
  // Quy chuan dau cau dang "1. ..." hoac "1) ..." neu de khong ghi chu "Cau"
  const hasCau = lines.some(l => /^\s*(?:<b>|\[\[U\]\]|\s)*(?:Câu|Bài|Question)\s*\d+\s*[:.)]/i.test(l));
  const out = [];
  for (let ln of lines) {
    if (!hasCau && /^\s*\d{1,3}\s*[.)]\s+\S/.test(ln)) {
      ln = ln.replace(/^\s*(\d{1,3})\s*[.)]\s+/, "Câu $1: ");
    }
    // Don dau cham thua dau y D/S: "a). [NB]" -> "a) [NB]"
    ln = ln.replace(/^((?:<b>|\[\[U\]\]|\s)*[a-d](?:<\/b>|\[\[\/U\]\]|\s)*)[.)]\s*\.\s*/i, "$1) ");
    // Tach phuong an MC dinh chung 1 dong: "A. ... B. ... C. ... D. ..."
    if (/(?:^|\s)(?:\*|\[\[U\]\]|<b>)?A[.)]\s+/.test(ln) && /\s+(?:\*|\[\[U\]\]|<b>)?B[.)]\s+/.test(ln) && !ln.includes("<table")) {
      ln = ln.replace(/\s+(?=(?:\*|\[\[U\]\]|<b>)?[B-D][.)]\s+)/g, "\n");
    }
    out.push(ln);
  }
  return out.join("\n");
}

function parseAnswerKeyBlock(htmlBlock) {
  const map = { mc: {}, tf: {}, short: {} };
  const raw = String(htmlBlock || "");
  if (!raw.trim()) return map;

  // 1) Bang HTML dap an (hang so cau / hang dap an hoac 2 cot)
  const trs = [...raw.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => stripHtml(c[1]))
  ).filter(r => r.length >= 2);
  for (let r = 0; r < trs.length - 1; r++) {
    const row1 = trs[r], row2 = trs[r + 1];
    const nums = row1.filter(c => /^(?:Câu\s*)?\d{1,3}$/i.test(c));
    if (nums.length >= 2 && row2.length >= row1.length) {
      row1.forEach((c, ci) => {
        const mn = c.match(/^(?:Câu\s*)?(\d{1,3})$/i);
        const val = (row2[ci] || "").trim();
        if (!mn || !val) return;
        const num = parseInt(mn[1], 10);
        if (/^[A-D]$/i.test(val)) map.mc[num] = val.toUpperCase();
        else if (/^([ĐDS])[\s,-]*([ĐDS])[\s,-]*([ĐDS])[\s,-]*([ĐDS])$/i.test(val)) {
          const mt = val.match(/^([ĐDS])[\s,-]*([ĐDS])[\s,-]*([ĐDS])[\s,-]*([ĐDS])$/i);
          map.tf[num] = [1, 2, 3, 4].map(i => mt[i].toUpperCase() !== "S");
        } else if (val.length <= 40) map.short[num] = val;
      });
    }
  }

  // 2) Chuoi dap an dang text: "1A 2B 3C", "1-A, 2-B", "Cau 13: a-D, b-S, c-D, d-D"
  const plain = stripHtml(raw);
  const tfRe = /(?:Câu\s*)?(\d{1,3})\s*[:.)-]\s*a\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\s*[,;/\s]+b\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\s*[,;/\s]+c\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\s*[,;/\s]+d\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)/gi;
  for (const m of plain.matchAll(tfRe)) {
    map.tf[parseInt(m[1], 10)] = [2, 3, 4, 5].map(i => !/^S/i.test(m[i]));
  }
  const mcRe = /(?:^|[\s,;|])(?:Câu\s*)?(\d{1,3})\s*(?:[:.\-)\s]+)?([A-D])(?=$|[\s,;|.])/gi;
  for (const m of plain.matchAll(mcRe)) {
    const n = parseInt(m[1], 10);
    if (!map.mc[n] && !map.tf[n]) map.mc[n] = m[2].toUpperCase();
  }
  const shortRe = /(?:^|\n)\s*(?:Câu\s*)?(\d{1,3})\s*[:.-]\s*([^\n;]{1,35})/gi;
  for (const m of plain.matchAll(shortRe)) {
    const n = parseInt(m[1], 10);
    const val = m[2].trim();
    if (!map.mc[n] && !map.tf[n] && !/^[A-D]$/i.test(val) && !/^a\s*[:.)-]/i.test(val)) {
      map.short[n] = val;
    }
  }
  return map;
}

function trySplitInlineChoices(q) {
  if (q.type !== "short" || !q.stem_html) return false;
  const plain = stripHtml(q.stem_html);
  // Neu cau bi nhan nham la Dien ngan nhung chua du 4 phuong an A. B. C. D.
  const mMc = q.stem_html.match(/([\s\S]+?)(?:<br\s*\/?>|\s+)(?:\*|\[\[U\]\]|<b>)?A[.)]\s+([\s\S]+?)(?:<br\s*\/?>|\s+)(?:\*|\[\[U\]\]|<b>)?B[.)]\s+([\s\S]+?)(?:<br\s*\/?>|\s+)(?:\*|\[\[U\]\]|<b>)?C[.)]\s+([\s\S]+?)(?:<br\s*\/?>|\s+)(?:\*|\[\[U\]\]|<b>)?D[.)]\s+([\s\S]+)/);
  if (mMc && !plain.includes("[[")) {
    q.type = "mc";
    q.stem_html = mMc[1].trim();
    const rawOpts = [mMc[2], mMc[3], mMc[4], mMc[5]].map(s => s.trim());
    q.options = rawOpts.map(s => s.replace(/^\*+/, "").trim());
    q.correct_index = rawOpts.findIndex(s => s.startsWith("*") || s.includes("[[U]]") || /<u>/i.test(s));
    return true;
  }
  return false;
}

export function recomputeQuestionHealth(q) {
  const errors = [], warnings = [];
  const stem = String(q.stem_html || "").trim();
  if (!stripHtml(stem) && !stem.includes("<img") && !stem.includes("<table")) errors.push("Nội dung đề bài bị trống.");
  if (q.type === "mc") {
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.length < 2) errors.push("Thiếu phương án lựa chọn (cần ít nhất 2).");
    if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index >= opts.length) {
      errors.push("Chưa xác định đáp án đúng (A/B/C/D).");
    }
  } else if (q.type === "tf") {
    const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
    if (sts.length < 2) errors.push("Câu Đúng/Sai thiếu mệnh đề (a–d).");
    const ans = normalizeTfAnswersArray(q);
    q.tf_answers = ans;
    if (sts.length === 4 && ans.length !== 4) errors.push("Thiếu khóa Đúng/Sai cho đủ 4 ý.");
  } else if (q.type === "essay") {
    if (!String(q.essay_rubric || q.hdg || "").trim()) warnings.push("Câu Tự luận chưa có [HDG].");
  } else {
    if (!String(q.short_answer || "").trim()) errors.push("Chưa có đáp án điền ngắn.");
  }
  q.errors = errors;
  q.warnings = warnings;
  return q;
}

export function normalizeQuestions(rawQuestions, opts = {}) {
  const logs = [];
  let fixedCount = 0;
  const qs = (rawQuestions || []).map(q => JSON.parse(JSON.stringify(q)));
  if (!qs.length) return { questions: qs, logs, fixedCount: 0, unresolved: [] };

  // 1) Tach Bang Dap an o cuoi de (neu bi dinh vao cau cuoi)
  let answerMap = { mc: {}, tf: {}, short: {} };
  const lastQ = qs[qs.length - 1];
  const ansHeadRe = /(?:<br\s*\/?>|\n|^)\s*(?:<[^>]+>)*\s*(?:BẢNG\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN\s*(?:VÀ\s*HƯỚNG\s*DẪN\s*CHẤM)?|HƯỚNG\s*DẪN\s*CHẤM)\s*:?/i;
  for (const field of ["hdg", "stem_html"]) {
    const val = String(lastQ[field] || "");
    const m = val.match(ansHeadRe);
    if (m && m.index >= 0) {
      const tail = val.slice(m.index);
      const parsedMap = parseAnswerKeyBlock(tail);
      const hits = Object.keys(parsedMap.mc).length + Object.keys(parsedMap.tf).length + Object.keys(parsedMap.short).length;
      if (hits >= 2) {
        answerMap = parsedMap;
        lastQ[field] = val.slice(0, m.index).trim();
        logs.push(`Đã tách Bảng Đáp án cuối đề khỏi Câu ${qs.length} (nhận diện ${hits} khóa đáp án).`);
        fixedCount++;
        break;
      }
    }
  }
  if (opts.extraAnswerText) {
    const extraMap = parseAnswerKeyBlock(opts.extraAnswerText);
    Object.assign(answerMap.mc, extraMap.mc);
    Object.assign(answerMap.tf, extraMap.tf);
    Object.assign(answerMap.short, extraMap.short);
  }

  let cleanedDotCount = 0, attachedKeyCount = 0, splitInlineCount = 0, levelFillCount = 0;
  const fallbackLv = String(opts.fallbackLevel || "TH").toUpperCase();

  qs.forEach((q, idx) => {
    const num = Number(q.num) || (idx + 1);
    q.num = num;
    q.stem_html = cleanLatexStr(q.stem_html || "");
    q.hdg = cleanLatexStr(q.hdg || "");
    /*V481_PEEL_HDG*/
    const leakRe = /(?:(?:^|\n)\s*|\s+|(?<=[.!?;:)\]}>$]))(?:<(?:b|strong|i|em|u)>|\s)*(?:\[\s*HDG\s*\]|(?:Hướng\s+dẫn\s+giải|Lời\s+giải|Giải\s+thích|HDG)(?:\s+(?:chi\s+tiết|ngắn\s+gọn|gợi\s+ý|nhanh))?(?:<\/(?:b|strong|i|em|u)>|\s)*:)(?:<\/(?:b|strong|i|em|u)>|\s)*/i;
    const peelHdg = txt => {
      const __s = shieldMath(txt || "");
      const m = __s.text.match(leakRe);
      if (!m || m.index < 0) return null;
      return {
        clean: unshieldMath(__s.text.slice(0, m.index).replace(/(?:<br\s*\/?>|\s)+$/i, "").trim(), __s.tokens),
        extra: unshieldMath(__s.text.slice(m.index + m[0].length).trim(), __s.tokens)
      };
    };
    if (q.type === "mc" && Array.isArray(q.options)) {
      for (let oi = 0; oi < q.options.length; oi++) {
        const res = peelHdg(q.options[oi]);
        if (res && res.extra) {
          q.options[oi] = res.clean;
          q.hdg = q.hdg ? (q.hdg + "<br/>" + res.extra) : res.extra;
          fixedCount++;
        }
      }
    } else if (q.type === "tf" && Array.isArray(q.tf_statements)) {
      for (let si = 0; si < q.tf_statements.length; si++) {
        const res = peelHdg(q.tf_statements[si] && q.tf_statements[si].html);
        if (res && res.extra) {
          q.tf_statements[si].html = res.clean;
          q.hdg = q.hdg ? (q.hdg + "<br/>" + res.extra) : res.extra;
          fixedCount++;
        }
      }
    } else if (q.type === "short" && q.stem_html) {
      const res = peelHdg(q.stem_html);
      if (res && res.extra) {
        q.stem_html = res.clean;
        q.hdg = q.hdg ? (q.hdg + "<br/>" + res.extra) : res.extra;
        fixedCount++;
      }
    }
    if (q.type !== "essay" && /\[(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\]/i.test(q.stem_html || "")) {
      const subParts = (q.type === "tf" && Array.isArray(q.tf_statements) && q.tf_statements.length)
        ? "<br/>" + q.tf_statements.map((st, si) => "<b>" + (st.key || "abcd"[si]) + ")</b> " + (st.html || "")).join("<br/>")
        : "";
      q.type = "essay";
      q.stem_html = q.stem_html.replace(/(?:<\/?b>|\s)*\[(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\](?:<\/?b>|\s)*/gi, " ").trim() + subParts;
      q.tf_statements = [];
      q.tf_answers = [];
      q.essay_rubric = q.essay_rubric || q.hdg || "";
      q.__tlAutoConverted = true;
      fixedCount++;
    }

    if (trySplitInlineChoices(q)) { splitInlineCount++; fixedCount++; }

    if (q.type === "mc") {
      q.options = (q.options || []).map(o => cleanLatexStr(o).replace(/^(?:<\/?b>|\s)*\.\s*/, ""));
      if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index >= q.options.length) {
        const keyLetter = answerMap.mc[num] || answerMap.mc[idx + 1];
        if (keyLetter) {
          const ci = "ABCD".indexOf(keyLetter);
          if (ci >= 0 && ci < q.options.length) { q.correct_index = ci; attachedKeyCount++; fixedCount++; }
        } else if (q.hdg) {
          const mh = stripHtml(q.hdg).match(/(?:Chọn|Đáp án(?:\s+đúng)?)\s*[:.]?\s*([A-D])\b/i);
          if (mh) {
            const ci = "ABCD".indexOf(mh[1].toUpperCase());
            if (ci >= 0 && ci < q.options.length) { q.correct_index = ci; attachedKeyCount++; fixedCount++; }
          }
        }
      }
    } else if (q.type === "tf") {
      q.tf_statements = (q.tf_statements || []).map((st, si) => {
        const before = String(st.html || "");
        const cleaned = cleanTfStatement({ ...st, key: st.key || "abcd"[si] });
        if (cleaned.html !== before) { cleanedDotCount++; fixedCount++; }
        return cleaned;
      });
      const mappedTf = answerMap.tf[num] || answerMap.tf[idx + 1];
      if (mappedTf && mappedTf.length === q.tf_statements.length) {
        q.tf_answers = mappedTf.map(Boolean);
        attachedKeyCount++;
        fixedCount++;
      } else {
        q.tf_answers = normalizeTfAnswersArray(q);
        const hasAnyTrue = q.tf_answers.some(Boolean);
        if (!hasAnyTrue && q.hdg && q.tf_statements.length === 4) {
          const parseTfFromHdg = (hdgTxt) => {
            const p = stripHtml(hdgTxt);
            const m = p.match(/a\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\b[\s,;/-]+b\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\b[\s,;/-]+c\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\b[\s,;/-]+d\s*[:.)-]\s*(Đúng|Sai|Đ|S|D)\b/i);
            if (!m) return null;
            return [1, 2, 3, 4].map(i => !/^s/i.test(m[i]));
          };
          const fromHdg = parseTfFromHdg(q.hdg);
          if (fromHdg) {
            q.tf_answers = fromHdg;
            q.tf_statements = q.tf_statements.map((st, si) => ({ ...st, is_true: fromHdg[si] }));
            attachedKeyCount++;
            fixedCount++;
          }
        }
      }
    } else if (q.type === "essay") {
      if (!q.essay_rubric && q.hdg) q.essay_rubric = q.hdg;
    } else {
      if (!String(q.short_answer || "").trim()) {
        const sk = answerMap.short[num] || answerMap.short[idx + 1];
        if (sk) { q.short_answer = sk; attachedKeyCount++; fixedCount++; }
        else if (q.hdg) {
          const ms = stripHtml(q.hdg).match(/(?:Đáp án(?:\s+đúng)?|Đáp số|KQ|Trả lời)\s*[:.]\s*([^\n.;]+)/i);
          if (ms) { q.short_answer = ms[1].trim(); attachedKeyCount++; fixedCount++; }
        }
      }
    }

    if (!q.level || !/^(NB|TH|VD|VDC|PT|ToH|ĐG|ST)$/i.test(q.level)) {
      q.level = fallbackLv;
      q.level_source = "normalized";
      levelFillCount++;
      fixedCount++;
    }
    recomputeQuestionHealth(q);
  });

  if (cleanedDotCount) logs.push(`Đã dọn dấu chấm thừa & chuẩn hóa nhãn mức độ cho ${cleanedDotCount} ý Đúng/Sai.`);
  if (splitInlineCount) logs.push(`Đã tự tách ${splitInlineCount} câu có phương án A/B/C/D bị dính chung trên 1 đoạn.`);
  if (attachedKeyCount) logs.push(`Đã tự động ghép đáp án chuẩn cho ${attachedKeyCount} câu hỏi.`);
  if (levelFillCount) logs.push(`Đã bù nhãn mức độ [${fallbackLv}] cho ${levelFillCount} câu chưa gắn mức.`);

  // Can tong diem ve dung 10.00d (khi bat tuy chon o muc Lap ghep de)
  if (opts.balancePoints10 && qs.length) {
    const weights = qs.map(q => q.type === "essay" ? 6 : (q.type === "tf" ? 4 : (q.type === "short" ? 2 : 1)));
    const sumW = weights.reduce((a, b) => a + b, 0) || qs.length;
    let acc = 0;
    qs.forEach((q, i) => {
      if (i === qs.length - 1) q.points = Number(Math.max(0.05, 10 - acc).toFixed(2));
      else {
        const p = Number(((10 * weights[i]) / sumW).toFixed(2));
        q.points = p;
        acc += p;
      }
    });
    logs.push("Đã tự động cân đối thang điểm toàn đề về đúng chuẩn 10.00đ.");
    fixedCount++;
  }

  const summary = {
    total: qs.length,
    mc: qs.filter(q => q.type === "mc").length,
    tf: qs.filter(q => q.type === "tf").length,
    short: qs.filter(q => q.type === "short").length,
    essay: qs.filter(q => q.type === "essay").length,
    errorCount: qs.filter(q => (q.errors || []).length > 0).length,
    autoLevelCount: qs.filter(q => q.level_source && q.level_source !== "explicit").length,
    reverseCount: qs.filter(q => Boolean(q.reverse_check)).length
  };
  const unresolved = qs.map((q, idx) => ({ idx, q })).filter(it => (it.q.errors || []).length > 0);
  return { questions: qs, summary, logs, fixedCount, unresolved };
}

export function exportNormalizedText(questions) {
  return (questions || []).map((q, i) => {
    const num = i + 1;
    const lv = q.level ? `[${q.level}] ` : "";
    const head = `Câu ${num}. ${lv}${stripHtml(q.stem_html || "")}`;
    const lines = [head];
    if (q.type === "mc") {
      (q.options || []).forEach((o, oi) => {
        const lt = "ABCD"[oi] || String(oi + 1);
        const mk = (oi === q.correct_index) ? "*" : "";
        lines.push(`${mk}${lt}. ${stripHtml(o)}`);
      });
    } else if (q.type === "tf") {
      const ans = normalizeTfAnswersArray(q);
      (q.tf_statements || []).forEach((st, si) => {
        const k = st.key || "abcd"[si];
        const slv = st.sub_level ? `[${st.sub_level}] ` : "";
        lines.push(`${k}) ${slv}${stripHtml(st.html)} (${ans[si] ? "Đ" : "S"})`);
      });
    } else {
      lines.push(`[[${String(q.short_answer || "").trim()}]]`);
    }
    if (q.hdg && stripHtml(q.hdg)) lines.push(`[HDG] ${stripHtml(q.hdg)}`);
    return lines.join("\n");
  }).join("\n\n");
}