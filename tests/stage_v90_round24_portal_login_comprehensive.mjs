// EduShield v9.0 — Round 24: Comprehensive Portal Login Audit (Backend E2E + Frontend Race/Logout/Security + Hosting Sync)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const ROOT = process.cwd();
const JWT_SECRET = "v90-r24-portal-login-secret";

async function reqJson(baseUrl, method, p, token, body, extraHeaders = {}) {
  const headers = { "content-type": "application/json", ...extraHeaders };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetch(baseUrl + p, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
}

async function main() {
  const otpInbox = [];
  const created = await createCloudCoreServer({
    jwtSecret: JWT_SECRET,
    onDeliverOtp: (payload) => { otpInbox.push(payload); }
  });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  try {
    const suf = Date.now().toString(36).toUpperCase();
    const tkSuper = signJwt({ uid: "r24-sa", email: "sa@edu.vn", school_id: "", scopes: ["super_admin"] }, JWT_SECRET, 3600);

    // Tao truong & tai khoan giao vien
    const schRes = await reqJson(base, "POST", "/v1/platform/schools", tkSuper, {
      school_code: "R24_" + suf, school_name: "THCS Kiem Thu R24", prov_id: "31", ward_id: "W1", school_levels: ["LOWER_SECONDARY"]
    });
    assert.equal(schRes.status, 201, "Tao truong R24 thanh cong");
    const schoolId = schRes.data.school.school_id;

    const email = ("gv_r24_" + suf + "@truong.edu.vn").toLowerCase();
    const username = ("gv_r24_" + suf).toLowerCase();
    const accRes = await reqJson(base, "POST", "/v1/auth/accounts", tkSuper, {
      uid: "u_r24_" + suf, school_id: schoolId, email, username,
      display_name: "Co Nguyen Lan", password: "OldPassword#123", roles: { subject_teacher: true }
    });
    assert.equal(accRes.status, 201, "Tao tai khoan GV R24 thanh cong");

    // R24-1: Dang nhap bang Email & Username + kiem tra /v1/auth/me
    const loginEmail = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "OldPassword#123" }, { "x-forwarded-for": "10.24.0.1" });
    assert.equal(loginEmail.status, 200, "R24-1a: Dang nhap bang Email thanh cong");
    assert.ok(loginEmail.data.access_token, "R24-1a: Co JWT");
    assert.ok(Array.isArray(loginEmail.data.allowed_portals), "R24-1a: Co allowed_portals");

    const loginUser = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: username, password: "OldPassword#123" }, { "x-forwarded-for": "10.24.0.2" });
    assert.equal(loginUser.status, 200, "R24-1b: Dang nhap bang Username thanh cong");
    const oldJwt = loginUser.data.access_token;

    const meOk = await reqJson(base, "GET", "/v1/auth/me", oldJwt);
    assert.equal(meOk.status, 200, "R24-1c: /v1/auth/me tra 200 voi JWT hop le");
    assert.equal(meOk.data.user.email, email);

    const meBad = await reqJson(base, "GET", "/v1/auth/me", "invalid.jwt.token");
    assert.equal(meBad.status, 401, "R24-1d: /v1/auth/me tu choi JWT gia mao");

    // R24-2: Sai mat khau & chong do mat khau (Rate Limit 429)
    const badPw = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "WrongPassword!" }, { "x-forwarded-for": "10.24.0.3" });
    assert.equal(badPw.status, 401, "R24-2a: Sai mat khau tra 401");

    let hit429 = false;
    for (let i = 0; i < 20; i++) {
      const r = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "Bad" + i }, { "x-forwarded-for": "10.24.9.99" });
      if (r.status === 429) { hit429 = true; break; }
    }
    assert.equal(hit429, true, "R24-2b: Nhap sai lien tuc kich hoat chan 429 RATE_LIMITED_LOGIN");

    // R24-3: Quen mat khau 2 lop (OTP) & thu hoi lap tuc JWT cu
    const reqOtp = await reqJson(base, "POST", "/v1/auth/forgot-password/request", null, { identifier: email });
    assert.equal(reqOtp.status, 200, "R24-3a: Yeu cau OTP thanh cong");
    const delivered = otpInbox.find((x) => x.email === email || x.uid === "u_r24_" + suf);
    assert.ok(delivered && delivered.code, "R24-3a: Da nhan ma OTP 6 so");

    const weakReset = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: email, code: delivered.code, new_password: "123"
    });
    assert.equal(weakReset.status, 400, "R24-3b: Tu choi mat khau moi yeu (<8 ky tu)");

    const badOtp = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: email, code: "000000", new_password: "NewPassword#456"
    });
    assert.equal(badOtp.status, 400, "R24-3c: Tu choi ma OTP sai");

    const okReset = await reqJson(base, "POST", "/v1/auth/forgot-password/confirm", null, {
      identifier: email, code: delivered.code, new_password: "NewPassword#456"
    });
    assert.equal(okReset.status, 200, "R24-3d: Dat lai mat khau thanh cong");
    assert.equal(okReset.data.revoked_previous_sessions, true);

    const meRevoked = await reqJson(base, "GET", "/v1/auth/me", oldJwt);
    assert.equal(meRevoked.status, 401, "R24-3e: JWT cu lap tuc bi thu hoi sau khi doi mat khau");

    const loginOldFail = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "OldPassword#123" }, { "x-forwarded-for": "10.24.0.4" });
    assert.equal(loginOldFail.status, 401, "R24-3f: Mat khau cu khong con dang nhap duoc");

    const loginNewOk = await reqJson(base, "POST", "/v1/auth/login", null, { identifier: email, password: "NewPassword#456" }, { "x-forwarded-for": "10.24.0.5" });
    assert.equal(loginNewOk.status, 200, "R24-3g: Mat khau moi dang nhap thanh cong");

    // R24-4: Hop dong Frontend (1 nut duy nhat, chong Race Condition, khong nuot loi fatal, da tab logout, loc URL)
    const idxHtml = readRel("portal/index.html");
    const gwJs = readRel("portal/shared/v90-login-gateway.js");
    const barJs = readRel("portal/shared/v90-portal-bar.js");

    assert.equal(idxHtml.includes('id="btnLogin"'), true, "R24-4a: Co nut #btnLogin duy nhat");
    assert.equal(idxHtml.includes("btnV90CloudLogin"), false, "R24-4a: Khong con nut dang nhap thu 2");
    assert.equal(idxHtml.includes('id="inpEmail" type="text"'), true, "R24-4b: #inpEmail ho tro ca Email va Username");
    assert.equal(idxHtml.includes("__edushieldHasActiveCloudSession"), true, "R24-4c: Co chot bao ve chong Firebase null ghi de phien Cloud Core");
    assert.equal(idxHtml.includes("cloudErr.fatal"), true, "R24-4d: Khong nuot loi fatal (khoa tai khoan / 429)");
    assert.equal(idxHtml.includes("__edushieldClearCloudSession(true)"), true, "R24-4e: Dang xuat goi don sach 2 tang + phat da tab");
    assert.equal(idxHtml.includes("__edushieldClearLoginInputs(true)") && gwJs.includes("function clearLoginInputs("), true, "R24-4f: Xoa trang #inpEmail va #inpPass khi dang xuat & vao dashboard");
    assert.equal(idxHtml.includes('autocomplete="username"'), false, "R24-4g: Tat autocomplete=username tranh tu dien lai tren may dung chung");

    assert.equal(gwJs.includes("isSafePortalHref"), true, "R24-5a: Co bo loc an toan URL cong dong");
    assert.equal(gwJs.includes("edushield_v90_logout_ts"), true, "R24-5b: Co dong bo dang xuat da tab");
    assert.equal(gwJs.includes("ROLE_LABELS_VI"), true, "R24-5c: Co anh xa nhan vai tro 100% tieng Viet");
    assert.equal(gwJs.includes("btnTogglePass") && gwJs.includes("capsLockWarn"), true, "R24-5d: Co nut Hien/An mat khau va canh bao Caps Lock");
    assert.equal(barJs.includes("isLoginIndex") && barJs.includes("edushield_v90_logout_ts"), true, "R24-5e: Portal bar an tren trang login va tu khoa khi tab khac dang xuat");

    // Kiem thu truc tiep logic loc URL an toan
    const fnMatch = gwJs.match(/function isSafePortalHref\(href\)\s*\{[\s\S]*?\n\}/);
    assert.ok(fnMatch, "R24-5f: Trich xuat duoc ham isSafePortalHref");
    const isSafe = new Function("href", fnMatch[0].replace(/^function isSafePortalHref\(href\)\s*\{/, "").replace(/\}$/, ""));
    assert.equal(isSafe("./nganhang.html"), true);
    assert.equal(isSafe("/portal/giamthi.html"), true);
    assert.equal(isSafe("javascript:alert(1)"), false);
    assert.equal(isSafe("//evil.example/phish"), false);
    assert.equal(isSafe("https://evil.example/phish"), false);

    // R24-6: Dong bo byte-to-byte hosting_public/portal
    for (const rel of ["portal/index.html", "portal/shared/v90-login-gateway.js", "portal/shared/v90-portal-bar.js"]) {
      assert.equal(readRel(rel), readRel("hosting_public/" + rel), "R24-6: Dong bo hosting_public/" + rel);
    }

    console.log("R24_PORTAL_LOGIN_COMPREHENSIVE_OK: 6/6 groups PASS (Backend E2E + 429 + OTP Revocation + Race/MultiTab/XSS Guard + Hosting Sync)");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
