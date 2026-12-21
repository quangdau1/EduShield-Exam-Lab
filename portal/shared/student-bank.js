import { db, ref, get, set, update } from "./firebase-core.js";
import { normalizeSbd } from "./excel-io.js";

export function toSbdKey(rawSbd) {
  const clean = normalizeSbd(rawSbd || "").replace(/^sbd_/i, "");
  return clean ? `sbd_${clean}` : "";
}

export function inferGradeFromClass(className) {
  const m = String(className || "").trim().match(/^(\d{1,2})/);
  return m ? m[1] : "";
}

export async function loadStudentBank() {
  const snap = await get(ref(db, "mobile_school/student_bank"));
  return snap.exists() ? snap.val() : {};
}

export function groupStudentBankByClass(bankObj) {
  const byClass = {};
  Object.entries(bankObj || {}).forEach(([k, st]) => {
    if (!st || !st.sbd) return;
    const cls = String(st.class_name || "CHUA_RO").trim().toUpperCase();
    if (!byClass[cls]) byClass[cls] = [];
    byClass[cls].push({
      sbdKey: k,
      sbd: String(st.sbd),
      name: String(st.name || ""),
      dob: String(st.dob || ""),
      class_name: cls,
      grade: String(st.grade || inferGradeFromClass(cls)),
      note: String(st.note || "")
    });
  });
  Object.values(byClass).forEach(arr =>
    arr.sort((a, b) => a.sbd.localeCompare(b.sbd, undefined, { numeric: true }))
  );
  return byClass;
}

export async function saveStudentBankList(studentsArr, mode = "merge") {
  const map = {};
  (studentsArr || []).forEach(st => {
    const sbd = normalizeSbd(st.sbd || "");
    if (!sbd) return;
    const key = toSbdKey(sbd);
    const cls = String(st.class_name || st.cls || st.className || "").trim().toUpperCase();
    map[key] = {
      sbd,
      name: String(st.name || "").trim(),
      dob: String(st.dob || "").trim(),
      class_name: cls,
      grade: String(st.grade || inferGradeFromClass(cls)),
      note: String(st.note || "").trim(),
      updated_at: Date.now()
    };
  });
  if (mode === "replace") {
    await set(ref(db, "mobile_school/student_bank"), map);
  } else if (Object.keys(map).length > 0) {
    await update(ref(db, "mobile_school/student_bank"), map);
  }
  return Object.keys(map).length;
}

export async function generateShortRoomCode(prefixRaw = "KT") {
  const prefix = String(prefixRaw || "KT")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4) || "KT";
  const digits = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  for (let attempt = 0; attempt < 15; attempt++) {
    let tail = "";
    for (let i = 0; i < 3; i++) {
      tail += digits[Math.floor(Math.random() * digits.length)];
    }
    const candidate = `${prefix}-${tail}`;
    const snap = await get(ref(db, `mobile_sessions/${candidate}/meta`));
    if (!snap.exists()) return candidate;
  }
  return `${prefix}-${String(Date.now()).slice(-4)}`;
}

export function buildOwnerMeta(uid, scopeCode, orgId = "") {
  return {
    organizer_scope: scopeCode || "subject_teacher",
    organizer_id: orgId || uid || "",
    owner_uid: uid || "",
    visibility: "owner_only"
  };
}