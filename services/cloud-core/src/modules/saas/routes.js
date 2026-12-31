// EduShield v9.0 — SaaS Public & SuperAdmin / Tenant Billing Routes

async function readBody(req) {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error("INVALID_JSON"); }
}

function isSuperAdmin(ctx) {
  if (!ctx) return false;
  if (ctx.is_super_admin === true) return true;
  if (ctx.role === "super_admin") return true;
  if (ctx.roles && ctx.roles.super_admin === true) return true;
  if (Array.isArray(ctx.scopes) && ctx.scopes.some(s => s === "super_admin" || s === "platform:manage" || (s && (s.type === "super_admin" || s.type === "platform:manage")))) return true;
  return false;
}

export async function handlePublicSaasRoutes({ req, m, p, sendJson, saasService }) {
  if (!saasService) return false;
  if (m === "GET" && p === "/v1/public/platform-info") {
    const info = await saasService.getPublicPlatformInfo();
    sendJson(200, { ok: true, ...info });
    return true;
  }
  if (m === "POST" && p === "/v1/public/register") {
    try {
      const body = await readBody(req);
      const out = await saasService.submitPublicRegistration(body);
      sendJson(201, { ok: true, ...out });
    } catch (err) {
      sendJson(400, { ok: false, error: err.message });
    }
    return true;
  }
  return false;
}

export async function handleSaasRoutes({ req, m, p, ctx, sendJson, saasService }) {
  if (!saasService) return false;

  if (m === "GET" && p === "/v1/billing/subscription") {
    const sub = await saasService.getTenantSubscription(ctx.school_id);
    const info = await saasService.getPublicPlatformInfo();
    const orders = await saasService.listOrders({ schoolId: ctx.school_id });
    sendJson(200, { ok: true, subscription: sub, provider: info, orders });
    return true;
  }
  if (m === "POST" && p === "/v1/billing/orders") {
    try {
      const body = await readBody(req);
      const order = await saasService.createBillingOrder(ctx.uid, ctx.school_id, body);
      sendJson(201, { ok: true, order });
    } catch (err) {
      sendJson(400, { ok: false, error: err.message });
    }
    return true;
  }

  if (!p.startsWith("/v1/platform/saas")) return false;
  if (!isSuperAdmin(ctx)) {
    sendJson(403, { ok: false, error: "SUPER_ADMIN_REQUIRED" });
    return true;
  }

  try {
    if (m === "GET" && p === "/v1/platform/saas/overview") {
      sendJson(200, { ok: true, overview: await saasService.getOverview() });
      return true;
    }
    if (m === "GET" && p === "/v1/platform/saas/settings") {
      sendJson(200, { ok: true, settings: await saasService.getSettings() });
      return true;
    }
    if (m === "PUT" && p === "/v1/platform/saas/settings") {
      const body = await readBody(req);
      sendJson(200, { ok: true, settings: await saasService.updateSettings(ctx.uid, body) });
      return true;
    }
    if (m === "GET" && p === "/v1/platform/saas/plans") {
      sendJson(200, { ok: true, plans: await saasService.listPlans() });
      return true;
    }
    if ((m === "POST" || m === "PUT") && p === "/v1/platform/saas/plans") {
      const body = await readBody(req);
      sendJson(200, { ok: true, plan: await saasService.upsertPlan(ctx.uid, body) });
      return true;
    }
    if (m === "GET" && p === "/v1/platform/saas/tenants") {
      sendJson(200, { ok: true, tenants: await saasService.listTenants() });
      return true;
    }
    if (m === "POST" && p === "/v1/platform/saas/tenants") {
      const body = await readBody(req);
      const out = await saasService.createManagedTenant(ctx.uid, body);
      sendJson(201, { ok: true, ...out });
      return true;
    }
    const mExt = p.match(/^\/v1\/platform\/saas\/tenants\/([^/]+)\/extend$/);
    if (m === "POST" && mExt) {
      const body = await readBody(req);
      const tenant = await saasService.extendTenantSubscription(ctx.uid, decodeURIComponent(mExt[1]), body);
      sendJson(200, { ok: true, tenant });
      return true;
    }
    const mSt = p.match(/^\/v1\/platform\/saas\/tenants\/([^/]+)\/status$/);
    if (m === "POST" && mSt) {
      const body = await readBody(req);
      const tenant = await saasService.setTenantStatus(ctx.uid, decodeURIComponent(mSt[1]), body);
      sendJson(200, { ok: true, tenant });
      return true;
    }
    if (m === "GET" && p === "/v1/platform/saas/leads") {
      sendJson(200, { ok: true, leads: await saasService.listLeads() });
      return true;
    }
    const mLeadApp = p.match(/^\/v1\/platform\/saas\/leads\/([^/]+)\/approve$/);
    if (m === "POST" && mLeadApp) {
      const body = await readBody(req);
      const out = await saasService.approveLead(ctx.uid, decodeURIComponent(mLeadApp[1]), body);
      sendJson(200, { ok: true, ...out });
      return true;
    }
    const mLeadRej = p.match(/^\/v1\/platform\/saas\/leads\/([^/]+)\/reject$/);
    if (m === "POST" && mLeadRej) {
      const body = await readBody(req);
      const lead = await saasService.rejectLead(ctx.uid, decodeURIComponent(mLeadRej[1]), body.reason || "");
      sendJson(200, { ok: true, lead });
      return true;
    }
    if (m === "GET" && p === "/v1/platform/saas/orders") {
      sendJson(200, { ok: true, orders: await saasService.listOrders() });
      return true;
    }
    const mOrdConf = p.match(/^\/v1\/platform\/saas\/orders\/([^/]+)\/confirm$/);
    if (m === "POST" && mOrdConf) {
      const body = await readBody(req);
      const out = await saasService.confirmOrder(ctx.uid, decodeURIComponent(mOrdConf[1]), body);
      sendJson(200, { ok: true, ...out });
      return true;
    }
    const mOrdRej = p.match(/^\/v1\/platform\/saas\/orders\/([^/]+)\/reject$/);
    if (m === "POST" && mOrdRej) {
      const body = await readBody(req);
      const order = await saasService.rejectOrder(ctx.uid, decodeURIComponent(mOrdRej[1]), body.reason || "");
      sendJson(200, { ok: true, order });
      return true;
    }
    sendJson(404, { ok: false, error: "SAAS_ROUTE_NOT_FOUND" });
    return true;
  } catch (err) {
    sendJson(400, { ok: false, error: err.message });
    return true;
  }
}