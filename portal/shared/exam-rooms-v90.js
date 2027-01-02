// EduShield v9.0 — Round 48: Physical Exam Rooms, Flexible Proctor Assignment & Official A4 PDF Forms

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function splitNameVi(fullName) {
  const parts = String(fullName || "").trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  if (!parts.length) return { first: "", rest: "" };
  const first = parts[parts.length - 1];
  const rest = parts.slice(0, -1).join(" ");
  return { first, rest };
}

export function compareViName(aName, bName) {
  const a = splitNameVi(aName);
  const b = splitNameVi(bName);
  const c1 = a.first.localeCompare(b.first, "vi", { sensitivity: "base" });
  if (c1 !== 0) return c1;
  return a.rest.localeCompare(b.rest, "vi", { sensitivity: "base" });
}

function parseDelimitedLine(line, delim) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === delim && !inQ) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseStudentsInput(rawText) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map(l => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const sample = lines[0];
  const delim = sample.includes("\t") ? "\t" : (sample.includes(";") && !sample.includes(",") ? ";" : ",");
  const rows = lines.map(l => parseDelimitedLine(l, delim));

  let startRow = 0;
  let colMap = { sbd: -1, name: -1, className: -1, dob: -1, moedId: -1 };
  const h0 = rows[0].map(c => c.toLowerCase());
  const looksLikeHeader = h0.some(c => /họ|ten|tên|sbd|lớp|lop|ngày sinh|stt/.test(c));
  if (looksLikeHeader) {
    startRow = 1;
    h0.forEach((h, i) => {
      if (/sbd|số báo danh/.test(h)) colMap.sbd = i;
      else if (/mã định danh|moet|cccd/.test(h)) colMap.moedId = i;
      else if (/họ|tên|ho ten|fullname/.test(h)) colMap.name = i;
      else if (/lớp|lop|class/.test(h)) colMap.className = i;
      else if (/ngày sinh|ngay sinh|dob/.test(h)) colMap.dob = i;
    });
  }

  const students = [];
  for (let r = startRow; r < rows.length; r++) {
    const cols = rows[r];
    if (!cols.length || cols.every(c => !c)) continue;
    let sbd = "", name = "", className = "", dob = "";
    if (looksLikeHeader && colMap.name >= 0) {
      sbd = colMap.sbd >= 0 ? (cols[colMap.sbd] || "") : "";
      name = cols[colMap.name] || "";
      className = colMap.className >= 0 ? (cols[colMap.className] || "") : "";
      dob = colMap.dob >= 0 ? (cols[colMap.dob] || "") : "";
    } else if (cols.length >= 4) {
      sbd = cols[0]; name = cols[1]; className = cols[2]; dob = cols[3];
    } else if (cols.length === 3) {
      if (/^\d+$/.test(cols[0]) && cols[1].includes(" ")) { sbd = cols[0]; name = cols[1]; className = cols[2]; }
      else { name = cols[0]; className = cols[1]; dob = cols[2]; }
    } else if (cols.length === 2) {
      name = cols[0]; className = cols[1];
    } else {
      name = cols[0];
    }
    if (!name.trim()) continue;
    students.push({
      sbd: String(sbd || "").trim(),
      name: String(name || "").trim(),
      class_name: String(className || "").trim(),
      dob: String(dob || "").trim()
    });
  }
  return students;
}

export function normalizeRooms(rooms) {
  const arr = Array.isArray(rooms) ? rooms : [];
  return arr
    .map((r, i) => ({
      id: String(r.id || ("R" + (i + 1))).trim(),
      name: String(r.name || ("Phòng " + (i + 1))).trim(),
      location: String(r.location || "").trim(),
      capacity: Math.max(1, Number(r.capacity || 24)),
      proctor_count: Math.max(1, Math.min(3, Number(r.proctor_count || 2))),
      room_type: String(r.room_type || "Phòng học").trim(),
      enabled: r.enabled !== false
    }))
    .filter(r => r.name);
}

export function allocateStudentsToRoomsAndShifts(students, rooms, opts = {}) {
  const mode = String(opts.mode || "mix_grade_abc"); // "mix_grade_abc" | "by_class"
  const sbdPrefix = String(opts.sbdPrefix || "").trim();
  const sbdStart = Math.max(1, Number(opts.sbdStart || 1));
  const activeRooms = normalizeRooms(rooms).filter(r => r.enabled !== false);
  if (!activeRooms.length) throw new Error("Vui lòng bật ít nhất 1 phòng thi thực tế.");
  const list = Array.isArray(students) ? students.map(s => ({ ...s })) : [];
  if (!list.length) throw new Error("Danh sách học sinh đang trống. Vui lòng nạp hoặc dán danh sách học sinh.");

  const allocations = [];
  let seqSbd = sbdStart;
  const fmtSbd = (st) => {
    if (st.sbd && mode === "by_class") return st.sbd;
    const num = String(seqSbd++).padStart(3, "0");
    return sbdPrefix ? `${sbdPrefix}${num}` : num;
  };

  if (mode === "by_class") {
    const byClass = new Map();
    for (const st of list) {
      const cls = st.class_name || "Chưa rõ lớp";
      if (!byClass.has(cls)) byClass.set(cls, []);
      byClass.get(cls).push(st);
    }
    const classKeys = Array.from(byClass.keys()).sort((a, b) => a.localeCompare(b, "vi"));
    let shiftNo = 1;
    let roomIdx = 0;
    for (const cls of classKeys) {
      const members = byClass.get(cls).sort((a, b) => compareViName(a.name, b.name));
      let offset = 0;
      while (offset < members.length) {
        if (roomIdx >= activeRooms.length) { shiftNo++; roomIdx = 0; }
        const rm = activeRooms[roomIdx++];
        const chunk = members.slice(offset, offset + rm.capacity).map(st => ({
          ...st,
          sbd: st.sbd || fmtSbd(st)
        }));
        offset += chunk.length;
        allocations.push({
          alloc_id: `S${shiftNo}_${rm.id}`,
          shift_no: shiftNo,
          room_id: rm.id,
          room_name: rm.name,
          room_location: rm.location,
          room_type: rm.room_type,
          capacity: rm.capacity,
          proctor_count: rm.proctor_count,
          classes: [cls],
          students: chunk,
          proctors: []
        });
      }
    }
  } else {
    const sorted = list.sort((a, b) => compareViName(a.name, b.name)).map(st => ({
      ...st,
      sbd: st.sbd || fmtSbd(st)
    }));
    let offset = 0;
    let shiftNo = 1;
    while (offset < sorted.length) {
      const shiftCapacity = activeRooms.reduce((s, r) => s + r.capacity, 0);
      const shiftBatch = sorted.slice(offset, offset + shiftCapacity);
      offset += shiftBatch.length;
      // Phan bo deu hoc sinh trong cung 1 ca vao cac phong da chon
      const needRooms = [];
      let capAcc = 0;
      for (const rm of activeRooms) {
        needRooms.push(rm);
        capAcc += rm.capacity;
        if (capAcc >= shiftBatch.length) break;
      }
      let curOff = 0;
      needRooms.forEach((rm, idx) => {
        const remainStudents = shiftBatch.length - curOff;
        const remainRooms = needRooms.length - idx;
        const target = Math.min(rm.capacity, Math.ceil(remainStudents / remainRooms));
        const chunk = shiftBatch.slice(curOff, curOff + target);
        curOff += chunk.length;
        if (!chunk.length) return;
        const clsSet = Array.from(new Set(chunk.map(x => x.class_name).filter(Boolean))).sort((a, b) => a.localeCompare(b, "vi"));
        allocations.push({
          alloc_id: `S${shiftNo}_${rm.id}`,
          shift_no: shiftNo,
          room_id: rm.id,
          room_name: rm.name,
          room_location: rm.location,
          room_type: rm.room_type,
          capacity: rm.capacity,
          proctor_count: rm.proctor_count,
          classes: clsSet,
          students: chunk,
          proctors: []
        });
      });
      shiftNo++;
    }
  }

  const totalShifts = Math.max(1, ...allocations.map(a => a.shift_no));
  return { allocations, total_students: list.length, total_shifts: totalShifts };
}

function teacherTeachesSubjectInClasses(teacher, subjectCode, classes) {
  if (!teacher || !subjectCode || !Array.isArray(classes) || !classes.length) return false;
  const sub = String(subjectCode || "").toUpperCase();
  const ta = teacher.teaching_assignments;
  if (!ta) return false;
  const clsSet = new Set(classes.map(c => String(c || "").trim().toUpperCase()));
  if (Array.isArray(ta)) {
    return ta.some(item => {
      const s = String(item.subject_code || item.subject || "").toUpperCase();
      const c = String(item.class_name || item.class_id || item.cls || "").trim().toUpperCase();
      return s === sub && clsSet.has(c);
    });
  }
  if (typeof ta === "object") {
    for (const [k, v] of Object.entries(ta)) {
      const kUp = k.toUpperCase();
      if (clsSet.has(kUp)) {
        const vals = Array.isArray(v) ? v : [v];
        if (vals.some(x => String(x || "").toUpperCase().includes(sub))) return true;
      }
    }
  }
  return false;
}

export function assignProctorsToRooms(allocations, teachers, opts = {}) {
  const list = Array.isArray(allocations) ? allocations.map(a => ({ ...a, proctors: [] })) : [];
  const staff = Array.isArray(teachers) ? teachers.filter(t => t && (t.name || t.display_name)) : [];
  const avoidOwn = opts.avoidOwnSubjectTeacher !== false;
  const subjectCode = String(opts.subjectCode || "").toUpperCase();
  const hallwayPerShift = Math.max(0, Number(opts.hallwayPerShift || 0));

  const warnings = [];
  const shiftNums = Array.from(new Set(list.map(a => a.shift_no))).sort((a, b) => a - b);
  const loadCount = new Map(staff.map(t => [String(t.id || t.uid || t.name), 0]));
  const hallwayByShift = {};

  for (const sh of shiftNums) {
    const usedInShift = new Set();
    const shAllocs = list.filter(a => a.shift_no === sh);

    const pickBestTeacher = (classes, preferNonConflict) => {
      const candidates = staff.filter(t => !usedInShift.has(String(t.id || t.uid || t.name)));
      if (!candidates.length) return null;
      candidates.sort((a, b) => {
        const aId = String(a.id || a.uid || a.name);
        const bId = String(b.id || b.uid || b.name);
        if (preferNonConflict) {
          const aConf = teacherTeachesSubjectInClasses(a, subjectCode, classes) ? 1 : 0;
          const bConf = teacherTeachesSubjectInClasses(b, subjectCode, classes) ? 1 : 0;
          if (aConf !== bConf) return aConf - bConf;
        }
        return (loadCount.get(aId) || 0) - (loadCount.get(bId) || 0);
      });
      return candidates[0];
    };

    for (const al of shAllocs) {
      const need = Math.max(1, Math.min(3, Number(al.proctor_count || 2)));
      for (let slot = 0; slot < need; slot++) {
        const picked = pickBestTeacher(al.classes, avoidOwn);
        if (!picked) {
          warnings.push(`Ca ${sh} — ${al.room_name}: thiếu Giám thị ${slot + 1} (chưa đủ giáo viên trong danh sách).`);
          al.proctors.push({ id: "", name: "(Chưa phân)", role: `GT${slot + 1}`, conflict: false });
          continue;
        }
        const pid = String(picked.id || picked.uid || picked.name);
        usedInShift.add(pid);
        loadCount.set(pid, (loadCount.get(pid) || 0) + 1);
        const conf = avoidOwn && teacherTeachesSubjectInClasses(picked, subjectCode, al.classes);
        if (conf) warnings.push(`Ca ${sh} — ${al.room_name}: ${picked.name || picked.display_name} đang dạy môn này tại lớp trong phòng.`);
        al.proctors.push({
          id: pid,
          name: String(picked.name || picked.display_name || pid),
          role: `GT${slot + 1}`,
          conflict: conf
        });
      }
    }

    hallwayByShift[sh] = [];
    for (let h = 0; h < hallwayPerShift; h++) {
      const picked = pickBestTeacher([], false);
      if (!picked) {
        warnings.push(`Ca ${sh}: thiếu Giám thị hành lang #${h + 1}.`);
        continue;
      }
      const pid = String(picked.id || picked.uid || picked.name);
      usedInShift.add(pid);
      loadCount.set(pid, (loadCount.get(pid) || 0) + 1);
      hallwayByShift[sh].push({ id: pid, name: String(picked.name || picked.display_name || pid), role: "Hành lang" });
    }
  }

  return { allocations: list, hallway_by_shift: hallwayByShift, warnings };
}

function buildPrintDocShell(title, bodyHtml) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 14mm 14mm 15mm; }
    * { box-sizing: border-box; }
    body { font-family: "Times New Roman", Georgia, serif; font-size: 11.5pt; line-height: 1.38; color: #0f172a; margin: 0; background: #cbd5e1; }
    .tb { position: sticky; top: 0; z-index: 99; background: #0f172a; color: #fff; padding: 9px 16px; display: flex; align-items: center; gap: 10px; font-family: system-ui, sans-serif; font-size: 13px; }
    .tb button { margin-left: auto; background: #16a34a; color: #fff; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
    .page { width: 210mm; min-height: 297mm; margin: 14px auto; background: #fff; padding: 13mm 15mm; box-shadow: 0 8px 26px rgba(15,23,42,.2); page-break-after: always; break-after: page; }
    .page:last-child { page-break-after: auto; break-after: auto; }
    .hd { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1.4pt solid #0f172a; padding-bottom: 6px; margin-bottom: 10px; }
    .hd-l, .hd-r { text-align: center; flex: 1; }
    .hd-auth { font-size: 9.8pt; font-weight: 600; text-transform: uppercase; }
    .hd-sch { font-size: 10.5pt; font-weight: 800; text-transform: uppercase; }
    .hd-rule { width: 80px; border-bottom: 1pt solid #0f172a; margin: 3px auto; }
    .hd-title { font-size: 12.5pt; font-weight: 800; text-transform: uppercase; }
    .meta-bar { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; background: #f8fafc; border: 0.9pt solid #475569; border-radius: 5px; padding: 6px 10px; margin-bottom: 10px; font-size: 11pt; }
    .code-pill { font-weight: 800; font-size: 12pt; border: 1.2pt solid #0f172a; padding: 1px 8px; border-radius: 4px; background: #fff; }
    table { width: 100%; border-collapse: collapse; font-size: 10.8pt; }
    th, td { border: 0.75pt solid #334155; padding: 4px 7px; vertical-align: middle; }
    th { background: #f1f5f9; font-weight: 700; text-align: center; }
    .c { text-align: center; }
    .sigs { display: flex; justify-content: space-between; margin-top: 18px; text-align: center; font-size: 11pt; }
    .sigs > div { flex: 1; }
    .slip { border: 1pt solid #334155; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; page-break-inside: avoid; break-inside: avoid; }
    .slip-top { display: flex; justify-content: space-between; align-items: center; border-bottom: 0.8pt dashed #64748b; padding-bottom: 5px; margin-bottom: 6px; }
    @media print {
      body { background: #fff; }
      .tb { display: none !important; }
      .page { width: auto; min-height: auto; margin: 0; padding: 0; box-shadow: none; }
      th, .meta-bar { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style></head><body>
  <div class="tb"><span>🖨️ <b>${esc(title)}</b></span><button type="button" onclick="window.print()">🖨️ In / Lưu PDF</button></div>
  ${bodyHtml}
  </body></html>`;
}

export function buildRoomStudentListsHtml(plan, meta = {}, mode = "signin") {
  const allocs = Array.isArray(plan && plan.allocations) ? plan.allocations : [];
  const auth = String(meta.managing_authority || "UBND PHƯỜNG / XÃ").toUpperCase();
  const school = String(meta.school_name || "TRƯỜNG PHỔ THÔNG").toUpperCase();
  const year = meta.academic_year ? `Năm học: ${meta.academic_year}` : "";
  const examTitle = String(meta.exam_title || "KỲ KIỂM TRA ĐÁNH GIÁ").toUpperCase();
  const roomCode = String(meta.room_code || "ES-XXXX");
  const isDoor = mode === "door";

  const pages = allocs.map((al) => {
    const proctorNames = (al.proctors || []).map(p => `${p.role}: ${p.name}`).join(" • ");
    const rows = (al.students || []).map((st, idx) => isDoor
      ? `<tr><td class="c">${idx + 1}</td><td class="c"><b>${esc(st.sbd)}</b></td><td>${esc(st.name)}</td><td class="c">${esc(st.class_name)}</td><td class="c">${esc(st.dob)}</td></tr>`
      : `<tr><td class="c">${idx + 1}</td><td class="c"><b>${esc(st.sbd)}</b></td><td>${esc(st.name)}</td><td class="c">${esc(st.class_name)}</td><td class="c"></td><td class="c"></td><td></td><td></td></tr>`
    ).join("");

    const thead = isDoor
      ? `<tr><th style="width:38px">STT</th><th style="width:82px">SBD</th><th>Họ và tên thí sinh</th><th style="width:72px">Lớp</th><th style="width:92px">Ngày sinh</th></tr>`
      : `<tr><th style="width:34px">STT</th><th style="width:72px">SBD</th><th>Họ và tên</th><th style="width:58px">Lớp</th><th style="width:54px">Mã đề</th><th style="width:46px">Số tờ</th><th style="width:80px">Ký nộp</th><th style="width:78px">Ghi chú</th></tr>`;

    return `<section class="page">
      <div class="hd">
        <div class="hd-l"><div class="hd-auth">${esc(auth)}</div><div class="hd-sch">${esc(school)}</div><div class="hd-rule"></div></div>
        <div class="hd-r"><div class="hd-title">${isDoor ? "DANH SÁCH THÍ SINH PHÒNG THI" : "DANH SÁCH KÝ NỘP BÀI PHÒNG THI"}</div><div><b>${esc(examTitle)}</b></div><div>${esc(year)}</div></div>
      </div>
      <div class="meta-bar">
        <div><b>Ca thi:</b> Ca ${al.shift_no} &nbsp;|&nbsp; <b>Phòng thực tế:</b> ${esc(al.room_name)}${al.room_location ? (" (" + esc(al.room_location) + ")") : ""} &nbsp;|&nbsp; <b>Sĩ số:</b> ${al.students.length}</div>
        <div>Mã phòng số: <span class="code-pill">${esc(roomCode)}</span></div>
      </div>
      ${proctorNames ? `<div style="font-size:10.5pt;margin-bottom:7px"><b>Giám thị coi thi:</b> ${esc(proctorNames)}</div>` : ""}
      <table><thead>${thead}</thead><tbody>${rows}</tbody></table>
      <div class="sigs">
        <div><b>Giám thị 1</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
        <div><b>Giám thị 2</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
        <div><b>Thư ký Hội đồng</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
      </div>
    </section>`;
  }).join("");

  return buildPrintDocShell(isDoor ? "Danh sách thí sinh dán cửa phòng" : "Danh sách ký nộp bài phòng thi", pages);
}

export function buildProctorScheduleHtml(plan, meta = {}) {
  const allocs = Array.isArray(plan && plan.allocations) ? plan.allocations : [];
  const hallwayByShift = (plan && plan.hallway_by_shift) || {};
  const auth = String(meta.managing_authority || "UBND PHƯỜNG / XÃ").toUpperCase();
  const school = String(meta.school_name || "TRƯỜNG PHỔ THÔNG").toUpperCase();
  const year = meta.academic_year ? `Năm học: ${meta.academic_year}` : "";
  const examTitle = String(meta.exam_title || "KỲ KIỂM TRA ĐÁNH GIÁ").toUpperCase();
  const roomCode = String(meta.room_code || "ES-XXXX");
  const schedTxt = meta.scheduled_at ? `Thời gian: ${meta.scheduled_at}` : "";

  const masterRows = allocs.map((al) => {
    const gts = (al.proctors || []).map(p => `<b>${esc(p.role)}:</b> ${esc(p.name)}`).join("<br/>");
    return `<tr>
      <td class="c"><b>Ca ${al.shift_no}</b></td>
      <td><b>${esc(al.room_name)}</b>${al.room_location ? ("<br/><span style='font-size:9.8pt;color:#334155'>" + esc(al.room_location) + "</span>") : ""}</td>
      <td class="c"><span class="code-pill">${esc(roomCode)}</span></td>
      <td class="c">${al.students.length}</td>
      <td>${gts}</td>
      <td class="c">${esc((al.classes || []).join(", "))}</td>
    </tr>`;
  }).join("");

  const hallwayRows = Object.entries(hallwayByShift).filter(([, arr]) => arr && arr.length).map(([sh, arr]) =>
    `<div><b>Ca ${sh} — Giám thị hành lang:</b> ${arr.map(x => esc(x.name)).join(", ")}</div>`
  ).join("");

  // Gom nhiem vu theo tung giam thi de in phieu giao viec
  const byTeacher = new Map();
  for (const al of allocs) {
    for (const p of (al.proctors || [])) {
      if (!p.name || p.name === "(Chưa phân)") continue;
      if (!byTeacher.has(p.name)) byTeacher.set(p.name, []);
      byTeacher.get(p.name).push({ shift_no: al.shift_no, room_name: al.room_name, room_location: al.room_location, role: p.role, count: al.students.length });
    }
  }
  for (const [sh, arr] of Object.entries(hallwayByShift)) {
    for (const p of (arr || [])) {
      if (!byTeacher.has(p.name)) byTeacher.set(p.name, []);
      byTeacher.get(p.name).push({ shift_no: Number(sh), room_name: "Khu vực hành lang", room_location: "Giám sát chung", role: "GT Hành lang", count: "—" });
    }
  }

  const slipsHtml = Array.from(byTeacher.entries()).map(([tName, duties]) => {
    const lines = duties.map(d =>
      `<tr><td class="c"><b>Ca ${d.shift_no}</b></td><td><b>${esc(d.room_name)}</b>${d.room_location ? (" — " + esc(d.room_location)) : ""}</td><td class="c">${esc(d.role)}</td><td class="c"><span class="code-pill">${esc(roomCode)}</span></td><td class="c">${d.count}</td></tr>`
    ).join("");
    return `<div class="slip">
      <div class="slip-top">
        <div><b>PHIẾU NHIỆM VỤ GIÁM THỊ:</b> <span style="font-size:12pt;font-weight:800">${esc(tName)}</span></div>
        <div style="font-size:10pt">${esc(examTitle)}</div>
      </div>
      <table><thead><tr><th style="width:58px">Ca thi</th><th>Phòng học thực tế (Vị trí)</th><th style="width:95px">Vai trò</th><th style="width:108px">Mã phòng chiếu</th><th style="width:52px">Sĩ số</th></tr></thead><tbody>${lines}</tbody></table>
    </div>`;
  }).join("");

  const page1 = `<section class="page">
    <div class="hd">
      <div class="hd-l"><div class="hd-auth">${esc(auth)}</div><div class="hd-sch">${esc(school)}</div><div class="hd-rule"></div></div>
      <div class="hd-r"><div class="hd-title">BẢNG PHÂN CÔNG GIÁM THỊ COI THI</div><div><b>${esc(examTitle)}</b></div><div>${esc(year)} ${schedTxt ? ("— " + esc(schedTxt)) : ""}</div></div>
    </div>
    <table>
      <thead><tr><th style="width:54px">Ca</th><th style="width:165px">Phòng học thực tế</th><th style="width:96px">Mã phòng số</th><th style="width:48px">SL</th><th>Giám thị coi thi</th><th style="width:95px">Lớp</th></tr></thead>
      <tbody>${masterRows}</tbody>
    </table>
    ${hallwayRows ? `<div style="margin-top:8px;padding:6px 10px;border:0.8pt dashed #475569;border-radius:5px;font-size:10.5pt">${hallwayRows}</div>` : ""}
    <div class="sigs">
      <div><b>Thư ký Hội đồng</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
      <div><b>Chủ tịch Hội đồng thi</b><br/><i>(Ký, đóng dấu)</i></div>
    </div>
  </section>`;

  const page2 = slipsHtml ? `<section class="page">
    <div style="text-align:center;font-weight:800;font-size:12.5pt;text-transform:uppercase;margin-bottom:10px">PHIẾU NHIỆM VỤ TỪNG GIÁM THỊ (CẮT GIAO TRƯỚC GIỜ COI THI)</div>
    ${slipsHtml}
  </section>` : "";

  return buildPrintDocShell("Bảng phân công & Phiếu nhiệm vụ Giám thị", page1 + page2);
}

export function buildCollectionMinutesHtml(plan, meta = {}) {
  const allocs = Array.isArray(plan && plan.allocations) ? plan.allocations : [];
  const auth = String(meta.managing_authority || "UBND PHƯỜNG / XÃ").toUpperCase();
  const school = String(meta.school_name || "TRƯỜNG PHỔ THÔNG").toUpperCase();
  const examTitle = String(meta.exam_title || "KỲ KIỂM TRA ĐÁNH GIÁ").toUpperCase();
  const roomCode = String(meta.room_code || "ES-XXXX");

  const pages = allocs.map((al) => {
    const gts = (al.proctors || []).map(p => `${p.role}: ${p.name}`).join(" &nbsp;|&nbsp; ");
    return `<section class="page">
      <div class="hd">
        <div class="hd-l"><div class="hd-auth">${esc(auth)}</div><div class="hd-sch">${esc(school)}</div><div class="hd-rule"></div></div>
        <div class="hd-r"><div class="hd-title">BIÊN BẢN THU BÀI PHÒNG THI</div><div><b>${esc(examTitle)}</b></div></div>
      </div>
      <div class="meta-bar">
        <div><b>Ca thi:</b> Ca ${al.shift_no} &nbsp;|&nbsp; <b>Phòng thực tế:</b> ${esc(al.room_name)}${al.room_location ? (" (" + esc(al.room_location) + ")") : ""}</div>
        <div>Mã phòng số: <span class="code-pill">${esc(roomCode)}</span></div>
      </div>
      <p><b>Giám thị coi thi:</b> ${gts || "......................................................................."}</p>
      <p>1. Tổng số thí sinh theo danh sách: <b>${al.students.length}</b> thí sinh.</p>
      <p>2. Số thí sinh có mặt dự thi: ....................... thí sinh. &nbsp;&nbsp; Số thí sinh vắng mặt: ....................... thí sinh.</p>
      <p>3. Danh sách SBD thí sinh vắng mặt (chuyển Ca Dự phòng nếu có): ...........................................................................................</p>
      <p>4. Tổng số bài thi thu được: ....................... bài. &nbsp;&nbsp; Tổng số tờ giấy thi (nếu có): ....................... tờ.</p>
      <p>5. Tình hình kỷ luật, sự cố thiết bị / đổi máy phòng thi: ...........................................................................................................</p>
      <p>................................................................................................................................................................................................</p>
      <p>Biên bản kết thúc hồi ...... giờ ...... phút cùng ngày, đã thông qua trước Hội đồng thi.</p>
      <div class="sigs">
        <div><b>Giám thị 1</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
        <div><b>Giám thị 2</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
        <div><b>Người nhận bài (Thư ký HĐ)</b><br/><i>(Ký, ghi rõ họ tên)</i></div>
      </div>
    </section>`;
  }).join("");

  return buildPrintDocShell("Biên bản thu bài phòng thi", pages);
}

export function openPrintHtmlWindow(html) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Trình duyệt đang chặn cửa sổ in (Popup). Hãy cho phép mở cửa sổ bật lên rồi thử lại.");
  win.document.open();
  win.document.write(html);
  win.document.close();
}
