import { db, ref, get, set, push } from "./firebase-core.js";

export const ROLES = {
  sys_admin:        { label: "Quản trị hệ thống",     short: "QTHT", color: "#7c3aed" },
  exam_board:       { label: "Hội đồng thi / BGH",    short: "HĐT",  color: "#1d4ed8" },
  dept_head:        { label: "Tổ trưởng chuyên môn",  short: "TTCM", color: "#0f766e" },
  subject_teacher:  { label: "Giáo viên bộ môn",      short: "GVBM", color: "#0369a1" },
  homeroom_teacher: { label: "Giáo viên chủ nhiệm",   short: "GVCN", color: "#b45309" },
  proctor:          { label: "Giám thị phòng thi",    short: "GT",   color: "#be123c" }
};

export const MODULES = [
  {
    id: "quantri",
    title: "Quản trị Hệ thống & Phân quyền",
    desc: "Khối/Lớp, Danh mục môn đơn & môn tích hợp (KHTN, LS&ĐL), cấp tài khoản 7 vai trò, nhật ký kiểm toán.",
    href: "./quantri.html",
    icon: "⚙️",
    ready: true,
    roles: ["sys_admin", "exam_board"]
  },
  {
    id: "nganhang",
    title: "Ngân hàng Câu hỏi & Ghép đề Tích hợp",
    desc: "Nhập Word chuẩn bảng biểu, duyệt câu hỏi theo phân môn, sinh đề theo ma trận và niêm phong Két sắt.",
    href: "./nganhang.html",
    icon: "📚",
    ready: true,
    phase: "Pha B",
    roles: ["sys_admin", "exam_board", "dept_head", "subject_teacher"]
  },
  {
    id: "hoidong",
    title: "Hội đồng Thi (Đa môn • Phân phòng • Chấm chính thức)",
    desc: "Phân phòng cố định 1 lần dùng nhiều môn, phân công Giám thị, phát đề không đáp án, chốt điểm chính thức.",
    href: "./hoidong.html",
    icon: "🏛️",
    ready: true,
    phase: "Pha C",
    roles: ["sys_admin", "exam_board"]
  },
  {
    id: "giamthi",
    title: "Trạm Giám Thị Phòng Thi (Mù đề 100%)",
    desc: "Siêu nhẹ, không tải đề/đáp án; hiện đủ HS vắng & đã vào, chiếu QR, khóa/mở, đổi máy, nhập QR Offline.",
    href: "./giamthi.html",
    icon: "🛡️",
    ready: true,
    phase: "Pha C",
    roles: ["sys_admin", "exam_board", "proctor"]
  },
  {
    id: "kiemtranhanh",
    title: "Kiểm tra nhanh 1 lớp (GVBM / GVCN độc lập)",
    desc: "Mở bài kiểm tra 15p / 1 tiết / khảo sát 1 lớp trong 1 màn hình, mã phòng ngắn; kết quả khóa kín chỉ chảy về đúng người tổ chức.",
    href: "./kiemtranhanh.html",
    icon: "⚡",
    ready: true,
    phase: "v4.5",
    roles: ["sys_admin", "exam_board", "dept_head", "subject_teacher", "homeroom_teacher"]
  },  {
    id: "baocao",
    title: "Báo cáo Phân môn (GVBM) & Tổng hợp Lớp (GVCN)",
    desc: "Chẩn đoán lỗ hổng kiến thức theo bài học/mức độ [NB..ST], tách điểm phân môn KHTN/LS&ĐL, bảng điểm đa môn.",
    href: "./baocao.html",
    icon: "📊",
    ready: true,
    phase: "Pha E",
    roles: ["sys_admin", "exam_board", "dept_head", "subject_teacher", "homeroom_teacher"]
  }
];

export const DEFAULT_CURRICULUM = {
  school_name: "Trường TH & THCS (EduShield Lab)",
  academic_year: "2026-2027",
  grades: { "6": "Khối 6", "7": "Khối 7", "8": "Khối 8", "9": "Khối 9" },
  classes: {
    "6A": { grade: "6", name: "6A" },
    "6B": { grade: "6", name: "6B" },
    "7A": { grade: "7", name: "7A" },
    "7B": { grade: "7", name: "7B" },
    "8A": { grade: "8", name: "8A" },
    "8B": { grade: "8", name: "8B" },
    "9A": { grade: "9", name: "9A" },
    "9B": { grade: "9", name: "9B" }
  },
  subjects: {
    TOAN:   { name: "Toán",                type: "single",     tracks: { core: "Toán học" } },
    TIN:    { name: "Tin học",             type: "single",     tracks: { core: "Tin học" } },
    VAN:    { name: "Ngữ văn",             type: "single",     tracks: { core: "Ngữ văn" } },
    ANH:    { name: "Tiếng Anh",           type: "single",     tracks: { core: "Tiếng Anh" } },
    GDCD:   { name: "Giáo dục công dân",   type: "single",     tracks: { core: "GDCD" } },
    CN:     { name: "Công nghệ",           type: "single",     tracks: { core: "Công nghệ" } },
    KHTN:   { name: "Khoa học tự nhiên",   type: "integrated", tracks: { vat_li: "Vật lí", hoa_hoc: "Hóa học", sinh_hoc: "Sinh học" } },
    LSDL:   { name: "Lịch sử và Địa lí",   type: "integrated", tracks: { lich_su: "Lịch sử", dia_li: "Địa lí" } }
  }
};

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function hasRole(profile, roleKey) {
  return Boolean(profile && !profile.disabled && profile.roles && profile.roles[roleKey] === true);
}

export function hasAnyRole(profile, roleKeys) {
  if (!profile || profile.disabled) return false;
  return roleKeys.some(r => profile.roles && profile.roles[r] === true);
}

export function canAccessModule(profile, mod) {
  return hasAnyRole(profile, mod.roles || []);
}

export function getRoleBadgesHtml(profile) {
  const roles = (profile && profile.roles) || {};
  const keys = Object.keys(ROLES).filter(k => roles[k] === true);
  if (!keys.length) return '<span class="badge badge-muted">Chưa gán vai trò</span>';
  return keys.map(k => {
    const info = ROLES[k];
    return `<span class="badge" style="background:${info.color}">${escapeHtml(info.label)}</span>`;
  }).join(" ");
}

export async function loadUserProfile(uid) {
  const snap = await get(ref(db, `mobile_users/${uid}`));
  return snap.exists() ? { uid, ...snap.val() } : null;
}

export async function isSystemBootstrapped() {
  try {
    const snap = await get(ref(db, "mobile_users"));
    return snap.exists() && Object.keys(snap.val() || {}).length > 0;
  } catch {
    return true;
  }
}

export async function bootstrapRootAdmin(user, fullName) {
  const payload = {
    email: user.email || "",
    name: (fullName || user.email || "Quản trị gốc").trim(),
    disabled: false,
    roles: { sys_admin: true, exam_board: true },
    scopes: { subjects: {}, sub_subjects: {}, classes: {} },
    created_at: Date.now()
  };
  await set(ref(db, `mobile_users/${user.uid}`), payload);
  await writeAuditLog(user, "BOOTSTRAP_ROOT_ADMIN", `Khởi tạo Quản trị gốc cho ${user.email}`);
  return { uid: user.uid, ...payload };
}

export async function writeAuditLog(user, action, detail) {
  try {
    await push(ref(db, "mobile_audit_logs"), {
      uid: user?.uid || "",
      email: user?.email || "",
      action,
      detail: String(detail || ""),
      ts: Date.now()
    });
  } catch (e) {
    console.warn("Audit log skip:", e?.message || e);
  }
}

// === [3 CHAN CAM MO RONG v4.5: 5 CAP TO CHUC + MA TRAN LOP x MON + KHOA OWNER_ONLY] ===
export const ORG_SCOPES = {
  subject_teacher:  { code: "subject_teacher",  label: "Giáo viên Bộ môn",     level: 1 },
  homeroom_teacher: { code: "homeroom_teacher", label: "Giáo viên Chủ nhiệm",  level: 2 },
  school:           { code: "school",           label: "Nhà trường",            level: 3 },
  ward:             { code: "ward",             label: "Cấp Xã / Phường",       level: 4 },
  dept:             { code: "dept",             label: "Cấp Sở GD&ĐT",          level: 5 }
};

export function getTeachingMap(profile) {
  const map = {};
  const ta = (profile && profile.scopes && profile.scopes.teaching_assignments) || null;
  if (ta && typeof ta === "object" && Object.keys(ta).length > 0) {
    for (const [cls, subObj] of Object.entries(ta)) {
      const cKey = String(cls).trim().toUpperCase();
      if (!cKey || !subObj || typeof subObj !== "object") continue;
      map[cKey] = {};
      for (const [sub, val] of Object.entries(subObj)) {
        if (!val) continue;
        map[cKey][String(sub).trim().toUpperCase()] = Array.isArray(val) ? val : (val === true ? ["core"] : Object.keys(val).filter(k => val[k]));
      }
    }
    return map;
  }
  const clsObj = (profile && profile.scopes && profile.scopes.classes) || {};
  const subObj = (profile && profile.scopes && profile.scopes.subjects) || {};
  const trkObj = (profile && profile.scopes && profile.scopes.sub_subjects) || {};
  const clsList = Object.keys(clsObj).filter(k => clsObj[k]);
  const subList = Object.keys(subObj).filter(k => subObj[k]);
  const trkList = Object.keys(trkObj).filter(k => trkObj[k]);
  clsList.forEach(c => {
    const cKey = String(c).trim().toUpperCase();
    map[cKey] = {};
    subList.forEach(s => {
      map[cKey][String(s).trim().toUpperCase()] = trkList.length ? trkList : ["core"];
    });
  });
  return map;
}

export function canTeachClassSubject(profile, className, subjectCode, trackKey = "ALL") {
  const roles = (profile && profile.roles) || {};
  if (roles.sys_admin || roles.exam_board) return true;
  const cKey = String(className || "").trim().toUpperCase();
  const sKey = String(subjectCode || "").trim().toUpperCase();
  const tMap = getTeachingMap(profile);
  const clsKeys = Object.keys(tMap);
  if (!clsKeys.length) {
    const subs = (profile && profile.scopes && profile.scopes.subjects) || {};
    return Boolean(subs[sKey]);
  }
  if (!tMap[cKey] || !tMap[cKey][sKey]) return false;
  if (!trackKey || trackKey === "ALL" || trackKey === "core") return true;
  return tMap[cKey][sKey].includes(trackKey) || tMap[cKey][sKey].includes("core");
}

export function canViewByOwnership(profile, uid, meta) {
  if (!meta) return false;
  const vis = meta.visibility || "school_internal";
  const scope = meta.organizer_scope || "school";
  if (vis === "owner_only" || scope === "subject_teacher" || scope === "homeroom_teacher") {
    return Boolean(uid && meta.owner_uid && meta.owner_uid === uid);
  }
  const roles = (profile && profile.roles) || {};
  if (scope === "school") return Boolean(roles.sys_admin || roles.exam_board || meta.published_internal === true);
  if (scope === "ward")   return Boolean(roles.ward_admin || (uid && meta.owner_uid === uid));
  if (scope === "dept")   return Boolean(roles.dept_admin || (uid && meta.owner_uid === uid));
  return Boolean(uid && meta.owner_uid === uid);
}