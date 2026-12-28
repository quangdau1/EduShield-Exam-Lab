// EduShield v8.8 Stage E3 — Rut cau hoi tu Ngan hang 3 Tang (T1 + T3, KHONG rut T2) theo Ma tran nhanh hoac Chon thu cong + Chong trung 2 chieu da lop
import { CloudCoreClient } from "./cloud-core-client.js";
import { escapeHtml } from "./rbac.js";
import { hydrateSafeMath } from "./safe-math-renderer.js";
import { countDistinctVariantSlots, pickDistinctVariantQuestions } from "./qbank-dedup.js";

const $ = id => document.getElementById(id);

function convertCloudQuestionToQuickFormat(q, idx) {
  const ap = q.answer_payload || {};
  const qType = String(q.q_type || "mc").toLowerCase();
  const base = {
    id: q.question_id,
    qid: q.question_id,
    cloud_question_id: q.question_id,
    subject_group: q.subject_group,
    grade: q.grade,
    type: qType,
    level: (q.taxonomy_tags && q.taxonomy_tags.bloom) || "NB",
    stem: q.stem_html || "",
    stem_html: q.stem_html || "",
    hdg: q.hdg_html || "",
    errors: [],
    warnings: []
  };
  if (qType === "mc") {
    base.options = Array.isArray(q.options_json) ? q.options_json.map(o => (typeof o === "string" ? o : (o.text || o.html || ""))) : [];
    base.correct_index = ap.correct_index ?? 0;
  } else if (qType === "tf") {
    const rawOpts = Array.isArray(q.options_json) ? q.options_json : [];
    const ansArr = Array.isArray(ap.tf_answers) ? ap.tf_answers : [];
    base.tf_statements = rawOpts.map((o, i) => ({
      key: (o && o.key) || String.fromCharCode(97 + i),
      text: typeof o === "string" ? o : (o.text || o.html || ""),
      html: typeof o === "string" ? o : (o.html || o.text || ""),
      is_true: Boolean(ansArr[i])
    }));
    base.tf_answers = base.tf_statements.map(s => s.is_true);
  } else if (qType === "short") {
    base.short_answer = ap.short_answer ?? (Array.isArray(ap.accepted) ? ap.accepted[0] : "") ?? "";
  }
  return base;
}

function typeName(t) {
  return t === "mc" ? "MC" : (t === "tf" ? "Đ/S" : (t === "short" ? "Điền ngắn" : "Tự luận"));
}

function seededShuffle(arr, seed) {
  let s = seed >>> 0;
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function mountKt3TierPicker() {
  const statusEl = $("qPaperStatus");
  if (!statusEl || $("kt3TierBox")) return;

  const client = new CloudCoreClient();
  let lastPickedCloudMeta = null;
  let loadedPool = [];
  let treeNodes = [];
  let nodePathMap = {};
  let pickMode = "matrix"; // "matrix" | "manual"

  const box = document.createElement("details");
  box.id = "kt3TierBox";
  box.style.cssText = "margin-top:10px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:8px 10px";
  box.innerHTML = `
    <summary style="cursor:pointer;font-size:13px;font-weight:700;color:#1d4ed8">🏛️ Hoặc rút đề từ Ngân hàng 3 Tầng (T1 Cá nhân + T3 Toàn trường — Ma trận nhanh / Chọn tay)</summary>
    <div style="margin-top:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px">
      <div>
        <label style="font-size:12px">Nguồn kho (không rút T2)</label>
        <select id="kt3Source" style="width:100%">
          <option value="BOTH">🔀 Kết hợp Tầng 1 + Tầng 3</option>
          <option value="SCHOOL">🏫 Chỉ Tầng 3 (Toàn trường)</option>
          <option value="PERSONAL">👤 Chỉ Tầng 1 (Cá nhân)</option>
        </select>
      </div>
      <div>
        <label style="font-size:12px">Cặp Môn × Khối</label>
        <select id="kt3Scope" style="width:100%"></select>
      </div>
      <div>
        <label style="font-size:12px">Nhánh Chương / Bài</label>
        <select id="kt3Folder" style="width:100%"><option value="">Toàn bộ Chương/Bài</option></select>
      </div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:8px;font-size:12.5px">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0">
        <input type="checkbox" id="kt3ExCommon" checked style="width:auto" />
        <span>🛡️ Tránh trùng Thi chung toàn trường</span>
      </label>
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0">
        <input type="checkbox" id="kt3ExClass" checked style="width:auto" />
        <span>Tránh trùng đề cũ của các lớp đang chọn</span>
      </label>
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0">
        <input type="checkbox" id="kt3MineOnly" style="width:auto" />
        <span>Chỉ câu do tôi soạn</span>
      </label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
      <button type="button" id="btnKt3Load" class="btn btn-primary btn-sm">🔍 Tải nguồn câu hỏi</button>
      <div style="display:inline-flex;border:1px solid #93c5fd;border-radius:7px;overflow:hidden;margin-left:auto">
        <button type="button" id="btnKt3ModeMatrix" class="btn btn-primary btn-sm" style="border-radius:0;border:0">📊 Ma trận nhanh</button>
        <button type="button" id="btnKt3ModeManual" class="btn btn-outline btn-sm" style="border-radius:0;border:0;background:#fff">☑ Chọn từng câu</button>
      </div>
    </div>
    <div id="kt3Msg" style="font-size:12.5px;margin-top:6px;color:#334155"></div>
    <div id="kt3MatrixPane" style="margin-top:6px"></div>
    <div id="kt3ManualPane" style="margin-top:6px;display:none">
      <div id="kt3PreviewList" style="max-height:240px;overflow-y:auto"></div>
    </div>
    <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" id="btnKt3Apply" class="btn btn-ok btn-sm" disabled>⚡ Nạp câu hỏi đã rút vào Bước A</button>
    </div>
  `;
  statusEl.insertAdjacentElement("beforebegin", box);

  function buildPathMap(nodes) {
    const byId = new Map(nodes.map(n => [n.node_id, n]));
    const out = {};
    for (const n of nodes) {
      const chain = [];
      let cur = n, g = 0;
      while (cur && g < 6) { chain.unshift(cur.title); cur = cur.parent_id ? byId.get(cur.parent_id) : null; g++; }
      out[n.node_id] = chain;
    }
    return out;
  }

  function filteredPool() {
    const fv = $("kt3Folder")?.value || "";
    if (!fv) return loadedPool;
    const fp = JSON.parse(fv);
    return loadedPool.filter(q => fp.every((seg, i) => String(q.folder_path?.[i] || "").trim().toLowerCase() === String(seg || "").trim().toLowerCase()));
  }

  function renderMatrixAndManual() {
    const pool = filteredPool();
    $("btnKt3Apply").disabled = !pool.length;

    // 1. Ma tran nhanh
    const types = ["mc", "tf", "short", "essay"];
    const blooms = ["NB", "TH", "VD", "VDC"];
    let mHtml = `<table style="width:100%;border-collapse:collapse;background:#fff;font-size:12px"><thead><tr><th style="border:1px solid #cbd5e1;padding:4px 6px;text-align:left">Loại \ Mức</th>${blooms.map(b => `<th style="border:1px solid #cbd5e1;padding:4px;text-align:center">${b}</th>`).join("")}</tr></thead><tbody>`;
    for (const t of types) {
      mHtml += `<tr><td style="border:1px solid #cbd5e1;padding:4px 6px"><b>${typeName(t)}</b></td>`;
      for (const b of blooms) {
        const cands = pool.filter(q => String(q.q_type || "").toLowerCase() === t && String(q.taxonomy_tags?.bloom || "NB").toUpperCase() === b);
        const slots = cands.length ? countDistinctVariantSlots(cands.map(q => ({
          id: q.question_id, type: q.q_type, stem_html: q.stem_html || "",
          options: Array.isArray(q.options_json) ? q.options_json.map(o => typeof o === "string" ? o : (o?.html || "")) : [],
          variant_group_id: q.variant_group_id || ""
        }))) : 0;
        mHtml += `<td style="border:1px solid #cbd5e1;padding:4px;text-align:center"><input type="number" min="0" max="${cands.length}" value="0" data-kt3-cell="${t}|${b}" style="width:48px;text-align:center;padding:2px" ${cands.length ? "" : "disabled"} /><div style="font-size:10.5px;color:#64748b">${cands.length}${slots !== cands.length ? ` (${slots}s)` : ""}</div></td>`;
      }
      mHtml += "</tr>";
    }
    mHtml += "</tbody></table>";
    $("kt3MatrixPane").innerHTML = pool.length ? mHtml : "";

    // 2. Danh sach chon tay
    $("kt3PreviewList").innerHTML = pool.map((q, idx) => `
      <label style="display:flex;gap:8px;align-items:flex-start;padding:6px 8px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;margin-bottom:5px;cursor:pointer;font-size:12.5px">
        <input type="checkbox" class="kt3-chk" value="${escapeHtml(q.question_id)}" style="width:auto;margin-top:2px" />
        <div style="flex:1">
          <div><b>Câu ${idx + 1}</b> <span class="badge badge-muted">${q.tier === "PERSONAL" ? "T1" : "T3"} • ${typeName(String(q.q_type || "mc").toLowerCase())} • [${escapeHtml(q.taxonomy_tags?.bloom || "NB")}]</span> ${q.folder_path?.length ? `<span style="font-size:11px;color:#475569">${escapeHtml(q.folder_path.join(" / "))}</span>` : ""}</div>
          <div style="margin-top:3px">${q.stem_html || ""}</div>
        </div>
      </label>
    `).join("");
    try { hydrateSafeMath($("kt3PreviewList")); } catch {}
  }

  function syncModeUi() {
    $("kt3MatrixPane").style.display = pickMode === "matrix" ? "block" : "none";
    $("kt3ManualPane").style.display = pickMode === "manual" ? "block" : "none";
    $("btnKt3ModeMatrix").className = pickMode === "matrix" ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
    $("btnKt3ModeManual").className = pickMode === "manual" ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
  }

  $("btnKt3ModeMatrix").addEventListener("click", () => { pickMode = "matrix"; syncModeUi(); });
  $("btnKt3ModeManual").addEventListener("click", () => { pickMode = "manual"; syncModeUi(); });
  $("kt3Folder").addEventListener("change", renderMatrixAndManual);

  async function initScopes() {
    const authRes = await client.ensureFirebaseAuth({ timeoutMs: 4000 });
    if (!authRes.ok) {
      $("kt3Msg").innerHTML = `<span style="color:#b91c1c">⚠️ ${escapeHtml(authRes.message)}</span>`;
      return false;
    }
    const claims = authRes.claims || client.getJwtClaims() || {};
    const scopes = Array.isArray(claims.teaching_scopes) ? claims.teaching_scopes : [];
    const sel = $("kt3Scope");
    if (scopes.length) {
      sel.innerHTML = scopes.map(ts => `<option value="${escapeHtml(ts)}">${escapeHtml(ts)}</option>`).join("");
    } else {
      const sgs = (claims.subject_groups && claims.subject_groups.length ? claims.subject_groups : ["TOAN"]);
      sel.innerHTML = sgs.flatMap(g => ["6", "7", "8", "9"].map(gr => `<option value="${escapeHtml(g)}:${gr}">${escapeHtml(g)}:${gr}</option>`)).join("");
    }
    return true;
  }

  box.addEventListener("toggle", () => { if (box.open && !$("kt3Scope").options.length) initScopes(); });

  $("btnKt3Load").addEventListener("click", async () => {
    const ok = await initScopes();
    if (!ok) return;
    const rawScope = $("kt3Scope").value;
    if (!rawScope) return;
    const parts = rawScope.split(":");
    const grade = parts.pop();
    const sg = parts.join(":");
    const srcMode = $("kt3Source").value;
    const exCommon = $("kt3ExCommon").checked;
    const mineOnly = $("kt3MineOnly").checked;
    const selClasses = (window.__esQuickPaperHost?.getSelectedClasses?.() || []);
    const clsIds = $("kt3ExClass").checked ? selClasses : [];

    $("kt3Msg").textContent = "Đang tải nguồn câu hỏi & cây Chương/Bài chuẩn từ PostgreSQL 16...";
    try {
      const tRes = await client.listQbankTree(new URLSearchParams({ subject_group: sg, grade }).toString()).catch(() => ({ nodes: [] }));
      treeNodes = Array.isArray(tRes.nodes) ? tRes.nodes : [];
      nodePathMap = buildPathMap(treeNodes);
      $("kt3Folder").innerHTML = `<option value="">Toàn bộ Chương/Bài</option>` + treeNodes.map(n => {
        const p = nodePathMap[n.node_id] || [n.title];
        return `<option value="${escapeHtml(JSON.stringify(p))}">${escapeHtml("— ".repeat(Math.max(0, Number(n.depth || 1) - 1)) + p.join(" / "))}</option>`;
      }).join("");

      const list = [];
      const seen = new Set();
      const pushList = (arr) => {
        for (const it of (arr || [])) {
          if (seen.has(it.question_id)) continue;
          seen.add(it.question_id);
          list.push(it);
        }
      };
      if (srcMode === "PERSONAL" || srcMode === "BOTH") {
        const r1 = await client.listPersonalQuestions(new URLSearchParams({ subject_group: sg, grade }).toString()).catch(() => ({ items: [] }));
        pushList(r1.items);
      }
      if (srcMode === "SCHOOL" || srcMode === "BOTH") {
        if (clsIds.length > 1) {
          // Loai bo cau da dung o BAT KY lop nao trong danh sach da chon
          let intersectMap = null;
          for (const cid of clsIds) {
            const q = new URLSearchParams({ subject_group: sg, grade });
            if (exCommon) q.set("exclude_used_in", "SCHOOL_COMMON_EXAM");
            if (mineOnly) q.set("mine_only", "1");
            q.set("exclude_class_id", cid);
            const r3 = await client.listSchoolQuestions(q.toString());
            const curMap = new Map((r3.items || []).map(it => [it.question_id, it]));
            if (!intersectMap) intersectMap = curMap;
            else {
              for (const k of [...intersectMap.keys()]) { if (!curMap.has(k)) intersectMap.delete(k); }
            }
          }
          pushList(intersectMap ? [...intersectMap.values()] : []);
        } else {
          const q = new URLSearchParams({ subject_group: sg, grade });
          if (exCommon) q.set("exclude_used_in", "SCHOOL_COMMON_EXAM");
          if (mineOnly) q.set("mine_only", "1");
          if (clsIds.length === 1) q.set("exclude_class_id", clsIds[0]);
          const r3 = await client.listSchoolQuestions(q.toString()).catch(() => ({ items: [] }));
          pushList(r3.items);
        }
      }
      loadedPool = list;
      renderMatrixAndManual();
      $("kt3Msg").innerHTML = loadedPool.length
        ? `<span style="color:#15803d">✅ Tìm thấy <b>${loadedPool.length} câu</b> hợp lệ tại <b>${escapeHtml(sg)} Khối ${escapeHtml(grade)}</b> (0 câu T2, tự chống trùng 2 chiều &amp; họ biến thể).</span>`
        : '<span style="color:#b45309">⚠️ Không có câu phù hợp (hoặc tất cả đã dùng ở kỳ thi chung / lớp đang chọn).</span>';
    } catch (e) {
      $("kt3Msg").innerHTML = `<span style="color:#b91c1c">❌ ${escapeHtml(e?.message || e)}</span>`;
    }
  });

  $("btnKt3Apply").addEventListener("click", () => {
    const pool = filteredPool();
    let chosen = [];
    if (pickMode === "matrix") {
      const pickedProfiles = [];
      let missing = 0;
      document.querySelectorAll("[data-kt3-cell]").forEach(inp => {
        const need = Number(inp.value || 0);
        if (need <= 0) return;
        const [t, b] = inp.dataset.kt3Cell.split("|");
        const cands = pool.filter(q => String(q.q_type || "").toLowerCase() === t && String(q.taxonomy_tags?.bloom || "NB").toUpperCase() === b);
        const wrapped = cands.map(q => ({
          id: q.question_id, type: q.q_type, stem_html: q.stem_html || "",
          options: Array.isArray(q.options_json) ? q.options_json.map(o => typeof o === "string" ? o : (o?.html || "")) : [],
          variant_group_id: q.variant_group_id || "", _raw: q
        }));
        const drawRes = pickDistinctVariantQuestions(seededShuffle(wrapped, Date.now() + chosen.length), need, pickedProfiles);
        const res = Array.isArray(drawRes?.picked) ? drawRes.picked : [];
        if (Array.isArray(drawRes?.profiles)) pickedProfiles.push(...drawRes.profiles);
        if (res.length < need) missing += (need - res.length);
        res.forEach(r => chosen.push(r._raw || r));
      });
      if (!chosen.length) return $("kt3Msg").innerHTML = '<span style="color:#b45309">Hãy nhập ít nhất 1 câu vào bảng Ma trận nhanh (hoặc chuyển sang Chọn từng câu).</span>';
      if (missing > 0) $("kt3Msg").innerHTML = `<span style="color:#b45309">⚠️ Thiếu ${missing} câu so với ma trận — đã nạp ${chosen.length} câu độc lập (không trùng họ biến thể).</span>`;
    } else {
      const pickedIds = new Set([...document.querySelectorAll(".kt3-chk:checked")].map(c => c.value));
      chosen = pool.filter(q => pickedIds.has(q.question_id));
      if (!chosen.length) return $("kt3Msg").innerHTML = '<span style="color:#b45309">Hãy tích chọn ít nhất 1 câu hỏi.</span>';
    }

    const converted = chosen.map((q, i) => convertCloudQuestionToQuickFormat(q, i));
    const rawScope = $("kt3Scope").value || "TOAN:8";
    const parts = rawScope.split(":");
    const grade = Number(parts.pop() || 8);
    const sg = parts.join(":");
    lastPickedCloudMeta = { question_ids: chosen.map(q => q.question_id), subject_group: sg, grade };
    if ($("qTitle") && !$("qTitle").value.trim()) {
      $("qTitle").value = `Kiểm tra lớp ${sg} Khối ${grade} (${chosen.length} câu)`;
    }
    if (window.__esQuickPaperHost && typeof window.__esQuickPaperHost.applyNormalized === "function") {
      window.__esQuickPaperHost.applyNormalized(converted);
      $("kt3Msg").innerHTML = `<span style="color:#15803d">✅ Đã nạp <b>${converted.length} câu</b> từ Ngân hàng (T1+T3) vào Bước A! Khi mở phòng hệ thống sẽ tự ghi dấu CLASS_EXAM cho từng lớp đã chọn.</span>`;
    }
  });

  // Ghi dau question_usage_log (CLASS_EXAM) cho TUNG LOP / PHONG da tao
  window.addEventListener("es:quick-sessions-created", async (ev) => {
    if (!lastPickedCloudMeta || !lastPickedCloudMeta.question_ids.length) return;
    const sessions = ev.detail?.sessions || [];
    if (!sessions.length) return;
    try {
      await client.ensureFirebaseAuth({ timeoutMs: 3000 });
      if (!client.jwt) return;
      for (const s of sessions) {
        const cids = (Array.isArray(s.classIds) && s.classIds.length) ? s.classIds : [s.className || ""];
        for (const cid of cids) {
          await client.recordQuestionUsages({
            exam_kind: "CLASS_EXAM",
            question_ids: lastPickedCloudMeta.question_ids,
            subject_group: lastPickedCloudMeta.subject_group,
            grade: lastPickedCloudMeta.grade,
            class_id: cid,
            session_id: s.sessionId
          });
        }
      }
    } catch {}
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountKt3TierPicker);
} else {
  mountKt3TierPicker();
}
