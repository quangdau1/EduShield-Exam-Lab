// EduShield v9.0 — Round 27: Council Hub Anti-AI BYOD Presets & End-to-End Policy Contract Audit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildSecurityPolicy, publicSecurityPolicy } from "../services/cloud-core/src/integrity-v87.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const ttHtml = readRel("portal/trungtam-v7.html");

  // R27-1: UI Hoi dong thi co du 3 o tich chong AI BYOD & 3 nut chon nhanh 1 cham
  assert.equal(ttHtml.includes('id="vSpotlightMask"'), true, "R27-1a: Co o tich vSpotlightMask");
  assert.equal(ttHtml.includes('id="vSplitViewMask"'), true, "R27-1b: Co o tich vSplitViewMask");
  assert.equal(ttHtml.includes('id="vReverseQuery"'), true, "R27-1c: Co o tich vReverseQuery");
  assert.equal(ttHtml.includes('id="btnSecPresetStd"') && ttHtml.includes('id="btnSecPresetLab"') && ttHtml.includes('id="btnSecPresetHomeAi"'), true, "R27-1d: Co du 3 nut chon nhanh muc bao ve");

  // R27-2: Payload niem phong ket sat noi day du 3 co additive_enhancements
  assert.equal(ttHtml.includes('spotlight_mask: Boolean($("vSpotlightMask") && $("vSpotlightMask").checked)'), true, "R27-2a: Noi day spotlight_mask");
  assert.equal(ttHtml.includes('progressive_section_lock: Boolean($("vSplitViewMask") && $("vSplitViewMask").checked)'), true, "R27-2b: Noi day progressive_section_lock");
  assert.equal(ttHtml.includes('adaptive_reverse_query: Boolean($("vReverseQuery") && $("vReverseQuery").checked)'), true, "R27-2c: Noi day adaptive_reverse_query");
  assert.equal(ttHtml.includes('function applySecurityPreset(mode)'), true, "R27-2d: Co ham applySecurityPreset(mode)");

  // R27-3: Hop dong dau-cuoi Backend buildSecurityPolicy cho ca 3 che do
  const stdPol = publicSecurityPolicy(buildSecurityPolicy({
    exam_mode_type: "assessment",
    security_policy: { additive_enhancements: { rolling_beacon_30s: false, ai_dom_honeypot: true, spotlight_mask: false, progressive_section_lock: false, adaptive_reverse_query: false } }
  }));
  assert.equal(stdPol.additive_enhancements.spotlight_mask, false, "R27-3a: Che do Chuan tat spotlight_mask");
  assert.equal(stdPol.additive_enhancements.ai_dom_honeypot, true, "R27-3a: Che do Chuan bat ai_dom_honeypot");

  const homeAiPol = publicSecurityPolicy(buildSecurityPolicy({
    exam_mode_type: "assessment",
    security_policy: { additive_enhancements: { rolling_beacon_30s: false, ai_dom_honeypot: true, spotlight_mask: true, progressive_section_lock: true, adaptive_reverse_query: true } }
  }));
  assert.equal(homeAiPol.beacon_secret, undefined, "R27-3b: Khong lo beacon_secret xuong trinh duyet");
  assert.equal(homeAiPol.additive_enhancements.spotlight_mask, true, "R27-3b: Che do Thi tai nha bat spotlight_mask");
  assert.equal(homeAiPol.additive_enhancements.progressive_section_lock, true, "R27-3b: Che do Thi tai nha bat progressive_section_lock");
  assert.equal(homeAiPol.additive_enhancements.adaptive_reverse_query, true, "R27-3b: Che do Thi tai nha bat adaptive_reverse_query");
  assert.equal(homeAiPol.immutable_floor.post_exam_psychometrics.longitudinal_self_baseline, true, "R27-3c: Giu nguyen San Bat Bien Hau kiem 5 chi so");

  // R27-4: Dong bo byte-to-byte hosting_public/portal/trungtam-v7.html
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R27-4: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R27_COUNCIL_ANTI_AI_PRESETS_OK: 4/4 groups PASS (UI 3 Presets + 3 BYOD Toggles + Backend Policy E2E + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
