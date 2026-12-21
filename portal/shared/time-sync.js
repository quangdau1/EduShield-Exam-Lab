import { db, ref, onValue } from "./firebase-core.js";

let serverOffsetMs = 0;
let synced = false;
let initialized = false;

export function initServerTimeSync(onUpdate) {
  if (initialized) {
    if (typeof onUpdate === "function") onUpdate(serverOffsetMs, synced);
    return;
  }
  initialized = true;
  try {
    onValue(ref(db, ".info/serverTimeOffset"), snap => {
      serverOffsetMs = Number(snap.val() || 0);
      synced = true;
      if (typeof onUpdate === "function") onUpdate(serverOffsetMs, synced);
    });
  } catch {
    synced = false;
  }
}

export function serverNow() {
  return Date.now() + serverOffsetMs;
}

export function getServerOffset() {
  return serverOffsetMs;
}

export function isTimeSynced() {
  return synced;
}

export function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatTimeVN(ts) {
  if (!ts) return "--:--";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function formatDateTimeVN(ts) {
  if (!ts) return "—";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("vi-VN", { hour12: false });
}