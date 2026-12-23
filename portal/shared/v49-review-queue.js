import { db, ref, update } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { shieldMath, unshieldMath, auditQuestionMath, sanitizeRichMathText, renderSafeRichText, hydrateSafeMath } from "./safe-math-renderer.js";

const byId = id => document.getElementById(id);
let filterOnlyReview = false;
let obsTimer = null;

function openQuickFixModal({ title, q, onSave }) {
  let m = byId("v49QuickFixModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v49QuickFixModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.68);z-index:10050;align-items:center;justify-content:center;padding:14px";
    document.body.appendChild(m);
  }
  const draft = JSON.parse(JSON.stringify(q));
  const isMc = draft.type === "mc";
  const isTf = draft.type === "tf";
  const isEssay = draft.type === "essay";

  const optInputs = isMc
    ? (draft.options || []).map((o, i) =>
        '<div style="margin-bottom:8px"><label style="font-size:12px;font-weight:700">Phương án ' + String.fromCharCode(65 + i) + '</label>' +
        '<textarea rows="2" class="v49-qf-opt" data-oi="' + i + '" style="width:100%;font-family:monospace;font-size:12.5px">' + escapeHtml(o || "") + '</textarea></div>'
      ).join("")
    : (isTf
      ? (draft.tf_statements || []).map((st, i) =>
          '<div style="margin-bottom:8px"><label style="font-size:12px;font-weight:700">Ý ' + "abcd"[i] + ')</label>' +
          '<textarea rows="2" class="v49-qf-tf" data-ti="' + i + '" style="width:100%;font-family:monospace;font-size:12.5px">' + escapeHtml((st && st.html) || "") + '</textarea></div>'
        ).join("")
      : "");

  m.style.display = "flex";
  m.innerHTML =
    '<div style="background:#fff;width:min(1040px,100%);max-height:93vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.38)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">' +
        '<div><h3 style="margin:0;color:#1e3a8a">Sửa nhanh công thức &amp; Xác nhận rà soát — ' + escapeHtml(title) + '</h3>' +
        '<div id="v49QfAuditBar" style="margin-top:4px;font-size:12.5px"></div></div>' +
        '<button type="button" id="v49QfClose" class="btn btn-outline btn-sm">Đóng</button>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start">' +
        '<div>' +
          '<div style="margin-bottom:8px"><label style="font-size:12px;font-weight:700">Đề bài (LaTeX nằm trong $...$)</label>' +
            '<textarea id="v49QfStem" rows="4" style="width:100%;font-family:monospace;font-size:12.5px">' + escapeHtml(draft.stem_html || "") + '</textarea></div>' +
          optInputs +
          '<div style="margin-bottom:8px"><label style="font-size:12px;font-weight:700">' + (isEssay ? 'Hướng dẫn chấm / Biểu điểm' : 'Hướng dẫn giải [HDG]') + '</label>' +
            '<textarea id="v49QfHdg" rows="4" style="width:100%;font-family:monospace;font-size:12.5px">' + escapeHtml((isEssay ? (draft.essay_rubric || draft.hdg) : draft.hdg) || "") + '</textarea></div>' +
        '</div>' +
        '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px">' +
          '<div style="font-weight:700;font-size:12.5px;color:#0f766e;margin-bottom:8px">Xem trước Safe-DOM KaTeX tức thì</div>' +
          '<div id="v49QfLivePreview" style="font-size:14px;line-height:1.65"></div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;padding-top:10px;border-top:1px solid #e2e8f0">' +
        '<button type="button" id="v49QfAutoClean" class="btn btn-outline btn-sm">Tự dọn khoảng trắng / \\mathbb{N}^</button>' +
        '<button type="button" id="v49QfCancel" class="btn btn-outline btn-sm">Hủy</button>' +
        '<button type="button" id="v49QfSave" class="btn btn-ok btn-sm">Lưu sửa &amp; Đánh dấu Đã kiểm (Verified)</button>' +
      '</div></div>';

  function syncDraftFromInputs() {
    draft.stem_html = byId("v49QfStem").value;
    if (isMc) {
      m.querySelectorAll(".v49-qf-opt").forEach(ta => { draft.options[Number(ta.dataset.oi)] = ta.value; });
    } else if (isTf) {
      m.querySelectorAll(".v49-qf-tf").forEach(ta => { draft.tf_statements[Number(ta.dataset.ti)].html = ta.value; });
    }
    if (isEssay) {
      const val = byId("v49QfHdg").value;
      draft.essay_rubric = val;
      draft.hdg = val;
    } else {
      draft.hdg = byId("v49QfHdg").value;
    }
  }

  function formatPreviewHtml(rawText, formatSubs = true) {
    const sh = shieldMath(sanitizeRichMathText(rawText || ""));
    let txt = sh.text.replace(/\r\n?/g, "\n");
    txt = txt.replace(/<br\s*\/?>\s*\n/gi, "<br/>").replace(/\n\s*<br\s*\/?>/gi, "<br/>").replace(/\n/g, "<br/>");
    if (formatSubs) {
      txt = txt.replace(/(^|<br\s*\/?>|\s+)([a-d])\)\.?\s*(\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\])?/gi, (m, pre, ltr, lvTag) => {
        const br = pre && pre.includes("<br") ? pre : (pre === "" ? "" : "<br/>");
        const lvBadge = lvTag ? ' <span class="badge" style="background:#e0f2fe;color:#0369a1;font-size:11px;padding:1px 6px">' + lvTag + '</span>' : "";
        return br + '<b style="color:#1e3a8a">' + ltr.toLowerCase() + ')</b>' + lvBadge + " ";
      });
      txt = txt.replace(/^(?:<br\s*\/?>\s*)+/i, "");
    }
    return unshieldMath(txt, sh.tokens);
  }

  function refreshLivePreview() {
    syncDraftFromInputs();
    const rep = auditQuestionMath(draft, window.katex);
    const ab = byId("v49QfAuditBar");
    if (rep.ok) {
      ab.innerHTML = '<span class="badge" style="background:#dcfce7;color:#166534">✅ ĐẠT 100% — ' + rep.mathCount + ' công thức hợp lệ</span>';
    } else {
      ab.innerHTML = '<span class="badge badge-danger">⚠️ Còn ' + rep.issues.length + ' lỗi cần sửa:</span> ' +
        rep.issues.map(x => {
          const smp = x.sample ? ' <code style="background:#fee2e2;padding:1px 5px;border-radius:4px;color:#7f1d1d">' + escapeHtml(String(x.sample).slice(0, 60)) + '</code>' : "";
          return '<span style="color:#b91c1c">[' + escapeHtml(x.fieldLabel) + '] ' + escapeHtml(x.reason) + smp + '</span>';
        }).join(" • ");
    }
    const pv = byId("v49QfLivePreview");
    let combined = '<div><b>Đề bài:</b><br/>' + formatPreviewHtml(draft.stem_html || "", true) + '</div>';
    if (isMc) {
      combined += '<div style="margin-top:8px">' + (draft.options || []).map((o, i) => '<div><b>' + String.fromCharCode(65 + i) + '.</b> ' + formatPreviewHtml(o || "", false) + '</div>').join("") + '</div>';
    } else if (isTf) {
      combined += '<div style="margin-top:8px">' + (draft.tf_statements || []).map((st, i) => '<div><b>' + "abcd"[i] + ')</b> ' + formatPreviewHtml((st && st.html) || "", false) + '</div>').join("") + '</div>';
    }
    const sol = isEssay ? (draft.essay_rubric || draft.hdg) : draft.hdg;
    if (sol) combined += '<div style="margin-top:10px;padding-top:8px;border-top:1px dashed #cbd5e1"><b>Lời giải / Biểu điểm:</b><br/>' + formatPreviewHtml(sol, true) + '</div>';
    renderSafeRichText(pv, combined, window.katex);
  }

  m.querySelectorAll("textarea").forEach(ta => { ta.oninput = refreshLivePreview; });
  byId("v49QfClose").onclick = () => { m.style.display = "none"; };
  byId("v49QfCancel").onclick = () => { m.style.display = "none"; };
  byId("v49QfAutoClean").onclick = () => {
    byId("v49QfStem").value = sanitizeRichMathText(byId("v49QfStem").value);
    m.querySelectorAll(".v49-qf-opt, .v49-qf-tf").forEach(ta => { ta.value = sanitizeRichMathText(ta.value); });
    byId("v49QfHdg").value = sanitizeRichMathText(byId("v49QfHdg").value);
    refreshLivePreview();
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
  refreshLivePreview();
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