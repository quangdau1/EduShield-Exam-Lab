// EduShield v8.8 Stage A Gate — Subject Group Isolation & (Subject, Grade) Teaching Scopes
import { extractSubjectGroups, extractTeachingScopes, mapFirebaseProfileToCloudScopes } from "../services/cloud-core/src/firebase-auth.js";

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  [PASS] " + name); }
  else { fail++; console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); }
}

console.log("=== KIEM DINH GIAI DOAN A: PHAN CONG (MON/PHAN MON, KHOI) & TACH NHOM MON ===");

const gvToanTin = {
  roles: { subject_teacher: true },
  scopes: {
    subjects: { TOAN: true, TIN: true },
    teaching_assignments: { "6A": { TOAN: ["core"] }, "8A": { TOAN: ["core"] }, "8B": { TIN: ["core"] } }
  }
};
const g1 = extractSubjectGroups(gvToanTin);
const t1 = extractTeachingScopes(gvToanTin);
check(
  "SA-1: GV day Toan 6, Toan 8, Tin 8 -> dung teaching_scopes [TIN:8, TOAN:6, TOAN:8] (khong lo TOAN:7, TOAN:9, TIN:6)",
  JSON.stringify(g1) === JSON.stringify(["TIN", "TOAN"]) &&
  JSON.stringify(t1) === JSON.stringify(["TIN:8", "TOAN:6", "TOAN:8"]) &&
  !t1.includes("TOAN:7") && !t1.includes("TOAN:9") && !t1.includes("TIN:6"),
  JSON.stringify({ g1, t1 })
);

const gvVatLi = {
  roles: { subject_teacher: true },
  scopes: {
    subjects: { KHTN: true },
    sub_subjects: { vatli: true },
    teaching_assignments: { "8A": { KHTN: ["vatli"] }, "8B": { KHTN: ["vatli"] } }
  }
};
const g2 = extractSubjectGroups(gvVatLi);
const t2 = extractTeachingScopes(gvVatLi);
check(
  "SA-2: To ghep KHTN — GV Vat li 8 chi thuoc nhom KHTN:VATLI & khoi 8 (khong mo KHTN chung, HOA, SINH)",
  JSON.stringify(g2) === JSON.stringify(["KHTN:VATLI"]) &&
  JSON.stringify(t2) === JSON.stringify(["KHTN:VATLI:8"]) &&
  !g2.includes("KHTN") && !g2.includes("KHTN:HOAHOC"),
  JSON.stringify({ g2, t2 })
);

const gvTinOnly = {
  roles: { subject_teacher: true },
  scopes: {
    subjects: { TIN: true },
    teaching_assignments: { "6A": { TIN: ["core"] }, "7B": { TIN: ["core"] } }
  }
};
const g3 = extractSubjectGroups(gvTinOnly);
const t3 = extractTeachingScopes(gvTinOnly);
check(
  "SA-3: To ghep Toan-Tin — GV Tin chi co nhom TIN & [TIN:6, TIN:7] (0 nhom TOAN)",
  JSON.stringify(g3) === JSON.stringify(["TIN"]) &&
  JSON.stringify(t3) === JSON.stringify(["TIN:6", "TIN:7"]) &&
  !g3.includes("TOAN"),
  JSON.stringify({ g3, t3 })
);

const sc1 = mapFirebaseProfileToCloudScopes(gvToanTin);
check(
  "SA-4: Cloud scopes giu du subject + teaching_class cu va bo sung subject_group + teaching_scope moi",
  sc1.some(s => s.type === "subject" && s.target === "TOAN") &&
  sc1.some(s => s.type === "subject_group" && s.target === "TOAN") &&
  sc1.some(s => s.type === "teaching_scope" && s.target === "TOAN:8") &&
  sc1.some(s => s.type === "teaching_scope" && s.target === "TIN:8"),
  JSON.stringify(sc1)
);

console.log(`=== KET QUA GIAI DOAN A: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
