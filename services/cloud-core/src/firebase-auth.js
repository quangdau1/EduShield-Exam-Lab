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
    const scopes = mapFirebaseProfileToCloudScopes(profile);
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
      scopes
    };
  }
}