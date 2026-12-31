// EduShield v7.3 — Zero-Dependency Firebase ID Token (RS256) Verifier & RBAC Scope Mapper
import crypto from "node:crypto";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

function b64UrlDec(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

/**
 * Anh xa chinh xac ho so mobile_users/${uid} (portal/shared/rbac.js) -> Cloud Core ABAC scopes
 */

function normCode(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

function inferGradeFromClass(className) {
  const m = String(className || "").trim().match(/^(\d{1,2})/);
  return m ? m[1] : "";
}

function buildGroupKeys(subjectCode, tracksVal) {
  const sub = normCode(subjectCode);
  if (!sub) return [];
  if (Array.isArray(tracksVal)) {
    const clean = tracksVal.map(normCode).filter(t => t && t !== "CORE" && t !== "ALL");
    if (clean.length) return clean.map(t => `${sub}:${t}`);
    return [sub];
  }
  if (tracksVal && typeof tracksVal === "object") {
    const clean = Object.entries(tracksVal).filter(([, v]) => Boolean(v)).map(([k]) => normCode(k)).filter(t => t && t !== "CORE" && t !== "ALL");
    if (clean.length) return clean.map(t => `${sub}:${t}`);
    return [sub];
  }
  if (typeof tracksVal === "string") {
    const t = normCode(tracksVal);
    if (t && t !== "CORE" && t !== "ALL" && t !== "TRUE") return [`${sub}:${t}`];
  }
  return [sub];
}

/**
 * Trich danh sach Nhom mon / Phan mon doc lap (khoa Tang 2: khong xem cheo mon/phan mon)
 * VD: ["TOAN", "TIN"] hoac ["KHTN:VATLI"]
 */
export function extractSubjectGroups(profile) {
  if (!profile || typeof profile !== "object") return [];
  const sc = profile.scopes || {};
  const groups = new Set();

  // 1) Uu tien phan cong Lop x Mon chi tiet (chinh xac ca phan mon tich hop)
  if (sc.teaching_assignments && typeof sc.teaching_assignments === "object") {
    for (const subObj of Object.values(sc.teaching_assignments)) {
      if (!subObj || typeof subObj !== "object") continue;
      for (const [sub, val] of Object.entries(subObj)) {
        if (!val) continue;
        for (const gk of buildGroupKeys(sub, val)) groups.add(gk);
      }
    }
  }

  // 2) Ket hop scopes.sub_subjects (phan mon) & scopes.subjects (mon don)
  const rawTracks = (sc.sub_subjects && typeof sc.sub_subjects === "object")
    ? Object.entries(sc.sub_subjects).filter(([, v]) => Boolean(v)).map(([k]) => normCode(k)).filter(Boolean)
    : [];
  const trackToParent = {
    VATLI: "KHTN", VAT_LI: "KHTN", HOAHOC: "KHTN", HOA_HOC: "KHTN", SINHHOC: "KHTN", SINH_HOC: "KHTN",
    LICHSU: "LSDL", LICH_SU: "LSDL", DIALI: "LSDL", DIA_LI: "LSDL"
  };
  const integratedHasTrack = new Set();
  for (const tk of rawTracks) {
    const parent = trackToParent[tk];
    if (parent) {
      groups.add(`${parent}:${tk}`);
      integratedHasTrack.add(parent);
    } else {
      groups.add(tk);
    }
  }

  if (sc.subjects && typeof sc.subjects === "object") {
    for (const [subRaw, v] of Object.entries(sc.subjects)) {
      if (!v) continue;
      const sub = normCode(subRaw);
      if (!sub) continue;
      // Neu da khai bao phan mon chi tiet (VD KHTN:VATLI) thi KHONG mo rong thanh KHTN chung
      const alreadyTracked = integratedHasTrack.has(sub) || [...groups].some(g => g.startsWith(sub + ":"));
      if (!alreadyTracked) groups.add(sub);
    }
  }
  return [...groups].sort();
}

/**
 * Trich danh sach cap (Mon/Phan mon, Khoi) duoc phan cong giang day (khoa Tang 3)
 * VD: ["TOAN:6", "TOAN:8", "TIN:8"] hoac ["KHTN:VATLI:8"]
 */
export function extractTeachingScopes(profile) {
  if (!profile || typeof profile !== "object") return [];
  const sc = profile.scopes || {};
  const pairs = new Set();

  // 1) Nguon chinh xac nhat: teaching_assignments { "8A": { "TOAN": ["core"], "KHTN": ["vatli"] } }
  if (sc.teaching_assignments && typeof sc.teaching_assignments === "object") {
    for (const [cls, subObj] of Object.entries(sc.teaching_assignments)) {
      const grade = inferGradeFromClass(cls);
      if (!grade || !subObj || typeof subObj !== "object") continue;
      for (const [sub, val] of Object.entries(subObj)) {
        if (!val) continue;
        for (const gk of buildGroupKeys(sub, val)) {
          pairs.add(`${gk}:${grade}`);
        }
      }
    }
  }

  // 2) Ho tro khai bao truc tiep scopes.teaching_grades { "TOAN": ["6", "8"] }
  if (sc.teaching_grades && typeof sc.teaching_grades === "object") {
    for (const [gkRaw, gList] of Object.entries(sc.teaching_grades)) {
      const gk = String(gkRaw || "").trim().toUpperCase().replace(/[^A-Z0-9_:]/g, "");
      if (!gk) continue;
      const arr = Array.isArray(gList) ? gList : (typeof gList === "object" && gList ? Object.keys(gList).filter(k => gList[k]) : []);
      for (const g of arr) {
        const gn = String(g || "").trim().replace(/[^0-9]/g, "");
        if (gn) pairs.add(`${gk}:${gn}`);
      }
    }
  }

  // 3) Fallback khi truong chua nhap teaching_assignments: ghep subject_groups x khoi tu scopes.classes
  if (pairs.size === 0 && sc.classes && typeof sc.classes === "object") {
    const grades = new Set();
    for (const [cls, v] of Object.entries(sc.classes)) {
      if (!v) continue;
      const g = inferGradeFromClass(cls);
      if (g) grades.add(g);
    }
    const groups = extractSubjectGroups(profile);
    for (const gk of groups) {
      for (const g of grades) pairs.add(`${gk}:${g}`);
    }
  }

  return [...pairs].sort();
}

export function mapFirebaseProfileToCloudScopes(profile) {
  if (!profile || typeof profile !== "object") return [];
  const roles = profile.roles || {};
  const sc = profile.scopes || {};
  const out = [];
  const pushUnique = (item) => {
    const key = typeof item === "string" ? item : `${item.type}:${item.target || ""}`;
    if (!out.some(x => (typeof x === "string" ? x : `${x.type}:${x.target || ""}`) === key)) {
      out.push(item);
    }
  };

  if (roles.super_admin === true) pushUnique("super_admin");
  if (roles.sys_admin === true) pushUnique("school_admin");
  if (roles.exam_board === true) pushUnique("exam_board");
  if (roles.proctor === true) pushUnique("proctor");

  // Tong hop danh sach mon giang day tu ca scopes.subjects va scopes.teaching_assignments
  const subSet = new Set();
  if (sc.subjects && typeof sc.subjects === "object") {
    for (const [k, v] of Object.entries(sc.subjects)) {
      if (v) subSet.add(String(k).trim().toUpperCase());
    }
  }
  if (sc.teaching_assignments && typeof sc.teaching_assignments === "object") {
    for (const [cls, subObj] of Object.entries(sc.teaching_assignments)) {
      if (!subObj || typeof subObj !== "object") continue;
      for (const [sub, val] of Object.entries(subObj)) {
        if (val) subSet.add(String(sub).trim().toUpperCase());
      }
      if (roles.subject_teacher === true) {
        pushUnique({ type: "teaching_class", target: String(cls).trim().toUpperCase() });
      }
    }
  }

  if (roles.dept_head === true) {
    pushUnique("dept_lead");
    pushUnique("examiner");
    for (const sub of subSet) pushUnique({ type: "dept", target: sub });
  }
  if (roles.subject_teacher === true) {
    pushUnique("examiner");
    for (const sub of subSet) pushUnique({ type: "subject", target: sub });
  }
  if (roles.homeroom_teacher === true) {
    pushUnique("homeroom");
    if (sc.classes && typeof sc.classes === "object") {
      for (const [cls, v] of Object.entries(sc.classes)) {
        if (v) pushUnique({ type: "homeroom_class", target: String(cls).trim().toUpperCase() });
      }
    }
  }
  const subjectGroups = extractSubjectGroups(profile);
  const teachingScopes = extractTeachingScopes(profile);
  for (const sg of subjectGroups) pushUnique({ type: "subject_group", target: sg });
  for (const ts of teachingScopes) pushUnique({ type: "teaching_scope", target: ts });
  return out;
}

export class FirebaseAuthBridge {
  constructor({
    projectId = process.env.FIREBASE_PROJECT_ID || "edushield-lab",
    rtdbUrl = process.env.FIREBASE_RTDB_URL || "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
    defaultSchoolId = process.env.DEFAULT_SCHOOL_ID || "edushield-lab-default",
    defaultAcademicYear = process.env.DEFAULT_ACADEMIC_YEAR || "2026-2027",
    certProvider = null,
    profileLoader = null,
    fetchFn = globalThis.fetch
  } = {}) {
    this.projectId = projectId;
    this.rtdbUrl = String(rtdbUrl || "").replace(/\/+$/, "");
    this.defaultSchoolId = defaultSchoolId;
    this.defaultAcademicYear = defaultAcademicYear;
    this.certProvider = certProvider;
    this.profileLoader = profileLoader;
    this.fetchFn = fetchFn;
    this._cachedCerts = null;
    this._certsExpireAt = 0;
  }

  async getPublicKeys() {
    if (typeof this.certProvider === "function") {
      return await this.certProvider();
    }
    if (this._cachedCerts && Date.now() < this._certsExpireAt) {
      return this._cachedCerts;
    }
    const resp = await this.fetchFn(GOOGLE_CERTS_URL);
    if (!resp.ok) throw Object.assign(new Error("Failed to fetch Firebase public certs"), { status: 503 });
    const certs = await resp.json();
    const cc = String(resp.headers.get("cache-control") || "");
    const m = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = m ? Number(m[1]) : 3600;
    this._cachedCerts = certs;
    this._certsExpireAt = Date.now() + Math.max(60, maxAgeSec - 30) * 1000;
    return certs;
  }

  async verifyFirebaseIdToken(idToken) {
    if (!idToken || typeof idToken !== "string") {
      throw Object.assign(new Error("MISSING_FIREBASE_TOKEN"), { status: 401 });
    }
    const parts = idToken.split(".");
    if (parts.length !== 3) {
      throw Object.assign(new Error("MALFORMED_FIREBASE_TOKEN"), { status: 401 });
    }
    let header, claims;
    try {
      header = JSON.parse(b64UrlDec(parts[0]).toString("utf8"));
      claims = JSON.parse(b64UrlDec(parts[1]).toString("utf8"));
    } catch {
      throw Object.assign(new Error("INVALID_TOKEN_JSON"), { status: 401 });
    }

    if (header.alg !== "RS256" || !header.kid) {
      throw Object.assign(new Error("UNSUPPORTED_ALG_OR_MISSING_KID"), { status: 401 });
    }
    const expectedIss = `https://securetoken.google.com/${this.projectId}`;
    const now = Math.floor(Date.now() / 1000);
    if (claims.aud !== this.projectId) {
      throw Object.assign(new Error("INVALID_FIREBASE_AUD"), { status: 401 });
    }
    if (claims.iss !== expectedIss) {
      throw Object.assign(new Error("INVALID_FIREBASE_ISS"), { status: 401 });
    }
    if (!claims.sub || typeof claims.sub !== "string") {
      throw Object.assign(new Error("MISSING_FIREBASE_SUB"), { status: 401 });
    }
    if (!claims.exp || claims.exp <= now) {
      throw Object.assign(new Error("FIREBASE_TOKEN_EXPIRED"), { status: 401 });
    }
    if (claims.iat && claims.iat > now + 300) {
      throw Object.assign(new Error("FIREBASE_TOKEN_FUTURE_IAT"), { status: 401 });
    }

    const certs = await this.getPublicKeys();
    const pubKey = certs && certs[header.kid];
    if (!pubKey) {
      throw Object.assign(new Error("UNKNOWN_FIREBASE_KID"), { status: 401 });
    }

    const sigOk = crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
      pubKey,
      b64UrlDec(parts[2])
    );
    if (!sigOk) {
      throw Object.assign(new Error("INVALID_FIREBASE_SIGNATURE"), { status: 401 });
    }
    return { uid: claims.sub, email: claims.email || "", claims };
  }

  async loadProfile(uid, idToken) {
    if (typeof this.profileLoader === "function") {
      return await this.profileLoader(uid, idToken);
    }
    const url = `${this.rtdbUrl}/mobile_users/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(idToken)}`;
    const resp = await this.fetchFn(url);
    if (!resp.ok) throw Object.assign(new Error("FIREBASE_PROFILE_LOAD_FAILED"), { status: 502 });
    const data = await resp.json();
    return data ? { uid, ...data } : null;
  }

  async exchangeToCloudClaims(idToken) {
    const verified = await this.verifyFirebaseIdToken(idToken);
    const profile = await this.loadProfile(verified.uid, idToken);
    if (!profile) {
      throw Object.assign(new Error("USER_PROFILE_NOT_FOUND"), { status: 403 });
    }
    if (profile.disabled === true) {
      throw Object.assign(new Error("ACCOUNT_DISABLED"), { status: 403 });
    }
    let isRtdbSuperAdmin = false;
    try {
      if (this.rtdbUrl && idToken && verified && verified.uid) {
        const saUrl = `${this.rtdbUrl}/super_admins/${encodeURIComponent(verified.uid)}.json?auth=${encodeURIComponent(idToken)}`;
        const saRes = await fetch(saUrl);
        if (saRes.ok) {
          const saVal = await saRes.json();
          if (saVal === true || (saVal && typeof saVal === "object")) isRtdbSuperAdmin = true;
        }
      }
    } catch {}
    const envSaEmails = String(process.env.SUPER_ADMIN_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    const normEmail = String((verified && verified.email) || (profile && profile.email) || "").trim().toLowerCase();
    const effectiveRoles = { ...((profile && profile.roles) || {}) };
    if (isRtdbSuperAdmin || (normEmail && envSaEmails.includes(normEmail))) {
      effectiveRoles.super_admin = true;
    }
    const effectiveProfile = { ...(profile || {}), roles: effectiveRoles };
    const scopes = mapFirebaseProfileToCloudScopes(effectiveProfile);
    if (!scopes.length) {
      throw Object.assign(new Error("NO_ACTIVE_ROLES"), { status: 403 });
    }
    return {
      uid: verified.uid,
      email: profile.email || verified.email || "",
      name: profile.name || "",
      school_id: String(profile.school_id || this.defaultSchoolId),
      campus_id: String(profile.campus_id || "CS1"),
      academic_year_id: String(profile.academic_year_id || this.defaultAcademicYear),
      scopes,
      subject_groups: extractSubjectGroups(profile),
      roles: effectiveRoles,
      is_super_admin: Boolean(effectiveRoles.super_admin === true || scopes.some(s => s === "super_admin" || (s && s.type === "super_admin"))),
      teaching_scopes: extractTeachingScopes(profile)
    };
  }
}