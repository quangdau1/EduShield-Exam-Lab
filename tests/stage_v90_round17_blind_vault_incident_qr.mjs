// EduShield v9.0 — Round 17: Blind Vault Guard, Incident Recovery & A4 QR Essay Manifest
import assert from "node:assert/strict";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { evaluateBlindVaultAccess, computeIncidentRecovery, buildQrSheetManifest } from "../services/cloud-core/src/modules/exam/blind-vault-guard.js";

const JWT_SECRET = "v90-r17-exam-secret";

async function main() {
  assert.equal(evaluateBlindVaultAccess({ vaultStatus: "SEALED", approvalsCount: 1 }).allowed, false);
  assert.equal(evaluateBlindVaultAccess({ vaultStatus: "SEALED", approvalsCount: 0, breakGlassReason: "Mat dien phong 2" }).allowed, true);
  assert.equal(evaluateBlindVaultAccess({ vaultStatus: "RELEASED", approvalsCount: 2 }).allowed, true);

  const now = 1700000000000;
  const rec = computeIncidentRecovery({ action: "RESUME_WITH_EXTENSION", currentDeadlineMs: now + 60000, extensionSec: 300, nowMs: now });
  assert.equal(rec.next_deadline_ms, now + 360000);
  assert.throws(() => computeIncidentRecovery({ action: "RESUME_WITH_EXTENSION", extensionSec: -5 }), /INVALID_EXTENSION_SEC/);

  const created = await createCloudCoreServer({ jwtSecret: JWT_SECRET });
  const server = (created && typeof created.listen === "function") ? created : (created && (created.server || created.httpServer));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const tkProctor = signJwt({ uid: "pr-1", school_id: "00000000-0000-4000-8000-000000000001", scopes: ["proctor"] }, JWT_SECRET, 3600);
    const tkExaminer = signJwt({ uid: "ex-1", school_id: "00000000-0000-4000-8000-000000000001", scopes: ["examiner"] }, JWT_SECRET, 3600);

    const rInc = await fetch(base + "/v1/exam/incident-recovery", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + tkProctor },
      body: JSON.stringify({ session_id: "s-1", action: "PAUSE_INCIDENT" })
    });
    assert.equal(rInc.status, 200);

    const rQr = await fetch(base + "/v1/essays/qr-sheet-manifest", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + tkExaminer },
      body: JSON.stringify({ exam_id: "HK1_TOAN8", sheets: [{ student_code: "HS001", sheet_no: 1 }] })
    });
    assert.equal(rQr.status, 200);
    const qrData = await rQr.json();
    assert.equal(qrData.manifest.total_sheets, 1);
    assert.equal(qrData.manifest.items[0].color_bands.length, 3);

    const unitManifest = buildQrSheetManifest({ schoolId: "sch-1", examId: "EX-1", sheets: [{ student_code: "HS9" }] });
    assert.equal(unitManifest.items[0].sig.length, 16);
    console.log("R17_BLIND_VAULT_INCIDENT_QR: PASS (vault lock, incident extension, QR manifest, HTTP E2E)");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main();
