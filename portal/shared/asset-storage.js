import { db, ref, get, set } from "./firebase-core.js";

const BLANK_GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const memCache = new Map();
const pendingCache = new Map();
export const ASSET_STORAGE_MODE = "rtdb";

async function shortHashHex(str) {
  try {
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
    }
  } catch {}
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, "0") + "_" + str.length;
}

export async function storeSingleAsset(dataUrl, uid = "") {
  const s = String(dataUrl || "");
  if (!s.startsWith("data:image/") || s.length < 2500) return { assetId: "", src: s };
  const assetId = "a_" + await shortHashHex(s);
  if (!memCache.has(assetId)) {
    memCache.set(assetId, s);
    try {
      const r = ref(db, "mobile_assets/" + assetId);
      const snap = await get(r);
      if (!snap.exists()) {
        await set(r, { data: s, bytes: s.length, created_by: uid || "", created_at: Date.now() });
      }
    } catch (e) {
      console.warn("Khong luu duoc mobile_assets, giu inline:", e);
      return { assetId: "", src: s };
    }
  }
  return { assetId, src: s };
}

export async function offloadHtmlAssets(html, uid = "") {
  const srcHtml = String(html || "");
  if (!srcHtml.includes("data:image/")) return { html: srcHtml, assetIds: [] };
  const re = /<img\b([^>]*?)\bsrc="(data:image\/[^"]+)"([^>]*?)>/gi;
  const matches = [...srcHtml.matchAll(re)];
  if (!matches.length) return { html: srcHtml, assetIds: [] };

  let out = srcHtml;
  const assetIds = [];
  for (const m of matches) {
    const full = m[0], pre = m[1] || "", dataUrl = m[2], post = m[3] || "";
    if (dataUrl.length < 2500) continue;
    const saved = await storeSingleAsset(dataUrl, uid);
    if (saved.assetId) {
      assetIds.push(saved.assetId);
      const cleanPre = pre.replace(/\bdata-es-asset="[^"]*"/gi, "");
      const cleanPost = post.replace(/\bdata-es-asset="[^"]*"/gi, "");
      const repl = '<img' + cleanPre + ' src="' + BLANK_GIF + '" data-es-asset="' + saved.assetId + '"' + cleanPost + '>';
      out = out.replace(full, () => repl);
    }
  }
  return { html: out, assetIds: [...new Set(assetIds)] };
}

export async function offloadQuestionAssets(q, uid = "") {
  const clone = JSON.parse(JSON.stringify(q));
  const ids = new Set(Array.isArray(clone.asset_ids) ? clone.asset_ids : []);
  const run = async str => {
    const r = await offloadHtmlAssets(str, uid);
    r.assetIds.forEach(x => ids.add(x));
    return r.html;
  };
  if (clone.stem_html) clone.stem_html = await run(clone.stem_html);
  if (clone.hdg) clone.hdg = await run(clone.hdg);
  if (clone.essay_rubric) clone.essay_rubric = await run(clone.essay_rubric);
  if (Array.isArray(clone.options)) {
    for (let i = 0; i < clone.options.length; i++) clone.options[i] = await run(clone.options[i]);
  }
  if (Array.isArray(clone.tf_statements)) {
    for (let i = 0; i < clone.tf_statements.length; i++) {
      if (clone.tf_statements[i] && clone.tf_statements[i].html) {
        clone.tf_statements[i].html = await run(clone.tf_statements[i].html);
      }
    }
  }
  clone.asset_ids = [...ids];
  return clone;
}

export async function fetchAssetDataUrl(assetId) {
  if (!assetId) return "";
  if (memCache.has(assetId)) return memCache.get(assetId);
  if (pendingCache.has(assetId)) return pendingCache.get(assetId);
  const p = (async () => {
    try {
      const snap = await get(ref(db, "mobile_assets/" + assetId));
      const val = snap.val();
      const url = (val && (val.url || val.data)) ? (val.url || val.data) : "";
      if (url) memCache.set(assetId, url);
      return url;
    } catch {
      return "";
    } finally {
      pendingCache.delete(assetId);
    }
  })();
  pendingCache.set(assetId, p);
  return p;
}

export function hydrateAssetsInElement(rootEl) {
  if (!rootEl) return;
  const imgs = rootEl.querySelectorAll("img[data-es-asset]");
  imgs.forEach(img => {
    const id = img.getAttribute("data-es-asset");
    if (!id || img.dataset.esHydrated === "1") return;
    img.dataset.esHydrated = "1";
    fetchAssetDataUrl(id).then(url => {
      if (url) img.src = url;
    });
  });
}