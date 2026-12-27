// EduShield v8.6 — Flexible Admission & Submission Queue Gate (0s -> 5+ min, Anti-Cheat ans_hash)
import crypto from "node:crypto";

export const QUEUE_PRESETS = Object.freeze({
  instant:   { preset: "instant",   join_window_sec: 0,   submit_window_sec: 0,   join_rate_per_sec: 28, submit_rate_per_sec: 15, heartbeat_interval_sec: 25 },
  fast_1m:   { preset: "fast_1m",   join_window_sec: 60,  submit_window_sec: 60,  join_rate_per_sec: 24, submit_rate_per_sec: 14, heartbeat_interval_sec: 40 },
  medium_3m: { preset: "medium_3m", join_window_sec: 180, submit_window_sec: 180, join_rate_per_sec: 24, submit_rate_per_sec: 14, heartbeat_interval_sec: 50 },
  large_5m:  { preset: "large_5m",  join_window_sec: 300, submit_window_sec: 300, join_rate_per_sec: 22, submit_rate_per_sec: 13, heartbeat_interval_sec: 60 }
});

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeQueuePolicy(raw = {}) {
  const src = (raw && typeof raw === "object") ? raw : {};
  const presetKey = String(src.preset || "").trim().toLowerCase();
  const base = QUEUE_PRESETS[presetKey] || QUEUE_PRESETS.instant;
  const joinWin = clampNum(src.join_window_sec ?? base.join_window_sec, 0, 600, base.join_window_sec);
  const submitWin = clampNum(src.submit_window_sec ?? base.submit_window_sec, 0, 600, base.submit_window_sec);
  const joinRate = clampNum(src.join_rate_per_sec ?? base.join_rate_per_sec, 1, 200, base.join_rate_per_sec);
  const submitRate = clampNum(src.submit_rate_per_sec ?? base.submit_rate_per_sec, 1, 200, base.submit_rate_per_sec);
  const defaultHb = (joinWin >= 180 || submitWin >= 180) ? 55 : ((joinWin >= 60 || submitWin >= 60) ? 40 : 25);
  const hbSec = clampNum(src.heartbeat_interval_sec ?? defaultHb, 10, 120, defaultHb);
  return {
    preset: presetKey || (joinWin === 0 && submitWin === 0 ? "instant" : "custom"),
    enabled: joinWin > 0 || submitWin > 0,
    join_window_sec: joinWin,
    submit_window_sec: submitWin,
    join_rate_per_sec: joinRate,
    submit_rate_per_sec: submitRate,
    heartbeat_interval_sec: hbSec
  };
}

export function createQueueGate({ secret = "edushield-queue-secret" } = {}) {
  const lanes = new Map();

  function getLane(laneKey) {
    let lane = lanes.get(laneKey);
    if (!lane) {
      lane = { nextSlotMs: 0, seq: 0, lastSeenMs: Date.now(), tickets: new Map(), admittedCount: 0, queuedCount: 0 };
      lanes.set(laneKey, lane);
    }
    lane.lastSeenMs = Date.now();
    if (lane.tickets.size > 15000) {
      const now = Date.now();
      for (const [k, v] of lane.tickets.entries()) {
        if (now > v.expMs) lane.tickets.delete(k);
      }
    }
    if (lanes.size > 200) {
      const cutoff = Date.now() - 2 * 3600 * 1000;
      for (const [lk, lv] of lanes.entries()) {
        if (lk !== laneKey && lv.lastSeenMs < cutoff) lanes.delete(lk);
      }
    }
    return lane;
  }

  function signTicket(payloadObj) {
    const b64 = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", String(secret)).update(b64).digest("base64url");
    return b64 + "." + sig;
  }

  function verifyTicket(token) {
    const s = String(token || "").trim();
    const dot = s.indexOf(".");
    if (dot <= 0) return null;
    const b64 = s.slice(0, dot);
    const sig = s.slice(dot + 1);
    const expected = crypto.createHmac("sha256", String(secret)).update(b64).digest("base64url");
    if (sig.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      return JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    } catch {
      return null;
    }
  }

  function evaluate({ phase, vaultId, shiftNo = 1, actorKey, policyRaw, ticketToken = "", ansHash = "" }) {
    const policy = normalizeQueuePolicy(policyRaw);
    const isJoin = phase === "JOIN";
    const windowSec = isJoin ? policy.join_window_sec : policy.submit_window_sec;
    const rate = isJoin ? policy.join_rate_per_sec : policy.submit_rate_per_sec;

    // Mac dinh 0s -> di thang khong xep hang (tuong thich 100% moi luong cu)
    if (windowSec <= 0) {
      return { admit: true, policy, ticket_verified: false };
    }

    const now = Date.now();
    const laneKey = `${phase}:${vaultId}:${shiftNo}`;
    const actor = String(actorKey || "").trim().toUpperCase();
    const lane = getLane(laneKey);

    // 1. Kiem tra ve da duoc cap truoc do
    if (ticketToken) {
      const parsed = verifyTicket(ticketToken);
      if (parsed && parsed.p === phase && parsed.v === vaultId && String(parsed.a) === actor && now <= parsed.exp) {
        if (now >= parsed.at - 150) {
          lane.tickets.delete(actor);
          lane.admittedCount++;
          const hashMatched = !parsed.ah || (Boolean(ansHash) && parsed.ah === ansHash);
          return {
            admit: true,
            policy,
            from_ticket: true,
            ticket_verified: true,
            hash_matched: hashMatched,
            locked_at_ms: Number(parsed.lk || now),
            position: parsed.pos
          };
        }
        const waitMs = Math.max(300, parsed.at - now);
        return {
          admit: false,
          policy,
          response: {
            ok: true,
            queued: true,
            phase,
            queue_ticket: ticketToken,
            position: parsed.pos,
            wait_ms: waitMs,
            retry_after_sec: Math.max(1, Math.ceil(waitMs / 1000)),
            admit_at_ms: parsed.at,
            locked_at_ms: Number(parsed.lk || now),
            server_now_ms: now,
            window_sec: windowSec,
            message: isJoin
              ? "Đang xếp hàng nhận đề an toàn — đồng hồ làm bài chưa bắt đầu chạy."
              : "Bài làm của em đã được chốt an toàn đúng giờ — đang xếp hàng gửi về Hội đồng thi."
          }
        };
      }
    }

    // 2. Neu hoc sinh dang co ve con han trong lane -> tra lai dung ve do (chong F5/bam dup mat luot)
    const existing = lane.tickets.get(actor);
    if (existing && now <= existing.expMs) {
      if ((!ticketToken ? (now >= existing.admitAtMs - 150) : (now >= existing.admitAtMs))) {
        lane.tickets.delete(actor);
        lane.admittedCount++;
        const hashMatched = !existing.ansHash || (Boolean(ansHash) && existing.ansHash === ansHash);
        return {
          admit: true,
          policy,
          from_ticket: true,
          ticket_verified: true,
          hash_matched: hashMatched,
          locked_at_ms: existing.lockedAtMs,
          position: existing.position
        };
      }
      const waitMs = Math.max(300, existing.admitAtMs - now);
      return {
        admit: false,
        policy,
        response: {
          ok: true,
          queued: true,
          phase,
          queue_ticket: existing.token,
          position: existing.position,
          wait_ms: waitMs,
          retry_after_sec: Math.max(1, Math.ceil(waitMs / 1000)),
          admit_at_ms: existing.admitAtMs,
          locked_at_ms: existing.lockedAtMs,
          server_now_ms: now,
          window_sec: windowSec,
          message: isJoin
            ? "Đang xếp hàng nhận đề an toàn — đồng hồ làm bài chưa bắt đầu chạy."
            : "Bài làm của em đã được chốt an toàn đúng giờ — đang xếp hàng gửi về Hội đồng thi."
        }
      };
    }

    // 3. Cap luot moi theo nhip an toan (khong kep don cuoi cua so -> triet tieu Thundering Herd dot 2)
    const stepMs = Math.max(15, Math.ceil(1000 / Math.max(1, rate)));
    const admitAtMs = Math.max(now, lane.nextSlotMs);
    lane.nextSlotMs = admitAtMs + stepMs;
    lane.seq++;

    const waitMs = admitAtMs - now;
    if (waitMs <= 250) {
      lane.admittedCount++;
      return { admit: true, policy, ticket_verified: false, locked_at_ms: now, position: lane.seq };
    }

    // Ve co hieu luc rong (+300s sau admitAtMs) de dien thoai ngu dong bat lai van vao duoc ngay
    const expMs = admitAtMs + Math.max(300000, windowSec * 1000);
    const payload = {
      p: phase,
      v: vaultId,
      s: shiftNo,
      a: actor,
      pos: lane.seq,
      at: admitAtMs,
      lk: now,
      ah: ansHash || "",
      exp: expMs
    };
    const token = signTicket(payload);
    lane.queuedCount++;
    lane.tickets.set(actor, { token, position: lane.seq, admitAtMs, lockedAtMs: now, ansHash: ansHash || "", expMs });

    return {
      admit: false,
      policy,
      response: {
        ok: true,
        queued: true,
        phase,
        queue_ticket: token,
        position: lane.seq,
        wait_ms: waitMs,
        retry_after_sec: Math.max(1, Math.ceil(waitMs / 1000)),
        admit_at_ms: admitAtMs,
        locked_at_ms: now,
        server_now_ms: now,
        window_sec: windowSec,
        message: isJoin
          ? "Đang xếp hàng nhận đề an toàn — đồng hồ làm bài chưa bắt đầu chạy."
          : "Bài làm của em đã được chốt an toàn đúng giờ — đang xếp hàng gửi về Hội đồng thi."
      }
    };
  }

  function getStatus(vaultId, shiftNo = 1) {
    const now = Date.now();
    const readLane = (phase) => {
      const l = lanes.get(`${phase}:${vaultId}:${shiftNo}`);
      if (!l) return { waiting: 0, admitted: 0, estimated_wait_sec: 0 };
      let waiting = 0;
      for (const t of l.tickets.values()) if (t.admitAtMs > now && t.expMs > now) waiting++;
      return {
        waiting,
        admitted: l.admittedCount,
        estimated_wait_sec: Math.max(0, Math.ceil((l.nextSlotMs - now) / 1000))
      };
    };
    return {
      vault_id: vaultId,
      shift_no: shiftNo,
      server_now_ms: now,
      join_queue: readLane("JOIN"),
      submit_queue: readLane("SUBMIT")
    };
  }

  function resetVault(vaultId) {
    for (const k of [...lanes.keys()]) {
      if (k.includes(`:${vaultId}:`)) lanes.delete(k);
    }
  }

  return { evaluate, getStatus, resetVault, verifyTicket };
}
