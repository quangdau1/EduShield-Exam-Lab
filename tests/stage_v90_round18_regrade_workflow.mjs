// EduShield v9.0 — Round 18: Regrade Workflow & Role Guard
import assert from "node:assert/strict";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const JWT_SECRET = "v90-r18-regrade-secret";

async function main() {
  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const sid = "00000000-0000-4000-8000-000000000001";
    const tkUser = signJwt({ uid: "u-1", school_id: sid, scopes: ["examiner"] }, JWT_SECRET, 3600);
    const tkBoard = signJwt({ uid: "b-1", school_id: sid, scopes: ["exam_board"] }, JWT_SECRET, 3600);

    const rCr = await fetch(base + "/v1/regrade/requests", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tkUser },
      body: JSON.stringify({ submission_id: "sub-1", student_id: "HS001", reason: "Kiem tra cau tu luan", score_before: 7.5 })
    });
    assert.equal(rCr.status, 201);
    const reqId = (await rCr.json()).request.request_id;

    const r403 = await fetch(base + "/v1/regrade/requests/" + reqId + "/resolve", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tkUser },
      body: JSON.stringify({ status: "RESOLVED", score_after: 8.25 })
    });
    assert.equal(r403.status, 403);

    const rOk = await fetch(base + "/v1/regrade/requests/" + reqId + "/resolve", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tkBoard },
      body: JSON.stringify({ status: "RESOLVED", score_after: 8.25 })
    });
    assert.equal(rOk.status, 200);
    assert.equal((await rOk.json()).request.score_after, 8.25);
    console.log("R18_REGRADE_WORKFLOW: PASS (create, RBAC 403, board resolve & score delta)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main();
