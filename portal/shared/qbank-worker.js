// EduShield v7.2 — Web Worker Wrapper cho FastQbankIndex (chay nen khong treo trinh duyet)
import { FastQbankIndex } from "./fast-qbank-index.js";

const index = new FastQbankIndex();

if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage = (ev) => {
    const { id, cmd, payload } = ev.data || {};
    try {
      let result = null;
      if (cmd === "build") result = index.build(payload.questions || []);
      else if (cmd === "query") result = index.query(payload.filters || {});
      else if (cmd === "findNearDuplicates") result = index.findNearDuplicates(payload.threshold ?? 0.78, payload.opts || {});
      self.postMessage({ id, ok: true, result });
    } catch (err) {
      self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
    }
  };
}