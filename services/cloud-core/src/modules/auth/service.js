// EduShield v9.0 — Auth Service (Single-Door Login, 2-Layer Password Reset, JWT Token Version Revocation)
import crypto from "node:crypto";
import {
  normalizeEmail, normalizeUsername, validatePasswordStrength,
  hashPassword, verifyPassword, hashResetCode,
  generateNumericOtp, generateOneTimeAdminCode,
  validateUpsertAccountInput, computeAllowedPortals
} from "./validator.js";

const EMAIL_OTP_TTL_MS = 15 * 60 * 1000;
const ADMIN_CODE_TTL_MS = 30 * 60 * 1000;

function sanitizeAccount(row) {
  if (!row) return null;
  return {
    uid: row.uid,
    school_id: row.school_id || "",
    email: row.email,
    username: row.username,
    display_name: row.display_name,
    roles: row.roles_json || {},
    scopes: Array.isArray(row.scopes_json) ? row.scopes_json : [],
    campus_id: row.campus_id || "CS1",
    token_version: Number(row.token_version || 1),
    must_change_password: Boolean(row.must_change_password),
    status: row.status || "active"
  };
}

export function createAuthService({ pgPool = null, resetPepper = "edushield-v90-reset-pepper", onDeliverOtp = null } = {}) {
  if (!pgPool) {
    const accountsByUid = new Map();
    const resetTokens = [];

    const findByLogin = (idStr) => {
      const key = normalizeEmail(idStr);
      const uKey = normalizeUsername(idStr);
      for (const acc of accountsByUid.values()) {
        if (acc.email === key || acc.username === uKey) return acc;
      }
      return null;
    };

    return {
      computeAllowedPortals,
      async upsertAccount(input) {
        const d = validateUpsertAccountInput(input);
        const existing = accountsByUid.get(d.uid) || findByLogin(d.email);
        if (!existing && !d.password) throw new Error("PASSWORD_REQUIRED_FOR_NEW_ACCOUNT");
        const now = new Date().toISOString();
        const row = {
          uid: existing ? existing.uid : d.uid,
          school_id: d.school_id,
          email: d.email,
          username: d.username,
          display_name: d.display_name,
          password_hash: d.password ? hashPassword(d.password) : existing.password_hash,
          roles_json: d.roles_json,
          scopes_json: d.scopes_json,
          campus_id: d.campus_id,
          token_version: existing ? Number(existing.token_version || 1) : 1,
          must_change_password: d.must_change_password,
          status: d.status,
          created_at: existing ? existing.created_at : now,
          updated_at: now
        };
        accountsByUid.set(row.uid, row);
        return sanitizeAccount(row);
      },
      async getAccountByUid(uid) { return sanitizeAccount(accountsByUid.get(String(uid || ""))); },
      async isTokenVersionValid(uid, tv) {
        if (tv === undefined || tv === null) return true;
        const acc = accountsByUid.get(String(uid || ""));
        if (!acc || acc.status !== "active") return false;
        return Number(acc.token_version) === Number(tv);
      },
      async loginWithPassword(identifier, password) {
        const acc = findByLogin(identifier);
        if (!acc || acc.status !== "active") throw new Error("INVALID_CREDENTIALS");
        if (!verifyPassword(password, acc.password_hash)) throw new Error("INVALID_CREDENTIALS");
        acc.last_login_at = new Date().toISOString();
        return sanitizeAccount(acc);
      },
      async changePassword(uid, currentPassword, newPassword) {
        const acc = accountsByUid.get(String(uid || ""));
        if (!acc || acc.status !== "active") throw new Error("ACCOUNT_NOT_FOUND");
        if (!verifyPassword(currentPassword, acc.password_hash)) throw new Error("INVALID_CURRENT_PASSWORD");
        validatePasswordStrength(newPassword);
        acc.password_hash = hashPassword(newPassword);
        acc.token_version = Number(acc.token_version || 1) + 1;
        acc.must_change_password = false;
        acc.updated_at = new Date().toISOString();
        return sanitizeAccount(acc);
      },
      async requestEmailOtp(identifier) {
        const acc = findByLogin(identifier);
        if (!acc || acc.status !== "active") return { accepted: true, delivered: false };
        const code = generateNumericOtp(6);
        const now = Date.now();
        for (const t of resetTokens) {
          if (t.uid === acc.uid && t.channel === "EMAIL_OTP" && !t.used_at) t.used_at = new Date(now).toISOString();
        }
        const rec = {
          token_id: crypto.randomUUID(), uid: acc.uid, school_id: acc.school_id, channel: "EMAIL_OTP",
          code_hash: hashResetCode(code, resetPepper), attempts: 0, max_attempts: 5,
          expires_at: new Date(now + EMAIL_OTP_TTL_MS).toISOString(), used_at: null, issued_by: "SELF"
        };
        resetTokens.push(rec);
        if (typeof onDeliverOtp === "function") await onDeliverOtp({ uid: acc.uid, email: acc.email, code, expires_at: rec.expires_at });
        return { accepted: true, delivered: true, expires_in_sec: Math.floor(EMAIL_OTP_TTL_MS / 1000) };
      },
      async issueAdminResetCode(actorUid, targetUid, actorIsSuper, actorSchoolId) {
        const acc = accountsByUid.get(String(targetUid || ""));
        if (!acc) throw new Error("ACCOUNT_NOT_FOUND");
        if (!actorIsSuper && (!acc.school_id || acc.school_id !== actorSchoolId)) throw new Error("FORBIDDEN_CROSS_SCHOOL_RESET");
        const code = generateOneTimeAdminCode(8);
        const now = Date.now();
        for (const t of resetTokens) {
          if (t.uid === acc.uid && t.channel === "ADMIN_ONE_TIME" && !t.used_at) t.used_at = new Date(now).toISOString();
        }
        const rec = {
          token_id: crypto.randomUUID(), uid: acc.uid, school_id: acc.school_id, channel: "ADMIN_ONE_TIME",
          code_hash: hashResetCode(code, resetPepper), attempts: 0, max_attempts: 5,
          expires_at: new Date(now + ADMIN_CODE_TTL_MS).toISOString(), used_at: null, issued_by: actorUid || ""
        };
        resetTokens.push(rec);
        return { uid: acc.uid, email: acc.email, one_time_code: code, expires_at: rec.expires_at, expires_in_sec: Math.floor(ADMIN_CODE_TTL_MS / 1000) };
      },
      async confirmPasswordReset(identifier, code, newPassword, channelOpt = null) {
        validatePasswordStrength(newPassword);
        const acc = findByLogin(identifier);
        if (!acc || acc.status !== "active") throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        const now = Date.now();
        const active = resetTokens
          .filter(t => t.uid === acc.uid && !t.used_at && Date.parse(t.expires_at) > now && (!channelOpt || t.channel === channelOpt))
          .sort((a, b) => Date.parse(b.expires_at) - Date.parse(a.expires_at))[0];
        if (!active) throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        if (active.attempts >= active.max_attempts) throw new Error("RESET_CODE_MAX_ATTEMPTS");
        const candHash = hashResetCode(code, resetPepper);
        if (candHash !== active.code_hash) {
          active.attempts += 1;
          if (active.attempts >= active.max_attempts) active.used_at = new Date(now).toISOString();
          throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        }
        active.used_at = new Date(now).toISOString();
        acc.password_hash = hashPassword(newPassword);
        acc.token_version = Number(acc.token_version || 1) + 1;
        acc.must_change_password = false;
        acc.updated_at = new Date(now).toISOString();
        return sanitizeAccount(acc);
      }
    };
  }

  // PostgreSQL 16 FORCE RLS-backed implementation
  async function withAuthTx(fn) {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.is_super_admin', 'true', true)");
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  return {
    computeAllowedPortals,
    async upsertAccount(input) {
      const d = validateUpsertAccountInput(input);
      return withAuthTx(async (c) => {
        const ex = (await c.query("SELECT * FROM user_accounts WHERE uid = $1 OR email = $2 LIMIT 1", [d.uid, d.email])).rows[0];
        if (!ex && !d.password) throw new Error("PASSWORD_REQUIRED_FOR_NEW_ACCOUNT");
        const pwdHash = d.password ? hashPassword(d.password) : ex.password_hash;
        const uid = ex ? ex.uid : d.uid;
        const res = await c.query(
          "INSERT INTO user_accounts (uid, school_id, email, username, display_name, password_hash, roles_json, scopes_json, campus_id, must_change_password, status, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,NOW()) ON CONFLICT (uid) DO UPDATE SET school_id=EXCLUDED.school_id, email=EXCLUDED.email, username=EXCLUDED.username, display_name=EXCLUDED.display_name, password_hash=EXCLUDED.password_hash, roles_json=EXCLUDED.roles_json, scopes_json=EXCLUDED.scopes_json, campus_id=EXCLUDED.campus_id, must_change_password=EXCLUDED.must_change_password, status=EXCLUDED.status, updated_at=NOW() RETURNING *",
          [uid, d.school_id, d.email, d.username, d.display_name, pwdHash, JSON.stringify(d.roles_json), JSON.stringify(d.scopes_json), d.campus_id, d.must_change_password, d.status]
        );
        return sanitizeAccount(res.rows[0]);
      });
    },
    async getAccountByUid(uid) {
      return withAuthTx(async (c) => {
        const r = (await c.query("SELECT * FROM user_accounts WHERE uid = $1", [String(uid || "")])).rows[0];
        return sanitizeAccount(r);
      });
    },
    async isTokenVersionValid(uid, tv) {
      if (tv === undefined || tv === null) return true;
      return withAuthTx(async (c) => {
        const r = (await c.query("SELECT token_version, status FROM user_accounts WHERE uid = $1", [String(uid || "")])).rows[0];
        return Boolean(r && r.status === "active" && Number(r.token_version) === Number(tv));
      });
    },
    async loginWithPassword(identifier, password) {
      const eKey = normalizeEmail(identifier);
      const uKey = normalizeUsername(identifier);
      return withAuthTx(async (c) => {
        const r = (await c.query("SELECT * FROM user_accounts WHERE email = $1 OR username = $2 LIMIT 1", [eKey, uKey])).rows[0];
        if (!r || r.status !== "active") throw new Error("INVALID_CREDENTIALS");
        if (!verifyPassword(password, r.password_hash)) throw new Error("INVALID_CREDENTIALS");
        await c.query("UPDATE user_accounts SET last_login_at = NOW() WHERE uid = $1", [r.uid]);
        return sanitizeAccount(r);
      });
    },
    async changePassword(uid, currentPassword, newPassword) {
      validatePasswordStrength(newPassword);
      return withAuthTx(async (c) => {
        const r = (await c.query("SELECT * FROM user_accounts WHERE uid = $1", [String(uid || "")])).rows[0];
        if (!r || r.status !== "active") throw new Error("ACCOUNT_NOT_FOUND");
        if (!verifyPassword(currentPassword, r.password_hash)) throw new Error("INVALID_CURRENT_PASSWORD");
        const up = await c.query(
          "UPDATE user_accounts SET password_hash = $2, token_version = token_version + 1, must_change_password = FALSE, updated_at = NOW() WHERE uid = $1 RETURNING *",
          [r.uid, hashPassword(newPassword)]
        );
        return sanitizeAccount(up.rows[0]);
      });
    },
    async requestEmailOtp(identifier) {
      const eKey = normalizeEmail(identifier);
      const uKey = normalizeUsername(identifier);
      let deliveredPayload = null;
      const out = await withAuthTx(async (c) => {
        const r = (await c.query("SELECT * FROM user_accounts WHERE (email = $1 OR username = $2) AND status = 'active' LIMIT 1", [eKey, uKey])).rows[0];
        if (!r) return { accepted: true, delivered: false };
        const code = generateNumericOtp(6);
        const exp = new Date(Date.now() + EMAIL_OTP_TTL_MS).toISOString();
        await c.query("UPDATE password_reset_tokens SET used_at = NOW() WHERE uid = $1 AND channel = 'EMAIL_OTP' AND used_at IS NULL", [r.uid]);
        await c.query(
          "INSERT INTO password_reset_tokens (uid, school_id, channel, code_hash, expires_at, issued_by) VALUES ($1,$2,'EMAIL_OTP',$3,$4,'SELF')",
          [r.uid, r.school_id, hashResetCode(code, resetPepper), exp]
        );
        deliveredPayload = { uid: r.uid, email: r.email, code, expires_at: exp };
        return { accepted: true, delivered: true, expires_in_sec: Math.floor(EMAIL_OTP_TTL_MS / 1000) };
      });
      if (deliveredPayload && typeof onDeliverOtp === "function") await onDeliverOtp(deliveredPayload);
      return out;
    },
    async issueAdminResetCode(actorUid, targetUid, actorIsSuper, actorSchoolId) {
      return withAuthTx(async (c) => {
        const r = (await c.query("SELECT * FROM user_accounts WHERE uid = $1", [String(targetUid || "")])).rows[0];
        if (!r) throw new Error("ACCOUNT_NOT_FOUND");
        if (!actorIsSuper && (!r.school_id || String(r.school_id) !== String(actorSchoolId))) throw new Error("FORBIDDEN_CROSS_SCHOOL_RESET");
        const code = generateOneTimeAdminCode(8);
        const exp = new Date(Date.now() + ADMIN_CODE_TTL_MS).toISOString();
        await c.query("UPDATE password_reset_tokens SET used_at = NOW() WHERE uid = $1 AND channel = 'ADMIN_ONE_TIME' AND used_at IS NULL", [r.uid]);
        await c.query(
          "INSERT INTO password_reset_tokens (uid, school_id, channel, code_hash, expires_at, issued_by) VALUES ($1,$2,'ADMIN_ONE_TIME',$3,$4,$5)",
          [r.uid, r.school_id, hashResetCode(code, resetPepper), exp, actorUid || ""]
        );
        return { uid: r.uid, email: r.email, one_time_code: code, expires_at: exp, expires_in_sec: Math.floor(ADMIN_CODE_TTL_MS / 1000) };
      });
    },
    async confirmPasswordReset(identifier, code, newPassword, channelOpt = null) {
      validatePasswordStrength(newPassword);
      const eKey = normalizeEmail(identifier);
      const uKey = normalizeUsername(identifier);
      return withAuthTx(async (c) => {
        const acc = (await c.query("SELECT * FROM user_accounts WHERE (email = $1 OR username = $2) AND status = 'active' LIMIT 1", [eKey, uKey])).rows[0];
        if (!acc) throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        const q = channelOpt
          ? ["SELECT * FROM password_reset_tokens WHERE uid = $1 AND channel = $2 AND used_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1", [acc.uid, channelOpt]]
          : ["SELECT * FROM password_reset_tokens WHERE uid = $1 AND used_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1", [acc.uid]];
        const tok = (await c.query(q[0], q[1])).rows[0];
        if (!tok) throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        if (tok.attempts >= tok.max_attempts) throw new Error("RESET_CODE_MAX_ATTEMPTS");
        if (hashResetCode(code, resetPepper) !== tok.code_hash) {
          const nextAtt = Number(tok.attempts) + 1;
          await c.query(
            "UPDATE password_reset_tokens SET attempts = $2, used_at = CASE WHEN $2 >= max_attempts THEN NOW() ELSE NULL END WHERE token_id = $1",
            [tok.token_id, nextAtt]
          );
          throw new Error("INVALID_OR_EXPIRED_RESET_CODE");
        }
        await c.query("UPDATE password_reset_tokens SET used_at = NOW() WHERE token_id = $1", [tok.token_id]);
        const up = await c.query(
          "UPDATE user_accounts SET password_hash = $2, token_version = token_version + 1, must_change_password = FALSE, updated_at = NOW() WHERE uid = $1 RETURNING *",
          [acc.uid, hashPassword(newPassword)]
        );
        return sanitizeAccount(up.rows[0]);
      });
    }
  };
}
