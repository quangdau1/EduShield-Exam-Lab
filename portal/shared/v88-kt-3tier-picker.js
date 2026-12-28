// EduShield v8.8 — Rut cau hoi tu Ngan hang 3 Tang cho Kiem tra lop rieng (co chong trung 2 chieu)
import { CloudCoreClient } from "./cloud-core-client.js";
import { escapeHtml } from "./rbac.js";
import { hydrateSafeMath } from "./safe-math-renderer.js";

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
      is_true: Boolean(ansArr[i])
    }));
    base.tf_answers = base.tf_statements.map(s => s.is_true);
  } else if (qType === "short") {
    base.short_answer = ap.short_answer ?? (Array.isArray(ap.accepted) ? ap.accepted[0] : "") ?? "";
  }
  return base;
}

function mountKt3TierPicker() {
  const statusEl = $("qPaperStatus");
  if (!statusEl || $("kt3TierBox")) return;

  const client = new CloudCoreClient();
  let lastPickedCloudMeta = null;
  let loadedPool = [];

  const box = document.createElement("details");
  box.id = "kt3TierBox";
  box.style.cssText = "margin-top:10px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:8px;padding:8px 10px";
  box.innerHTML = `
    <summary style="cursor:pointer;font-size:13px;font-weight:700;color:#1d4ed8">🏛️ Hoặc lấy đề từ Ngân hàng 3 Tầng (Tầng 1 Cá nhân + Tầng 3 Toàn trường đúng Môn × Khối)</summary>
    <div style="margin-top:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px">
      <div>
        <label style="font-size:12px">Nguồn kho</label>
        <select id="kt3Source" style="width:100%">
          <option value="SCHOOL">🏫 Tầng 3 (Toàn trường — Đúng Môn×Khối)</option>
          <option value="PERSONAL">👤 Tầng 1 (Kho riêng của tôi)</option>
          <option value="BOTH">🔀 Kết hợp Tầng 1 + Tầng 3</option>
        </select>
      </div>
      <div>
        <label style="font-size:12px">Cặp Môn × Khối</label>
        <select id="kt3Scope" style="width:100%"></select>
      </div>
      <div>
        <label style="font-size:12px">Số câu rút nhanh</label>
        <input id="kt3TakeCount" type="number" min="1" max="60" value="10" style="width:100%" />
      </div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:8px;font-size:12.5px">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0">
        <input type="checkbox" id="kt3ExCommon" checked />
        <span>🛡️ Không bốc trùng câu đã dùng trong Thi chung toàn trường</span>
      </label>
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0">
        <input type="checkbox" id="kt3ExClass" checked />
        <span>Không trùng bài kiểm tra trước của lớp đang chọn</span>
      </label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
      <button type="button" id="btnKt3Load" class="btn btn-primary btn-sm">🔍 Tải câu hỏi hợp lệ</button>
      <button type="button" id="btnKt3ApplySelected" class="btn btn-ok btn-sm" disabled>⚡ Nạp các câu đã chọn vào Bước A</button>
    </div>
    <div id="kt3Msg" style="font-size:12.5px;margin-top:6px;color:#334155"></div>
    <div id="kt3PreviewList" style="max-height:240px;overflow-y:auto;margin-top:6px"></div>
  `;
  statusEl.insertAdjacentElement("beforebegin", box);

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
      const sgs = (claims.subject_groups || ["TOAN"]);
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
    const clsId = $("kt3ExClass").checked ? ($("qClassSelect")?.value || "") : "";

    $("kt3Msg").textContent = "Đang tải câu hỏi từ Ngân hàng 3 Tầng...";
    try {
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
        const r1 = await client.listPersonalQuestions(new URLSearchParams({ subject_group: sg, grade }).toString());
        pushList(r1.items);
      }
      if (srcMode === "SCHOOL" || srcMode === "BOTH") {
        const q = new URLSearchParams({ subject_group: sg, grade });
        if (exCommon) q.set("exclude_used_in", "SCHOOL_COMMON_EXAM");
        if (clsId) q.set("exclude_class_id", clsId);
        const r3 = await client.listSchoolQuestions(q.toString());
        pushList(r3.items);
      }
      loadedPool = list;
      const want = Math.max(1, Number($("kt3TakeCount").value || 10));
      $("btnKt3ApplySelected").disabled = !loadedPool.length;
      $("kt3Msg").innerHTML = loadedPool.length
        ? `<span style="color:#15803d">✅ Tìm thấy <b>${loadedPool.length}</b> câu hợp lệ tại <b>${escapeHtml(sg)} Khối ${escapeHtml(grade)}</b> (được xem đầy đủ để ra đề & chữa bài; không sửa câu Tầng 3). Đã tích sẵn ${Math.min(want, loadedPool.length)} câu đầu.</span>`
        : '<span style="color:#b45309">⚠️ Không có câu phù hợp (hoặc tất cả đã dùng ở kỳ thi chung).</span>';

      $("kt3PreviewList").innerHTML = loadedPool.map((q, idx) => `
        <label style="display:flex;gap:8px;align-items:flex-start;padding:6px 8px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;margin-bottom:5px;cursor:pointer;font-size:12.5px">
          <input type="checkbox" class="kt3-chk" value="${escapeHtml(q.question_id)}" ${idx < want ? "checked" : ""} />
          <div style="flex:1">
            <div><b>Câu ${idx + 1}</b> <span class="badge badge-muted">${escapeHtml(q.tier)} • ${escapeHtml(String(q.q_type || "mc").toUpperCase())} • [${escapeHtml((q.taxonomy_tags && q.taxonomy_tags.bloom) || "NB")}]</span></div>
            <div style="margin-top:3px">${q.stem_html || ""}</div>
          </div>
        </label>
      `).join("");
      try { hydrateSafeMath($("kt3PreviewList")); } catch {}
    } catch (e) {
      $("kt3Msg").innerHTML = `<span style="color:#b91c1c">❌ ${escapeHtml(e?.message || e)}</span>`;
    }
  });

  $("btnKt3ApplySelected").addEventListener("click", () => {
    const pickedIds = new Set([...document.querySelectorAll(".kt3-chk:checked")].map(c => c.value));
    const chosen = loadedPool.filter(q => pickedIds.has(q.question_id));
    if (!chosen.length) {
      $("kt3Msg").innerHTML = '<span style="color:#b45309">Hãy tích chọn ít nhất 1 câu hỏi.</span>';
      return;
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
      $("kt3Msg").innerHTML = `<span style="color:#15803d">✅ Đã nạp <b>${converted.length} câu</b> từ Ngân hàng 3 Tầng vào Bước A! Khi mở phòng hệ thống sẽ tự đánh dấu tránh bốc trùng với Thi chung toàn trường.</span>`;
    }
  });

  // Ghi dau question_usage_log (CLASS_EXAM) khi GV bam mo phong kiem tra
  ["btnCreateQuickWaiting", "btnCreateQuickRun"].forEach(btnId => {
    const btn = $(btnId);
    if (!btn) return;
    btn.addEventListener("click", async () => {
      if (!lastPickedCloudMeta || !lastPickedCloudMeta.question_ids.length) return;
      try {
        await client.ensureFirebaseAuth({ timeoutMs: 2500 });
        if (client.jwt) {
          await client.recordQuestionUsages({
            exam_kind: "CLASS_EXAM",
            question_ids: lastPickedCloudMeta.question_ids,
            subject_group: lastPickedCloudMeta.subject_group,
            grade: lastPickedCloudMeta.grade,
            class_id: $("qClassSelect")?.value || "",
            session_id: "KT_" + Date.now()
          });
        }
      } catch {}
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountKt3TierPicker);
} else {
  mountKt3TierPicker();
}
