import { SCHEMA_VERSION, verifyEspkg, hydrateAssetsInHtml } from "./schema-v2.js";

const PRECHECK_ORIGIN = "https://edushield-precheck-edu.web.app";
const PRECHECK_EMBED_URL = PRECHECK_ORIGIN + "/?mode=embed";
const byId = id => document.getElementById(id);

function getCurrentBranchLabel() {
  const g = byId("bGrade") ? byId("bGrade").value : "";
  const s = byId("bSubject") && byId("bSubject").selectedOptions[0] ? byId("bSubject").selectedOptions[0].textContent.trim() : "";
  const t = byId("bTrack") && byId("bTrack").selectedOptions[0] ? byId("bTrack").selectedOptions[0].textContent.trim() : "";
  const parts = [g ? ("Khối " + g) : "", s, t].filter(Boolean);
  return parts.join(" • ") || "Ngân hàng hiện tại";
}

function hydratePkgToQuestions(pkg) {
  const assets = pkg.assets || {};
  return (pkg.items || []).map((it, idx) => {
    const src = it.source || {};
    const aud = it.audit || {};
    const h = v => hydrateAssetsInHtml(v || "", assets);
    return {
      num: src.num || (idx + 1),
      type: src.type || "mc",
      level: src.level || "TH",
      raw_level: src.raw_level || src.level || "",
      level_source: src.level_source || "auto",
      time_budget_sec: Number(src.time_budget_sec) || 75,
      stem_html: h(src.stem_html),
      options: Array.isArray(src.options) ? src.options.map(h) : [],
      correct_index: typeof src.correct_index === "number" ? src.correct_index : -1,
      pinned_indices: Array.isArray(src.pinned_indices) ? src.pinned_indices : [],
      tf_statements: Array.isArray(src.tf_statements)
        ? src.tf_statements.map(st => ({ key: st.key || "", sub_level: st.sub_level || "", html: h(st.html) }))
        : [],
      tf_answers: Array.isArray(src.tf_answers) ? src.tf_answers : [],
      short_answer: String(src.short_answer || ""),
      essay_rubric: h(src.essay_rubric),
      hdg: h(src.hdg),
      reverse_check: src.reverse_check || null,
      needs_review: Boolean(aud.needs_review),
      review_issues: Array.isArray(aud.issues) ? aud.issues : [],
      content_sha256: it.content_sha256 || "",
      espkg_verified: Boolean(pkg.audit_summary && pkg.audit_summary.audit_passed),
      espkg_sha256: pkg.integrity_sha256 || "",
      rule_pack_version: pkg.rule_pack_version || "",
      errors: [],
      warnings: []
    };
  });
}

export async function ingestEspkgObject(pkg, sourceLabel = "Trạm Tiền kiểm") {
  const host = window.__esNormalizerHost;
  const ver = await verifyEspkg(pkg);
  if (!ver.ok || !ver.valid_signature) {
    const errMsg = "TỪ CHỐI GÓI .espkg.json (Zero-Trust): " + (ver.errors || []).join(" ");
    if (host && typeof host.showMsg === "function") host.showMsg(errMsg, "err");
    else alert(errMsg);
    return { ok: false, verify: ver };
  }

  const qs = hydratePkgToQuestions(pkg);
  if (host && typeof host.loadEspkgPending === "function") {
    host.loadEspkgPending(qs, pkg, sourceLabel);
  } else if (host && typeof host.applyPending === "function") {
    host.applyPending(qs, pkg.file_name || "Goi_TienKiem.espkg.json");
  }
  return { ok: true, verify: ver, count: qs.length };
}

function openPrecheckOverlay() {
  let modal = byId("v50PrecheckOverlay");
  if (modal) modal.remove();

  modal = document.createElement("div");
  modal.id = "v50PrecheckOverlay";
  modal.style.cssText = "position:fixed;inset:0;z-index:9990;background:rgba(15,23,42,.72);display:flex;flex-direction:column;padding:12px";

  const bar = document.createElement("div");
  bar.style.cssText = "background:#0f172a;color:#fff;padding:8px 14px;border-radius:12px 12px 0 0;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13px";
  bar.innerHTML =
    '<div><b>🛡️ Trạm Tiền kiểm Độc lập (cô lập 0 Firebase)</b> • Đích: <span style="color:#93c5fd">' + getCurrentBranchLabel() + '</span></div>' +
    '<div style="display:flex;gap:8px;align-items:center">' +
      '<a href="' + PRECHECK_ORIGIN + '" target="_blank" rel="noopener" style="color:#bfdbfe;font-size:12px;text-decoration:underline">Mở tab riêng</a>' +
      '<button type="button" id="v50CloseOverlay" class="btn btn-outline btn-sm" style="background:#fff;color:#0f172a">✕ Đóng</button>' +
    '</div>';

  const iframe = document.createElement("iframe");
  iframe.src = PRECHECK_EMBED_URL;
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-downloads allow-modals allow-forms");
  iframe.style.cssText = "flex:1;width:100%;border:0;border-radius:0 0 12px 12px;background:#f1f5f9";

  modal.appendChild(bar);
  modal.appendChild(iframe);
  document.body.appendChild(modal);

  let activeChannel = null;
  const cleanup = () => {
    window.removeEventListener("message", onWinMsg);
    if (activeChannel) {
      try { activeChannel.port1.close(); } catch {}
      activeChannel = null;
    }
    if (modal && modal.parentNode) modal.remove();
  };

  const onWinMsg = ev => {
    if (ev.origin !== PRECHECK_ORIGIN) return;
    if (ev.data && ev.data.type === "ES_PRECHECK_LOADED" && iframe.contentWindow) {
      activeChannel = new MessageChannel();
      activeChannel.port1.onmessage = async pev => {
        const msg = pev.data || {};
        if (msg.type === "ES_PRECHECK_PACKAGE" && msg.pkg) {
          const res = await ingestEspkgObject(msg.pkg, "Trạm Tiền kiểm (Nhúng)");
          if (res.ok) cleanup();
        }
      };
      iframe.contentWindow.postMessage({
        type: "ES_PRECHECK_INIT",
        context: {
          branchLabel: getCurrentBranchLabel(),
          grade: byId("bGrade") ? byId("bGrade").value : "",
          subject: byId("bSubject") ? byId("bSubject").value : "",
          track: byId("bTrack") ? byId("bTrack").value : ""
        }
      }, PRECHECK_ORIGIN, [activeChannel.port2]);
    }
  };

  window.addEventListener("message", onWinMsg);
  bar.querySelector("#v50CloseOverlay").onclick = cleanup;
}

function mountPrecheckBridgeUi() {
  const normBtn = byId("btnNormalizeImport");
  if (!normBtn || !normBtn.parentElement || byId("btnOpenPrecheckStudio")) return;

  const btnOpen = document.createElement("button");
  btnOpen.id = "btnOpenPrecheckStudio";
  btnOpen.type = "button";
  btnOpen.className = "btn btn-primary btn-sm";
  btnOpen.style.cssText = "background:#0f766e;border-color:#0f766e;margin-right:4px";
  btnOpen.textContent = "🛡️ Mở Trạm Tiền kiểm";
  btnOpen.title = "Mở ứng dụng Tiền kiểm độc lập (sửa 2 cột, biên dịch sẵn KaTeX, tự lưu nháp) và chuyển thẳng về nhánh này";
  btnOpen.onclick = openPrecheckOverlay;

  const btnImportPkg = document.createElement("button");
  btnImportPkg.id = "btnImportEspkgFile";
  btnImportPkg.type = "button";
  btnImportPkg.className = "btn btn-outline btn-sm";
  btnImportPkg.style.cssText = "border-color:#0f766e;color:#0f766e;margin-right:4px";
  btnImportPkg.textContent = "📦 Nạp .espkg.json";
  btnImportPkg.title = "Nạp gói .espkg.json đã kiểm định từ Trạm Tiền kiểm (xác thực chữ ký SHA-256)";

  const hiddenInput = document.createElement("input");
  hiddenInput.id = "v50EspkgInput";
  hiddenInput.type = "file";
  hiddenInput.accept = ".espkg.json,.json";
  hiddenInput.style.display = "none";
  hiddenInput.onchange = async () => {
    const f = hiddenInput.files && hiddenInput.files[0];
    hiddenInput.value = "";
    if (!f) return;
    try {
      const pkg = JSON.parse(await f.text());
      await ingestEspkgObject(pkg, "Tệp " + f.name);
    } catch (err) {
      alert("Không đọc được gói .espkg.json: " + (err && err.message ? err.message : err));
    }
  };
  btnImportPkg.onclick = () => hiddenInput.click();

  normBtn.parentElement.insertBefore(btnOpen, normBtn);
  normBtn.parentElement.insertBefore(btnImportPkg, normBtn);
  normBtn.parentElement.appendChild(hiddenInput);

  // Ho tro chon thang .espkg.json o o bDocxFile hien tai (bat truoc listener cu bang capture)
  const docxInput = byId("bDocxFile");
  if (docxInput && !docxInput.dataset.v50Hooked) {
    docxInput.dataset.v50Hooked = "1";
    docxInput.addEventListener("change", async ev => {
      const f = docxInput.files && docxInput.files[0];
      if (!f || !/\.espkg\.json$/i.test(f.name)) return;
      ev.stopImmediatePropagation();
      try {
        const pkg = JSON.parse(await f.text());
        await ingestEspkgObject(pkg, "Tệp " + f.name);
      } catch (err) {
        alert("Lỗi đọc gói .espkg.json: " + (err && err.message ? err.message : err));
      }
      docxInput.value = "";
    }, true);
  }
}

window.__esPrecheckBridge = {
  SCHEMA_VERSION,
  PRECHECK_ORIGIN,
  verifyEspkg,
  ingestEspkgObject,
  openPrecheckOverlay
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountPrecheckBridgeUi);
else mountPrecheckBridgeUi();