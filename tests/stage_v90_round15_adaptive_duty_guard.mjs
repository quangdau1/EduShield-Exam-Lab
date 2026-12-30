// EduShield v9.0 — Round 15: Adaptive Duty Guard (1-3 Proctors/Room, 5-Tier Allocation, Zero Duplicate Proctor)
import assert from "node:assert/strict";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { requiredProctorsForHeadcount, planAdaptiveProctorDuties } from "../services/cloud-core/src/modules/council/adaptive-duty-guard.js";

const JWT_SECRET = "v90-r15-council-secret";

async function main() {
  // Unit checks: 1-3 proctors/room + 5-tier policy enforcement
  const rules = { small_max: 12, large_min: 31, small_count: 1, standard_count: 2, large_count: 3 };
  assert.equal(requiredProctorsForHeadcount(9, rules), 1);
  assert.equal(requiredProctorsForHeadcount(24, rules), 2);
  assert.equal(requiredProctorsForHeadcount(36, rules), 3);

  const plan = planAdaptiveProctorDuties({
    policy: { allow_cross_campus: false, allow_cross_level_proctor: false, proctor_rules_json: rules },
    rooms: [
      { room_id: "P01", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "TOAN", student_count: 10 },
      { room_id: "P02", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "TOAN", student_count: 24 },
      { room_id: "P03", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "TOAN", student_count: 35 }
    ],
    staffPool: [
      { uid: "gv-toan-1", name: "GV Toan", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "TOAN" },
      { uid: "gv-van-1", name: "GV Van", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "VAN" },
      { uid: "gv-anh-1", name: "GV Anh", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "ANH" },
      { uid: "gv-ly-1",  name: "GV Ly",  campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "LY" },
      { uid: "gv-hoa-1", name: "GV Hoa", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "HOA" },
      { uid: "gv-su-1",  name: "GV Su",  campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "SU" },
      { uid: "gv-dia-1", name: "GV Dia", campus_id: "CS1", level: "LOWER_SECONDARY", subject_code: "DIA" },
      { uid: "gv-cs2-1", name: "GV CS2", campus_id: "CS2", level: "LOWER_SECONDARY", subject_code: "DIA" }
    ]
  });
  assert.equal(plan.total_assigned, 6);
  assert.equal(plan.warnings_count, 0, "Cross-subject CS1 staff should satisfy all 3 rooms with zero warnings");
  const allUids = plan.assignments.flatMap(r => r.assigned.map(a => a.proctor_uid));
  assert.equal(new Set(allUids).size, allUids.length, "Zero duplicate proctors in same shift");
  assert.equal(allUids.includes("gv-cs2-1"), false, "Cross-campus disallowed must not pull CS2 teacher");
  assert.equal(allUids.includes("gv-toan-1"), false, "Same-subject teacher avoided when diff-subject exists");

  // HTTP E2E check
  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const tkBoard = signJwt({ uid: "bd-1", school_id: "00000000-0000-4000-8000-000000000001", scopes: ["exam_board"] }, JWT_SECRET, 3600);
    const tkProctor = signJwt({ uid: "pr-1", school_id: "00000000-0000-4000-8000-000000000001", scopes: ["proctor"] }, JWT_SECRET, 3600);
    const r403 = await fetch(base + "/v1/council/proctor-plan", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tkProctor }, body: "{}" });
    assert.equal(r403.status, 403);
    const r200 = await fetch(base + "/v1/council/proctor-plan", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + tkBoard },
      body: JSON.stringify({ rooms: [{ room_id: "P01", campus_id: "CS1", subject_code: "TOAN", student_count: 20 }], staffPool: [{ uid: "g1", campus_id: "CS1", subject_code: "VAN" }, { uid: "g2", campus_id: "CS1", subject_code: "ANH" }] })
    });
    assert.equal(r200.status, 200);
    const d = await r200.json();
    assert.equal(d.plan.total_assigned, 2);
    console.log("R15_ADAPTIVE_DUTY_GUARD: PASS (1-3 proctors/room, 5-tier policy, zero conflict, HTTP E2E)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main();
