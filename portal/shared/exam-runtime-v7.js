// EduShield v8.0 — Shared Independent Student Exam Runtime (dung chung cho exam-v7.html & index-v2.html)
(() => {
      "use strict";
      // EduShield v7.9 Independent Student Exam Runtime (Zero-CDN blocking) (Zero-Login QR Join + Canvas JPEG Compress & Blur Check + Hash Rescue URL Scrub + Server Deadline Countdown + Auto-Submit + Online Outbox Resync)
      const $ = id => document.getElementById(id);
      const qs = new URLSearchParams(location.search || "");
      const hashQs = new URLSearchParams((location.hash || "").replace(/^#/, ""));
      const initialRescue = hashQs.get("v7_rescue") || qs.get("v7_rescue") || "";
      const initialSchoolId = qs.get("v7_sch") || "";
      const initialCore = qs.get("v7_core") || "";
      const initialToken = qs.get("v7_token") || "";

      if (initialCore || qs.get("v7_relay") || qs.get("v7_vault") || qs.get("v7_rc") || initialRescue) {
        $("v7ModePanel").open = true;
        if (qs.get("v7_relay")) { $("v7Transport").value = "relay"; $("v7Endpoint").value = qs.get("v7_relay"); }
        else if (initialCore) { $("v7Transport").value = "cloud"; $("v7Endpoint").value = initialCore; }
        if (qs.get("v7_vault")) $("v7VaultId").value = qs.get("v7_vault");
        if (qs.get("v7_rc")) $("v7VaultId").value = qs.get("v7_rc");
        if (qs.get("v7_shift")) $("v7ShiftNo").value = qs.get("v7_shift");
        if (initialToken) $("v7Token").value = initialToken;
      }
      if ($("v7VaultId")) $("v7VaultId").placeholder = "Mã phòng 6 ký tự (vd: ES-4K9A) hoặc Vault ID";
      if ($("v7TransferSess")) $("v7TransferSess").placeholder = "Session ID (có thể để trống nếu đã nhập SBD)";

      // Xoa sach tham so nhay cam (#v7_rescue / ?v7_token) khoi thanh dia chi trinh duyet (AUDIT-5)
      if (initialRescue || initialToken) {
        try { history.replaceState(null, "", location.pathname); } catch {}
      }

      const v7State = {
        active: false, transport: "cloud", endpoint: "", token: "", schoolId: initialSchoolId,
        sessionId: "", leaseId: "", phachId: "", examCode: "", roomCode: "",
        watermark: "", durationMin: 45, deadlineMs: 0, extraTimeSec: 0, queuePolicy: { join_window_sec: 0, submit_window_sec: 0, heartbeat_interval_sec: 25 }, hbDebounceTimer: null,
        questions: [], answers: {}, essayAnswers: {}, timerHandle: null, autoSubmitted: false,
        securityPolicy: null, hbNonce: "", honeypotSnippet: "", shield: null
      };

      const ES_IDB_NAME = "edushield_v90_drafts";
      const ES_IDB_STORE = "kv";
      let _esIdbPromise = null;
      function openEsIdb() {
        if (typeof indexedDB === "undefined") return Promise.resolve(null);
        if (_esIdbPromise) return _esIdbPromise;
        _esIdbPromise = new Promise((resolve) => {
          try {
            const req = indexedDB.open(ES_IDB_NAME, 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains(ES_IDB_STORE)) db.createObjectStore(ES_IDB_STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch { resolve(null); }
        });
        return _esIdbPromise;
      }
      function esV90IdbSet(key, val) {
        return openEsIdb().then(db => {
          if (!db) return false;
          return new Promise((resolve) => {
            try {
              const tx = db.transaction(ES_IDB_STORE, "readwrite");
              tx.objectStore(ES_IDB_STORE).put(val, String(key));
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            } catch { resolve(false); }
          });
        }).catch(() => false);
      }
      function esV90IdbGet(key) {
        return openEsIdb().then(db => {
          if (!db) return null;
          return new Promise((resolve) => {
            try {
              const tx = db.transaction(ES_IDB_STORE, "readonly");
              const req = tx.objectStore(ES_IDB_STORE).get(String(key));
              req.onsuccess = () => resolve(req.result ?? null);
              req.onerror = () => resolve(null);
            } catch { resolve(null); }
          });
        }).catch(() => null);
      }
      function esV90IdbDel(key) {
        return openEsIdb().then(db => {
          if (!db) return false;
          return new Promise((resolve) => {
            try {
              const tx = db.transaction(ES_IDB_STORE, "readwrite");
              tx.objectStore(ES_IDB_STORE).delete(String(key));
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            } catch { resolve(false); }
          });
        }).catch(() => false);
      }

      const ACTIVE_SESSION_KEY = "es_v78_active_session";
      function outboxKey() { return "es_v76_outbox_" + (v7State.sessionId || "draft"); }
      function saveActiveSessionMeta() {
        try {
          if (!v7State.active || !v7State.sessionId) return;
          localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify({
            transport: v7State.transport, endpoint: v7State.endpoint, token: v7State.token,
            sessionId: v7State.sessionId, leaseId: v7State.leaseId,
            sbd: ($("v7Sbd") && $("v7Sbd").value) || "", classId: ($("v7ClassId") && $("v7ClassId").value) || "",
            roomCode: v7State.roomCode, phachId: v7State.phachId, examCode: v7State.examCode,
            watermark: v7State.watermark, durationMin: v7State.durationMin,
            deadlineMs: v7State.deadlineMs, extraTimeSec: v7State.extraTimeSec
          }));
        } catch {}
      }
      function clearActiveSessionMeta() {
        try { localStorage.removeItem(ACTIVE_SESSION_KEY); } catch {}
      }
      function pendingSubmitKey() { return "es_v77_pending_submit_" + (v7State.sessionId || "none"); }

      function persistLocalDraft() {
        const snap = {
          ts: Date.now(), sessionId: v7State.sessionId, answers: v7State.answers, essayAnswers: v7State.essayAnswers
        };
        let savedInLs = false;
        try {
          localStorage.setItem(outboxKey(), JSON.stringify(snap));
          savedInLs = true;
        } catch {}
        esV90IdbSet(outboxKey(), snap);
        const now = new Date();
        const tStr = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0") + ":" + String(now.getSeconds()).padStart(2, "0");
        const st = $("hudStatus");
        if (st) {
          const suffix = savedInLs ? (" • ✓ Đã lưu nháp " + tStr) : (" • 💾 Đã lưu nháp IDB " + tStr);
          st.textContent = (v7State.transport === "relay" ? "📡 Trạm Đệm LAN" : "🔐 Cloud Core v7") + suffix;
        }
      }

      // Nen anh bang <canvas> chuan JPEG (khong bao gio cat ngang mang byte) & tinh chi so do net Laplacian (AUDIT-2)
      async function compressAndCheckBlur(file, maxDim = 1280, quality = 0.72) {
        const readAsDataUrl = f => new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ""));
          r.onerror = rej;
          r.readAsDataURL(f);
        });
        const dataUrl = await readAsDataUrl(file);
        try {
          const img = await new Promise((res, rej) => {
            const im = new Image();
            im.onload = () => res(im);
            im.onerror = rej;
            im.src = dataUrl;
          });
          let w = img.naturalWidth || img.width || 1;
          let h = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const cv = document.createElement("canvas");
          cv.width = tw; cv.height = th;
          const ctx2d = cv.getContext("2d");
          ctx2d.fillStyle = "#ffffff";
          ctx2d.fillRect(0, 0, tw, th);
          ctx2d.drawImage(img, 0, 0, tw, th);
          const jpegUrl = cv.toDataURL("image/jpeg", quality);
          const b64 = jpegUrl.split(",")[1] || "";

          // Do do net nhanh tren anh thu nho 160px (Laplacian variance)
          const sw = Math.min(160, tw), sh = Math.min(160, th);
          const sm = document.createElement("canvas");
          sm.width = sw; sm.height = sh;
          const sctx = sm.getContext("2d");
          sctx.drawImage(cv, 0, 0, sw, sh);
          const px = sctx.getImageData(0, 0, sw, sh).data;
          let sumLap = 0, cnt = 0;
          const gray = (x, y) => { const i = (y * sw + x) * 4; return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; };
          for (let y = 1; y < sh - 1; y += 2) {
            for (let x = 1; x < sw - 1; x += 2) {
              const lap = Math.abs(4 * gray(x, y) - gray(x - 1, y) - gray(x + 1, y) - gray(x, y - 1) - gray(x, y + 1));
              sumLap += lap; cnt++;
            }
          }
          const avgLap = cnt ? (sumLap / cnt) : 20;
          const blurScore = Number(Math.min(1, Math.max(0.1, avgLap / 22)).toFixed(2));
          return { content_type: "image/jpeg", data_base64: b64, width: tw, height: th, blur_score: blurScore, is_blurry: blurScore < 0.35 };
        } catch {
          const b64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : "";
          return { content_type: file.type || "image/jpeg", data_base64: b64, blur_score: 0.9, is_blurry: false };
        }
      }

      function paintTimerText() {
        const el = $("hudTimer");
        if (!el) return;
        const rem = Math.max(0, Math.ceil((v7State.deadlineMs - Date.now()) / 1000));
        const mm = String(Math.floor(rem / 60)).padStart(2, "0");
        const ss = String(rem % 60).padStart(2, "0");
        el.textContent = v7State.extraTimeSec > 0 ? `${mm}:${ss} (+${v7State.extraTimeSec}s bù)` : `${mm}:${ss}`;
        if (rem <= 300 && rem > 0) el.style.color = "#dc2626";
        if (rem === 0 && v7State.active && !v7State.autoSubmitted) {
          v7State.autoSubmitted = true;
          const maxSubmitJitterMs = Math.min(15000, Math.max(6000, Number((v7State.queuePolicy && v7State.queuePolicy.submit_window_sec) || 12) * 1000));
          const jitterMs = Math.floor(Math.random() * maxSubmitJitterMs);
          document.querySelectorAll("#examBody button, #examBody input, #examBody textarea").forEach(el => { try { el.disabled = true; } catch {} });
          if ($("btnSubmit")) $("btnSubmit").disabled = true;
          persistLocalDraft();
          const lockTimeStr = new Date().toLocaleTimeString("vi-VN");
          if ($("hudStatus")) $("hudStatus").textContent = "🔒 Đã chốt bài đúng giờ (" + lockTimeStr + ") • Đang gửi bài...";
          if ($("examBody")) {
            $("examBody").insertAdjacentHTML("afterbegin", `<div id="v7SubmitQueueCard" class="q-card" style="border:2px solid #2563eb;background:#eff6ff;color:#1e3a8a"><b>🔒 Bài làm đã được chốt an toàn đúng giờ (${lockTimeStr})!</b> Hệ thống đang chuyển bài về Hội đồng thi — em yên tâm giữ nguyên màn hình, không lo mất bài.</div>`);
          }
          setTimeout(() => { submitV7Exam(true).catch(() => {}); }, jitterMs);
        }
      }

      function startLiveCountdown() {
        if (v7State.timerHandle) clearInterval(v7State.timerHandle);
        if (!v7State.deadlineMs || v7State.deadlineMs < Date.now() + 5000) {
          v7State.deadlineMs = Date.now() + Math.max(60, Number(v7State.durationMin || 45) * 60 + Number(v7State.extraTimeSec || 0)) * 1000;
        }
        paintTimerText();
        v7State.timerHandle = setInterval(() => {
          if (!v7State.active) { clearInterval(v7State.timerHandle); return; }
          paintTimerText();
        }, 1000);
      }

      function paintWatermark(code) {
        const wm = $("esWatermarkLayer");
        if (!wm || !code) return;
        wm.innerHTML = Array.from({ length: 18 }, () => `<span class="es-wm-cell">${String(code).replace(/</g, "&lt;")}</span>`).join("");
        wm.style.display = "flex";
        wm.dataset.code = code;
      }

      async function v7Api(method, pathUrl, body = null) {
        const headers = {};
        if (v7State.transport === "cloud" && v7State.token) headers["Authorization"] = "Bearer " + v7State.token;
        if (body !== null) headers["Content-Type"] = "application/json";
        const r = await fetch(v7State.endpoint.replace(/\/+$/, "") + pathUrl, {
          method, headers, body: body !== null ? JSON.stringify(body) : undefined
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
        return data;
      }

      function buildV7HeartbeatPayload() {
        const base = {
          lease_id: v7State.leaseId,
          draft_answers: v7State.answers,
          draft_essay_answers: v7State.essayAnswers
        };
        if (v7State.shield) {
          Object.assign(base, v7State.shield.getDeltaPayload());
        }
        return base;
      }

      function pushV7HeartbeatNow() {
        if (v7State.transport !== "cloud" || !v7State.sessionId || !v7State.active) return Promise.resolve();
        if (v7State.hbInFlight) return Promise.resolve();
        v7State.hbInFlight = true;
        return v7Api("POST", `/v1/sessions/${v7State.sessionId}/heartbeat`, buildV7HeartbeatPayload())
          .then(res => {
            if (v7State.shield && res) v7State.shield.ackDelta(res.ev_ack_seq, res.next_hb_nonce);
            setSaveState("☁️ Đã lưu lúc " + new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }));
            return res;
          })
          .catch(() => setSaveState("💾 Đã lưu trên máy"))
          .finally(() => { v7State.hbInFlight = false; });
      }

      function scheduleDebouncedHeartbeat() {
        if (v7State.transport !== "cloud" || !v7State.sessionId || !v7State.active) return;
        if (v7State.hbDebounceTimer) clearTimeout(v7State.hbDebounceTimer);
        const jitterDelayMs = 4500 + Math.floor(Math.random() * 3500);
        v7State.hbDebounceTimer = setTimeout(() => { pushV7HeartbeatNow(); }, jitterDelayMs);
      }

      function setSaveState(msg) {
        const el = $("hudSaveState");
        if (el) el.textContent = msg ? ("• " + msg) : "";
      }

      function isQuestionAnswered(q) {
        if (!q) return false;
        if (q.q_type === "mc") return v7State.answers[q.question_id] !== undefined && v7State.answers[q.question_id] !== null;
        if (q.q_type === "tf") {
          const arr = v7State.answers[q.question_id];
          const len = Array.isArray(q.options_json) ? q.options_json.length : 4;
          if (!Array.isArray(arr)) return false;
          const filled = arr.filter(x => x === true || x === false).length;
          return filled >= len ? "done" : (filled > 0 ? "partial" : false);
        }
        if (q.q_type === "short") return String(v7State.answers[q.question_id] || "").trim().length > 0;
        if (q.q_type === "essay") {
          const ea = v7State.essayAnswers[q.question_id];
          const txt = ea && ea.typed_content && String(ea.typed_content.body || "").trim();
          const ph = ea && Array.isArray(ea.direct_photos) && ea.direct_photos.length > 0;
          return Boolean(txt || ph);
        }
        return false;
      }

      function updateExamPalette() {
        const bar = $("examPalette");
        const list = $("paletteList");
        const prog = $("paletteProgress");
        if (!bar || !list || !prog) return;
        const qs = v7State.questions || [];
        if (!qs.length) { bar.style.display = "none"; return; }
        bar.style.display = "flex";
        let doneCnt = 0;
        list.innerHTML = "";
        qs.forEach((q, i) => {
          const st = isQuestionAnswered(q);
          if (st === true || st === "done") doneCnt++;
          const b = document.createElement("button");
          b.type = "button";
          b.className = "pal-btn" + (st === true || st === "done" ? " done" : (st === "partial" ? " partial" : ""));
          b.textContent = String(i + 1);
          b.title = "Tới Câu " + (i + 1);
          b.onclick = () => {
            const target = document.querySelector(`.q-card[data-qid="${q.question_id}"]`);
            if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
          };
          list.appendChild(b);
        });
        prog.textContent = `Đã làm: ${doneCnt}/${qs.length} câu`;
      }

      function typeLabelVi(t) {
        if (t === "mc") return "Trắc nghiệm";
        if (t === "tf") return "Đúng / Sai";
        if (t === "short") return "Trả lời ngắn";
        if (t === "essay") return "Tự luận";
        return String(t || "").toUpperCase();
      }

      let currentExamFontSize = 16;
      if ($("btnFsDec")) $("btnFsDec").onclick = () => {
        currentExamFontSize = Math.max(13, currentExamFontSize - 1);
        document.documentElement.style.setProperty("--exam-fs", currentExamFontSize + "px");
      };
      if ($("btnFsInc")) $("btnFsInc").onclick = () => {
        currentExamFontSize = Math.min(22, currentExamFontSize + 1);
        document.documentElement.style.setProperty("--exam-fs", currentExamFontSize + "px");
      };

      function openSubmitConfirm() {
        if (v7State.shield) v7State.shield.suppressBlur(5000);
        const bg = $("submitModalBg");
        if (!bg) { submitV7Exam(false).catch(() => {}); return; }
        const qs = v7State.questions || [];
        const unanswered = qs.filter(q => {
          const st = isQuestionAnswered(q);
          return !(st === true || st === "done");
        }).length;
        const msg = $("submitModalMsg");
        if (msg) {
          msg.innerHTML = unanswered > 0
            ? `Em vẫn còn <b>${unanswered}/${qs.length} câu</b> chưa hoàn thành đầy đủ. Em có chắc chắn muốn nộp bài ngay bây giờ không?`
            : `Em đã hoàn thành <b>${qs.length}/${qs.length} câu</b>. Bấm <b>Xác nhận nộp bài</b> để hệ thống ghi nhận kết quả.`;
        }
        bg.style.display = "flex";
      }
      if ($("btnCancelSubmit")) $("btnCancelSubmit").onclick = () => { if ($("submitModalBg")) $("submitModalBg").style.display = "none"; };
      if ($("btnConfirmSubmit")) $("btnConfirmSubmit").onclick = () => {
        if ($("submitModalBg")) $("submitModalBg").style.display = "none";
        submitV7Exam(true).catch(() => {});
      };

      function renderV7Exam() {
        const _ls = $("loginScreen") || document.querySelector(".login-card, .login-box");
        if (_ls) _ls.style.display = "none";
        if ($("examScreen")) $("examScreen").style.display = "block";
        const _sbdVal = ($("v7Sbd") && $("v7Sbd").value) || ($("inpSBD") && $("inpSBD").value) || ($("inpSbd") && $("inpSbd").value) || "HS";
        if ($("hudStudent")) $("hudStudent").textContent = `${_sbdVal} • Mã đề ${v7State.examCode || ""} • Phách ${v7State.phachId || "LAN"}`;
        if ($("hudStatus")) $("hudStatus").textContent = v7State.transport === "relay" ? "📡 Đang thi qua mạng phòng máy LAN" : "🔐 Kết nối bảo mật • Đang làm bài";
        startLiveCountdown();
        paintWatermark(v7State.watermark);
        if (window.EduShieldIntegrityV87) {
          if (v7State.shield) { try { v7State.shield.stop(); } catch {} }
          const sp = v7State.securityPolicy || {};
          const spatial = (sp.immutable_floor && sp.immutable_floor.spatial_invariants) || {};
          const addEnh = sp.additive_enhancements || {};
          const isAssess = sp.exam_mode_type !== "practice";
          v7State.shield = window.EduShieldIntegrityV87.create({
            flow: "A",
            sessionId: v7State.sessionId,
            hbNonce: v7State.hbNonce,
            isAssessment: isAssess,
            graceBudgetSec: spatial.grace_budget_sec ?? 2,
            maxLeaves: spatial.max_leaves ?? 2,
            splitPct: spatial.detect_split_screen_pct ?? 25,
            spotlightMask: Boolean(addEnh.spotlight_mask),
            splitViewMask: Boolean(addEnh.progressive_section_lock),
            adaptiveReverseQuery: Boolean(addEnh.adaptive_reverse_query),
            onLock: (reason) => {
              if ($("v7LockDesc")) $("v7LockDesc").textContent = reason || "Phát hiện vi phạm quy chế phòng thi.";
              if ($("v7LockScreen")) $("v7LockScreen").style.display = "flex";
            },
            onFlag: (msg) => {
              const bn = $("v7IntegrityBanner");
              if (bn) {
                bn.textContent = "⚠️ " + msg;
                bn.style.display = "block";
                clearTimeout(bn._t);
                bn._t = setTimeout(() => { bn.style.display = "none"; }, 4500);
              }
            },
            onUrgentFlush: () => { pushV7HeartbeatNow(); }
          });
          v7State.shield.start();
          window.__esV7Shield = v7State.shield;
          if ($("btnV7ProctorUnlock")) {
            $("btnV7ProctorUnlock").onclick = () => {
              if ($("v7LockScreen")) $("v7LockScreen").style.display = "none";
              if (v7State.shield) v7State.shield.unlock();
              pushV7HeartbeatNow();
            };
          }
        }

        const safeFn = (window.__esExamRenderApi && window.__esExamRenderApi.safeMathHtml) || (x => String(x || ""));
        const v7RenderKatexFallback = (el) => {
          if (!el) return;
          if (window.katex && typeof window.katex.renderToString === "function") {
            el.querySelectorAll("es-math[b64]").forEach(node => {
              try {
                const raw = node.getAttribute("b64") || "";
                const bin = atob(raw);
                const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
                const tex = new TextDecoder().decode(bytes);
                const disp = node.getAttribute("display") === "1" || node.hasAttribute("display");
                const renderTex = disp ? tex : tex.replace(/\\frac(?=\{)/g, "\\dfrac");
                const sp = document.createElement("span");
                sp.className = "es-math-compiled";
                sp.innerHTML = window.katex.renderToString(renderTex, { displayMode: disp, throwOnError: false, strict: false });
                node.replaceWith(sp);
              } catch {}
            });
          }
          if (typeof window.renderMathInElement === "function") {
            try {
              window.renderMathInElement(el, {
                delimiters: [
                  { left: "$$", right: "$$", display: true },
                  { left: "\\[", right: "\\]", display: true },
                  { left: "$", right: "$", display: false },
                  { left: "\\(", right: "\\)", display: false }
                ],
                throwOnError: false,
                ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code", "option", "es-math"]
              });
            } catch {}
          }
        };
        const katexFn = (window.__esExamRenderApi && window.__esExamRenderApi.renderKatexIn) || v7RenderKatexFallback;
        const body = $("examBody");
        body.innerHTML = "";

        v7State.questions.forEach((q, idx) => {
          const card = document.createElement("div");
          card.className = "q-card";
          card.dataset.qid = q.question_id;
          let inner = "";
          if (q.q_type === "mc") {
            inner = (q.options_json || []).map((opt, oi) =>
              `<button type="button" class="opt-btn ${v7State.answers[q.question_id] === oi ? "selected" : ""}" data-oi="${oi}"><strong>${"ABCD"[oi] || oi + 1}.</strong> ${safeFn(opt)}</button>`
            ).join("");
          } else if (q.q_type === "tf") {
            const stmts = Array.isArray(q.options_json) ? q.options_json : [];
            const curArr = Array.isArray(v7State.answers[q.question_id]) ? v7State.answers[q.question_id] : [];
            inner = stmts.map((st, si) => {
              const keyLbl = (st && st.key) ? st.key : String.fromCharCode(97 + si);
              const stmtHtml = typeof st === "string" ? st : ((st && (st.html || st.text)) || "");
              const curVal = curArr[si];
              return `<div class="tf-row" data-si="${si}">
                <div class="tf-stmt"><strong>${keyLbl})</strong> ${safeFn(stmtHtml)}</div>
                <div class="tf-btns">
                  <button type="button" class="tf-choice js-v7-tf ${curVal === true ? "sel-true" : ""}" data-si="${si}" data-val="true">Đúng</button>
                  <button type="button" class="tf-choice js-v7-tf ${curVal === false ? "sel-false" : ""}" data-si="${si}" data-val="false">Sai</button>
                </div>
              </div>`;
            }).join("");
          } else if (q.q_type === "short") {
            const val = String(v7State.answers[q.question_id] || "").replace(/"/g, "&quot;");
            inner = `<input class="fill-input js-v7-short" value="${val}" placeholder="Nhập kết quả trả lời ngắn..." />`;
          } else if (q.q_type === "essay") {
            const cur = (v7State.essayAnswers[q.question_id] && v7State.essayAnswers[q.question_id].typed_content && v7State.essayAnswers[q.question_id].typed_content.body) || "";
            const photoCnt = (v7State.essayAnswers[q.question_id] && v7State.essayAnswers[q.question_id].direct_photos && v7State.essayAnswers[q.question_id].direct_photos.length) || 0;
            inner = `
              <div class="v7-essay-box">
                <div class="v7-phach-pill">🪪 Mã Phách giấy / QR: ${v7State.phachId || "AUTO"}</div>
                <textarea class="js-v7-essay-txt" placeholder="Gõ bài làm tự luận trực tiếp (hỗ trợ $...$) hoặc đính kèm ảnh chụp bài giấy...">${String(cur).replace(/</g, "&lt;")}</textarea>
                <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px;font-size:12px">
                  <label style="cursor:pointer;background:#e2e8f0;padding:5px 10px;border-radius:7px;font-weight:700">📷 Chụp / Đính kèm ảnh bài làm<input type="file" accept="image/*" capture="environment" class="js-v7-photo" style="display:none" /></label>
                  <span class="js-v7-photo-cnt">Ảnh đã đính kèm: ${photoCnt}</span>
                </div>
              </div>`;
          }
          const spAdd = (v7State.securityPolicy && v7State.securityPolicy.additive_enhancements) || {};
          const allowHp = spAdd.ai_dom_honeypot !== false && Boolean(v7State.honeypotSnippet);
          const hpHtml = allowHp ? `<span class="es-hp-canary" aria-hidden="true">${String(v7State.honeypotSnippet).replace(/</g, "&lt;")}</span>` : "";
          const splitBtnHtml = spAdd.progressive_section_lock ? `<div class="es-v90-split-bar"><button type="button" class="es-v90-split-btn js-v90-split-toggle">👁 Xem phương án (tạm ẩn đề)</button></div>` : "";
          card.innerHTML = `<div class="q-header"><span>Câu ${idx + 1}</span><span class="q-type-tag">${typeLabelVi(q.q_type)}</span></div><div class="q-text">${safeFn(q.stem_html)}</div>${hpHtml}${splitBtnHtml}<div class="es-v90-opts-wrap">${inner}</div>`;
          if (v7State.shield && typeof v7State.shield.markQuestionSeen === "function") v7State.shield.markQuestionSeen(q.question_id);
          const splitToggle = card.querySelector(".js-v90-split-toggle");
          if (splitToggle) {
            splitToggle.onclick = () => {
              const revealed = card.classList.toggle("es-v90-reveal-opts");
              splitToggle.textContent = revealed ? "📖 Quay lại xem đề (ẩn phương án)" : "👁 Xem phương án (tạm ẩn đề)";
            };
          }

          card.querySelectorAll(".opt-btn").forEach(btn => {
            btn.onclick = () => {
              v7State.answers[q.question_id] = Number(btn.dataset.oi);
              if (v7State.shield) {
                v7State.shield.markItemAnswered(q.question_id, idx + 1);
                if (typeof v7State.shield.checkReverseQueryOnAnswer === "function") {
                  v7State.shield.checkReverseQueryOnAnswer(q, idx + 1);
                }
              }
              card.querySelectorAll(".opt-btn").forEach(b => b.classList.remove("selected"));
              btn.classList.add("selected");
              persistLocalDraft();
              updateExamPalette();
              scheduleDebouncedHeartbeat();
            };
          });
          card.querySelectorAll(".js-v7-tf").forEach(btn => {
            btn.onclick = () => {
              const si = Number(btn.dataset.si);
              const val = btn.dataset.val === "true";
              const len = Array.isArray(q.options_json) ? q.options_json.length : 4;
              const arr = Array.isArray(v7State.answers[q.question_id]) ? [...v7State.answers[q.question_id]] : new Array(len).fill(null);
              arr[si] = val;
              v7State.answers[q.question_id] = arr;
              const row = btn.closest(".tf-row");
              if (row) {
                row.querySelectorAll(".js-v7-tf").forEach(b => { b.classList.remove("sel-true"); b.classList.remove("sel-false"); });
                btn.classList.add(val ? "sel-true" : "sel-false");
              }
              persistLocalDraft();
              updateExamPalette();
              scheduleDebouncedHeartbeat();
            };
          });
          const shInp = card.querySelector(".js-v7-short");
          if (shInp) {
            if (v7State.shield) v7State.shield.attachInputMonitor(shInp, q.question_id, idx + 1);
            shInp.oninput = () => {
              v7State.answers[q.question_id] = shInp.value;
              if (v7State.shield) v7State.shield.markItemAnswered(q.question_id, idx + 1);
              persistLocalDraft(); updateExamPalette();
            };
          }
          const esTa = card.querySelector(".js-v7-essay-txt");
          let esTimer = null;
          if (esTa) {
            if (v7State.shield) v7State.shield.attachInputMonitor(esTa, q.question_id, idx + 1);
            esTa.oninput = () => {
              v7State.essayAnswers[q.question_id] = { ...(v7State.essayAnswers[q.question_id] || {}), typed_content: { format: "richtext", body: esTa.value } };
              if (v7State.shield) v7State.shield.markItemAnswered(q.question_id, idx + 1);
              persistLocalDraft();
              updateExamPalette();
              if (esTimer) clearTimeout(esTimer);
              esTimer = setTimeout(() => {
                if (v7State.transport === "relay") {
                  v7Api("POST", `/lan/sessions/${v7State.sessionId}/heartbeat`, buildV7HeartbeatPayload()).catch(() => {});
                } else {
                  pushV7HeartbeatNow();
                }
              }, 400);
            };
          }
          const phInp = card.querySelector(".js-v7-photo");
          if (phInp) phInp.onchange = async () => {
            const f = phInp.files && phInp.files[0];
            if (!f) return;
            const cntEl = card.querySelector(".js-v7-photo-cnt");
            cntEl.textContent = "⏳ Đang nén ảnh JPEG & kiểm tra độ nét...";
            const photoCheck = v7State.shield ? v7State.shield.checkPhotoFreshness(f, idx + 1) : { isStale: false, ageSec: 0 };
            const imgObj = await compressAndCheckBlur(f, 1280, 0.72);
            let sha = "local_" + Date.now();
            try {
              if (v7State.transport === "cloud" && v7State.token && imgObj.data_base64) {
                const up = await v7Api("POST", "/v1/storage/assets", { content_type: imgObj.content_type, category: "student_essays", data_base64: imgObj.data_base64 });
                if (up && up.sha256) sha = up.sha256;
              }
            } catch {}
            const prev = v7State.essayAnswers[q.question_id] || {};
            const list = Array.isArray(prev.direct_photos) ? prev.direct_photos : [];
            list.push({ asset_sha256: sha, captured_at: new Date().toISOString(), blur_score: imgObj.blur_score, file_name: f.name, stale_gallery_photo: Boolean(photoCheck.isStale) });
            v7State.essayAnswers[q.question_id] = { ...prev, direct_photos: list };
            cntEl.textContent = imgObj.is_blurry
              ? `⚠️ Đã đính kèm ${list.length} ảnh (ảnh hơi mờ ${Math.round(imgObj.blur_score*100)}%, em nên chụp lại rõ hơn)`
              : `✅ Đã đính kèm ${list.length} ảnh (JPEG nét ${Math.round(imgObj.blur_score*100)}%)`;
            persistLocalDraft();
          };
          body.appendChild(card);
        });
        katexFn(body);
        updateExamPalette();
        $("btnSubmit").onclick = openSubmitConfirm;
      }

      function renderSubmitReceipt(sub) {
        v7State.active = false;
        if (v7State.timerHandle) clearInterval(v7State.timerHandle);
        if (v7State.shield) { try { v7State.shield.stop(); } catch {} }
        clearActiveSessionMeta();
        try { localStorage.removeItem(outboxKey()); localStorage.removeItem(pendingSubmitKey()); } catch {}
        esV90IdbDel(outboxKey()); esV90IdbDel(pendingSubmitKey());
        const sObj = sub || {};
        if ($("examPalette")) $("examPalette").style.display = "none";
        if ($("btnSubmit")) $("btnSubmit").style.display = "none";
        const stMap = { FINALIZED: "Đã chốt điểm", AWAITING_ESSAY_GRADING: "Đã chấm trắc nghiệm (chờ chấm tự luận)", AUTO_GRADED: "Đã chấm tự động", QUEUED_LAN: "Đã lưu tại máy chủ phòng thi" };
        const stText = stMap[sObj.grading_state] || sObj.grading_state || "Đã ghi nhận bài làm";
        const doneCnt = (v7State.questions || []).filter(q => { const s = isQuestionAnswered(q); return s === true || s === "done"; }).length;
        const subTimeStr = new Date().toLocaleTimeString("vi-VN");
        $("examBody").innerHTML = `<div class="q-card" id="v7SubmitReceipt" style="text-align:center;padding:28px 20px;border:2px solid #16a34a"><h3 style="color:#15803d;margin-top:0">✅ Đã nộp bài thành công!</h3><p style="background:#f0fdf4;display:inline-block;padding:6px 14px;border-radius:999px;font-weight:700;color:#166534">🧾 Mã Biên lai / Phách: ${sObj.phach_id || v7State.phachId || "LAN"} • Lúc ${subTimeStr}</p><p><b>Đã hoàn thành:</b> ${doneCnt}/${(v7State.questions || []).length} câu • <b>Trạng thái:</b> ${stText}</p><p style="font-size:18px"><b>Điểm trắc nghiệm:</b> ${sObj.objective_score ?? "--"} • <b>Tổng điểm hiện tại:</b> ${sObj.total_score ?? "--"}</p><p style="font-size:13px;color:#475569">Bài làm đã được lưu an toàn trên máy chủ Hội đồng thi. Em yên tâm ngồi tại chỗ chờ hiệu lệnh của Giám thị.</p></div>`;
      }

      async function submitV7Exam(_fromAuto = false, queueTicket = "") {
        const pathUrl = v7State.transport === "relay"
          ? `/lan/sessions/${v7State.sessionId}/submit`
          : `/v1/sessions/${v7State.sessionId}/submit`;
        const payload = { lease_id: v7State.leaseId, answers: v7State.answers, essay_answers: v7State.essayAnswers, ...(v7State.shield ? v7State.shield.getDeltaPayload() : {}) };
        if (queueTicket) payload.queue_ticket = queueTicket;
        try {
          const res = await v7Api("POST", pathUrl, payload);
          if (res && res.queued) {
            const wMs = Math.max(800, Number(res.wait_ms || 2000));
            const targetAt = Date.now() + wMs;
            const posTxt = res.position ? ("#" + res.position) : "";
            let qCard = $("v7SubmitQueueCard");
            if (!qCard && $("examBody")) {
              $("examBody").insertAdjacentHTML("afterbegin", '<div id="v7SubmitQueueCard" class="q-card" style="border:2px solid #2563eb;background:#eff6ff;color:#1e3a8a"></div>');
              qCard = $("v7SubmitQueueCard");
            }
            await new Promise(resolve => {
              const tick = () => {
                const leftSec = Math.max(0, Math.ceil((targetAt - Date.now()) / 1000));
                if ($("hudStatus")) $("hudStatus").textContent = `⏳ Xếp hàng nộp bài ${posTxt} • Còn ~${leftSec}s`;
                if (qCard) {
                  qCard.innerHTML = `<b>🔒 Bài làm đã chốt an toàn đúng giờ!</b> Đang xếp hàng chuyển về Hội đồng thi (vị trí <b>${posTxt}</b>) — dự kiến hoàn tất sau <b>${leftSec}s</b>. Em yên tâm giữ nguyên màn hình, không tải lại trang.`;
                }
                if (Date.now() >= targetAt) { clearInterval(iv); resolve(); }
              };
              const iv = setInterval(tick, 500);
              tick();
            });
            return await submitV7Exam(true, res.queue_ticket || queueTicket);
          }
          v7State.active = false;
          if (v7State.timerHandle) clearInterval(v7State.timerHandle);
          clearActiveSessionMeta();
          try { localStorage.removeItem(outboxKey()); localStorage.removeItem(pendingSubmitKey()); } catch {}
        esV90IdbDel(outboxKey()); esV90IdbDel(pendingSubmitKey());
          renderSubmitReceipt(res.submission || res);
          return res;
        } catch (err) {
          persistLocalDraft();
          try { localStorage.setItem(pendingSubmitKey(), JSON.stringify({ pathUrl, payload })); } catch {}
          esV90IdbSet(pendingSubmitKey(), { pathUrl, payload });
          $("examBody").insertAdjacentHTML("afterbegin", `<div class="q-card" style="border:2px solid #d97706;background:#fffbeb"><b>⚠️ Mạng gián đoạn khi nộp bài!</b> Bài làm đã được khóa an toàn trong bộ nhớ máy và sẽ tự gửi lại ngay khi có mạng (${String(err.message).replace(/</g, "&lt;")}).</div>`);
          throw err;
        }
      }

      // Tu dong day lai bai nop dang treo ngay khi mang hoi phuc & chuyen thang man hinh Bien lai (CHAOS-3)
      window.addEventListener("online", async () => {
        if (!v7State.sessionId) return;
        let item = null;
        try {
          const raw = localStorage.getItem(pendingSubmitKey());
          if (raw) item = JSON.parse(raw);
        } catch {}
        if (!item) item = await esV90IdbGet(pendingSubmitKey());
        if (!item || !item.pathUrl) return;
        const reconnectJitterMs = Math.floor(Math.random() * 3000);
        setTimeout(() => {
          v7Api("POST", item.pathUrl, item.payload).then(res => {
            renderSubmitReceipt(res && (res.submission || res));
            if ($("hudStatus")) $("hudStatus").textContent = "✅ Đã tự động đồng bộ bài nộp sau khi có mạng!";
          }).catch(() => {});
        }, reconnectJitterMs);
      });

      async function startV7Exam() {
        try {
          v7State.transport = $("v7Transport").value;
          v7State.endpoint = $("v7Endpoint").value.trim() || (v7State.transport === "relay" ? "http://127.0.0.1:8790" : "http://127.0.0.1:8787");
          v7State.token = $("v7Token").value.trim();
          const rawCode = $("v7VaultId").value.trim();
          const isShortCode = /^ES-[A-Z0-9]{4}$/i.test(rawCode);
          const sbd = (($("v7Sbd") && $("v7Sbd").value) || ($("inpSBD") && $("inpSBD").value) || ($("inpSbd") && $("inpSbd").value) || "8A01").trim();
          const classId = $("v7ClassId").value.trim() || "8A";

          let pathUrl = "/v1/sessions/start";
          if (v7State.transport === "relay") pathUrl = "/lan/sessions/start";
          else if (!v7State.token && isShortCode) pathUrl = "/v1/sessions/join-room";

          const qStoreKey = "es_v86_jticket_" + rawCode.toUpperCase() + "_" + sbd.toUpperCase();
          let savedTicket = "";
          try { savedTicket = sessionStorage.getItem(qStoreKey) || ""; } catch {}
          const reqBody = {
            school_id: v7State.schoolId || undefined,
            vault_id: isShortCode ? undefined : rawCode,
            room_code: isShortCode ? rawCode.toUpperCase() : undefined,
            shift_no: Number($("v7ShiftNo").value || 1),
            student_sbd: sbd,
            class_id: classId,
            room_beacon: ($("v7RoomBeacon") && $("v7RoomBeacon").value.trim()) || undefined,
            queue_ticket: savedTicket || undefined
          };
          let res = await v7Api("POST", pathUrl, reqBody);
          while (res && res.queued) {
            if (res.queue_ticket) {
              try { sessionStorage.setItem(qStoreKey, res.queue_ticket); } catch {}
            }
            const qBox = $("v7QueueBox");
            const qTitle = $("v7QueueTitle");
            const qDesc = $("v7QueueDesc");
            const qBar = $("v7QueueBar");
            const btnStart = $("btnV7Start");
            if (btnStart) btnStart.disabled = true;
            const totalWaitMs = Math.max(1000, Number(res.wait_ms || 3000));
            const targetAt = Date.now() + totalWaitMs;
            if (qBox) qBox.style.display = "block";
            await new Promise(resolve => {
              const tick = () => {
                const leftMs = Math.max(0, targetAt - Date.now());
                const leftSec = Math.ceil(leftMs / 1000);
                const mm = String(Math.floor(leftSec / 60)).padStart(2, "0");
                const ss = String(leftSec % 60).padStart(2, "0");
                if (qTitle) qTitle.textContent = `⏳ Đang xếp hàng nhận đề • Vị trí #${res.position || 1} • Còn ${mm}:${ss}`;
                if (qDesc) qDesc.textContent = res.message || "Không mất thời gian làm bài — đồng hồ chỉ chạy khi em nhận đề thành công.";
                if (qBar) qBar.style.width = Math.min(98, Math.max(8, Math.round(((totalWaitMs - leftMs) / totalWaitMs) * 100))) + "%";
                if (leftMs <= 0) { clearInterval(iv); resolve(); }
              };
              const iv = setInterval(tick, 400);
              tick();
            });
            res = await v7Api("POST", pathUrl, { ...reqBody, queue_ticket: res.queue_ticket });
          }
          try { sessionStorage.removeItem(qStoreKey); } catch {}
          if ($("v7QueueBox")) $("v7QueueBox").style.display = "none";
          if ($("btnV7Start")) $("btnV7Start").disabled = false;
          if (res.queue_policy) v7State.queuePolicy = res.queue_policy;
          if (res.student_token) {
            v7State.token = res.student_token;
            if ($("v7Token")) $("v7Token").value = res.student_token;
          }
          v7State.active = true;
          v7State.autoSubmitted = false;
          v7State.sessionId = res.session_id;
          v7State.leaseId = res.lease_id;
          v7State.phachId = res.phach_id || "";
          v7State.examCode = res.exam_code || "";
          v7State.roomCode = res.room_code || rawCode;
          v7State.durationMin = Number(res.duration_min || 45);
          v7State.deadlineMs = Number(res.server_deadline_ms || (Date.now() + v7State.durationMin * 60000));
          v7State.watermark = res.watermark_code || "";
          v7State.securityPolicy = res.security_policy || null;
          v7State.hbNonce = res.hb_nonce || "";
          v7State.honeypotSnippet = res.honeypot_snippet || "";
          v7State.questions = res.questions || [];
          saveActiveSessionMeta();
          persistLocalDraft();
          renderV7Exam();
          return res;
        } catch (e) {
          $("v7JoinMsg").style.color = "#b91c1c";
          $("v7JoinMsg").textContent = "Lỗi vào thi v7: " + e.message;
          throw e;
        }
      }

      async function claimTransferPin(override = null) {
        try {
          v7State.transport = "cloud";
          v7State.endpoint = (override && override.endpoint) || $("v7Endpoint").value.trim() || "http://127.0.0.1:8787";
          v7State.token = $("v7Token").value.trim();
          const sid = (override && override.sessionId) || $("v7TransferSess").value.trim();
          const pin = (override && override.pin) || $("v7TransferPin").value.trim();
          const sbd = (override && override.sbd) || (($("v7Sbd") && $("v7Sbd").value) || "").trim();
          const roomOrVault = (override && override.roomCode) || $("v7VaultId").value.trim();

          let res;
          if (sid && v7State.token && !(override && override.useSbdRescue)) {
            res = await v7Api("POST", `/v1/sessions/${encodeURIComponent(sid)}/claim-transfer`, { pin });
            res.session_id = sid;
          } else {
            const isShort = /^ES-[A-Z0-9]{4}$/i.test(roomOrVault);
            res = await v7Api("POST", "/v1/sessions/claim-by-sbd", {
              school_id: (override && override.schoolId) || undefined,
              room_code: isShort ? roomOrVault.toUpperCase() : undefined,
              vault_id: isShort ? undefined : (roomOrVault || undefined),
              student_sbd: sbd,
              pin
            });
            if (res.student_token) {
              v7State.token = res.student_token;
              if ($("v7Token")) $("v7Token").value = res.student_token;
            }
          }
          v7State.active = true;
          v7State.autoSubmitted = false;
          v7State.sessionId = res.session_id || sid;
          v7State.leaseId = res.lease_id;
          if (res.exam_code) v7State.examCode = res.exam_code;
          if (res.phach_id) v7State.phachId = res.phach_id;
          if (res.duration_min) v7State.durationMin = Number(res.duration_min);
          if (res.student_sbd && $("v7Sbd")) $("v7Sbd").value = res.student_sbd;
          v7State.answers = { ...(res.draft_answers || {}) };
          v7State.extraTimeSec = Number(res.extra_time_sec || 0);
          v7State.deadlineMs = Number(res.server_deadline_ms || (Date.now() + (v7State.durationMin * 60 + v7State.extraTimeSec) * 1000));
          v7State.watermark = res.watermark_code || "";
          if (Array.isArray(res.questions) && res.questions.length) {
            v7State.questions = res.questions;
            saveActiveSessionMeta();
            persistLocalDraft();
            renderV7Exam();
          } else {
            paintWatermark(v7State.watermark);
            paintTimerText();
          }
          $("v7JoinMsg").style.color = "#15803d";
          $("v7JoinMsg").textContent = `✅ Đã nhận lại phiên thi (+${v7State.extraTimeSec}s bù giờ, khôi phục ${Object.keys(v7State.answers).length} câu nháp)!`;
          return res;
        } catch (e) {
          $("v7JoinMsg").style.color = "#b91c1c";
          $("v7JoinMsg").textContent = "Lỗi đổi máy: " + e.message;
          throw e;
        }
      }

      $("btnV7Start").onclick = () => startV7Exam().catch(() => {});
      $("btnV7ClaimPin").onclick = () => claimTransferPin().catch(() => {});
      window.__esV7Exam = { state: v7State, startV7Exam, submitV7Exam, claimTransferPin, compressAndCheckBlur };

      async function tryAutoResumeF5() {
        try {
          const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
          if (!raw) return false;
          const saved = JSON.parse(raw);
          if (!saved || !saved.sessionId || !saved.leaseId || saved.transport !== "cloud") return false;
          if (saved.deadlineMs && Date.now() > saved.deadlineMs + 60000) { clearActiveSessionMeta(); return false; }
          v7State.transport = "cloud";
          v7State.endpoint = saved.endpoint || initialCore || "http://127.0.0.1:8787";
          v7State.token = saved.token || "";
          const res = await v7Api("POST", `/v1/sessions/${encodeURIComponent(saved.sessionId)}/resume`, { lease_id: saved.leaseId });
          if (!res || !res.ok || !Array.isArray(res.questions)) return false;

          let localDraft = { ts: 0, answers: {}, essayAnswers: {} };
          try {
            const oRaw = localStorage.getItem("es_v76_outbox_" + saved.sessionId);
            if (oRaw) localDraft = JSON.parse(oRaw) || localDraft;
          } catch {}
          try {
            const idbDraft = await esV90IdbGet("es_v76_outbox_" + saved.sessionId);
            if (idbDraft && Number(idbDraft.ts || 0) >= Number(localDraft.ts || 0)) {
              localDraft = idbDraft;
            }
          } catch {}

          v7State.active = true;
          v7State.autoSubmitted = false;
          v7State.sessionId = res.session_id;
          v7State.leaseId = res.lease_id;
          v7State.phachId = res.phach_id || saved.phachId || "";
          v7State.examCode = res.exam_code || saved.examCode || "";
          v7State.roomCode = res.room_code || saved.roomCode || "";
          v7State.durationMin = Number(res.duration_min || saved.durationMin || 45);
          v7State.extraTimeSec = Number(res.extra_time_sec || 0);
          v7State.deadlineMs = Number(res.server_deadline_ms || saved.deadlineMs || (Date.now() + 45 * 60000));
          v7State.watermark = res.watermark_code || saved.watermark || "";
          if ($("v7Sbd") && (res.student_sbd || saved.sbd)) $("v7Sbd").value = res.student_sbd || saved.sbd;
          if ($("v7ClassId") && (res.class_id || saved.classId)) $("v7ClassId").value = res.class_id || saved.classId;
          v7State.answers = { ...(res.draft_answers || {}), ...(localDraft.answers || {}) };
          v7State.essayAnswers = { ...(res.draft_essay_answers || {}), ...(localDraft.essayAnswers || {}) };
          v7State.questions = res.questions;
          saveActiveSessionMeta();
          renderV7Exam();
          if ($("hudStatus")) $("hudStatus").textContent = "🔐 Đã tự động khôi phục phiên thi sau tải lại trang!";
          return true;
        } catch (err) {
          if (String(err && err.message || "").includes("ALREADY_SUBMITTED") || String(err && err.message || "").includes("REVOKED")) {
            clearActiveSessionMeta();
          }
          return false;
        }
      }

      if (initialRescue) {
        const parts = initialRescue.split("|");
        const [rSchool, rRoom, rSbd, rPin, rSid] = parts;
        if (rPin && rSbd) {
          claimTransferPin({
            endpoint: initialCore || "http://127.0.0.1:8787",
            schoolId: rSchool, roomCode: rRoom, sbd: rSbd, pin: rPin, sessionId: rSid,
            useSbdRescue: true
          }).catch(() => {});
        }
      } else {
        tryAutoResumeF5();
      }
    })();
