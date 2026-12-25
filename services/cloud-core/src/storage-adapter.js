// EduShield v7.3 — Multi-Tenant Content-Addressed Object Storage (Local Disk + S3/R2/GCS SigV4)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/json": "json",
  "application/octet-stream": "bin"
};

function sanitizeSegment(seg) {
  const s = String(seg || "").replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!s) throw Object.assign(new Error("INVALID_STORAGE_SEGMENT"), { status: 400 });
  return s;
}

function assertTenantKey(schoolId, key) {
  const safeSchool = sanitizeSegment(schoolId);
  const norm = String(key || "").replace(/\\/g, "/");
  if (!norm || norm.includes("..") || !norm.startsWith(`${safeSchool}/`)) {
    throw Object.assign(new Error("STORAGE_TENANT_VIOLATION"), { status: 403 });
  }
  return norm;
}

export class LocalCasStorage {
  constructor(baseDir) {
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  async putObject({ schoolId, content, contentType = "application/octet-stream", category = "assets" }) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const ext = EXT_BY_MIME[contentType] || "bin";
    const key = `${sanitizeSegment(schoolId)}/${sanitizeSegment(category)}/${sha256}.${ext}`;
    const fullPath = path.resolve(this.baseDir, key);
    if (!fullPath.startsWith(this.baseDir)) {
      throw Object.assign(new Error("STORAGE_PATH_TRAVERSAL"), { status: 403 });
    }
    const deduplicated = fs.existsSync(fullPath);
    if (!deduplicated) {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, buf);
      fs.writeFileSync(fullPath + ".meta.json", JSON.stringify({ contentType, sha256, size: buf.length }), "utf8");
    }
    return { key, sha256, size: buf.length, contentType, deduplicated };
  }

  async getObject({ schoolId, key }) {
    const safeKey = assertTenantKey(schoolId, key);
    const fullPath = path.resolve(this.baseDir, safeKey);
    if (!fullPath.startsWith(this.baseDir)) {
      throw Object.assign(new Error("STORAGE_PATH_TRAVERSAL"), { status: 403 });
    }
    if (!fs.existsSync(fullPath)) return null;
    const content = fs.readFileSync(fullPath);
    let contentType = "application/octet-stream";
    try {
      const meta = JSON.parse(fs.readFileSync(fullPath + ".meta.json", "utf8"));
      if (meta && meta.contentType) contentType = meta.contentType;
    } catch {}
    return { key: safeKey, content, contentType, size: content.length };
  }

  async headObject({ schoolId, key }) {
    const safeKey = assertTenantKey(schoolId, key);
    const fullPath = path.resolve(this.baseDir, safeKey);
    if (!fs.existsSync(fullPath)) return null;
    const st = fs.statSync(fullPath);
    return { key: safeKey, size: st.size };
  }
}

// AWS Signature V4 thuan node:crypto (dung cho Cloudflare R2, AWS S3, GCS S3-interop, Cloud Viet Nam)
function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

export function signAwsV4Request({ method, urlStr, region, service = "s3", accessKeyId, secretAccessKey, payloadHash, extraHeaders = {}, date = new Date() }) {
  const u = new URL(urlStr);
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: u.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), String(v).trim()]))
  };
  const signedKeys = Object.keys(headers).sort();
  const canonicalHeaders = signedKeys.map(k => `${k}:${headers[k]}\n`).join("");
  const signedHeaders = signedKeys.join(";");
  const canonicalRequest = [method.toUpperCase(), u.pathname, u.search ? u.search.slice(1) : "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    crypto.createHash("sha256").update(canonicalRequest, "utf8").digest("hex")
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
}

export class S3CompatibleStorage {
  constructor({ endpoint, bucket, region = "auto", accessKeyId, secretAccessKey, fetchFn = globalThis.fetch }) {
    this.endpoint = String(endpoint || "").replace(/\/+$/, "");
    this.bucket = bucket;
    this.region = region;
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.fetchFn = fetchFn;
  }

  _objectUrl(key) {
    return `${this.endpoint}/${encodeURIComponent(this.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  async putObject({ schoolId, content, contentType = "application/octet-stream", category = "assets" }) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const ext = EXT_BY_MIME[contentType] || "bin";
    const key = `${sanitizeSegment(schoolId)}/${sanitizeSegment(category)}/${sha256}.${ext}`;
    const urlStr = this._objectUrl(key);
    const headers = signAwsV4Request({
      method: "PUT",
      urlStr,
      region: this.region,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      payloadHash: sha256,
      extraHeaders: { "content-type": contentType }
    });
    const resp = await this.fetchFn(urlStr, { method: "PUT", headers, body: buf });
    if (!resp.ok) throw Object.assign(new Error(`S3_PUT_FAILED_${resp.status}`), { status: 502 });
    return { key, sha256, size: buf.length, contentType, deduplicated: false };
  }

  async getObject({ schoolId, key }) {
    const safeKey = assertTenantKey(schoolId, key);
    const urlStr = this._objectUrl(safeKey);
    const emptyHash = crypto.createHash("sha256").update("").digest("hex");
    const headers = signAwsV4Request({
      method: "GET",
      urlStr,
      region: this.region,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      payloadHash: emptyHash
    });
    const resp = await this.fetchFn(urlStr, { method: "GET", headers });
    if (resp.status === 404) return null;
    if (!resp.ok) throw Object.assign(new Error(`S3_GET_FAILED_${resp.status}`), { status: 502 });
    const content = Buffer.from(await resp.arrayBuffer());
    return { key: safeKey, content, contentType: resp.headers.get("content-type") || "application/octet-stream", size: content.length };
  }
}