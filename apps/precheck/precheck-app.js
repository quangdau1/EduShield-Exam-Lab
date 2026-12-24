import { DEFAULT_RULE_PACK,
  DEFAULT_KATEX_VERSION,
  buildEspkg,
  verifyEspkg,
  lintQuestionWithPack,
  compileRichHtml,
  normalizeSourceText,
  hydrateAssetsInHtml, getEffectiveRulePack } from "./core/schema-v2.js";
import { parseDocxFile, parseRawText } from "./vendor/docx-parser.js";
import { computeQuestionFingerprints } from "./vendor/qbank-dedup.js";
import { buildPrintableExamHtml, buildWordDocHtml } from "./core/espkg-exporter.js";

const byId = id => document.getElementById(id);
const esc = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ===== TRANG THAI UNG DUNG =====
const state = {
  baseRulePack: DEFAULT_RULE_PACK,
  subjectCode: "TOAN",
  rulePack: DEFAULT_RULE_PACK,
  fileName: "",
  questions: [],
  compiledPkg: null,
  filter: "ALL",
  dupReport: { clusters: [], byIndex: new Map(), dupCount: 0, conflictCount: 0 },
  embedMode: new URLSearchParams(location.search).get("mode") === "embed",
  embedPort: null,
  embedContext: null
};

// ===== INDEXEDDB LUU NHAP TU DONG =====
const IDB_NAME = "EduShieldPrecheckV2";
const IDB_STORE = "drafts";

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return resolve(null);
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function saveDraftToIdb() {
  try {
    const db = await openDraftDb();
    if (!db) return;
    await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({
        fileName: state.fileName,
        questions: state.questions,
        savedAt: Date.now()
      }, "latest");
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  } catch {}
}

async function loadDraftFromIdb() {
  try {
    const db = await openDraftDb();
    if (!db) return null;
    return await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get("latest");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function clearDraftInIdb() {
  try {
    const db = await openDraftDb();
    if (!db) return;
    await new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete("latest");
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  } catch {}
}

function showMsg(text, kind = "info") {
  const box = byId("statusMsg");
  if (!box) return;
  if (!text) { box.style.display = "none"; return; }
  const styles = {
    info: "background:#eff6ff;border:1px solid #93c5fd;color:#1e40af",
    ok: "background:#f0fdf4;border:1px solid #86efac;color:#166534",
    warn: "background:#fffbeb;border:1px solid #fcd34d;color:#92400e",
    err: "background:#fef2f2;border:1px solid #fca5a5;color:#991b1b"
  };
  box.style.cssText = "display:block;padding:9px 12px;border-radius:9px;margin-bottom:12px;font-size:13px;font-weight:600;" + (styles[kind] || styles.info);
  box.textContent = text;
}

async function waitForKatex(maxMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    if (window.katex && typeof window.katex.renderToString === "function") return window.katex;
    await new Promise(r => setTimeout(r, 50));
  }
  return window.katex || null;
}

async function loadRulePack() {
  try {
    const custom = localStorage.getItem("es_precheck_custom_rulepack");
    if (custom) {
      state.baseRulePack = JSON.parse(custom);
      state.rulePack = getEffectiveRulePack(state.baseRulePack, state.subjectCode);
      byId("rulePackBadge").textContent = "Rule Pack v" + (state.rulePack.rule_pack_version || "custom") + " (Tùy chỉnh)";
      return;
    }
    const resp = await fetch("./core/rule-packs.json", { cache: "no-cache" });
    if (resp.ok) {
      state.baseRulePack = await resp.json();
      state.rulePack = getEffectiveRulePack(state.baseRulePack, state.subjectCode);
      byId("rulePackBadge").textContent = "Rule Pack v" + (state.rulePack.rule_pack_version || "3.0.0") + " • " + state.subjectCode;
    }
  } catch {}
}


function jaccardSet(a, b) {
  if (!a || !b || !a.size || !b.size) return 0;
  let inter = 0;
  const sm = a.size <= b.size ? a : b;
  const bg = a.size <= b.size ? b : a;
  for (const w of sm) if (bg.has(w)) inter++;
  const uni = a.size + b.size - inter;
  return uni ? inter / uni : 0;
}

async function scanBatchDuplicates(questions) {
  const fps = [];
  for (let i = 0; i < questions.length; i++) {
    fps.push({ idx: i, q: questions[i], fp: await computeQuestionFingerprints(questions[i]) });
  }
  const byIndex = new Map();
  const clusters = [];
  const usedInExact = new Set();

  // 1. Gom nhom trung stem_hash (trung 100% hoac trung de lech dap an)
  const stemGroups = new Map();
  for (const rec of fps) {
    const k = rec.fp.stem_hash;
    if (!stemGroups.has(k)) stemGroups.set(k, []);
    stemGroups.get(k).push(rec);
  }
  for (const [, grp] of stemGroups.entries()) {
    if (grp.length < 2) continue;
    const ansSet = new Set(grp.map(x => x.fp.ans_hash).filter(Boolean));
    const conflict = ansSet.size > 1;
    const kind = conflict ? "ans_conflict" : "exact_dup";
    clusters.push({ kind, score: 1, items: grp });
    const indices = grp.map(x => x.idx);
    for (const rec of grp) {
      usedInExact.add(rec.idx);
      const others = indices.filter(i => i !== rec.idx).map(i => "Câu " + (i + 1)).join(", ");
      byIndex.set(rec.idx, {
        kind,
        others,
        label: conflict ? ("⚠️ Trùng đề LỆCH ĐÁP ÁN với " + others) : ("🔁 Trùng 100% với " + others)
      });
    }
  }

  // 2. Quet gan giong (>= 90% Jaccard, cung loai & cung so lieu) cho cac cau con lai
  for (let i = 0; i < fps.length; i++) {
    if (usedInExact.has(i)) continue;
    for (let j = i + 1; j < fps.length; j++) {
      if (usedInExact.has(j)) continue;
      if ((fps[i].q.type || "mc") !== (fps[j].q.type || "mc")) continue;
      if (fps[i].fp.img_hash !== fps[j].fp.img_hash) continue;
      const sim = jaccardSet(fps[i].fp._tokens, fps[j].fp._tokens);
      if (sim >= 0.90 && fps[i].fp._nums === fps[j].fp._nums) {
        const pct = Math.round(sim * 100);
        clusters.push({ kind: "near_dup", score: sim, items: [fps[i], fps[j]] });
        if (!byIndex.has(i)) byIndex.set(i, { kind: "near_dup", others: "Câu " + (j + 1), label: "🟠 Nghi trùng " + pct + "% với Câu " + (j + 1) });
        if (!byIndex.has(j)) byIndex.set(j, { kind: "near_dup", others: "Câu " + (i + 1), label: "🟠 Nghi trùng " + pct + "% với Câu " + (i + 1) });
      }
    }
  }

  const conflictCount = clusters.filter(c => c.kind === "ans_conflict").length;
  return { clusters, byIndex, dupCount: byIndex.size, conflictCount };
}

function openDupModal() {
  const modal = byId("dupModal");
  const dr = state.dupReport || { clusters: [], dupCount: 0 };
  modal.style.display = "flex";
  if (!dr.clusters.length) {
    modal.innerHTML =
      '<div class="modal-box" style="width:min(640px,100%)">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0;color:#15803d">🔍 Kết quả quét câu trùng trong bộ đề</h3><button type="button" id="dmClose" class="btn btn-out btn-sm">Đóng</button></div>' +
        '<div style="padding:14px;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;color:#166534;font-weight:600">✅ Không phát hiện câu trùng lặp hay lệch đáp án nào trong ' + state.questions.length + ' câu hiện tại!</div>' +
      '</div>';
    byId("dmClose").onclick = () => { modal.style.display = "none"; };
    return;
  }

  const rows = dr.clusters.map((cl, ci) => {
    const badge = cl.kind === "ans_conflict"
      ? '<span class="pill pill-err">⚠️ TRÙNG ĐỀ NHƯNG LỆCH ĐÁP ÁN</span>'
      : (cl.kind === "exact_dup" ? '<span class="pill pill-warn">🔁 Trùng 100% nội dung</span>' : '<span class="pill pill-warn">🟠 Nghi trùng ' + Math.round(cl.score * 100) + '%</span>');
    const itemsHtml = cl.items.map((it, k) => {
      const plain = String(it.q.stem_html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
      return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 9px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-top:6px;font-size:12.5px">' +
        '<div><b>Câu ' + (it.idx + 1) + '</b> ' + (k === 0 ? '<span class="pill pill-ok">Gợi ý giữ</span> ' : '') + esc(plain) + '</div>' +
        '<div style="display:flex;gap:5px;flex-shrink:0">' +
          '<button type="button" class="btn btn-pri btn-sm" data-dm-edit="' + it.idx + '">Sửa</button>' +
          '<button type="button" class="btn btn-out btn-sm" style="color:#b91c1c;border-color:#fca5a5" data-dm-del="' + it.idx + '">Xóa câu này</button>' +
        '</div>' +
      '</div>';
    }).join("");
    return '<div style="border:1.5px solid ' + (cl.kind === "ans_conflict" ? "#ef4444" : "#f59e0b") + ';border-radius:10px;padding:10px 12px;margin-bottom:10px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center"><b>Nhóm trùng #' + (ci + 1) + ' (' + cl.items.length + ' câu)</b>' + badge + '</div>' +
      itemsHtml +
    '</div>';
  }).join("");

  modal.innerHTML =
    '<div class="modal-box" style="width:min(860px,100%)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:10px">' +
        '<h3 style="margin:0;color:#b45309">🔍 Phát hiện ' + dr.clusters.length + ' nhóm câu trùng (' + dr.dupCount + ' câu liên quan)</h3>' +
        '<button type="button" id="dmClose" class="btn btn-out btn-sm">Đóng</button>' +
      '</div>' +
      rows +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid #e2e8f0">' +
        '<button type="button" id="dmAutoKeepFirst" class="btn btn-warn btn-sm">🧹 Xóa tự động các bản trùng 100% dư thừa (giữ bản đầu, KHÔNG xóa nhóm lệch đáp án)</button>' +
        '<button type="button" id="dmClose2" class="btn btn-out btn-sm">Đóng</button>' +
      '</div>' +
    '</div>';

  const close = () => { modal.style.display = "none"; };
  byId("dmClose").onclick = close;
  byId("dmClose2").onclick = close;
  modal.querySelectorAll("[data-dm-edit]").forEach(b => {
    b.onclick = () => { close(); openTwoColEditor(Number(b.dataset.dmEdit)); };
  });
  modal.querySelectorAll("[data-dm-del]").forEach(b => {
    b.onclick = async () => {
      const idx = Number(b.dataset.dmDel);
      state.questions.splice(idx, 1);
      await rebuildAndRender(true);
      openDupModal();
    };
  });
  byId("dmAutoKeepFirst").onclick = async () => {
    const toRemove = new Set();
    for (const cl of dr.clusters) {
      if (cl.kind !== "exact_dup") continue;
      cl.items.slice(1).forEach(it => toRemove.add(it.idx));
    }
    if (!toRemove.size) return alert("Không có bản trùng 100% an toàn để xóa tự động (các nhóm lệch đáp án cần giáo viên tự kiểm tra).");
    if (!confirm("Xóa " + toRemove.size + " câu trùng 100% dư thừa (giữ lại 1 bản gốc cho mỗi nhóm)?")) return;
    state.questions = state.questions.filter((_, i) => !toRemove.has(i));
    await rebuildAndRender(true);
    openDupModal();
  };
}

// ===== BIEN DICH TOAN BO DANH SACH SANG CANONICAL IR =====
async function rebuildAndRender(persist = true) {
  const katexObj = await waitForKatex();
  if (!state.questions.length) {
    state.compiledPkg = null;
    byId("summaryCard").style.display = "none";
    byId("questionList").innerHTML = "";
    byId("btnExportPkg").disabled = true;
    if (byId("btnExportDoc")) byId("btnExportDoc").disabled = true;
    byId("btnSendEmbed").disabled = true;
    return;
  }

  state.compiledPkg = await buildEspkg({
    questions: state.questions,
    fileName: state.fileName || "De_TienKiem.docx",
    rulePack: state.rulePack,
    katexObj,
    katexVersion: DEFAULT_KATEX_VERSION,
    meta: { source_app: "edushield-precheck-v2", embed_context: state.embedContext || null }
  });

  state.dupReport = await scanBatchDuplicates(state.questions);
  if (persist) await saveDraftToIdb();
  renderSummaryAndList();
}

function renderSummaryAndList() {
  const pkg = state.compiledPkg;
  if (!pkg) return;
  const s = pkg.audit_summary;
  byId("summaryCard").style.display = "block";
  byId("btnExportPkg").disabled = false;
  if (byId("btnExportDoc")) byId("btnExportDoc").disabled = false;
  byId("btnSendEmbed").disabled = false;

  const badgeStatus = s.audit_passed
    ? '<span class="pill pill-ok">✅ ĐẠT CHUẨN 100% — SẴN SÀNG XUẤT</span>'
    : '<span class="pill pill-warn">⚠️ CÒN ' + s.failed_count + ' CÂU CẦN RÀ SOÁT</span>';

  byId("statsBar").innerHTML =
    badgeStatus +
    '<div class="stat-box">Tổng câu: <b>' + s.total + '</b></div>' +
    '<div class="stat-box">Đạt chuẩn: <b style="color:#15803d">' + s.passed_count + '</b></div>' +
    '<div class="stat-box">Cần rà soát: <b style="color:' + (s.failed_count ? "#b91c1c" : "#15803d") + '">' + s.failed_count + '</b></div>' +
    '<div class="stat-box">Công thức đã biên dịch: <b>' + s.math_count + '</b></div>' +
    '<div class="stat-box">Ảnh CAS: <b>' + s.asset_count + '</b></div>' +
    '<div class="stat-box">Câu trùng: <b style="color:' + (state.dupReport && state.dupReport.dupCount ? "#b45309" : "#15803d") + '">' + (state.dupReport ? state.dupReport.dupCount : 0) + '</b></div>';

  const listEl = byId("questionList");
  const assets = pkg.assets || {};
  const htmlParts = [];

  pkg.items.forEach((item, idx) => {
    const src = item.source;
    const cmp = item.compiled;
    const aud = item.audit;

    if (state.filter === "REVIEW" && !aud.needs_review) return;
    const dupInfo = state.dupReport && state.dupReport.byIndex ? state.dupReport.byIndex.get(idx) : null;
    if (state.filter === "DUP" && !dupInfo) return;
    if (["mc", "tf", "essay", "short"].includes(state.filter) && src.type !== state.filter) return;

    const typeLabel = src.type === "mc" ? "Trắc nghiệm" : (src.type === "tf" ? "Đúng/Sai" : (src.type === "essay" ? "Tự luận" : "Điền ngắn"));
    const stemHtml = hydrateAssetsInHtml(cmp.stem_html, assets);

    let bodyExtra = "";
    if (src.type === "mc") {
      bodyExtra = '<div class="q-opts">' + (cmp.options || []).map((o, oi) =>
        '<div class="opt-row' + (oi === src.correct_index ? " ans" : "") + '"><b>' + String.fromCharCode(65 + oi) + '.</b> ' + hydrateAssetsInHtml(o, assets) + '</div>'
      ).join("") + '</div>';
    } else if (src.type === "tf") {
      bodyExtra = '<div style="margin-top:8px;display:grid;gap:6px">' + (cmp.tf_statements || []).map((st, ti) =>
        '<div class="opt-row' + (src.tf_answers[ti] ? " ans" : "") + '"><b>' + esc(st.key || "abcd"[ti]) + ')</b> ' +
        (st.sub_level ? '<span class="es-lv-sub">[' + esc(st.sub_level) + ']</span> ' : "") +
        hydrateAssetsInHtml(st.html, assets) + ' <b style="float:right">' + (src.tf_answers[ti] ? "ĐÚNG" : "SAI") + '</b></div>'
      ).join("") + '</div>';
    } else if (src.type === "short") {
      bodyExtra = '<div style="margin-top:8px"><span class="pill pill-ok">Đáp án điền ngắn: ' + esc(src.short_answer || "(trống)") + '</span></div>';
    }

    const solHtml = hydrateAssetsInHtml(src.type === "essay" ? (cmp.essay_rubric || cmp.hdg) : cmp.hdg, assets);
    const hdgBlock = solHtml
      ? '<div class="hdg-box"><b>' + (src.type === "essay" ? "[Tự luận] Hướng dẫn chấm / Biểu điểm:" : "Hướng dẫn giải [HDG]:") + '</b><br/>' + solHtml + '</div>'
      : "";

    const issueBlock = (aud.issues && aud.issues.length)
      ? '<div class="issue-box">' + aud.issues.map(is =>
          '<div>' + (is.severity === "error" ? "❌" : "⚠️") + ' <b>[' + esc(is.fieldLabel) + ']</b> ' + esc(is.reason) + '</div>'
        ).join("") + '</div>'
      : "";

    htmlParts.push(
      '<article class="q-card' + (aud.needs_review ? " bad" : "") + '" data-qidx="' + idx + '">' +
        '<div class="q-head">' +
          '<div class="q-meta">' +
            '<b>Câu ' + (idx + 1) + '</b>' +
            '<span class="badge badge-type">' + typeLabel + '</span>' +
            '<span class="badge badge-lv">[' + esc(src.level) + ']</span>' +
            (aud.ok ? '<span class="pill pill-ok">✅ Đạt chuẩn (' + aud.math_count + ' CT)</span>' : '<span class="pill pill-err">⚠️ Cần rà soát</span>') +
            (dupInfo ? '<span class="pill ' + (dupInfo.kind === "ans_conflict" ? "pill-err" : "pill-warn") + '">' + esc(dupInfo.label) + '</span>' : '') +
          '</div>' +
          '<div style="display:flex;gap:6px">' +
            '<button type="button" class="btn btn-pri btn-sm" data-edit-idx="' + idx + '">✏️ Sửa 2 cột</button>' +
            '<button type="button" class="btn btn-out btn-sm" data-del-idx="' + idx + '">Xóa</button>' +
          '</div>' +
        '</div>' +
        '<div class="q-stem">' + stemHtml + '</div>' +
        bodyExtra + hdgBlock + issueBlock +
      '</article>'
    );
  });

  listEl.innerHTML = htmlParts.length ? htmlParts.join("") : '<div class="card" style="text-align:center;color:#64748b">Không có câu hỏi nào khớp bộ lọc đang chọn.</div>';

  listEl.querySelectorAll("[data-edit-idx]").forEach(btn => {
    btn.onclick = () => openTwoColEditor(Number(btn.dataset.editIdx));
  });
  listEl.querySelectorAll("[data-del-idx]").forEach(btn => {
    btn.onclick = async () => {
      const i = Number(btn.dataset.delIdx);
      if (!confirm("Xóa Câu " + (i + 1) + " khỏi phiên tiền kiểm?")) return;
      state.questions.splice(i, 1);
      await rebuildAndRender(true);
    };
  });
}

// ===== HOP SUA 2 COT (GOC <-> BIEN DICH KATEX TUC THI) =====
function scrollTextareaToOffset(ta, offset) {
  if (!ta) return;
  const pos = Math.max(0, Number(offset) || 0);
  const linesBefore = ta.value.slice(0, pos).split("\n").length - 1;
  const totalLines = Math.max(1, ta.value.split("\n").length);
  const ratio = Math.max(0, (linesBefore - 2) / totalLines);
  ta.scrollTop = Math.round(ratio * ta.scrollHeight);
}

function openTwoColEditor(idx) {
  const q = JSON.parse(JSON.stringify(state.questions[idx]));
  const modal = byId("editModal");
  const isMc = q.type === "mc";
  const isTf = q.type === "tf";
  const isEssay = q.type === "essay";
  const isShort = q.type === "short";
  let lastIssues = [];
  let activeField = "stem_html";

  const extraFields = isMc
    ? (q.options || []).map((o, oi) =>
        '<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700"><input type="radio" name="edMcAns" value="' + oi + '"' + (oi === q.correct_index ? " checked" : "") + ' /> Phương án ' + String.fromCharCode(65 + oi) + ' (đáp án đúng)</label><span data-ed-badge="options.' + oi + '"></span></div>' +
        '<textarea rows="2" spellcheck="false" class="ed-opt" data-field="options.' + oi + '" data-oi="' + oi + '" style="font-family:monospace;font-size:12.5px">' + esc(o || "") + '</textarea></div>'
      ).join("")
    : (isTf
      ? (q.tf_statements || []).map((st, ti) =>
          '<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700"><input type="checkbox" class="ed-tf-ans" data-ti="' + ti + '"' + (q.tf_answers && q.tf_answers[ti] ? " checked" : "") + ' /> Ý ' + esc(st.key || "abcd"[ti]) + ') (tích nếu ĐÚNG)</label><span data-ed-badge="tf.' + ti + '"></span></div>' +
          '<textarea rows="2" spellcheck="false" class="ed-tf-txt" data-field="tf.' + ti + '" data-ti="' + ti + '" style="font-family:monospace;font-size:12.5px">' + esc((st && st.html) || "") + '</textarea></div>'
        ).join("")
      : (isShort
        ? '<div style="margin-bottom:8px"><label style="font-size:12px;font-weight:700">Đáp án điền ngắn (ngăn cách nhiều giá trị bằng |)</label><input type="text" spellcheck="false" data-field="short_answer" id="edShortAns" value="' + esc(q.short_answer || "") + '" /></div>'
        : ""));

  modal.style.display = "flex";
  modal.innerHTML =
    '<div class="modal-box" style="width:min(1140px,calc(100vw - 24px));max-width:100%;height:min(92vh,880px);max-height:94vh;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box">' +
      '<div style="flex-shrink:0;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:10px">' +
        '<div style="min-width:0;flex:1"><h3 style="margin:0;color:#1e3a8a">Sửa 2 cột &amp; Kiểm định KaTeX tức thì — Câu ' + (idx + 1) + '</h3>' +
        '<div id="edAuditBar" style="margin-top:6px;font-size:12px;display:flex;flex-wrap:wrap;gap:6px;align-items:center"></div></div>' +
        '<button type="button" id="edClose" class="btn btn-out btn-sm" style="flex-shrink:0;white-space:nowrap">Đóng</button>' +
      '</div>' +
      '<div style="flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px">' +
        '<div id="edLeftPane" style="min-height:0;overflow-y:auto;padding-right:6px">' +
          '<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700">Đề bài (LaTeX nằm trong $...$)</label><span data-ed-badge="stem_html"></span></div>' +
            '<textarea id="edStem" rows="5" spellcheck="false" data-field="stem_html" style="font-family:monospace;font-size:12.5px">' + esc(q.stem_html || "") + '</textarea></div>' +
          extraFields +
          '<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label style="font-size:12px;font-weight:700">' + (isEssay ? "Hướng dẫn chấm / Biểu điểm" : "Hướng dẫn giải [HDG]") + '</label><span data-ed-badge="hdg"></span></div>' +
            '<textarea id="edHdg" rows="9" spellcheck="false" data-field="hdg" style="font-family:monospace;font-size:12.5px">' + esc((isEssay ? (q.essay_rubric || q.hdg) : q.hdg) || "") + '</textarea></div>' +
        '</div>' +
        '<div id="edRightPane" style="min-height:0;overflow-y:auto;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px">' +
          '<div style="font-weight:700;font-size:12.5px;color:#0f766e;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center"><span>Bản biên dịch KaTeX tĩnh • <span id="edSyncBadge" style="background:#dbeafe;color:#1e40af;padding:2px 7px;border-radius:99px;font-size:11px">Đang bám: Đề bài</span></span><span style="font-size:11px;color:#64748b">Khung đỏ = lỗi cần sửa</span></div>' +
          '<div id="edLiveCompiled" style="font-size:14px;line-height:1.65"></div>' +
        '</div>' +
      '</div>' +
      '<div style="flex-shrink:0;display:flex;justify-content:flex-end;gap:8px;margin-top:10px;padding-top:9px;border-top:1px solid #e2e8f0">' +
        '<button type="button" id="edAcceptSem" class="btn btn-out btn-sm" style="display:none;border-color:#16a34a;color:#166534;background:#f0fdf4">✓ Xác nhận câu này đúng</button>' +
        '<button type="button" id="edAutoClean" class="btn btn-out btn-sm">✨ Tự dọn theo Rule Pack</button>' +
        '<button type="button" id="edCancel" class="btn btn-out btn-sm">Hủy</button>' +
        '<button type="button" id="edSave" class="btn btn-ok btn-sm">Lưu &amp; Biên dịch lại</button>' +
      '</div>' +
    '</div>';

  const normFieldKey = f => (f === "essay_rubric" ? "hdg" : String(f || "stem_html"));

  function pullDraft() {
    q.stem_html = byId("edStem").value;
    if (isMc) {
      modal.querySelectorAll(".ed-opt").forEach(ta => { q.options[Number(ta.dataset.oi)] = ta.value; });
      const checked = modal.querySelector('input[name="edMcAns"]:checked');
      if (checked) q.correct_index = Number(checked.value);
    } else if (isTf) {
      modal.querySelectorAll(".ed-tf-txt").forEach(ta => { q.tf_statements[Number(ta.dataset.ti)].html = ta.value; });
      q.tf_answers = Array.from(modal.querySelectorAll(".ed-tf-ans")).map(cb => cb.checked);
    } else if (isShort && byId("edShortAns")) {
      q.short_answer = byId("edShortAns").value.trim();
    }
    if (isEssay) {
      q.essay_rubric = byId("edHdg").value;
      q.hdg = byId("edHdg").value;
    } else {
      q.hdg = byId("edHdg").value;
    }
  }

  function highlightActivePreview(fk, doScroll = true) {
    activeField = normFieldKey(fk);
    const b = byId("edSyncBadge");
    if (b) {
      const lbl = activeField === "stem_html" ? "Đề bài" : (activeField === "hdg" ? (isEssay ? "Biểu điểm" : "[HDG]") : (activeField.startsWith("options.") ? "Phương án " + String.fromCharCode(65 + Number(activeField.split(".")[1] || 0)) : (activeField.startsWith("tf.") ? "Ý " + "abcd"[Number(activeField.split(".")[1] || 0)] + ")" : activeField)));
      b.textContent = "Đang bám: " + lbl;
    }
    const pv = byId("edLiveCompiled");
    const pane = byId("edRightPane");
    if (!pv) return;
    pv.querySelectorAll("[data-pv-field]").forEach(el => {
      const hit = el.dataset.pvField === activeField;
      el.style.borderLeft = hit ? "4px solid #2563eb" : "4px solid transparent";
      el.style.boxShadow = hit ? "inset 0 0 0 1.5px #3b82f6" : "";
      el.style.background = hit ? "#eff6ff" : "";
      if (hit && doScroll) {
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

  function compileWithErrHighlight(raw, fieldIssues, opts) {
    let html = compileRichHtml(raw, window.katex, state.rulePack, opts).html;
    if (fieldIssues && fieldIssues.length) {
      html = html.replace(/class="es-math-err"/g, 'class="es-math-err es-err-mark"');
      for (const is of fieldIssues) {
        if (is.code === "FONT_CORRUPT_QMARK" && is.sample) {
          html = '<div class="es-err-mark" style="margin-bottom:5px;padding:3px 7px;background:#fee2e2;border:1.5px solid #ef4444;color:#991b1b;border-radius:5px;font-size:12px;font-weight:700">⚠️ Hỏng phông: <code>' + esc(is.sample) + '</code></div>' + html;
        } else if (is.code === "ODD_DOLLAR" || is.code === "LEAKED_LATEX" || (is.code && is.code.startsWith("EVAP_"))) {
          const sampleBadge = is.sample ? (' <code>' + esc(is.sample) + '</code>') : '';
          html = '<div class="es-err-mark" style="margin-bottom:5px;padding:3px 7px;background:#fef2f2;border:1.5px solid #ef4444;color:#991b1b;border-radius:5px;font-size:12px;font-weight:700">⚠️ ' + esc(is.reason) + sampleBadge + '</div>' + html;
        }
      }
    }
    return html;
  }

  function jumpToIssue(iIdx) {
    const is = lastIssues[iIdx];
    if (!is) return;
    const fk = normFieldKey(is.field);
    const el = modal.querySelector('[data-field="' + fk + '"]');
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus();
      const val = String(el.value || "");
      let sPos = (typeof is.start === "number" && is.start >= 0 && is.start < val.length) ? is.start : -1;
      let ePos = (typeof is.end === "number" && is.end > sPos && is.end <= val.length) ? is.end : -1;
      if (sPos < 0 && is.needle) {
        const hit = val.indexOf(is.needle);
        if (hit >= 0) { sPos = hit; ePos = hit + is.needle.length; }
      }
      if (sPos >= 0 && typeof el.setSelectionRange === "function") {
        el.setSelectionRange(sPos, ePos > sPos ? ePos : Math.min(val.length, sPos + 12));
        scrollTextareaToOffset(el, sPos);
      }
    }
    highlightActivePreview(fk, true);
  }

  function refreshLive(doScrollSync = false) {
    pullDraft();
    const aud = lintQuestionWithPack(q, window.katex, state.rulePack);
    lastIssues = aud.issues || [];
    const byField = new Map();
    lastIssues.forEach(is => {
      const k = normFieldKey(is.field);
      if (!byField.has(k)) byField.set(k, []);
      byField.get(k).push(is);
    });
    modal.querySelectorAll("[data-field]").forEach(el => {
      const k = el.dataset.field;
      const cnt = (byField.get(k) || []).length;
      el.style.borderColor = cnt ? "#ef4444" : "#cbd5e1";
      el.style.background = cnt ? "#fffbfb" : "#fff";
      const bd = modal.querySelector('[data-ed-badge="' + k + '"]');
      if (bd) bd.innerHTML = cnt ? ('<span class="pill pill-err">' + cnt + ' lỗi</span>') : '<span style="font-size:11px;color:#15803d">✓</span>';
    });

    const ab = byId("edAuditBar");
    if (aud.ok) {
      ab.innerHTML = '<span class="pill pill-ok">✅ ĐẠT CHUẨN 100% — ' + aud.mathCount + ' công thức biên dịch sạch</span>';
    } else {
      ab.innerHTML = '<span class="pill pill-err">⚠️ Còn ' + aud.errorCount + ' lỗi (bấm để nhảy tới):</span>' +
        lastIssues.map((x, iIdx) =>
          '<button type="button" class="btn btn-out btn-sm ed-jump-err" data-err-idx="' + iIdx + '" style="padding:2px 8px;font-size:11.5px;border-color:#ef4444;color:#991b1b;background:#fef2f2">🎯 [' + esc(x.fieldLabel) + '] ' + esc(x.reason.slice(0, 44)) + (x.sample ? ' <code>' + esc(String(x.sample).slice(0, 32)) + '</code>' : '') + '</button>'
        ).join("");
      ab.querySelectorAll(".ed-jump-err").forEach(btn => {
        btn.onclick = () => jumpToIssue(Number(btn.dataset.errIdx));
      });
    }

    const accBtn = byId("edAcceptSem");
    if (accBtn) {
      const onlyEvap = !aud.ok && lastIssues.length > 0 && lastIssues.every(x => x.code && x.code.startsWith("EVAP_"));
      accBtn.style.display = onlyEvap ? "inline-flex" : "none";
    }
    const assets = (state.compiledPkg && state.compiledPkg.assets) || {};
    let html = '<div data-pv-field="stem_html" style="padding:6px 8px;border-radius:8px"><b>Đề bài:</b><br/>' +
      hydrateAssetsInHtml(compileWithErrHighlight(q.stem_html, byField.get("stem_html"), { formatSubItems: true }), assets) + '</div>';
    if (isMc) {
      html += '<div style="margin-top:6px">' + (q.options || []).map((o, oi) =>
        '<div data-pv-field="options.' + oi + '" class="opt-row' + (oi === q.correct_index ? " ans" : "") + '" style="margin-bottom:4px"><b>' + String.fromCharCode(65 + oi) + '.</b> ' +
        hydrateAssetsInHtml(compileWithErrHighlight(o, byField.get("options." + oi), { formatSubItems: false }), assets) + '</div>'
      ).join("") + '</div>';
    } else if (isTf) {
      html += '<div style="margin-top:6px">' + (q.tf_statements || []).map((st, ti) =>
        '<div data-pv-field="tf.' + ti + '" class="opt-row' + (q.tf_answers && q.tf_answers[ti] ? " ans" : "") + '" style="margin-bottom:4px"><b>' + esc(st.key || "abcd"[ti]) + ')</b> ' +
        hydrateAssetsInHtml(compileWithErrHighlight(st.html, byField.get("tf." + ti), { formatSubItems: false }), assets) + '</div>'
      ).join("") + '</div>';
    } else if (isShort) {
      html += '<div data-pv-field="short_answer" style="padding:6px 8px;border-radius:8px;margin-top:6px"><b>Đáp án điền ngắn:</b> <code>' + esc(q.short_answer || "(trống)") + '</code></div>';
    }
    const sol = isEssay ? (q.essay_rubric || q.hdg) : q.hdg;
    if (sol) {
      html += '<div data-pv-field="hdg" class="hdg-box"><b>Lời giải / Biểu điểm:</b><br/>' +
        hydrateAssetsInHtml(compileWithErrHighlight(sol, byField.get("hdg"), { formatSubItems: true }), assets) + '</div>';
    }
    byId("edLiveCompiled").innerHTML = html;
    highlightActivePreview(activeField, doScrollSync);
  }

  modal.querySelectorAll("textarea, input").forEach(el => {
    el.oninput = () => refreshLive(false);
    el.onchange = () => refreshLive(false);
    if (el.dataset && el.dataset.field) {
      el.onfocus = () => highlightActivePreview(el.dataset.field, true);
      el.onclick = () => highlightActivePreview(el.dataset.field, true);
    }
  });
  if (byId("edAcceptSem")) {
    byId("edAcceptSem").onclick = () => {
      q.ignore_semantic_warnings = true;
      refreshLive(false);
    };
  }
  modal.querySelectorAll("textarea[data-field]").forEach(ta => {
    ta.onscroll = () => {
      const maxTa = ta.scrollHeight - ta.clientHeight;
      if (maxTa <= 20) return;
      const pane = byId("edRightPane");
      const sec = byId("edLiveCompiled") && byId("edLiveCompiled").querySelector('[data-pv-field="' + normFieldKey(ta.dataset.field) + '"]');
      if (!pane || !sec) return;
      const ratio = ta.scrollTop / maxTa;
      const maxSecScroll = Math.max(0, sec.offsetHeight - pane.clientHeight + 70);
      pane.scrollTop = Math.max(0, sec.offsetTop - 36 + Math.round(ratio * maxSecScroll));
    };
  });
  byId("edClose").onclick = () => { modal.style.display = "none"; };
  byId("edCancel").onclick = () => { modal.style.display = "none"; };
  byId("edAutoClean").onclick = () => {
    byId("edStem").value = normalizeSourceText(byId("edStem").value, state.rulePack);
    modal.querySelectorAll(".ed-opt, .ed-tf-txt").forEach(ta => { ta.value = normalizeSourceText(ta.value, state.rulePack); });
    byId("edHdg").value = normalizeSourceText(byId("edHdg").value, state.rulePack);
    refreshLive(false);
  };
  byId("edSave").onclick = async () => {
    pullDraft();
    state.questions[idx] = q;
    modal.style.display = "none";
    await rebuildAndRender(true);
  };
  refreshLive(false);
}

// ===== HOP XEM / NAP RULE PACK JSON =====
function openRulePackModal() {
  const modal = byId("ruleModal");
  modal.style.display = "flex";
  modal.innerHTML =
    '<div class="modal-box" style="width:min(780px,100%)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
        '<h3 style="margin:0;color:#1e3a8a">⚙️ Rule Pack Khai báo (JSON) — Không cần sửa mã lõi</h3>' +
        '<button type="button" id="rpClose" class="btn btn-out btn-sm">Đóng</button>' +
      '</div>' +
      '<textarea id="rpJsonArea" rows="16" style="font-family:monospace;font-size:12px">' + esc(JSON.stringify(state.rulePack, null, 2)) + '</textarea>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">' +
        '<button type="button" id="rpReset" class="btn btn-out btn-sm">Khôi phục mặc định</button>' +
        '<button type="button" id="rpApply" class="btn btn-pri btn-sm">Áp dụng &amp; Biên dịch lại</button>' +
      '</div>' +
    '</div>';
  byId("rpClose").onclick = () => { modal.style.display = "none"; };
  byId("rpReset").onclick = async () => {
    localStorage.removeItem("es_precheck_custom_rulepack");
    state.rulePack = DEFAULT_RULE_PACK;
    await loadRulePack();
    modal.style.display = "none";
    await rebuildAndRender(true);
    showMsg("Đã khôi phục Rule Pack mặc định.", "ok");
  };
  byId("rpApply").onclick = async () => {
    try {
      const parsed = JSON.parse(byId("rpJsonArea").value);
      state.baseRulePack = parsed;
      state.rulePack = getEffectiveRulePack(state.baseRulePack, state.subjectCode);
      localStorage.setItem("es_precheck_custom_rulepack", JSON.stringify(parsed));
      byId("rulePackBadge").textContent = "Rule Pack v" + (parsed.rule_pack_version || "custom") + " (Tùy chỉnh)";
      modal.style.display = "none";
      await rebuildAndRender(true);
      showMsg("Đã áp dụng Rule Pack mới và biên dịch lại toàn bộ câu hỏi.", "ok");
    } catch (e) {
      alert("JSON không hợp lệ: " + e.message);
    }
  };
}

// ===== NHAP LIEU (.docx / .txt / .md / .espkg.json) =====
async function handleFile(file) {
  if (!file) return;
  showMsg("Đang phân tích và biên dịch tệp '" + file.name + "'...", "info");
  try {
    const name = file.name || "De_TienKiem";
    if (/\.json$/i.test(name)) {
      const txt = await file.text();
      const obj = JSON.parse(txt);
      if (obj && obj.schema_version === "2.0" && Array.isArray(obj.items)) {
        const ver = await verifyEspkg(obj);
        state.fileName = obj.file_name || name;
        const assets = obj.assets || {};
        state.questions = obj.items.map(it => {
          const s = { ...it.source };
          s.stem_html = hydrateAssetsInHtml(s.stem_html, assets);
          if (Array.isArray(s.options)) s.options = s.options.map(o => hydrateAssetsInHtml(o, assets));
          if (Array.isArray(s.tf_statements)) s.tf_statements = s.tf_statements.map(st => ({ ...st, html: hydrateAssetsInHtml(st.html, assets) }));
          s.hdg = hydrateAssetsInHtml(s.hdg, assets);
          s.essay_rubric = hydrateAssetsInHtml(s.essay_rubric, assets);
          return s;
        });
        await rebuildAndRender(true);
        showMsg(
          ver.valid_signature
            ? "✅ Đã mở gói .espkg.json hợp lệ (chữ ký SHA-256 khớp 100%)."
            : "⚠️ Gói .espkg.json có cảnh báo chữ ký: " + ver.errors.join(" "),
          ver.valid_signature ? "ok" : "warn"
        );
        return;
      }
      throw new Error("Tệp JSON không phải định dạng chuẩn .espkg.json v2.0.");
    }

    let parsed;
    if (/\.docx$/i.test(name)) {
      parsed = await parseDocxFile(file, "auto");
    } else {
      const txt = await file.text();
      parsed = await parseRawText(txt, name, "auto");
    }
    state.fileName = name;
    state.questions = parsed.questions || [];
    byId("fileInfo").textContent = "Đang kiểm định: " + name + " (" + state.questions.length + " câu)";
    await rebuildAndRender(true);
    const s = state.compiledPkg && state.compiledPkg.audit_summary;
    showMsg(
      s && s.audit_passed
        ? `✅ Đạt chuẩn 100%: Đã biên dịch ${s.math_count} công thức trên ${s.total} câu — sẵn sàng xuất gói .espkg.json.`
        : `⚠️ Phát hiện ${s ? s.failed_count : 0} câu cần rà soát. Hãy lọc "Chỉ câu cần rà soát" và bấm "Sửa 2 cột".`,
      s && s.audit_passed ? "ok" : "warn"
    );
  } catch (err) {
    showMsg("Lỗi đọc tệp: " + (err && err.message ? err.message : err), "err");
  }
}

async function handleRawTextParse(rawText, label = "VanBan_DanTrucTiep.txt") {
  const txt = String(rawText || "").trim();
  if (!txt) return showMsg("Hãy dán nội dung câu hỏi vào ô bên phải trước.", "warn");
  showMsg("Đang phân tích văn bản và biên dịch KaTeX...", "info");
  const parsed = await parseRawText(txt, label, "auto");
  state.fileName = label;
  state.questions = parsed.questions || [];
  byId("fileInfo").textContent = "Nguồn: " + label + " (" + state.questions.length + " câu)";
  await rebuildAndRender(true);
  const s = state.compiledPkg && state.compiledPkg.audit_summary;
  showMsg(
    s && s.audit_passed
      ? `✅ Đạt chuẩn 100%: ${s.total} câu (${s.math_count} công thức đã biên dịch).`
      : `⚠️ Có ${s ? s.failed_count : 0}/${s ? s.total : 0} câu cần rà soát lỗi công thức / ngữ nghĩa.`,
    s && s.audit_passed ? "ok" : "warn"
  );
}

// ===== XUAT GOI .espkg.json & CAU NOI EMBED MESSAGECHANNEL =====
function downloadEspkg() {
  const pkg = state.compiledPkg;
  if (!pkg) return;
  if (!pkg.audit_summary.audit_passed) {
    const ok = confirm("Gói hiện còn " + pkg.audit_summary.failed_count + " câu chưa đạt kiểm định (Kho Nhóm/Trường sẽ chặn). Bạn vẫn muốn xuất bản nháp .espkg.json?");
    if (!ok) return;
  }
  const baseName = (state.fileName || "De_TienKiem").replace(/\.[^.]+$/, "");
  const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = baseName + ".espkg.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showMsg("Đã xuất gói " + baseName + ".espkg.json (chữ ký SHA-256: " + pkg.integrity_sha256.slice(0, 12) + "...).", "ok");
}

function isAllowedParentOrigin(origin) {
  return origin === "https://edushield-exam-edu.web.app" ||
    origin === "https://edushield-exam-edu.firebaseapp.com" ||
    /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin) ||
    origin === location.origin;
}

function setupEmbedBridge() {
  if (!state.embedMode) return;
  byId("btnSendEmbed").style.display = "inline-flex";
  byId("embedBanner").style.display = "block";
  byId("embedBanner").textContent = "🔗 Chế độ nhúng từ Ngân hàng câu hỏi — Đang chờ bắt tay kênh bảo mật MessageChannel...";

  window.addEventListener("message", ev => {
    if (!isAllowedParentOrigin(ev.origin)) return;
    if (ev.data && ev.data.type === "ES_PRECHECK_INIT" && ev.ports && ev.ports[0]) {
      state.embedPort = ev.ports[0];
      state.embedContext = ev.data.context || {};
      const label = state.embedContext.branchLabel || "Nhánh đang chọn";
      byId("embedBanner").textContent = "🔗 Đã kết nối Ngân hàng câu hỏi (" + label + "). Kiểm định đạt chuẩn rồi bấm 'Chuyển thẳng vào Ngân hàng'.";
      state.embedPort.postMessage({ type: "ES_PRECHECK_READY", rule_pack_version: state.rulePack.rule_pack_version });
    }
  });

  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: "ES_PRECHECK_LOADED" }, "*");
  }

  byId("btnSendEmbed").onclick = () => {
    const pkg = state.compiledPkg;
    if (!pkg) return;
    if (!pkg.audit_summary.audit_passed) {
      if (!confirm("Vẫn còn " + pkg.audit_summary.failed_count + " câu lỗi. Bạn có chắc muốn chuyển sang Ngân hàng (Kho Nhóm/Trường sẽ giữ ở trạng thái Nháp)?")) return;
    }
    if (state.embedPort) {
      state.embedPort.postMessage({ type: "ES_PRECHECK_PACKAGE", pkg });
      showMsg("✅ Đã chuyển gói chuẩn sang Ngân hàng câu hỏi qua kênh MessageChannel.", "ok");
    } else {
      showMsg("Chưa bắt tay được kênh MessageChannel với trang cha — bạn có thể bấm 'Xuất gói .espkg.json' để nạp trực tiếp.", "warn");
    }
  };
}

function openExportDocModal() {
  if (!state.compiledPkg || !state.questions.length) return;
  const modal = byId("exportModal");
  modal.style.display = "flex";
  const defTitle = String(state.fileName || "De_Kiem_Tra").replace(/\.(docx|txt|md|json|espkg\.json)$/i, "");
  modal.innerHTML =
    '<div class="modal-box" style="width:min(1100px,calc(100vw - 24px));max-width:100%;height:min(92vh,880px);max-height:94vh;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box">' +
      '<div style="flex-shrink:0;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:10px">' +
        '<h3 style="margin:0;color:#1e3a8a">👁️ Xem trước bản in A4 • Xuất Word / PDF</h3>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">' +
          '<button type="button" id="exModeStu" class="btn btn-out btn-sm">📄 Bản Học sinh</button>' +
          '<button type="button" id="exModeTea" class="btn btn-pri btn-sm">📋 Bản Giáo viên</button>' +
          '<button type="button" id="exBtnWord" class="btn btn-out btn-sm">📥 Tải Word (.doc)</button>' +
          '<button type="button" id="exBtnPrint" class="btn btn-ok btn-sm">🖨️ In ngay / Lưu PDF</button>' +
          '<button type="button" id="exClose" class="btn btn-out btn-sm" style="white-space:nowrap">Đóng</button>' +
        '</div>' +
      '</div>' +
      '<div style="flex-shrink:0;display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:10px;font-size:13px">' +
        '<div style="flex:1;min-width:220px"><input type="text" id="exTitle" value="' + esc(defTitle) + '" placeholder="Tiêu đề đề kiểm tra..." style="padding:6px 10px" /></div>' +
        '<label style="display:flex;gap:6px;align-items:center;white-space:nowrap"><input type="checkbox" id="exIncAns" checked style="width:auto" /> Kèm đáp án đúng</label>' +
        '<label style="display:flex;gap:6px;align-items:center;white-space:nowrap"><input type="checkbox" id="exIncHdg" checked style="width:auto" /> Kèm Hướng dẫn giải [HDG]</label>' +
      '</div>' +
      '<iframe id="exPreviewFrame" title="Xem trước bản in A4" style="flex:1;width:100%;min-height:0;border:1px solid #cbd5e1;border-radius:8px;background:#f1f5f9"></iframe>' +
    '</div>';

  const readOpts = () => ({
    title: (byId("exTitle").value || defTitle).trim(),
    includeAnswers: byId("exIncAns").checked,
    includeHdg: byId("exIncHdg").checked
  });

  const renderPreview = () => {
    const o = readOpts();
    const frame = byId("exPreviewFrame");
    if (frame) frame.srcdoc = buildPrintableExamHtml(state.compiledPkg, o);
    byId("exModeStu").className = "btn btn-sm " + (!o.includeAnswers && !o.includeHdg ? "btn-pri" : "btn-out");
    byId("exModeTea").className = "btn btn-sm " + (o.includeAnswers ? "btn-pri" : "btn-out");
  };

  byId("exClose").onclick = () => { modal.style.display = "none"; };
  byId("exTitle").oninput = renderPreview;
  byId("exIncAns").onchange = renderPreview;
  byId("exIncHdg").onchange = renderPreview;
  byId("exModeStu").onclick = () => {
    byId("exIncAns").checked = false;
    byId("exIncHdg").checked = false;
    renderPreview();
  };
  byId("exModeTea").onclick = () => {
    byId("exIncAns").checked = true;
    byId("exIncHdg").checked = true;
    renderPreview();
  };
  byId("exBtnWord").onclick = () => {
    const o = readOpts();
    const html = "\uFEFF" + buildWordDocHtml(state.compiledPkg, o);
    const blob = new Blob([html], { type: "application/msword;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = o.title.replace(/[^a-zA-Z0-9\u00C0-\u1EF9_\-]+/g, "_") + (o.includeAnswers ? "_GiaoVien.doc" : "_HocSinh.doc");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  byId("exBtnPrint").onclick = () => {
    const frame = byId("exPreviewFrame");
    if (frame && frame.contentWindow) {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    }
  };
  renderPreview();
}

// ===== KHOI TAO =====
async function init() {
  await loadRulePack();
  setupEmbedBridge();

  if ("serviceWorker" in navigator && !location.hostname.startsWith("127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  const dz = byId("dropZone");
  const fi = byId("fileInput");
  dz.onclick = () => fi.click();
  fi.onchange = () => { if (fi.files && fi.files[0]) handleFile(fi.files[0]); fi.value = ""; };
  dz.ondragover = e => { e.preventDefault(); dz.classList.add("drag"); };
  dz.ondragleave = () => dz.classList.remove("drag");
  dz.ondrop = e => {
    e.preventDefault();
    dz.classList.remove("drag");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  };

  byId("btnParseRaw").onclick = () => handleRawTextParse(byId("rawInput").value);
  byId("filterMode").onchange = e => { state.filter = e.target.value; renderSummaryAndList(); };
  byId("btnAutoHealAll").onclick = async () => {
    await rebuildAndRender(true);
    showMsg("Đã chuẩn hóa & biên dịch lại toàn bộ theo Rule Pack v" + (state.rulePack.rule_pack_version || "2.0.0") + ".", "ok");
  };
  byId("btnExportPkg").onclick = downloadEspkg;
  byId("btnRulePack").onclick = openRulePackModal;
  if (byId("btnExportDoc")) byId("btnExportDoc").onclick = openExportDocModal;
  if (byId("subjectProfileSel")) {
    byId("subjectProfileSel").onchange = async () => {
      state.subjectCode = byId("subjectProfileSel").value || "TOAN";
      state.rulePack = getEffectiveRulePack(state.baseRulePack, state.subjectCode);
      byId("rulePackBadge").textContent = "Rule Pack v" + state.rulePack.rule_pack_version + " • " + state.subjectCode;
      if (state.questions.length) await rebuildAndRender(true);
    };
  }
  if (byId("btnDupModal")) byId("btnDupModal").onclick = openDupModal;
  byId("btnClearDraft").onclick = async () => {
    if (state.questions.length && !confirm("Xóa toàn bộ bài đang làm dở trong nháp IndexedDB?")) return;
    state.questions = [];
    state.fileName = "";
    byId("fileInfo").textContent = "";
    byId("rawInput").value = "";
    await clearDraftInIdb();
    await rebuildAndRender(false);
    showMsg("Đã xóa nháp sạch sẽ.", "info");
  };

  // Khoi phuc ban nhap tu IndexedDB (neu co)
  const draft = await loadDraftFromIdb();
  if (draft && Array.isArray(draft.questions) && draft.questions.length) {
    state.fileName = draft.fileName || "BanNhap_KhoiPhuc.docx";
    state.questions = draft.questions;
    byId("fileInfo").textContent = "Đã tự khôi phục bản nháp: " + state.fileName + " (" + state.questions.length + " câu)";
    await rebuildAndRender(false);
  }

  // API phuc vu Cong Kiem dinh Chrome that (tests/precheck_gate.mjs)
  window.__esPrecheckApi = {
    parseRaw: handleRawTextParse,
    openEditor: idx => openTwoColEditor(idx),
    parseDocxFileObj: handleFile,
    setSubject: async code => {
      state.subjectCode = String(code || "TOAN").toUpperCase();
      if (byId("subjectProfileSel")) byId("subjectProfileSel").value = state.subjectCode;
      state.rulePack = getEffectiveRulePack(state.baseRulePack, state.subjectCode);
      if (state.questions.length) await rebuildAndRender(false);
    },
    getFingerprints: async () => {
      const out = [];
      for (const q of state.questions) {
        const fp = await computeQuestionFingerprints(q);
        out.push({ stem_hash: fp.stem_hash, ans_hash: fp.ans_hash, preview: String(q.stem_html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) });
      }
      return out;
    },
    getPackage: () => state.compiledPkg,
    verifyPackage: verifyEspkg,
    getDuplicates: () => ({ dupCount: state.dupReport.dupCount, conflictCount: state.dupReport.conflictCount, clusterCount: state.dupReport.clusters.length }),
    getState: () => ({ count: state.questions.length, rulePackVersion: state.rulePack.rule_pack_version })
  };
}

init();