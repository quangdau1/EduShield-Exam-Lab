// EduShield v8.0 — Multi-Portal Education Interop (CSDL Nganh Bo GD&DT Viet Nam, VnEdu, SMAS, K12Online, Custom)
import { sanitizeCsvCell } from "./middleware/guards.js";

export const INTEROP_PROFILES = {
  csdl_bo_gddt: {
    id: "csdl_bo_gddt",
    label: "CSDL Ngành Bộ GD&ĐT Việt Nam",
    description: "Chuẩn định danh Bộ GD&ĐT (Mã định danh, SBD, Họ và tên, Ngày sinh, Lớp, Điểm)",
    defaultDecimal: "comma"
  },
  vnedu: {
    id: "vnedu",
    label: "VnEdu (VNPT)",
    description: "Chuẩn bảng điểm nhập/dán trực tiếp VnEdu",
    defaultDecimal: "dot"
  },
  smas: {
    id: "smas",
    label: "SMAS (Viettel)",
    description: "Chuẩn SMAS tự động tách 2 cột Họ đệm & Tên",
    defaultDecimal: "dot"
  },
  k12online: {
    id: "k12online",
    label: "K12Online",
    description: "Chuẩn bảng điểm trực tuyến K12Online",
    defaultDecimal: "dot"
  },
  custom: {
    id: "custom",
    label: "Tùy biến cột (Mọi cổng trường/Sở GD)",
    description: "Tùy chọn danh sách cột xuất theo biểu mẫu riêng (columns=moet_id,sbd,full_name,dob,class_id,score)",
    defaultDecimal: "dot"
  }
};

function splitCsvLine(line, sep) {
  const cols = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === sep && !inQ) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

export function splitVietnameseName(fullName) {
  const clean = String(fullName || "").trim().replace(/\s+/g, " ");
  if (!clean) return { last_name: "", first_name: "" };
  const parts = clean.split(" ");
  if (parts.length === 1) return { last_name: "", first_name: parts[0] };
  return { last_name: parts.slice(0, -1).join(" "), first_name: parts[parts.length - 1] };
}

export function formatScoreDecimal(val, decimal = "dot") {
  if (val === null || val === undefined || val === "") return "";
  const num = Number(val);
  const str = Number.isFinite(num) ? num.toFixed(2) : String(val);
  return decimal === "comma" ? str.replace(".", ",") : str;
}

export function parseRosterCsv(csvText) {
  const clean = String(csvText || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!clean) return [];
  const lines = clean.split("\n").filter(l => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0].includes("\t") ? "\t" : (lines[0].includes(";") ? ";" : ",");
  const headers = splitCsvLine(lines[0], sep).map(h => h.toLowerCase());

  const idxMoet  = headers.findIndex(h => /định\s*danh|dinh_danh|moet|mã\s*bộ|ma_bo|mã\s*học\s*sinh|ma_hoc_sinh/.test(h));
  const idxSbd   = headers.findIndex(h => /sbd|số\s*báo\s*danh|mã\s*hs|ma_hs|student_id/.test(h));
  const idxFull  = headers.findIndex(h => /họ.*tên|ho_ten|full_name|ho_va_ten/.test(h));
  const idxHoDem = headers.findIndex(h => /^họ(\s*đệm|\s*và\s*tên\s*đệm|\s*lót)?$|^ho_dem$|^last_name$/.test(h));
  const idxTen   = headers.findIndex(h => /^tên$|^ten$|^first_name$/.test(h));
  const idxCls   = headers.findIndex(h => /lớp|lop|class/.test(h));
  const idxDob   = headers.findIndex(h => /ngày\s*sinh|ngay_sinh|dob|năm\s*sinh/.test(h));
  const idxGen   = headers.findIndex(h => /giới\s*tính|gioi_tinh|gender|sex/.test(h));

  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], sep);
    const moet_id = idxMoet >= 0 ? (cols[idxMoet] || "") : "";
    let sbd = idxSbd >= 0 ? (cols[idxSbd] || "") : "";
    if (!sbd && moet_id) sbd = moet_id;
    if (!sbd && idxSbd < 0 && idxMoet < 0) sbd = cols[0] || "";

    let full_name = "";
    if (idxFull >= 0) {
      full_name = cols[idxFull] || "";
    } else if (idxHoDem >= 0 || idxTen >= 0) {
      full_name = [idxHoDem >= 0 ? cols[idxHoDem] : "", idxTen >= 0 ? cols[idxTen] : ""].filter(Boolean).join(" ").trim();
    } else {
      full_name = cols[1] || "";
    }

    const class_id = idxCls >= 0 ? (cols[idxCls] || "") : (cols[2] || "");
    const dob = idxDob >= 0 ? (cols[idxDob] || "") : "";
    const gender = idxGen >= 0 ? (cols[idxGen] || "") : "";
    if (sbd && full_name) {
      out.push({ sbd, moet_id, full_name, class_id, dob, gender });
    }
  }
  return out;
}

export function exportGradesByProfileCsv({
  rows = [],
  profile = "vnedu",
  examTitle = "KiemTra",
  columnType = "GK1",
  decimal = "dot",
  customColumns = null
}) {
  const esc = v => sanitizeCsvCell(v);
  const p = INTEROP_PROFILES[profile] ? profile : "vnedu";
  const fmt = v => formatScoreDecimal(v, decimal);

  if (p === "csdl_bo_gddt") {
    const header = ["STT", "Mã định danh Bộ GD&ĐT", "SBD", "Họ và tên", "Ngày sinh", "Lớp", `Điểm ${columnType}`, "Trạng thái", "Kỳ kiểm tra"];
    const lines = [header.map(esc).join(",")];
    rows.forEach((r, i) => {
      lines.push([
        i + 1,
        r.moet_id || r.student_sbd || "",
        r.student_sbd || r.sbd || "",
        r.full_name || r.student_sbd || "",
        r.dob || "",
        r.class_id || "",
        fmt(r.total_score ?? r.score),
        r.grading_state || r.status || "",
        examTitle
      ].map(esc).join(","));
    });
    return "\uFEFF" + lines.join("\r\n");
  }

  if (p === "smas") {
    const header = ["STT", "Mã học sinh", "Họ đệm", "Tên", "Lớp", `Điểm ${columnType}`, "Trạng thái", "Kỳ kiểm tra"];
    const lines = [header.map(esc).join(",")];
    rows.forEach((r, i) => {
      const sp = splitVietnameseName(r.full_name || r.student_sbd || "");
      lines.push([
        i + 1,
        r.moet_id || r.student_sbd || "",
        sp.last_name,
        sp.first_name,
        r.class_id || "",
        fmt(r.total_score ?? r.score),
        r.grading_state || r.status || "",
        examTitle
      ].map(esc).join(","));
    });
    return "\uFEFF" + lines.join("\r\n");
  }

  if (p === "k12online") {
    const header = ["STT", "Mã học sinh", "Họ và tên", "Lớp", `Điểm ${columnType}`, "Ghi chú"];
    const lines = [header.map(esc).join(",")];
    rows.forEach((r, i) => {
      lines.push([
        i + 1,
        r.moet_id || r.student_sbd || "",
        r.full_name || r.student_sbd || "",
        r.class_id || "",
        fmt(r.total_score ?? r.score),
        `${r.grading_state || r.status || ""} (${examTitle})`
      ].map(esc).join(","));
    });
    return "\uFEFF" + lines.join("\r\n");
  }

  if (p === "custom") {
    const cols = Array.isArray(customColumns) && customColumns.length
      ? customColumns
      : ["stt", "moet_id", "sbd", "full_name", "dob", "class_id", "score", "status"];
    const labelMap = {
      stt: "STT", moet_id: "Mã định danh", sbd: "SBD", full_name: "Họ và tên",
      last_name: "Họ đệm", first_name: "Tên", dob: "Ngày sinh", gender: "Giới tính",
      class_id: "Lớp", score: `Điểm ${columnType}`, status: "Trạng thái", exam_title: "Kỳ kiểm tra"
    };
    const lines = [cols.map(c => esc(labelMap[c] || c)).join(",")];
    rows.forEach((r, i) => {
      const sp = splitVietnameseName(r.full_name || r.student_sbd || "");
      const valMap = {
        stt: i + 1,
        moet_id: r.moet_id || r.student_sbd || "",
        sbd: r.student_sbd || r.sbd || "",
        full_name: r.full_name || r.student_sbd || "",
        last_name: sp.last_name,
        first_name: sp.first_name,
        dob: r.dob || "",
        gender: r.gender || "",
        class_id: r.class_id || "",
        score: fmt(r.total_score ?? r.score),
        status: r.grading_state || r.status || "",
        exam_title: examTitle
      };
      lines.push(cols.map(c => esc(valMap[c] ?? "")).join(","));
    });
    return "\uFEFF" + lines.join("\r\n");
  }

  const header = ["STT", "Mã học sinh / SBD", "Họ và tên", "Lớp", `Điểm ${columnType}`, "Trạng thái", "Kỳ kiểm tra"];
  const lines = [header.map(esc).join(",")];
  rows.forEach((r, i) => {
    lines.push([
      i + 1,
      r.student_sbd || r.sbd || "",
      r.full_name || r.student_sbd || "",
      r.class_id || "",
      decimal === "comma" ? fmt(r.total_score ?? r.score) : (r.total_score ?? r.score ?? ""),
      r.grading_state || r.status || "",
      examTitle
    ].map(esc).join(","));
  });
  return "\uFEFF" + lines.join("\r\n");
}

export function exportGradesVnEduCsv(opts) {
  return exportGradesByProfileCsv({ ...opts, profile: (opts && opts.profile) || "vnedu" });
}