// EduShield v9.0 — Round 25: Web BYOD Anti-AI Shield (Spotlight Curtain, Split Stem/Options, LaTeX-Safe DOM Honeypot, Adaptive Reverse Query)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { buildSecurityPolicy, publicSecurityPolicy, generateSessionHoneypot } from "../services/cloud-core/src/integrity-v87.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

function makeMockDom() {
  const elements = new Map();
  const makeEl = (tag) => ({
    tagName: String(tag || "DIV").toUpperCase(),
    id: "",
    textContent: "",
    innerHTML: "",
    style: {},
    attributes: {},
    children: [],
    parentNode: null,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    setAttribute(k, v) { this.attributes[k] = v; },
    appendChild(ch) {
      ch.parentNode = this;
      this.children.push(ch);
      if (ch.id) elements.set(ch.id, ch);
      return ch;
    },
    removeChild(ch) {
      this.children = this.children.filter((x) => x !== ch);
      if (ch.id) elements.delete(ch.id);
      ch.parentNode = null;
    },
    closest() { return null; }
  });

  const head = makeEl("head");
  const body = makeEl("body");
  const docListeners = [];
  const winListeners = [];
  const document = {
    head,
    body,
    visibilityState: "visible",
    fullscreenElement: null,
    createElement: makeEl,
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => [],
    addEventListener: (evt, fn, opt) => docListeners.push({ evt, fn, opt }),
    removeEventListener: (evt, fn) => {
      const idx = docListeners.findIndex((x) => x.evt === evt && x.fn === fn);
      if (idx >= 0) docListeners.splice(idx, 1);
    }
  };
  const window = {
    document,
    innerWidth: 1024,
    innerHeight: 768,
    performance: { now: () => Date.now() },
    addEventListener: (evt, fn) => winListeners.push({ evt, fn }),
    removeEventListener: () => {}
  };
  return { window, document, elements, docListeners };
}

async function main() {
  // R25-1: Backend buildSecurityPolicy giu du 4 co additive_enhancements & khong lo beacon_secret
  const pol = buildSecurityPolicy({
    exam_mode_type: "assessment",
    additive_enhancements: {
      spotlight_mask: true,
      progressive_section_lock: true,
      adaptive_reverse_query: true,
      ai_dom_honeypot: true
    }
  });
  const pubPol = publicSecurityPolicy(pol);
  assert.equal(pubPol.beacon_secret, undefined, "R25-1a: Khong lo beacon_secret");
  assert.equal(pubPol.additive_enhancements.spotlight_mask, true, "R25-1b: spotlight_mask=true");
  assert.equal(pubPol.additive_enhancements.progressive_section_lock, true, "R25-1c: progressive_section_lock=true");
  assert.equal(pubPol.additive_enhancements.adaptive_reverse_query, true, "R25-1d: adaptive_reverse_query=true");
  assert.equal(pubPol.additive_enhancements.ai_dom_honeypot, true, "R25-1e: ai_dom_honeypot=true");

  const hp = generateSessionHoneypot("sess-r25", "HS8A01");
  assert.ok(hp && hp.snippet && hp.token, "R25-1f: Sinh duoc honeypot snippet cho phien");

  // R25-2: Mo phong DOM chay EduShieldIntegrityV87 voi Spotlight + SplitView + ReverseQuery
  const shieldCode = readRel("portal/shared/integrity-shield-v87.js");
  const { window, document, elements } = makeMockDom();
  const sandbox = {
    window,
    globalThis: window,
    document,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    Date,
    Math,
    JSON,
    TextEncoder,
    TextDecoder,
    console
  };
  vm.runInNewContext(shieldCode, sandbox);
  assert.ok(window.EduShieldIntegrityV87 && typeof window.EduShieldIntegrityV87.create === "function", "R25-2a: Nap duoc EduShieldIntegrityV87");

  // R25-2b: Mac dinh (spotlightMask=false) khong tao man rem, bao toan 100% hanh vi cu
  const legacyShield = window.EduShieldIntegrityV87.create({ sessionId: "legacy-1", spotlightMask: false, splitViewMask: false });
  legacyShield.start();
  assert.equal(elements.has("esV90SpotCurtain"), false, "R25-2b: Mac dinh khong tao #esV90SpotCurtain");
  assert.equal(document.body.classList.contains("es-v90-split-mode"), false, "R25-2b: Mac dinh khong bat split-mode");
  legacyShield.stop();

  // R25-2c: Khi bat spotlightMask + splitViewMask + adaptiveReverseQuery
  const byodShield = window.EduShieldIntegrityV87.create({
    sessionId: "byod-1",
    spotlightMask: true,
    splitViewMask: true,
    adaptiveReverseQuery: true
  });
  byodShield.start();
  assert.equal(elements.has("esV90SpotCurtain"), true, "R25-2c: Tao duoc #esV90SpotCurtain khi bat spotlightMask");
  assert.equal(document.body.classList.contains("es-v90-split-mode"), true, "R25-2c: Bat class es-v90-split-mode");

  byodShield.illuminateSpotlight(240, 320, null);
  assert.ok(String(elements.get("esV90SpotCurtain").style.background || "").includes("radial-gradient"), "R25-2d: Chieu sang dung toa do radial-gradient");

  byodShield.markQuestionSeen("Q_VD_01");
  const rqRes = byodShield.checkReverseQueryOnAnswer({ question_id: "Q_VD_01", level: "VD", difficulty_tier: 2 }, 3);
  assert.equal(rqRes.isFastHard, true, "R25-2e: Phat hien tra loi nhanh cau VD (<5s)");
  assert.equal(rqRes.triggered, true, "R25-2e: Kich hoat truy van nguoc khi bat adaptiveReverseQuery");
  assert.equal(elements.has("esV90RqBg"), true, "R25-2e: Hien modal truy van nguoc #esV90RqBg");
  const delta = byodShield.getDeltaPayload();
  assert.equal(delta.ev_delta.some((t) => Number(t[2]) === 12), true, "R25-2f: Ghi su kien fast_hard_ans (code 12) vao so cai SHA-256");
  assert.notEqual(delta.ev_head, "GENESIS", "R25-2f: Cap nhat chuoi bam SHA-256 ev_head");

  byodShield.stop();
  assert.equal(elements.has("esV90SpotCurtain"), false, "R25-2g: Don sach #esV90SpotCurtain khi stop()");
  assert.equal(document.body.classList.contains("es-v90-split-mode"), false, "R25-2g: Go class es-v90-split-mode khi stop()");

  // R25-3: Hop dong noi day trong exam-runtime-v7.js & dong bo hosting_public
  const rtCode = readRel("portal/shared/exam-runtime-v7.js");
  assert.equal(rtCode.includes("spotlightMask: Boolean(addEnh.spotlight_mask)"), true, "R25-3a: Noi day spotlightMask");
  assert.equal(rtCode.includes("splitViewMask: Boolean(addEnh.progressive_section_lock)"), true, "R25-3b: Noi day splitViewMask");
  assert.equal(rtCode.includes("adaptiveReverseQuery: Boolean(addEnh.adaptive_reverse_query)"), true, "R25-3c: Noi day adaptiveReverseQuery");
  assert.equal(rtCode.includes('class="es-v90-opts-wrap"'), true, "R25-3d: Boc vung phuong an cho che do phan tach De/Dap an");
  assert.equal(rtCode.includes("</div>${hpHtml}"), true, "R25-3e: Dat honeypot .es-hp-canary ben ngoai .q-text de khong pha cong thuc LaTeX");

  for (const rel of ["portal/shared/integrity-shield-v87.js", "portal/shared/exam-runtime-v7.js"]) {
    assert.equal(readRel(rel), readRel("hosting_public/" + rel), "R25-4: Dong bo byte-to-byte hosting_public/" + rel);
  }

  console.log("R25_BYOD_ANTI_AI_SHIELD_OK: 4/4 groups PASS (Policy + Spotlight + SplitView + LaTeX-Safe Honeypot + ReverseQuery + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
