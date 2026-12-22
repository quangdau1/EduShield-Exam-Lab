import { db, ref, update } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { QUESTION_TYPES, getQHierarchy } from "./question-registry.js";

const byId = id => document.getElementById(id);
const st = { chapter: "ALL", lesson: "ALL", qset: "ALL", qform: "ALL", qtype: "ALL" };
let lastRef = null;

function getEntries() {
  if (!window.__esBankV46) return [];
  const cache = window.__esBankV46.getBankCache();
  return Object.entries(cache || {});
}

function fillSel(el, vals, lbl, cur) {
  if (!el) return;
  const u = [...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const opts = u.map(v => {
    const selAttr = v === cur ? "selected" : "";
    return `<option value="${escapeHtml(v)}" ${selAttr}>${escapeHtml(v)}</option>`;
  }).join("");
  el.innerHTML = `<option value="ALL">${lbl} (${u.length})</option>` + opts;
  if (cur !== "ALL" && !u.includes(cur)) el.value = "ALL";
}

function fillDl(id, vals) {
  const dl = byId(id);
  if (!dl) return;
  const u = [...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  dl.innerHTML = u.map(v => `<option value="${escapeHtml(v)}"></option>`).join("");
}

function refreshUI() {
  const entries = getEntries();
  const all = entries.map(([, q]) => getQHierarchy(q));
  fillDl("dlChapter", all.map(x => x.chapter).filter(v => !v.startsWith("(")));
  fillDl("dlLesson",  all.map(x => x.lesson).filter(v => !v.startsWith("(")));
  fillDl("dlSet",     all.map(x => x.question_set).filter(v => !v.startsWith("(")));
  fillDl("dlForm",    all.map(x => x.question_form).filter(v => !v.startsWith("(")));

  fillSel(byId("bFilterChapter"), all.map(x => x.chapter), "Tất cả Chương/Chủ đề", st.chapter);
  st.chapter = byId("bFilterChapter") ? byId("bFilterChapter").value : "ALL";
  const byCh = all.filter(x => st.chapter === "ALL" || x.chapter === st.chapter);
  fillSel(byId("bFilterLesson"), byCh.map(x => x.lesson), "Tất cả Bài học", st.lesson);
  st.lesson = byId("bFilterLesson") ? byId("bFilterLesson").value : "ALL";
  const byLs = byCh.filter(x => st.lesson === "ALL" || x.lesson === st.lesson);
  fillSel(byId("bFilterSet"),  byLs.map(x => x.question_set), "Tất cả Bộ câu hỏi", st.qset);
  fillSel(byId("bFilterForm"), byLs.map(x => x.question_form), "Tất cả Dạng câu hỏi", st.qform);
  st.qset = byId("bFilterSet") ? byId("bFilterSet").value : "ALL";
  st.qform = byId("bFilterForm") ? byId("bFilterForm").value : "ALL";
  renderTree(entries);
}

function renderTree(entries) {
  const box = byId("v46TreeBox");
  if (!box) return;
  if (!entries.length) {
    box.innerHTML = `<div style="font-size:12.5px;color:#64748b">Chưa có câu hỏi nào trong nhánh này.</div>`;
    return;
  }
  const tree = new Map();
  for (const [, q] of entries) {
    const h = getQHierarchy(q);
    if (!tree.has(h.chapter)) tree.set(h.chapter, new Map());
    const cm = tree.get(h.chapter);
    if (!cm.has(h.lesson)) cm.set(h.lesson, { n: 0, sets: new Map(), forms: new Map() });
    const o = cm.get(h.lesson);
    o.n++;
    o.sets.set(h.question_set, (o.sets.get(h.question_set) || 0) + 1);
    o.forms.set(h.question_form, (o.forms.get(h.question_form) || 0) + 1);
  }
  let html = "";
  for (const [ch, lm] of tree.entries()) {
    const tot = [...lm.values()].reduce((s, o) => s + o.n, 0);
    const eCh = escapeHtml(ch);
    html += `<details open style="margin-bottom:6px;border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;background:#fff">
      <summary style="cursor:pointer;font-weight:700;font-size:13px">📁 <span data-tch="${eCh}" style="text-decoration:underline">${eCh}</span>
      <span class="badge" style="background:#e0e7ff;color:#1e40af;margin-left:6px">${tot} câu • ${lm.size} bài</span></summary>
      <div style="margin-top:6px;padding-left:14px;display:flex;flex-direction:column;gap:4px">`;
    for (const [ls, o] of lm.entries()) {
      const eLs = escapeHtml(ls);
      const sb = [...o.sets.entries()].map(([k, n]) => {
        const ek = escapeHtml(k);
        return `<button type="button" class="btn btn-outline btn-sm" style="padding:1px 7px;font-size:11.5px" data-tp="${eCh}::${eLs}::${ek}::ALL">📦 ${ek} (${n})</button>`;
      }).join(" ");
      const fb = [...o.forms.entries()].filter(([k]) => !k.startsWith("(")).map(([k, n]) => {
        const ek = escapeHtml(k);
        return `<button type="button" class="btn btn-outline btn-sm" style="padding:1px 7px;font-size:11.5px;border-color:#93c5fd" data-tp="${eCh}::${eLs}::ALL::${ek}">🏷️ ${ek} (${n})</button>`;
      }).join(" ");
      const sel = st.chapter === ch && st.lesson === ls;
      const bg = sel ? "#eff6ff" : "#f8fafc";
      const bd = sel ? "#3b82f6" : "#e2e8f0";
      html += `<div style="padding:5px 8px;border-radius:7px;background:${bg};border:1px solid ${bd};font-size:12.5px">
        <a href="#" data-tp="${eCh}::${eLs}::ALL::ALL" style="font-weight:700;color:#1e3a8a;text-decoration:none">📘 ${eLs} (${o.n})</a> ${sb} ${fb}</div>`;
    }
    html += `</div></details>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-tch]").forEach(el => {
    el.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      st.chapter = el.dataset.tch; st.lesson = st.qset = st.qform = "ALL";
      refreshUI(); window.__esBankV46.rerenderBankList();
    };
  });
  box.querySelectorAll("[data-tp]").forEach(el => {
    el.onclick = e => {
      e.preventDefault();
      [st.chapter, st.lesson, st.qset, st.qform] = el.dataset.tp.split("::");
      refreshUI(); window.__esBankV46.rerenderBankList();
    };
  });
}

function applyFilter(entries) {
  return entries.filter(([, q]) => {
    const h = getQHierarchy(q);
    if (st.chapter !== "ALL" && h.chapter !== st.chapter) return false;
    if (st.lesson  !== "ALL" && h.lesson  !== st.lesson)  return false;
    if (st.qset    !== "ALL" && h.question_set  !== st.qset)  return false;
    if (st.qform   !== "ALL" && h.question_form !== st.qform) return false;
    if (st.qtype   !== "ALL" && (q.type || "mc") !== st.qtype) return false;
    return true;
  });
}

async function runBulk() {
  const h = window.__esBankV46;
  if (!h) return;
  const stF = byId("bStatusFilter") ? byId("bStatusFilter").value : "all";
  const vis = applyFilter(getEntries().filter(([, q]) => stF === "all" || (q.status || "draft") === stF));
  if (!vis.length) return h.showMsg("Không có câu nào trong danh sách đang lọc.", "warn");
  const ch = (byId("v46BulkChapter").value || "").trim();
  const ls = (byId("v46BulkLesson").value || "").trim();
  const qs = (byId("v46BulkSet").value || "").trim();
  const qf = (byId("v46BulkForm").value || "").trim();
  if (!ch && !ls && !qs && !qf) return h.showMsg("Hãy nhập ít nhất 1 trường để gán hàng loạt.", "warn");
  if (!confirm(`Gán phân cấp mới cho ${vis.length} câu hỏi đang hiển thị?`)) return;
  const upd = {};
  const basePath = h.getBankPath().basePath;
  for (const [id, q] of vis) {
    const b = `${basePath}/${id}`;
    if (ch) upd[`${b}/chapter`] = ch;
    if (ls) upd[`${b}/lesson`] = ls;
    if (qs) upd[`${b}/question_set`] = qs;
    if (qf) upd[`${b}/question_form`] = qf;
    if (ch || ls) {
      const mergedCh = ch || q.chapter || q.topic || "";
      const mergedLs = ls || q.lesson || "";
      upd[`${b}/topic`] = [mergedCh, mergedLs].filter(Boolean).join(" — ");
    }
  }
  await update(ref(db), upd);
  h.showMsg(`Đã gán phân cấp cho ${vis.length} câu hỏi!`, "ok");
  await h.reloadBank();
}

window.__esBankTreeSync = (cache) => {
  if (cache === lastRef) return;
  lastRef = cache;
  st.chapter = st.lesson = st.qset = st.qform = "ALL";
  refreshUI();
};
window.__esBankTreeFilter = applyFilter;

if (byId("bFilterType")) {
  byId("bFilterType").innerHTML = `<option value="ALL">Tất cả loại câu</option>` +
    QUESTION_TYPES.map(t => `<option value="${t.id}">${escapeHtml(t.label)} (${t.short})</option>`).join("");
  byId("bFilterType").onchange = () => { st.qtype = byId("bFilterType").value; window.__esBankV46.rerenderBankList(); };
}
[["bFilterChapter","chapter"],["bFilterLesson","lesson"],["bFilterSet","qset"],["bFilterForm","qform"]].forEach(([id, k]) => {
  const el = byId(id);
  if (!el) return;
  el.onchange = () => {
    st[k] = el.value;
    if (k === "chapter") st.lesson = st.qset = st.qform = "ALL";
    if (k === "lesson") st.qset = st.qform = "ALL";
    refreshUI(); window.__esBankV46.rerenderBankList();
  };
});
if (byId("btnResetTreeFilter")) byId("btnResetTreeFilter").onclick = () => {
  st.chapter = st.lesson = st.qset = st.qform = st.qtype = "ALL";
  if (byId("bFilterType")) byId("bFilterType").value = "ALL";
  refreshUI(); window.__esBankV46.rerenderBankList();
};
if (byId("btnV46BulkApply")) byId("btnV46BulkApply").onclick = runBulk;
if (window.__esBankV46) {
  const c = window.__esBankV46.getBankCache();
  if (c && Object.keys(c).length) window.__esBankTreeSync(c);
}