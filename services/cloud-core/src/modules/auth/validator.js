// EduShield v9.0 — Auth Module Validator (Single-Door Login, Role-to-Portal, 2-Layer Password Reset)
import crypto from "node:crypto";

export const PORTAL_DEFINITIONS = Object.freeze([
  { id: "superadmin",   href: "./superadmin.html",   label: "Quan tri He thong Da truong", roles: ["super_admin"], featureKey: null },
  { id: "quantri",      href: "./quantri.html",      label: "Quan tri Truong & Nhan su",   roles: ["sys_admin", "school_admin", "exam_board"], featureKey: null },
  { id: "nganhang",     href: "./nganhang.html",     label: "Ngan hang Cau hoi 3 tang",    roles: ["sys_admin", "school_admin", "exam_board", "dept_head", "subject_teacher"], featureKey: "QBANK_3TIER" },
  { id: "kiemtranhanh", href: "./kiemtranhanh.html", label: "Tao de & Kiem tra nhanh",     roles: ["sys_admin", "school_admin", "exam_board", "dept_head", "subject_teacher", "homeroom_teacher"], featureKey: "MATRIX_BUILDER" },
  { id: "trungtam",     href: "./trungtam-v7.html",  label: "Trung tam Hoi dong thi",      roles: ["sys_admin", "school_admin", "exam_board", "homeroom_teacher", "examiner"], featureKey: "EXAM_FORMAL_COUNCIL" },
  { id: "giamthi",      href: "./giamthi.html",      label: "Tram Giam thi mu de",         roles: ["sys_admin", "school_admin", "exam_board", "proctor"], featureKey: "EXAM_ONLINE_CLIENT" },
  { id: "baocao",       href: "./baocao.html",       label: "Bao cao 3 chieu & Phuc khao", roles: ["sys_admin", "school_admin", "exam_board", "dept_head", "homeroom_teacher", "subject_teacher"], featureKey: null }
]);

export function normalizeEmail(v) {
  return String(v || "").trim().toLowerCase();
}

export function normalizeUsername(v) {
  return String(v || "").trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "");
}

export function validatePasswordStrength(pwd) {
  const s = String(pwd || "");
  if (s.length < 8 || s.length > 128) throw new Error("PASSWORD_TOO_SHORT_MIN_8");
  if (!/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) throw new Error("PASSWORD_MUST_INCLUDE_LETTER_AND_DIGIT");
  return s;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 32).toString("hex");
  return "scrypt$" + salt + "$" + derived;
}

export function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const derived = crypto.scryptSync(String(password || ""), parts[1], 32);
  const expected = Buffer.from(parts[2], "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashResetCode(code, pepper) {
  return crypto.createHmac("sha256", String(pepper || "edushield-reset")).update(String(code || "").trim().toUpperCase()).digest("hex");
}

export function generateNumericOtp(digits = 6) {
  let out = "";
  for (let i = 0; i < digits; i++) out += String(crypto.randomInt(0, 10));
  return out;
}

export function generateOneTimeAdminCode(len = 8) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

export function buildScopesFromRoles(rolesObj, extraScopes = []) {
  const roles = rolesObj && typeof rolesObj === "object" ? rolesObj : {};
  const out = new Set();
  if (roles.super_admin === true) out.add("super_admin");
  if (roles.sys_admin === true || roles.school_admin === true) out.add("school_admin");
  if (roles.exam_board === true) out.add("exam_board");
  if (roles.dept_head === true) out.add("dept_lead");
  if (roles.cohort_lead === true) out.add("cohort_lead");
  if (roles.homeroom_teacher === true) out.add("homeroom");
  if (roles.proctor === true) out.add("proctor");
  if (roles.subject_teacher === true || roles.examiner === true) out.add("examiner");
  for (const s of (Array.isArray(extraScopes) ? extraScopes : [])) {
    const clean = String(s || "").trim();
    if (clean) out.add(clean);
  }
  return [...out];
}

export function computeAllowedPortals(rolesObj, scopesArr, effectiveFeatures = []) {
  const roles = rolesObj && typeof rolesObj === "object" ? rolesObj : {};
  const scopes = new Set(Array.isArray(scopesArr) ? scopesArr : []);
  const activeRoles = new Set(Object.entries(roles).filter(([, v]) => v === true).map(([k]) => k));
  if (scopes.has("super_admin")) activeRoles.add("super_admin");
  if (scopes.has("school_admin")) { activeRoles.add("school_admin"); activeRoles.add("sys_admin"); }
  if (scopes.has("exam_board")) activeRoles.add("exam_board");
  if (scopes.has("dept_lead")) activeRoles.add("dept_head");
  if (scopes.has("homeroom")) activeRoles.add("homeroom_teacher");
  if (scopes.has("proctor")) activeRoles.add("proctor");
  if (scopes.has("examiner")) { activeRoles.add("examiner"); activeRoles.add("subject_teacher"); }

  const featSet = new Set(Array.isArray(effectiveFeatures) ? effectiveFeatures : []);
  return PORTAL_DEFINITIONS.filter(def => {
    const hasRole = def.roles.some(r => activeRoles.has(r));
    if (!hasRole) return false;
    if (def.featureKey && !activeRoles.has("super_admin") && !featSet.has(def.featureKey)) return false;
    return true;
  });
}

export function validateUpsertAccountInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const email = normalizeEmail(b.email);
  const username = normalizeUsername(b.username || email);
  if (!email || !email.includes("@")) throw new Error("INVALID_EMAIL");
  if (username.length < 3 || username.length > 96) throw new Error("INVALID_USERNAME");
  const display_name = String(b.display_name || username).trim().slice(0, 120);
  const roles_json = b.roles && typeof b.roles === "object" ? b.roles : (b.roles_json && typeof b.roles_json === "object" ? b.roles_json : {});
  const isSuper = roles_json.super_admin === true;
  const school_id = b.school_id ? String(b.school_id).trim() : null;
  if (!isSuper && !school_id) throw new Error("SCHOOL_ID_REQUIRED");
  const scopes_json = buildScopesFromRoles(roles_json, b.scopes || b.scopes_json || []);
  const password = b.password !== undefined ? validatePasswordStrength(b.password) : null;
  const campus_id = String(b.campus_id || "CS1").trim().toUpperCase() || "CS1";
  return {
    uid: b.uid ? String(b.uid).trim() : "u_" + crypto.randomUUID().slice(0, 12),
    school_id: isSuper ? null : school_id,
    email, username, display_name, roles_json, scopes_json, campus_id,
    password,
    must_change_password: Boolean(b.must_change_password),
    status: ["active", "locked", "disabled"].includes(b.status) ? b.status : "active"
  };
}
