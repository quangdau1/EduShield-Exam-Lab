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
    id: "baocao",
    title: "Báo cáo Phân môn (GVBM) & Tổng hợp Lớp (GVCN)",
    desc: "Chẩn đoán lỗ hổng kiến thức theo bài học/mức độ [NB..ST], tách điểm phân môn KHTN/LS&ĐL, bảng điểm đa môn.",
    href: "./baocao.html",
    icon: "📊",
    ready: false,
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