import { db, ref, get, set, push, update } from "./firebase-core.js";
import { escapeHtml, writeAuditLog } from "./rbac.js";
import { QUESTION_TYPES, getQHierarchy } from "./question-registry.js";
import { offloadQuestionAssets, hydrateAssetsInElement } from "./asset-storage.js";
import { makeLineageId, computeQuestionFingerprints, analyzeDuplicates, scanExistingDuplicates } from "./qbank-dedup.js";
import { protectMathForHtml, hydrateSafeMath } from "./safe-math-renderer.js";
import {
  DEFAULT_QBANK_CONFIG, isSysAdmin, isAdminOrBoard, hasBankPerm,
  canApproveQuestion, canCreateTreeNode, canModifyTreeNode, loadQbankConfig, openDelegationModal
} from "./qbank-perms.js";

const byId = id => document.getElementById(id);
const META_KEY = "__meta_taxonomy";
const MAX_DEPTH = 4;

const st = {
  tier: "group",        // personal | group | school
  selMode: "ALL",       // ALL | NODE | UNASSIGNED
  selNodeId: "",
  qtype: "ALL",
  authorFilter: "ALL",
  batchKey: "ALL",
  collapsed: new Set(),
  cfg: { ...DEFAULT_QBANK_CONFIG }
};

let mounted = false;
let lastCacheRef = null;
let lastPathKey = "";
let taxNodes = []; // [{ id, name, parent_id, locked, created_by, order }]

function ctx() { return window.__esBankV46 || {}; }
function getUid() { const u = ctx().getCurrentUser ? ctx().getCurrentUser() : null; return u ? u.uid : ""; }
function getProf() { return ctx().getCurrentProfile ? ctx().getCurrentProfile() : null; }
function getAuthorName() {
  const p = getProf(), u = ctx().getCurrentUser ? ctx().getCurrentUser() : null;
  return (p && p.full_name) || (u && (u.displayName || u.email)) || "Giáo viên";
}
function getGS() {
  return {
    grade: byId("bGrade") ? byId("bGrade").value : "8",
    subject: byId("bSubject") ? byId("bSubject").value : "",
    track: byId("bTrack") ? byId("bTrack").value : "core"
  };
}
function getBasePathForTier(tier, grade, subj, track) {
  if (tier === "personal") return "mobile_qbank_personal/" + (getUid() || "anon") + "/" + grade + "/" + subj + "/" + track;
  return "mobile_qbank/" + grade + "/" + subj + "/" + track;
}
function getRawCache() { return ctx().getBankCache ? (ctx().getBankCache() || {}) : {}; }

function getTierEntries() {
  const raw = getRawCache();
  return Object.entries(raw).filter(([id, q]) => {
    if (id === META_KEY || !q || q.is_meta) return false;
    if (st.tier === "personal") return true;
    const qt = q.tier || "group";
    return st.tier === "school" ? qt === "school" : qt !== "school";
  });
}

function slugId(prefix, text) {
  const clean = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase().slice(0, 26);
  return prefix + "_" + (clean || "n") + "_" + Math.abs(hashSimple(text)).toString(36).slice(0, 5);
}
function hashSimple(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return h;
}
function newNodeId() { return "n_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6); }

function loadNodesFromCache() {
  const raw = getRawCache()[META_KEY];
  if (raw && Array.isArray(raw.nodes)) {
    taxNodes = raw.nodes
      .filter(n => n && n.id && n.name)
      .map((n, i) => ({
        id: String(n.id),
        name: String(n.name).trim(),
        parent_id: n.parent_id ? String(n.parent_id) : null,
        locked: Boolean(n.locked),
        created_by: String(n.created_by || ""),
        order: Number.isFinite(n.order) ? n.order : i
      }));
    return;
  }
  // Tu dong chuyen doi du lieu cay v4.6 cu (chapters -> nodes phang)
  const nodes = [];
  if (raw && Array.isArray(raw.chapters)) {
    for (const ch of raw.chapters) {
      if (!ch || !ch.name) continue;
      const cid = slugId("c", ch.name);
      nodes.push({ id: cid, name: String(ch.name).trim(), parent_id: null, locked: false, created_by: "", order: nodes.length });
      for (const ls of (ch.lessons || [])) {
        if (!ls || !ls.name) continue;
        const lid = slugId("l", ch.name + "::" + ls.name);
        nodes.push({ id: lid, name: String(ls.name).trim(), parent_id: cid, locked: false, created_by: "", order: nodes.length });
        const gps = [...new Set([...(ls.groups || []), ...(ls.sets || []), ...(ls.forms || [])].filter(Boolean))];
        for (const g of gps) {
          const gid = slugId("g", ch.name + "::" + ls.name + "::" + g);
          nodes.push({ id: gid, name: String(g).trim(), parent_id: lid, locked: false, created_by: "", order: nodes.length });
        }
      }
    }
  }
  taxNodes = nodes;
}

function buildTreeIndex(entries) {
  const byIdMap = new Map();
  const childrenMap = new Map();
  const addNode = n => {
    if (byIdMap.has(n.id)) return byIdMap.get(n.id);
    const copy = { ...n, directCnt: 0, totalCnt: 0, virtual: Boolean(n.virtual) };
    byIdMap.set(copy.id, copy);
    const pk = copy.parent_id || "__ROOT__";
    if (!childrenMap.has(pk)) childrenMap.set(pk, []);
    childrenMap.get(pk).push(copy);
    return copy;
  };
  taxNodes.forEach(addNode);

  const findChildByName = (parentId, name) => {
    const arr = childrenMap.get(parentId || "__ROOT__") || [];
    return arr.find(x => x.name.toLowerCase() === name.toLowerCase()) || null;
  };

  const qNodeMap = new Map();
  let unassignedCnt = 0;
  let activeTotal = 0;

  for (const [qid, q] of entries) {
    if (q.status === "archived") continue;
    activeTotal++;
    if (q.folder_id && byIdMap.has(q.folder_id)) {
      byIdMap.get(q.folder_id).directCnt++;
      qNodeMap.set(qid, q.folder_id);
      continue;
    }
    const h = getQHierarchy(q);
    if (h.isUnassigned || !h.path.length) {
      unassignedCnt++;
      qNodeMap.set(qid, "__UNASSIGNED__");
      continue;
    }
    let curParent = null, curId = "";
    for (let i = 0; i < Math.min(MAX_DEPTH, h.path.length); i++) {
      const seg = h.path[i];
      let ex = findChildByName(curParent, seg);
      if (!ex) {
        ex = addNode({ id: slugId("v" + i, (curParent || "r") + "::" + seg), name: seg, parent_id: curParent, locked: false, created_by: "", order: 999, virtual: true });
      }
      curParent = ex.id;
      curId = ex.id;
    }
    if (curId && byIdMap.has(curId)) {
      byIdMap.get(curId).directCnt++;
      qNodeMap.set(qid, curId);
    } else {
      unassignedCnt++;
      qNodeMap.set(qid, "__UNASSIGNED__");
    }
  }

  function calcTotals(parentKey) {
    const arr = childrenMap.get(parentKey) || [];
    arr.sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name, "vi"));
    let sum = 0;
    for (const n of arr) {
      n.totalCnt = n.directCnt + calcTotals(n.id);
      sum += n.totalCnt;
    }
    return sum;
  }
  calcTotals("__ROOT__");

  function getPathNames(nodeId) {
    const names = [];
    let cur = byIdMap.get(nodeId), guard = 0;
    while (cur && guard++ < 10) { names.unshift(cur.name); cur = cur.parent_id ? byIdMap.get(cur.parent_id) : null; }
    return names;
  }
  function getDepth(nodeId) { return getPathNames(nodeId).length; }
  function getDescendantSet(nodeId) {
    const setIds = new Set([nodeId]);
    const stack = [nodeId];
    while (stack.length) {
      const id = stack.pop();
      for (const ch of (childrenMap.get(id) || [])) {
        if (!setIds.has(ch.id)) { setIds.add(ch.id); stack.push(ch.id); }
      }
    }
    return setIds;
  }
  return { byIdMap, childrenMap, qNodeMap, unassignedCnt, activeTotal, getPathNames, getDepth, getDescendantSet };
}

function ensureCss() {
  if (byId("v48BankCss")) return;
  const s = document.createElement("style");
  s.id = "v48BankCss";
  s.textContent = [
    ".v48-top-bar{grid-template-columns:repeat(3,minmax(0,1fr)) !important;margin-bottom:10px !important}",
    ".v48-tier-bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;padding:8px 10px;background:#f1f5f9;border-radius:10px;border:1px solid #cbd5e1}",
    ".v48-tier-tabs{display:flex;flex-wrap:wrap;gap:6px}",
    ".v48-tier-btn{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:8px;padding:6px 12px;font-size:13px;font-weight:700;cursor:pointer}",
    ".v48-tier-btn.active{background:#1d4ed8;color:#fff;border-color:#1d4ed8}",
    ".v48-layout{display:grid;grid-template-columns:320px minmax(0,1fr);gap:16px;align-items:start}",
    "@media(max-width:980px){.v48-layout{grid-template-columns:1fr}}",
    ".v48-sidebar{background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:12px;position:sticky;top:12px;max-height:calc(100vh - 28px);overflow-y:auto}",
    ".v48-sb-head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid #e2e8f0}",
    ".v48-node{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:5px 7px;border-radius:8px;cursor:pointer;font-size:13px;color:#0f172a;transition:background .12s}",
    ".v48-node:hover{background:#e2e8f0}",
    ".v48-node.active{background:#dbeafe;color:#1d4ed8;font-weight:700}",
    ".v48-tgl{width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;color:#64748b;border:0;background:transparent;cursor:pointer;flex-shrink:0;padding:0}",
    ".v48-cnt{font-size:11px;font-weight:700;padding:1px 6px;border-radius:99px;background:#e2e8f0;color:#334155;flex-shrink:0}",
    ".v48-node.active .v48-cnt{background:#2563eb;color:#fff}",
    ".v48-acts{display:none;gap:2px;flex-shrink:0}",
    ".v48-node:hover .v48-acts,.v48-node.active .v48-acts{display:inline-flex}",
    ".v48-ic{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:5px;padding:1px 5px;font-size:11px;cursor:pointer;line-height:1.25}",
    ".v48-ic:hover{border-color:#2563eb;color:#1d4ed8;background:#eff6ff}",
    ".v48-ic-del:hover{border-color:#dc2626;color:#dc2626;background:#fef2f2}",
    ".v48-target-bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;border-radius:10px;margin-bottom:12px;font-size:13px}",
    ".v48-target-ok{background:#eff6ff;border:1.5px solid #3b82f6;color:#1e3a8a}",
    ".v48-target-warn{background:#fffbeb;border:1.5px solid #f59e0b;color:#92400e}",
    ".v48-inline-ed{background:#fff;border:1.5px solid #3b82f6;border-radius:9px;padding:8px;margin-bottom:8px}",
    ".v48-tools-box{background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:9px 12px;margin-bottom:12px;font-size:12.5px}",
    ".katex{font-size:1.03em !important}.katex-display .katex{font-size:1.12em !important}",
    ".v48-prov{margin-top:8px;padding-top:6px;border-top:1px dashed #e2e8f0;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:11.5px;color:#64748b}"
  ].join("\n");
  document.head.appendChild(s);
}

function mountShell() {
  if (mounted) return;
  const bGrade = byId("bGrade");
  if (!bGrade) return;
  const grid = bGrade.closest(".form-grid");
  const card = grid ? grid.parentElement : null;
  if (!grid || !card) return;
  mounted = true;
  ensureCss();

  grid.classList.add("v48-top-bar");
  ["bChapter", "bLesson", "bQSet", "bQForm"].forEach(id => {
    const el = byId(id);
    if (el && el.parentElement) el.parentElement.style.display = "none";
  });
  if (byId("btnOpenTaxonomyModal")) byId("btnOpenTaxonomyModal").style.display = "none";

  const siblings = [];
  let cur = grid.nextElementSibling;
  while (cur) { siblings.push(cur); cur = cur.nextElementSibling; }

  const tierBar = document.createElement("div");
  tierBar.id = "v48TierBar";
  tierBar.className = "v48-tier-bar";
  tierBar.innerHTML =
    '<div class="v48-tier-tabs">' +
      '<button type="button" class="v48-tier-btn" data-tier="personal">Kho Cá nhân</button>' +
      '<button type="button" class="v48-tier-btn active" data-tier="group">Kho Nhóm / Khối</button>' +
      '<button type="button" class="v48-tier-btn" data-tier="school">Kho Toàn trường</button>' +
    '</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">' +
      '<button type="button" id="v48BtnScanDup" class="btn btn-outline btn-sm">Quét trùng toàn kho</button>' +
      '<button type="button" id="v48BtnDeleg" class="btn btn-primary btn-sm" style="display:none">Phân công Thẩm định &amp; Chính sách</button>' +
    '</div>';
  card.appendChild(tierBar);

  const layout = document.createElement("div");
  layout.id = "v48Layout";
  layout.className = "v48-layout";
  layout.innerHTML =
    '<aside id="v48Sidebar" class="v48-sidebar">' +
      '<div class="v48-sb-head">' +
        '<div><b style="font-size:13.5px;color:#0f172a">Cây phân cấp</b><div style="font-size:11px;color:#64748b">Tối đa 4 cấp tự đặt tên</div></div>' +
        '<button type="button" id="v48BtnAddRoot" class="btn btn-primary btn-sm" style="padding:3px 9px;font-size:12px">+ Nhánh gốc</button>' +
      '</div>' +
      '<div id="v48InlineEditor" class="v48-inline-ed" style="display:none"></div>' +
      '<div id="v48TreeBody"></div>' +
    '</aside>' +
    '<div id="v48Main" class="v48-main">' +
      '<div id="v48TargetBar" class="v48-target-bar v48-target-warn"></div>' +
    '</div>';
  card.appendChild(layout);

  const mainEl = byId("v48Main");
  siblings.forEach(s => mainEl.appendChild(s));
  const saveBtn = byId("btnSaveBankImport");
  if (saveBtn && !byId("btnV48ClearPreview")) {
    const clr = document.createElement("button");
    clr.id = "btnV48ClearPreview";
    clr.type = "button";
    clr.className = "btn btn-outline";
    clr.style.cssText = "color:#b91c1c;border-color:#fca5a5";
    clr.textContent = "Hủy xem trước";
    saveBtn.insertAdjacentElement("afterend", clr);
    clr.onclick = () => {
      if (ctx().clearPendingImport) ctx().clearPendingImport();
      else {
        if (byId("bDocxFile")) byId("bDocxFile").value = "";
        if (byId("bankImportPreview")) byId("bankImportPreview").innerHTML = "";
      }
      if (ctx().showMsg) ctx().showMsg("Đã xóa khung xem trước tệp đề.", "info");
    };
  }

  const oldFilterEl = byId("bFilterChapter") ? byId("bFilterChapter").parentElement.parentElement : null;
  if (oldFilterEl) oldFilterEl.style.display = "none";

  // Bo sung trang thai cho duyet / bi tra ve / thung rac vao bStatusFilter
  const stSel = byId("bStatusFilter");
  if (stSel) {
    stSel.innerHTML =
      '<option value="all">Tất cả (trừ Thùng rác)</option>' +
      '<option value="approved">Đã duyệt</option>' +
      '<option value="pending">Chờ thẩm định</option>' +
      '<option value="draft">Nháp</option>' +
      '<option value="needs_review">Cần rà soát (Lỗi công thức)</option><option value="rejected">Bị trả về</option>' +
      '<option value="archived">Thùng rác (Xóa mềm)</option>';
    if (byId("bFilterType")) {
      const ft = byId("bFilterType");
      ft.innerHTML = '<option value="ALL">Tất cả loại câu</option>' +
        QUESTION_TYPES.map(t => '<option value="' + t.id + '">' + escapeHtml(t.label) + ' (' + t.short + ')</option>').join("");
      stSel.parentElement.appendChild(ft);
      ft.onchange = () => { st.qtype = ft.value; ctx().rerenderBankList(); };
    }
    const authSel = document.createElement("select");
    authSel.id = "v48AuthorFilter";
    authSel.style.cssText = "width:auto;max-width:190px;padding:6px 8px;font-size:12.5px";
    authSel.innerHTML = '<option value="ALL">Tất cả tác giả</option>';
    stSel.parentElement.appendChild(authSel);
    authSel.onchange = () => { st.authorFilter = authSel.value; ctx().rerenderBankList(); };
  }

  const listEl = byId("bankListContainer");
  if (listEl) {
    const tBox = document.createElement("div");
    tBox.id = "v48ToolsBox";
    tBox.className = "v48-tools-box";
    tBox.innerHTML =
      '<details id="v48ToolsDet">' +
        '<summary style="cursor:pointer;font-weight:700;color:#0f766e">Thao tác lô: Đẩy lên Nhóm/Trường • Chuyển nhánh • Dọn theo đợt nạp • Sửa [TL]</summary>' +
        '<div style="display:flex;flex-wrap:wrap;gap:7px;align-items:center;margin-top:8px">' +
          '<select id="v48BatchSel" style="width:auto;max-width:255px;padding:5px 8px;font-size:12.5px"><option value="ALL">Tất cả đang lọc</option></select>' +
          '<span style="color:#64748b">&rarr;</span>' +
          '<select id="v48MoveNode" style="width:auto;max-width:255px;padding:5px 8px;font-size:12.5px"><option value="">Chọn nhánh đích trên cây...</option></select>' +
          '<button type="button" id="v48BtnMove" class="btn btn-ok btn-sm">Chuyển nhánh</button>' +
          '<button type="button" id="v48BtnMoveSubject" class="btn btn-primary btn-sm" style="background:#0f766e;border-color:#0f766e">↪️ Chuyển Môn/Khối</button>' +
          '<button type="button" id="v48BtnPushGroup" class="btn btn-primary btn-sm">Đẩy lên Nhóm</button>' +
          '<button type="button" id="v48BtnPushSchool" class="btn btn-primary btn-sm" style="background:#7c3aed;border-color:#7c3aed">Đề xuất lên Trường</button>' +
          '<button type="button" id="v48BtnArchiveBatch" class="btn btn-danger btn-sm">Lưu trữ / Xóa nhóm</button>' +
          '<button type="button" id="v48BtnFixTl" class="btn btn-outline btn-sm">Sửa câu [TL]</button>' +
        '</div>' +
      '</details>';
    listEl.parentElement.insertBefore(tBox, listEl);
  }
}
async function persistNodes() { /*V483_PERSIST_TRY*/
  const { grade, subject, track } = getGS();
  const basePath = getBasePathForTier(st.tier, grade, subject, track);
  const payload = { is_meta: true, version: 2, updated_at: Date.now(), nodes: taxNodes };
  try {
    await set(ref(db, basePath + "/" + META_KEY), payload);
    getRawCache()[META_KEY] = payload;
    refreshAll();
    return true;
  } catch (e) {
    loadNodesFromCache();
    refreshAll();
    const msg = "Không lưu được Cây phân cấp (" + basePath + "): " + (e && e.message ? e.message : e);
    if (ctx().showMsg) ctx().showMsg(msg, "err"); else alert(msg);
    return false;
  }
}

function openInlineEditor(title, initVal, placeholder, onSave) {
  const box = byId("v48InlineEditor");
  if (!box) return;
  box.style.display = "block";
  box.innerHTML =
    '<div style="font-size:12px;font-weight:700;color:#1e3a8a;margin-bottom:5px">' + escapeHtml(title) + '</div>' +
    '<input id="v48EdInput" type="text" value="' + escapeHtml(initVal || "") + '" placeholder="' + escapeHtml(placeholder || "") + '" style="width:100%;padding:6px 8px;font-size:12.5px;margin-bottom:6px" />' +
    '<div style="display:flex;gap:6px;justify-content:flex-end">' +
      '<button type="button" id="v48EdCancel" class="btn btn-outline btn-sm" style="padding:3px 8px;font-size:12px">Hủy</button>' +
      '<button type="button" id="v48EdOk" class="btn btn-primary btn-sm" style="padding:3px 10px;font-size:12px">Lưu</button>' +
    '</div>';
  const inp = byId("v48EdInput");
  inp.focus(); inp.select();
  const close = () => { box.style.display = "none"; box.innerHTML = ""; };
  const submit = async () => {
    const val = (inp.value || "").trim();
    if (!val) return inp.focus();
    close();
    await onSave(val);
  };
  byId("v48EdCancel").onclick = close;
  byId("v48EdOk").onclick = submit;
  inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); submit(); } else if (e.key === "Escape") close(); };
}

function renderSidebar(idx) {
  const body = byId("v48TreeBody");
  if (!body) return;
  const { grade, subject } = getGS();
  const prof = getProf(), uid = getUid();
  const canCreate = st.tier === "personal" || canCreateTreeNode(prof, st.cfg, grade, subject);
  const canManage = st.tier === "personal" || hasBankPerm(prof, "manage_tree", grade, subject);
  if (byId("v48BtnAddRoot")) byId("v48BtnAddRoot").style.display = canCreate ? "" : "none";

  let html = '<div class="v48-node' + (st.selMode === "ALL" ? " active" : "") + '" data-sel-all="1">' +
    '<span>Tất cả câu hỏi</span><span class="v48-cnt">' + idx.activeTotal + '</span></div>';

  function renderBranch(parentKey, depth) {
    const arr = idx.childrenMap.get(parentKey) || [];
    for (const n of arr) {
      const kids = idx.childrenMap.get(n.id) || [];
      const hasKids = kids.length > 0;
      const isCol = st.collapsed.has(n.id);
      const isAct = st.selMode === "NODE" && st.selNodeId === n.id;
      const pad = 6 + (depth - 1) * 15;
      const fw = depth === 1 ? "700" : (depth === 2 ? "600" : "500");
      const canMod = st.tier === "personal" || canModifyTreeNode(prof, uid, n, st.cfg, grade, subject, n.totalCnt > 0 && n.created_by !== uid);
      const eId = escapeHtml(n.id), eNm = escapeHtml(n.name);

      let acts = "";
      if (canCreate && depth < MAX_DEPTH && (!n.locked || canManage)) {
        acts += '<button type="button" class="v48-ic" title="Thêm nhánh con" data-add-sub="' + eId + '">+</button>';
      }
      if (canMod) {
        acts += '<button type="button" class="v48-ic" title="Đổi tên" data-ren="' + eId + '">Sửa</button>';
        acts += '<button type="button" class="v48-ic v48-ic-del" title="Xóa nhánh khỏi cây" data-del="' + eId + '">Xóa</button>';
      }
      if (st.tier !== "personal" && canManage && !n.virtual) {
        acts += '<button type="button" class="v48-ic" title="' + (n.locked ? 'Mở khóa nhánh' : 'Khóa nhánh') + '" data-lck="' + eId + '">' + (n.locked ? 'Mở' : 'Khóa') + '</button>';
      }

      const tgl = hasKids
        ? '<button type="button" class="v48-tgl" data-tgl="' + eId + '">' + (isCol ? '&#9656;' : '&#9662;') + '</button>'
        : '<span class="v48-tgl" style="opacity:.45">&bull;</span>';
      const lockMark = n.locked ? ' <span style="font-size:10px;color:#b45309">[Khóa]</span>' : '';

      html += '<div class="v48-node' + (isAct ? " active" : "") + '" style="padding-left:' + pad + 'px;font-weight:' + fw + '" data-nid="' + eId + '">' +
        '<span style="display:inline-flex;align-items:center;gap:4px;min-width:0;overflow:hidden">' + tgl +
          '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + eNm + '">' + eNm + lockMark + '</span>' +
        '</span>' +
        '<span style="display:inline-flex;align-items:center;gap:4px">' +
          '<span class="v48-acts">' + acts + '</span>' +
          '<span class="v48-cnt">' + n.totalCnt + '</span>' +
        '</span></div>';
      if (hasKids && !isCol) renderBranch(n.id, depth + 1);
    }
  }
  renderBranch("__ROOT__", 1);

  if (idx.unassignedCnt > 0) {
    html += '<div style="border-top:1px dashed #cbd5e1;margin:8px 0 4px"></div>' +
      '<div class="v48-node' + (st.selMode === "UNASSIGNED" ? " active" : "") + '" data-sel-un="1" style="color:#b45309;font-weight:700">' +
      '<span>Chưa phân loại</span><span class="v48-cnt" style="background:#fef3c7;color:#92400e">' + idx.unassignedCnt + '</span></div>';
  }
  body.innerHTML = html;
  bindTreeEvents(body, idx);
}

function bindTreeEvents(body, idx) {
  const pick = (mode, nid) => {
    st.selMode = mode; st.selNodeId = nid || ""; st.batchKey = "ALL";
    if (byId("v48ToolsDet")) byId("v48ToolsDet").open = (mode === "UNASSIGNED");
    refreshAll();
    ctx().rerenderBankList();
  };
  body.querySelectorAll("[data-sel-all]").forEach(el => { el.onclick = () => pick("ALL", ""); });
  body.querySelectorAll("[data-sel-un]").forEach(el => { el.onclick = () => pick("UNASSIGNED", ""); });
  body.querySelectorAll("[data-tgl]").forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const id = b.dataset.tgl;
      if (st.collapsed.has(id)) st.collapsed.delete(id); else st.collapsed.add(id);
      renderSidebar(idx);
    };
  });
  body.querySelectorAll("[data-nid]").forEach(el => {
    el.onclick = e => {
      if (e.target.closest("button")) return;
      pick("NODE", el.dataset.nid);
    };
  });
  body.querySelectorAll("[data-add-sub]").forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const pid = b.dataset.addSub;
      const pNode = idx.byIdMap.get(pid);
      if (!pNode) return;
      openInlineEditor("Thêm nhánh con vào: " + pNode.name, "", "Tên nhánh mới (do bạn tự đặt)...", async val => {
        if (!taxNodes.some(x => x.id === pid)) {
          // Chuyen nhanh ao thanh nhanh that trong taxonomy
          let cur = pNode;
          const chain = [];
          while (cur) { chain.unshift(cur); cur = cur.parent_id ? idx.byIdMap.get(cur.parent_id) : null; }
          for (const c of chain) {
            if (!taxNodes.some(x => x.id === c.id)) {
              taxNodes.push({ id: c.id, name: c.name, parent_id: c.parent_id, locked: false, created_by: getUid(), order: taxNodes.length });
            }
          }
        }
        const dup = taxNodes.find(x => (x.parent_id || null) === pid && x.name.toLowerCase() === val.toLowerCase());
        if (dup) { alert("Nhánh '" + val + "' đã tồn tại cùng cấp."); return; }
        const nid = newNodeId();
        taxNodes.push({ id: nid, name: val, parent_id: pid, locked: false, created_by: getUid(), order: taxNodes.length });
        st.collapsed.delete(pid);
        st.selMode = "NODE"; st.selNodeId = nid;
        await persistNodes();
        ctx().rerenderBankList();
      });
    };
  });
  body.querySelectorAll("[data-ren]").forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const id = b.dataset.ren;
      const n = idx.byIdMap.get(id);
      if (!n) return;
      openInlineEditor("Đổi tên nhánh", n.name, "", async val => {
        if (val === n.name) return;
        const real = taxNodes.find(x => x.id === id);
        if (real) real.name = val;
        else taxNodes.push({ id, name: val, parent_id: n.parent_id, locked: false, created_by: getUid(), order: taxNodes.length });
        await persistNodes();
        // Cap nhat folder_path/topic cho cac cau truc tiep thuoc nhanh nay (nhe, chi metadata)
        const { grade, subject, track } = getGS();
        const base = getBasePathForTier(st.tier, grade, subject, track);
        const upd = {};
        const newIdx = buildTreeIndex(getTierEntries());
        for (const [qid, q] of getTierEntries()) {
          const nid = newIdx.qNodeMap.get(qid);
          if (nid && newIdx.getDescendantSet(id).has(nid)) {
            const pArr = newIdx.getPathNames(nid);
            upd[base + "/" + qid + "/folder_id"] = nid;
            upd[base + "/" + qid + "/folder_path"] = pArr;
            upd[base + "/" + qid + "/topic"] = pArr.join(" › ");
          }
        }
        if (Object.keys(upd).length) await update(ref(db), upd);
        await ctx().reloadBank();
      });
    };
  });
  body.querySelectorAll("[data-lck]").forEach(b => {
    b.onclick = async e => {
      e.stopPropagation();
      const real = taxNodes.find(x => x.id === b.dataset.lck);
      if (!real) return;
      real.locked = !real.locked;
      await persistNodes();
    };
  });
  function openDeleteBranchModal(n, idx) {
  const desc = idx.getDescendantSet(n.id);
  const qList = getTierEntries().filter(([qid, q]) => q.status !== "archived" && desc.has(idx.qNodeMap.get(qid)));
  const { grade, subject, track } = getGS();
  const base = getBasePathForTier(st.tier, grade, subject, track);
  const prof = getProf();
  const isHard = st.tier === "personal" || isSysAdmin(prof);
  const canDelQs = isHard || hasBankPerm(prof, "archive_q", grade, subject);

  const removeBranchOnly = async () => {
    taxNodes = taxNodes.filter(x => !desc.has(x.id));
    if (desc.has(st.selNodeId)) { st.selMode = "ALL"; st.selNodeId = ""; }
    await persistNodes();
    ctx().rerenderBankList();
  };

  if (!qList.length) {
    if (confirm("Xóa nhánh '" + n.name + "' khỏi Cây phân cấp?")) removeBranchOnly();
    return;
  }

  let m = byId("v48DelBranchModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v48DelBranchModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.65);z-index:9999;align-items:center;justify-content:center;padding:14px";
    document.body.appendChild(m);
  }
  m.style.display = "flex";
  m.innerHTML =
    '<div style="background:#fff;width:min(520px,100%);border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">' +
      '<h3 style="margin:0 0 8px;color:#991b1b">Xóa nhánh "' + escapeHtml(n.name) + '" (' + qList.length + ' câu hỏi)</h3>' +
      '<p style="font-size:13px;color:#334155;margin:0 0 14px;line-height:1.55">Nhánh này đang chứa <b>' + qList.length + ' câu hỏi</b>. Bạn muốn xử lý theo cách nào?</p>' +
      '<div style="display:flex;flex-direction:column;gap:8px">' +
        '<button type="button" id="v48DelOnlyBtn" class="btn btn-outline" style="text-align:left;padding:10px 12px"><b>1. Chỉ xóa tên nhánh</b> — giữ nguyên ' + qList.length + ' câu hỏi (chuyển về nhánh cha / Chưa phân loại)</button>' +
        (canDelQs
          ? '<button type="button" id="v48DelAllBtn" class="btn btn-danger" style="text-align:left;padding:10px 12px"><b>2. Xóa nhánh + ' + (isHard ? 'XÓA VĨNH VIỄN' : 'đưa vào Thùng rác') + ' toàn bộ ' + qList.length + ' câu hỏi</b></button>'
          : '<div style="font-size:12px;color:#b45309;padding:8px;background:#fffbeb;border-radius:8px">Bạn chưa được cấp quyền Lưu trữ/Xóa câu hỏi ở kho chung (chỉ có thể chọn mục 1 hoặc xóa câu Nháp của mình trong Thao tác lô).</div>') +
        '<button type="button" id="v48DelCancelBtn" class="btn btn-outline btn-sm" style="align-self:flex-end;margin-top:4px">Hủy</button>' +
      '</div></div>';

  byId("v48DelCancelBtn").onclick = () => { m.style.display = "none"; };
  byId("v48DelOnlyBtn").onclick = async () => { m.style.display = "none"; await removeBranchOnly(); };
  if (byId("v48DelAllBtn")) {
    byId("v48DelAllBtn").onclick = async () => {
      if (!confirm("Xác nhận lần cuối: " + (isHard ? "XÓA VĨNH VIỄN " : "Lưu trữ vào Thùng rác ") + qList.length + " câu hỏi thuộc '" + n.name + "'?")) return;
      m.style.display = "none";
      const upd = {};
      let cnt = 0;
      for (const [qid, q] of qList) {
        if (q.status === "sealed") continue;
        if (isHard) upd[base + "/" + qid] = null;
        else {
          upd[base + "/" + qid + "/status"] = "archived";
          upd[base + "/" + qid + "/archived_by_uid"] = getUid();
          upd[base + "/" + qid + "/archived_by_name"] = getAuthorName();
          upd[base + "/" + qid + "/archived_reason"] = "Xóa nhánh " + n.name;
          upd[base + "/" + qid + "/archived_at"] = Date.now();
        }
        cnt++;
      }
      if (Object.keys(upd).length) await update(ref(db), upd);
      taxNodes = taxNodes.filter(x => !desc.has(x.id));
      if (desc.has(st.selNodeId)) { st.selMode = "ALL"; st.selNodeId = ""; }
      await persistNodes();
      ctx().showMsg("Đã xóa nhánh '" + n.name + "' và xử lý " + cnt + " câu hỏi!", "ok");
      await ctx().reloadBank();
    };
  }
}

  body.querySelectorAll("[data-del]").forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const n = idx.byIdMap.get(b.dataset.del);
      if (n) openDeleteBranchModal(n, idx);
    };
  });
}

function renderTargetBar(idx) {
  const bar = byId("v48TargetBar");
  if (!bar) return;
  const tierLbl = st.tier === "personal" ? "Kho Cá nhân" : (st.tier === "school" ? "Kho Toàn trường" : "Kho Nhóm / Khối");
  if (st.selMode === "NODE" && st.selNodeId && idx.byIdMap.has(st.selNodeId)) {
    const names = idx.getPathNames(st.selNodeId);
    const crumbs = names.map(x => '<b>' + escapeHtml(x) + '</b>').join(' &rsaquo; ');
    bar.className = "v48-target-bar v48-target-ok";
    bar.innerHTML = '<div>[' + tierLbl + '] Đích nạp &amp; Đang xem: ' + crumbs + '</div>' +
      '<span class="badge" style="background:#1d4ed8;color:#fff">Sẵn sàng nạp đề vào nhánh này</span>';
  } else if (st.selMode === "UNASSIGNED") {
    bar.className = "v48-target-bar v48-target-warn";
    bar.innerHTML = '<div>[' + tierLbl + '] Đang xem <b>Chưa phân loại</b> — Mở mục <b>Thao tác lô</b> bên dưới để chuyển nhanh về đúng nhánh cây.</div>';
  } else {
    bar.className = "v48-target-bar v48-target-warn";
    bar.innerHTML = '<div>[' + tierLbl + '] Đang xem <b>Tất cả câu hỏi</b> — Bấm chọn 1 nhánh bất kỳ ở Cây bên trái để khóa đích nạp đề mới.</div>';
  }
}

function clusterBatches(entries) {
  const sorted = entries.slice().sort((a, b) => (b[1].created_at || 0) - (a[1].created_at || 0));
  const batches = [];
  for (const ent of sorted) {
    const q = ent[1];
    const bid = q.import_batch ? ("B:" + q.import_batch) : "";
    const ts = Number(q.created_at || 0);
    let grp = batches.find(b => (bid && b.bid === bid) || (!bid && !b.bid && Math.abs(b.ts - ts) <= 60000));
    if (!grp) { grp = { key: "BATCH_" + batches.length, bid, ts, file: q.source_file || "", items: [] }; batches.push(grp); }
    grp.items.push(ent);
  }
  return batches;
}

function filterBaseEntries(entries, idx) {
  const stF = byId("bStatusFilter") ? byId("bStatusFilter").value : "all";
  const descSet = (st.selMode === "NODE" && st.selNodeId) ? idx.getDescendantSet(st.selNodeId) : null;
  return entries.filter(([id, q]) => {
    if (id === META_KEY || !q || q.is_meta) return false;
    const qSt = q.status || "draft";
    if (stF === "all") { if (qSt === "archived") return false; }
    else if (stF === "needs_review") { if (!q.needs_review || qSt === "archived") return false; }
    else if (qSt !== stF) return false;
    if (st.qtype !== "ALL" && (q.type || "mc") !== st.qtype) return false;
    if (st.authorFilter !== "ALL" && (q.author_uid || "") !== st.authorFilter) return false;
    const nid = idx.qNodeMap.get(id) || "__UNASSIGNED__";
    if (st.selMode === "UNASSIGNED") return nid === "__UNASSIGNED__";
    if (st.selMode === "NODE" && descSet) return descSet.has(nid);
    return true;
  });
}

function applyFullFilter(entries) {
  const tierEntries = getTierEntries();
  const idx = buildTreeIndex(tierEntries);
  const base = filterBaseEntries(tierEntries, idx);
  if (st.batchKey === "ALL") return base;
  const batches = clusterBatches(base);
  const hit = batches.find(b => b.key === st.batchKey);
  if (!hit) return base;
  const idSet = new Set(hit.items.map(x => x[0]));
  return base.filter(([id]) => idSet.has(id));
}

function refreshToolbarControls(idx) {
  const authSel = byId("v48AuthorFilter");
  if (authSel) {
    const map = new Map();
    for (const [, q] of getTierEntries()) {
      if (q.author_uid) map.set(q.author_uid, q.author_name || q.author_email || q.author_uid.slice(0, 8));
    }
    const opts = ['<option value="ALL">Tất cả tác giả (' + map.size + ')</option>'];
    for (const [uid, nm] of map.entries()) opts.push('<option value="' + escapeHtml(uid) + '">' + escapeHtml(nm) + '</option>');
    authSel.innerHTML = opts.join("");
    if (st.authorFilter !== "ALL" && map.has(st.authorFilter)) authSel.value = st.authorFilter;
    else { st.authorFilter = "ALL"; authSel.value = "ALL"; }
  }

  const baseVis = filterBaseEntries(getTierEntries(), idx);
  const bSel = byId("v48BatchSel");
  if (bSel) {
    const batches = clusterBatches(baseVis);
    const fmt = ts => {
      if (!ts) return "Cũ";
      const d = new Date(ts), p = n => String(n).padStart(2, "0");
      return p(d.getDate()) + "/" + p(d.getMonth() + 1) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
    };
    const opts = ['<option value="ALL">Tất cả đang lọc (' + baseVis.length + ' câu)</option>'];
    batches.forEach((b, i) => {
      const f = b.file ? (" - " + b.file.slice(0, 24)) : "";
      opts.push('<option value="' + b.key + '">Đợt ' + (i + 1) + ': ' + fmt(b.ts) + ' (' + b.items.length + ' câu)' + escapeHtml(f) + '</option>');
    });
    bSel.innerHTML = opts.join("");
    if (batches.some(b => b.key === st.batchKey)) bSel.value = st.batchKey;
    else { st.batchKey = "ALL"; bSel.value = "ALL"; }
  }

  const mSel = byId("v48MoveNode");
  if (mSel) {
    const cur = mSel.value;
    const opts = ['<option value="">Chọn nhánh đích trên cây...</option>'];
    const walk = (pk, depth) => {
      for (const n of (idx.childrenMap.get(pk) || [])) {
        opts.push('<option value="' + escapeHtml(n.id) + '">' + "&nbsp;".repeat((depth - 1) * 3) + escapeHtml(n.name) + '</option>');
        walk(n.id, depth + 1);
      }
    };
    walk("__ROOT__", 1);
    mSel.innerHTML = opts.join("");
    if (cur && idx.byIdMap.has(cur)) mSel.value = cur;
  }

  if (byId("v48BtnPushGroup")) byId("v48BtnPushGroup").style.display = st.tier === "personal" ? "" : "none";
  if (byId("v48BtnPushSchool")) byId("v48BtnPushSchool").style.display = st.tier !== "school" ? "" : "none";
  if (byId("v48BtnDeleg")) byId("v48BtnDeleg").style.display = isAdminOrBoard(getProf()) ? "" : "none";
}

// ===== HOP KIEM TRA TRUNG 3 TANG TRUOC KHI LUU / DAY (v5.3: Tom tat diem lech + Nhay toi cho lech + Token Diff) =====
function fmtDedupRich(rawHtml, maxChars = 0) {
  let txt = String(rawHtml || "");
  if (maxChars > 0 && txt.length > maxChars && !txt.includes("<img") && !txt.includes("<table")) {
    let cut = txt.slice(0, maxChars);
    const dollars = (cut.match(/(?<!\\)\$/g) || []).length;
    if (dollars % 2 === 1) {
      const nextDollar = txt.indexOf("$", maxChars);
      if (nextDollar > 0 && nextDollar - maxChars < 160) cut = txt.slice(0, nextDollar + 1);
      else cut = cut.slice(0, cut.lastIndexOf("$"));
    }
    txt = cut + "…";
  }
  const protectedHtml = protectMathForHtml(txt);
  return protectedHtml.replace(/\r\n?/g, "\n").replace(/<br\s*\/?>\s*\n/gi, "<br/>").replace(/\n/g, "<br/>");
}

function normProtectedLine(line) {
  return String(line || "")
    .replace(/<es-math\b[^>]*b64="([^"]+)"[^>]*><\/es-math>/gi, " M:$1 ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokenizeProtectedLine(lineHtml) {
  return String(lineHtml || "").match(/<es-math\b[^>]*><\/es-math>|<[^>]+>|\s+|[^\s<]+/gi) || [];
}

function normTokKey(tok) {
  if (/^<es-math\b/i.test(tok)) {
    const m = tok.match(/b64="([^"]+)"/i);
    return m ? ("M:" + m[1]) : tok;
  }
  return tok.toLowerCase();
}

function highlightInlineTokenDiff(lineHtml, peerLines, side) {
  const toks = tokenizeProtectedLine(lineHtml);
  const wordKeys = toks.filter(t => !/^\s+$/.test(t) && (!/^</.test(t) || /^<es-math\b/i.test(t))).map(normTokKey);
  if (!wordKeys.length || !peerLines.length) return lineHtml;

  // Tim dong tuong dong nhat ben cot doi dien de chi to sang dung tu/cong thuc bi lech
  let bestPeerSet = null, bestScore = -1;
  for (const pl of peerLines) {
    const pToks = tokenizeProtectedLine(pl).filter(t => !/^\s+$/.test(t) && (!/^</.test(t) || /^<es-math\b/i.test(t))).map(normTokKey);
    const pSet = new Set(pToks);
    let hits = 0;
    for (const k of wordKeys) if (pSet.has(k)) hits++;
    const sc = hits / Math.max(1, Math.max(wordKeys.length, pSet.size));
    if (sc > bestScore) { bestScore = sc; bestPeerSet = pSet; }
  }
  if (!bestPeerSet || bestScore < 0.25) return lineHtml;

  const bg = side === "new" ? "#86efac" : "#fca5a5";
  const fg = side === "new" ? "#14532d" : "#7f1d1d";
  return toks.map(t => {
    if (/^\s+$/.test(t)) return t;
    if (/^</.test(t) && !/^<es-math\b/i.test(t)) return t;
    if (!bestPeerSet.has(normTokKey(t))) {
      return '<mark class="v53-diff-tok" style="background:' + bg + ';color:' + fg + ';padding:0 3px;border-radius:4px;font-weight:700">' + t + '</mark>';
    }
    return t;
  }).join("");
}

function renderDiffRichLines(rawHtml, peerRawHtml, side = "old") {
  const s = String(rawHtml || "");
  if (!s) return "";
  if (!peerRawHtml || /<table\b/i.test(s) || /<table\b/i.test(String(peerRawHtml))) {
    return fmtDedupRich(s, 0);
  }
  const pSelf = protectMathForHtml(s).replace(/\r\n?/g, "\n");
  const pPeer = protectMathForHtml(String(peerRawHtml || "")).replace(/\r\n?/g, "\n");
  const peerLines = pPeer.split(/<br\s*\/?>|\n/i).map(x => x.trim()).filter(Boolean);
  const peerSet = new Set(peerLines.map(normProtectedLine).filter(Boolean));
  const lines = pSelf.split(/<br\s*\/?>|\n/i);
  const diffBg = side === "new" ? "#dcfce7" : "#fee2e2";
  const diffBd = side === "new" ? "#16a34a" : "#ef4444";

  return lines.map(ln => {
    const t = ln.trim();
    if (!t) return "";
    const key = normProtectedLine(t);
    const isDiff = key && !peerSet.has(key);
    if (isDiff) {
      const inner = highlightInlineTokenDiff(t, peerLines, side);
      return '<div class="v52-diff-line v53-diff-target" style="background:' + diffBg + ';border-left:3.5px solid ' + diffBd + ';padding:3px 7px;border-radius:5px;margin:4px 0">' + inner + '</div>';
    }
    return '<div style="margin:2px 0">' + t + '</div>';
  }).join("");
}

function buildRawDiffPreviewHtml(oldStr, newStr) {
  const a = String(oldStr || "");
  const b = String(newStr || "");
  if (a === b) {
    return '<div style="padding:7px 10px;border-radius:7px;background:#f0fdf4;border:1px solid #86efac;color:#166534;font-size:12px">✅ Hai bên giống hệt nhau 100% cả mã gốc (chỉ khác dấu vân tay cũ trong kho) — bạn nên chọn <b>Giữ bản trong kho</b>.</div>';
  }
  let pref = 0;
  const minLen = Math.min(a.length, b.length);
  while (pref < minLen && a[pref] === b[pref]) pref++;
  let suf = 0;
  while (suf < (minLen - pref) && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const ctxA = Math.max(0, pref - 45);
  const aMidEnd = Math.max(pref, a.length - suf);
  const bMidEnd = Math.max(pref, b.length - suf);
  const aView = escapeHtml(a.slice(ctxA, pref)) + '<mark style="background:#fca5a5;color:#7f1d1d;font-weight:700;padding:0 3px;border-radius:3px">' + escapeHtml(a.slice(pref, aMidEnd) || "(trống)") + '</mark>' + escapeHtml(a.slice(aMidEnd, aMidEnd + 45));
  const bView = escapeHtml(b.slice(ctxA, pref)) + '<mark style="background:#86efac;color:#14532d;font-weight:700;padding:0 3px;border-radius:3px">' + escapeHtml(b.slice(pref, bMidEnd) || "(trống)") + '</mark>' + escapeHtml(b.slice(bMidEnd, bMidEnd + 45));
  return '<div style="padding:8px 10px;border-radius:8px;background:#fff7ed;border:1px solid #fdba74;font-size:12px">' +
    '<div style="font-weight:700;color:#9a3412;margin-bottom:5px">🔎 Điểm khác đầu tiên ở mã gốc (ký tự thứ ' + (pref + 1) + '):</div>' +
    '<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;font-family:monospace;font-size:11.5px;overflow-wrap:anywhere">' +
      '<div style="background:#fff;border:1px solid #fecaca;padding:6px 8px;border-radius:6px"><b>Mã trong kho:</b><br/>' + aView + '</div>' +
      '<div style="background:#fff;border:1px solid #bbf7d0;padding:6px 8px;border-radius:6px"><b>Mã bản mới:</b><br/>' + bView + '</div>' +
    '</div></div>';
}
function summarizeConflictDiff(oldQ, newQ) {
  if (!oldQ || !newQ) return "Lệch đáp án giữa bản cũ và bản mới.";
  const type = newQ.type || oldQ.type || "mc";
  const letters = ["A", "B", "C", "D", "E", "F"];
  if (type === "mc") {
    const oi = Number(oldQ.correct_index), ni = Number(newQ.correct_index);
    const parts = [];
    if (oi !== ni) parts.push("Đáp án đúng: Kho [" + (letters[oi] || "?") + "] ↔ Mới [" + (letters[ni] || "?") + "]");
    const oOpts = Array.isArray(oldQ.options) ? oldQ.options : [];
    const nOpts = Array.isArray(newQ.options) ? newQ.options : [];
    const diffLetters = [];
    for (let i = 0; i < Math.max(oOpts.length, nOpts.length); i++) {
      if (normProtectedLine(protectMathForHtml(oOpts[i] || "")) !== normProtectedLine(protectMathForHtml(nOpts[i] || ""))) {
        diffLetters.push(letters[i] || (i + 1));
      }
    }
    if (diffLetters.length) parts.push("Khác nội dung phương án: " + diffLetters.join(", "));
    return parts.join(" • ") || "Khác chi tiết đáp án / [HDG]";
  }
  if (type === "tf") {
    const oA = Array.isArray(oldQ.tf_answers) ? oldQ.tf_answers : [];
    const nA = Array.isArray(newQ.tf_answers) ? newQ.tf_answers : [];
    const diffs = [];
    for (let i = 0; i < Math.max(oA.length, nA.length); i++) {
      if (Boolean(oA[i]) !== Boolean(nA[i])) {
        diffs.push("abcd"[i] + ") [Kho: " + (oA[i] ? "ĐÚNG" : "SAI") + " ↔ Mới: " + (nA[i] ? "ĐÚNG" : "SAI") + "]");
      }
    }
    return diffs.length ? ("Lệch ý Đ/S: " + diffs.join(", ")) : "Khác nội dung ý Đ/S hoặc [HDG]";
  }
  if (type === "short") {
    return "Đáp án điền ngắn: Kho [" + (oldQ.short_answer || "trống") + "] ↔ Mới [" + (newQ.short_answer || "trống") + "]";
  }
  // Essay
  const oLines = protectMathForHtml(oldQ.essay_rubric || oldQ.hdg || "").replace(/\r\n?/g, "\n").split(/<br\s*\/?>|\n/i).map(normProtectedLine).filter(Boolean);
  const nLines = protectMathForHtml(newQ.essay_rubric || newQ.hdg || "").replace(/\r\n?/g, "\n").split(/<br\s*\/?>|\n/i).map(normProtectedLine).filter(Boolean);
  const oSet = new Set(oLines), nSet = new Set(nLines);
  const diffOld = oLines.filter(x => !nSet.has(x)).length;
  const diffNew = nLines.filter(x => !oSet.has(x)).length;
  const totalDiff = Math.max(diffOld, diffNew);
  if (totalDiff > 0) return "Khác " + totalDiff + " dòng trong Biểu điểm / Lời giải (đã tô nền & bôi màu từ khác)";
  return "Nội dung hiển thị tương đương — chỉ khác nhẹ mã LaTeX / dấu cách (nên giữ bản trong kho)";
}

function renderDedupAnswerBlock(q, peerQ = null, side = "old") {
  if (!q) return "";
  const type = q.type || "mc";
  let out = "";
  if (type === "mc") {
    const letters = ["A", "B", "C", "D", "E", "F"];
    const opts = Array.isArray(q.options) ? q.options : [];
    const peerIdx = peerQ ? Number(peerQ.correct_index) : -1;
    out = '<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">' + opts.map((o, i) => {
      const isAns = i === Number(q.correct_index);
      const isDiffAns = peerQ && (isAns !== (i === peerIdx));
      const bd = isDiffAns ? '#ef4444' : (isAns ? '#16a34a' : '#e2e8f0');
      const bg = isDiffAns ? (isAns ? '#bbf7d0' : '#fee2e2') : (isAns ? '#dcfce7' : '#fff');
      return '<div class="' + (isDiffAns ? 'v53-diff-target ' : '') + '" style="padding:5px 8px;border-radius:7px;font-size:12.5px;border:' + (isDiffAns ? '2px' : '1px') + ' solid ' + bd + ';background:' + bg + ';overflow-wrap:anywhere">' +
        '<b>' + (letters[i] || (i + 1)) + '.</b> ' + fmtDedupRich(o, 0) +
        (isAns ? ' <span class="badge" style="background:#15803d;color:#fff;font-size:10.5px;margin-left:5px">✔ ĐÁP ÁN</span>' : '') +
        (isDiffAns ? ' <span class="badge badge-danger" style="font-size:10.5px;margin-left:4px">⚡ LỆCH</span>' : '') +
      '</div>';
    }).join("") + '</div>';
  } else if (type === "tf") {
    const sts = Array.isArray(q.tf_statements) ? q.tf_statements : [];
    const ans = Array.isArray(q.tf_answers) ? q.tf_answers : [];
    const peerAns = (peerQ && Array.isArray(peerQ.tf_answers)) ? peerQ.tf_answers : null;
    out = '<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">' + sts.map((st, i) => {
      const isT = Boolean(ans[i]);
      const diff = peerAns && (Boolean(peerAns[i]) !== isT);
      return '<div class="' + (diff ? 'v53-diff-target' : '') + '" style="padding:5px 8px;border-radius:7px;font-size:12.5px;border:' + (diff ? '2px solid #ef4444' : '1px solid #e2e8f0') + ';background:' + (diff ? '#fef2f2' : '#fff') + ';overflow-wrap:anywhere">' +
        '<b>' + escapeHtml((st && st.key) || "abcd"[i] || "") + ')</b> ' + fmtDedupRich((st && st.html) || "", 0) +
        ' <span class="badge" style="background:' + (isT ? '#15803d' : '#b91c1c') + ';color:#fff;font-size:10.5px;margin-left:5px">' + (isT ? 'ĐÚNG' : 'SAI') + '</span>' +
        (diff ? ' <span class="badge badge-danger" style="font-size:10.5px;margin-left:4px">⚡ LỆCH!</span>' : '') +
      '</div>';
    }).join("") + '</div>';
  } else if (type === "short") {
    const keyTxt = q.short_answer || (Array.isArray(q.short_answers) ? q.short_answers.join(" | ") : "(trống)");
    const diff = peerQ && String(peerQ.short_answer || "").trim() !== String(q.short_answer || "").trim();
    out = '<div class="' + (diff ? 'v53-diff-target' : '') + '" style="margin-top:6px;padding:6px 9px;border-radius:7px;background:' + (diff ? '#fef2f2' : '#dcfce7') + ';border:' + (diff ? '2px solid #ef4444' : '1px solid #16a34a') + ';font-size:12.5px;overflow-wrap:anywhere"><b>Đáp án điền ngắn:</b> <code>' + escapeHtml(keyTxt) + '</code>' + (diff ? ' <span class="badge badge-danger" style="font-size:10.5px;margin-left:5px">⚡ LỆCH</span>' : '') + '</div>';
  } else {
    const rub = q.essay_rubric || q.hdg || "";
    const peerRub = peerQ ? (peerQ.essay_rubric || peerQ.hdg || "") : "";
    const rubHtml = peerQ ? renderDiffRichLines(rub, peerRub, side) : fmtDedupRich(rub, 0);
    out = rub ? '<div style="margin-top:6px;padding:8px 10px;border-radius:7px;background:#f5f3ff;border:1px solid #c4b5fd;font-size:12.5px;line-height:1.6;overflow-wrap:anywhere"><b>Biểu điểm / Lời giải (toàn văn):</b><div class="v52-full-rubric" style="margin-top:4px">' + rubHtml + '</div></div>' : "";
  }
  if (type !== "essay" && q.hdg) {
    const peerHdg = peerQ ? (peerQ.hdg || "") : "";
    const hdgHtml = peerQ ? renderDiffRichLines(q.hdg, peerHdg, side) : fmtDedupRich(q.hdg, 0);
    out += '<details style="margin-top:6px;font-size:12px"><summary style="cursor:pointer;color:#1d4ed8;font-weight:600">Xem toàn bộ [HDG] đối chiếu</summary><div style="margin-top:4px;padding:7px 9px;background:#f8fafc;border-radius:6px;border:1px dashed #cbd5e1;line-height:1.6;overflow-wrap:anywhere">' + hdgHtml + '</div></details>';
  }
  return out;
}

function openDedupReviewModal(title, analyzed, onConfirm, opts = {}) {
  let m = byId("v48DedupModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v48DedupModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.68);z-index:9999;align-items:center;justify-content:center;padding:10px;box-sizing:border-box";
    document.body.appendChild(m);
  }
  const allowReplace = opts.allowReplace !== false;
  const uniques = analyzed.filter(x => x.status === "unique");
  const variants = analyzed.filter(x => x.status === "variant");
  const exactDups = analyzed.filter(x => x.status === "exact_dup" || x.status === "lineage_dup" || x.status === "near_dup");
  const conflicts = analyzed.filter(x => x.status === "ans_conflict");

  // 1. Nhom LECH DAP AN: Tom tat diem lech + nut Nhay toi cho lech + so khop 2 cot toan van + Token Diff
  const conflictHtml = conflicts.length
    ? '<div style="margin-bottom:14px">' +
        '<div style="font-weight:700;font-size:13px;color:#b91c1c;margin-bottom:8px">⚠️ ' + conflicts.length + ' câu TRÙNG ĐỀ NHƯNG LỆCH ĐÁP ÁN / BIỂU ĐIỂM — Bấm "🎯 Tới chỗ lệch" để nhảy thẳng tới vị trí khác nhau:</div>' +
        conflicts.map(x => {
          const oldQ = x.match && x.match.q;
          const canRepThis = allowReplace && Boolean(x.match && x.match.id);
          const oldSt = oldQ ? (oldQ.status || "draft") : "";
          const oldAuthor = oldQ ? (oldQ.author_name || oldQ.author_email || "") : "";
          const diffSummary = summarizeConflictDiff(oldQ, x.q);
          return '<div class="v52-conf-card" data-conf-idx="' + x.idx + '" style="border:1.5px solid #ef4444;border-radius:11px;padding:0 12px 12px;margin-bottom:12px;background:#fff">' +
            '<div style="position:sticky;top:0;z-index:5;background:#fff;padding:10px 0 8px;margin-bottom:8px;border-bottom:1px solid #fee2e2">' +
              '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">' +
                '<b style="color:#991b1b;font-size:13px">Câu ' + (x.idx + 1) + ' — ' + escapeHtml(x.note) + '</b>' +
                '<div style="display:flex;flex-wrap:wrap;gap:6px;font-size:12.5px;align-items:center">' +
                  '<button type="button" class="btn btn-outline btn-sm" data-v53-jump-diff="' + x.idx + '" style="border-color:#d97706;color:#92400e;background:#fffbeb;padding:3px 9px;font-size:12px">🎯 Tới chỗ lệch</button>' +
                  '<label style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:8px;background:#eff6ff;border:1px solid #93c5fd;cursor:pointer;margin:0;font-weight:600;color:#1e3a8a">' +
                    '<input type="radio" name="v52_conf_' + x.idx + '" value="keep_old" checked style="width:auto;margin:0" /> 🛡️ Giữ bản trong kho' +
                  '</label>' +
                  (canRepThis
                    ? '<label style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:8px;background:#f0fdf4;border:1px solid #86efac;cursor:pointer;margin:0;font-weight:600;color:#166534">' +
                        '<input type="radio" name="v52_conf_' + x.idx + '" value="use_new" style="width:auto;margin:0" /> ✅ Lấy bản mới (cập nhật câu cũ)' +
                      '</label>'
                    : '<span style="font-size:11.5px;color:#64748b">(Không đủ quyền ghi đè câu cũ ở kho đích)</span>') +
                '</div>' +
              '</div>' +
              '<div class="v53-diff-summary" style="margin-top:6px;padding:5px 9px;border-radius:7px;background:#fef2f2;border:1px solid #fecaca;font-size:12px;color:#991b1b;font-weight:600">🔍 Điểm lệch: ' + escapeHtml(diffSummary) + '</div>' +
              '<div class="v53-raw-diff-slot" style="margin-top:6px;display:none"></div>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px">' +
              '<div style="min-width:0;overflow-wrap:anywhere;background:#f8fafc;border:1px solid #cbd5e1;border-radius:9px;padding:9px 10px">' +
                '<div style="font-size:11.5px;font-weight:700;color:#1e3a8a;margin-bottom:5px">🏛️ ĐANG CÓ TRONG KHO (' + escapeHtml(oldSt) + (oldAuthor ? ' • ' + escapeHtml(oldAuthor) : '') + ')</div>' +
                '<div style="font-size:13px;line-height:1.58;overflow-x:auto">' + fmtDedupRich(oldQ ? oldQ.stem_html : "", 0) + '</div>' +
                renderDedupAnswerBlock(oldQ, x.q, "old") +
              '</div>' +
              '<div style="min-width:0;overflow-wrap:anywhere;background:#fffbeb;border:1px solid #fcd34d;border-radius:9px;padding:9px 10px">' +
                '<div style="font-size:11.5px;font-weight:700;color:#92400e;margin-bottom:5px">📄 BẢN MỚI ĐANG NẠP</div>' +
                '<div style="font-size:13px;line-height:1.58;overflow-x:auto">' + fmtDedupRich(x.q.stem_html, 0) + '</div>' +
                renderDedupAnswerBlock(x.q, oldQ, "new") +
              '</div>' +
            '</div>' +
          '</div>';
        }).join("") +
      '</div>'
    : "";

  const variantHtml = variants.length
    ? '<details open style="border:1px solid #eab308;background:#fefce8;border-radius:10px;padding:9px 12px;margin-bottom:12px">' +
        '<summary style="cursor:pointer;font-weight:700;font-size:13px;color:#854d0e">🟡 ' + variants.length + ' câu BIẾN THỂ ĐỔI SỐ (mặc định tự nạp thêm làm câu biến thể)</summary>' +
        '<div style="margin-top:8px">' + variants.map(x =>
          '<label style="display:flex;align-items:flex-start;gap:8px;padding:7px 9px;background:#fff;border:1px solid #fde047;border-radius:8px;margin-bottom:6px;cursor:pointer">' +
            '<input type="checkbox" class="v52-var-chk" data-var-idx="' + x.idx + '" checked style="width:16px;height:16px;margin-top:2px;flex-shrink:0" />' +
            '<div style="flex:1;min-width:0;font-size:12.5px;overflow-wrap:anywhere"><b>Câu ' + (x.idx + 1) + '</b> — ' + escapeHtml(x.note) +
              '<div style="margin-top:3px">' + fmtDedupRich(x.q.stem_html, 0) + '</div></div>' +
          '</label>'
        ).join("") + '</div>' +
      '</details>'
    : "";

  const dupHtml = exactDups.length
    ? '<details id="v52ExactDupDetails" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:10px;padding:9px 12px;margin-bottom:10px">' +
        '<summary style="cursor:pointer;font-weight:700;font-size:13px;color:#334155">⏭️ Tự động bỏ qua ' + exactDups.length + ' câu TRÙNG HOÀN TOÀN (giữ nguyên bản trong kho — bấm để xem danh sách)</summary>' +
        '<div style="margin-top:8px;max-height:220px;overflow:auto">' + exactDups.map(x =>
          '<div style="padding:5px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;overflow-wrap:anywhere"><b>Câu ' + (x.idx + 1) + ':</b> ' + fmtDedupRich(x.q.stem_html, 180) + ' <span style="color:#64748b">(' + escapeHtml(x.note) + ')</span></div>'
        ).join("") + '</div>' +
      '</details>'
    : "";

  m.style.display = "flex";
  m.innerHTML =
    '<div id="v52DedupBox" style="background:#fff;width:min(1120px,calc(100vw - 24px));max-width:100%;max-height:94vh;box-sizing:border-box;display:flex;flex-direction:column;border-radius:14px;padding:14px 16px;box-shadow:0 24px 60px rgba(0,0,0,.4);overflow:hidden">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:10px">' +
        '<div style="min-width:0;flex:1"><h3 style="margin:0 0 6px;color:#1e3a8a;font-size:16px;overflow-wrap:anywhere">' + escapeHtml(title) + '</h3>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;font-size:12px">' +
          '<span class="badge" style="background:#dcfce7;color:#166534">+' + uniques.length + ' câu mới (tự nạp)</span>' +
          '<span class="badge" style="background:#fef9c3;color:#854d0e">' + variants.length + ' biến thể đổi số</span>' +
          '<span class="badge" style="background:#e2e8f0;color:#334155">⏭️ ' + exactDups.length + ' trùng hoàn toàn (tự bỏ qua)</span>' +
          (conflicts.length ? '<span class="badge badge-danger">⚠️ ' + conflicts.length + ' LỆCH ĐÁP ÁN (so khớp 2 cột)</span>' : '') +
        '</div></div>' +
        '<button type="button" id="v48DdCloseTop" class="btn btn-outline btn-sm" style="width:auto;white-space:nowrap;flex-shrink:0">Đóng</button>' +
      '</div>' +
      '<div id="v53DedupScroll" style="flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding-right:6px">' + conflictHtml + variantHtml + dupHtml + '</div>' +
      '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding-top:10px;margin-top:8px;border-top:1px solid #e2e8f0">' +
        '<div id="v52DdActionSummary" style="font-size:12.5px;color:#334155;font-weight:600"></div>' +
        '<div style="display:flex;gap:8px;flex-shrink:0">' +
          '<button type="button" id="v48DdCancel" class="btn btn-outline btn-sm">Hủy</button>' +
          '<button type="button" id="v48DdOk" class="btn btn-ok btn-sm"></button>' +
        '</div>' +
      '</div></div>';

  hydrateAssetsInElement(m);
  hydrateSafeMath(m, window.katex);

  // Nut "Toi cho lech" (v5.3.1): cuon dung #v53DedupScroll tru thanh sticky, xoay vong 1/N, mo details hoac hien Raw Diff
  const scrollBox = byId("v53DedupScroll");
  const confByIdx = new Map(conflicts.map(x => [String(x.idx), x]));
  m.querySelectorAll("[data-v53-jump-diff]").forEach(btn => {
    btn.dataset.v53Cursor = "0";
    btn.onclick = () => {
      const idxKey = btn.dataset.v53JumpDiff;
      const card = m.querySelector('.v52-conf-card[data-conf-idx="' + idxKey + '"]');
      if (!card) return;
      card.querySelectorAll("details").forEach(d => {
        if (d.querySelector(".v53-diff-target")) d.open = true;
      });
      const targets = Array.from(card.querySelectorAll(".v53-diff-target"));
      if (targets.length) {
        const cur = Number(btn.dataset.v53Cursor || "0") % targets.length;
        const target = targets[cur];
        btn.dataset.v53Cursor = String((cur + 1) % targets.length);
        btn.textContent = "🎯 Tới chỗ lệch (" + (cur + 1) + "/" + targets.length + ")";
        if (scrollBox) {
          const sbRect = scrollBox.getBoundingClientRect();
          const tRect = target.getBoundingClientRect();
          const stickyH = (card.firstElementChild && card.firstElementChild.getBoundingClientRect().height) || 90;
          const nextTop = scrollBox.scrollTop + (tRect.top - sbRect.top) - stickyH - 18;
          scrollBox.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" });
        } else {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        target.style.boxShadow = "0 0 0 3px #2563eb, 0 0 0 6px rgba(245,158,11,.45)";
        setTimeout(() => { if (target) target.style.boxShadow = ""; }, 1800);
        return;
      }
      // Khong co dong hien thi lech -> hien thi ngay o so sanh ma LaTeX goc (khong bao gio im lang!)
      const slot = card.querySelector(".v53-raw-diff-slot");
      const rec = confByIdx.get(idxKey);
      if (slot && rec) {
        const oldQ = (rec.match && rec.match.q) || {};
        const newQ = rec.q || {};
        const oldTxt = (oldQ.type === "essay" ? (oldQ.essay_rubric || oldQ.hdg) : (oldQ.hdg || oldQ.stem_html)) || "";
        const newTxt = (newQ.type === "essay" ? (newQ.essay_rubric || newQ.hdg) : (newQ.hdg || newQ.stem_html)) || "";
        slot.style.display = "block";
        slot.innerHTML = buildRawDiffPreviewHtml(oldTxt, newTxt);
        btn.textContent = "🔎 Đã mở so mã gốc";
      }
    };
  });

  const computeSelection = () => {
    const chosenVarIds = new Set();
    m.querySelectorAll(".v52-var-chk:checked").forEach(c => chosenVarIds.add(Number(c.dataset.varIdx)));
    const replaceIds = new Set();
    conflicts.forEach(x => {
      const checked = m.querySelector('input[name="v52_conf_' + x.idx + '"]:checked');
      if (checked && checked.value === "use_new") replaceIds.add(x.idx);
    });
    const toInsert = analyzed.filter(x => x.status === "unique" || chosenVarIds.has(x.idx));
    const toReplace = conflicts.filter(x => replaceIds.has(x.idx));
    return { toInsert, toReplace };
  };

  const refreshFooter = () => {
    const { toInsert, toReplace } = computeSelection();
    const sumEl = byId("v52DdActionSummary");
    const okBtn = byId("v48DdOk");
    const totalSkip = analyzed.length - toInsert.length - toReplace.length;
    if (toInsert.length === 0 && toReplace.length === 0) {
      sumEl.textContent = "Giữ nguyên 100% câu đang có trong kho (bỏ qua " + totalSkip + " câu trùng / giữ bản cũ).";
      okBtn.textContent = "Đóng (Không thay đổi kho)";
    } else {
      const parts = [];
      if (toInsert.length) parts.push("Nạp mới " + toInsert.length + " câu");
      if (toReplace.length) parts.push("Cập nhật " + toReplace.length + " câu lệch đáp án");
      if (totalSkip) parts.push("Bỏ qua " + totalSkip + " trùng");
      sumEl.textContent = parts.join(" • ");
      okBtn.textContent = "✅ Xác nhận (" + (toInsert.length ? ("+" + toInsert.length + " mới") : "") + (toInsert.length && toReplace.length ? ", " : "") + (toReplace.length ? ("cập nhật " + toReplace.length) : "") + ")";
    }
  };

  m.querySelectorAll('input[type="radio"], .v52-var-chk').forEach(inp => { inp.onchange = refreshFooter; });
  refreshFooter();

  const closeModal = () => { m.style.display = "none"; };
  byId("v48DdCancel").onclick = closeModal;
  byId("v48DdCloseTop").onclick = closeModal;
  byId("v48DdOk").onclick = async () => {
    const sel = computeSelection();
    m.style.display = "none";
    await onConfirm(sel);
  };
}

// ===== LUU DE IMPORT VAO DUNG KHO + NHANH + LOC TRUNG + CAP NHAT LECH DAP AN + TACH ANH =====
async function savePendingImport({ validQs, grade, subj, track, trackName, fileName }) {
  const h = ctx();
  const idx = buildTreeIndex(getTierEntries());
  if (st.selMode !== "NODE" || !st.selNodeId || !idx.byIdMap.has(st.selNodeId)) {
    return h.showMsg("Hãy bấm chọn 1 nhánh trên Cây phân cấp bên trái (hoặc bấm + Nhánh gốc) trước khi Lưu vào Ngân hàng.", "warn");
  }
  const node = idx.byIdMap.get(st.selNodeId);
  if (node.locked && !hasBankPerm(getProf(), "manage_tree", grade, subj)) {
    return h.showMsg("Nhánh '" + node.name + "' đang bị Khóa, không thể nạp thêm câu hỏi.", "warn");
  }
  const folderPath = idx.getPathNames(st.selNodeId);
  const analyzed = await analyzeDuplicates(validQs, getTierEntries());
  const hasFlag = analyzed.some(x => x.status !== "unique");

  const uid = getUid(), prof = getProf(), aName = getAuthorName();
  const apprCheck = canApproveQuestion(prof, uid, { author_uid: uid }, st.tier, grade, subj, st.cfg);
  const canReplaceInTier = st.tier === "personal" || apprCheck.ok || isSysAdmin(prof) || isAdminOrBoard(prof);

  const doCommit = async selection => {
    const toInsert = Array.isArray(selection) ? selection : ((selection && selection.toInsert) || []);
    const toReplace = (!Array.isArray(selection) && selection && Array.isArray(selection.toReplace)) ? selection.toReplace : [];
    if (!toInsert.length && !toReplace.length) {
      return h.showMsg("Giữ nguyên toàn bộ câu đang có trong kho (không có câu mới hay bản cập nhật nào được chọn).", "info");
    }
    const basePath = getBasePathForTier(st.tier, grade, subj, track);
    const initStatus = st.tier === "personal" ? "approved" : (apprCheck.ok ? "approved" : "draft");
    const batchId = Date.now();
    const btn = byId("btnSaveBankImport");
    if (btn) btn.disabled = true;
    try {
      if (toInsert.length && !taxNodes.some(x => x.id === st.selNodeId)) {
        let cur = node; const chain = [];
        while (cur) { chain.unshift(cur); cur = cur.parent_id ? idx.byIdMap.get(cur.parent_id) : null; }
        for (const c of chain) {
          if (!taxNodes.some(x => x.id === c.id)) {
            taxNodes.push({ id: c.id, name: c.name, parent_id: c.parent_id, locked: false, created_by: uid, order: taxNodes.length });
          }
        }
        await set(ref(db, basePath + "/" + META_KEY), { is_meta: true, version: 2, updated_at: Date.now(), nodes: taxNodes });
      }

      // 1. Nap cac cau moi / bien the
      for (const rec of toInsert) {
        const cleanQ = await offloadQuestionAssets(rec.q, uid);
        delete cleanQ.errors; delete cleanQ.warnings;
        const item = {
          ...cleanQ,
          tier: st.tier,
          origin_tier: st.tier,
          folder_id: st.selNodeId,
          folder_path: folderPath,
          chapter: folderPath[0] || "",
          lesson: folderPath[1] || "",
          question_set: folderPath.slice(2).join(" › ") || "",
          question_form: "",
          topic: folderPath.join(" › "),
          sub_subject: track,
          sub_subject_name: trackName,
          status: (rec.q && rec.q.needs_review && st.tier !== "personal") ? "draft" : initStatus,
          needs_review: Boolean(rec.q && rec.q.needs_review),
          review_issues: Array.isArray(rec.q && rec.q.review_issues) ? rec.q.review_issues : [],
          lineage_id: cleanQ.lineage_id || makeLineageId(),
          revision: 1,
          author_uid: uid,
          author_name: aName,
          author_email: (h.getCurrentUser && h.getCurrentUser().email) || "",
          source_file: String(fileName || ""),
          import_batch: batchId,
          stem_hash: rec.fp.stem_hash,
          content_hash: rec.fp.content_hash,
          ans_hash: rec.fp.ans_hash,
          img_hash: rec.fp.img_hash,
          variant_group_id: rec.variantGroup || cleanQ.variant_group_id || "",
          created_at: Date.now()
        };
        if (initStatus === "approved" && st.tier !== "personal") {
          item.approved_by_uid = uid;
          item.approved_by_name = aName;
          item.approved_at = Date.now();
        }
        await push(ref(db, basePath), item);
        if (rec.status === "variant" && item.variant_group_id && rec.match && rec.match.id && rec.match.q && !rec.match.q.variant_group_id) {
          try { await update(ref(db, basePath + "/" + rec.match.id), { variant_group_id: item.variant_group_id }); } catch {}
        }
      }

      // 2. Cap nhat tai cho cac cau LECH DAP AN ma GV da doi chieu va chon lay ban moi (KHONG tao ban sao)
      for (const rec of toReplace) {
        if (!rec.match || !rec.match.id) continue;
        const oldQ = rec.match.q || {};
        const cleanQ = await offloadQuestionAssets(rec.q, uid);
        const patch = {
          stem_html: cleanQ.stem_html || "",
          options: Array.isArray(cleanQ.options) ? cleanQ.options : [],
          correct_index: typeof cleanQ.correct_index === "number" ? cleanQ.correct_index : -1,
          pinned_indices: Array.isArray(cleanQ.pinned_indices) ? cleanQ.pinned_indices : [],
          tf_statements: Array.isArray(cleanQ.tf_statements) ? cleanQ.tf_statements : [],
          tf_answers: Array.isArray(cleanQ.tf_answers) ? cleanQ.tf_answers : [],
          short_answer: String(cleanQ.short_answer || ""),
          essay_rubric: cleanQ.essay_rubric || "",
          hdg: cleanQ.hdg || "",
          asset_ids: Array.isArray(cleanQ.asset_ids) ? cleanQ.asset_ids : [],
          stem_hash: rec.fp.stem_hash,
          content_hash: rec.fp.content_hash,
          ans_hash: rec.fp.ans_hash,
          img_hash: rec.fp.img_hash,
          needs_review: Boolean(rec.q && rec.q.needs_review),
          review_issues: Array.isArray(rec.q && rec.q.review_issues) ? rec.q.review_issues : [],
          revision: (Number(oldQ.revision) || 1) + 1,
          updated_at: Date.now(),
          updated_by_uid: uid,
          updated_by_name: aName,
          conflict_resolved_from: String(fileName || "")
        };
        if (cleanQ.reverse_check) patch.reverse_check = cleanQ.reverse_check;
        await update(ref(db, basePath + "/" + rec.match.id), patch);
      }

      const logSummary = grade + "/" + subj + "/" + track + " [" + folderPath.join(" > ") + "]: +" + toInsert.length + (toReplace.length ? (", cap nhat lech dap an: " + toReplace.length) : "");
      await writeAuditLog(h.getCurrentUser(), "IMPORT_QBANK_" + st.tier.toUpperCase(), logSummary);
      const msgParts = [];
      if (toInsert.length) msgParts.push("Đã lưu mới " + toInsert.length + " câu");
      if (toReplace.length) msgParts.push("Đã cập nhật tại chỗ " + toReplace.length + " câu lệch đáp án");
      h.showMsg(msgParts.join(" • ") + " vào [" + folderPath.join(" › ") + "]!", "ok");
      if (h.clearPendingImport) h.clearPendingImport();
      else { if (byId("bDocxFile")) byId("bDocxFile").value = ""; if (byId("bankImportPreview")) byId("bankImportPreview").innerHTML = ""; }
      await h.reloadBank();
    } catch (e) {
      h.showMsg("Lỗi lưu ngân hàng: " + (e.message || e), "err");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  if (hasFlag) openDedupReviewModal("Kiểm tra trùng trước khi Lưu vào [" + folderPath.join(" › ") + "]", analyzed, doCommit, { allowReplace: canReplaceInTier });
  else await doCommit({ toInsert: analyzed, toReplace: [] });
}

// ===== DAY BAN SAO LEN NHOM / DE XUAT LEN TOAN TRUONG =====
async function pushSelectedToTier(targetTier) {
  const h = ctx();
  const { grade, subject, track } = getGS();
  const selected = applyFullFilter(getTierEntries());
  if (!selected.length) return h.showMsg("Không có câu nào trong nhóm đang lọc để đẩy lên.", "warn");
  const targetBase = getBasePathForTier(targetTier, grade, subject, track);
  const snap = await get(ref(db, targetBase));
  const destRaw = snap.val() || {};
  const destEntries = Object.entries(destRaw).filter(([id, q]) => id !== META_KEY && q && !q.is_meta && (targetTier === "school" ? q.tier === "school" : q.tier !== "school"));

  if (targetTier === "school") {
    const badCnt = selected.filter(([, q]) => q && q.needs_review).length;
    if (badCnt > 0) return h.showMsg("Có " + badCnt + " câu đang nằm trong Hàng chờ rà soát (needs_review). Hãy sửa nhanh công thức trước khi đề xuất lên Kho Toàn trường!", "warn");
  }
  const incomingQs = selected.map(([, q]) => q);
  const analyzed = await analyzeDuplicates(incomingQs, destEntries);
  const hasFlag = analyzed.some(x => x.status !== "unique");

  const uid = getUid(), aName = getAuthorName(), prof = getProf();
  const canReplaceTarget = isSysAdmin(prof) || isAdminOrBoard(prof) || canApproveQuestion(prof, uid, { author_uid: uid }, targetTier, grade, subject, st.cfg).ok;

  const doPush = async selection => {
    const toInsert = Array.isArray(selection) ? selection : ((selection && selection.toInsert) || []);
    const toReplace = (!Array.isArray(selection) && selection && Array.isArray(selection.toReplace)) ? selection.toReplace : [];
    if (!toInsert.length && !toReplace.length) return h.showMsg("Giữ nguyên kho đích (không có câu mới hay bản cập nhật nào được chọn).", "info");
    const tgtLbl = targetTier === "school" ? "Kho Toàn trường" : "Kho Nhóm / Khối";
    let cnt = 0, updCnt = 0;
    for (const rec of toInsert) {
      const q = JSON.parse(JSON.stringify(rec.q));
      const appr = canApproveQuestion(prof, uid, q, targetTier, grade, subject, st.cfg);
      const newSt = (targetTier === "group" && appr.ok) ? "approved" : "pending";
      const copy = {
        ...q,
        tier: targetTier,
        origin_tier: q.origin_tier || st.tier,
        lineage_id: q.lineage_id || makeLineageId(),
        author_uid: q.author_uid || uid,
        author_name: q.author_name || aName,
        submitted_by_uid: uid,
        submitted_by_name: aName,
        submitted_at: Date.now(),
        status: newSt,
        approvals: {},
        reject_reason: "",
        stem_hash: rec.fp.stem_hash,
        content_hash: rec.fp.content_hash,
        ans_hash: rec.fp.ans_hash,
        img_hash: rec.fp.img_hash,
        variant_group_id: rec.variantGroup || q.variant_group_id || "",
        created_at: Date.now()
      };
      await push(ref(db, targetBase), copy);
      if (rec.status === "variant" && copy.variant_group_id && rec.match && rec.match.id && rec.match.q && !rec.match.q.variant_group_id && canReplaceTarget) {
        try { await update(ref(db, targetBase + "/" + rec.match.id), { variant_group_id: copy.variant_group_id }); } catch {}
      }
      cnt++;
    }
    for (const rec of toReplace) {
      if (!rec.match || !rec.match.id) continue;
      const oldQ = rec.match.q || {};
      const q = JSON.parse(JSON.stringify(rec.q));
      await update(ref(db, targetBase + "/" + rec.match.id), {
        stem_html: q.stem_html || "",
        options: Array.isArray(q.options) ? q.options : [],
        correct_index: typeof q.correct_index === "number" ? q.correct_index : -1,
        tf_statements: Array.isArray(q.tf_statements) ? q.tf_statements : [],
        tf_answers: Array.isArray(q.tf_answers) ? q.tf_answers : [],
        short_answer: String(q.short_answer || ""),
        essay_rubric: q.essay_rubric || "",
        hdg: q.hdg || "",
        stem_hash: rec.fp.stem_hash,
        content_hash: rec.fp.content_hash,
        ans_hash: rec.fp.ans_hash,
        img_hash: rec.fp.img_hash,
        revision: (Number(oldQ.revision) || 1) + 1,
        updated_at: Date.now(),
        updated_by_uid: uid,
        updated_by_name: aName
      });
      updCnt++;
    }
    await writeAuditLog(h.getCurrentUser(), "PUSH_QBANK_" + targetTier.toUpperCase(), grade + "/" + subject + "/" + track + ": +" + cnt + (updCnt ? (", cap nhat: " + updCnt) : ""));
    h.showMsg("Đã đẩy +" + cnt + " câu" + (updCnt ? (" & cập nhật " + updCnt + " câu lệch đáp án") : "") + " lên " + tgtLbl + "!", "ok");
    if (st.tier !== "personal") await h.reloadBank();
  };

  if (hasFlag) openDedupReviewModal("Kiểm tra trùng trước khi đẩy lên " + (targetTier === "school" ? "Kho Toàn trường" : "Kho Nhóm"), analyzed, doPush, { allowReplace: canReplaceTarget });
  else if (confirm("Đẩy bản sao " + analyzed.length + " câu hỏi lên " + (targetTier === "school" ? "Kho Toàn trường" : "Kho Nhóm / Khối") + "?")) await doPush({ toInsert: analyzed, toReplace: [] });
}

// ===== QUET TRUNG TOAN KHO (SO SANH SONG SONG KATEX & LUU TRU BAN THUA) =====
async function openScanDuplicatesModal() {
  const { grade, subject, track } = getGS();
  const clusters = await scanExistingDuplicates(getTierEntries());
  let m = byId("v48ScanModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v48ScanModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.65);z-index:9999;align-items:center;justify-content:center;padding:14px";
    document.body.appendChild(m);
  }
  const canArch = st.tier === "personal" || hasBankPerm(getProf(), "resolve_dup", grade, subject) || hasBankPerm(getProf(), "archive_q", grade, subject);

  const bodyHtml = !clusters.length
    ? '<div style="padding:18px;text-align:center;color:#166534;font-weight:700">Kho đang chọn rất sạch — không phát hiện cụm câu trùng lặp nào!</div>'
    : clusters.map((cl, ci) => {
        const itemsHtml = cl.items.map((it, ii) => {
          const isBest = ii === 0;
          return '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:8px 10px;border:1px solid ' + (isBest ? '#22c55e' : '#e2e8f0') + ';background:' + (isBest ? '#f0fdf4' : '#fff') + ';border-radius:8px;margin-top:6px;font-size:12.5px">' +
            '<div style="flex:1"><b>' + (isBest ? '[Khuyên giữ] ' : '[Bản trùng] ') + '</b>' + fmtDedupRich(it.q.stem_html, cl.hasConflict ? 0 : 260) +
            (cl.hasConflict ? renderDedupAnswerBlock(it.q, cl.items[0].q) : '') +
            '<div style="font-size:11.5px;color:#64748b;margin-top:4px">Tác giả: ' + escapeHtml(it.q.author_name || it.q.author_email || "?") + ' • Trạng thái: ' + escapeHtml(it.q.status || "draft") + ' • ' + (it.q.hdg ? 'Có [HDG]' : 'Chưa có [HDG]') + '</div></div>' +
            (canArch ? '<button type="button" class="btn btn-danger btn-sm" data-arch-dup="' + escapeHtml(it.id) + '">' + (isBest ? 'Lưu trữ bản này' : 'Bỏ bản trùng') + '</button>' : '') +
            '</div>';
        }).join("");
        return '<div style="border:1.5px solid ' + (cl.hasConflict ? '#ef4444' : '#cbd5e1') + ';border-radius:10px;padding:10px;margin-bottom:10px;background:#f8fafc">' +
          '<div style="font-weight:700;font-size:13px;color:' + (cl.hasConflict ? '#b91c1c' : '#1e3a8a') + '">Cụm #' + (ci + 1) + ' (' + cl.items.length + ' bản)' + (cl.hasConflict ? ' — CẢNH BÁO LỆCH ĐÁP ÁN! (Đối chiếu đáp án rồi bấm Lưu trữ bản sai)' : '') + '</div>' + itemsHtml + '</div>';
      }).join("");

  m.style.display = "flex";
  m.innerHTML =
    '<div style="background:#fff;width:min(960px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
        '<h3 style="margin:0;color:#1e3a8a">Quét trùng toàn kho (' + clusters.length + ' cụm)</h3>' +
        '<button type="button" id="v48ScanClose" class="btn btn-outline btn-sm">Đóng</button>' +
      '</div>' + bodyHtml + '</div>';
  hydrateAssetsInElement(m);
  hydrateSafeMath(m, window.katex);
  byId("v48ScanClose").onclick = () => { m.style.display = "none"; };
  m.querySelectorAll("[data-arch-dup]").forEach(btn => {
    btn.onclick = async () => {
      const qid = btn.dataset.archDup;
      const base = getBasePathForTier(st.tier, grade, subject, track);
      await update(ref(db, base + "/" + qid), { status: "archived", archived_by_uid: getUid(), archived_by_name: getAuthorName(), archived_reason: "Gộp câu trùng", archived_at: Date.now() });
      btn.parentElement.style.opacity = "0.4";
      btn.disabled = true;
      btn.textContent = "Đã lưu trữ";
      await ctx().reloadBank();
    };
  });
}

// ===== BO SUNG PHA HE, ANH & NUT DUYET/TRA VE/LUU TRU TREN TUNG THE CAU HOI =====
function enhanceBankListCards(container) {
  if (!container) return;
  hydrateAssetsInElement(container);
  const { grade, subject, track } = getGS();
  const prof = getProf(), uid = getUid(), aName = getAuthorName();
  const base = getBasePathForTier(st.tier, grade, subject, track);
  const raw = getRawCache();

  container.querySelectorAll("[data-del-q], [data-edit-q]").forEach(btn => {
    const qid = btn.dataset.delQ || btn.dataset.editQ;
    const card = btn.closest(".q-card") || btn.parentElement.parentElement;
    if (!qid || !card || card.dataset.v48Enh === "1") return;
    card.dataset.v48Enh = "1";
    const q = raw[qid];
    if (!q) return;

    // 1. An nut xoa cung cu neu khong phai ca nhan/nhap/sys_admin, thay bang Luu tru (xoa mem)
    const oldDel = card.querySelector("[data-del-q]");
    const oldAppr = card.querySelector("[data-approve-q]");
    const canHardDel = st.tier === "personal" || isSysAdmin(prof) || (q.status === "draft" && q.author_uid === uid);
    if (oldDel && !canHardDel) oldDel.style.display = "none";
    if (oldAppr) oldAppr.style.display = "none"; // Dung nut duyet thong minh ben duoi

    const parts = [];
    if (q.author_name || q.author_email) parts.push("Tác giả: <b>" + escapeHtml(q.author_name || q.author_email) + "</b>");
    if (q.submitted_by_name && q.submitted_by_uid !== q.author_uid) parts.push("Đẩy bởi: " + escapeHtml(q.submitted_by_name));
    const apprList = q.approvals ? Object.values(q.approvals).map(x => x.name).filter(Boolean) : [];
    if (apprList.length) parts.push("Thẩm định: " + escapeHtml(apprList.join(", ")));
    else if (q.approved_by_name) parts.push("Duyệt: " + escapeHtml(q.approved_by_name));
    if (q.revision) parts.push("v" + q.revision);
    if (q.variant_group_id) parts.push('<span class="badge" style="background:#fef9c3;color:#854d0e">Có câu biến thể</span>');
    if (q.status === "rejected" && q.reject_reason) parts.push('<span class="badge badge-danger">Trả về: ' + escapeHtml(q.reject_reason) + '</span>');
    if (q.status === "archived") parts.push('<span class="badge" style="background:#e2e8f0;color:#475569">Trong Thùng rác' + (q.archived_reason ? ': ' + escapeHtml(q.archived_reason) : '') + '</span>');

    const actBtns = [];
    if (st.tier !== "personal" && q.status !== "approved" && q.status !== "archived") {
      const ck = canApproveQuestion(prof, uid, q, st.tier, grade, subject, st.cfg);
      const reqN = Number(st.cfg.required_approvals || 1);
      const curN = q.approvals ? Object.keys(q.approvals).length : 0;
      if (ck.ok) {
        actBtns.push('<button type="button" class="btn btn-ok btn-sm" data-v48-appr="' + escapeHtml(qid) + '">' + (reqN >= 2 ? ('Ký duyệt (' + (curN + 1) + '/' + reqN + ')') : 'Duyệt') + '</button>');
        actBtns.push('<button type="button" class="btn btn-outline btn-sm" data-v48-rej="' + escapeHtml(qid) + '">Trả về</button>');
      } else if (hasBankPerm(prof, st.tier === "school" ? "approve_school" : "approve_group", grade, subject)) {
        actBtns.push('<span style="font-size:11px;color:#b45309">' + escapeHtml(ck.reason) + '</span>');
      }
    }
    const canArch = st.tier === "personal" || hasBankPerm(prof, "archive_q", grade, subject) || q.author_uid === uid;
    if (canArch && q.status !== "archived" && q.status !== "sealed") {
      actBtns.push('<button type="button" class="btn btn-outline btn-sm" style="color:#b91c1c;border-color:#fca5a5" data-v48-arch="' + escapeHtml(qid) + '">Lưu trữ</button>');
    } else if (canArch && q.status === "archived") {
      actBtns.push('<button type="button" class="btn btn-ok btn-sm" data-v48-rest="' + escapeHtml(qid) + '">Khôi phục</button>');
    }

    const bar = document.createElement("div");
    bar.className = "v48-prov";
    bar.innerHTML = '<div>' + parts.join(" • ") + '</div><div style="display:flex;gap:5px;flex-wrap:wrap">' + actBtns.join("") + '</div>';
    card.appendChild(bar);
    if (window.__esV49Review && window.__esV49Review.enhanceSavedCard) window.__esV49Review.enhanceSavedCard(card, qid, q, base, () => ctx().reloadBank());

    bar.querySelectorAll("[data-v48-appr]").forEach(b => {
      b.onclick = async () => {
        const reqN = Number(st.cfg.required_approvals || 1);
        const approvals = { ...(q.approvals || {}), [uid]: { name: aName, at: Date.now() } };
        const enough = Object.keys(approvals).length >= reqN;
        await update(ref(db, base + "/" + qid), {
          approvals,
          status: enough ? "approved" : "pending",
          approved_by_uid: enough ? uid : (q.approved_by_uid || ""),
          approved_by_name: enough ? aName : (q.approved_by_name || ""),
          approved_at: enough ? Date.now() : (q.approved_at || 0),
          reject_reason: ""
        });
        await ctx().reloadBank();
      };
    });
    bar.querySelectorAll("[data-v48-rej]").forEach(b => {
      b.onclick = async () => {
        const reason = prompt("Nhập lý do trả về để tác giả chỉnh sửa:");
        if (reason === null) return;
        await update(ref(db, base + "/" + qid), { status: "rejected", reject_reason: reason.trim() || "Cần rà soát lại nội dung/đáp án", approvals: {} });
        await ctx().reloadBank();
      };
    });
    bar.querySelectorAll("[data-v48-arch]").forEach(b => {
      b.onclick = async () => {
        const reason = prompt("Lý do đưa vào Thùng rác (Xóa mềm):", "Không dùng nữa");
        if (reason === null) return;
        await update(ref(db, base + "/" + qid), { status: "archived", archived_by_uid: uid, archived_by_name: aName, archived_reason: reason.trim(), archived_at: Date.now() });
        await ctx().reloadBank();
      };
    });
    bar.querySelectorAll("[data-v48-rest]").forEach(b => {
      b.onclick = async () => {
        await update(ref(db, base + "/" + qid), { status: "draft", archived_reason: "" });
        await ctx().reloadBank();
      };
    });
  });
}

function bindGlobalButtons() {
  const tierBar = byId("v48TierBar");
  if (tierBar) {
    tierBar.querySelectorAll("[data-tier]").forEach(btn => {
      btn.onclick = async () => {
        if (st.tier === btn.dataset.tier) return;
        st.tier = btn.dataset.tier;
        st.selMode = "ALL"; st.selNodeId = ""; st.batchKey = "ALL"; st.authorFilter = "ALL";
        tierBar.querySelectorAll("[data-tier]").forEach(b => b.classList.toggle("active", b.dataset.tier === st.tier));
        renderTargetBar(buildTreeIndex([]));
        await ctx().reloadBank();
      };
    });
  }
  if (byId("v48BtnAddRoot")) {
    byId("v48BtnAddRoot").onclick = () => {
      openInlineEditor("Thêm Nhánh gốc (Cấp 1)", "", "VD: Chương 1. Đa thức / Unit 1 / Đọc hiểu...", async val => {
        const dup = taxNodes.find(x => !x.parent_id && x.name.toLowerCase() === val.toLowerCase());
        if (dup) { alert("Nhánh '" + val + "' đã tồn tại ở cấp gốc."); return; }
        const nid = newNodeId();
        taxNodes.push({ id: nid, name: val, parent_id: null, locked: false, created_by: getUid(), order: taxNodes.length });
        st.selMode = "NODE"; st.selNodeId = nid;
        await persistNodes();
        ctx().rerenderBankList();
      });
    };
  }
  if (byId("v48BtnScanDup")) byId("v48BtnScanDup").onclick = openScanDuplicatesModal;
  if (byId("v48BtnDeleg")) {
    byId("v48BtnDeleg").onclick = () => {
      const { grade, subject } = getGS();
      openDelegationModal({
        grade, subject, currentUser: ctx().getCurrentUser(), currentProfile: getProf(),
        onSaved: async newCfg => { if (newCfg) st.cfg = newCfg; refreshAll(); ctx().rerenderBankList(); }
      });
    };
  }
  if (byId("v48BatchSel")) byId("v48BatchSel").onchange = () => { st.batchKey = byId("v48BatchSel").value; ctx().rerenderBankList(); };
  if (byId("v48BtnPushGroup")) byId("v48BtnPushGroup").onclick = () => pushSelectedToTier("group");
  if (byId("v48BtnPushSchool")) byId("v48BtnPushSchool").onclick = () => pushSelectedToTier("school");


async function openCrossSubjectMoveModal() {
  const h = ctx();
  const targets = applyFullFilter(getTierEntries());
  if (!targets.length) return h.showMsg("Không có câu hỏi nào trong nhóm/nhánh đang chọn để chuyển sang Môn/Khối khác.", "warn");

  const { grade: srcGrade, subject: srcSubj, track: srcTrack } = getGS();
  const gradeOpts = Array.from((byId("bGrade") && byId("bGrade").options) || []).map(o => ({ v: o.value, l: o.textContent.trim() }));
  const subjOpts = Array.from((byId("bSubject") && byId("bSubject").options) || []).map(o => ({ v: o.value, l: o.textContent.trim() }));
  const getTracksFor = code => {
    if (h.getAllowedTracks) {
      const tr = h.getAllowedTracks(code);
      if (tr && Object.keys(tr).length) return tr;
    }
    const sd = h.getSchoolData ? h.getSchoolData() : null;
    const sj = sd && sd.subjects ? sd.subjects[code] : null;
    return (sj && sj.tracks) ? sj.tracks : { core: (sj && sj.name) || code };
  };

  let m = byId("v51CrossMoveModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v51CrossMoveModal";
    m.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.66);z-index:10040;align-items:center;justify-content:center;padding:14px";
    document.body.appendChild(m);
  }
  const srcIdx = buildTreeIndex(getTierEntries());
  const scopeDesc = st.selMode === "NODE" && srcIdx.byIdMap.has(st.selNodeId)
    ? ("Nhánh: " + srcIdx.getPathNames(st.selNodeId).join(" › "))
    : (st.selMode === "UNASSIGNED" ? "Các câu chưa phân nhánh" : "Toàn bộ câu đang lọc");

  m.style.display = "flex";
  m.innerHTML =
    '<div style="background:#fff;width:min(560px,100%);border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:9px;margin-bottom:12px">' +
        '<h3 style="margin:0;color:#0f766e">↪️ Chuyển nhánh &amp; câu hỏi sang Khối / Môn / Phân môn khác</h3>' +
        '<button type="button" id="v51CmClose" class="btn btn-outline btn-sm">Đóng</button>' +
      '</div>' +
      '<div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:9px;padding:9px 11px;font-size:12.5px;color:#115e59;margin-bottom:12px">' +
        '<b>Nguồn:</b> Khối ' + escapeHtml(srcGrade) + ' • ' + escapeHtml(srcSubj) + ' • ' + escapeHtml(scopeDesc) + ' (<b>' + targets.length + ' câu</b>)' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:10px">' +
        '<div><label style="font-size:12px;font-weight:700">Khối đích</label><select id="v51CmGrade" style="width:100%;padding:6px">' +
          gradeOpts.map(o => '<option value="' + escapeHtml(o.v) + '"' + (o.v === srcGrade ? ' selected' : '') + '>' + escapeHtml(o.l) + '</option>').join("") +
        '</select></div>' +
        '<div><label style="font-size:12px;font-weight:700">Môn học đích</label><select id="v51CmSubj" style="width:100%;padding:6px">' +
          subjOpts.map(o => '<option value="' + escapeHtml(o.v) + '"' + (o.v === srcSubj ? ' selected' : '') + '>' + escapeHtml(o.l) + '</option>').join("") +
        '</select></div>' +
        '<div><label style="font-size:12px;font-weight:700">Phân môn đích</label><select id="v51CmTrack" style="width:100%;padding:6px"></select></div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:6px;font-size:12.5px;margin-bottom:14px">' +
        '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" id="v51CmKeepTree" checked /> Tự dựng &amp; giữ nguyên cấu trúc cây nhánh (Chương › Bài › Mức) sang môn đích</label>' +
        '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" id="v51CmDeleteSrc" checked /> Di chuyển (xóa câu khỏi môn nguồn sau khi chép thành công — bỏ tích nếu chỉ muốn sao chép)</label>' +
        '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" id="v51CmPruneTree" checked /> Tự dọn các nhánh rỗng bên môn nguồn sau khi di chuyển hết câu</label>' +
      '</div>' +
      '<div id="v51CmStatus" style="font-size:12.5px;color:#b45309;margin-bottom:10px"></div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px">' +
        '<button type="button" id="v51CmCancel" class="btn btn-outline btn-sm">Hủy</button>' +
        '<button type="button" id="v51CmRun" class="btn btn-ok btn-sm">Thực hiện chuyển (' + targets.length + ' câu)</button>' +
      '</div>' +
    '</div>';

  const fillTracks = () => {
    const code = byId("v51CmSubj").value;
    const trMap = getTracksFor(code);
    byId("v51CmTrack").innerHTML = Object.entries(trMap).map(([k, v]) => '<option value="' + escapeHtml(k) + '">' + escapeHtml(v) + '</option>').join("");
  };
  byId("v51CmSubj").onchange = fillTracks;
  fillTracks();

  const close = () => { m.style.display = "none"; };
  byId("v51CmClose").onclick = close;
  byId("v51CmCancel").onclick = close;

  byId("v51CmRun").onclick = async () => {
    const dGrade = byId("v51CmGrade").value;
    const dSubj = byId("v51CmSubj").value;
    const dTrack = byId("v51CmTrack").value;
    const dTrackName = (byId("v51CmTrack").selectedOptions[0] && byId("v51CmTrack").selectedOptions[0].textContent.trim()) || dTrack;
    const keepTree = byId("v51CmKeepTree").checked;
    const delSrc = byId("v51CmDeleteSrc").checked;
    const pruneTree = byId("v51CmPruneTree").checked;

    if (!dGrade || !dSubj || !dTrack) return alert("Hãy chọn đủ Khối, Môn và Phân môn đích.");
    if (dGrade === srcGrade && dSubj === srcSubj && dTrack === srcTrack) {
      return alert("Đích đang trùng với Khối • Môn • Phân môn hiện tại! Hãy chọn môn/khối khác.");
    }
    const actWord = delSrc ? "DI CHUYỂN" : "SAO CHÉP";
    if (!confirm(actWord + " " + targets.length + " câu hỏi sang [Khối " + dGrade + " • " + dSubj + " • " + dTrackName + "]?")) return;

    const btn = byId("v51CmRun");
    btn.disabled = true;
    byId("v51CmStatus").textContent = "Đang đồng bộ cây phân cấp và dữ liệu câu hỏi sang môn đích...";

    try {
      const srcBase = getBasePathForTier(st.tier, srcGrade, srcSubj, srcTrack);
      const destBase = getBasePathForTier(st.tier, dGrade, dSubj, dTrack);

      // 1. Doc cay phan cap cua dich de hop nhat nhanh theo ten
      const destMetaSnap = await get(ref(db, destBase + "/" + META_KEY));
      const destMetaVal = destMetaSnap.val();
      const destNodes = (destMetaVal && Array.isArray(destMetaVal.nodes))
        ? destMetaVal.nodes.filter(n => n && n.id && n.name).map(n => ({ ...n }))
        : [];
      let destTreeDirty = false;

      const ensureDestPath = (pathNames) => {
        if (!keepTree || !Array.isArray(pathNames) || !pathNames.length) return { folderId: "", path: [] };
        let parentId = "";
        const cleanNames = [];
        for (const rawName of pathNames.slice(0, MAX_DEPTH)) {
          const nm = String(rawName || "").trim();
          if (!nm) continue;
          cleanNames.push(nm);
          let hit = destNodes.find(n => (n.parent_id || "") === parentId && n.name.toLowerCase() === nm.toLowerCase());
          if (!hit) {
            hit = {
              id: newNodeId(),
              name: nm,
              parent_id: parentId,
              locked: false,
              created_by: getUid(),
              order: destNodes.filter(n => (n.parent_id || "") === parentId).length + 1
            };
            destNodes.push(hit);
            destTreeDirty = true;
          }
          parentId = hit.id;
        }
        return { folderId: parentId, path: cleanNames };
      };

      // 2. Chuan bi ghi sang dich truoc (an toan tuyet doi — chi xoa nguon sau khi dich ghi xong)
      const writeUpdates = {};
      const movedIds = [];
      for (const [qid, rawQ] of targets) {
        const q = JSON.parse(JSON.stringify(rawQ));
        const srcPath = (q.folder_id && srcIdx.byIdMap.has(q.folder_id))
          ? srcIdx.getPathNames(q.folder_id)
          : ((Array.isArray(q.folder_path) && q.folder_path.length)
            ? q.folder_path
            : [q.chapter || q.topic, q.lesson, q.question_set].filter(Boolean));
        const mapped = ensureDestPath(srcPath);
        q.grade = dGrade;
        q.subject = dSubj;
        q.sub_subject = dTrack;
        q.sub_subject_name = dTrackName;
        q.track = dTrack;
        q.folder_id = mapped.folderId;
        q.folder_path = mapped.path;
        q.chapter = mapped.path[0] || "";
        q.lesson = mapped.path[1] || "";
        q.question_set = mapped.path.slice(2).join(" › ") || "";
        q.topic = mapped.path.join(" › ");
        q.moved_from = srcGrade + "/" + srcSubj + "/" + srcTrack;
        q.moved_at = Date.now();
        q.moved_by = getUid();
        writeUpdates[destBase + "/" + qid] = q;
        movedIds.push(qid);
      }

      if (destTreeDirty) {
        writeUpdates[destBase + "/" + META_KEY] = { is_meta: true, version: 2, updated_at: Date.now(), nodes: destNodes };
      }

      await update(ref(db), writeUpdates);

      // 3. Neu chon Di chuyen -> xoa cau o nguon & don nhanh rong neu can
      if (delSrc) {
        const delUpdates = {};
        for (const qid of movedIds) delUpdates[srcBase + "/" + qid] = null;
        await update(ref(db), delUpdates);

        if (pruneTree && taxNodes.length) {
          const movedSet = new Set(movedIds);
          const remainEntries = getTierEntries().filter(([id]) => !movedSet.has(id));
          const usedNodeIds = new Set();
          const byIdSrc = new Map(taxNodes.map(n => [n.id, n]));
          for (const [, rq] of remainEntries) {
            let cur = rq.folder_id || "";
            let guard = 0;
            while (cur && byIdSrc.has(cur) && guard++ < 10) {
              usedNodeIds.add(cur);
              cur = byIdSrc.get(cur).parent_id || "";
            }
          }
          const nextNodes = taxNodes.filter(n => usedNodeIds.has(n.id));
          if (nextNodes.length !== taxNodes.length) {
            taxNodes = nextNodes;
            await persistNodes();
          }
        }
      }

      try {
        await writeAuditLog("qbank_cross_move", {
          tier: st.tier, count: movedIds.length, mode: delSrc ? "move" : "copy",
          from: srcGrade + "/" + srcSubj + "/" + srcTrack,
          to: dGrade + "/" + dSubj + "/" + dTrack
        });
      } catch {}

      close();
      st.selMode = "ALL"; st.selNodeId = ""; st.batchKey = "ALL";
      const jump = confirm("✅ Đã " + (delSrc ? "di chuyển" : "sao chép") + " thành công " + movedIds.length + " câu sang [Khối " + dGrade + " • " + dSubj + " • " + dTrackName + "]!\n\nBạn có muốn chuyển màn hình sang môn đích để kiểm tra ngay không?");
      if (jump && h.switchBankScope) {
        h.switchBankScope(dGrade, dSubj, dTrack);
      } else {
        await h.reloadBank();
      }
      h.showMsg("Đã " + (delSrc ? "di chuyển" : "sao chép") + " " + movedIds.length + " câu sang Khối " + dGrade + " • " + dSubj + "!", "ok");
    } catch (err) {
      btn.disabled = false;
      byId("v51CmStatus").textContent = "Lỗi khi chuyển: " + (err && err.message ? err.message : err);
    }
  };
}

  if (byId("v48BtnMoveSubject")) byId("v48BtnMoveSubject").onclick = openCrossSubjectMoveModal;
  if (byId("v48BtnMove")) {
    byId("v48BtnMove").onclick = async () => {
      const h = ctx();
      const idx = buildTreeIndex(getTierEntries());
      const targets = applyFullFilter(getTierEntries());
      const destId = byId("v48MoveNode") ? byId("v48MoveNode").value : "";
      if (!targets.length) return h.showMsg("Không có câu hỏi nào trong nhóm đang lọc.", "warn");
      if (!destId || !idx.byIdMap.has(destId)) return h.showMsg("Hãy chọn nhánh đích trên cây trước khi chuyển.", "warn");
      const pathNames = idx.getPathNames(destId);
      if (!confirm("Chuyển " + targets.length + " câu hỏi sang nhánh [" + pathNames.join(" › ") + "]?")) return;
      const { grade, subject, track } = getGS();
      const base = getBasePathForTier(st.tier, grade, subject, track);
      const upd = {};
      for (const [id] of targets) {
        const p = base + "/" + id;
        upd[p + "/folder_id"] = destId;
        upd[p + "/folder_path"] = pathNames;
        upd[p + "/chapter"] = pathNames[0] || "";
        upd[p + "/lesson"] = pathNames[1] || "";
        upd[p + "/question_set"] = pathNames.slice(2).join(" › ") || "";
        upd[p + "/topic"] = pathNames.join(" › ");
      }
      await update(ref(db), upd);
      h.showMsg("Đã chuyển " + targets.length + " câu sang [" + pathNames.join(" › ") + "]!", "ok");
      st.batchKey = "ALL";
      await h.reloadBank();
    };
  }
  if (byId("v48BtnArchiveBatch")) {
    byId("v48BtnArchiveBatch").onclick = async () => {
      const h = ctx();
      const targets = applyFullFilter(getTierEntries());
      if (!targets.length) return h.showMsg("Không có câu nào để lưu trữ / xóa.", "warn");
      const { grade, subject, track } = getGS();
      const base = getBasePathForTier(st.tier, grade, subject, track);
      const isHard = st.tier === "personal" || isSysAdmin(getProf());
      const msg = isHard
        ? "Xóa vĩnh viễn " + targets.length + " câu trong nhóm/đợt đang lọc? (Hủy nếu chỉ muốn chuyển nhánh)"
        : "Đưa " + targets.length + " câu vào Thùng rác (Xóa mềm — có thể khôi phục)?";
      if (!confirm(msg)) return;
      const upd = {};
      for (const [id, q] of targets) {
        if (q.status === "sealed") continue;
        if (isHard) upd[base + "/" + id] = null;
        else {
          upd[base + "/" + id + "/status"] = "archived";
          upd[base + "/" + id + "/archived_by_uid"] = getUid();
          upd[base + "/" + id + "/archived_by_name"] = getAuthorName();
          upd[base + "/" + id + "/archived_at"] = Date.now();
        }
      }
      await update(ref(db), upd);
      h.showMsg("Đã xử lý " + targets.length + " câu hỏi.", "ok");
      st.batchKey = "ALL";
      await h.reloadBank();
    };
  }
  if (byId("v48BtnFixTl")) {
    byId("v48BtnFixTl").onclick = async () => {
      const h = ctx();
      const { grade, subject, track } = getGS();
      const base = getBasePathForTier(st.tier, grade, subject, track);
      const tlRe = /\[\s*(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\s*\]/i;
      const targets = getTierEntries().filter(([, q]) => q && q.type !== "essay" && tlRe.test(q.stem_html || ""));
      if (!targets.length) return h.showMsg("Không có câu [TL] nào bị nhận nhầm trong kho đang chọn.", "info");
      if (!confirm("Chuyển " + targets.length + " câu có nhãn [TL] về đúng dạng Tự luận?")) return;
      const upd = {};
      for (const [id, q] of targets) {
        const subParts = (q.type === "tf" && Array.isArray(q.tf_statements) && q.tf_statements.length)
          ? "<br/>" + q.tf_statements.map((x, si) => "<b>" + (x.key || "abcd"[si]) + ")</b> " + (x.html || "")).join("<br/>") : "";
        const cleanStem = String(q.stem_html || "").replace(/(?:<\/?b>|\s)*\[\s*(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\s*\](?:<\/?b>|\s)*/gi, " ").trim() + subParts;
        upd[base + "/" + id + "/type"] = "essay";
        upd[base + "/" + id + "/stem_html"] = cleanStem;
        upd[base + "/" + id + "/tf_statements"] = [];
        upd[base + "/" + id + "/tf_answers"] = [];
        upd[base + "/" + id + "/essay_rubric"] = q.essay_rubric || q.hdg || "";
      }
      await update(ref(db), upd);
      h.showMsg("Đã sửa " + targets.length + " câu [TL] về Tự luận!", "ok");
      await h.reloadBank();
    };
  }
}

function refreshAll() {
  mountShell();
  const idx = buildTreeIndex(getTierEntries());
  renderSidebar(idx);
  renderTargetBar(idx);
  refreshToolbarControls(idx);
}

window.__esBankV48 = {
  getActiveTier: () => st.tier,
  getBasePath: (grade, subj, track) => getBasePathForTier(st.tier, grade, subj, track),
  savePendingImport,
  openDedupReviewModal,
  enhanceBankListCards,
  hydrateAssetsInElement
};
window.__esBankTreeFilter = applyFullFilter;
window.__esBankTreeSync = (cache) => { /*V483_SYNC_FAST*/
  const { grade, subject, track } = getGS();
  const key = st.tier + "|" + grade + "|" + subject + "|" + track;
  const changed = key !== lastPathKey;
  if (cache === lastCacheRef && !changed) return;
  lastCacheRef = cache;
  lastPathKey = key;
  loadNodesFromCache();
  if (changed) {
    st.selMode = "ALL"; st.selNodeId = ""; st.batchKey = "ALL"; st.authorFilter = "ALL";
  }
  refreshAll();
  if (changed && subject) {
    loadQbankConfig(grade, subject).then(cfg => { st.cfg = cfg; refreshAll(); }).catch(() => {});
  }
};

mountShell();
bindGlobalButtons();
if (window.__esBankV46) {
  const c = ctx().getBankCache();
  if (c && Object.keys(c).length) window.__esBankTreeSync(c);
}