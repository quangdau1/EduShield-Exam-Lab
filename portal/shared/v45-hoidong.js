import { auth, db, ref, get, set, onAuthStateChanged } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { gradeSubmission } from "./grader.js";
import { parsePastedMatrix, parseStudentRows } from "./excel-io.js";
import { loadStudentBank, saveStudentBankList } from "./student-bank.js";

const $ = id => document.getElementById(id);
const getCycleSelectEl = () => $("selCycle") || document.querySelector('select[id*="cycle" i]');

async function refreshStepperAndInherit() {
  const cySnap = await get(ref(db, "mobile_cycles")).catch(() => null);
  const cycles = (cySnap && cySnap.exists()) ? cySnap.val() : {};
  const selEl = getCycleSelectEl();
  const curId = selEl ? selEl.value : Object.keys(cycles)[0];
  const cy = cycles[curId] || null;

  if ($("selInheritCycle")) {
    const others = Object.keys(cycles).filter(k => k !== curId).sort().reverse();
    $("selInheritCycle").innerHTML = others.length
      ? others.map(k => `<option value="${escapeHtml(k)}">Kế thừa từ: ${escapeHtml(k)}</option>`).join("")
      : '<option value="">(Chưa có kỳ thi khác)</option>';
  }

  if ($("hdStepperBar")) {
    const stuCnt = cy ? Object.keys(cy.master_roster || {}).length : 0;
    const rmCnt  = cy ? Object.keys(cy.rooms || {}).length : 0;
    const slCnt  = cy ? Object.keys(cy.slots || {}).length : 0;
    const pill = (ok, txt) => `<span class="badge ${ok ? "badge-ok" : "badge-muted"}" style="padding:5px 10px">${ok ? "✓" : "○"} ${txt}</span>`;
    $("hdStepperBar").innerHTML =
      pill(stuCnt > 0 && rmCnt > 0, `B1. Phân phòng (${stuCnt} HS / ${rmCnt} phòng)`) +
      pill(slCnt > 0, `B2. Ca thi & Giám thị (${slCnt} ca)`) +
      pill(slCnt > 0, "B3. Điều phối & Phát đề") +
      pill(slCnt > 0, "B4. Chốt Điểm Chính Thức");
  }
}

function rowsToTsv(arr) {
  return "SBD\tHọ và tên\tNgày sinh\tLớp\tGhi chú\n" + arr
    .sort((a, b) => String(a.class_name || "").localeCompare(String(b.class_name || "")) || String(a.sbd || "").localeCompare(String(b.sbd || ""), undefined, { numeric: true }))
    .map(s => `${s.sbd || ""}\t${s.name || ""}\t${s.dob || ""}\t${s.class_name || ""}\t${s.note || ""}`)
    .join("\n");
}

if ($("btnHdLoadFromBank")) {
  $("btnHdLoadFromBank").addEventListener("click", async () => {
    const bank = await loadStudentBank();
    const all = Object.values(bank || {});
    if (!all.length) { $("stuFileStatus").textContent = "⚠️ Kho HS cả năm đang trống — hãy vào Quản trị Hệ thống → Tab 1 nạp Excel 1 lần."; return; }
    const selEl = getCycleSelectEl();
    const cySnap = selEl && selEl.value ? await get(ref(db, `mobile_cycles/${selEl.value}`)) : null;
    const grade = (cySnap && cySnap.exists() && cySnap.val().grade) ? String(cySnap.val().grade) : "";
    const filtered = grade ? all.filter(s => String(s.grade || "") === grade || String(s.class_name || "").startsWith(grade)) : all;
    const useList = filtered.length ? filtered : all;
    if ($("txtMasterRoster")) $("txtMasterRoster").value = rowsToTsv(useList);
    $("stuFileStatus").innerHTML = `<span style="color:#15803d">✅ Đã lấy ${useList.length} HS ${grade ? "(Khối " + grade + ")" : ""} từ Kho dùng chung! Bấm <b>⚡ Chia phòng & Lưu Kỳ thi</b> để áp dụng.</span>`;
  });
}

if ($("btnHdSaveToBank")) {
  $("btnHdSaveToBank").addEventListener("click", async () => {
    const raw = ($("txtMasterRoster") && $("txtMasterRoster").value) || "";
    if (!raw.trim()) { $("stuFileStatus").textContent = "⚠️ Chưa có danh sách HS nào để lưu vào Kho."; return; }
    const parsed = parseStudentRows(parsePastedMatrix(raw));
    const list = Array.isArray(parsed) ? parsed : (parsed.students || parsed.list || []);
    if (!list.length) { $("stuFileStatus").textContent = "❌ Không nhận diện được dòng HS hợp lệ."; return; }
    const cnt = await saveStudentBankList(list, "merge");
    $("stuFileStatus").innerHTML = `<span style="color:#15803d">✅ Đã lưu ${cnt} học sinh vào Kho dùng chung cả năm!</span>`;
  });
}

if ($("btnHdInheritCycle")) {
  $("btnHdInheritCycle").addEventListener("click", async () => {
    const srcId = $("selInheritCycle") && $("selInheritCycle").value;
    if (!srcId) return;
    const snap = await get(ref(db, `mobile_cycles/${srcId}/master_roster`));
    if (!snap.exists()) { $("stuFileStatus").textContent = "⚠️ Kỳ thi nguồn chưa có danh sách HS."; return; }
    const list = Object.values(snap.val());
    if ($("txtMasterRoster")) $("txtMasterRoster").value = rowsToTsv(list);
    $("stuFileStatus").innerHTML = `<span style="color:#15803d">✅ Đã kế thừa ${list.length} HS từ kỳ thi ${escapeHtml(srcId)}! Bấm <b>⚡ Chia phòng & Lưu Kỳ thi</b> để lưu.</span>`;
  });
}

if ($("btnAutoAssignProctors")) {
  $("btnAutoAssignProctors").addEventListener("click", () => {
    const selects = [...document.querySelectorAll('#tabSlots select[data-room], #tabSlots select[data-proctor], #tabSlots table select')];
    if (!selects.length) { alert("Chưa thấy danh sách ô chọn Giám thị trong Tab 2 (hãy đảm bảo Kỳ thi đã chia phòng ở Tab 1)."); return; }

    const examTxt = ($("slExam") && $("slExam").selectedOptions[0] ? $("slExam").selectedOptions[0].textContent : "") + " " + (($("slCode") && $("slCode").value) || "");
    const mSub = examTxt.toUpperCase().match(/\b(TOAN|KHTN|LSDL|LS&DL|TIN|ANH|VAN|GDCD|CN)\b/);
    const curSub = mSub ? mSub[1] : "";

    const firstOpts = [...selects[0].options].filter(o => o.value).map(o => ({
      uid: o.value,
      text: o.textContent.toUpperCase(),
      isSameSub: curSub ? o.textContent.toUpperCase().includes(curSub) : false
    }));
    const pool = [...firstOpts.filter(x => !x.isSameSub), ...firstOpts.filter(x => x.isSameSub)];
    if (!pool.length) { alert("Chưa có tài khoản giáo viên nào trong danh bạ."); return; }

    let cursor = 0;
    const usedInRoom = new Map();
    selects.forEach(sel => {
      const rk = sel.dataset.room || sel.closest("tr")?.rowIndex || "R";
      if (!usedInRoom.has(rk)) usedInRoom.set(rk, new Set());
      let picked = "";
      for (let tries = 0; tries < pool.length; tries++) {
        const cand = pool[(cursor + tries) % pool.length];
        if (!usedInRoom.get(rk).has(cand.uid)) {
          picked = cand.uid;
          cursor = (cursor + tries + 1) % pool.length;
          usedInRoom.get(rk).add(picked);
          break;
        }
      }
      if (picked) {
        sel.value = picked;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    alert(`Đã tự phân công Giám thị chéo môn cho ${selects.length} vị trí${curSub ? " (ưu tiên tránh GV dạy " + curSub + ")" : ""}!`);
  });
}

if ($("btnBackfillProv")) {
  $("btnBackfillProv").addEventListener("click", async () => {
    const selEl = getCycleSelectEl();
    const curId = selEl && selEl.value;
    const sc = $("ctrlSlotSelect") && $("ctrlSlotSelect").value;
    if (!curId || !sc) return;
    const slSnap = await get(ref(db, `mobile_cycles/${curId}/slots/${sc}`));
    if (!slSnap.exists()) return;
    const slot = slSnap.val();
    const [pS, kS] = await Promise.all([
      get(ref(db, `mobile_vault/papers/${slot.exam_id}`)),
      get(ref(db, `mobile_vault/answer_keys/${slot.exam_id}`))
    ]);
    if (!pS.exists() || !kS.exists()) { alert("Không đọc được đề/đáp án từ Két sắt."); return; }
    const paper = pS.val(), rawK = kS.val();
    const keys = rawK.keys || rawK.answerKeys || rawK;
    let fixed = 0;
    for (const sid of Object.values(slot.room_sessions || {})) {
      const [stS, prS] = await Promise.all([
        get(ref(db, `mobile_sessions/${sid}/students`)),
        get(ref(db, `mobile_sessions/${sid}/provisional_results`))
      ]);
      const stMap = stS.exists() ? stS.val() : {};
      const prMap = prS.exists() ? prS.val() : {};
      for (const [k, st] of Object.entries(stMap)) {
        if (!st || (st.status !== "submitted" && st.state !== "submitted")) continue;
        if (prMap[k] && prMap[k].score_10 !== undefined) continue;
        const rawAns = st.raw_answers || st.answers;
        if (!rawAns) continue;
        const g = gradeSubmission(paper.questions || [], keys, rawAns);
        await set(ref(db, `mobile_sessions/${sid}/provisional_results/${k}`), {
          score_10: g.score_10,
          total_score: g.total_score,
          max_score: g.max_score,
          track_scores: g.track_scores || {},
          track_text: g.track_text || "",
          graded_from_ts: st.submitted_at || st.updated_at || Date.now(),
          graded_at: Date.now()
        });
        fixed++;
      }
    }
    alert(fixed ? `✅ Đã chấm tạm bù thành công cho ${fixed} bài thi!` : "Tất cả bài đã nộp đều đã có Điểm tạm thời.");
  });
}

onAuthStateChanged(auth, u => {
  if (!u) return;
  setTimeout(() => {
    refreshStepperAndInherit();
    const selEl = getCycleSelectEl();
    if (selEl) selEl.addEventListener("change", () => setTimeout(refreshStepperAndInherit, 300));
    if ($("btnSplitRooms")) $("btnSplitRooms").addEventListener("click", () => setTimeout(refreshStepperAndInherit, 1200));
  }, 600);
});