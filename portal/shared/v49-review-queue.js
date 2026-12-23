import { db, ref, update } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { computeQuestionFingerprints } from "./qbank-dedup.js";
import { shieldMath, unshieldMath, auditQuestionMath, sanitizeRichMathText, renderSafeRichText, hydrateSafeMath } from "./safe-math-renderer.js";

const byId = id => document.getElementById(id);
let filterOnlyReview = false;
let obsTimer = null;

function scrollTextareaToOffset(ta, offset) {
  if (!ta) return;
  const pos = Math.max(0, Number(offset) || 0);
  const linesBefore = ta.value.slice(0, pos).split("\n").length - 1;
  const totalLines = Math.max(1, ta.value.split("\n").length);
  const ratio = Math.max(0, (linesBefore - 2) / totalLines);
  ta.scrollTop = Math.round(ratio * ta.scrollHeight);
}

function openQuickFixModal({ title, q, onSave }) {
  let m = byId("v49QuickFixModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v49QuickFixModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.70);z-index:10050;align-items:center;justify-content:center;padding:10px;box-sizing:border-box";
    document.body.appendChild(m);
  }
  const draft = JSON.parse(JSON.stringify(q));
  const isMc = draft.type === "mc";
  const isTf = draft.type === "tf";
  const isEssay = draft.type === "essay";
  const isShort = draft.type === "short";
  let lastIssues = [];
  let activeField = "stem_html";

  const optInputs = isMc
    ? (draft.options || []).map((o, i) =>
        '<div class="v53-fld-wrap" data-fld-wrap="options.' + i + '" style="margin-bottom:9px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700;margin:0">Phương án ' + String.fromCharCode(65 + i) + '</label><span class="v53-fld-badge" data-fld-badge="options.' + i + '"></span></div>' +
          '<textarea rows="2" spellcheck="false" class="v49-qf-opt" data-field="options.' + i + '" data-oi="' + i + '" style="width:100%;font-family:monospace;font-size:12.5px;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px">' + escapeHtml(o || "") + '</textarea></div>'
      ).join("")
    : (isTf
      ? (draft.tf_statements || []).map((st, i) =>
          '<div class="v53-fld-wrap" data-fld-wrap="tf.' + i + '" style="margin-bottom:9px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700;margin:0">Ý ' + "abcd"[i] + ')</label><span class="v53-fld-badge" data-fld-badge="tf.' + i + '"></span></div>' +
            '<textarea rows="2" spellcheck="false" class="v49-qf-tf" data-field="tf.' + i + '" data-ti="' + i + '" style="width:100%;font-family:monospace;font-size:12.5px;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px">' + escapeHtml((st && st.html) || "") + '</textarea></div>'
        ).join("")
      : (isShort
        ? '<div class="v53-fld-wrap" data-fld-wrap="short_answer" style="margin-bottom:9px">' +
            '<label style="font-size:12px;font-weight:700">Đáp án điền ngắn</label>' +
            '<input id="v49QfShort" type="text" spellcheck="false" data-field="short_answer" value="' + escapeHtml(draft.short_answer || "") + '" style="width:100%;font-family:monospace;font-size:12.5px;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px" /></div>'
        : ""));

  m.style.display = "flex";
  m.innerHTML =
    '<div style="background:#fff;width:min(1180px,96vw);height:min(92vh,880px);display:flex;flex-direction:column;border-radius:14px;padding:14px 16px;box-shadow:0 24px 60px rgba(0,0,0,.42);overflow:hidden;box-sizing:border-box">' +
      '<div style="flex-shrink:0;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:10px">' +
        '<div style="min-width:0;flex:1"><h3 style="margin:0;color:#1e3a8a;font-size:16px">Sửa nhanh công thức &amp; Xác nhận rà soát — ' + escapeHtml(title) + '</h3>' +
        '<div id="v49QfAuditBar" style="margin-top:6px;font-size:12px;display:flex;flex-wrap:wrap;gap:6px;align-items:center"></div></div>' +
        '<button type="button" id="v49QfClose" class="btn btn-outline btn-sm" style="flex-shrink:0">Đóng</button>' +
      '</div>' +
      '<div style="flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px">' +
        '<div id="v49QfLeftPane" style="min-height:0;overflow-y:auto;padding-right:6px">' +
          '<div class="v53-fld-wrap" data-fld-wrap="stem_html" style="margin-bottom:9px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700;margin:0">Đề bài (LaTeX nằm trong $...$)</label><span class="v53-fld-badge" data-fld-badge="stem_html"></span></div>' +
            '<textarea id="v49QfStem" rows="5" spellcheck="false" data-field="stem_html" style="width:100%;font-family:monospace;font-size:12.5px;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px">' + escapeHtml(draft.stem_html || "") + '</textarea></div>' +
          optInputs +
          '<div class="v53-fld-wrap" data-fld-wrap="hdg" style="margin-bottom:9px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700;margin:0">' + (isEssay ? 'Hướng dẫn chấm / Biểu điểm' : 'Hướng dẫn giải [HDG]') + '</label><span class="v53-fld-badge" data-fld-badge="hdg"></span></div>' +
            '<textarea id="v49QfHdg" rows="9" spellcheck="false" data-field="hdg" style="width:100%;font-family:monospace;font-size:12.5px;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px">' + escapeHtml((isEssay ? (draft.essay_rubric || draft.hdg) : draft.hdg) || "") + '</textarea></div>' +
        '</div>' +
        '<div id="v49QfRightPane" style="min-height:0;overflow-y:auto;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px">' +
          '<div style="font-weight:700;font-size:12.5px;color:#0f766e;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center"><span>Xem trước Safe-DOM KaTeX tức thì • <span id="v49QfSyncBadge" style="background:#dbeafe;color:#1e40af;padding:2px 7px;border-radius:99px;font-size:11px">Đang bám: Đề bài</span></span><span style="font-size:11px;color:#64748b">Khung đỏ = lỗi cần sửa</span></div>' +
          '<div id="v49QfLivePreview" style="font-size:14px;line-height:1.65"></div>' +
        '</div>' +
      '</div>' +
      '<div style="flex-shrink:0;display:flex;justify-content:flex-end;gap:8px;margin-top:10px;padding-top:9px;border-top:1px solid #e2e8f0">' +
        '<button type="button" id="v49QfAutoClean" class="btn btn-outline btn-sm">✨ Tự dọn khoảng trắng / \\mathbb{N}^</button>' +
        '<button type="button" id="v49QfCancel" class="btn btn-outline btn-sm">Hủy</button>' +
        '<button type="button" id="v49QfSave" class="btn btn-ok btn-sm">Lưu sửa &amp; Đánh dấu Đã kiểm (Verified)</button>' +
      '</div></div>';

  const normFieldKey = f => (f === "essay_rubric" ? "hdg" : String(f || "stem_html"));

  function syncDraftFromInputs() {
    draft.stem_html = byId("v49QfStem").value;
    if (isMc) {
      m.querySelectorAll(".v49-qf-opt").forEach(ta => { draft.options[Number(ta.dataset.oi)] = ta.value; });
    } else if (isTf) {
      m.querySelectorAll(".v49-qf-tf").forEach(ta => { draft.tf_statements[Number(ta.dataset.ti)].html = ta.value; });
    } else if (isShort && byId("v49QfShort")) {
      draft.short_answer = byId("v49QfShort").value.trim();
    }
    if (isEssay) {
      const val = byId("v49QfHdg").value;
      draft.essay_rubric = val;
      draft.hdg = val;
    } else {
      draft.hdg = byId("v49QfHdg").value;
    }
  }

  const fieldLabelMap = k => {
    if (k === "stem_html") return "Đề bài";
    if (k === "hdg") return isEssay ? "Hướng dẫn chấm / Biểu điểm" : "Hướng dẫn giải [HDG]";
    if (k === "short_answer") return "Đáp án điền ngắn";
    if (k.startsWith("options.")) return "Phương án " + String.fromCharCode(65 + Number(k.split(".")[1] || 0));
    if (k.startsWith("tf.")) return "Ý " + ("abcd"[Number(k.split(".")[1] || 0)] || "") + ")";
    return k;
  };

  function highlightActivePreviewSection(fldKey, doScroll = true) {
    activeField = normFieldKey(fldKey);
    const badge = byId("v49QfSyncBadge");
    if (badge) badge.textContent = "Đang bám: " + fieldLabelMap(activeField);
    const pv = byId("v49QfLivePreview");
    const pane = byId("v49QfRightPane");
    if (!pv) return;
    pv.querySelectorAll("[data-pv-field]").forEach(el => {
      const isHit = el.dataset.pvField === activeField;
      el.style.borderLeft = isHit ? "4px solid #2563eb" : "4px solid transparent";
      el.style.boxShadow = isHit ? "inset 0 0 0 1.5px #3b82f6" : "";
      el.style.background = isHit ? "#eff6ff" : "";
      if (isHit && doScroll) {
        if (pane) {
          const pRect = pane.getBoundingClientRect();
          const eRect = el.getBoundingClientRect();
          pane.scrollTo({ top: Math.max(0, pane.scrollTop + (eRect.top - pRect.top) - 42), behavior: "smooth" });
        } else {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    });
  }

  function formatPreviewWithErrMarks(rawText, fieldIssues, formatSubs = true) {
    const badQMarkRe = /(?:[a-zA-Z\u00C0-\u1EF9]\?[a-zA-Z\u00C0-\u1EF9]|_[{\s]*[a-zA-Z]*\?[a-zA-Z]*)/;
    const sh = shieldMath(sanitizeRichMathText(rawText || ""));
    let txt = sh.text.replace(/\r\n?/g, "\n");
    txt = txt.replace(/<br\s*\/?>\s*\n/gi, "<br/>").replace(/\n\s*<br\s*\/?>/gi, "<br/>").replace(/\n/g, "<br/>");
    if (formatSubs) {
      txt = txt.replace(/(^|<br\s*\/?>|\s+)([a-d])\)\.?\s*(\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\])?/gi, (mm, pre, ltr, lvTag) => {
        const br = pre && pre.includes("<br") ? pre : (pre === "" ? "" : "<br/>");
        const lvBadge = lvTag ? ' <span class="badge" style="background:#e0f2fe;color:#0369a1;font-size:11px;padding:1px 6px">' + lvTag + '</span>' : "";
        return br + '<b style="color:#1e3a8a">' + ltr.toLowerCase() + ')</b>' + lvBadge + " ";
      });
      txt = txt.replace(/^(?:<br\s*\/?>\s*)+/i, "");
    }
    // To do dau $ le va lenh LaTeX lot ngoai $...$
    if (fieldIssues.some(x => x.code === "ODD_DOLLAR")) {
      txt = txt.replace(/(?<!\\)\$/g, '<mark class="es-err-mark" title="Lẻ dấu $" style="background:#fee2e2;border:1.5px solid #ef4444;color:#991b1b;padding:0 4px;border-radius:4px;font-weight:700">$</mark>');
    }
    if (fieldIssues.some(x => x.code === "LEAKED_LATEX")) {
      txt = txt.replace(/\\(?:frac|sqrt|cdot|times|Rightarrow|Leftrightarrow|mathbb|left|right|le|ge|ne|in|sum|int|begin|end)\b/g, m0 =>
        '<mark class="es-err-mark" title="Lệnh LaTeX nằm ngoài $...$" style="background:#fee2e2;border:1.5px solid #ef4444;color:#991b1b;padding:0 4px;border-radius:4px;font-family:monospace;font-weight:700">' + m0 + '</mark>'
      );
    }
    // Danh dau do cac khoi cong thuc bi loi (hong phong ?, ngoac lech, KaTeX fail)
    const errSamples = new Set(fieldIssues.map(x => String(x.sample || "").trim()).filter(Boolean));
    const rebuilt = txt.replace(/⟪ESMATH_(\d+)⟫/g, (_, idxStr) => {
      const tk = sh.tokens[Number(idxStr)];
      if (!tk || !tk.tex) return "";
      const rawExpr = tk.display ? `$$${tk.tex}$$` : `$${tk.tex}$`;
      let badReason = "";
      if (badQMarkRe.test(tk.tex)) badReason = "Hỏng phông '?' trong công thức";
      else if (errSamples.has(tk.tex.slice(0, 80))) badReason = "Lỗi công thức LaTeX";
      else if (window.katex && typeof window.katex.renderToString === "function") {
        try { window.katex.renderToString(tk.tex, { displayMode: tk.display, throwOnError: true, strict: false }); }
        catch (e) { badReason = String(e && e.message ? e.message : e).slice(0, 80); }
      }
      if (badReason) {
        return '<mark class="es-err-mark" title="' + escapeHtml(badReason) + '" style="background:#fee2e2;border:1.5px solid #ef4444;color:#991b1b;padding:1px 5px;border-radius:5px;font-family:monospace;font-size:12.5px;font-weight:700">' + escapeHtml(rawExpr) + '</mark>';
      }
      return rawExpr;
    });
    return rebuilt;
  }

  function jumpToIssue(idx) {
    const is = lastIssues[idx];
    if (!is) return;
    const fk = normFieldKey(is.field);
    const inputEl = m.querySelector('[data-field="' + fk + '"]');
    if (inputEl) {
      inputEl.scrollIntoView({ behavior: "smooth", block: "center" });
      inputEl.focus();
      const val = String(inputEl.value || "");
      let sPos = (typeof is.start === "number" && is.start >= 0 && is.start < val.length) ? is.start : -1;
      let ePos = (typeof is.end === "number" && is.end > sPos && is.end <= val.length) ? is.end : -1;
      if (sPos < 0 && is.needle) {
        const hit = val.indexOf(is.needle);
        if (hit >= 0) { sPos = hit; ePos = hit + is.needle.length; }
      }
      if (sPos < 0 && is.sample) {
        const hit = val.indexOf(is.sample.slice(0, 24));
        if (hit >= 0) { sPos = hit; ePos = hit + Math.min(is.sample.length, 24); }
      }
      if (sPos >= 0 && typeof inputEl.setSelectionRange === "function") {
        inputEl.setSelectionRange(sPos, ePos > sPos ? ePos : Math.min(val.length, sPos + 12));
        scrollTextareaToOffset(inputEl, sPos);
      }
    }
    highlightActivePreviewSection(fk, true);
    const pv = byId("v49QfLivePreview");
    const sec = pv && pv.querySelector('[data-pv-field="' + fk + '"]');
    const mark = (sec && sec.querySelector(".es-err-mark")) || (pv && pv.querySelector(".es-err-mark"));
    if (mark) {
      mark.scrollIntoView({ behavior: "smooth", block: "center" });
      mark.style.boxShadow = "0 0 0 3px #f59e0b";
      setTimeout(() => { if (mark) mark.style.boxShadow = ""; }, 1200);
    }
  }

  function refreshLivePreview(doScrollSync = false) {
    syncDraftFromInputs();
    const rep = auditQuestionMath(draft, window.katex);
    lastIssues = rep.issues || [];

    // Cap nhat vien do & nhan loi tren tung o ben trai
    const byField = new Map();
    lastIssues.forEach(is => {
      const k = normFieldKey(is.field);
      if (!byField.has(k)) byField.set(k, []);
      byField.get(k).push(is);
    });
    m.querySelectorAll("[data-field]").forEach(el => {
      const k = el.dataset.field;
      const cnt = (byField.get(k) || []).length;
      el.style.borderColor = cnt ? "#ef4444" : "#cbd5e1";
      el.style.background = cnt ? "#fffbfb" : "#fff";
      const bd = m.querySelector('[data-fld-badge="' + k + '"]');
      if (bd) bd.innerHTML = cnt ? ('<span class="badge badge-danger" style="font-size:10.5px">' + cnt + ' lỗi</span>') : '<span style="font-size:11px;color:#15803d">✓</span>';
    });

    const ab = byId("v49QfAuditBar");
    if (rep.ok) {
      ab.innerHTML = '<span class="badge" style="background:#dcfce7;color:#166534">✅ ĐẠT 100% — ' + rep.mathCount + ' công thức hợp lệ</span>';
    } else {
      ab.innerHTML = '<span class="badge badge-danger">⚠️ Còn ' + lastIssues.length + ' lỗi (bấm để nhảy tới đúng chỗ sửa):</span>' +
        lastIssues.map((x, idx) => {
          const smp = x.sample ? (' <code>' + escapeHtml(String(x.sample).slice(0, 38)) + '</code>') : "";
          return '<button type="button" class="btn btn-outline btn-sm v53-jump-err" data-err-idx="' + idx + '" style="padding:2px 8px;font-size:11.5px;border-color:#ef4444;color:#991b1b;background:#fef2f2">🎯 [' + escapeHtml(x.fieldLabel) + '] ' + escapeHtml(x.reason.slice(0, 48)) + smp + '</button>';
        }).join("");
      ab.querySelectorAll(".v53-jump-err").forEach(btn => {
        btn.onclick = () => jumpToIssue(Number(btn.dataset.errIdx));
      });
    }

    const pv = byId("v49QfLivePreview");
    let combined = '<div data-pv-field="stem_html" style="padding:6px 8px;border-radius:8px;transition:background .15s"><b>Đề bài:</b><br/>' +
      formatPreviewWithErrMarks(draft.stem_html || "", byField.get("stem_html") || [], true) + '</div>';
    if (isMc) {
      combined += '<div style="margin-top:6px">' + (draft.options || []).map((o, i) =>
        '<div data-pv-field="options.' + i + '" style="padding:5px 8px;border-radius:8px;margin-bottom:3px"><b>' + String.fromCharCode(65 + i) + '.</b> ' +
        formatPreviewWithErrMarks(o || "", byField.get("options." + i) || [], false) + '</div>'
      ).join("") + '</div>';
    } else if (isTf) {
      combined += '<div style="margin-top:6px">' + (draft.tf_statements || []).map((st, i) =>
        '<div data-pv-field="tf.' + i + '" style="padding:5px 8px;border-radius:8px;margin-bottom:3px"><b>' + "abcd"[i] + ')</b> ' +
        formatPreviewWithErrMarks((st && st.html) || "", byField.get("tf." + i) || [], false) + '</div>'
      ).join("") + '</div>';
    } else if (isShort) {
      combined += '<div data-pv-field="short_answer" style="padding:5px 8px;border-radius:8px;margin-top:6px"><b>Đáp án điền ngắn:</b> <code>' + escapeHtml(draft.short_answer || "(trống)") + '</code></div>';
    }
    const sol = isEssay ? (draft.essay_rubric || draft.hdg) : draft.hdg;
    if (sol) {
      combined += '<div data-pv-field="hdg" style="margin-top:8px;padding:8px;border-top:1px dashed #cbd5e1;border-radius:8px"><b>Lời giải / Biểu điểm:</b><br/>' +
        formatPreviewWithErrMarks(sol, byField.get("hdg") || [], true) + '</div>';
    }
    renderSafeRichText(pv, combined, window.katex);
    highlightActivePreviewSection(activeField, doScrollSync);
  }

  m.querySelectorAll("[data-field]").forEach(el => {
    el.oninput = () => refreshLivePreview(false);
    el.onfocus = () => highlightActivePreviewSection(el.dataset.field, true);
    el.onclick = () => highlightActivePreviewSection(el.dataset.field, true);
    if (el.tagName === "TEXTAREA") {
      el.onscroll = () => {
        const maxTa = el.scrollHeight - el.clientHeight;
        if (maxTa <= 20) return;
        const pane = byId("v49QfRightPane");
        const sec = byId("v49QfLivePreview") && byId("v49QfLivePreview").querySelector('[data-pv-field="' + normFieldKey(el.dataset.field) + '"]');
        if (!pane || !sec) return;
        const ratio = el.scrollTop / maxTa;
        const secTop = sec.offsetTop;
        const maxSecScroll = Math.max(0, sec.offsetHeight - pane.clientHeight + 70);
        pane.scrollTop = Math.max(0, secTop - 36 + Math.round(ratio * maxSecScroll));
      };
    }
  });
  byId("v49QfClose").onclick = () => { m.style.display = "none"; };
  byId("v49QfCancel").onclick = () => { m.style.display = "none"; };
  byId("v49QfAutoClean").onclick = () => {
    byId("v49QfStem").value = sanitizeRichMathText(byId("v49QfStem").value);
    m.querySelectorAll(".v49-qf-opt, .v49-qf-tf").forEach(ta => { ta.value = sanitizeRichMathText(ta.value); });
    byId("v49QfHdg").value = sanitizeRichMathText(byId("v49QfHdg").value);
    refreshLivePreview(false);
  };
  byId("v49QfSave").onclick = async () => {
    syncDraftFromInputs();
    const rep = auditQuestionMath(draft, window.katex);
    if (!rep.ok && !confirm("KaTeX vẫn báo còn " + rep.issues.length + " cảnh báo. Bạn vẫn muốn lưu bản sửa này?")) return;
    draft.needs_review = !rep.ok;
    draft.review_issues = rep.issues;
    draft.verified_at = rep.ok ? Date.now() : 0;
    m.style.display = "none";
    await onSave(draft, rep);
  };
  refreshLivePreview(false);
}

function decorateImportPreview() {
  const host = window.__esNormalizerHost;
  const wrap = byId("bankImportPreview");
  if (!wrap || !host || typeof host.getPending !== "function") return;
  const pending = host.getPending();
  if (!pending || !Array.isArray(pending.questions) || !pending.questions.length) return;
  if (wrap.dataset.v49Bound === "1") return;
  wrap.dataset.v49Bound = "1";

  let totalMath = 0;
  const flaggedIdx = [];
  pending.questions.forEach((q, idx) => {
    const rep = auditQuestionMath(q, window.katex);
    totalMath += rep.mathCount;
    q.needs_review = rep.needs_review;
    q.review_issues = rep.issues;
    if (rep.needs_review) flaggedIdx.push({ idx, rep });
  });

  // Thanh trang thai Real KaTeX Audit + Hang cho ra soat
  const oldBar = byId("v49ImportReviewBar");
  if (oldBar) oldBar.remove();
  const bar = document.createElement("div");
  bar.id = "v49ImportReviewBar";
  bar.style.cssText = "display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:9px 12px;border-radius:10px;margin:8px 0;font-size:12.5px;" +
    (flaggedIdx.length ? "background:#fffbeb;border:1.5px solid #f59e0b;color:#92400e" : "background:#f0fdf4;border:1.5px solid #22c55e;color:#166534");

  if (!flaggedIdx.length) {
    filterOnlyReview = false;
    bar.innerHTML = '<div><b>✅ Real KaTeX Audit ĐẠT 100%:</b> Đã kiểm định ' + totalMath + ' công thức trên ' + pending.questions.length + ' câu — không phát hiện lỗi cú pháp hay hỏng phông.</div>';
  } else {
    const jumpChips = flaggedIdx.map(it =>
      '<button type="button" class="btn btn-outline btn-sm" data-v49-jump="' + it.idx + '" style="padding:2px 8px;font-size:11.5px;border-color:#d97706;color:#92400e;background:#fff">Câu ' + (it.idx + 1) + '</button>'
    ).join("");
    bar.innerHTML =
      '<div><b>⚠️ Hàng chờ rà soát (needs_review):</b> Phát hiện <b>' + flaggedIdx.length + '/' + pending.questions.length + ' câu</b> có lỗi công thức / hỏng phông từ file gốc (đã kiểm ' + totalMath + ' công thức).' +
      '<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:5px;align-items:center"><span style="font-size:11.5px">Mở sửa nhanh:</span>' + jumpChips + '</div></div>' +
      '<div style="display:flex;gap:6px"><button type="button" id="v49ToggleReviewOnly" class="btn btn-primary btn-sm" style="background:#d97706;border-color:#d97706">' +
        (filterOnlyReview ? 'Hiện tất cả câu' : ('Chỉ hiện ' + flaggedIdx.length + ' câu cần rà soát')) +
      '</button></div>';
  }
  wrap.prepend(bar);

  const openFixForIdx = (idx) => {
    const q = pending.questions[idx];
    if (!q) return;
    openQuickFixModal({
      title: "Câu " + (idx + 1),
      q,
      onSave: async (updated, newRep) => {
        pending.questions[idx] = { ...updated, needs_review: !newRep.ok, review_issues: newRep.issues || [] };
        wrap.dataset.v49Bound = "0";
        if (typeof host.applyPending === "function") host.applyPending(pending.questions);
        setTimeout(decorateImportPreview, 80);
      }
    });
  };

  bar.querySelectorAll("[data-v49-jump]").forEach(btn => {
    btn.onclick = () => openFixForIdx(Number(btn.dataset.v49Jump));
  });

  // Doc truc tiep cac the cau hoi con cua bankImportPreview (khong le thuoc ten class .q-card)
  const cards = Array.from(wrap.children).filter(el => el.id !== "v49ImportReviewBar");
  cards.forEach((card, idx) => {
    const q = pending.questions[idx];
    if (!q) return;
    if (filterOnlyReview && !q.needs_review) card.style.display = "none";
    else card.style.display = "";

    const oldStrip = card.querySelector(".v49-issue-strip");
    if (oldStrip) oldStrip.remove();
    if (q.needs_review) {
      const strip = document.createElement("div");
      strip.className = "v49-issue-strip";
      strip.style.cssText = "margin-top:8px;padding:8px 10px;border-radius:8px;background:#fef2f2;border:1px solid #fca5a5;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:#991b1b";
      const txt = (q.review_issues || []).slice(0, 3).map(x => '<b>[' + escapeHtml(x.fieldLabel) + ']</b> ' + escapeHtml(x.reason)).join(" • ");
      strip.innerHTML = '<div>⚠️ ' + txt + '</div><button type="button" class="btn btn-primary btn-sm" data-v49-fix="' + idx + '">🔧 Sửa nhanh công thức</button>';
      card.appendChild(strip);
      strip.querySelector("[data-v49-fix]").onclick = () => openFixForIdx(idx);
    }
  });

  if (byId("v49ToggleReviewOnly")) {
    byId("v49ToggleReviewOnly").onclick = () => {
      filterOnlyReview = !filterOnlyReview;
      wrap.dataset.v49Bound = "0";
      decorateImportPreview();
    };
  }
  hydrateSafeMath(wrap, window.katex);
}

function enhanceSavedCard(card, qid, q, basePath, reloadBank) {
  if (!card || !q) return;
  const rep = q.needs_review ? { needs_review: true, issues: q.review_issues || [] } : auditQuestionMath(q, window.katex);
  if (!rep.needs_review || card.querySelector(".v49-saved-rev")) return;

  const strip = document.createElement("div");
  strip.className = "v49-saved-rev";
  strip.style.cssText = "margin-top:7px;padding:7px 10px;border-radius:8px;background:#fffbeb;border:1px solid #f59e0b;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:#92400e";
  const reason = (rep.issues || []).slice(0, 2).map(x => '[' + escapeHtml(x.fieldLabel) + '] ' + escapeHtml(x.reason)).join(" • ") || "Cần rà soát lại công thức";
  strip.innerHTML = '<div><b>⚠️ Hàng chờ rà soát (needs_review):</b> ' + reason + '</div>' +
    '<button type="button" class="btn btn-primary btn-sm" style="background:#d97706;border-color:#d97706">🔧 Sửa nhanh &amp; Xác nhận</button>';
  card.appendChild(strip);

  strip.querySelector("button").onclick = () => {
    openQuickFixModal({
      title: "Câu trong kho (" + qid.slice(-6) + ")",
      q,
      onSave: async (updated, newRep) => {
        const patch = {
          stem_html: updated.stem_html || "",
          hdg: updated.hdg || "",
          essay_rubric: updated.essay_rubric || "",
          needs_review: !newRep.ok,
          review_issues: newRep.issues || [],
          verified_at: newRep.ok ? Date.now() : 0,
          revision: (Number(q.revision) || 1) + 1
        };
        if (Array.isArray(updated.options)) patch.options = updated.options;
        if (Array.isArray(updated.tf_statements)) patch.tf_statements = updated.tf_statements;
        try {
          const fp = await computeQuestionFingerprints({ ...q, ...patch });
          patch.stem_hash = fp.stem_hash;
          patch.content_hash = fp.content_hash;
          patch.ans_hash = fp.ans_hash;
          patch.img_hash = fp.img_hash;
        } catch {}
        await update(ref(db, basePath + "/" + qid), patch);
        if (typeof reloadBank === "function") await reloadBank();
      }
    });
  };
}

function mountObserver() {
  const wrap = byId("bankImportPreview");
  if (!wrap) return;
  const obs = new MutationObserver(() => {
    if (obsTimer) clearTimeout(obsTimer);
    obsTimer = setTimeout(() => {
      if (!byId("v49ImportReviewBar")) {
        wrap.dataset.v49Bound = "0";
        decorateImportPreview();
      }
    }, 80);
  });
  obs.observe(wrap, { childList: true });
}

window.__esV49Review = {
  openQuickFixModal,
  decorateImportPreview,
  enhanceSavedCard
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountObserver);
else mountObserver();