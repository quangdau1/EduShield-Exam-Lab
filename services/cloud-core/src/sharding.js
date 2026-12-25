// EduShield v7.2 — Multi-Tenant Cell/Shard Bulkhead Router (>20 truong / cap Phong-So)
import { MemoryRlsStore } from "./store-rls.js";

export class TenantShardRouter {
  constructor(storeFactory = () => new MemoryRlsStore()) {
    this.storeFactory = storeFactory;
    this.cells = new Map();       // cell_id -> store instance (vach ngan vat ly doc lap)
    this.registry = new Map();    // school_id -> { cell_id, region_code, registered_at }
  }

  registerTenant(schoolId, cellId = "cell_01", regionCode = "vn-hanoi") {
    const sid = String(schoolId || "").trim();
    const cid = String(cellId || "cell_01").trim();
    if (!sid) throw new Error("Missing schoolId");
    if (!this.cells.has(cid)) {
      this.cells.set(cid, this.storeFactory(cid));
    }
    this.registry.set(sid, { school_id: sid, cell_id: cid, region_code: regionCode, registered_at: new Date().toISOString() });
    return this.registry.get(sid);
  }

  getCellIdForSchool(schoolId) {
    const rec = this.registry.get(String(schoolId || ""));
    return rec ? rec.cell_id : null;
  }

  getStoreForSchool(schoolId) {
    const cid = this.getCellIdForSchool(schoolId);
    if (!cid) throw Object.assign(new Error(`Tenant ${schoolId} is not registered in any shard cell`), { status: 404 });
    return this.cells.get(cid);
  }

  getCellStats() {
    const out = {};
    for (const [cid, st] of this.cells.entries()) {
      const tenants = [...this.registry.values()].filter(r => r.cell_id === cid).map(r => r.school_id);
      out[cid] = {
        cell_id: cid,
        tenant_count: tenants.length,
        tenants,
        qbank_count: st.qbankMeta ? st.qbankMeta.size : 0,
        vault_count: st.vaults ? st.vaults.size : 0
      };
    }
    return out;
  }
}