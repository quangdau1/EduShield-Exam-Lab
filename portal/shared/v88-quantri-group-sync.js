// EduShield v8.8 — Dong bo thanh vien Nhom mon / Phan mon tu quantri.html len Cloud Core (cho dong thuan 100%)
import { db, ref, get } from "./firebase-core.js";
import { CloudCoreClient } from "./cloud-core-client.js";

const $ = id => document.getElementById(id);

function normCode(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

function extractUserGroups(profile) {
  const sc = (profile && profile.scopes) || {};
  const groups = new Set();
  if (sc.teaching_assignments && typeof sc.teaching_assignments === "object") {
    for (const subObj of Object.values(sc.teaching_assignments)) {
      if (!subObj || typeof subObj !== "object") continue;
      for (const [sub, val] of Object.entries(subObj)) {
        if (!val) continue;
        const s = normCode(sub);
        if (!s) continue;
        const arr = Array.isArray(val) ? val : (typeof val === "object" ? Object.keys(val).filter(k => val[k]) : [val]);
        const clean = arr.map(normCode).filter(t => t && t !== "CORE" && t !== "ALL" && t !== "TRUE");
        if (clean.length) clean.forEach(t => groups.add(`${s}:${t}`));
        else groups.add(s);
      }
    }
  }
  const trackToParent = {
    VATLI: "KHTN", VAT_LI: "KHTN", HOAHOC: "KHTN", HOA_HOC: "KHTN", SINHHOC: "KHTN", SINH_HOC: "KHTN",
    LICHSU: "LSDL", LICH_SU: "LSDL", DIALI: "LSDL", DIA_LI: "LSDL"
  };
  const trackedParents = new Set();
  if (sc.sub_subjects && typeof sc.sub_subjects === "object") {
    for (const [tkRaw, v] of Object.entries(sc.sub_subjects)) {
      if (!v) continue;
      const tk = normCode(tkRaw);
      const p = trackToParent[tk];
      if (p) { groups.add(`${p}:${tk}`); trackedParents.add(p); }
      else if (tk) groups.add(tk);
    }
  }
  if (sc.subjects && typeof sc.subjects === "object") {
    for (const [sRaw, v] of Object.entries(sc.subjects)) {
      if (!v) continue;
      const s = normCode(sRaw);
      if (!s) continue;
      const hasTrack = trackedParents.has(s) || [...groups].some(g => g.startsWith(s + ":"));
      if (!hasTrack) groups.add(s);
    }
  }
  return [...groups];
}

function mountGroupSyncButton() {
  const tmBox = $("teachMatrixBox");
  if (!tmBox || $("btnSyncGroupsCloud")) return;
  const row = document.createElement("div");
  row.style.cssText = "margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:flex;gap:10px;align-items:center;flex-wrap:wrap";
  row.innerHTML = `
    <button type="button" id="btnSyncGroupsCloud" class="btn btn-ok btn-sm">☁️ Đồng bộ Nhóm môn & Sĩ số active lên Cloud Core (Tầng 2 đồng thuận 100%)</button>
    <span id="syncGroupsStatus" style="font-size:12.5px;color:#334155"></span>
  `;
  tmBox.appendChild(row);

  $("btnSyncGroupsCloud").addEventListener("click", async () => {
    const stEl = $("syncGroupsStatus");
    stEl.textContent = "Đang xác thực Cloud Core & gom danh sách nhóm môn...";
    try {
      const client = new CloudCoreClient();
      const authRes = await client.ensureFirebaseAuth({ timeoutMs: 4000 });
      if (!authRes.ok) throw new Error(authRes.message || "Chưa đăng nhập Cloud Core");
      const snap = await get(ref(db, "mobile_users"));
      const users = snap.exists() ? snap.val() : {};
      const byGroup = {};
      for (const [uid, u] of Object.entries(users)) {
        if (!u || typeof u !== "object") continue;
        const roles = u.roles || {};
        if (!roles.subject_teacher && !roles.dept_head) continue;
        const gList = extractUserGroups(u);
        for (const sg of gList) {
          if (!byGroup[sg]) byGroup[sg] = [];
          byGroup[sg].push({
            user_uid: uid,
            display_name: u.name || u.email || uid,
            role_in_group: roles.dept_head ? "lead" : "member",
            is_active: u.disabled !== true
          });
        }
      }
      const groupKeys = Object.keys(byGroup).sort();
      if (!groupKeys.length) {
        stEl.innerHTML = '<span style="color:#b45309">⚠️ Chưa có giáo viên nào được phân công môn học.</span>';
        return;
      }
      let totalMem = 0;
      for (const sg of groupKeys) {
        await client.syncSubjectGroupMembers({ subject_group: sg, members: byGroup[sg] });
        totalMem += byGroup[sg].length;
      }
      stEl.innerHTML = `<span style="color:#15803d">✅ Đã đồng bộ <b>${groupKeys.length} Nhóm môn</b> (${groupKeys.join(", ")}) với tổng <b>${totalMem} lượt thành viên</b> lên Cloud Core!</span>`;
    } catch (e) {
      stEl.innerHTML = `<span style="color:#b91c1c">❌ Lỗi đồng bộ: ${e?.message || e}</span>`;
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountGroupSyncButton);
} else {
  mountGroupSyncButton();
}
