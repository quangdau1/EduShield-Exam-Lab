/**
 * EduShield Assessment Suite - Doc/Xuat Excel (.xlsx, .xls) & CSV sieu ben (v4.3)
 * - Lop 1: SheetJS (jsdelivr)
 * - Lop 2 (du phong 100%): Tu giai nen .xlsx bang JSZip (ho tro sharedStrings + ngay thang Excel)
 * - GV: Khong bat buoc nhap vai tro/mon/phan mon/lop ngay khi tao danh ba goc
 * - HS: Tu nhan dien cot SBD, Ho ten, Ngay sinh, Lop (tu trich lop tu ma NH8B1001 -> 8B)
 */

function stripAccents(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function normalizeSbd(s) {
  return String(s ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}

function isDateLike(val) {
  const s = String(val ?? "").trim();
  return /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}$/.test(s) || /^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}$/.test(s);
}

function inferClassFromSbd(sbd) {
  const m = String(sbd ?? "").toUpperCase().match(/(?:^|[^0-9])([6-9][A-Z])(?=[0-9]|$)/);
  return m ? m[1] : "";
}

function excelSerialToDateStr(serial) {
  const num = Number(serial);
  if (Number.isNaN(num) || num < 1) return String(serial);
  const utcDays = Math.floor(num - 25569);
  const d = new Date(utcDays * 86400 * 1000);
  if (Number.isNaN(d.getTime())) return String(serial);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function colLettersToIndex(refStr) {
  const letters = String(refStr || "").replace(/[^A-Z]/gi, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

async function readXlsxViaJSZip(file) {
  if (!window.JSZip) throw new Error("Thiếu cả SheetJS lẫn JSZip để đọc .xlsx.");
  const buf = await file.arrayBuffer();
  const zip = await window.JSZip.loadAsync(buf);

  // 1. Doc sharedStrings.xml
  const sharedStrings = [];
  const ssFile = zip.file("xl/sharedStrings.xml");
  if (ssFile) {
    const ssDoc = new DOMParser().parseFromString(await ssFile.async("string"), "application/xml");
    const sis = ssDoc.getElementsByTagNameNS("*", "si");
    for (const si of sis) {
      let txt = "";
      const ts = si.getElementsByTagNameNS("*", "t");
      for (const t of ts) txt += t.textContent || "";
      sharedStrings.push(txt);
    }
  }

  // 2. Doc styles.xml de nhan biet o dang Ngay thang
  const dateStyleIndexes = new Set();
  const stFile = zip.file("xl/styles.xml");
  if (stFile) {
    const stDoc = new DOMParser().parseFromString(await stFile.async("string"), "application/xml");
    const customDateFmtIds = new Set();
    for (const nf of stDoc.getElementsByTagNameNS("*", "numFmt")) {
      const id = parseInt(nf.getAttribute("numFmtId") || "0", 10);
      const code = (nf.getAttribute("formatCode") || "").toLowerCase();
      if (/[dmy]/.test(code) && !/\[h\]/.test(code)) customDateFmtIds.add(id);
    }
    const cellXfs = stDoc.getElementsByTagNameNS("*", "cellXfs")[0];
    if (cellXfs) {
      const xfs = cellXfs.getElementsByTagNameNS("*", "xf");
      for (let i = 0; i < xfs.length; i++) {
        const fid = parseInt(xfs[i].getAttribute("numFmtId") || "0", 10);
        if ((fid >= 14 && fid <= 22) || (fid >= 45 && fid <= 47) || customDateFmtIds.has(fid)) {
          dateStyleIndexes.add(i);
        }
      }
    }
  }

  // 3. Tim sheet dau tien
  let sheetPath = "xl/worksheets/sheet1.xml";
  if (!zip.file(sheetPath)) {
    const anySheet = Object.keys(zip.files).find(p => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p));
    if (anySheet) sheetPath = anySheet;
  }
  const shFile = zip.file(sheetPath);
  if (!shFile) throw new Error("Không tìm thấy trang tính hợp lệ trong tệp .xlsx.");

  const shDoc = new DOMParser().parseFromString(await shFile.async("string"), "application/xml");
  const rowNodes = shDoc.getElementsByTagNameNS("*", "row");
  const rows = [];

  for (const rn of rowNodes) {
    const arr = [];
    const cells = rn.getElementsByTagNameNS("*", "c");
    for (const c of cells) {
      const rAttr = c.getAttribute("r") || "";
      const colIdx = rAttr ? colLettersToIndex(rAttr) : arr.length;
      const tAttr = c.getAttribute("t") || "";
      const sAttr = parseInt(c.getAttribute("s") || "-1", 10);
      let val = "";

      if (tAttr === "s") {
        const vNode = c.getElementsByTagNameNS("*", "v")[0];
        const idx = vNode ? parseInt(vNode.textContent || "-1", 10) : -1;
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
      } else if (tAttr === "inlineStr") {
        for (const tn of c.getElementsByTagNameNS("*", "t")) val += tn.textContent || "";
      } else {
        const vNode = c.getElementsByTagNameNS("*", "v")[0];
        val = vNode ? (vNode.textContent || "") : "";
        if (!tAttr && val && !Number.isNaN(Number(val)) && dateStyleIndexes.has(sAttr)) {
          val = excelSerialToDateStr(val);
        }
      }
      arr[colIdx] = String(val ?? "").trim();
    }
    for (let k = 0; k < arr.length; k++) if (arr[k] === undefined) arr[k] = "";
    if (arr.some(x => x !== "")) rows.push(arr);
  }
  return { rows, fileName: file.name, engine: "jszip" };
}

function parseCsvLine(line, sep) {
  const res = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === sep && !inQ) {
      res.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  res.push(cur.trim());
  return res;
}

export function parsePastedMatrix(rawText) {
  const lines = String(rawText ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return lines.map(ln => {
    const sep = ln.includes("\t") ? "\t" : (ln.includes(";") && !ln.includes(",") ? ";" : ",");
    return parseCsvLine(ln, sep);
  });
}

export async function readSpreadsheetFile(file) {
  const name = (file && file.name) || "";
  const ext = name.split(".").pop().toLowerCase();
  if (ext === "csv" || ext === "txt" || ext === "tsv") {
    const text = await file.text();
    return { rows: parsePastedMatrix(text), fileName: name, engine: "csv" };
  }
  if (ext === "xlsx" || ext === "xls") {
    if (window.XLSX) {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: "array", cellDates: false });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error("Tệp Excel không có trang tính (sheet) nào.");
      const ws = wb.Sheets[firstSheet];
      const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
      const cleaned = rows
        .map(r => (Array.isArray(r) ? r.map(c => String(c ?? "").trim()) : []))
        .filter(r => r.some(c => c !== ""));
      return { rows: cleaned, fileName: name, sheetName: firstSheet, engine: "xlsx" };
    }
    if (ext === "xlsx") {
      return await readXlsxViaJSZip(file);
    }
    throw new Error("Tệp định dạng .xls cũ cần thư viện SheetJS. Hãy lưu lại dưới dạng .xlsx hoặc .csv rồi nạp lại.");
  }
  throw new Error(`Định dạng ".${ext}" chưa hỗ trợ. Hãy chọn tệp Excel (.xlsx, .xls) hoặc .csv.`);
}

export function parseStudentRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return [];

  let startIdx = 0;
  let colMap = null;

  for (let r = 0; r < Math.min(8, rows.length); r++) {
    const norm = rows[r].map(stripAccents);
    const hasName = norm.some(c => c.includes("ho va ten") || c.includes("ho ten") || c === "ten" || c.includes("thi sinh"));
    const hasSbd  = norm.some(c => c.includes("sbd") || c.includes("so bao danh") || c.includes("ma hs") || c.includes("ma hoc sinh") || c.includes("ma dinh danh"));
    if (hasName || hasSbd) {
      startIdx = r + 1;
      colMap = {
        stt:   norm.findIndex(c => c === "stt" || c === "tt"),
        sbd:   norm.findIndex(c => c.includes("sbd") || c.includes("so bao danh") || c.includes("ma hs") || c.includes("ma hoc sinh") || c.includes("ma dinh danh")),
        hoDem: norm.findIndex(c => c.includes("ho dem") || c === "ho" || c.includes("ho va ten dem")),
        ten:   norm.findIndex(c => c === "ten" || c === "ten hs"),
        name:  norm.findIndex(c => c.includes("ho va ten") || c.includes("ho ten") || c.includes("thi sinh")),
        dob:   norm.findIndex(c => c.includes("ngay sinh") || c === "dob" || c.includes("nam sinh")),
        cls:   norm.findIndex(c => c === "lop" || c.includes("ten lop") || c.includes("lop hoc")),
        note:  norm.findIndex(c => c.includes("ghi chu") || c.includes("mien tru") || c === "note")
      };
      break;
    }
  }

  const out = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.some(c => String(c || "").trim() !== "")) continue;

    let sbd = "", name = "", dob = "", className = "", note = "";

    if (colMap) {
      if (colMap.sbd >= 0) sbd = row[colMap.sbd] || "";
      else if (colMap.stt >= 0) sbd = row[colMap.stt] || "";

      if (colMap.name >= 0) name = row[colMap.name] || "";
      else if (colMap.hoDem >= 0 || colMap.ten >= 0) {
        name = `${colMap.hoDem >= 0 ? (row[colMap.hoDem] || "") : ""} ${colMap.ten >= 0 ? (row[colMap.ten] || "") : ""}`.trim();
      }
      if (colMap.dob >= 0) dob = row[colMap.dob] || "";
      if (colMap.cls >= 0) className = row[colMap.cls] || "";
      if (colMap.note >= 0) note = row[colMap.note] || "";
    } else {
      let c = row.slice();
      if (/^\d{1,3}$/.test(c[0] || "") && c.length >= 3 && /^[A-Za-z0-9_-]{4,}$/.test(c[1] || "") && !/\s/.test(c[1] || "")) {
        c = c.slice(1);
      }
      if (c.length === 1) {
        sbd = String(out.length + 1).padStart(2, "0");
        name = c[0];
      } else {
        sbd = c[0] || String(out.length + 1).padStart(2, "0");
        name = c[1] || "";
        const rest = c.slice(2).filter(Boolean);
        for (const token of rest) {
          if (!dob && isDateLike(token)) {
            dob = token;
          } else if (!className && /^[6-9][A-Za-z]\d?$/.test(token.trim())) {
            className = token.trim().toUpperCase();
          } else if (!className && !isDateLike(token) && token.length <= 8 && !/\s/.test(token)) {
            className = token.trim().toUpperCase();
          } else {
            note = note ? `${note}; ${token}` : token;
          }
        }
      }
    }

    name = String(name || "").trim();
    if (!name) continue;
    sbd = normalizeSbd(sbd) || String(out.length + 1).padStart(2, "0");
    dob = String(dob || "").trim();
    className = String(className || "").trim().toUpperCase();

    if (isDateLike(className)) {
      if (!dob) dob = className;
      className = "";
    }
    if (!className) className = inferClassFromSbd(sbd);

    out.push({ sbd, name, dob, class_name: className, note: String(note || "").trim() });
  }
  return out;
}

const ROLE_ALIASES = {
  sys_admin:        ["sys_admin", "qtht", "quan tri", "quan tri he thong", "admin"],
  exam_board:       ["exam_board", "hdt", "hoi dong", "hoi dong thi", "bgh"],
  dept_head:        ["dept_head", "ttcm", "to truong", "to truong chuyen mon"],
  subject_teacher:  ["subject_teacher", "gvbm", "giao vien bo mon", "gv bo mon"],
  homeroom_teacher: ["homeroom_teacher", "gvcn", "giao vien chu nhiem", "chu nhiem"],
  proctor:          ["proctor", "gt", "giam thi", "giam thi phong thi"]
};

const TRACK_ALIASES = {
  vat_li:   ["vat_li", "vat li", "vat ly", "li", "ly"],
  hoa_hoc:  ["hoa_hoc", "hoa hoc", "hoa"],
  sinh_hoc: ["sinh_hoc", "sinh hoc", "sinh"],
  lich_su:  ["lich_su", "lich su", "su"],
  dia_li:   ["dia_li", "dia li", "dia ly", "dia"]
};

/**
 * Nhap danh ba Giao vien linh hoat:
 * - Chi bat buoc: Ho ten, Email, Mat khau (>=6 ky tu)
 * - Vai tro / Mon / Phan mon / Lop hoan toan TUY CHON (de trong van hop le 100% de phan cong theo tung ky thi)
 */
export function parseStaffRows(rows, subjectsObj = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];
  let startIdx = 0;
  let colMap = null;

  for (let r = 0; r < Math.min(5, rows.length); r++) {
    const norm = rows[r].map(stripAccents);
    if (norm.some(c => c.includes("email")) || norm.some(c => c.includes("ho va ten") || c.includes("ho ten"))) {
      startIdx = r + 1;
      colMap = {
        name:     norm.findIndex(c => c.includes("ho va ten") || c.includes("ho ten") || c === "ten"),
        email:    norm.findIndex(c => c.includes("email")),
        pass:     norm.findIndex(c => c.includes("mat khau") || c.includes("password") || c === "pass"),
        note:     norm.findIndex(c => c.includes("ghi chu") || c.includes("to cm") || c.includes("to chuyen mon") || c === "note"),
        roles:    norm.findIndex(c => c.includes("vai tro") || c.includes("quyen") || c === "role"),
        subjects: norm.findIndex(c => c === "mon" || c.includes("mon hoc") || c.includes("mon day")),
        tracks:   norm.findIndex(c => c.includes("phan mon") || c.includes("mach")),
        classes:  norm.findIndex(c => c.includes("lop"))
      };
      break;
    }
  }

  const subjNameMap = {};
  Object.entries(subjectsObj || {}).forEach(([code, s]) => {
    subjNameMap[stripAccents(code)] = code;
    if (s && s.name) subjNameMap[stripAccents(s.name)] = code;
  });

  const out = [];
  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !row.some(c => String(c || "").trim() !== "")) continue;

    const getVal = (key, fallbackIdx) => {
      if (colMap) {
        const idx = colMap[key];
        return idx >= 0 && idx < row.length ? String(row[idx] || "").trim() : "";
      }
      return fallbackIdx >= 0 && fallbackIdx < row.length ? String(row[fallbackIdx] || "").trim() : "";
    };

    const name = getVal("name", 0);
    const email = getVal("email", 1).toLowerCase();
    const password = getVal("pass", 2);
    const note = getVal("note", 3);
    const rolesRaw = getVal("roles", -1);
    const subjRaw = getVal("subjects", -1);
    const trackRaw = getVal("tracks", -1);
    const classRaw = getVal("classes", -1);

    if (!name && !email) continue;

    const roles = {};
    rolesRaw.split(/[;,|]+/).map(stripAccents).filter(Boolean).forEach(tok => {
      for (const [rKey, aliases] of Object.entries(ROLE_ALIASES)) {
        if (aliases.includes(tok)) roles[rKey] = true;
      }
    });

    const subjects = {};
    subjRaw.split(/[;,|\s]+/).map(x => x.trim()).filter(Boolean).forEach(tok => {
      const norm = stripAccents(tok);
      const code = subjNameMap[norm] || tok.toUpperCase().replace(/[^A-Z0-9_]/g, "");
      if (code) subjects[code] = true;
    });

    const sub_subjects = {};
    trackRaw.split(/[;,|]+/).map(stripAccents).filter(Boolean).forEach(tok => {
      let mapped = "";
      for (const [tk, aliases] of Object.entries(TRACK_ALIASES)) {
        if (aliases.includes(tok)) { mapped = tk; break; }
      }
      sub_subjects[mapped || tok.replace(/\s+/g, "_")] = true;
    });

    const classes = {};
    classRaw.split(/[;,|\s]+/).map(x => x.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "")).filter(Boolean).forEach(c => {
      classes[c] = true;
    });

    const errors = [];
    if (!name) errors.push("Thiếu Họ tên");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("Email không hợp lệ");
    if (password.length < 6) errors.push("Mật khẩu < 6 ký tự");

    out.push({
      rowNum: i + 1,
      name, email, password, note, roles,
      scopes: { subjects, sub_subjects, classes },
      errors
    });
  }
  return out;
}

function downloadWorkbook(aoa, sheetName, fileBase) {
  if (window.XLSX) {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName);
    window.XLSX.writeFile(wb, `${fileBase}.xlsx`);
    return;
  }
  const csv = aoa.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }));
  a.download = `${fileBase}.csv`;
  a.click();
}

export function downloadStudentTemplate() {
  downloadWorkbook([
    ["SBD", "Họ và tên", "Ngày sinh", "Lớp", "Ghi chú"],
    ["NH8B1001", "Bạch Trần Bảo An", "08/12/2013", "8B", ""],
    ["NH8B1002", "Bùi Quang Anh", "27/04/2013", "8B", ""],
    ["LL8C12001", "Phạm Quang Minh Triết", "10/01/2013", "8C", "Miễn trừ TN"]
  ], "ThiSinh", "Mau_DanhSach_ThiSinh_EduShield");
}

export function downloadStaffTemplate() {
  downloadWorkbook([
    ["Họ và tên", "Email", "Mật khẩu", "Tổ CM / Ghi chú (tùy chọn)"],
    ["Nguyễn Văn Hùng", "hung.toan@truong.edu.vn", "ES@123456", "Tổ Toán - Tin"],
    ["Trần Thị Mai", "mai.khtn@truong.edu.vn", "ES@123456", "Tổ KHTN"],
    ["Lê Minh Tuấn", "tuan.xh@truong.edu.vn", "ES@123456", "Tổ KHXH"]
  ], "GiaoVien", "Mau_DanhBa_GiaoVien_EduShield");
}