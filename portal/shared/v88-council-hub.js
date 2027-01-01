// EduShield v8.8 Stage C2 — Hop nhat Hoi dong Thi chung (2 nguon de • Phan phong Excel • Phan cong Giam thi • PROCTOR_DUTY_LOCK)
import { db, ref, get } from "./firebase-core.js";
import { parseAnyQuestionFile } from "./docx-parser.js";
import { readSpreadsheetFile, parsePastedMatrix, parseStudentRows, downloadStudentTemplate } from "./excel-io.js";
import { renderQrSvg, escHtml } from "./ux-v76.js";

const $ = id => document.getElementById(id);

function splitStudentsIntoRooms(students, mode, paramVal) {
  const list = Array.isArray(students) ? students.slice() : [];
  if (!list.length) return [];
  const rooms = [];
  if (mode === "by_class") {
    const byCls = {};
    list.forEach(s => {
      const k = String(s.class_name || s.class_id || "Chung").trim() || "Chung";
      if (!byCls[k]) byCls[k] = [];
      byCls[k].push(s);
    });
    Object.keys(byCls).sort().forEach((cls, idx) => {
      rooms.push({ room_label: `P${String(idx + 1).padStart(2, "0")}-${cls}`, students: byCls[cls] });
    });
    return rooms;
  }
  const n = Math.max(1, Number(paramVal || 25));
  if (mode === "fixed_rooms") {
    const numRooms = Math.min(list.length, n);
    for (let i = 0; i < numRooms; i++) rooms.push({ room_label: `P${String(i + 1).padStart(2, "0")}`, students: [] });
    const per = Math.ceil(list.length / numRooms);
    for (let i = 0; i < list.length; i++) {
      const rIdx = Math.min(numRooms - 1, Math.floor(i / per));
      rooms[rIdx].students.push(list[i]);
    }
    return rooms.filter(r => r.students.length > 0);
  }
  // Mac dinh: max_per_room
  for (let i = 0; i < list.length; i += n) {
    const idx = Math.floor(i / n) + 1;
    rooms.push({ room_label: `P${String(idx).padStart(2, "0")}`, students: list.slice(i, i + n) });
  }
  return rooms;
}

function getTeacherSubjects(u) {
  const sc = (u && u.scopes) || {};
  const set = new Set();
  Object.entries(sc.subjects || {}).forEach(([k, v]) => { if (v) set.add(String(k).toUpperCase()); });
  Object.entries(sc.sub_subjects || {}).forEach(([k, v]) => { if (v) set.add(String(k).toUpperCase()); });
  if (sc.teaching_assignments && typeof sc.teaching_assignments === "object") {
    Object.values(sc.teaching_assignments).forEach(subMap => {
      if (subMap && typeof subMap === "object") {
        Object.entries(subMap).forEach(([sub, v]) => { if (v) set.add(String(sub).toUpperCase()); });
      }
    });
  }
  return [...set];
}

function mountCouncilHub() {
  const admin = window.__esV7Admin;
  if (!admin || !admin.client || $("paneCouncilRooms")) return;
  const client = admin.client;

  // -----------------------------------------------------------------------
  // A. Bo sung co chong boc trung 2 chieu + Nguon 2 (1 tep Word) ngay trong Tab 1 (paneVault)
  // -----------------------------------------------------------------------
  // v9.0: Khong chen trung giao dien cu vao #paneVault (da tich hop gon trong trungtam-v7.html).
  // Giu nguyen bo boc an toan tu dong dinh kem exclude_used_in_class_exams neu o tich #vExcludeClassUsed dang bat.
  if (!client.__v90DedupWrapped) {
    client.__v90DedupWrapped = true;
    const origAssemble = client.assembleVault.bind(client);
    client.assembleVault = (payload = {}) => {
      const enriched = { ...payload };
      if ($("vExcludeClassUsed") && $("vExcludeClassUsed").checked && !enriched.is_drill && enriched.exam_kind !== "CLASS_EXAM") {
        enriched.exam_kind = enriched.exam_kind || "SCHOOL_COMMON_EXAM";
        enriched.exclude_used_in_class_exams = true;
      }
      return origAssemble(enriched);
    };
  }

  // -----------------------------------------------------------------------
  // B. Them Tab 6: Phan phong co dinh (Excel) & Phan cong Giam thi + PROCTOR_DUTY_LOCK
  // -----------------------------------------------------------------------
  const tabsBar = document.querySelector(".v7-tabs");
  if (tabsBar) {
    const tabBtn = document.createElement("button");
    tabBtn.className = "v7-tab";
    tabBtn.dataset.pane = "paneCouncilRooms";
    tabBtn.textContent = "6. 🏛️ Phân phòng & Khóa Giám thị";
    tabsBar.appendChild(tabBtn);

    const pane = document.createElement("section");
    pane.id = "paneCouncilRooms";
    pane.className = "v7-pane";
    pane.innerHTML = `
      <div class="v7-grid2">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <h3 style="margin:0">🏫 Phân phòng Cố định (1 lần dùng nhiều môn)</h3>
            <button id="btnCrDlTpl" type="button" class="btn btn-outline btn-sm">📄 Tải mẫu Excel HS</button>
          </div>
          <div class="v7-row">
            <input id="crPlanTitle" value="Kỳ thi Giữa HK1 — Khối 8" placeholder="Tên kỳ thi / sơ đồ phòng" style="flex:1" />
          </div>
          <div class="v7-row">
            <input id="crStuFile" type="file" accept=".xlsx,.xls,.csv,.txt" style="flex:1;min-width:200px;background:#fff" />
            <button id="btnCrReadFile" type="button" class="btn btn-outline btn-sm">📥 Nạp Excel/CSV</button>
          </div>
          <textarea id="crRawRoster" rows="4" style="width:100%;font-family:Consolas,monospace;font-size:12px" placeholder="Hoặc dán từ Excel: SBD[Tab]Họ và tên[Tab]Ngày sinh[Tab]Lớp"></textarea>
          <div class="v7-row" style="margin-top:8px">
            <select id="crSplitMode" style="flex:1">
              <option value="max_per_room">Theo sĩ số tối đa / phòng</option>
              <option value="fixed_rooms">Theo số phòng cố định</option>
              <option value="by_class">Theo từng lớp gốc</option>
            </select>
            <input id="crSplitParam" type="number" value="25" min="1" max="200" style="width:72px" />
            <button id="btnCrSplitSave" type="button" class="btn btn-primary btn-sm">⚡ Chia phòng & Lưu Cloud</button>
            <button id="btnCrPrintRooms" type="button" class="btn btn-outline btn-sm" disabled>🖨️ In DS cửa phòng (A4)</button>
          </div>
          <div id="crRoomStatus" style="font-size:12.5px;font-weight:600;color:#475569;margin-top:6px">Chưa có sơ đồ phòng nào.</div>
          <div id="crRoomTableWrap" style="margin-top:8px;max-height:280px;overflow-y:auto"></div>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <h3 style="margin:0">🛡️ Phân công Giám thị & Khóa Vai trò Động</h3>
            <button id="btnCrAutoProctor" type="button" class="btn btn-ok btn-sm">⚡ Tự xếp chéo môn</button>
          </div>
          <div style="font-size:12.5px;color:#475569;margin-bottom:8px">
            Khi Hội đồng bấm <b>Phát đề ca thi</b> hoặc <b>Kích hoạt Khóa coi thi</b>, mọi Giám thị trong danh sách bị khóa quyền Ngân hàng đề & Chấm bài (<code>403 PROCTOR_DUTY_LOCKED</code>) cho tới khi kết thúc ca.
          </div>
          <div class="v7-row">
            <label style="margin:0;font-size:12.5px">Môn thi (cảnh báo trùng):</label>
            <input id="crDutySubject" value="TOAN" style="width:88px" />
            <label style="margin:0;font-size:12.5px">Ca số:</label>
            <input id="crDutyShift" type="number" value="1" min="1" max="8" style="width:55px" />
            <button id="btnCrReloadStaff" type="button" class="btn btn-outline btn-sm">↻ Tải DS GV & Lịch trực</button>
          </div>
          <div id="crProctorAssignWrap" style="max-height:220px;overflow-y:auto;margin-bottom:8px"></div>
          <div class="v7-row">
            <button id="btnCrSaveDuties" type="button" class="btn btn-primary btn-sm">💾 Lưu Phân công Giám thị</button>
            <button id="btnCrActivateLock" type="button" class="btn btn-danger btn-sm">🔒 Kích hoạt Khóa coi thi ngay</button>
            <button id="btnCrReleaseLock" type="button" class="btn btn-ok btn-sm">🔓 Giải phóng Khóa (Hết ca)</button>
          </div>
          <div id="crDutyStatus" style="font-size:12.5px;font-weight:600;color:#475569;margin-top:6px"></div>
          <div id="crDutyActiveList" style="margin-top:8px;max-height:220px;overflow-y:auto"></div>
        </div>
      </div>
    `;
    $("paneAnalytics").insertAdjacentElement("afterend", pane);

    tabBtn.addEventListener("click", () => {
      document.querySelectorAll(".v7-tab").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".v7-pane").forEach(p => p.classList.remove("active"));
      tabBtn.classList.add("active");
      pane.classList.add("active");
      loadRoomPlansAndDuties();
    });
  }

  let currentRooms = [];
  let staffList = [];

  function renderRoomsPreview() {
    $("btnCrPrintRooms").disabled = !currentRooms.length;
    if (!currentRooms.length) {
      $("crRoomTableWrap").innerHTML = '<div style="font-size:12.5px;color:#64748b">Chưa có phòng thi nào.</div>';
      renderProctorAssignTable();
      return;
    }
    $("crRoomTableWrap").innerHTML = `
      <table class="v7-tbl">
        <thead><tr><th>Phòng</th><th>Sĩ số</th><th>SBD đầu → cuối</th></tr></thead>
        <tbody>${currentRooms.map(r => {
          const stus = r.students || [];
          const first = stus[0]?.sbd || "";
          const last = stus[stus.length - 1]?.sbd || "";
          return `<tr><td><b>${escHtml(r.room_label)}</b></td><td>${stus.length}</td><td>${escHtml(first)} → ${escHtml(last)}</td></tr>`;
        }).join("")}</tbody>
      </table>`;
    renderProctorAssignTable();
  }

  function renderProctorAssignTable() {
    const subj = ($("crDutySubject")?.value || "").trim().toUpperCase();
    const rooms = currentRooms.length ? currentRooms : [{ room_label: "P01", students: [] }];
    const optsHtml = '<option value="">-- Chọn Giám thị --</option>' +
      staffList.map(u => {
        const subs = u.subjects.join("/");
        return `<option value="${escHtml(u.uid)}">${escHtml(u.name)} (${escHtml(subs || "Đa năng")})</option>`;
      }).join("");
    $("crProctorAssignWrap").innerHTML = `
      <table class="v7-tbl">
        <thead><tr><th>Phòng</th><th>Giám thị 1</th><th>Giám thị 2</th><th>Cảnh báo</th></tr></thead>
        <tbody>${rooms.map((r, i) => `
          <tr data-room="${escHtml(r.room_label)}">
            <td><b>${escHtml(r.room_label)}</b></td>
            <td><select class="cr-p1" data-idx="${i}" style="width:100%;font-size:12px">${optsHtml}</select></td>
            <td><select class="cr-p2" data-idx="${i}" style="width:100%;font-size:12px">${optsHtml}</select></td>
            <td class="cr-warn" data-idx="${i}" style="font-size:11.5px;color:#15803d">✅ OK</td>
          </tr>`).join("")}
        </tbody>
      </table>`;

    const checkRow = idx => {
      const p1 = document.querySelector(`.cr-p1[data-idx="${idx}"]`)?.value || "";
      const p2 = document.querySelector(`.cr-p2[data-idx="${idx}"]`)?.value || "";
      const warnEl = document.querySelector(`.cr-warn[data-idx="${idx}"]`);
      if (!warnEl) return;
      const picked = [p1, p2].filter(Boolean).map(uid => staffList.find(s => s.uid === uid)).filter(Boolean);
      const hit = picked.filter(u => subj && u.subjects.some(s => s === subj || s.startsWith(subj + ":")));
      if (hit.length) {
        warnEl.style.color = "#b91c1c";
        warnEl.innerHTML = `⚠️ Trùng môn ${escHtml(subj)}: ${escHtml(hit.map(x => x.name).join(", "))}`;
      } else {
        warnEl.style.color = "#15803d";
        warnEl.textContent = "✅ Chéo môn";
      }
    };
    $("crProctorAssignWrap").querySelectorAll("select").forEach(sel => {
      sel.addEventListener("change", () => checkRow(sel.dataset.idx));
    });
  }

  async function loadRoomPlansAndDuties() {
    try {
      const [plansRes, usersSnap] = await Promise.all([
        client.listCouncilRoomPlans().catch(() => ({ items: [] })),
        get(ref(db, "mobile_users")).catch(() => null)
      ]);
      if (usersSnap && usersSnap.exists()) {
        staffList = Object.entries(usersSnap.val() || {})
          .filter(([, u]) => u && !u.disabled)
          .map(([uid, u]) => ({ uid, name: u.name || u.email || uid, subjects: getTeacherSubjects(u) }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      if (plansRes && Array.isArray(plansRes.items) && plansRes.items.length) {
        const latest = plansRes.items[0];
        currentRooms = latest.rooms || [];
        $("crPlanTitle").value = latest.title || $("crPlanTitle").value;
        $("crRoomStatus").innerHTML = `<span style="color:#15803d">✅ Đang nạp sơ đồ: <b>${escHtml(latest.title)}</b> (${currentRooms.length} phòng • ${latest.total_students} thí sinh).</span>`;
      }
      renderRoomsPreview();
      await refreshActiveDutiesTable();
    } catch (e) {
      $("crDutyStatus").innerHTML = `<span style="color:#b91c1c">Lỗi tải dữ liệu Hội đồng: ${escHtml(e?.message || e)}</span>`;
    }
  }

  async function refreshActiveDutiesTable() {
    const vid = $("actVaultId")?.value?.trim() || $("selActiveVault")?.value || "";
    try {
      const r = await client.listProctorDuties(vid ? `vault_id=${encodeURIComponent(vid)}` : "");
      const items = r.items || [];
      if (!items.length) {
        $("crDutyActiveList").innerHTML = '<div style="font-size:12px;color:#64748b">Chưa có phân công Giám thị cho Két sắt đang chọn.</div>';
        return;
      }
      $("crDutyActiveList").innerHTML = `
        <table class="v7-tbl">
          <thead><tr><th>Phòng</th><th>Giám thị</th><th>Trạng thái Khóa</th><th>Cảnh báo</th></tr></thead>
          <tbody>${items.map(d => {
            const stBadge = d.status === "ACTIVE"
              ? '<span style="color:#b91c1c;font-weight:800">🔒 ĐANG KHÓA COI THI</span>'
              : (d.status === "RELEASED" ? '<span style="color:#15803d">🔓 Đã giải phóng</span>' : '<span style="color:#b45309">⏳ Chờ phát đề</span>');
            return `<tr><td><b>${escHtml(d.room_label)}</b></td><td>${escHtml(d.proctor_name || d.proctor_uid)}</td><td>${stBadge}</td><td>${d.conflict_warning ? `<span style="color:#b91c1c">⚠️ ${escHtml(d.conflict_reason)}</span>` : "✅"}</td></tr>`;
          }).join("")}</tbody>
        </table>`;
    } catch {}
  }

  $("btnCrDlTpl")?.addEventListener("click", () => downloadStudentTemplate());
  $("btnCrReadFile")?.addEventListener("click", async () => {
    const f = $("crStuFile").files && $("crStuFile").files[0];
    if (!f) { $("crRoomStatus").textContent = "Hãy chọn tệp Excel/CSV trước."; return; }
    try {
      const { rows } = await readSpreadsheetFile(f);
      const parsed = parseStudentRows(rows);
      $("crRawRoster").value = parsed.map(s => [s.sbd, s.name, s.dob || "", s.class_name || ""].join("\t")).join("\n");
      $("crRoomStatus").innerHTML = `<span style="color:#15803d">✅ Đã đọc ${parsed.length} thí sinh từ tệp. Bấm [Chia phòng & Lưu Cloud].</span>`;
    } catch (e) {
      $("crRoomStatus").innerHTML = `<span style="color:#b91c1c">❌ Lỗi đọc Excel: ${escHtml(e?.message || e)}</span>`;
    }
  });

  $("btnCrSplitSave")?.addEventListener("click", async () => {
    const txt = $("crRawRoster").value.trim();
    if (!txt) { $("crRoomStatus").textContent = "Chưa có danh sách thí sinh."; return; }
    try {
      const mat = parsePastedMatrix(txt);
      const students = parseStudentRows(mat).map(s => ({
        sbd: s.sbd,
        name: s.name,
        full_name: s.name,
        dob: s.dob || "",
        class_id: s.class_name || "",
        class_name: s.class_name || ""
      }));
      if (!students.length) throw new Error("Không nhận diện được dòng thí sinh hợp lệ");
      currentRooms = splitStudentsIntoRooms(students, $("crSplitMode").value, $("crSplitParam").value);
      const saved = await client.saveCouncilRoomPlan({
        title: $("crPlanTitle").value.trim() || "Sơ đồ phân phòng thi",
        split_mode: $("crSplitMode").value,
        rooms: currentRooms
      });
      $("crRoomStatus").innerHTML = `<span style="color:#15803d">🎉 Đã chia & lưu <b>${currentRooms.length} phòng</b> (${students.length} HS) lên Cloud Core & đồng bộ bảng điểm danh! (Mã: ${escHtml(saved.plan?.plan_id || "")})</span>`;
      renderRoomsPreview();
    } catch (e) {
      $("crRoomStatus").innerHTML = `<span style="color:#b91c1c">❌ Lỗi lưu phân phòng: ${escHtml(e?.message || e)}</span>`;
    }
  });

  $("btnCrPrintRooms")?.addEventListener("click", () => {
    if (!currentRooms.length) return;
    const win = window.open("", "_blank");
    if (!win) return;
    const title = $("crPlanTitle").value.trim() || "DANH SÁCH PHÒNG THI";
    const pages = currentRooms.map(r => `
      <div style="page-break-after:always;font-family:Times New Roman,serif;padding:16px">
        <h3 style="text-align:center;margin:0">${escHtml(title)} — PHÒNG ${escHtml(r.room_label)} (${(r.students || []).length} thí sinh)</h3>
        <table border="1" cellspacing="0" cellpadding="5" style="width:100%;border-collapse:collapse;margin-top:10px;font-size:13px">
          <thead><tr><th>STT</th><th>SBD</th><th>Họ và tên</th><th>Ngày sinh</th><th>Lớp</th><th>Ký tên</th></tr></thead>
          <tbody>${(r.students || []).map((s, i) => `<tr><td align="center">${i + 1}</td><td><b>${escHtml(s.sbd)}</b></td><td>${escHtml(s.name || s.full_name)}</td><td>${escHtml(s.dob || "")}</td><td align="center">${escHtml(s.class_name || s.class_id || "")}</td><td></td></tr>`).join("")}</tbody>
        </table>
      </div>`).join("");
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title></head><body>${pages}<script>window.print();<\/script></body></html>`);
    win.document.close();
  });

  $("btnCrReloadStaff")?.addEventListener("click", loadRoomPlansAndDuties);
  $("crDutySubject")?.addEventListener("change", renderProctorAssignTable);

  $("btnCrAutoProctor")?.addEventListener("click", () => {
    const subj = ($("crDutySubject")?.value || "").trim().toUpperCase();
    const safePool = staffList.filter(u => !subj || !u.subjects.some(s => s === subj || s.startsWith(subj + ":")));
    const pool = safePool.length ? safePool : staffList;
    if (!pool.length) return;
    let ptr = 0;
    document.querySelectorAll(".cr-p1").forEach(sel => {
      sel.value = pool[ptr % pool.length].uid;
      ptr++;
      sel.dispatchEvent(new Event("change"));
    });
    if (pool.length >= 2) {
      document.querySelectorAll(".cr-p2").forEach(sel => {
        sel.value = pool[ptr % pool.length].uid;
        ptr++;
        sel.dispatchEvent(new Event("change"));
      });
    }
    $("crDutyStatus").innerHTML = `<span style="color:#15803d">⚡ Đã tự động xếp Giám thị chéo môn (tránh GV môn ${escHtml(subj || "thi")}).</span>`;
  });

  $("btnCrSaveDuties")?.addEventListener("click", async () => {
    const vid = $("actVaultId")?.value?.trim() || $("selActiveVault")?.value || "";
    if (!vid) { $("crDutyStatus").innerHTML = '<span style="color:#b45309">Hãy chọn 1 Két sắt ở thanh trên trước khi lưu phân công Giám thị.</span>'; return; }
    const subj = ($("crDutySubject")?.value || "").trim().toUpperCase();
    const shiftNo = Number($("crDutyShift")?.value || 1);
    const assignments = [];
    document.querySelectorAll("#crProctorAssignWrap tbody tr").forEach(tr => {
      const room = tr.dataset.room || "P01";
      const p1 = tr.querySelector(".cr-p1")?.value || "";
      const p2 = tr.querySelector(".cr-p2")?.value || "";
      [p1, p2].filter(Boolean).forEach(uid => {
        const u = staffList.find(s => s.uid === uid);
        assignments.push({ room_label: room, proctor_uid: uid, proctor_name: u ? u.name : uid, proctor_subjects: u ? u.subjects : [] });
      });
    });
    if (!assignments.length) { $("crDutyStatus").textContent = "Chưa chọn Giám thị nào."; return; }
    try {
      const r = await client.assignProctorDuties({ vault_id: vid, shift_no: shiftNo, subject_code: subj, assignments });
      $("crDutyStatus").innerHTML = `<span style="color:#15803d">✅ Đã lưu phân công ${r.count} lượt Giám thị (sẽ tự động khóa khi bấm Phát đề ca ${shiftNo}).</span>`;
      await refreshActiveDutiesTable();
    } catch (e) {
      $("crDutyStatus").innerHTML = `<span style="color:#b91c1c">❌ Lỗi lưu phân công: ${escHtml(e?.message || e)}</span>`;
    }
  });

  $("btnCrActivateLock")?.addEventListener("click", async () => {
    const vid = $("actVaultId")?.value?.trim() || $("selActiveVault")?.value || "";
    if (!vid) return;
    try {
      const r = await client.activateProctorDuties({ vault_id: vid, shift_no: Number($("crDutyShift")?.value || 1) });
      $("crDutyStatus").innerHTML = `<span style="color:#b91c1c">🔒 Đã kích hoạt Khóa coi thi (PROCTOR_DUTY_LOCK) cho ${r.count} Giám thị!</span>`;
      await refreshActiveDutiesTable();
    } catch (e) { $("crDutyStatus").textContent = "Lỗi: " + e.message; }
  });

  $("btnCrReleaseLock")?.addEventListener("click", async () => {
    const vid = $("actVaultId")?.value?.trim() || $("selActiveVault")?.value || "";
    if (!vid) return;
    try {
      const r = await client.releaseProctorDuties({ vault_id: vid });
      $("crDutyStatus").innerHTML = `<span style="color:#15803d">🔓 Đã giải phóng Khóa coi thi cho ${r.count} Giám thị — khôi phục toàn bộ quyền GVBM/Chấm bài!</span>`;
      await refreshActiveDutiesTable();
    } catch (e) { $("crDutyStatus").textContent = "Lỗi: " + e.message; }
  });

  // -----------------------------------------------------------------------
  // C. Tu dong kiem tra PROCTOR_DUTY_LOCK & khoa giao dien neu GV dang trong ca coi thi
  // -----------------------------------------------------------------------
  async function checkAndApplyProctorDutyLock() {
    if (!client.jwt) return;
    try {
      const st = await client.getMyProctorDuty();
      if (st && st.locked && st.active_duty) {
        let banner = $("v88DutyLockBanner");
        if (!banner) {
          banner = document.createElement("div");
          banner.id = "v88DutyLockBanner";
          banner.style.cssText = "background:#fef2f2;border:2px solid #dc2626;color:#991b1b;padding:12px 14px;border-radius:10px;margin-bottom:12px;font-size:13.5px;font-weight:700";
          const mainTabs = document.querySelector(".v7-tabs");
          if (mainTabs) mainTabs.insertAdjacentElement("beforebegin", banner);
        }
        banner.innerHTML = `🔒 <b>KHÓA VAI TRÒ ĐỘNG (PROCTOR_DUTY_LOCK):</b> Tài khoản đang làm nhiệm vụ coi thi tại <b>${escHtml(st.active_duty.room_label || st.active_duty.vault_id)}</b>. Toàn bộ tab Két sắt, Ngân hàng và Chấm bài đang bị tạm khóa — chỉ mở <b>Trạm Giám thị</b> cho đến khi Hội đồng kết thúc ca.`;
        document.querySelectorAll(".v7-tab").forEach(t => {
          const keep = t.dataset.pane === "paneProctor";
          t.style.display = keep ? "" : "none";
          if (keep) t.click();
        });
      } else {
        // An tab 6 voi nguoi khong phai Hoi dong / BGH
        const claims = client.getJwtClaims() || {};
        const sc = Array.isArray(claims.scopes) ? claims.scopes : [];
        const isCouncil = sc.includes("school_admin") || sc.includes("exam_board");
        const t6 = document.querySelector('.v7-tab[data-pane="paneCouncilRooms"]');
        if (t6) t6.style.display = isCouncil ? "" : "none";
      }
    } catch {}
  }

  const origConnect = admin.connectCore;
  admin.connectCore = async (...args) => {
    const ok = await origConnect(...args);
    await checkAndApplyProctorDutyLock();
    return ok;
  };
  setTimeout(checkAndApplyProctorDutyLock, 1200);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountCouncilHub);
} else {
  mountCouncilHub();
}
