// EduShield v7.2 — Encrypted LAN Campus Relay Server
// Nguyen tac:
// 1. Tai truoc goi ma hoa tu Cloud -> MU 100% (khong doc duoc de khi chua co khoa DEK)
// 2. Gio G chi nhan dung khoa DEK (~44B base64) qua WAN/4G -> giai ma CHI trong RAM
// 3. Mat mang WAN 100% -> van phat de, luu nhap & thu bai qua LAN, ky bien lai SHA-256
// 4. Co mang WAN lai -> dong bo lo bai da ky ve Cloud Core doi soat & cham diem

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import {
  sha256Hex,
  canonicalJson,
  decryptCipherWithDek,
  buildForensicWatermark
} from "../../cloud-core/src/crypto.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type"
};

function jsonRes(res, status, data) {
  res.writeHead(status, { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

export function createCampusRelayServer({
  relayId = "relay_campus_01",
  cloudBaseUrl = process.env.CLOUD_CORE_URL || "http://127.0.0.1:8787",
  dataDir = process.env.RELAY_DATA_DIR || ""
} = {}) {
  // Kho dem cuc bo: chi chua goi ma hoa mù (cipher_blob)
  const cachedEnvelopes = new Map();
  const roomCodeIndex = new Map(); // ROOM_CODE (ES-XXXX) -> vault_id  // `${vault_id}:${shift_no}` -> encrypted meta + envelope
  // Chi luu ban giai ma trong RAM khi da nhan khoa DEK gio G (khong ghi plaintext ra o cung)
  const ramUnlocked = new Map();      // `${vault_id}:${shift_no}` -> { school_id, policy_snapshot, pack }
  const lanSessions = new Map();      // session_id -> session
  const syncQueue = [];               // cac bai nop da ky SHA-256 cho dong bo len Cloud
  const walFile = dataDir ? path.join(dataDir, `${relayId}_sync_wal.ndjson`) : "";
  function appendWal(entry) {
    if (!walFile) return;
    fs.mkdirSync(path.dirname(walFile), { recursive: true });
    const fd = fs.openSync(walFile, "a");
    try {
      fs.writeSync(fd, JSON.stringify(entry) + "\n", null, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  if (walFile && fs.existsSync(walFile)) {
    const byReceipt = new Map();
    const lines = fs.readFileSync(walFile, "utf8").split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line);
        if (rec.type === "ENQUEUE" && rec.relay_receipt_sha256 && !byReceipt.has(rec.relay_receipt_sha256)) {
          const item = { payload: rec.payload, relay_receipt_sha256: rec.relay_receipt_sha256, synced: false };
          byReceipt.set(rec.relay_receipt_sha256, item);
          syncQueue.push(item);
        } else if (rec.type === "SYNCED" && rec.relay_receipt_sha256 && byReceipt.has(rec.relay_receipt_sha256)) {
          byReceipt.get(rec.relay_receipt_sha256).synced = true;
        }
      } catch {}
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const p = url.pathname;
      const m = req.method || "GET";
      if (m === "OPTIONS") { res.writeHead(204, CORS_HEADERS); return res.end(); }

      if (m === "GET" && p === "/lan/health") {
        return jsonRes(res, 200, {
          ok: true,
          relay_id: relayId,
          prefetched_shifts: cachedEnvelopes.size,
          unlocked_in_ram: ramUnlocked.size,
          wal_enabled: Boolean(walFile),
          pending_sync_submissions: syncQueue.filter(x => !x.synced).length
        });
      }

      // 1. Tai truoc goi ma hoa tu Cloud (truc gio thi 30-60p) — MU 100%
      if (m === "POST" && p === "/lan/admin/prefetch") {
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const resp = await fetch(`${cloudBaseUrl}/v1/relay/vaults/${body.vault_id}/encrypted-pack?shift_no=${shiftNo}`, {
          headers: { Authorization: `Bearer ${body.cloud_token}` }
        });
        const data = await resp.json();
        if (!resp.ok) return jsonRes(res, resp.status, data);
        cachedEnvelopes.set(`${body.vault_id}:${shiftNo}`, data);
        const rc = String(data.room_code || body.room_code || "").trim().toUpperCase();
        if (rc) roomCodeIndex.set(rc, body.vault_id);
        return jsonRes(res, 200, {
          ok: true,
          blind_cached: true,
          vault_id: body.vault_id,
          room_code: rc || null,
          shift_no: shiftNo,
          cipher_sha256: data.envelope && data.envelope.cipher_sha256
        });
      }

      // 2. Gio G: nhan dung chuoi khoa DEK (~44B) tu Cloud (hoac qua 4G) -> giai ma trong RAM
      if (m === "POST" && p === "/lan/admin/unlock-key") {
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        const keyId = `${body.vault_id}:${shiftNo}`;
        const cached = cachedEnvelopes.get(keyId);
        if (!cached) return jsonRes(res, 404, { error: "SHIFT_NOT_PREFETCHED" });

        let dekB64 = body.dek_b64;
        let keyPayloadBytes = 0;
        if (!dekB64) {
          const resp = await fetch(`${cloudBaseUrl}/v1/relay/vaults/${body.vault_id}/release-key`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${body.cloud_token}`
            },
            body: JSON.stringify({ shift_no: shiftNo, relay_id: relayId })
          });
          const rawText = await resp.text();
          keyPayloadBytes = Buffer.byteLength(rawText, "utf8");
          const data = JSON.parse(rawText);
          if (!resp.ok) return jsonRes(res, resp.status, data);
          dekB64 = data.dek_b64;
        }

        const decryptedPack = decryptCipherWithDek(dekB64, cached.envelope, cached.school_id);
        ramUnlocked.set(keyId, {
          school_id: cached.school_id,
          room_code: cached.room_code || null,
          policy_snapshot: cached.policy_snapshot,
          pack: decryptedPack
        });
        return jsonRes(res, 200, {
          ok: true,
          unlocked_in_ram: true,
          key_payload_bytes: keyPayloadBytes,
          exam_codes: decryptedPack.codes.map(c => c.exam_code)
        });
      }

      // 3. Phong thi LAN — HOAT DONG 100% KHI DUT MANG WAN (0 GOI RA INTERNET)
      if (m === "POST" && p === "/lan/sessions/start") {
        const body = await readJsonBody(req);
        const shiftNo = Number(body.shift_no ?? 1);
        let vid = String(body.vault_id || "").trim();
        const rc = String(body.room_code || (/^ES-[A-Z0-9]{4}$/i.test(vid) ? vid : "")).trim().toUpperCase();
        if (rc && roomCodeIndex.has(rc)) vid = roomCodeIndex.get(rc);
        body.vault_id = vid;
        const unlocked = ramUnlocked.get(`${vid}:${shiftNo}`);
        if (!unlocked) return jsonRes(res, 403, { error: "SHIFT_LOCKED_NO_KEY" });

        const codes = unlocked.pack.codes;
        const codeIdx = Math.abs(parseInt(sha256Hex(body.student_sbd).slice(0, 8), 16)) % codes.length;
        const chosen = codes[codeIdx];
        const sessionId = crypto.randomUUID();
        const leaseId = crypto.randomUUID();
        const watermark = buildForensicWatermark(unlocked.school_id, body.vault_id, shiftNo, body.student_sbd, sessionId);
        const phachId = "PH-" + sha256Hex(`${unlocked.school_id}|${sessionId}|${body.student_sbd}`).slice(0, 8).toUpperCase();

        lanSessions.set(sessionId, {
          session_id: sessionId,
          vault_id: body.vault_id,
          shift_no: shiftNo,
          exam_code: chosen.exam_code,
          student_sbd: body.student_sbd,
          class_id: body.class_id || "LAN",
          lease_id: leaseId,
          watermark_code: watermark,
          phach_id: phachId,
          draft_answers: {},
          draft_essay_answers: {},
          status: "ACTIVE",
          started_at: new Date().toISOString()
        });

        return jsonRes(res, 201, {
          ok: true,
          served_via: "CAMPUS_RELAY_LAN",
          session_id: sessionId,
          lease_id: leaseId,
          exam_code: chosen.exam_code,
          room_code: unlocked.room_code || rc || "",
          duration_min: Number((unlocked.policy_snapshot && unlocked.policy_snapshot.duration_min) || 45),
          server_deadline_ms: Date.now() + Number((unlocked.policy_snapshot && unlocked.policy_snapshot.duration_min) || 45) * 60000,
          phach_id: phachId,
          watermark_code: watermark,
          questions: chosen.clean_questions
        });
      }

      if (m === "POST" && /^\/lan\/sessions\/[^/]+\/heartbeat$/.test(p)) {
        const sid = p.split("/")[3];
        const sess = lanSessions.get(sid);
        if (!sess) return jsonRes(res, 404, { error: "LAN_SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.lease_id !== body.lease_id) return jsonRes(res, 409, { error: "LEASE_MISMATCH" });
        sess.draft_answers = { ...sess.draft_answers, ...(body.draft_answers || {}) };
        if (body.draft_essay_answers && typeof body.draft_essay_answers === "object") sess.draft_essay_answers = { ...(sess.draft_essay_answers || {}), ...body.draft_essay_answers };
        return jsonRes(res, 200, { ok: true, saved_offline: true });
      }

      if (m === "POST" && /^\/lan\/sessions\/[^/]+\/submit$/.test(p)) {
        const sid = p.split("/")[3];
        const sess = lanSessions.get(sid);
        if (!sess) return jsonRes(res, 404, { error: "LAN_SESSION_NOT_FOUND" });
        const body = await readJsonBody(req);
        if (sess.lease_id !== body.lease_id) return jsonRes(res, 409, { error: "LEASE_MISMATCH" });

        if (sess.status === "SUBMITTED_OFFLINE" && sess.last_receipt) {
          return jsonRes(res, 200, { ok: true, idempotent: true, queued_for_cloud_sync: true, phach_id: sess.phach_id, relay_receipt_sha256: sess.last_receipt, submitted_at: sess.submitted_at });
        }
        const finalAnswers = { ...sess.draft_answers, ...(body.answers || {}) };
        const finalEssays = { ...(sess.draft_essay_answers || {}), ...(body.essay_answers || {}) };
        const submittedAt = new Date().toISOString();
        sess.status = "SUBMITTED_OFFLINE";
        sess.submitted_at = submittedAt;

        const recordPayload = {
          relay_id: relayId,
          session_id: sess.session_id,
          vault_id: sess.vault_id,
          shift_no: sess.shift_no,
          exam_code: sess.exam_code,
          student_sbd: sess.student_sbd,
          class_id: sess.class_id,
          answers: finalAnswers,
          submitted_at: submittedAt
        };
        if (Object.keys(finalEssays).length > 0) recordPayload.essay_answers = finalEssays;
        const relay_receipt_sha256 = sha256Hex(canonicalJson(recordPayload));
        sess.last_receipt = relay_receipt_sha256;
        syncQueue.push({ payload: recordPayload, relay_receipt_sha256, synced: false });
        appendWal({ type: "ENQUEUE", payload: recordPayload, relay_receipt_sha256, ts: submittedAt });

        return jsonRes(res, 200, {
          ok: true,
          queued_for_cloud_sync: true,
          phach_id: sess.phach_id,
          relay_receipt_sha256,
          submitted_at: submittedAt
        });
      }

      // 4. Co mang WAN tro lai -> Dong bo lo bai da ky SHA-256 len Cloud Core
      if (m === "POST" && p === "/lan/admin/sync-to-cloud") {
        const body = await readJsonBody(req);
        const pending = syncQueue.filter(x => !x.synced && (!body.vault_id || x.payload.vault_id === body.vault_id));
        const resp = await fetch(`${cloudBaseUrl}/v1/relay/sync-submissions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${body.cloud_token}`
          },
          body: JSON.stringify({
            relay_id: relayId,
            vault_id: body.vault_id,
            records: pending.map(x => ({ payload: x.payload, relay_receipt_sha256: x.relay_receipt_sha256 }))
          })
        });
        const data = await resp.json();
        if (!resp.ok) return jsonRes(res, resp.status, data);
        pending.forEach(x => { x.synced = true; appendWal({ type: "SYNCED", relay_receipt_sha256: x.relay_receipt_sha256, ts: new Date().toISOString() }); });
        return jsonRes(res, 200, { ok: true, synced_count: pending.length, cloud_result: data });
      }

      return jsonRes(res, 404, { error: "NOT_FOUND" });
    } catch (err) {
      return jsonRes(res, 500, { error: err.message || "RELAY_ERROR" });
    }
  });

  server.__debugState = () => ({ cachedEnvelopes, ramUnlocked, syncQueue });
  return server;
}

const isDirect = process.argv[1] && process.argv[1].endsWith("relay-server.js");
if (isDirect) {
  const port = Number(process.env.PORT || 8790);
  const srv = createCampusRelayServer();
  srv.listen(port, "0.0.0.0", () => {
    console.log(`[EduShield Campus Relay v7.2] LAN listening on http://0.0.0.0:${port}`);
  });
}