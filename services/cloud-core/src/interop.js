export function parseRosterCsv(csvText) {
  const clean = String(csvText || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!clean) return [];
  const lines = clean.split("\n").filter(l => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0].includes("\t") ? "\t" : (lines[0].includes(";") ? ";" : ",");
  const headers = lines[0].split(sep).map(h => h.trim().toLowerCase());
  const idxSbd = headers.findIndex(h => /sbd|mã\s*hs|ma_hs|student_id/.test(h));
  const idxName = headers.findIndex(h => /họ.*tên|ho_ten|full_name|name/.test(h));
  const idxCls = headers.findIndex(h => /lớp|lop|class/.test(h));
  const idxDob = headers.findIndex(h => /ngày\s*sinh|dob/.test(h));
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map(c => c.trim().replace(/^"|"$/g, ""));
    const sbd = cols[idxSbd >= 0 ? idxSbd : 0] || "";
    const full_name = cols[idxName >= 0 ? idxName : 1] || "";
    const class_id = cols[idxCls >= 0 ? idxCls : 2] || "";
    const dob = idxDob >= 0 ? (cols[idxDob] || "") : "";
    if (sbd && full_name) out.push({ sbd, full_name, class_id, dob });
  }
  return out;
}

export function exportGradesVnEduCsv({ rows, examTitle = "KiemTra", columnType = "GK1" }) {
  const esc = v => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["STT", "Mã học sinh / SBD", "Họ và tên", "Lớp", `Điểm ${columnType}`, "Trạng thái", "Kỳ kiểm tra"];
  const lines = [header.map(esc).join(",")];
  rows.forEach((r, i) => {
    lines.push([i + 1, r.student_sbd, r.full_name || r.student_sbd, r.class_id, r.total_score, r.grading_state, examTitle].map(esc).join(","));
  });
  return "\uFEFF" + lines.join("\r\n");
}