import crypto from "node:crypto";

export function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str ?? ""), "utf8").digest("hex");
}

export function canonicalJson(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonicalJson(val[k])).join(",") + "}";
}

function b64UrlEnc(bufOrStr) {
  const b = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), "utf8");
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlDec(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

export function signJwt(payload, secret, ttlSec = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64UrlEnc(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64UrlEnc(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec }));
  const sig = b64UrlEnc(crypto.createHmac("sha256", String(secret)).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token, secret) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = b64UrlEnc(crypto.createHmac("sha256", String(secret)).update(`${header}.${body}`).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(b64UrlDec(body).toString("utf8"));
    if (data.exp && Math.floor(Date.now() / 1000) > data.exp) return null;
    if ((!data.school_id && !(Array.isArray(data.scopes) && data.scopes.includes("super_admin"))) || !data.uid) return null;
    return data;
  } catch {
    return null;
  }
}

// Per-School Envelope Encryption: moi truong co KEK rieng (dan xuat HKDF tu KMS Master Key)
function deriveSchoolKek(schoolId, masterKey) {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(String(masterKey), "utf8"), Buffer.from(String(schoolId), "utf8"), Buffer.from("edushield-school-kek-v7"), 32)
  );
}

function aesGcmEnc(keyBuf, plainBuf, aadStr) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, iv);
  if (aadStr) cipher.setAAD(Buffer.from(aadStr, "utf8"));
  const enc = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}

function aesGcmDec(keyBuf, tokenStr, aadStr) {
  const [ivB64, tagB64, encB64] = String(tokenStr || "").split(".");
  if (!ivB64 || !tagB64 || !encB64) throw new Error("Invalid ciphertext format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, Buffer.from(ivB64, "base64"));
  if (aadStr) decipher.setAAD(Buffer.from(aadStr, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(encB64, "base64")), decipher.final()]);
}

export function envelopeEncrypt(schoolId, payloadObj, masterKey, aadContext = "") {
  const dek = crypto.randomBytes(32);
  const kek = deriveSchoolKek(schoolId, masterKey);
  const aad = `${schoolId}|${aadContext}`;
  const cipher_blob = aesGcmEnc(dek, Buffer.from(JSON.stringify(payloadObj), "utf8"), aad);
  const wrapped_dek = aesGcmEnc(kek, dek, `kek|${schoolId}`);
  return {
    alg: "AES-256-GCM+HKDF-KEK",
    key_school_id: schoolId,
    aad_context: aadContext,
    wrapped_dek,
    cipher_blob,
    cipher_sha256: sha256Hex(cipher_blob)
  };
}

export function envelopeDecrypt(requestSchoolId, encryptedPack, masterKey) {
  if (!encryptedPack || !encryptedPack.wrapped_dek || !encryptedPack.cipher_blob) {
    throw new Error("Missing encrypted envelope");
  }
  const kek = deriveSchoolKek(requestSchoolId, masterKey);
  // Neu requestSchoolId != key_school_id -> KEK & AAD deu khac -> giai ma that bai tuyet doi
  const dek = aesGcmDec(kek, encryptedPack.wrapped_dek, `kek|${requestSchoolId}`);
  const aad = `${requestSchoolId}|${encryptedPack.aad_context || ""}`;
  const plainBuf = aesGcmDec(dek, encryptedPack.cipher_blob, aad);
  return JSON.parse(plainBuf.toString("utf8"));
}

export function buildForensicWatermark(schoolId, vaultId, shiftNo, studentSbd, sessionId) {
  const sig = sha256Hex(`${schoolId}|${vaultId}|${shiftNo}|${studentSbd}|${sessionId}`).slice(0, 10).toUpperCase();
  return `ES7-${studentSbd}-C${shiftNo}-${sig}`;
}
export function unwrapShiftDek(requestSchoolId, encryptedPack, masterKey) {
  if (!encryptedPack || !encryptedPack.wrapped_dek) throw new Error("Missing wrapped_dek");
  const kek = deriveSchoolKek(requestSchoolId, masterKey);
  const dek = aesGcmDec(kek, encryptedPack.wrapped_dek, `kek|${requestSchoolId}`);
  return dek.toString("base64");
}

export function decryptCipherWithDek(dekB64, encryptedPack, expectedSchoolId) {
  if (!dekB64 || !encryptedPack || !encryptedPack.cipher_blob) throw new Error("Missing DEK or cipher_blob");
  const dek = Buffer.from(String(dekB64), "base64");
  const aad = `${expectedSchoolId}|${encryptedPack.aad_context || ""}`;
  const plainBuf = aesGcmDec(dek, encryptedPack.cipher_blob, aad);
  return JSON.parse(plainBuf.toString("utf8"));
}
