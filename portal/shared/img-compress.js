export async function compressImageDataUrl(dataUrl, maxWidth = 1100, quality = 0.82) {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return dataUrl;
  if (/^data:image\/(svg\+xml|gif);/i.test(dataUrl)) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") return dataUrl;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });
    const w = img.naturalWidth || img.width || 0, h = img.naturalHeight || img.height || 0;
    if (!w || !h) return dataUrl;
    const scale = w > maxWidth ? (maxWidth / w) : 1;
    const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
    const cv = document.createElement("canvas");
    cv.width = tw; cv.height = th;
    const ctx = cv.getContext("2d");
    if (!ctx) return dataUrl;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);
    const out = cv.toDataURL("image/jpeg", quality);
    if (!out || !out.startsWith("data:image/")) return dataUrl;
    return (out.length < dataUrl.length || scale < 1) ? out : dataUrl;
  } catch { return dataUrl; }
}

export async function compressImageBlob(blob, maxWidth = 1100, quality = 0.82) {
  const rawUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ""));
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
  const dataUrl = await compressImageDataUrl(rawUrl, maxWidth, quality);
  const origKB = Math.max(1, Math.round((rawUrl.length * 0.75) / 1024));
  const newKB  = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
  return { dataUrl, origKB, newKB, savedPct: origKB > 0 ? Math.max(0, Math.round(((origKB - newKB) / origKB) * 100)) : 0 };
}