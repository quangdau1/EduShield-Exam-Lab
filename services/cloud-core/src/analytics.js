// EduShield v7.2 — Classical Test Theory Item Analytics (Difficulty p & Discrimination D — 27% Rule)

export async function recomputeVaultItemAnalytics({ store, ctx, vaultId }) {
  const subs = (await store.listSubmissions(ctx, { vault_id: vaultId })).filter(s => s.grading_state === "FINALIZED" || s.objective_score != null);
  const n = subs.length;
  if (!n) return { vault_id: vaultId, student_count: 0, items: [] };

  // Sap xep thi sinh theo tong diem giam dan -> nhom 27% cao & 27% thap
  const sorted = subs.slice().sort((a, b) => Number(b.total_score || 0) - Number(a.total_score || 0));
  const groupSize = Math.max(1, Math.round(n * 0.27));
  const upperIds = new Set(sorted.slice(0, groupSize).map(s => s.submission_id));
  const lowerIds = new Set(sorted.slice(Math.max(0, n - groupSize)).map(s => s.submission_id));

  const perQ = new Map();
  for (const s of sorted) {
    for (const b of s.breakdown || []) {
      if (b.earned == null || !b.max || b.max <= 0) continue;
      const ratio = Math.max(0, Math.min(1, Number(b.earned) / Number(b.max)));
      let st = perQ.get(b.question_id);
      if (!st) {
        st = { question_id: b.question_id, allSum: 0, allCnt: 0, upSum: 0, upCnt: 0, loSum: 0, loCnt: 0 };
        perQ.set(b.question_id, st);
      }
      st.allSum += ratio;
      st.allCnt++;
      if (upperIds.has(s.submission_id)) { st.upSum += ratio; st.upCnt++; }
      if (lowerIds.has(s.submission_id)) { st.loSum += ratio; st.loCnt++; }
    }
  }

  const report = [];
  for (const st of perQ.values()) {
    const p = st.allCnt ? Number((st.allSum / st.allCnt).toFixed(3)) : 0;
    const pUp = st.upCnt ? st.upSum / st.upCnt : p;
    const pLo = st.loCnt ? st.loSum / st.loCnt : p;
    const d = Number((pUp - pLo).toFixed(3));

    const meta = await store.updateQuestionAnalytics(ctx, st.question_id, p, d);
    const bloom = String((meta && meta.taxonomy_tags && meta.taxonomy_tags.bloom) || "").toUpperCase();

    const flags = [];
    if (st.allCnt >= 10 && d < 0.15) flags.push("SUSPECT_BAD_KEY_OR_POOR_DISCRIM");
    if (bloom === "NB" && p < 0.40) flags.push("TOO_HARD_FOR_NB");
    if ((bloom === "VD" || bloom === "VDC") && p > 0.90) flags.push("TOO_EASY_FOR_VD");

    report.push({
      question_id: st.question_id,
      bloom,
      attempts: st.allCnt,
      empirical_p: p,
      empirical_d: d,
      flags
    });
  }

  await store.appendAudit(ctx, "ITEM_ANALYTICS_RECOMPUTED", vaultId, { student_count: n, item_count: report.length });
  return { vault_id: vaultId, student_count: n, items: report };
}