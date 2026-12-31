// EduShield v8.0 — HTTP Guards & Security Middleware (CORS, 413 O(1) RAM Drain Fuse, 429 Rate Limiter, CSV Sanitizer, Scope Check)

export function buildCorsHeaders(req, allowedOrigins = ["*"]) {
  const reqOrigin = req && req.headers && req.headers.origin ? String(req.headers.origin) : "";
  const list = Array.isArray(allowedOrigins) && allowedOrigins.length ? allowedOrigins : ["*"];
  let allow = "";
  if (list.includes("*")) allow = "*";
  else if (reqOrigin && list.includes(reqOrigin)) allow = reqOrigin;
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Class, X-School-Id",
    "Vary": "Origin"
  };
  if (allow) h["Access-Control-Allow-Origin"] = allow;
  return h;
}

export function jsonRes(res, status, data, corsHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...corsHeaders });
  res.end(body);
}

export function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers && req.headers["content-length"]);
    let exceeded = Number.isFinite(cl) && cl > maxBytes;
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    let drainTimer = null;

    const fail413 = () => {
      if (settled) return;
      settled = true;
      if (drainTimer) clearTimeout(drainTimer);
      reject(Object.assign(new Error("PAYLOAD_TOO_LARGE"), { status: 413, max_bytes: maxBytes }));
    };

    if (exceeded) {
      drainTimer = setTimeout(fail413, 150);
    }

    req.on("data", (ch) => {
      totalBytes += ch.length;
      if (exceeded) {
        if (totalBytes > 16 * 1024 * 1024) fail413();
        return; // Xa bo luong thua o muc O(1) RAM, khong giu byte nao
      }
      if (totalBytes > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        drainTimer = setTimeout(fail413, 150);
        return;
      }
      chunks.push(ch);
    });

    req.on("end", () => {
      if (settled) return;
      if (exceeded) return fail413();
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("INVALID_JSON_BODY"), { status: 400 }));
      }
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      if (drainTimer) clearTimeout(drainTimer);
      reject(err);
    });
  });
}

export function sanitizeCsvCell(v) {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? ("'" + s) : s;
  return (safe.includes(",") || safe.includes('"') || safe.includes("\n"))
    ? '"' + safe.replace(/"/g, '""') + '"'
    : safe;
}

export function hasScope(ctx, type, target = null) {
  const scopes = Array.isArray(ctx.scopes) ? ctx.scopes : [];
  if (scopes.includes("school_admin") && type !== "student" && type !== "super_admin") return true;
  if (scopes.includes(type)) return true;
  if (target && scopes.includes(`${type}:${target}`)) return true;
  return false;
}

export function isSpecialistForSubject(ctx, subjectCode) {
  const scopes = Array.isArray(ctx.scopes) ? ctx.scopes : [];
  if (scopes.includes("school_admin") || scopes.includes("exam_board")) return true;
  if (!subjectCode) return scopes.includes("dept_lead") || scopes.includes("subject_teacher");
  return scopes.includes(`subject:${subjectCode}`) || scopes.includes(`dept_lead:${subjectCode}`);
}

export function createSlidingRateLimiter({ windowMs = 60000, maxFailures = 12 } = {}) {
  const buckets = new Map();
  const prune = (key, now) => {
    const arr = (buckets.get(key) || []).filter(ts => now - ts < windowMs);
    if (arr.length) buckets.set(key, arr);
    else buckets.delete(key);
    return arr;
  };
  return {
    isBlocked(key) {
      const now = Date.now();
      const arr = prune(key, now);
      if (arr.length >= maxFailures) {
        const retrySec = Math.max(1, Math.ceil((windowMs - (now - arr[0])) / 1000));
        return { blocked: true, retryAfterSec: retrySec, count: arr.length };
      }
      return { blocked: false, retryAfterSec: 0, count: arr.length };
    },
    recordFailure(key) {
      const now = Date.now();
      const arr = prune(key, now);
      arr.push(now);
      buckets.set(key, arr);
      return arr.length;
    }
  };
}
