// EduShield v9.0 — Platform Service (Multi-School, Inter-Level, Campuses, 4-Tier Feature Flags)
import crypto from "node:crypto";
import { resolveAllFeatures, FEATURE_CATALOG } from "../../middleware/feature-gate.js";
import {
  validateCreateSchoolInput, validateCampusInput, validateFeatureFlagRuleInput,
  normalizeSchoolLevels, normalizeProctorRules, getGradesForLevels
} from "./validator.js";

function makeSchoolView(tenant, profile, campuses) {
  const levels = profile && Array.isArray(profile.school_levels) ? profile.school_levels : ["LOWER_SECONDARY"];
  return {
    school_id: tenant.school_id,
    school_code: tenant.school_code,
    school_name: tenant.school_name,
    status: tenant.status || "active",
    prov_id: profile ? profile.prov_id : "",
    ward_id: profile ? profile.ward_id : "",
    school_levels: levels,
    grades: getGradesForLevels(levels),
    allow_cross_campus: profile ? Boolean(profile.allow_cross_campus) : false,
    allow_cross_level_proctor: profile ? Boolean(profile.allow_cross_level_proctor) : false,
    proctor_rules_json: profile ? profile.proctor_rules_json : normalizeProctorRules({}),
    campuses: campuses || []
  };
}

export function createPlatformService({ pgPool = null } = {}) {
  if (!pgPool) {
    // In-memory store implementing identical semantics for local dev & unit tests
    const tenants = new Map();
    const profiles = new Map();
    const campuses = new Map(); // school_id -> Map<campus_id, row>
    const ffRules = new Map();  // key -> row

    const getCampList = (sid) => {
      const m = campuses.get(sid);
      return m ? [...m.values()].sort((a, b) => a.sort_order - b.sort_order || a.campus_id.localeCompare(b.campus_id)) : [];
    };

    return {
      FEATURE_CATALOG,
      async createSchool(actorUid, input) {
        const data = validateCreateSchoolInput(input);
        for (const t of tenants.values()) {
          if (t.school_code === data.school_code) throw new Error("SCHOOL_CODE_EXISTS");
        }
        const school_id = crypto.randomUUID();
        const now = new Date().toISOString();
        const tenant = { school_id, school_code: data.school_code, school_name: data.school_name, org_id: data.ward_id || data.prov_id || null, kms_key_alias: "es-" + data.school_code.toLowerCase(), status: "active", created_at: now };
        const profile = { school_id, prov_id: data.prov_id, ward_id: data.ward_id, school_levels: data.school_levels, allow_cross_campus: data.allow_cross_campus, allow_cross_level_proctor: data.allow_cross_level_proctor, proctor_rules_json: data.proctor_rules_json, updated_by: actorUid || "", updated_at: now };
        const mainCampus = { school_id, campus_id: "CS1", campus_code: "CS1", campus_name: data.main_campus_name, address: data.main_campus_address, is_main: true, is_active: true, sort_order: 0, updated_at: now };
        tenants.set(school_id, tenant);
        profiles.set(school_id, profile);
        campuses.set(school_id, new Map([["CS1", mainCampus]]));
        return makeSchoolView(tenant, profile, [mainCampus]);
      },
      async listSchools() {
        return [...tenants.values()].map(t => makeSchoolView(t, profiles.get(t.school_id), getCampList(t.school_id)));
      },
      async updateSchoolProfile(actorUid, schoolId, patch) {
        const tenant = tenants.get(schoolId);
        if (!tenant) throw new Error("SCHOOL_NOT_FOUND");
        const prev = profiles.get(schoolId) || {};
        const next = {
          ...prev,
          school_id: schoolId,
          prov_id: patch.prov_id !== undefined ? String(patch.prov_id).trim() : (prev.prov_id || ""),
          ward_id: patch.ward_id !== undefined ? String(patch.ward_id).trim() : (prev.ward_id || ""),
          school_levels: patch.school_levels !== undefined ? normalizeSchoolLevels(patch.school_levels) : (prev.school_levels || ["LOWER_SECONDARY"]),
          allow_cross_campus: patch.allow_cross_campus !== undefined ? Boolean(patch.allow_cross_campus) : Boolean(prev.allow_cross_campus),
          allow_cross_level_proctor: patch.allow_cross_level_proctor !== undefined ? Boolean(patch.allow_cross_level_proctor) : Boolean(prev.allow_cross_level_proctor),
          proctor_rules_json: patch.proctor_rules_json !== undefined ? normalizeProctorRules(patch.proctor_rules_json) : (prev.proctor_rules_json || normalizeProctorRules({})),
          updated_by: actorUid || "",
          updated_at: new Date().toISOString()
        };
        profiles.set(schoolId, next);
        return makeSchoolView(tenant, next, getCampList(schoolId));
      },
      async upsertCampus(schoolId, input) {
        if (!tenants.has(schoolId)) throw new Error("SCHOOL_NOT_FOUND");
        const c = validateCampusInput(input);
        const m = campuses.get(schoolId) || new Map();
        if (c.is_main) { for (const row of m.values()) row.is_main = false; }
        const saved = { school_id: schoolId, ...c, updated_at: new Date().toISOString() };
        m.set(c.campus_id, saved);
        campuses.set(schoolId, m);
        return saved;
      },
      async listCampuses(schoolId) { return getCampList(schoolId); },
      async setFeatureFlagRule(actorUid, input) {
        const r = validateFeatureFlagRuleInput(input);
        const key = r.scope_level + "::" + r.scope_id + "::" + r.feature_key;
        const row = { policy_id: crypto.randomUUID(), ...r, updated_by: actorUid || "", updated_at: new Date().toISOString() };
        ffRules.set(key, row);
        return row;
      },
      async listFeatureFlagRules() { return [...ffRules.values()]; },
      async getEffectiveFeatures(ctx) {
        const profile = ctx && ctx.school_id ? profiles.get(ctx.school_id) : null;
        const mergedCtx = {
          prov_id: (ctx && ctx.prov_id) || (profile && profile.prov_id) || "",
          ward_id: (ctx && ctx.ward_id) || (profile && profile.ward_id) || "",
          school_id: (ctx && ctx.school_id) || "",
          uid: (ctx && ctx.uid) || ""
        };
        return resolveAllFeatures(mergedCtx, [...ffRules.values()]);
      }
    };
  }

  // PostgreSQL 16 RLS-backed implementation
  async function withPlatformTx(fn) {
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

  async function withSchoolTx(schoolId, fn) {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.is_super_admin', 'false', true)");
      await client.query("SELECT set_config('app.current_school_id', $1, true)", [String(schoolId)]);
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
    FEATURE_CATALOG,
    async createSchool(actorUid, input) {
      const data = validateCreateSchoolInput(input);
      return withPlatformTx(async (c) => {
        const tRes = await c.query(
          "INSERT INTO tenants (school_code, school_name, org_id, kms_key_alias, status) VALUES ($1,$2,$3,$4,'active') RETURNING *",
          [data.school_code, data.school_name, data.ward_id || data.prov_id || null, "es-" + data.school_code.toLowerCase()]
        );
        const tenant = tRes.rows[0];
        const pRes = await c.query(
          "INSERT INTO tenant_profiles (school_id, prov_id, ward_id, school_levels, allow_cross_campus, allow_cross_level_proctor, proctor_rules_json, updated_by) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb,$8) RETURNING *",
          [tenant.school_id, data.prov_id, data.ward_id, JSON.stringify(data.school_levels), data.allow_cross_campus, data.allow_cross_level_proctor, JSON.stringify(data.proctor_rules_json), actorUid || ""]
        );
        const cmRes = await c.query(
          "INSERT INTO school_campuses (school_id, campus_id, campus_code, campus_name, address, is_main, is_active, sort_order) VALUES ($1,'CS1','CS1',$2,$3,TRUE,TRUE,0) RETURNING *",
          [tenant.school_id, data.main_campus_name, data.main_campus_address]
        );
        return makeSchoolView(tenant, pRes.rows[0], cmRes.rows);
      });
    },
    async listSchools() {
      return withPlatformTx(async (c) => {
        const tRows = (await c.query("SELECT * FROM tenants ORDER BY created_at ASC")).rows;
        const pRows = (await c.query("SELECT * FROM tenant_profiles")).rows;
        const cmRows = (await c.query("SELECT * FROM school_campuses ORDER BY sort_order ASC, campus_id ASC")).rows;
        const pMap = new Map(pRows.map(r => [r.school_id, r]));
        const cmMap = new Map();
        for (const cm of cmRows) {
          if (!cmMap.has(cm.school_id)) cmMap.set(cm.school_id, []);
          cmMap.get(cm.school_id).push(cm);
        }
        return tRows.map(t => makeSchoolView(t, pMap.get(t.school_id), cmMap.get(t.school_id) || []));
      });
    },
    async updateSchoolProfile(actorUid, schoolId, patch) {
      return withPlatformTx(async (c) => {
        const tRes = await c.query("SELECT * FROM tenants WHERE school_id = $1", [schoolId]);
        if (tRes.rows.length === 0) throw new Error("SCHOOL_NOT_FOUND");
        const prevRes = await c.query("SELECT * FROM tenant_profiles WHERE school_id = $1", [schoolId]);
        const prev = prevRes.rows[0] || {};
        const levels = patch.school_levels !== undefined ? normalizeSchoolLevels(patch.school_levels) : (prev.school_levels || ["LOWER_SECONDARY"]);
        const provId = patch.prov_id !== undefined ? String(patch.prov_id).trim() : (prev.prov_id || "");
        const wardId = patch.ward_id !== undefined ? String(patch.ward_id).trim() : (prev.ward_id || "");
        const crossCamp = patch.allow_cross_campus !== undefined ? Boolean(patch.allow_cross_campus) : Boolean(prev.allow_cross_campus);
        const crossLv = patch.allow_cross_level_proctor !== undefined ? Boolean(patch.allow_cross_level_proctor) : Boolean(prev.allow_cross_level_proctor);
        const prJson = patch.proctor_rules_json !== undefined ? normalizeProctorRules(patch.proctor_rules_json) : (prev.proctor_rules_json || normalizeProctorRules({}));
        const pRes = await c.query(
          "INSERT INTO tenant_profiles (school_id, prov_id, ward_id, school_levels, allow_cross_campus, allow_cross_level_proctor, proctor_rules_json, updated_by, updated_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb,$8,NOW()) ON CONFLICT (school_id) DO UPDATE SET prov_id=EXCLUDED.prov_id, ward_id=EXCLUDED.ward_id, school_levels=EXCLUDED.school_levels, allow_cross_campus=EXCLUDED.allow_cross_campus, allow_cross_level_proctor=EXCLUDED.allow_cross_level_proctor, proctor_rules_json=EXCLUDED.proctor_rules_json, updated_by=EXCLUDED.updated_by, updated_at=NOW() RETURNING *",
          [schoolId, provId, wardId, JSON.stringify(levels), crossCamp, crossLv, JSON.stringify(prJson), actorUid || ""]
        );
        const cmRes = await c.query("SELECT * FROM school_campuses WHERE school_id = $1 ORDER BY sort_order ASC, campus_id ASC", [schoolId]);
        return makeSchoolView(tRes.rows[0], pRes.rows[0], cmRes.rows);
      });
    },
    async upsertCampus(schoolId, input) {
      const d = validateCampusInput(input);
      return withSchoolTx(schoolId, async (c) => {
        if (d.is_main) await c.query("UPDATE school_campuses SET is_main = FALSE WHERE school_id = $1", [schoolId]);
        const res = await c.query(
          "INSERT INTO school_campuses (school_id, campus_id, campus_code, campus_name, address, is_main, is_active, sort_order, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()) ON CONFLICT (school_id, campus_id) DO UPDATE SET campus_code=EXCLUDED.campus_code, campus_name=EXCLUDED.campus_name, address=EXCLUDED.address, is_main=EXCLUDED.is_main, is_active=EXCLUDED.is_active, sort_order=EXCLUDED.sort_order, updated_at=NOW() RETURNING *",
          [schoolId, d.campus_id, d.campus_code, d.campus_name, d.address, d.is_main, d.is_active, d.sort_order]
        );
        return res.rows[0];
      });
    },
    async listCampuses(schoolId) {
      return withSchoolTx(schoolId, async (c) => {
        return (await c.query("SELECT * FROM school_campuses WHERE school_id = $1 ORDER BY sort_order ASC, campus_id ASC", [schoolId])).rows;
      });
    },
    async setFeatureFlagRule(actorUid, input) {
      const r = validateFeatureFlagRuleInput(input);
      return withPlatformTx(async (c) => {
        const res = await c.query(
          "INSERT INTO feature_flag_policies (scope_level, scope_id, school_id, feature_key, rule_state, note, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT (scope_level, scope_id, feature_key) DO UPDATE SET school_id=EXCLUDED.school_id, rule_state=EXCLUDED.rule_state, note=EXCLUDED.note, updated_by=EXCLUDED.updated_by, updated_at=NOW() RETURNING *",
          [r.scope_level, r.scope_id, r.school_id, r.feature_key, r.rule_state, r.note, actorUid || ""]
        );
        return res.rows[0];
      });
    },
    async listFeatureFlagRules() {
      return withPlatformTx(async (c) => {
        return (await c.query("SELECT * FROM feature_flag_policies ORDER BY scope_level, scope_id, feature_key")).rows;
      });
    },
    async getEffectiveFeatures(ctx) {
      return withSchoolTx(ctx.school_id, async (c) => {
        const pRes = await c.query("SELECT prov_id, ward_id FROM tenant_profiles WHERE school_id = $1", [ctx.school_id]);
        const profile = pRes.rows[0] || {};
        const rules = (await c.query("SELECT scope_level, scope_id, feature_key, rule_state FROM feature_flag_policies")).rows;
        return resolveAllFeatures({
          prov_id: ctx.prov_id || profile.prov_id || "",
          ward_id: ctx.ward_id || profile.ward_id || "",
          school_id: ctx.school_id,
          uid: ctx.uid || ""
        }, rules);
      });
    }
  };
}
