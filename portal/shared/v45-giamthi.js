const $ = id => document.getElementById(id);
let curFilter = "all";
let html5Qr = null;

function applyGtFilter() {
  const grid = $("stuGrid");
  if (!grid) return;
  const q = (($("gtSearchInp") && $("gtSearchInp").value) || "").trim().toLowerCase();
  [...grid.children].forEach(card => {
    const raw = (card.textContent || "").toLowerCase();
    const cls = (card.className || "").toLowerCase();
    const isLocked = cls.includes("lock") || raw.includes("bị khóa") || raw.includes("mở khóa");
    const isAbsent = cls.includes("absent") || raw.includes("vắng") || raw.includes("chưa vào");
    const isSubmitted = cls.includes("sub") || raw.includes("đã nộp");

    let show = true;
    if (curFilter === "alert") show = isLocked || isAbsent;
    else if (curFilter === "locked") show = isLocked;
    else if (curFilter === "submitted") show = isSubmitted;

    if (show && q) show = raw.includes(q);
    card.classList.toggle("es-flt-hide", !show);
  });
}

document.querySelectorAll("[data-gt-flt]").forEach(btn => {
  btn.addEventListener("click", () => {
    curFilter = btn.dataset.gtFlt || "all";
    document.querySelectorAll("[data-gt-flt]").forEach(b => b.classList.toggle("active-flt", b === btn));
    applyGtFilter();
  });
});
if ($("gtSearchInp")) $("gtSearchInp").addEventListener("input", applyGtFilter);
if ($("btnGtToggleCompact")) {
  $("btnGtToggleCompact").addEventListener("click", () => {
    const g = $("stuGrid");
    if (!g) return;
    const on = g.classList.toggle("compact-grid");
    $("btnGtToggleCompact").textContent = on ? "⊞ Dạng thẻ" : "☰ Bảng gọn";
  });
}
if ($("stuGrid")) {
  new MutationObserver(() => applyGtFilter()).observe($("stuGrid"), { childList: true });
}

async function stopCam() {
  if (html5Qr) {
    try { await html5Qr.stop(); } catch {}
    try { await html5Qr.clear(); } catch {}
    html5Qr = null;
  }
  if ($("btnStopQrCam")) $("btnStopQrCam").classList.add("hidden");
}

if ($("btnStartQrCam")) {
  $("btnStartQrCam").addEventListener("click", async () => {
    if (!window.Html5Qrcode) {
      $("qrCamStatus").textContent = "❌ Chưa tải được thư viện Camera (cần có Internet/HTTPS). Hãy quét bằng app ngoài rồi dán vào ô bên dưới.";
      return;
    }
    await stopCam();
    $("qrCamStatus").textContent = "📷 Đang mở Camera sau... Hãy đưa mã QR ESLAB/ESLAB2 của học sinh vào khung.";
    $("btnStopQrCam").classList.remove("hidden");
    try {
      html5Qr = new window.Html5Qrcode("qrCamReader");
      await html5Qr.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        async (decodedText) => {
          if (!/^ESLAB2?\|/i.test(decodedText.trim())) {
            $("qrCamStatus").textContent = "⚠️ Đã quét thấy mã khác định dạng ESLAB — hãy đưa đúng mã QR bài nộp của học sinh.";
            return;
          }
          $("txtOfflineQr").value = decodedText.trim();
          $("qrCamStatus").textContent = "✅ Đã nhận diện đúng mã QR Offline! Đang ghi nhận bài nộp...";
          await stopCam();
          if ($("btnSubmitOfflineQr")) $("btnSubmitOfflineQr").click();
        },
        () => {}
      );
    } catch (e) {
      $("qrCamStatus").textContent = "❌ Không mở được Camera (" + e.message + "). Hãy cấp quyền Camera cho trình duyệt hoặc dán mã thủ công.";
      await stopCam();
    }
  });
}
if ($("btnStopQrCam")) $("btnStopQrCam").addEventListener("click", stopCam);
if ($("btnCloseOfflineQr")) $("btnCloseOfflineQr").addEventListener("click", stopCam);