// EduShield v8.7 — Unified Immutable Integrity Shield & Compact SHA-256 Evidence Ledger (Flow A + Flow B)
(function (global) {
  "use strict";

  // Pure synchronous SHA-256 (khop 100% Node crypto.createHash("sha256"), chay duoc ca tren HTTP LAN)
  function sha256HexSync(str) {
    const bytes = new TextEncoder().encode(String(str));
    const K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
    let H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    const W = new Uint32Array(64);
    const ror = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ror(W[i - 15], 7) ^ ror(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = ror(W[i - 2], 17) ^ ror(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
      for (let i = 0; i < 64; i++) {
        const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H0 = (H0 + a) >>> 0; H1 = (H1 + b) >>> 0; H2 = (H2 + c) >>> 0; H3 = (H3 + d) >>> 0;
      H4 = (H4 + e) >>> 0; H5 = (H5 + f) >>> 0; H6 = (H6 + g) >>> 0; H7 = (H7 + h) >>> 0;
    }
    return [H0, H1, H2, H3, H4, H5, H6, H7].map(x => x.toString(16).padStart(8, "0")).join("");
  }

  const AI_EXT_REGEX = /(monica|sider|chatgpt|copilot|merlin|harpa|maxai|liner|perplexity|claude-ext|glasp|askai|blackbox|caktus|gauth|brainrot-ai|ai-sidebar)/i;

  function ensureShieldCss() {
    if (document.getElementById("esV87ShieldCss")) return;
    const st = document.createElement("style");
    st.id = "esV87ShieldCss";
    st.textContent = `
      body.es-v87-locked-ui {
        -webkit-user-select: none !important;
        user-select: none !important;
        -webkit-touch-callout: none !important;
      }
      body.es-v87-locked-ui input,
      body.es-v87-locked-ui textarea {
        -webkit-user-select: text !important;
        user-select: text !important;
        -webkit-touch-callout: default !important;
      }
      .es-hp-canary {
        position: absolute !important;
        left: -9999px !important;
        top: 0 !important;
        width: 1px !important;
        height: 1px !important;
        overflow: hidden !important;
        opacity: 0.01 !important;
        pointer-events: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function createIntegrityShield(opts = {}) {
    const state = {
      active: false,
      locked: false,
      flow: opts.flow || "A",
      sessionId: String(opts.sessionId || "local"),
      examStartedMs: Date.now(),
      isAssessment: opts.isAssessment !== false,
      graceBudgetMs: Math.max(1000, Math.min(5000, Number(opts.graceBudgetSec ?? 2) * 1000)),
      maxLeaves: Number(opts.maxLeaves ?? 2),
      splitPct: Number(opts.splitPct ?? 25),
      manageFocusLock: opts.manageFocusLock !== false,
      hbNonce: String(opts.hbNonce || ""),
      seq: 0,
      head: "GENESIS",
      pendingEvents: [],
      allEvents: [],
      itemMsDelta: {},
      itemTsDelta: {},
      essayTel: {},
      stalePhotoDelta: 0,
      currentQid: "",
      currentQIdx: 0,
      currentQEnterPerf: 0,
      totalAwayMs: 0,
      leaveCount: 0,
      violations: 0,
      aiFlags: 0,
      splitFlags: 0,
      awayStartPerf: 0,
      awayTimer: null,
      awayCode: 1,
      suppressBlurUntil: 0,
      initWidth: window.innerWidth || 1024,
      initHeight: window.innerHeight || 768,
      hadFullscreen: Boolean(document.fullscreenElement),
      domObserver: null,
      domScanTimer: null,
      seenInjected: new Set(),
      spotlightMask: Boolean(opts.spotlightMask),
      splitViewMask: Boolean(opts.splitViewMask),
      adaptiveReverseQuery: Boolean(opts.adaptiveReverseQuery),
      spotCurtainEl: null,
      spotHintEl: null,
      spotHideTimer: null,
      qFirstSeenMs: {},
      rqAskedQids: {},
      fastHardCount: 0,
      boundHandlers: []
    };

    const onLock = typeof opts.onLock === "function" ? opts.onLock : () => {};
    const onFlag = typeof opts.onFlag === "function" ? opts.onFlag : () => {};
    const onUrgentFlush = typeof opts.onUrgentFlush === "function" ? opts.onUrgentFlush : () => {};

    function nowDtSec() {
      return Math.max(0, Math.round((Date.now() - state.examStartedMs) / 1000));
    }

    function recordEvent(code, durMs = 0, qIdx = state.currentQIdx, meta = "") {
      if (!state.active) return null;
      state.seq += 1;
      const tup = [
        state.seq,
        nowDtSec(),
        Math.round(Number(code)),
        Math.max(0, Math.round(Number(durMs || 0))),
        Math.max(0, Math.round(Number(qIdx || 0))),
        String(meta || "").slice(0, 12)
      ];
      // Tinh chuoi bam SHA-256 khop 100% computeEvidenceTupleHash tren Cloud Core
      const raw = `${state.head}|${state.sessionId}|${state.hbNonce || ""}|${JSON.stringify(tup)}`;
      state.head = sha256HexSync(raw).slice(0, 16);
      state.pendingEvents.push(tup);
      state.allEvents.push(tup);
      if (state.allEvents.length > 250) state.allEvents.shift();
      return tup;
    }

    function flushCurrentItemTime() {
      if (!state.active || !state.currentQid || !state.currentQEnterPerf) return;
      const elapsed = Math.max(0, Math.round(performance.now() - state.currentQEnterPerf));
      state.currentQEnterPerf = performance.now();
      if (elapsed >= 200) {
        state.itemMsDelta[state.currentQid] = (state.itemMsDelta[state.currentQid] || 0) + elapsed;
      }
    }

    function markItemFocus(qid, qIdx = 0) {
      if (!state.active || !qid) return;
      flushCurrentItemTime();
      state.currentQid = String(qid);
      state.currentQIdx = Number(qIdx || 0);
      state.currentQEnterPerf = performance.now();
    }

    function markItemAnswered(qid, qIdx = 0) {
      if (!state.active || !qid) return;
      if (state.currentQid !== String(qid)) markItemFocus(qid, qIdx);
      else flushCurrentItemTime();
      state.itemTsDelta[String(qid)] = nowDtSec();
    }

    function suppressBlur(ms = 3500) {
      state.suppressBlurUntil = Math.max(state.suppressBlurUntil, Date.now() + Number(ms || 3500));
    }

    function triggerLock(reason, code = 9, meta = "lock") {
      if (!state.active || state.locked) return;
      state.locked = true;
      state.violations += 1;
      clearTimeout(state.awayTimer);
      state.awayStartPerf = 0;
      recordEvent(code, 0, state.currentQIdx, meta);
      onLock(reason, { violations: state.violations, totalAwayMs: state.totalAwayMs, leaveCount: state.leaveCount });
      onUrgentFlush();
    }

    function unlock() {
      if (!state.active) return;
      state.locked = false;
      state.awayStartPerf = 0;
      clearTimeout(state.awayTimer);
      recordEvent(10, 0, state.currentQIdx, "unlock");
    }

    function onAwayStart(reason, code) {
      if (!state.active || !state.manageFocusLock || state.locked || !state.isAssessment) return;
      if (Date.now() < state.suppressBlurUntil) return;
      if (state.awayStartPerf > 0) return;
      state.awayStartPerf = performance.now();
      state.awayCode = code;
      const remBudget = Math.max(150, state.graceBudgetMs - state.totalAwayMs);
      clearTimeout(state.awayTimer);
      state.awayTimer = setTimeout(() => {
        if (!state.active || state.locked || !state.awayStartPerf) return;
        const dur = Math.round(performance.now() - state.awayStartPerf);
        state.totalAwayMs += dur;
        state.leaveCount += 1;
        state.awayStartPerf = 0;
        recordEvent(state.awayCode, dur, state.currentQIdx, state.awayCode === 1 ? "hid" : "blur");
        triggerLock(`${reason} (vượt quỹ ${Math.round(state.totalAwayMs / 1000)}s)`, 9, "away_lock");
      }, remBudget);
    }

    function onAwayEnd() {
      if (!state.active || !state.manageFocusLock || !state.awayStartPerf) return;
      clearTimeout(state.awayTimer);
      const dur = Math.max(0, Math.round(performance.now() - state.awayStartPerf));
      state.awayStartPerf = 0;
      if (dur < 150) return;
      state.totalAwayMs += dur;
      state.leaveCount += 1;
      recordEvent(state.awayCode, dur, state.currentQIdx, state.awayCode === 1 ? "hid" : "blur");
      if (state.totalAwayMs >= state.graceBudgetMs || state.leaveCount > state.maxLeaves) {
        triggerLock(`Vượt quỹ rời màn hình (${(state.totalAwayMs / 1000).toFixed(1)}s / ${state.leaveCount} lần)`, 9, "away_lock");
      }
    }

    function scanDomForAiExtensions() {
      if (!state.active || !state.isAssessment) return;
      const bodyChildren = Array.from(document.body ? document.body.children : []);
      for (const el of bodyChildren) {
        if (!el || el.nodeType !== 1) continue;
        const idCls = `${el.id || ""} ${typeof el.className === "string" ? el.className : ""} ${el.tagName || ""}`;
        const isForeignIframe = el.tagName === "IFRAME" && !el.dataset.esAllowed;
        const isAiMatch = AI_EXT_REGEX.test(idCls) || Boolean(el.getAttribute && el.getAttribute("data-ai-ext"));
        if (isForeignIframe || isAiMatch) {
          const sig = `${el.tagName}:${el.id || el.className || "ext"}`.slice(0, 32);
          if (!state.seenInjected.has(sig)) {
            state.seenInjected.add(sig);
            state.aiFlags += 1;
            const meta = (el.id || el.tagName || "ext").slice(0, 12);
            recordEvent(7, 0, state.currentQIdx, meta);
            onFlag("Phát hiện tiện ích/khung AI tiêm vào trang thi", { code: 7, sig });
          }
        }
      }
    }

    function attachInputMonitor(el, qid, qIdx = 0) {
      if (!el || el.dataset.esV87Monitored) return;
      el.dataset.esV87Monitored = "1";
      const key = String(qid || "essay");
      let prevLen = String(el.value || "").length;
      let startTypedAt = 0;

      const ensureTel = () => {
        if (!state.essayTel[key]) state.essayTel[key] = { ks: 0, bs: 0, paste_blk: 0, burst_max: 0, wpm: 0, chars: 0 };
        return state.essayTel[key];
      };

      el.addEventListener("focus", () => markItemFocus(key, qIdx));
      el.addEventListener("keydown", e => {
        if (!state.active) return;
        const tel = ensureTel();
        if (!startTypedAt) startTypedAt = Date.now();
        if (e.key === "Backspace" || e.key === "Delete") tel.bs += 1;
        else if (e.key && e.key.length === 1) tel.ks += 1;
      });
      el.addEventListener("beforeinput", e => {
        if (!state.active || !state.isAssessment) return;
        const t = e.inputType || "";
        if (t === "insertFromPaste" || t === "insertFromDrop") {
          e.preventDefault();
          const tel = ensureTel();
          tel.paste_blk += 1;
          state.aiFlags += 1;
          recordEvent(6, 0, qIdx, t === "insertFromPaste" ? "paste_blk" : "drop_blk");
          onFlag("Chặn dán/kéo thả văn bản vào bài làm", { code: 6, qid: key });
        }
      });
      el.addEventListener("input", () => {
        if (!state.active) return;
        const tel = ensureTel();
        const curLen = String(el.value || "").length;
        const delta = curLen - prevLen;
        prevLen = curLen;
        tel.chars = curLen;
        if (startTypedAt > 0 && curLen > 20) {
          const mins = Math.max(0.1, (Date.now() - startTypedAt) / 60000);
          tel.wpm = Math.round((curLen / 5) / mins);
        }
        if (delta > 25) {
          tel.burst_max = Math.max(tel.burst_max, delta);
          state.aiFlags += 1;
          recordEvent(6, 0, qIdx, "+" + delta + "c");
          onFlag(`Phát hiện chèn đột biến +${delta} ký tự không qua gõ phím (nghi AI/Script)`, { code: 6, qid: key, delta });
        }
      });
    }

    function checkPhotoFreshness(file, qIdx = state.currentQIdx) {
      if (!file) return { isStale: false, ageSec: 0 };
      const lm = Number(file.lastModified || 0);
      const now = Date.now();
      const olderThanExam = lm > 0 && lm < (state.examStartedMs - 60000);
      const olderThan2Min = lm > 0 && (now - lm) > 120000;
      const isStale = olderThanExam || olderThan2Min;
      if (isStale && state.active) {
        state.stalePhotoDelta += 1;
        recordEvent(12, 0, qIdx, "stale_img");
        onFlag("Ảnh đính kèm có mốc tạo cũ hơn giờ thi (đã ghi nhận để Giám khảo đối chiếu)", { code: 12 });
      }
      return { isStale, ageSec: lm > 0 ? Math.round((now - lm) / 1000) : 0 };
    }

    function addListener(target, evt, fn, capture = false) {
      target.addEventListener(evt, fn, capture);
      state.boundHandlers.push({ target, evt, fn, capture });
    }


    function obscureSpotlight() {
      if (!state.spotlightMask || !state.spotCurtainEl) return;
      state.spotCurtainEl.style.display = "block";
      state.spotCurtainEl.style.background = "rgba(15, 23, 42, 0.92)";
      if (state.spotHintEl) state.spotHintEl.style.display = "block";
    }

    function illuminateSpotlight(clientX, clientY, targetEl) {
      if (!state.spotlightMask || !state.spotCurtainEl) return;
      clearTimeout(state.spotHideTimer);
      state.spotCurtainEl.style.display = "block";
      if (state.spotHintEl) state.spotHintEl.style.display = "none";
      let radius = 132;
      let cx = Number(clientX) || 180;
      let cy = Number(clientY) || 220;
      const media = targetEl && targetEl.closest ? targetEl.closest("img, table, .katex-display, .es-math-compiled") : null;
      if (media && typeof media.getBoundingClientRect === "function") {
        const r = media.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
        radius = Math.min(265, Math.max(145, Math.max(r.width, r.height) * 0.64));
      }
      state.spotCurtainEl.style.background = `radial-gradient(circle ${Math.round(radius)}px at ${Math.round(cx)}px ${Math.round(cy)}px, rgba(15,23,42,0.0) 0%, rgba(15,23,42,0.0) 68%, rgba(15,23,42,0.93) 88%, rgba(15,23,42,0.96) 100%)`;
    }

    function scheduleSpotlightHide() {
      if (!state.spotlightMask) return;
      clearTimeout(state.spotHideTimer);
      state.spotHideTimer = setTimeout(obscureSpotlight, 1200);
    }

    function initSpotlightCurtain() {
      if (!state.spotlightMask || typeof document === "undefined" || !document.body) return;
      let cur = document.getElementById("esV90SpotCurtain");
      if (!cur) {
        cur = document.createElement("div");
        cur.id = "esV90SpotCurtain";
        cur.setAttribute("aria-hidden", "true");
        document.body.appendChild(cur);
      }
      let hint = document.getElementById("esV90SpotHint");
      if (!hint) {
        hint = document.createElement("div");
        hint.id = "esV90SpotHint";
        hint.textContent = "Chạm giữ hoặc di chuyển con trỏ để đọc vùng đề (Chế độ chống chụp)";
        document.body.appendChild(hint);
      }
      state.spotCurtainEl = cur;
      state.spotHintEl = hint;
      obscureSpotlight();

      const bindSpot = (evt, fn, opt) => {
        document.addEventListener(evt, fn, opt);
        state.boundHandlers.push({ target: document, evt, fn, capture: Boolean(opt && opt.capture) });
      };
      bindSpot("touchstart", (e) => { const t = e.touches && e.touches[0]; if (t) illuminateSpotlight(t.clientX, t.clientY, e.target); }, { passive: true });
      bindSpot("touchmove", (e) => { const t = e.touches && e.touches[0]; if (t) illuminateSpotlight(t.clientX, t.clientY, e.target); }, { passive: true });
      bindSpot("touchend", scheduleSpotlightHide, { passive: true });
      bindSpot("pointerdown", (e) => illuminateSpotlight(e.clientX, e.clientY, e.target), false);
      bindSpot("pointermove", (e) => { if (e.buttons > 0 || e.pointerType === "mouse") illuminateSpotlight(e.clientX, e.clientY, e.target); }, false);
      bindSpot("pointerup", scheduleSpotlightHide, false);
    }

    function cleanupSpotlightCurtain() {
      clearTimeout(state.spotHideTimer);
      if (state.spotCurtainEl && state.spotCurtainEl.parentNode) {
        try { state.spotCurtainEl.parentNode.removeChild(state.spotCurtainEl); } catch {}
      }
      if (state.spotHintEl && state.spotHintEl.parentNode) {
        try { state.spotHintEl.parentNode.removeChild(state.spotHintEl); } catch {}
      }
      state.spotCurtainEl = null;
      state.spotHintEl = null;
      if (typeof document !== "undefined" && document.body) {
        document.body.classList.remove("es-v90-split-mode");
      }
    }

    function markQuestionSeen(qid) {
      if (!qid) return;
      if (!state.qFirstSeenMs[qid]) state.qFirstSeenMs[qid] = Date.now();
    }

    function checkReverseQueryOnAnswer(q, qIdx = 0) {
      if (!q || !q.question_id) return { triggered: false };
      const qid = String(q.question_id);
      const firstSeen = state.qFirstSeenMs[qid] || state.examStartedMs;
      const elapsedSec = Math.max(0, Math.round((Date.now() - firstSeen) / 1000));
      const lv = String(q.level || q.bloom_level || q.level_tag || "").toUpperCase();
      const tier = Number(q.difficulty_tier) || ((lv === "VD" || lv === "VDC" || lv === "PT" || lv === "DG" || lv === "ST") ? 2 : 1);
      const isFastHard = tier >= 2 && elapsedSec < 5;

      if (isFastHard) {
        state.fastHardCount++;
        recordEvent(12, elapsedSec * 1000, qIdx, "fast_hard_ans");
      }
      if (!state.adaptiveReverseQuery || state.rqAskedQids[qid]) {
        return { triggered: false, isFastHard, elapsedSec };
      }
      if (!isFastHard && !q.reverse_query) {
        return { triggered: false, isFastHard, elapsedSec };
      }
      state.rqAskedQids[qid] = true;

      if (typeof document !== "undefined" && document.body && !document.getElementById("esV90RqBg")) {
        const promptText = (q.reverse_query && (q.reverse_query.prompt || q.reverse_query.question))
          || "Câu này em trả lời khá nhanh. Em hãy ghi ngắn gọn (1 câu) hướng giải hoặc công thức/tính chất em vừa áp dụng:";
        const bg = document.createElement("div");
        bg.id = "esV90RqBg";
        bg.innerHTML = `<div class="es-v90-rq-box">
          <div style="font-weight:800;font-size:15px;margin-bottom:6px">🔎 Xác minh nhanh tư duy (Câu ${qIdx})</div>
          <div style="font-size:13.5px;line-height:1.45;color:#334155;margin-bottom:10px">${promptText.replace(/</g, "&lt;")}</div>
          <input id="esV90RqInput" type="text" placeholder="Nhập ngắn gọn cách làm / tính chất đã dùng..." style="width:100%;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px;margin-bottom:10px" />
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" id="esV90RqSkip" style="padding:7px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;cursor:pointer;font-weight:700">Bỏ qua</button>
            <button type="button" id="esV90RqOk" style="padding:7px 14px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;cursor:pointer;font-weight:700">Xác nhận</button>
          </div>
        </div>`;
        document.body.appendChild(bg);
        const closeRq = (kind) => {
          const val = (document.getElementById("esV90RqInput")?.value || "").trim();
          recordEvent(13, val.length, qIdx, kind + ":" + (val ? "filled" : "empty"));
          if (bg.parentNode) bg.parentNode.removeChild(bg);
          onUrgentFlush();
        };
        const btnOk = document.getElementById("esV90RqOk");
        const btnSkip = document.getElementById("esV90RqSkip");
        if (btnOk) btnOk.onclick = () => closeRq("rq_ok");
        if (btnSkip) btnSkip.onclick = () => closeRq("rq_skip");
      }
      return { triggered: true, isFastHard, elapsedSec };
    }

    function start() {
      if (state.active) return;
      ensureShieldCss();
      state.active = true;
      state.examStartedMs = Date.now();
      state.initWidth = window.innerWidth || 1024;
      state.initHeight = window.innerHeight || 768;
      state.hadFullscreen = Boolean(document.fullscreenElement);
      if (state.isAssessment && document.body) document.body.classList.add("es-v87-locked-ui");

      addListener(document, "visibilitychange", () => {
        if (document.hidden) onAwayStart("Rời khỏi tab phòng thi", 1);
        else onAwayEnd();
      });
      addListener(window, "blur", () => onAwayStart("Mất tiêu điểm cửa sổ (cửa sổ nổi / app khác)", 2));
      addListener(window, "focus", () => onAwayEnd());

      addListener(document, "contextmenu", e => {
        if (!state.active || !state.isAssessment) return;
        e.preventDefault();
        recordEvent(5, 0, state.currentQIdx, "ctx");
      });
      addListener(document, "copy", e => {
        if (!state.active || !state.isAssessment) return;
        e.preventDefault();
        recordEvent(5, 0, state.currentQIdx, "copy");
      });
      addListener(document, "cut", e => {
        if (!state.active || !state.isAssessment) return;
        e.preventDefault();
        recordEvent(5, 0, state.currentQIdx, "cut");
      });
      addListener(document, "dragstart", e => {
        if (!state.active || !state.isAssessment) return;
        e.preventDefault();
      });
      addListener(document, "paste", e => {
        if (!state.active || !state.isAssessment) return;
        e.preventDefault();
        state.aiFlags += 1;
        recordEvent(6, 0, state.currentQIdx, "paste");
        onFlag("Chặn thao tác dán (Ctrl+V / Paste)", { code: 6 });
      });
      addListener(document, "keydown", e => {
        if (!state.active || !state.isAssessment) return;
        const k = String(e.key || "").toUpperCase();
        const isDevtools = k === "F12" ||
          ((e.ctrlKey || e.metaKey) && e.shiftKey && ["I", "J", "C"].includes(k)) ||
          ((e.ctrlKey || e.metaKey) && k === "U") ||
          (e.metaKey && e.altKey && k === "I") ||
          k === "PRINTSCREEN";
        if (isDevtools) {
          e.preventDefault();
          e.stopPropagation();
          recordEvent(5, 0, state.currentQIdx, k.slice(0, 8));
          onFlag("Chặn phím tắt kỹ thuật (" + k + ")", { code: 5, key: k });
        }
      }, true);

      // Bat chia doi man hinh (PC/Tablet initWidth >= 700, loai tru ban phim ao mobile chi giam height)
      let lastResizeFlagAt = 0;
      addListener(window, "resize", () => {
        if (!state.active || !state.isAssessment) return;
        const w = window.innerWidth || 0;
        if (state.initWidth >= 700 && w > 0) {
          const dropPct = Math.round(((state.initWidth - w) / state.initWidth) * 100);
          if (dropPct >= state.splitPct && (Date.now() - lastResizeFlagAt) > 1500) {
            lastResizeFlagAt = Date.now();
            state.splitFlags += 1;
            recordEvent(3, 0, state.currentQIdx, "w-" + dropPct + "%");
            onFlag(`Phát hiện thu hẹp/chia đôi màn hình (-${dropPct}% chiều rộng)`, { code: 3, dropPct });
          }
        }
      });

      addListener(document, "fullscreenchange", () => {
        if (!state.active || !state.isAssessment) return;
        if (document.fullscreenElement) {
          state.hadFullscreen = true;
        } else if (state.hadFullscreen) {
          state.splitFlags += 1;
          recordEvent(4, 0, state.currentQIdx, "exit_fs");
          onFlag("Phát hiện thoát chế độ Toàn màn hình", { code: 4 });
        }
      });

      // Quet AI Sidebar / Extension DOM injection
      if (typeof MutationObserver === "function" && document.body) {
        state.domObserver = new MutationObserver(() => scanDomForAiExtensions());
        state.domObserver.observe(document.body, { childList: true });
      }
      state.domScanTimer = setInterval(scanDomForAiExtensions, 3500);
      scanDomForAiExtensions();
      if (state.splitViewMask && typeof document !== "undefined" && document.body) {
        document.body.classList.add("es-v90-split-mode");
      }
      initSpotlightCurtain();
    }

    function stop() {
      state.active = false;
      clearTimeout(state.awayTimer);
      clearInterval(state.domScanTimer);
      if (state.domObserver) { try { state.domObserver.disconnect(); } catch {} state.domObserver = null; }
      for (const h of state.boundHandlers) {
        try { h.target.removeEventListener(h.evt, h.fn, h.capture); } catch {}
      }
      state.boundHandlers = [];
      cleanupSpotlightCurtain();
      if (document.body) document.body.classList.remove("es-v87-locked-ui");
    }

    function getDeltaPayload() {
      flushCurrentItemTime();
      return {
        hb_nonce: state.hbNonce,
        ev_delta: state.pendingEvents.slice(0, 50),
        ev_head: state.head,
        item_ms_delta: { ...state.itemMsDelta },
        item_ts_delta: { ...state.itemTsDelta },
        essay_tel: JSON.parse(JSON.stringify(state.essayTel)),
        stale_photo_delta: state.stalePhotoDelta
      };
    }

    function ackDelta(ackSeq, nextNonce) {
      const nAck = Number(ackSeq || 0);
      if (nAck > 0) {
        state.pendingEvents = state.pendingEvents.filter(t => t[0] > nAck);
      }
      if (nextNonce) state.hbNonce = String(nextNonce);
      state.itemMsDelta = {};
      state.itemTsDelta = {};
      state.stalePhotoDelta = 0;
    }

    function getSummary() {
      const aiRisk = Math.min(100, state.aiFlags * 25 + state.splitFlags * 15);
      return {
        active: state.active,
        locked: state.locked,
        seq: state.seq,
        head: state.head,
        violations: state.violations,
        aiFlags: state.aiFlags,
        splitFlags: state.splitFlags,
        aiRisk,
        totalAwayMs: state.totalAwayMs,
        leaveCount: state.leaveCount,
        pendingCount: state.pendingEvents.length,
        events: state.allEvents.slice()
      };
    }

    return {
      start, stop, unlock, triggerLock, suppressBlur,
      recordEvent, markItemFocus, markItemAnswered,
      attachInputMonitor, checkPhotoFreshness, scanDomForAiExtensions,
      markQuestionSeen, checkReverseQueryOnAnswer, illuminateSpotlight, obscureSpotlight,
      getDeltaPayload, ackDelta, getSummary
    };
  }

  global.EduShieldIntegrityV87 = {
    version: "8.7",
    sha256HexSync,
    create: createIntegrityShield
  };
})(typeof window !== "undefined" ? window : globalThis);
