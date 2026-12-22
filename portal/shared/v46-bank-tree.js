import { db, ref, set, update } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { QUESTION_TYPES, getQHierarchy } from "./question-registry.js";

const byId = id => document.getElementById(id);
const META_KEY = "__meta_taxonomy";
const st = { chapter: "ALL", lesson: "ALL", qset: "ALL", qform: "ALL", qtype: "ALL" };
let lastRef = null;
let savedTax = { chapters: [] }; // [{ name, lessons: [{ name, sets: [], forms: [] }] }]

function getRawCache() {
  if (!window.__esBankV46) return {};
  return window.__esBankV46.getBankCache() || {};
}

function getEntries() {
  return Object.entries(getRawCache()).filter(([id, q]) => id !== META_KEY && q && !q.is_meta);
}

function loadSavedTaxFromCache() {
  const raw = getRawCache()[META_KEY];
  if (raw && Array.isArray(raw.chapters)) {
    savedTax = JSON.parse(JSON.stringify({ chapters: raw.chapters }));
  } else {
    savedTax = { chapters: [] };
  }
}

function mergeTaxonomyWithQuestions(entries) {
  const chMap = new Map();
  const ensureCh = name => {
    if (!chMap.has(name)) chMap.set(name, new Map());
    return chMap.get(name);
  };
  const ensureLs = (cm, name) => {
    if (!cm.has(name)) cm.set(name, { n: 0, sets: new Map(), forms: new Map() });
    return cm.get(name);
  };
  // 1) Dua nhanh da tao san trong __meta_taxonomy vao truoc (du 0 cau van hien thi!)
  for (const ch of (savedTax.chapters || [])) {
    if (!ch || !ch.name) continue;
    const cm = ensureCh(ch.name);
    for (const ls of (ch.lessons || [])) {
      if (!ls || !ls.name) continue;
      const o = ensureLs(cm, ls.name);
      for (const s of (ls.sets || [])) if (s && !o.sets.has(s)) o.sets.set(s, 0);
      for (const f of (ls.forms || [])) if (f && !o.forms.has(f)) o.forms.set(f, 0);
    }
  }
  // 2) Cong don so cau hoi thuc te
  for (const [, q] of entries) {
    const h = getQHierarchy(q);
    const cm = ensureCh(h.chapter);
    const o = ensureLs(cm, h.lesson);
    o.n++;
    o.sets.set(h.question_set, (o.sets.get(h.question_set) || 0) + 1);
    o.forms.set(h.question_form, (o.forms.get(h.question_form) || 0) + 1);
  }
  return chMap;
}

function fillSel(el, vals, lbl, cur) {
  if (!el) return;
  const u = [...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const opts = u.map(v => '<option value="' + escapeHtml(v) + '"' + (v === cur ? ' selected' : '') + '>' + escapeHtml(v) + '</option>').join("");
  el.innerHTML = '<option value="ALL">' + lbl + ' (' + u.length + ')</option>' + opts;
  if (cur !== "ALL" && !u.includes(cur)) el.value = "ALL";
}

function fillDl(id, vals) {
  const dl = byId(id);
  if (!dl) return;
  const u = [...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  dl.innerHTML = u.map(v => '<option value="' + escapeHtml(v) + '"></option>').join("");
}

function collectTaxNames(tree) {
  const chs = [], lss = [], sets = [], forms = [];
  for (const [ch, lm] of tree.entries()) {
    if (!ch.startsWith("(")) chs.push(ch);
    for (const [ls, o] of lm.entries()) {
      if (!ls.startsWith("(")) lss.push(ls);
      for (const s of o.sets.keys()) if (!s.startsWith("(")) sets.push(s);
      for (const f of o.forms.keys()) if (!f.startsWith("(")) forms.push(f);
    }
  }
  return { chs, lss, sets, forms };
}

function refreshUI() {
  const entries = getEntries();
  const tree = mergeTaxonomyWithQuestions(entries);
  const names = collectTaxNames(tree);

  fillDl("dlChapter", names.chs);
  fillDl("dlLesson",  names.lss);
  fillDl("dlSet",     names.sets);
  fillDl("dlForm",    names.forms);

  const all = entries.map(([, q]) => getQHierarchy(q));
  fillSel(byId("bFilterChapter"), [...tree.keys()], "Tất cả Chương/Chủ đề", st.chapter);
  st.chapter = byId("bFilterChapter") ? byId("bFilterChapter").value : "ALL";
  const byCh = all.filter(x => st.chapter === "ALL" || x.chapter === st.chapter);
  const lsPool = st.chapter !== "ALL" && tree.has(st.chapter) ? [...tree.get(st.chapter).keys()] : byCh.map(x => x.lesson);
  fillSel(byId("bFilterLesson"), lsPool, "Tất cả Bài học", st.lesson);
  st.lesson = byId("bFilterLesson") ? byId("bFilterLesson").value : "ALL";
  const byLs = byCh.filter(x => st.lesson === "ALL" || x.lesson === st.lesson);
  fillSel(byId("bFilterSet"),  byLs.map(x => x.question_set), "Tất cả Bộ câu hỏi", st.qset);
  fillSel(byId("bFilterForm"), byLs.map(x => x.question_form), "Tất cả Dạng câu hỏi", st.qform);
  st.qset = byId("bFilterSet") ? byId("bFilterSet").value : "ALL";
  st.qform = byId("bFilterForm") ? byId("bFilterForm").value : "ALL";
  renderTree(tree);
}

function renderTree(tree) {
  const box = byId("v46TreeBox");
  if (!box) return;
  if (!tree.size) {
    box.innerHTML = '<div style="font-size:12.5px;color:#64748b">Chưa có phân cấp nào. Hãy bấm nút <b>[Tạo / Quản lý Cây phân cấp]</b> để khởi tạo Chương - Bài học trước khi nạp đề.</div>';
    return;
  }
  let html = "";
  for (const [ch, lm] of tree.entries()) {
    const tot = [...lm.values()].reduce((s, o) => s + o.n, 0);
    const eCh = escapeHtml(ch);
    html += '<details open style="margin-bottom:6px;border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;background:#fff">' +
      '<summary style="cursor:pointer;font-weight:700;font-size:13px">' +
      '<span data-tch="' + eCh + '" style="text-decoration:underline;color:#1e3a8a">[Chương] ' + eCh + '</span>' +
      ' <span class="badge" style="background:#e0e7ff;color:#1e40af">' + tot + ' câu - ' + lm.size + ' bài</span></summary>' +
      '<div style="margin-top:6px;padding-left:14px;display:flex;flex-direction:column;gap:4px">';
    for (const [ls, o] of lm.entries()) {
      const eLs = escapeHtml(ls);
      const sb = [...o.sets.entries()].map(([k, n]) => {
        const ek = escapeHtml(k);
        return '<button type="button" class="btn btn-outline btn-sm" style="padding:1px 7px;font-size:11.5px" data-tp="' + eCh + '::' + eLs + '::' + ek + '::ALL">Bộ: ' + ek + ' (' + n + ')</button>';
      }).join(" ");
      const fb = [...o.forms.entries()].filter(([k]) => !k.startsWith("(")).map(([k, n]) => {
        const ek = escapeHtml(k);
        return '<button type="button" class="btn btn-outline btn-sm" style="padding:1px 7px;font-size:11.5px;border-color:#93c5fd" data-tp="' + eCh + '::' + eLs + '::ALL::' + ek + '">Dạng: ' + ek + ' (' + n + ')</button>';
      }).join(" ");
      const sel = st.chapter === ch && st.lesson === ls;
      const pickBtn = (!ch.startsWith("(") && !ls.startsWith("("))
        ? ' <button type="button" class="btn btn-primary btn-sm" style="padding:1px 7px;font-size:11px" data-pick-import="' + eCh + '::' + eLs + '">Chọn nạp đề</button>' : '';
      html += '<div style="padding:5px 8px;border-radius:7px;background:' + (sel ? "#eff6ff" : "#f8fafc") + ';border:1px solid ' + (sel ? "#3b82f6" : "#e2e8f0") + ';font-size:12.5px">' +
        '<a href="#" data-tp="' + eCh + '::' + eLs + '::ALL::ALL" style="font-weight:700;color:#1e3a8a;text-decoration:none">[Bài] ' + eLs + ' (' + o.n + ')</a>' + pickBtn + ' ' + sb + ' ' + fb + '</div>';
    }
    html += '</div></details>';
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-tch]").forEach(el => {
    el.onclick = e => { e.preventDefault(); e.stopPropagation(); st.chapter = el.dataset.tch; st.lesson = st.qset = st.qform = "ALL"; refreshUI(); window.__esBankV46.rerenderBankList(); };
  });
  box.querySelectorAll("[data-tp]").forEach(el => {
    el.onclick = e => { e.preventDefault(); [st.chapter, st.lesson, st.qset, st.qform] = el.dataset.tp.split("::"); refreshUI(); window.__esBankV46.rerenderBankList(); };
  });
  box.querySelectorAll("[data-pick-import]").forEach(btn => {
    btn.onclick = () => {
      const [c, l] = btn.dataset.pickImport.split("::");
      if (byId("bChapter")) byId("bChapter").value = c;
      if (byId("bLesson")) byId("bLesson").value = l;
      window.__esBankV46.showMsg("Đã chọn đích nạp đề: " + c + " > " + l, "ok");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
  });
}

function applyFilter(entries) {
  return entries.filter(([id, q]) => {
    if (id === META_KEY || !q || q.is_meta) return false;
    const h = getQHierarchy(q);
    if (st.chapter !== "ALL" && h.chapter !== st.chapter) return false;
    if (st.lesson  !== "ALL" && h.lesson  !== st.lesson)  return false;
    if (st.qset    !== "ALL" && h.question_set  !== st.qset)  return false;
    if (st.qform   !== "ALL" && h.question_form !== st.qform) return false;
    if (st.qtype   !== "ALL" && (q.type || "mc") !== st.qtype) return false;
    return true;
  });
}

// ===== HOP TAO / QUAN LY CAY PHAN CAP (CHUONG -> BAI HOC -> BO / DANG) =====
async function persistTax() {
  const h = window.__esBankV46;
  if (!h) return;
  const path = h.getBankPath().basePath + "/" + META_KEY;
  const payload = { is_meta: true, updated_at: Date.now(), chapters: savedTax.chapters };
  await set(ref(db, path), payload);
  const rawCache = getRawCache();
  rawCache[META_KEY] = payload;
  refreshUI();
  renderTaxModalBody();
}

function ensureTaxModal() {
  if (byId("esTaxModal")) return;
  const d = document.createElement("div");
  d.id = "esTaxModal";
  d.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.62);z-index:9998;align-items:center;justify-content:center;padding:14px";
  d.innerHTML = '<div style="background:#fff;width:min(860px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.3)">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">' +
    '<div><h3 style="margin:0;color:#1e3a8a">Tạo &amp; Quản lý Cây Phân cấp Ngân hàng</h3>' +
    '<div style="font-size:12.5px;color:#475569">Tạo sẵn cấu trúc Chương / Chủ đề &rarr; Bài học &rarr; Bộ câu hỏi &amp; Dạng bài cho phân môn đang chọn.</div></div>' +
    '<button id="esTaxClose" type="button" class="btn btn-outline btn-sm">Đóng</button></div>' +
    '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin-bottom:12px">' +
    '<div style="font-weight:700;font-size:13px;color:#1e3a8a;margin-bottom:8px">Thêm nhanh nhánh mới (nhập Chương, Bài học và tùy chọn Bộ / Dạng)</div>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px">' +
    '<input id="txCh" list="dlChapter" placeholder="1. Chương / Chủ đề (bắt buộc)" />' +
    '<input id="txLs" list="dlLesson" placeholder="2. Đơn vị Bài học" />' +
    '<input id="txSet" list="dlSet" placeholder="3. Bộ câu hỏi (VD: Cơ bản)" />' +
    '<input id="txForm" list="dlForm" placeholder="4. Dạng bài (VD: Dạng 1...)" /></div>' +
    '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">' +
    '<button id="esTaxAddBtn" type="button" class="btn btn-primary btn-sm">+ Thêm vào Cây phân cấp</button>' +
    '<button id="esTaxImportFromQ" type="button" class="btn btn-outline btn-sm">Đồng bộ từ câu hỏi hiện có</button></div></div>' +
    '<div id="esTaxList"></div></div>';
  document.body.appendChild(d);
  byId("esTaxClose").onclick = () => { d.style.display = "none"; };
  byId("esTaxAddBtn").onclick = async () => {
    const c = (byId("txCh").value || "").trim();
    const l = (byId("txLs").value || "").trim();
    const s = (byId("txSet").value || "").trim();
    const f = (byId("txForm").value || "").trim();
    if (!c) return alert("Hãy nhập tên Chương / Chủ đề trước.");
    let chObj = savedTax.chapters.find(x => x.name === c);
    if (!chObj) { chObj = { name: c, lessons: [] }; savedTax.chapters.push(chObj); }
    if (l) {
      let lsObj = chObj.lessons.find(x => x.name === l);
      if (!lsObj) { lsObj = { name: l, sets: [], forms: [] }; chObj.lessons.push(lsObj); }
      if (s && !lsObj.sets.includes(s)) lsObj.sets.push(s);
      if (f && !lsObj.forms.includes(f)) lsObj.forms.push(f);
    }
    try {
      await persistTax();
      byId("txLs").value = ""; byId("txSet").value = ""; byId("txForm").value = "";
      window.__esBankV46.showMsg("Đã lưu nhánh phân cấp mới lên Ngân hàng!", "ok");
    } catch (e) { alert("Lỗi lưu cây phân cấp: " + (e.message || e)); }
  };
  byId("esTaxImportFromQ").onclick = async () => {
    for (const [, q] of getEntries()) {
      const h = getQHierarchy(q);
      if (h.chapter.startsWith("(")) continue;
      let chObj = savedTax.chapters.find(x => x.name === h.chapter);
      if (!chObj) { chObj = { name: h.chapter, lessons: [] }; savedTax.chapters.push(chObj); }
      if (!h.lesson.startsWith("(")) {
        let lsObj = chObj.lessons.find(x => x.name === h.lesson);
        if (!lsObj) { lsObj = { name: h.lesson, sets: [], forms: [] }; chObj.lessons.push(lsObj); }
        if (!h.question_set.startsWith("(") && !lsObj.sets.includes(h.question_set)) lsObj.sets.push(h.question_set);
        if (!h.question_form.startsWith("(") && !lsObj.forms.includes(h.question_form)) lsObj.forms.push(h.question_form);
      }
    }
    await persistTax();
  };
}

function renderTaxModalBody() {
  const box = byId("esTaxList");
  if (!box) return;
  if (!savedTax.chapters.length) {
    box.innerHTML = '<div style="padding:12px;color:#64748b;font-size:13px;border:1px dashed #cbd5e1;border-radius:8px">Chưa có nhánh phân cấp nào được tạo sẵn cho phân môn này. Hãy nhập tên Chương &amp; Bài học ở khung trên rồi bấm <b>+ Thêm vào Cây phân cấp</b>.</div>';
    return;
  }
  box.innerHTML = savedTax.chapters.map((ch, ci) => {
    const lsHtml = (ch.lessons || []).map((ls, li) => {
      const sTxt = (ls.sets || []).map(x => '<span class="badge" style="background:#e0f2fe;color:#0369a1">Bộ: ' + escapeHtml(x) + '</span>').join(" ");
      const fTxt = (ls.forms || []).map(x => '<span class="badge" style="background:#ede9fe;color:#6d28d9">Dạng: ' + escapeHtml(x) + '</span>').join(" ");
      return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;margin-top:4px;font-size:12.5px">' +
        '<div><b>[Bài] ' + escapeHtml(ls.name) + '</b> ' + sTxt + ' ' + fTxt + '</div>' +
        '<div style="display:flex;gap:5px"><button type="button" class="btn btn-primary btn-sm" data-tx-use="' + ci + ':' + li + '">Chọn nạp đề</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-tx-del-ls="' + ci + ':' + li + '">Xóa</button></div></div>';
    }).join("");
    return '<div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;margin-bottom:8px;background:#fff">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b style="color:#1e3a8a">[Chương] ' + escapeHtml(ch.name) + '</b>' +
      '<div style="display:flex;gap:5px"><button type="button" class="btn btn-outline btn-sm" data-tx-fill-ch="' + ci + '">+ Thêm bài vào chương này</button>' +
      '<button type="button" class="btn btn-danger btn-sm" data-tx-del-ch="' + ci + '">Xóa chương</button></div></div>' + lsHtml + '</div>';
  }).join("");

  box.querySelectorAll("[data-tx-fill-ch]").forEach(b => {
    b.onclick = () => { byId("txCh").value = savedTax.chapters[Number(b.dataset.txFillCh)].name; byId("txLs").focus(); };
  });
  box.querySelectorAll("[data-tx-del-ch]").forEach(b => {
    b.onclick = async () => {
      if (!confirm("Xóa chương này khỏi danh mục cây (không xóa câu hỏi đã lưu)?")) return;
      savedTax.chapters.splice(Number(b.dataset.txDelCh), 1);
      await persistTax();
    };
  });
  box.querySelectorAll("[data-tx-del-ls]").forEach(b => {
    b.onclick = async () => {
      const [ci, li] = b.dataset.txDelLs.split(":").map(Number);
      savedTax.chapters[ci].lessons.splice(li, 1);
      await persistTax();
    };
  });
  box.querySelectorAll("[data-tx-use]").forEach(b => {
    b.onclick = () => {
      const [ci, li] = b.dataset.txUse.split(":").map(Number);
      const ch = savedTax.chapters[ci], ls = ch.lessons[li];
      if (byId("bChapter")) byId("bChapter").value = ch.name;
      if (byId("bLesson")) byId("bLesson").value = ls.name;
      if (byId("bQSet") && ls.sets && ls.sets[0]) byId("bQSet").value = ls.sets[0];
      if (byId("bQForm") && ls.forms && ls.forms[0]) byId("bQForm").value = ls.forms[0];
      byId("esTaxModal").style.display = "none";
      window.__esBankV46.showMsg("Đã chọn đích nạp đề: " + ch.name + " > " + ls.name, "ok");
    };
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
  if (!confirm("Gán phân cấp mới cho " + vis.length + " câu hỏi đang hiển thị?")) return;
  const upd = {};
  const basePath = h.getBankPath().basePath;
  for (const [id, q] of vis) {
    const b = basePath + "/" + id;
    if (ch) upd[b + "/chapter"] = ch;
    if (ls) upd[b + "/lesson"] = ls;
    if (qs) upd[b + "/question_set"] = qs;
    if (qf) upd[b + "/question_form"] = qf;
    if (ch || ls) upd[b + "/topic"] = [ch || q.chapter || q.topic || "", ls || q.lesson || ""].filter(Boolean).join(" - ");
  }
  await update(ref(db), upd);
  h.showMsg("Đã gán phân cấp cho " + vis.length + " câu hỏi!", "ok");
  await h.reloadBank();
}

window.__esBankTreeSync = (cache) => {
  if (cache === lastRef) return;
  lastRef = cache;
  loadSavedTaxFromCache();
  st.chapter = st.lesson = st.qset = st.qform = "ALL";
  refreshUI();
};
window.__esBankTreeFilter = applyFilter;

if (byId("btnOpenTaxonomyModal")) byId("btnOpenTaxonomyModal").onclick = () => {
  ensureTaxModal();
  loadSavedTaxFromCache();
  renderTaxModalBody();
  byId("esTaxModal").style.display = "flex";
};
if (byId("bFilterType")) {
  byId("bFilterType").innerHTML = '<option value="ALL">Tất cả loại câu</option>' +
    QUESTION_TYPES.map(t => '<option value="' + t.id + '">' + escapeHtml(t.label) + ' (' + t.short + ')</option>').join("");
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

(function attachFixWrongTlBtn() {
  const bulkBtn = byId("btnV46BulkApply");
  if (!bulkBtn || byId("btnFixWrongTl")) return;
  const b = document.createElement("button");
  b.id = "btnFixWrongTl";
  b.type = "button";
  b.className = "btn btn-primary btn-sm";
  b.textContent = "Sửa câu [TL] bị nhận nhầm";
  bulkBtn.parentElement.appendChild(b);
  b.onclick = async () => {
    const h = window.__esBankV46;
    if (!h) return;
    const tlRe = /\[(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\]/i;
    const targets = getEntries().filter(([, q]) => q && q.type !== "essay" && tlRe.test(q.stem_html || ""));
    if (!targets.length) return h.showMsg("Không có câu [TL] nào bị nhận nhầm trong nhánh này.", "info");
    if (!confirm("Tìm thấy " + targets.length + " câu có nhãn [TL] đang bị lưu nhầm thành Đúng/Sai hoặc Điền ngắn. Chuyển toàn bộ về Tự luận ngay?")) return;
    const upd = {};
    const basePath = h.getBankPath().basePath;
    for (const [id, q] of targets) {
      const subParts = (q.type === "tf" && Array.isArray(q.tf_statements) && q.tf_statements.length)
        ? "<br/>" + q.tf_statements.map((st, si) => "<b>" + (st.key || "abcd"[si]) + ")</b> " + (st.html || "")).join("<br/>")
        : "";
      const cleanStem = String(q.stem_html || "").replace(/(?:<\/?b>|\s)*\[(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\](?:<\/?b>|\s)*/gi, " ").trim() + subParts;
      const p = basePath + "/" + id;
      upd[p + "/type"] = "essay";
      upd[p + "/stem_html"] = cleanStem;
      upd[p + "/tf_statements"] = [];
      upd[p + "/tf_answers"] = [];
      upd[p + "/essay_rubric"] = q.essay_rubric || q.hdg || "";
    }
    await update(ref(db), upd);
    h.showMsg("Đã sửa " + targets.length + " câu [TL] về đúng dạng Tự luận!", "ok");
    await h.reloadBank();
  };
})();
