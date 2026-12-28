// EduShield v8.8 Stage E2 — Single Unified 3-Tier Question Bank Workspace (100% PostgreSQL 16 FORCE RLS, Zero-Copy Disjoint)
import { auth, onAuthStateChanged } from "./firebase-core.js";
import { escapeHtml, hasAnyRole, loadUserProfile } from "./rbac.js";
import { CloudCoreClient } from "./cloud-core-client.js";
import { toSchoolSubjectsConfig } from "./curriculum-gdpt2018.js";
import { parseAnyQuestionFile, parseRawText, LEVEL_META } from "./docx-parser.js";
import { sanitizeRichMathText, auditQuestionMath } from "./safe-math-renderer.js";
import { scanExistingDuplicates, clusterVariantGroups, pickDistinctVariantQuestions, countDistinctVariantSlots } from "./qbank-dedup.js";
import { compressImageBlob } from "./img-compress.js";
import { parseStructuredRubricFromHdg } from "./rubric-parser.js";

const $ = id => document.getElementById(id);

const STATE = {
  user: null,
  profile: null,
  client: new CloudCoreClient(),
  claims: null,
  subjects: toSchoolSubjectsConfig(null),
  activeTier: "T1", // "T1" | "T2" | "T3"
  selectedNodeId: "", // "" = tat ca | "__UNASSIGNED__" | node_id
  treeNodes: [],
  nodePathMap: {},
  canManageTree: false,
  itemsT1: [],
  itemsT2: [],
  itemsT3: [],
  t3Coverage: null,
  t3ForbiddenReason: "",
  summaryCounts: { personal: 0, group_pending: 0, needs_revision: 0, school_published: 0 },
  pendingImport: null,
  selectedIds: new Set(),
  hideAns: false,
  expandHdg: false,
  editorTarget: null, // null = create new | { qid, tier, q }
  wordPools: { t1: [], t3: [], loadedScope: "" }
};

function isAdminOrBoard() {
  const sc = Array.isArray(STATE.claims?.scopes) ? STATE.claims.scopes : [];
  return sc.includes("school_admin") || sc.includes("exam_board") || hasAnyRole(STATE.profile, ["sys_admin", "exam_board"]);
}

function normSubj(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

function normTrack(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function makeSgKey(subj, track = "") {
  const s = normSubj(subj);
  const t = normTrack(track);
  if (!s) return "";
  if (!t || t === "CORE" || t === "ALL") return s;
  return `${s}:${t}`;
}

function getScope() {
  const grade = Number($("bGrade")?.value || 8);
  const subjectCode = $("bSubject")?.value || "TOAN";
  const track = $("bTrack")?.value || "core";
  const sg = makeSgKey(subjectCode, track);
  return { grade, subjectCode, track, sg };
}

function showMsg(text, kind = "info") {
  const box = $("msgBox");
  if (!box) return;
  const clsMap = { ok: "alert-ok", warn: "alert-warn", err: "alert-err", info: "alert-info" };
  box.className = "alert " + (clsMap[kind] || "alert-info");
  box.textContent = String(text || "");
  box.classList.remove("hidden");
  clearTimeout(showMsg._t);
  showMsg._t = setTimeout(() => box.classList.add("hidden"), kind === "err" ? 9000 : 5500);
}

function renderMathIn(el) {
  if (!el) return;
  if (typeof window.renderMathInElement === "function") {
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true }
        ],
        throwOnError: false
      });
    } catch {}
  }
}

function safeHtml(raw) {
  try { return sanitizeRichMathText(String(raw || "")); } catch { return escapeHtml(String(raw || "")); }
}

function stripTags(html) {
  return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
}

function countOddLatex(htmlStr) {
  const plain = String(htmlStr || "").replace(/<[^>]+>/g, " ").replace(/\\\$/g, "").replace(/\$\$/g, "");
  const m = plain.match(/\$/g);
  return m ? (m.length % 2 !== 0) : false;
}

function checkMathIssues(qObj) {
  const issues = [];
  if (countOddLatex(qObj.stem_html || qObj.stem || "")) issues.push("Lẻ dấu $ trong đề bài.");
  try {
    const r = auditQuestionMath(qObj);
    if (Array.isArray(r)) issues.push(...r.map(x => typeof x === "string" ? x : (x?.msg || x?.message || "")).filter(Boolean));
    else if (r && Array.isArray(r.errors)) issues.push(...r.errors.map(x => typeof x === "string" ? x : (x?.msg || x?.message || "")).filter(Boolean));
  } catch {}
  return [...new Set(issues)];
}

function typeLabel(t) {
  const k = String(t || "mc").toLowerCase();
  if (k === "mc") return "MC";
  if (k === "tf") return "Đ/S";
  if (k === "short") return "Điền ngắn";
  if (k === "essay") return "Tự luận";
  return k.toUpperCase();
}

function levelBadge(lv) {
  const key = String(lv || "NB").toUpperCase();
  const meta = LEVEL_META[key] || { label: key, color: "#475569" };
  return `<span class="nh-chip" style="border-color:${escapeHtml(meta.color || "#64748b")};color:${escapeHtml(meta.color || "#334155")}">${escapeHtml(key)}</span>`;
}

function isUnassignedPath(fp) {
  if (!Array.isArray(fp) || !fp.length) return true;
  const first = String(fp[0] || "").trim();
  return !first || first === "Chưa phân loại" || first === "Kho cá nhân" || first === "Chung";
}

function folderMatchesNode(qFolder, nodeId) {
  if (!nodeId) return true;
  if (nodeId === "__UNASSIGNED__") return isUnassignedPath(qFolder);
  const target = STATE.nodePathMap[nodeId];
  if (!target || !target.length) return true;
  if (!Array.isArray(qFolder) || qFolder.length < target.length) return false;
  return target.every((seg, i) => String(qFolder[i] || "").trim().toLowerCase() === String(seg || "").trim().toLowerCase());
}

function getSelectedFolderPath() {
  if (STATE.selectedNodeId && STATE.selectedNodeId !== "__UNASSIGNED__" && STATE.nodePathMap[STATE.selectedNodeId]) {
    return STATE.nodePathMap[STATE.selectedNodeId].slice();
  }
  return ["Chưa phân loại"];
}

function populateSubjectDropdowns() {
  const sel = $("bSubject");
  if (!sel) return;
  const entries = Object.entries(STATE.subjects || {});
  sel.innerHTML = entries.map(([code, s]) => `<option value="${escapeHtml(code)}">${escapeHtml((s.icon || "📘") + " " + s.name + " (" + code + ")")}</option>`).join("");
  if (STATE.subjects.TOAN) sel.value = "TOAN";
  populateTrackDropdown();
}

function populateTrackDropdown() {
  const subj = $("bSubject")?.value || "TOAN";
  const info = STATE.subjects[subj] || { name: subj, tracks: { core: subj } };
  const tracks = info.tracks || { core: info.name || subj };
  const tSel = $("bTrack");
  if (!tSel) return;
  tSel.innerHTML = Object.entries(tracks).map(([tk, label]) => `<option value="${escapeHtml(tk)}">${escapeHtml(label)}</option>`).join("");
}

function buildNodePathMap() {
  const byId = new Map(STATE.treeNodes.map(n => [n.node_id, n]));
  const map = {};
  for (const n of STATE.treeNodes) {
    const chain = [];
    let cur = n;
    let guard = 0;
    while (cur && guard < 6) {
      chain.unshift(cur.title);
      cur = cur.parent_id ? byId.get(cur.parent_id) : null;
      guard++;
    }
    map[n.node_id] = chain;
  }
  STATE.nodePathMap = map;
}

function activeTierItems() {
  if (STATE.activeTier === "T1") return STATE.itemsT1;
  if (STATE.activeTier === "T2") return STATE.itemsT2;
  return STATE.itemsT3;
}

function renderSummaryStrip() {
  const sc = STATE.summaryCounts || {};
  const strip = $("summaryStrip");
  if (!strip) return;
  strip.innerHTML =
    `<b>Vòng đời câu hỏi của tôi (0 bản sao):</b>` +
    `<span class="nh-chip info">T1 Cá nhân: ${Number(sc.personal || 0)}</span>` +
    `<span class="nh-chip warn">T2 Chờ đồng thuận: ${Number(sc.group_pending || 0)}</span>` +
    `<span class="nh-chip err">T2 Cần sửa lại: ${Number(sc.needs_revision || 0)}</span>` +
    `<span class="nh-chip ok">T3 Đã lên Toàn trường: ${Number(sc.school_published || 0)}</span>` +
    `<span style="margin-left:auto;color:#64748b">Mỗi câu chỉ nằm ở đúng 1 tầng duy nhất.</span>`;
  if ($("cntT1")) $("cntT1").textContent = String(STATE.itemsT1.length);
  if ($("cntT2")) $("cntT2").textContent = String(STATE.itemsT2.length);
  if ($("cntT3")) $("cntT3").textContent = STATE.t3Coverage ? String(STATE.t3Coverage.total_count || 0) : String(STATE.itemsT3.length);
}

function renderFolderSelectOptions(selectEl, currentPath = null) {
  if (!selectEl) return;
  const opts = [`<option value="__UNASSIGNED__">Chưa phân loại</option>`];
  for (const n of STATE.treeNodes) {
    const p = STATE.nodePathMap[n.node_id] || [n.title];
    const indent = "— ".repeat(Math.max(0, Number(n.depth || 1) - 1));
    const val = JSON.stringify(p);
    const isSel = currentPath && JSON.stringify(currentPath) === val;
    opts.push(`<option value="${escapeHtml(val)}"${isSel ? " selected" : ""}>${escapeHtml(indent + p.join(" / "))}</option>`);
  }
  selectEl.innerHTML = opts.join("");
}

function renderTree() {
  buildNodePathMap();
  const box = $("treeListBox");
  const permNote = $("treePermNote");
  const addRoot = $("btnAddRootNode");
  if (permNote) {
    permNote.textContent = STATE.canManageTree
      ? "Quyền Tổ trưởng / Admin: được tạo, sửa, xóa"
      : "Cây chuẩn do Tổ trưởng / Admin quản lý (chỉ đọc)";
  }
  if (addRoot) addRoot.classList.toggle("hidden", !STATE.canManageTree);

  const items = activeTierItems();
  const countMatch = (nodeId) => items.filter(q => folderMatchesNode(q.folder_path, nodeId)).length;

  const html = [];
  html.push(
    `<div class="nh-tree-item ${STATE.selectedNodeId === "" ? "active" : ""}" data-node="">` +
      `<span class="nh-tree-title">📚 Tất cả câu hỏi</span>` +
      `<span class="nh-tier-cnt">${items.length}</span>` +
    `</div>`
  );
  const unassignedCnt = countMatch("__UNASSIGNED__");
  if (unassignedCnt > 0 || STATE.activeTier === "T1") {
    html.push(
      `<div class="nh-tree-item ${STATE.selectedNodeId === "__UNASSIGNED__" ? "active" : ""}" data-node="__UNASSIGNED__">` +
        `<span class="nh-tree-title">🗂 Chưa phân loại</span>` +
        `<span class="nh-tier-cnt">${unassignedCnt}</span>` +
      `</div>`
    );
  }

  const byParent = new Map();
  for (const n of STATE.treeNodes) {
    const pid = n.parent_id || "";
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(n);
  }
  function walk(pid, depthPad) {
    const kids = byParent.get(pid) || [];
    for (const n of kids) {
      const cnt = countMatch(n.node_id);
      const isAct = STATE.selectedNodeId === n.node_id;
      const canAddChild = STATE.canManageTree && Number(n.depth || 1) < 4;
      html.push(
        `<div class="nh-tree-item ${isAct ? "active" : ""}" data-node="${escapeHtml(n.node_id)}" style="padding-left:${8 + depthPad * 14}px">` +
          `<span class="nh-tree-title" title="${escapeHtml((STATE.nodePathMap[n.node_id] || []).join(" / "))}">${Number(n.depth) === 1 ? "▸ " : "• "}${escapeHtml(n.title)}</span>` +
          `<span class="nh-tier-cnt">${cnt}</span>` +
          (STATE.canManageTree ? (
            `<span class="nh-tree-acts">` +
              (canAddChild ? `<button type="button" data-tree-add="${escapeHtml(n.node_id)}" title="Thêm nhánh con">＋</button>` : "") +
              `<button type="button" data-tree-edit="${escapeHtml(n.node_id)}" title="Sửa tên">✎</button>` +
              `<button type="button" data-tree-del="${escapeHtml(n.node_id)}" title="Xóa nhánh">🗑</button>` +
            `</span>`
          ) : "") +
        `</div>`
      );
      walk(n.node_id, depthPad + 1);
    }
  }
  walk("", 0);

  if (!STATE.treeNodes.length) {
    html.push(`<div style="font-size:12px;color:#64748b;padding:8px 6px;line-height:1.45">${STATE.canManageTree ? "Chưa có cây Chương/Bài cho Môn × Khối này. Bấm <b>+ Chương</b> để dựng chuẩn." : "Tổ trưởng chưa dựng cây Chương/Bài. Bạn vẫn nhập nháp được vào nhánh <i>Chưa phân loại</i>."}</div>`);
  }

  box.innerHTML = html.join("");
  const targetLbl = $("importTargetLabel");
  if (targetLbl) targetLbl.textContent = "Đích nạp Tầng 1: " + getSelectedFolderPath().join(" / ");
  renderFolderSelectOptions($("bulkFolderSelect"));
  renderFolderSelectOptions($("weBranch"));
  if ($("weBranch")) {
    $("weBranch").innerHTML = `<option value="">Toàn bộ cây Chương/Bài</option>` + $("weBranch").innerHTML;
  }

  box.querySelectorAll("[data-node]").forEach(el => {
    el.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-tree-add],[data-tree-edit],[data-tree-del]")) return;
      STATE.selectedNodeId = el.dataset.node || "";
      STATE.selectedIds.clear();
      renderTree();
      renderActiveList();
    });
  });
  box.querySelectorAll("[data-tree-add]").forEach(btn => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      await promptUpsertTreeNode(btn.dataset.treeAdd, null);
    });
  });
  box.querySelectorAll("[data-tree-edit]").forEach(btn => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const node = STATE.treeNodes.find(x => x.node_id === btn.dataset.treeEdit);
      if (node) await promptUpsertTreeNode(node.parent_id || "", node);
    });
  });
  box.querySelectorAll("[data-tree-del]").forEach(btn => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const node = STATE.treeNodes.find(x => x.node_id === btn.dataset.treeDel);
      if (!node) return;
      if (!confirm(`Xóa nhánh "${node.title}" (và toàn bộ nhánh con nếu có)?`)) return;
      try {
        await STATE.client.deleteQbankTreeNode(node.node_id);
        if (STATE.selectedNodeId === node.node_id) STATE.selectedNodeId = "";
        showMsg(`Đã xóa nhánh "${node.title}".`, "ok");
        await loadAllData();
      } catch (e) {
        showMsg("Lỗi xóa nhánh: " + e.message, "err");
      }
    });
  });
}

async function promptUpsertTreeNode(parentId, existingNode = null) {
  const { sg, grade } = getScope();
  const label = existingNode ? `Đổi tên nhánh "${existingNode.title}":` : (parentId ? "Nhập tên nhánh con mới:" : "Nhập tên Chương mới (cấp 1):");
  const title = prompt(label, existingNode ? existingNode.title : "");
  if (!title || !title.trim()) return;
  try {
    await STATE.client.upsertQbankTreeNode({
      node_id: existingNode ? existingNode.node_id : undefined,
      subject_group: sg,
      grade,
      parent_id: parentId || "",
      title: title.trim(),
      sort_order: existingNode ? Number(existingNode.sort_order || 0) : STATE.treeNodes.length
    });
    showMsg(existingNode ? "Đã cập nhật nhánh cây." : "Đã thêm nhánh cây chuẩn.", "ok");
    await loadAllData();
  } catch (e) {
    showMsg("Lỗi lưu nhánh cây: " + e.message, "err");
  }
}

function renderQuestionHtmlCard(q, idx, { tierMode = "T1", isPreview = false } = {}) {
  const qid = q.question_id || q.id || ("tmp_" + idx);
  const qt = String(q.q_type || q.type || "mc").toLowerCase();
  const bloom = q.taxonomy_tags?.bloom || q.level || "NB";
  const folder = Array.isArray(q.folder_path) && q.folder_path.length ? q.folder_path.join(" / ") : "";
  const stem = q.stem_html || q.stem || "";
  const ap = q.answer_payload || {};
  const opts = Array.isArray(q.options_json) ? q.options_json : (Array.isArray(q.options) ? q.options : (Array.isArray(q.tf_statements) ? q.tf_statements : []));
  const errs = isPreview ? (q.errors || []) : [];

  let bodyHtml = `<div class="q-stem">${safeHtml(stem)}</div>`;

  if (qt === "mc" && opts.length) {
    const ci = ap.correct_index !== undefined ? Number(ap.correct_index) : Number(q.correct_index ?? -1);
    bodyHtml += `<div class="opt-grid">` + opts.map((o, oi) => {
      const letter = String.fromCharCode(65 + oi);
      const html = typeof o === "string" ? o : (o?.html || o?.text || "");
      const isOk = oi === ci;
      return `<div class="opt-pill ${isOk ? "ans-ok" : ""}"><b>${letter}.</b> <span class="opt-item">${safeHtml(html)}</span></div>`;
    }).join("") + `</div>`;
  } else if (qt === "tf" && opts.length) {
    const tfAns = Array.isArray(ap.tf_answers) ? ap.tf_answers : (Array.isArray(q.tf_answers) ? q.tf_answers : opts.map(x => Boolean(x?.is_true ?? x?.ans)));
    bodyHtml += `<div style="margin-top:8px;display:flex;flex-direction:column;gap:4px">` + opts.map((o, oi) => {
      const key = (o && typeof o === "object" && o.key) ? o.key : String.fromCharCode(97 + oi);
      const html = typeof o === "string" ? o : (o?.html || o?.text || "");
      const isTrue = Boolean(tfAns[oi]);
      return `<div class="opt-pill ${isTrue ? "ans-ok" : ""}"><b>${escapeHtml(key)})</b> <span class="opt-item">${safeHtml(html)}</span> <span class="ans-secret" style="float:right;font-weight:700;color:${isTrue ? "#15803d" : "#b91c1c"}">${isTrue ? "Đúng" : "Sai"}</span></div>`;
    }).join("") + `</div>`;
  } else if (qt === "short") {
    const ans = ap.short_answer ?? q.short_answer ?? "";
    bodyHtml += `<div class="ans-secret" style="margin-top:6px;padding:6px 10px;border-radius:7px;background:#dcfce7;border:1px solid #86efac;font-size:13px"><b>Đáp án ngắn:</b> ${escapeHtml(String(ans))}</div>`;
  } else if (qt === "essay") {
    const rub = q.structured_rubric ? JSON.stringify(q.structured_rubric) : (q.essay_rubric || "");
    if (rub) {
      bodyHtml += `<div class="ans-secret" style="margin-top:6px;padding:6px 10px;border-radius:7px;background:#eff6ff;border:1px solid #bfdbfe;font-size:12.5px"><b>Biểu điểm:</b> ${escapeHtml(String(rub).slice(0, 260))}</div>`;
    }
  }

  const hdg = q.hdg_html || q.hdg || "";
  if (hdg) {
    bodyHtml += `<details class="ans-secret" ${STATE.expandHdg ? "open" : ""} style="margin-top:8px;padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;font-size:13px"><summary style="cursor:pointer;font-weight:600;color:#1e40af">Hướng dẫn giải [HDG]</summary><div style="margin-top:5px">${safeHtml(hdg)}</div></details>`;
  }

  if (isPreview && errs.length) {
    bodyHtml += `<div style="margin-top:6px;color:#b91c1c;font-size:12.5px"><b>Lỗi:</b> ${escapeHtml(errs.join(" | "))}</div>`;
  }

  // Error reports / reject notes
  const reports = Array.isArray(q.error_reports) ? q.error_reports.filter(r => !r.resolved) : [];
  if (!isPreview && reports.length) {
    bodyHtml += `<div style="margin-top:8px;padding:7px 10px;border-radius:7px;background:#fef2f2;border:1px solid #fca5a5;font-size:12.5px;color:#991b1b">` +
      reports.map(r => `<div><b>${r.kind === "REJECT_TO_PERSONAL" ? "↩ Trả về từ Nhóm" : "⚠ Báo lỗi"}:</b> ${escapeHtml(r.reason)} <i>(${escapeHtml(r.name || r.uid || "")})</i></div>`).join("") +
    `</div>`;
  }

  // Consensus bar for T2
  let statusChips = "";
  let actionsHtml = "";
  const isMine = STATE.claims && String(q.author_uid) === String(STATE.claims.uid);

  if (!isPreview) {
    if (tierMode === "T1") {
      statusChips += `<span class="nh-chip info">T1 Cá nhân</span>`;
      if (q.variant_group_id) statusChips += `<span class="nh-chip" title="Nhóm biến thể">🧬 ${escapeHtml(q.variant_group_id)}</span>`;
      actionsHtml =
        `<button type="button" class="btn btn-outline btn-sm" data-act="edit" data-qid="${escapeHtml(qid)}">✎ Sửa</button>` +
        `<button type="button" class="btn btn-ok btn-sm" data-act="share" data-qid="${escapeHtml(qid)}">📤 Gửi Nhóm</button>` +
        `<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-qid="${escapeHtml(qid)}">🗑</button>`;
    } else if (tierMode === "T2") {
      const cons = q.consensus || { approved_count: 0, required_count: 1 };
      const pct = cons.required_count ? Math.round((cons.approved_count / cons.required_count) * 100) : 0;
      const alreadyApp = (q.approvals || []).some(a => String(a.uid) === String(STATE.claims?.uid) && Number(a.rev || 1) === Number(q.current_rev || 1));
      if (q.tier === "GROUP_PENDING") {
        statusChips += `<span class="nh-chip warn">Chờ đồng thuận (${cons.approved_count}/${cons.required_count})</span>` +
          `<span class="nh-cons-bar"><span style="width:${pct}%"></span></span>`;
        if (!alreadyApp) {
          actionsHtml += `<button type="button" class="btn btn-ok btn-sm" data-act="approve" data-qid="${escapeHtml(qid)}">✅ Duyệt</button>`;
        } else {
          actionsHtml += `<span class="nh-chip ok">Bạn đã duyệt</span>`;
        }
        actionsHtml += `<button type="button" class="btn btn-outline btn-sm" data-act="reject" data-qid="${escapeHtml(qid)}">↩ Trả về T1</button>`;
      } else {
        statusChips += `<span class="nh-chip err">Cần sửa lại (đã tạm dừng bốc đề)</span>`;
        if (isMine) {
          actionsHtml += `<button type="button" class="btn btn-primary btn-sm" data-act="edit" data-qid="${escapeHtml(qid)}">✎ Sửa &amp; Gửi duyệt lại</button>`;
        }
      }
    } else if (tierMode === "T3") {
      statusChips += `<span class="nh-chip ok">T3 Toàn trường • rev ${Number(q.current_rev || 1)}</span>`;
      if (isMine) statusChips += `<span class="nh-chip info">Câu của tôi</span>`;
      if (q.variant_group_id) statusChips += `<span class="nh-chip">🧬 ${escapeHtml(q.variant_group_id)}</span>`;
      if (q.empirical_p !== undefined && q.empirical_p !== null) statusChips += `<span class="nh-chip">p=${Number(q.empirical_p).toFixed(2)}</span>`;
      actionsHtml =
        `<button type="button" class="btn btn-outline btn-sm" data-act="clone" data-qid="${escapeHtml(qid)}">🧬 Tạo biến thể → T1</button>` +
        `<button type="button" class="btn btn-danger btn-sm" data-act="report" data-qid="${escapeHtml(qid)}">⚠ Báo lỗi</button>`;
    }
  }

  const chkHtml = (!isPreview && tierMode === "T1")
    ? `<input type="checkbox" data-sel-qid="${escapeHtml(qid)}" ${STATE.selectedIds.has(qid) ? "checked" : ""} style="width:auto;margin-right:2px" />`
    : "";

  return `<article class="q-box ${errs.length ? "has-err" : ""}">` +
    `<div class="q-head">` +
      chkHtml +
      `<b>Câu ${idx + 1}</b>` +
      `<span class="nh-chip">${typeLabel(qt)}</span>` +
      levelBadge(bloom) +
      (folder ? `<span class="nh-chip" style="background:#f8fafc">${escapeHtml(folder)}</span>` : "") +
      statusChips +
      `<div class="q-actions">${actionsHtml}</div>` +
    `</div>` +
    bodyHtml +
  `</article>`;
}

function renderCoverageBoard(cov) {
  const { sg, grade } = getScope();
  const mapTable = (obj, emptyTxt) => {
    const entries = Object.entries(obj || {});
    if (!entries.length) return `<div style="font-size:12.5px;color:#64748b">${emptyTxt}</div>`;
    return entries.sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="nh-cov-row"><span>${escapeHtml(k)}</span><b>${v} câu</b></div>`).join("");
  };
  return `<div class="card" style="background:#f8fbff;border-color:#bfdbfe;padding:16px">` +
    `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">` +
      `<div><h3 style="margin:0">📊 Độ phủ Tầng 3: ${escapeHtml(sg)} Khối ${grade} (Chế độ mù 0 byte nội dung)</h3>` +
      `<div style="font-size:12.5px;color:#475569;margin-top:3px">Tài khoản BGH / Quản trị xem thống kê số lượng mà không mở đề/đáp án. Nếu bạn trực tiếp giảng dạy khối này, hãy cập nhật phân công trong Quản trị.</div></div>` +
      `<a href="./quantri.html" class="btn btn-outline btn-sm">⚙ Cập nhật phân công dạy</a>` +
    `</div>` +
    `<div style="margin-top:10px;font-size:15px"><b>Tổng số câu đã chuẩn hóa Toàn trường: ${Number(cov.total_count || 0)} câu</b></div>` +
    `<div class="nh-cov-grid">` +
      `<div class="nh-cov-card"><b>Theo Mức độ (Bloom)</b><div style="margin-top:6px">${mapTable(cov.by_bloom, "Chưa có dữ liệu")}</div></div>` +
      `<div class="nh-cov-card"><b>Theo Loại câu hỏi</b><div style="margin-top:6px">${mapTable(cov.by_type, "Chưa có dữ liệu")}</div></div>` +
      `<div class="nh-cov-card"><b>Theo Chương / Bài</b><div style="margin-top:6px">${mapTable(cov.by_folder, "Chưa có dữ liệu")}</div></div>` +
    `</div>` +
  `</div>`;
}

function renderActiveList() {
  const container = $("listContainer");
  if (!container) return;

  $("t1ImportBox")?.classList.toggle("hidden", STATE.activeTier !== "T1");
  $("t1BulkBar")?.classList.toggle("hidden", STATE.activeTier !== "T1");
  $("fT2Status")?.classList.toggle("hidden", STATE.activeTier !== "T2");
  $("fMineWrap")?.classList.toggle("hidden", STATE.activeTier !== "T3");

  container.classList.toggle("hide-ans", STATE.hideAns);
  $("bankImportPreview")?.classList.toggle("hide-ans", STATE.hideAns);

  if (STATE.activeTier === "T3" && STATE.t3Coverage) {
    container.innerHTML = renderCoverageBoard(STATE.t3Coverage);
    return;
  }
  if (STATE.activeTier === "T3" && STATE.t3ForbiddenReason) {
    container.innerHTML = `<div class="nh-empty">🔒 ${escapeHtml(STATE.t3ForbiddenReason)}<br/><span style="font-size:12.5px">Tầng 3 chỉ mở nội dung cho giáo viên được phân công đúng <b>Môn × Khối dạy</b>.</span></div>`;
    return;
  }
  if (STATE.activeTier === "T2" && STATE.t2ForbiddenReason) {
    container.innerHTML = `<div class="nh-empty">🔒 ${escapeHtml(STATE.t2ForbiddenReason)}<br/><span style="font-size:12.5px">Tầng 2 khóa chéo nghiêm ngặt theo đúng <b>Nhóm môn / Phân môn</b>.</span></div>`;
    return;
  }

  const qText = ($("fSearch")?.value || "").trim().toLowerCase();
  const fType = ($("fType")?.value || "").toLowerCase();
  const fBloom = ($("fBloom")?.value || "").toUpperCase();
  const fT2Status = $("fT2Status")?.value || "";

  let list = activeTierItems().slice();
  list = list.filter(q => {
    if (!folderMatchesNode(q.folder_path, STATE.selectedNodeId)) return false;
    if (fType && String(q.q_type || "").toLowerCase() !== fType) return false;
    if (fBloom && String(q.taxonomy_tags?.bloom || "").toUpperCase() !== fBloom) return false;
    if (STATE.activeTier === "T2" && fT2Status && q.tier !== fT2Status) return false;
    if (qText) {
      const hay = stripTags(q.stem_html || "") + " " + JSON.stringify(q.options_json || "") + " " + stripTags(q.hdg_html || "");
      if (!hay.toLowerCase().includes(qText)) return false;
    }
    return true;
  });

  if ($("selCount")) $("selCount").textContent = String(STATE.selectedIds.size);

  if (!list.length) {
    const emptyMsg = STATE.activeTier === "T1"
      ? "Chưa có câu hỏi nào ở Tầng 1 trong nhánh này. Hãy nhập tệp Word, dán text, mở Trạm Tiền kiểm hoặc bấm <b>+ Soạn 1 câu mới</b>."
      : STATE.activeTier === "T2"
        ? "Không có câu hỏi nào đang chờ thẩm định hoặc cần sửa lại trong Nhóm môn này."
        : "Chưa có câu hỏi nào đã đạt đồng thuận 100% ở Tầng 3 cho phạm vi này.";
    container.innerHTML = `<div class="nh-empty">${emptyMsg}</div>`;
    return;
  }

  container.innerHTML = list.map((q, i) => renderQuestionHtmlCard(q, i, { tierMode: STATE.activeTier })).join("");
  renderMathIn(container);

  container.querySelectorAll("[data-sel-qid]").forEach(chk => {
    chk.addEventListener("change", () => {
      if (chk.checked) STATE.selectedIds.add(chk.dataset.selQid);
      else STATE.selectedIds.delete(chk.dataset.selQid);
      if ($("selCount")) $("selCount").textContent = String(STATE.selectedIds.size);
    });
  });
  container.querySelectorAll("[data-act]").forEach(btn => {
    btn.addEventListener("click", () => handleCardAction(btn.dataset.act, btn.dataset.qid));
  });
}

async function handleCardAction(act, qid) {
  const all = [...STATE.itemsT1, ...STATE.itemsT2, ...STATE.itemsT3];
  const q = all.find(x => x.question_id === qid);
  if (!q) return;

  if (act === "edit") {
    openEditorModal({ qid, tier: STATE.activeTier, q });
    return;
  }
  if (act === "delete") {
    if (!confirm("Xóa vĩnh viễn câu hỏi này khỏi Tầng 1 (Cá nhân)?")) return;
    try {
      await STATE.client.deletePersonalQuestion(qid);
      STATE.selectedIds.delete(qid);
      showMsg("Đã xóa câu hỏi khỏi Tầng 1.", "ok");
      await loadAllData();
    } catch (e) {
      showMsg("Lỗi xóa câu: " + e.message, "err");
    }
    return;
  }
  if (act === "share") {
    try {
      const payload = {};
      if (isUnassignedPath(q.folder_path) && STATE.treeNodes.length) {
        const selPath = getSelectedFolderPath();
        if (isUnassignedPath(selPath)) {
          return showMsg("Tổ đã dựng cây chuẩn: hãy chọn 1 nhánh Chương/Bài bên trái hoặc sửa câu để gán nhánh trước khi gửi Nhóm.", "warn");
        }
        payload.folder_path = selPath;
      }
      const res = await STATE.client.shareQuestionToGroup(qid, payload);
      const promoted = res?.state?.school_published === true;
      showMsg(promoted
        ? "Đã đạt đồng thuận 1/1 và tự động đưa câu lên Tầng 3 (Toàn trường)!"
        : "Đã gửi câu lên Tầng 2 (rời khỏi T1) chờ 100% thành viên Nhóm đồng thuận.", "ok");
      await loadAllData();
    } catch (e) {
      showMsg("Không gửi được câu lên T2: " + (e.data?.message || e.message), "err");
    }
    return;
  }
  if (act === "approve") {
    try {
      const res = await STATE.client.approveGroupQuestion(qid);
      const promoted = res?.state?.school_published === true;
      showMsg(promoted
        ? "Đã đủ 100% đồng thuận Nhóm! Câu hỏi đã rời T2 và chuyển thẳng lên Tầng 3."
        : `Đã ghi nhận đồng thuận (${res?.consensus?.approved_count || 0}/${res?.consensus?.required_count || 0}).`, "ok");
      await loadAllData();
    } catch (e) {
      showMsg("Lỗi duyệt câu: " + e.message, "err");
    }
    return;
  }
  if (act === "reject") {
    const reason = prompt("Nhập lý do trả câu này về Tầng 1 cho tác giả sửa:");
    if (!reason || !reason.trim()) return;
    try {
      await STATE.client.rejectGroupQuestion(qid, reason.trim());
      showMsg("Đã trả câu về Tầng 1 (0 bản sao) kèm lý do để tác giả chỉnh sửa.", "ok");
      await loadAllData();
    } catch (e) {
      showMsg("Lỗi trả về T1: " + e.message, "err");
    }
    return;
  }
  if (act === "report") {
    const reason = prompt("Nhập lý do báo lỗi (câu sẽ tạm dừng bốc đề ở T3 và chuyển về T2 Cần sửa):");
    if (!reason || !reason.trim()) return;
    try {
      await STATE.client.reportGroupQuestionError(qid, reason.trim());
      showMsg("Đã báo lỗi! Câu đã tạm rút khỏi T3 về T2 (Cần sửa lại) để tác giả cập nhật.", "ok");
      await loadAllData();
    } catch (e) {
      showMsg("Lỗi báo lỗi: " + e.message, "err");
    }
    return;
  }
  if (act === "clone") {
    if (!confirm("Tạo 1 biến thể mới ở Tầng 1 từ câu này? (Hệ thống tự gắn chung mã họ biến thể để không bốc trùng vào cùng ca thi)")) return;
    try {
      const res = await STATE.client.cloneVariantQuestion(qid, {});
      showMsg(`Đã tạo biến thể mới tại Tầng 1 (mã họ ${res.variant_group_id}). Đang chuyển về T1 để bạn sửa số liệu!`, "ok");
      STATE.activeTier = "T1";
      syncTierButtons();
      await loadAllData();
      if (res.question) openEditorModal({ qid: res.question.question_id, tier: "T1", q: res.question });
    } catch (e) {
      showMsg("Lỗi tạo biến thể: " + e.message, "err");
    }
  }
}

function syncTierButtons() {
  document.querySelectorAll(".nh-tier-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.tier === STATE.activeTier);
  });
}

async function ensureCloudAuth() {
  const res = await STATE.client.ensureFirebaseAuth({ timeoutMs: 7000 });
  if (res.ok) {
    STATE.claims = res.claims || STATE.client.getJwtClaims() || {};
    const grps = Array.isArray(STATE.claims.subject_groups) && STATE.claims.subject_groups.length ? STATE.claims.subject_groups.join(", ") : "Chưa khai báo";
    const tss = Array.isArray(STATE.claims.teaching_scopes) && STATE.claims.teaching_scopes.length ? STATE.claims.teaching_scopes.join(", ") : "Chưa phân công";
    $("cloudAuthBadge").innerHTML = `✅ Cloud Core PG16 • <b>${escapeHtml(STATE.claims.name || STATE.claims.email || STATE.claims.uid)}</b> • Nhóm: <code>${escapeHtml(grps)}</code> • Dạy: <code>${escapeHtml(tss)}</code>`;
    $("linkQuantri")?.classList.toggle("hidden", !isAdminOrBoard());
    return true;
  }
  $("cloudAuthBadge").innerHTML = `❌ Chưa xác thực Cloud Core: ${escapeHtml(res.message || res.reason || "Lỗi mạng")}`;
  return false;
}

async function loadAllData() {
  const { sg, grade } = getScope();
  const mineOnly = Boolean($("fMineOnly")?.checked);
  STATE.t3Coverage = null;
  STATE.t3ForbiddenReason = "";
  STATE.t2ForbiddenReason = "";

  try {
    const authOk = await ensureCloudAuth();
    if (!authOk) {
      renderActiveList();
      return;
    }

    const qBase = `subject_group=${encodeURIComponent(sg)}&grade=${grade}`;
    const [treeRes, t1Res] = await Promise.all([
      STATE.client.listQbankTree(qBase).catch(() => ({ nodes: [], can_manage_tree: false })),
      STATE.client.listPersonalQuestions(qBase).catch(() => ({ items: [], summary_counts: {} }))
    ]);
    STATE.treeNodes = Array.isArray(treeRes.nodes) ? treeRes.nodes : [];
    STATE.canManageTree = Boolean(treeRes.can_manage_tree);
    STATE.itemsT1 = Array.isArray(t1Res.items) ? t1Res.items : [];
    STATE.summaryCounts = t1Res.summary_counts || STATE.summaryCounts;

    try {
      const t2Res = await STATE.client.listGroupQuestions(qBase);
      STATE.itemsT2 = Array.isArray(t2Res.items) ? t2Res.items : [];
    } catch (e) {
      STATE.itemsT2 = [];
      STATE.t2ForbiddenReason = e.status === 403
        ? `Bạn không thuộc Nhóm môn ${sg} nên không xem được hàng chờ Tầng 2.`
        : ("Lỗi tải Tầng 2: " + e.message);
    }

    try {
      const t3Res = await STATE.client.listSchoolQuestions(qBase + (mineOnly ? "&mine_only=1" : ""));
      STATE.itemsT3 = Array.isArray(t3Res.items) ? t3Res.items : [];
    } catch (e) {
      STATE.itemsT3 = [];
      if (e.status === 403) {
        if (isAdminOrBoard()) {
          try {
            const cov = await STATE.client.listSchoolQuestions(`mode=coverage&${qBase}`);
            STATE.t3Coverage = cov;
          } catch {
            STATE.t3ForbiddenReason = `Tài khoản chưa được phân công giảng dạy ${sg} Khối ${grade}.`;
          }
        } else {
          STATE.t3ForbiddenReason = e.data?.message || `Tài khoản không được phân công giảng dạy ${sg} Khối ${grade}.`;
        }
      } else {
        STATE.t3ForbiddenReason = "Lỗi tải Tầng 3: " + e.message;
      }
    }

    renderSummaryStrip();
    renderTree();
    renderActiveList();
  } catch (e) {
    showMsg("Lỗi tải dữ liệu PostgreSQL 16: " + e.message, "err");
  }
}

// ==================== NHAP DE & CHUAN HOA (GIU 100% HOOK CHO v45-nh-normalizer & v50-precheck-bridge) ====================
function showPendingImport(parsed) {
  STATE.pendingImport = parsed;
  const list = Array.isArray(parsed?.questions) ? parsed.questions : [];
  const errCnt = list.filter(q => (q.errors || []).length > 0).length;
  const s = parsed?.summary || {
    total: list.length,
    mc: list.filter(q => q.type === "mc").length,
    tf: list.filter(q => q.type === "tf").length,
    short: list.filter(q => q.type === "short").length,
    essay: list.filter(q => q.type === "essay").length,
    errorCount: errCnt
  };
  $("bankImportSummary").innerHTML =
    `📄 <b>${escapeHtml(parsed.fileName || "Đề nhập")}</b>: ${s.total} câu (${s.mc} MC • ${s.tf} Đ/S • ${s.short} Điền ngắn • ${s.essay} Tự luận) • ` +
    (s.errorCount > 0 ? `<span style="color:#b91c1c">❌ ${s.errorCount} câu cần rà soát</span>` : `<span style="color:#15803d">✅ 0 lỗi cấu trúc</span>`) +
    (parsed.espkg_verified ? ` • <span style="color:#0f766e">🛡️ Zero-Trust SHA-256 ĐẠT</span>` : "");
  $("bankImportPreview").innerHTML = list.map((q, i) => renderQuestionHtmlCard(q, i, { isPreview: true })).join("");
  renderMathIn($("bankImportPreview"));
  $("btnSaveBankImport").disabled = (list.length - s.errorCount) <= 0;
  $("btnNormalizeImport").disabled = list.length === 0;
  window.dispatchEvent(new CustomEvent("es:bank-import", { detail: parsed }));
}

function mapLocalQuestionToApiItem(q, folderPath) {
  const qt = String(q.type || q.q_type || "mc").toLowerCase();
  const tfStatements = Array.isArray(q.tf_statements) ? q.tf_statements : [];
  const rawOptions = qt === "tf"
    ? tfStatements.map((s, idx) => ({ key: s.key || String.fromCharCode(97 + idx), html: s.html || s.text || "", is_true: Boolean(s.is_true ?? s.ans) }))
    : (Array.isArray(q.options) ? q.options.map(o => typeof o === "string" ? o : (o?.html || o?.text || "")) : []);
  const tfAnswers = qt === "tf"
    ? (Array.isArray(q.tf_answers) && q.tf_answers.length ? q.tf_answers.map(Boolean) : tfStatements.map(s => Boolean(s.is_true ?? s.ans)))
    : undefined;
  const hdg = q.hdg || q.hdg_html || "";
  const rubricTxt = q.essay_rubric || "";
  let structuredRubric = q.structured_rubric || null;
  if (!structuredRubric && qt === "essay" && (hdg || rubricTxt)) {
    try { structuredRubric = parseStructuredRubricFromHdg(hdg || rubricTxt, Number(q.max_pts || 1.0)); } catch {}
  }
  return {
    type: qt,
    level: q.level || (q.taxonomy_tags && q.taxonomy_tags.bloom) || "NB",
    stem_html: q.stem_html || q.stem || "",
    options: qt === "tf" ? undefined : rawOptions,
    tf_statements: qt === "tf" ? rawOptions : undefined,
    correct_index: qt === "mc" ? Number(q.correct_index ?? 0) : undefined,
    tf_answers: tfAnswers,
    short_answer: qt === "short" ? String(q.short_answer ?? "") : undefined,
    accepted: qt === "short" ? (Array.isArray(q.accepted) && q.accepted.length ? q.accepted : (q.short_answer != null ? [String(q.short_answer)] : [])) : undefined,
    hdg_html: hdg,
    essay_rubric: rubricTxt || undefined,
    structured_rubric: structuredRubric || undefined,
    folder_path: folderPath && folderPath.length ? folderPath : ["Chưa phân loại"],
    variant_group_id: q.variant_group_id || undefined,
    estimated_sec: Number(q.estimated_sec || (qt === "essay" ? 300 : qt === "tf" ? 150 : 90)),
    autofix_log: Array.isArray(q.autofix_log) ? q.autofix_log : [],
    precheck_sha256: q.precheck_sha256 || STATE.pendingImport?.espkg_sha256 || undefined,
    taxonomy_tags: { bloom: q.level || "NB", ...(q.taxonomy_tags || {}) }
  };
}

async function savePendingImportToTier1() {
  if (!STATE.pendingImport || !Array.isArray(STATE.pendingImport.questions)) return;
  const validQs = STATE.pendingImport.questions.filter(q => !(q.errors || []).length);
  if (!validQs.length) return showMsg("Không có câu hợp lệ nào để lưu. Hãy bấm Chuẩn hóa trước.", "warn");
  const { sg, grade, subjectCode, track } = getScope();
  const folderPath = getSelectedFolderPath();
  const items = validQs.map(q => mapLocalQuestionToApiItem(q, folderPath));

  try {
    $("btnSaveBankImport").disabled = true;
    const res = await STATE.client.importPersonalQuestions({
      subject_group: sg,
      subject_code: subjectCode,
      sub_subject: track === "core" ? "" : track,
      grade,
      folder_path: folderPath,
      items
    });
    const skipped = Number(res.skipped_duplicates || 0);
    showMsg(`Đã lưu ${Number(res.imported_count || 0)} câu vào Tầng 1 (PostgreSQL 16)${skipped ? ` • Tự bỏ qua ${skipped} câu trùng nội dung` : ""}.`, "ok");
    STATE.pendingImport = null;
    $("bankImportSummary").innerHTML = "";
    $("bankImportPreview").innerHTML = "";
    $("bankFileInp").value = "";
    $("btnNormalizeImport").disabled = true;
    if ($("esNormAutoHint")) $("esNormAutoHint").style.display = "none";
    await loadAllData();
  } catch (e) {
    $("btnSaveBankImport").disabled = false;
    showMsg("Lỗi lưu vào Tầng 1: " + e.message, "err");
  }
}

window.__esNormalizerHost = {
  getPending: () => STATE.pendingImport,
  showMsg: (m, k) => showMsg(m, k),
  applyPending: (qs, optFileName) => {
    const list = Array.isArray(qs) ? qs : (qs?.questions || null);
    if (!list) return;
    const fileName = optFileName || STATE.pendingImport?.fileName || "Đề đã chuẩn hóa";
    const summary = {
      total: list.length,
      mc: list.filter(q => q.type === "mc").length,
      tf: list.filter(q => q.type === "tf").length,
      short: list.filter(q => q.type === "short").length,
      essay: list.filter(q => q.type === "essay").length,
      errorCount: list.filter(q => (q.errors || []).length > 0).length
    };
    showPendingImport({ ...(STATE.pendingImport || {}), fileName, questions: list, summary });
    showMsg("Đã chuẩn hóa xong! Hãy bấm [Lưu vào Tầng 1 (PG16)].", "ok");
  },
  loadEspkgPending: (qs, pkg, sourceLabel) => {
    const list = Array.isArray(qs) ? qs : [];
    const summary = {
      total: list.length,
      mc: list.filter(q => q.type === "mc").length,
      tf: list.filter(q => q.type === "tf").length,
      short: list.filter(q => q.type === "short").length,
      essay: list.filter(q => q.type === "essay").length,
      errorCount: 0
    };
    showPendingImport({
      fileName: `${pkg?.file_name || "Goi_TienKiem.espkg.json"} (${sourceLabel || "Trạm Tiền kiểm"})`,
      questions: list,
      summary,
      espkg_sha256: pkg?.integrity_sha256 || "",
      espkg_verified: Boolean(pkg?.audit_summary?.audit_passed)
    });
    showMsg(`Đã nạp gói chuẩn .espkg.json (${list.length} câu, xác thực SHA-256). Bấm [Lưu vào Tầng 1 (PG16)]!`, "ok");
  },
  getAssembled: () => null,
  applyAssembled: () => {}
};

// ==================== MODAL SOAN / SUA CAU HOI (+ DAN ANH NEN + AUDIT KATEX) ====================
function renderEditorAnsFields(qType, q = null) {
  const wrap = $("qeAnsArea");
  const ap = q?.answer_payload || {};
  const opts = Array.isArray(q?.options_json) ? q.options_json : [];

  if (qType === "mc") {
    const ci = Number.isInteger(ap.correct_index) ? ap.correct_index : 0;
    wrap.innerHTML = `<label>Các phương án lựa chọn (chọn 1 đáp án đúng)</label><div style="display:grid;gap:6px">` +
      [0, 1, 2, 3].map(i => {
        const val = typeof opts[i] === "string" ? opts[i] : (opts[i]?.html || opts[i]?.text || "");
        return `<div style="display:flex;gap:8px;align-items:center">` +
          `<input type="radio" name="qeMcCorrect" value="${i}" ${i === ci ? "checked" : ""} style="width:auto" />` +
          `<b>${String.fromCharCode(65 + i)}.</b>` +
          `<input id="qeOpt_${i}" type="text" value="${escapeHtml(val)}" placeholder="Nội dung đáp án ${String.fromCharCode(65 + i)}" />` +
        `</div>`;
      }).join("") + `</div>`;
  } else if (qType === "tf") {
    const tfAns = Array.isArray(ap.tf_answers) ? ap.tf_answers : [false, false, false, false];
    wrap.innerHTML = `<label>4 ý Đúng / Sai (tích chọn ý nào Đúng)</label><div style="display:grid;gap:6px">` +
      [0, 1, 2, 3].map(i => {
        const val = typeof opts[i] === "string" ? opts[i] : (opts[i]?.html || opts[i]?.text || "");
        return `<div style="display:flex;gap:8px;align-items:center">` +
          `<input id="qeTfChk_${i}" type="checkbox" ${tfAns[i] ? "checked" : ""} style="width:auto" />` +
          `<b>${String.fromCharCode(97 + i)})</b>` +
          `<input id="qeTfTxt_${i}" type="text" value="${escapeHtml(val)}" placeholder="Nội dung mệnh đề ${String.fromCharCode(97 + i)}" />` +
        `</div>`;
      }).join("") + `</div>`;
  } else if (qType === "short") {
    wrap.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">` +
      `<div><label for="qeShortAns">Đáp án chuẩn</label><input id="qeShortAns" type="text" value="${escapeHtml(String(ap.short_answer ?? ""))}" placeholder="VD: 12,5" /></div>` +
      `<div><label for="qeShortAcc">Các dạng tương đương (phân cách bằng dấu phẩy)</label><input id="qeShortAcc" type="text" value="${escapeHtml((ap.accepted || []).join(", "))}" placeholder="VD: 12.5, 25/2" /></div>` +
    `</div>`;
  } else {
    const rub = q?.structured_rubric ? JSON.stringify(q.structured_rubric, null, 2) : "";
    wrap.innerHTML = `<label for="qeEssayRubric">Tiêu chí chấm / Rubric JSON (hoặc ghi trong [HDG] bên dưới)</label><textarea id="qeEssayRubric" rows="2" placeholder="Tự động bóc mốc điểm từ [HDG] nếu để trống">${escapeHtml(rub)}</textarea>`;
  }
}

function refreshEditorPreview() {
  const stem = $("qeStem").value || "";
  $("qePreview").innerHTML = safeHtml(stem);
  renderMathIn($("qePreview"));
  const issues = checkMathIssues({ stem_html: stem, type: $("qeType").value });
  $("qeMathAudit").innerHTML = issues.length
    ? `<span style="color:#b91c1c">⚠️ Kiểm định KaTeX: ${escapeHtml(issues.join(" | "))}</span>`
    : `<span style="color:#15803d">✅ Công thức KaTeX hợp lệ</span>`;
}

function openEditorModal(target = null) {
  STATE.editorTarget = target;
  const q = target?.q || null;
  const isEdit = Boolean(target?.qid);
  $("qeModalTitle").textContent = isEdit
    ? (target.tier === "T2" ? "Sửa câu hỏi & Gửi duyệt lại Nhóm (rev + 1)" : "Sửa câu hỏi (Tầng 1)")
    : "Soạn câu hỏi mới vào Tầng 1 (Cá nhân)";
  $("qeType").value = q ? String(q.q_type || "mc").toLowerCase() : "mc";
  $("qeType").disabled = isEdit;
  $("qeBloom").value = q ? String(q.taxonomy_tags?.bloom || "NB").toUpperCase() : "NB";
  $("qeEstSec").value = String(q?.estimated_sec || 90);
  renderFolderSelectOptions($("qeFolder"), q?.folder_path || getSelectedFolderPath());
  $("qeStem").value = q?.stem_html || "";
  $("qeHdg").value = q?.hdg_html || "";
  renderEditorAnsFields($("qeType").value, q);
  $("qeFootHint").textContent = isEdit
    ? `question_id: ${target.qid} • sửa trực tiếp trên 1 bản ghi (0 bản sao)`
    : "Gợi ý: có thể dán ảnh chụp màn hình bằng Ctrl + V ngay trong ô đề bài.";
  refreshEditorPreview();
  $("v88QEditorModal").classList.add("open");
}

async function saveEditorModal() {
  const qt = $("qeType").value;
  const bloom = $("qeBloom").value;
  const estSec = Number($("qeEstSec").value || 90);
  const fVal = $("qeFolder").value;
  const folderPath = fVal === "__UNASSIGNED__" ? ["Chưa phân loại"] : JSON.parse(fVal);
  const stemHtml = $("qeStem").value.trim();
  const hdgHtml = $("qeHdg").value.trim();
  if (!stemHtml) return alert("Nội dung đề bài không được để trống.");

  let optionsJson = null;
  let answerPayload = {};
  let structuredRubric = null;

  if (qt === "mc") {
    optionsJson = [0, 1, 2, 3].map(i => ($("qeOpt_" + i)?.value || "").trim());
    const checked = document.querySelector('input[name="qeMcCorrect"]:checked');
    answerPayload = { correct_index: checked ? Number(checked.value) : 0 };
  } else if (qt === "tf") {
    optionsJson = [0, 1, 2, 3].map(i => ({ key: String.fromCharCode(97 + i), html: ($("qeTfTxt_" + i)?.value || "").trim() }));
    answerPayload = { tf_answers: [0, 1, 2, 3].map(i => Boolean($("qeTfChk_" + i)?.checked)) };
  } else if (qt === "short") {
    const sa = ($("qeShortAns")?.value || "").trim();
    const acc = ($("qeShortAcc")?.value || "").split(",").map(s => s.trim()).filter(Boolean);
    answerPayload = { short_answer: sa, accepted: acc.length ? acc : (sa ? [sa] : []) };
  } else {
    const rawRub = ($("qeEssayRubric")?.value || "").trim();
    if (rawRub.startsWith("{") || rawRub.startsWith("[")) {
      try { structuredRubric = JSON.parse(rawRub); } catch { structuredRubric = null; }
    }
    if (!structuredRubric && hdgHtml) {
      try { structuredRubric = parseStructuredRubricFromHdg(hdgHtml, 1.0); } catch {}
    }
  }

  try {
    $("qeSaveBtn").disabled = true;
    if (STATE.editorTarget?.qid) {
      await STATE.client.reviseQuestion(STATE.editorTarget.qid, {
        stem_html: stemHtml,
        options_json: optionsJson,
        answer_payload: answerPayload,
        structured_rubric: structuredRubric,
        hdg_html: hdgHtml,
        taxonomy_tags: { bloom },
        estimated_sec: estSec,
        folder_path: folderPath,
        resubmit_group: STATE.editorTarget.tier === "T2"
      });
      showMsg(STATE.editorTarget.tier === "T2"
        ? "Đã cập nhật rev mới & gửi lại Tầng 2 chờ 100% Nhóm duyệt!"
        : "Đã cập nhật câu hỏi ở Tầng 1.", "ok");
    } else {
      const { sg, grade, subjectCode, track } = getScope();
      const res = await STATE.client.importPersonalQuestions({
        subject_group: sg,
        subject_code: subjectCode,
        sub_subject: track === "core" ? "" : track,
        grade,
        folder_path: folderPath,
        items: [{
          type: qt,
          level: bloom,
          stem_html: stemHtml,
          options_json: optionsJson,
          answer_payload: answerPayload,
          structured_rubric: structuredRubric,
          hdg_html: hdgHtml,
          estimated_sec: estSec,
          folder_path: folderPath,
          taxonomy_tags: { bloom }
        }]
      });
      if (res.skipped_duplicates) {
        return showMsg("Câu hỏi này đã trùng nội dung với câu sẵn có trong kho (T1 của bạn hoặc T2/T3).", "warn");
      }
      showMsg("Đã tạo câu hỏi mới ở Tầng 1 (PostgreSQL 16).", "ok");
    }
    $("v88QEditorModal").classList.remove("open");
    await loadAllData();
  } catch (e) {
    showMsg("Lỗi lưu câu hỏi: " + e.message, "err");
  } finally {
    $("qeSaveBtn").disabled = false;
  }
}

async function handleStemPasteImage(ev) {
  const items = ev.clipboardData?.items || [];
  for (const it of items) {
    if (it.type && it.type.startsWith("image/")) {
      ev.preventDefault();
      const blob = it.getAsFile();
      if (!blob) return;
      try {
        const comp = await compressImageBlob(blob);
        let dataUrl = typeof comp === "string" ? comp : (comp?.dataUrl || comp?.data_url || comp?.src || "");
        if (!dataUrl) {
          dataUrl = await new Promise((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result || ""));
            fr.onerror = rej;
            fr.readAsDataURL(blob);
          });
        }
        const tag = `\n<img class="es-q-img" src="${dataUrl}" alt="Hình minh họa" />\n`;
        const ta = $("qeStem");
        const s = ta.selectionStart ?? ta.value.length;
        const e = ta.selectionEnd ?? s;
        ta.value = ta.value.slice(0, s) + tag + ta.value.slice(e);
        refreshEditorPreview();
        showMsg("Đã nén và chèn ảnh vào câu hỏi.", "ok");
      } catch (err) {
        showMsg("Không chèn được ảnh: " + err.message, "err");
      }
      return;
    }
  }
}

// ==================== QUET TRUNG & GOM HO BIEN THE ====================
async function openDedupModal() {
  const pool = [...STATE.itemsT1, ...STATE.itemsT3];
  const body = $("ddBody");
  $("v88DedupModal").classList.add("open");
  if (pool.length < 2) {
    body.innerHTML = `<div class="nh-empty">Cần tối thiểu 2 câu hỏi trong T1 + T3 để quét trùng.</div>`;
    return;
  }
  body.innerHTML = `<div>⏳ Đang phân tích dấu vân tay ngữ nghĩa &amp; phép toán trên ${pool.length} câu (T1 + T3)…</div>`;
  try {
    const normEntries = pool.map(q => ({
      id: q.question_id,
      type: q.q_type,
      stem_html: q.stem_html || "",
      options: Array.isArray(q.options_json) ? q.options_json.map(o => typeof o === "string" ? o : (o?.html || "")) : [],
      tf_statements: Array.isArray(q.options_json) ? q.options_json : [],
      variant_group_id: q.variant_group_id || "",
      _raw: q
    }));
    const scanRes = await scanExistingDuplicates(normEntries);
    const pairs = Array.isArray(scanRes) ? scanRes : (scanRes?.pairs || scanRes?.duplicates || scanRes?.groups || []);
    const clusters = clusterVariantGroups(normEntries);
    const multiClusters = (Array.isArray(clusters) ? clusters : Object.values(clusters || {})).filter(c => Array.isArray(c) ? c.length > 1 : (c?.items?.length > 1));

    let html = `<div style="font-size:13.5px;margin-bottom:10px">Đã quét <b>${pool.length}</b> câu (T1: ${STATE.itemsT1.length} • T3: ${STATE.itemsT3.length}).</div>`;
    html += `<h4 style="margin:8px 0">1. Cặp câu trùng / gần trùng (${pairs.length})</h4>`;
    if (!pairs.length) {
      html += `<div class="nh-chip ok">✅ Không phát hiện cặp câu trùng nào!</div>`;
    } else {
      html += pairs.slice(0, 40).map(p => {
        const a = p.a || p.q1 || (Array.isArray(p) ? p[0] : null);
        const b = p.b || p.q2 || (Array.isArray(p) ? p[1] : null);
        const sim = p.similarity ?? p.score ?? p.jaccard;
        return `<div class="q-box" style="font-size:12.5px"><b>Tương đồng ${sim != null ? Math.round(Number(sim) * 100) + "%" : "cao"}</b><br/>• ${escapeHtml(stripTags(a?.stem_html || "").slice(0, 110))}<br/>• ${escapeHtml(stripTags(b?.stem_html || "").slice(0, 110))}</div>`;
      }).join("");
    }
    html += `<h4 style="margin:14px 0 8px">2. Cụm câu họ biến thể (cùng dạng bài, đổi số: ${multiClusters.length})</h4>`;
    if (!multiClusters.length) {
      html += `<div style="font-size:12.5px;color:#64748b">Chưa phát hiện cụm câu cùng dạng đổi số liệu.</div>`;
    } else {
      html += multiClusters.slice(0, 30).map((c, i) => {
        const arr = Array.isArray(c) ? c : (c.items || []);
        return `<div class="q-box" style="font-size:12.5px"><b>Cụm #${i + 1} (${arr.length} câu):</b><br/>${arr.map(x => `• [${escapeHtml(x._raw?.tier === "PERSONAL" ? "T1" : "T3")}] ${escapeHtml(stripTags(x.stem_html || "").slice(0, 95))}`).join("<br/>")}</div>`;
      }).join("");
    }
    body.innerHTML = html;
  } catch (e) {
    body.innerHTML = `<div style="color:#b91c1c">Lỗi quét trùng: ${escapeHtml(e.message)}</div>`;
  }
}

// ==================== RUT DE & XUAT WORD IN GIAY (1-4 MA DE + [HDG] + CLASS_EXAM) ====================
function getWordExportPool() {
  const useT1 = Boolean($("weSrcT1")?.checked);
  const useT3 = Boolean($("weSrcT3")?.checked);
  const brVal = $("weBranch")?.value || "";
  const brPath = brVal && brVal !== "__UNASSIGNED__" ? JSON.parse(brVal) : null;
  let combined = [];
  if (useT1) combined = combined.concat(STATE.itemsT1);
  if (useT3 && !STATE.t3Coverage && !STATE.t3ForbiddenReason) combined = combined.concat(STATE.itemsT3);
  if (brVal === "__UNASSIGNED__") combined = combined.filter(q => isUnassignedPath(q.folder_path));
  else if (brPath) combined = combined.filter(q => brPath.every((seg, i) => String(q.folder_path?.[i] || "").trim().toLowerCase() === String(seg || "").trim().toLowerCase()));
  return combined;
}

function renderWordExportMatrix() {
  const pool = getWordExportPool();
  const types = ["mc", "tf", "short", "essay"];
  const blooms = ["NB", "TH", "VD", "VDC"];
  const wrap = $("weMatrixWrap");
  let html = `<table class="es-word-table" style="width:100%"><thead><tr><th>Loại câu \\ Mức độ</th>${blooms.map(b => `<th style="text-align:center">${b}</th>`).join("")}<th style="text-align:center">Tổng dòng</th></tr></thead><tbody>`;
  for (const t of types) {
    html += `<tr><td><b>${typeLabel(t)}</b></td>`;
    let rowTot = 0;
    for (const b of blooms) {
      const cands = pool.filter(q => String(q.q_type || "").toLowerCase() === t && String(q.taxonomy_tags?.bloom || "NB").toUpperCase() === b);
      const distinct = cands.length ? countDistinctVariantSlots(cands.map(q => ({
        id: q.question_id, type: q.q_type, stem_html: q.stem_html || "",
        options: Array.isArray(q.options_json) ? q.options_json.map(o => typeof o === "string" ? o : (o?.html || "")) : [],
        variant_group_id: q.variant_group_id || ""
      }))) : 0;
      rowTot += distinct;
      html += `<td style="text-align:center"><input type="number" min="0" max="${cands.length}" value="0" data-we-cell="${t}|${b}" style="width:54px;text-align:center;padding:3px" ${cands.length ? "" : "disabled"} /><div style="font-size:11px;color:#64748b">Có ${cands.length}${distinct !== cands.length ? ` (${distinct} slot)` : ""}</div></td>`;
    }
    html += `<td style="text-align:center;color:#475569">${rowTot}</td></tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
  $("weStatus").textContent = `Tổng nguồn sẵn sàng: ${pool.length} câu (không rút câu từ T2).`;
}

function seededShuffle(arr, seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function drawQuestionsForWordExport() {
  const pool = getWordExportPool();
  const picked = [];
  const pickedProfiles = [];
  let missing = 0;

  document.querySelectorAll("[data-we-cell]").forEach(inp => {
    const need = Number(inp.value || 0);
    if (need <= 0) return;
    const [t, b] = inp.dataset.weCell.split("|");
    const cands = pool.filter(q => String(q.q_type || "").toLowerCase() === t && String(q.taxonomy_tags?.bloom || "NB").toUpperCase() === b);
    const wrapped = cands.map(q => ({
      id: q.question_id,
      type: q.q_type,
      stem_html: q.stem_html || "",
      options: Array.isArray(q.options_json) ? q.options_json.map(o => typeof o === "string" ? o : (o?.html || "")) : [],
      variant_group_id: q.variant_group_id || "",
      _raw: q
    }));
    let chosen = [];
    try {
      chosen = pickDistinctVariantQuestions(seededShuffle(wrapped, Date.now() + picked.length), need, pickedProfiles);
    } catch {
      chosen = seededShuffle(wrapped, Date.now()).slice(0, need);
    }
    if (chosen.length < need) missing += (need - chosen.length);
    for (const c of chosen) {
      picked.push(c._raw || c);
    }
  });
  return { picked, missing };
}

function buildPrintablePapers(pickedQs, numCodes, title, duration, includeHdg) {
  const { sg, grade } = getScope();
  const codes = [];
  for (let c = 0; c < numCodes; c++) {
    const codeStr = String(101 + c);
    const shuffled = seededShuffle(pickedQs, 202600 + c * 97 + pickedQs.length);
    const items = shuffled.map((q, idx) => {
      const qt = String(q.q_type || "mc").toLowerCase();
      const opts = Array.isArray(q.options_json) ? q.options_json.slice() : [];
      const ap = q.answer_payload || {};
      if (qt === "mc" && opts.length > 1) {
        const idxArr = opts.map((_, i) => i);
        const perm = seededShuffle(idxArr, 9001 + c * 31 + idx * 13);
        const newOpts = perm.map(pi => opts[pi]);
        const newCorrectIdx = perm.indexOf(Number(ap.correct_index ?? 0));
        return { ...q, _no: idx + 1, _opts: newOpts, _ansMc: String.fromCharCode(65 + Math.max(0, newCorrectIdx)) };
      }
      return { ...q, _no: idx + 1, _opts: opts, _ansMc: "" };
    });
    codes.push({ code: codeStr, items });
  }

  const sectionHtml = codes.map((paper, pi) => {
    const qRows = paper.items.map(q => {
      const qt = String(q.q_type || "mc").toLowerCase();
      let optHtml = "";
      if (qt === "mc") {
        optHtml = `<div style="margin-top:4px;margin-left:14px">` + q._opts.map((o, oi) => `<span style="display:inline-block;min-width:46%;margin-bottom:3px"><b>${String.fromCharCode(65 + oi)}.</b> ${safeHtml(typeof o === "string" ? o : (o?.html || ""))}</span>`).join("") + `</div>`;
      } else if (qt === "tf") {
        optHtml = `<table class="es-word-table" style="width:100%;margin-top:4px"><tr><th style="width:70%">Mệnh đề</th><th style="width:15%;text-align:center">Đúng</th><th style="width:15%;text-align:center">Sai</th></tr>` +
          q._opts.map((o, oi) => `<tr><td><b>${String.fromCharCode(97 + oi)})</b> ${safeHtml(typeof o === "string" ? o : (o?.html || ""))}</td><td></td><td></td></tr>`).join("") + `</table>`;
      } else if (qt === "short") {
        optHtml = `<div style="margin-top:4px">Trả lời: ...................................................</div>`;
      } else {
        optHtml = `<div style="margin-top:6px;border-bottom:1px dotted #94a3b8;height:22px"></div><div style="border-bottom:1px dotted #94a3b8;height:22px"></div>`;
      }
      return `<div style="margin-bottom:10px;page-break-inside:avoid"><b>Câu ${q._no}:</b> ${safeHtml(q.stem_html || "")}${optHtml}</div>`;
    }).join("");

    let keyHtml = "";
    if (includeHdg) {
      const keyRows = paper.items.map(q => {
        const qt = String(q.q_type || "mc").toLowerCase();
        const ap = q.answer_payload || {};
        let ansStr = "";
        if (qt === "mc") ansStr = q._ansMc;
        else if (qt === "tf") ansStr = (ap.tf_answers || []).map((v, i) => `${String.fromCharCode(97 + i)})${v ? "Đ" : "S"}`).join(" ");
        else if (qt === "short") ansStr = String(ap.short_answer ?? "");
        else ansStr = "Tự luận";
        return `<tr><td style="text-align:center">${q._no}</td><td><b>${escapeHtml(ansStr)}</b></td><td>${q.hdg_html ? safeHtml(q.hdg_html) : ""}</td></tr>`;
      }).join("");
      keyHtml = `<div style="page-break-before:always;margin-top:16px"><h3>ĐÁP ÁN &amp; HƯỚNG DẪN GIẢI — MÃ ĐỀ ${paper.code}</h3><table class="es-word-table" style="width:100%"><thead><tr><th style="width:60px;text-align:center">Câu</th><th style="width:140px">Đáp án</th><th>Hướng dẫn giải [HDG]</th></tr></thead><tbody>${keyRows}</tbody></table></div>`;
    }

    return `<section style="${pi > 0 ? "page-break-before:always;" : ""}">` +
      `<div style="display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:6px;margin-bottom:12px">` +
        `<div><b style="font-size:16px">${escapeHtml(title)}</b><div style="font-size:12.5px">Môn: ${escapeHtml(sg)} • Khối ${grade} • Thời gian: ${escapeHtml(duration)}</div></div>` +
        `<div style="text-align:right;border:1.5px solid #0f172a;padding:4px 10px;border-radius:4px"><b>MÃ ĐỀ: ${paper.code}</b></div>` +
      `</div>` +
      `<div style="margin-bottom:10px;font-size:13px">Họ và tên học sinh: .................................................... Lớp: .............</div>` +
      qRows + keyHtml +
    `</section>`;
  }).join("");

  return sectionHtml;
}

async function markUsageIfChecked(pickedQs) {
  if (!$("weMarkClassExam")?.checked) return;
  const { sg, grade } = getScope();
  const classId = ($("weClassId")?.value || "IN_GIAY").trim().toUpperCase();
  const qids = [...new Set(pickedQs.map(q => q.question_id).filter(Boolean))];
  if (!qids.length) return;
  await STATE.client.recordQuestionUsages({
    exam_kind: "CLASS_EXAM",
    class_id: classId,
    subject_group: sg,
    grade,
    question_ids: qids,
    vault_id: "WORD_PRINT_" + Date.now()
  });
}

async function runWordExport(mode = "doc") {
  const { picked, missing } = drawQuestionsForWordExport();
  if (!picked.length) return $("weStatus").innerHTML = `<span style="color:#b91c1c">Hãy nhập ít nhất 1 câu hỏi vào bảng ma trận bên trên.</span>`;
  if (missing > 0 && !confirm(`Còn thiếu ${missing} câu so với ma trận. Bạn vẫn muốn xuất ${picked.length} câu đã rút được?`)) return;

  const title = ($("weTitle")?.value || "Đề kiểm tra").trim();
  const duration = ($("weDuration")?.value || "45 phút").trim();
  const numCodes = Number($("weCodes")?.value || 1);
  const includeHdg = Boolean($("weIncludeHdg")?.checked);
  const bodyHtml = buildPrintablePapers(picked, numCodes, title, duration, includeHdg);

  try {
    await markUsageIfChecked(picked);
  } catch (e) {
    showMsg("Xuất đề thành công nhưng lỗi ghi log CLASS_EXAM: " + e.message, "warn");
  }

  if (mode === "doc") {
    const fullDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:'Times New Roman',serif;font-size:13pt;line-height:1.45;color:#000}table{border-collapse:collapse}td,th{border:1px solid #333;padding:4px 7px;vertical-align:top}.es-q-img{max-width:460px;height:auto;display:block;margin:6px 0}</style></head><body>${bodyHtml}</body></html>`;
    const blob = new Blob([fullDoc], { type: "application/msword;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${title.replace(/[^\p{L}\p{N}_-]+/gu, "_")}_${numCodes}MaDe.doc`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600);
    $("weStatus").innerHTML = `<span style="color:#15803d">✅ Đã xuất ${picked.length} câu × ${numCodes} mã đề ra tệp Word (.doc)${$("weMarkClassExam")?.checked ? " & đã ghi dấu CLASS_EXAM" : ""}.</span>`;
  } else {
    const win = window.open("", "_blank");
    if (!win) return alert("Trình duyệt đang chặn cửa sổ bật lên (popup). Hãy cho phép popup rồi bấm lại.");
    win.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css"><script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"><\/script><script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"><\/script><style>body{font-family:'Times New Roman',serif;font-size:13pt;line-height:1.5;max-width:210mm;margin:0 auto;padding:12mm;color:#000}.es-word-table{border-collapse:collapse;width:100%}.es-word-table th,.es-word-table td{border:1px solid #333;padding:4px 7px}.es-q-img{max-width:460px;height:auto;display:block;margin:6px 0}.no-print{text-align:right;margin-bottom:10px}@media print{.no-print{display:none!important}body{padding:0}}</style></head><body><div class="no-print"><button onclick="window.print()" style="padding:8px 16px;font-size:14px;cursor:pointer">🖨️ In / Lưu PDF</button></div>${bodyHtml}<script>window.addEventListener('load',function(){setTimeout(function(){if(window.renderMathInElement){renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false},{left:'\\\\(',right:'\\\\)',display:false},{left:'\\\\[',right:'\\\\]',display:true}],throwOnError:false});}},250);});<\/script></body></html>`);
    win.document.close();
    $("weStatus").innerHTML = `<span style="color:#15803d">✅ Đã mở bản in KaTeX sắc nét (${picked.length} câu × ${numCodes} mã đề)${$("weMarkClassExam")?.checked ? " & đã ghi dấu CLASS_EXAM" : ""}.</span>`;
  }
}

// ==================== BIND EVENTS ====================
function bindEvents() {
  $("bGrade").addEventListener("change", () => { STATE.selectedNodeId = ""; STATE.selectedIds.clear(); loadAllData(); });
  $("bSubject").addEventListener("change", () => { populateTrackDropdown(); STATE.selectedNodeId = ""; STATE.selectedIds.clear(); loadAllData(); });
  $("bTrack").addEventListener("change", () => { STATE.selectedNodeId = ""; STATE.selectedIds.clear(); loadAllData(); });
  $("btnReloadAll").addEventListener("click", loadAllData);

  document.querySelectorAll(".nh-tier-btn").forEach(b => {
    b.addEventListener("click", () => {
      STATE.activeTier = b.dataset.tier;
      STATE.selectedIds.clear();
      syncTierButtons();
      renderTree();
      renderActiveList();
    });
  });

  $("btnAddRootNode").addEventListener("click", () => promptUpsertTreeNode("", null));
  $("btnCreateSingleQ").addEventListener("click", () => openEditorModal(null));

  $("bankFileInp").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseAnyQuestionFile(file, $("bankFallbackLv").value || "auto");
      showPendingImport(parsed);
    } catch (e) {
      showMsg("Lỗi đọc tệp: " + e.message, "err");
    }
  });

  $("btnParsePaste").addEventListener("click", async () => {
    const raw = ($("bankPasteInp").value || "").trim();
    if (!raw) return showMsg("Hãy dán nội dung câu hỏi trước.", "warn");
    try {
      const parsed = await parseRawText(raw, "VanBan_DanTrucTiep.txt", $("bankFallbackLv").value || "auto");
      showPendingImport(parsed);
    } catch (e) {
      showMsg("Lỗi phân tích văn bản: " + e.message, "err");
    }
  });

  $("btnSaveBankImport").addEventListener("click", savePendingImportToTier1);

  $("fSearch").addEventListener("input", renderActiveList);
  $("fType").addEventListener("change", renderActiveList);
  $("fBloom").addEventListener("change", renderActiveList);
  $("fT2Status").addEventListener("change", renderActiveList);
  $("fMineOnly").addEventListener("change", loadAllData);

  $("btnToggleAns").addEventListener("click", () => {
    STATE.hideAns = !STATE.hideAns;
    $("listContainer").classList.toggle("hide-ans", STATE.hideAns);
    $("bankImportPreview").classList.toggle("hide-ans", STATE.hideAns);
  });
  $("btnToggleHdg").addEventListener("click", () => {
    STATE.expandHdg = !STATE.expandHdg;
    document.querySelectorAll("details.ans-secret").forEach(d => { d.open = STATE.expandHdg; });
  });

  $("chkSelectAll").addEventListener("change", (ev) => {
    STATE.selectedIds.clear();
    if (ev.target.checked) {
      STATE.itemsT1.filter(q => folderMatchesNode(q.folder_path, STATE.selectedNodeId)).forEach(q => STATE.selectedIds.add(q.question_id));
    }
    renderActiveList();
  });

  $("btnBulkMoveFolder").addEventListener("click", async () => {
    const qids = [...STATE.selectedIds];
    if (!qids.length) return showMsg("Hãy tích chọn ít nhất 1 câu ở Tầng 1.", "warn");
    const v = $("bulkFolderSelect").value;
    const fp = v === "__UNASSIGNED__" ? ["Chưa phân loại"] : JSON.parse(v);
    try {
      const res = await STATE.client.bulkMoveQuestionFolder(qids, fp);
      showMsg(`Đã gán nhánh "${fp.join(" / ")}" cho ${Number(res.updated_count || 0)} câu.`, "ok");
      STATE.selectedIds.clear();
      await loadAllData();
    } catch (e) {
      showMsg("Lỗi gán nhánh hàng loạt: " + e.message, "err");
    }
  });

  $("btnBulkShareGroup").addEventListener("click", async () => {
    const qids = [...STATE.selectedIds];
    if (!qids.length) return showMsg("Hãy tích chọn ít nhất 1 câu ở Tầng 1.", "warn");
    if (!confirm(`Gửi ${qids.length} câu đã chọn lên Tầng 2 (rời T1 chờ đồng thuận Nhóm 100%)?`)) return;
    let okCnt = 0, failCnt = 0, lastErr = "";
    for (const qid of qids) {
      try { await STATE.client.shareQuestionToGroup(qid, {}); okCnt++; }
      catch (e) { failCnt++; lastErr = e.data?.message || e.message; }
    }
    STATE.selectedIds.clear();
    showMsg(`Đã gửi ${okCnt} câu lên Tầng 2${failCnt ? ` • ${failCnt} câu lỗi (${lastErr})` : ""}.`, failCnt ? "warn" : "ok");
    await loadAllData();
  });

  // Editor modal
  $("qeType").addEventListener("change", () => renderEditorAnsFields($("qeType").value, null));
  $("qeStem").addEventListener("input", refreshEditorPreview);
  $("qeStem").addEventListener("paste", handleStemPasteImage);
  $("qeSaveBtn").addEventListener("click", saveEditorModal);
  $("qeCloseBtn").addEventListener("click", () => $("v88QEditorModal").classList.remove("open"));
  $("qeCancelBtn").addEventListener("click", () => $("v88QEditorModal").classList.remove("open"));

  // Dedup modal
  $("btnScanDedup").addEventListener("click", openDedupModal);
  $("ddCloseBtn").addEventListener("click", () => $("v88DedupModal").classList.remove("open"));
  $("ddDoneBtn").addEventListener("click", () => $("v88DedupModal").classList.remove("open"));

  // Word export modal
  $("btnOpenWordExport").addEventListener("click", () => {
    renderWordExportMatrix();
    $("weStatus").textContent = "";
    $("v88WordExportModal").classList.add("open");
  });
  $("weCloseBtn").addEventListener("click", () => $("v88WordExportModal").classList.remove("open"));
  $("weSrcT1").addEventListener("change", renderWordExportMatrix);
  $("weSrcT3").addEventListener("change", renderWordExportMatrix);
  $("weBranch").addEventListener("change", renderWordExportMatrix);
  $("weRefreshPoolBtn").addEventListener("click", async () => { await loadAllData(); renderWordExportMatrix(); });
  $("weMarkClassExam").addEventListener("change", () => $("weClassId").classList.toggle("hidden", !$("weMarkClassExam").checked));
  $("weExportDocBtn").addEventListener("click", () => runWordExport("doc"));
  $("wePrintBtn").addEventListener("click", () => runWordExport("print"));
}

// ==================== BOOT ====================
populateSubjectDropdowns();
bindEvents();

onAuthStateChanged(auth, async (user) => {
  STATE.user = user || null;
  if (!user) {
    $("authNotice").classList.remove("hidden");
    $("mainContent").classList.add("hidden");
    return;
  }
  $("authNotice").classList.add("hidden");
  $("mainContent").classList.remove("hidden");
  try {
    STATE.profile = await loadUserProfile(user);
    $("staffInfo").textContent = STATE.profile?.fullName || user.displayName || user.email || "";
  } catch {
    $("staffInfo").textContent = user.displayName || user.email || "";
  }
  await loadAllData();
});