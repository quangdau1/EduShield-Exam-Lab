import { db, ref, get, update } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { compressImageBlob } from "./img-compress.js";

const $ = id => document.getElementById(id);
let curPath = "", curQ = null, modalEl = null;

function ensureModal() {
  if (modalEl) return modalEl;
  const wrap = document.createElement("div");
  wrap.id = "v45EditQModal";
  wrap.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.58);z-index:9999;display:none;align-items:center;justify-content:center;padding:14px";
  wrap.innerHTML = `<div style="background:#fff;border-radius:14px;max-width:780px;width:100%;max-height:92vh;overflow-y:auto;padding:18px 20px;box-shadow:0 20px 50px rgba(0,0,0,.25)">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px">
      <h3 style="margin:0">✏️ Sửa nhanh câu hỏi & Dán ảnh trực tiếp (Ctrl + V)</h3>
      <button type="button" id="v45EdClose" class="btn btn-outline btn-sm">✕ Đóng</button>
    </div>
    <div id="v45EdMeta" style="font-size:12.5px;color:#475569;margin-bottom:10px"></div>
    <div class="form-grid" style="margin-bottom:10px">
      <div><label>Chủ đề / Bài học</label><input id="v45EdTopic" type="text" /></div>
      <div><label>Mức độ nhận thức</label>
        <select id="v45EdLevel">
          <option value="NB">[NB] Nhận biết</option><option value="TH">[TH] Thông hiểu</option>
          <option value="VD">[VD] Vận dụng</option><option value="VDC">[VDC] Vận dụng cao</option>
          <option value="PT">[PT] Phân tích</option><option value="ToH">[ToH] Tổng hợp</option>
          <option value="ĐG">[ĐG] Đánh giá</option><option value="ST">[ST] Sáng tạo</option>
        </select>
      </div>
    </div>
    <div style="border:1.5px dashed #3b82f6;background:#eff6ff;border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <span style="font-size:13px;font-weight:700;color:#1e3a8a">🖼️ Nhấn <code>Ctrl + V</code> bất cứ đâu trong khung này để dán ảnh chụp (tự nén nhẹ)</span>
        <div style="display:flex;gap:6px">
          <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer">📂 Chọn ảnh<input id="v45EdImgInp" type="file" accept="image/*" style="display:none" /></label>
          <button type="button" id="v45EdDelImg" class="btn btn-outline btn-sm">🗑️ Xóa ảnh cuối</button>
        </div>
      </div>
      <div id="v45EdImgMsg" style="font-size:12px;color:#0f766e;margin-top:4px"></div>
    </div>
    <label style="font-weight:700">Nội dung câu hỏi (hỗ trợ HTML, LaTeX $...$ và ảnh dán)</label>
    <textarea id="v45EdStem" rows="4" style="width:100%;font-family:Consolas,monospace;font-size:13px;margin-bottom:8px"></textarea>
    <div id="v45EdPreview" style="border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:10px;margin-bottom:12px;font-size:13.5px"></div>
    <div id="v45EdAnsBox" style="margin-bottom:12px"></div>
    <div id="v45EdStatus" style="font-size:13px;font-weight:600;margin-bottom:10px"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button type="button" id="v45EdCancel" class="btn btn-outline">Hủy</button>
      <button type="button" id="v45EdSave" class="btn btn-ok">💾 Lưu thay đổi vào Ngân hàng</button>
    </div>
  </div>`;
  document.body.appendChild(wrap);
  modalEl = wrap;

  const close = () => { modalEl.style.display = "none"; curQ = null; curPath = ""; };
  $("v45EdClose").onclick = close;
  $("v45EdCancel").onclick = close;
  $("v45EdStem").addEventListener("input", () => { $("v45EdPreview").innerHTML = $("v45EdStem").value; });

  async function insertBlob(blob) {
    $("v45EdImgMsg").textContent = "Đang nén ảnh giảm tải Wi-Fi...";
    const r = await compressImageBlob(blob, 1100, 0.82);
    const tag = `\n<div class="q-img-wrap" style="margin:6px 0"><img src="${r.dataUrl}" style="max-width:100%;border-radius:6px" /></div>`;
    $("v45EdStem").value = ($("v45EdStem").value || "") + tag;
    $("v45EdPreview").innerHTML = $("v45EdStem").value;
    $("v45EdImgMsg").textContent = `✅ Đã chèn ảnh nén: ${r.origKB}KB → ${r.newKB}KB (giảm ${r.savedPct}%).`;
  }

  wrap.addEventListener("paste", async (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        e.preventDefault();
        const blob = it.getAsFile();
        if (blob) await insertBlob(blob);
        return;
      }
    }
  });
  $("v45EdImgInp").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) await insertBlob(f);
    e.target.value = "";
  });
  $("v45EdDelImg").addEventListener("click", () => {
    const cur = $("v45EdStem").value || "";
    const next = cur.replace(/<div class="q-img-wrap"[^>]*>[\s\S]*?<\/div>\s*$/i, "").replace(/<img\b[^>]*>\s*$/i, "");
    $("v45EdStem").value = next;
    $("v45EdPreview").innerHTML = next;
    $("v45EdImgMsg").textContent = "Đã gỡ ảnh gần nhất.";
  });
  $("v45EdSave").addEventListener("click", saveEditedQuestion);
  return modalEl;
}

function renderAnsEditor(q) {
  const box = $("v45EdAnsBox");
  if (q.type === "mc") {
    const opts = Array.isArray(q.options) ? q.options : ["", "", "", ""];
    const cor = Number.isInteger(q.correct_index) ? q.correct_index : Math.max(0, "ABCD".indexOf(String(q.answer || "A").toUpperCase()));
    box.innerHTML = `<label style="font-weight:700">Các phương án & Đáp án đúng</label>` +
      [0, 1, 2, 3].map(i => {
        const val = typeof opts[i] === "object" && opts[i] !== null ? (opts[i].html || opts[i].text || "") : (opts[i] || "");
        return `<div style="display:flex;gap:6px;align-items:center;margin-top:6px"><b style="width:22px">${"ABCD"[i]}.</b><input data-ed-opt="${i}" type="text" value="${escapeHtml(val)}" style="flex:1" /></div>`;
      }).join("") +
      `<div style="margin-top:8px"><label>Đáp án đúng:</label> <select id="v45EdMcCor" style="width:auto">${[0,1,2,3].map(i => `<option value="${i}" ${i===cor?"selected":""}>Phương án ${"ABCD"[i]}</option>`).join("")}</select></div>`;
  } else if (q.type === "tf") {
    const sts = Array.isArray(q.tf_statements) && q.tf_statements.length ? q.tf_statements : ["a","b","c","d"].map(k => ({ key: k, html: "", is_true: false }));
    box.innerHTML = `<label style="font-weight:700">4 ý Đúng / Sai (a–d)</label>` + sts.map((st, i) => {
      const txt = st.html || st.text || "";
      const k = String(st.key || "abcd"[i] || "").toLowerCase();
      const rawVal = Array.isArray(q.tf_answers) ? q.tf_answers[i] : ((q.tf_answers && typeof q.tf_answers === "object") ? (q.tf_answers[k] ?? q.tf_answers[k.toUpperCase()]) : (st.is_true ?? st.correct ?? st.answer));
      const tru = rawVal === true || String(rawVal || "").toUpperCase() === "Đ" || String(rawVal || "").toLowerCase() === "true";
      return `<div style="display:flex;gap:6px;align-items:center;margin-top:6px"><b style="width:20px">${st.key || "abcd"[i]})</b><input data-ed-tf-txt="${i}" type="text" value="${escapeHtml(txt)}" style="flex:1" /><select data-ed-tf-val="${i}" style="width:92px"><option value="true" ${tru?"selected":""}>Đúng</option><option value="false" ${!tru?"selected":""}>Sai</option></select></div>`;
    }).join("");
  } else {
    const ans = q.short_answer ?? q.answer ?? q.answer_key ?? "";
    box.innerHTML = `<label style="font-weight:700">Đáp án Điền ngắn (ngăn cách nhiều đáp án hợp lệ bằng dấu ; hoặc |)</label><input id="v45EdShortAns" type="text" value="${escapeHtml(String(ans))}" />`;
  }
}

async function openEditor(qId) {
  const g = $("bGrade")?.value, s = $("bSubject")?.value, t = $("bTrack")?.value;
  if (!g || !s || !t) return;
  curPath = `mobile_qbank/${g}/${s}/${t}/${qId}`;
  const snap = await get(ref(db, curPath));
  if (!snap.exists()) { alert("Không tìm thấy câu hỏi này trên máy chủ."); return; }
  curQ = snap.val();
  const m = ensureModal();
  $("v45EdMeta").textContent = `Đường dẫn: ${curPath} • Dạng: ${curQ.type} • Trạng thái: ${curQ.status || "draft"}`;
  $("v45EdTopic").value = curQ.topic || "";
  $("v45EdLevel").value = curQ.level || "TH";
  $("v45EdStem").value = curQ.stem_html || curQ.text || "";
  $("v45EdPreview").innerHTML = $("v45EdStem").value;
  $("v45EdImgMsg").textContent = "";
  $("v45EdStatus").textContent = "";
  renderAnsEditor(curQ);
  m.style.display = "flex";
}

async function saveEditedQuestion() {
  if (!curPath || !curQ) return;
  const lv = $("v45EdLevel").value || "TH";
  const patch = {
    topic: $("v45EdTopic").value.trim(),
    level: lv,
    raw_level: lv,
    level_source: "explicit",
    stem_html: $("v45EdStem").value.trim(),
    updated_at: Date.now()
  };
  if (curQ.type === "mc") {
    const oldOpts = Array.isArray(curQ.options) ? curQ.options : [];
    const newOpts = [...document.querySelectorAll("[data-ed-opt]")].map((inp, i) => {
      const v = inp.value.trim();
      return (typeof oldOpts[i] === "object" && oldOpts[i] !== null) ? { ...oldOpts[i], html: v, text: v } : v;
    });
    const corIdx = Number($("v45EdMcCor").value || 0);
    patch.options = newOpts;
    patch.correct_index = corIdx;
    patch.answer = "ABCD"[corIdx];
  } else if (curQ.type === "tf") {
    const oldSts = Array.isArray(curQ.tf_statements) ? curQ.tf_statements : [];
    const tfAnsArr = [];
    patch.tf_statements = [...document.querySelectorAll("[data-ed-tf-txt]")].map((inp, i) => {
      const base = oldSts[i] || { key: "abcd"[i] };
      const k = String(base.key || "abcd"[i] || "").toLowerCase();
      const tru = document.querySelector(`[data-ed-tf-val="${i}"]`).value === "true";
      tfAnsArr.push(tru);
      return { ...base, key: k, html: inp.value.trim(), text: inp.value.trim(), is_true: tru, correct: tru };
    });
    patch.tf_answers = tfAnsArr;
  } else {
    const v = $("v45EdShortAns").value.trim();
    patch.short_answer = v;
    patch.answer = v;
  }
  try {
    await update(ref(db, curPath), patch);
    $("v45EdStatus").innerHTML = '<span style="color:#15803d">✅ Đã lưu câu hỏi! Đang tải lại danh sách...</span>';
    setTimeout(() => {
      modalEl.style.display = "none";
      if ($("btnReloadBank")) $("btnReloadBank").click();
    }, 450);
  } catch (e) {
    $("v45EdStatus").innerHTML = `<span style="color:#b91c1c">❌ Không có quyền sửa câu này (câu đã duyệt chỉ Tổ trưởng/BGH mới sửa được): ${escapeHtml(e.message)}</span>`;
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-v45-edit]");
  if (btn) openEditor(btn.dataset.v45Edit);
});