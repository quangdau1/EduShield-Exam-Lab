// EduShield v8.7 — Server-Side Psychometric Forensics (5 Chi so + Ho so Doc Ca nhan + PENDING_VERIFICATION)

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mad(arr, med) {
  if (!arr.length) return 0;
  return median(arr.map(x => Math.abs(x - med)));
}

function bloomBucket(b) {
  const u = String(b || "TH").trim().toUpperCase();
  if (u === "NB" || u === "KNOWLEDGE") return "NB";
  if (u === "VD" || u === "APPLICATION") return "VD";
  if (u === "VDC" || u === "HIGH_APPLICATION") return "VDC";
  return "TH";
}

export function extractSessionMetrics({ submission, session, ledger, bloomByQid = {} }) {
  const bd = Array.isArray(submission?.breakdown)
    ? submission.breakdown
    : (Array.isArray(submission?.breakdown_json) ? submission.breakdown_json : []);
  const timings = (ledger && ledger.item_timings) || {};
  const draftAns = (session && session.draft_answers) || {};
  const byBloom = {
    NB: { ok: 0, tot: 0, secSum: 0, secCnt: 0 },
    TH: { ok: 0, tot: 0, secSum: 0, secCnt: 0 },
    VD: { ok: 0, tot: 0, secSum: 0, secCnt: 0 },
    VDC: { ok: 0, tot: 0, secSum: 0, secCnt: 0 }
  };
  const wrongAnswers = {};
  const chosenAnswers = {};
  const itemMsMap = {};
  const itemTsMap = {};
  const correctHardQids = [];

  for (const row of bd) {
    const qid = row.question_id;
    const b = bloomBucket(row.bloom || bloomByQid[qid] || "TH");
    if (row.q_type === "essay") continue;
    const maxPts = Number(row.max_pts ?? row.max ?? 0);
    const earned = Number(row.earned_pts ?? row.earned ?? 0);
    const isCorrect = row.correct === true || (maxPts > 0 && earned >= maxPts * 0.99);
    byBloom[b].tot++;
    if (isCorrect) byBloom[b].ok++;

    const tObj = timings[qid];
    const ms = tObj && typeof tObj === "object" ? Number(tObj.ms || 0) : Number(tObj || 0);
    const ts = tObj && typeof tObj === "object" ? Number(tObj.ts || 0) : 0;
    if (ms > 0) {
      byBloom[b].secSum += ms / 1000;
      byBloom[b].secCnt++;
      itemMsMap[qid] = ms;
    }
    if (ts > 0) itemTsMap[qid] = ts;

    const ansVal = row.student_answer !== undefined ? row.student_answer : draftAns[qid];
    if (ansVal !== undefined && ansVal !== null && ansVal !== "") {
      const normAns = typeof ansVal === "object" ? JSON.stringify(ansVal) : String(ansVal);
      chosenAnswers[qid] = normAns;
      if (!isCorrect) wrongAnswers[qid] = normAns;
    }
    if (isCorrect && (b === "VD" || b === "VDC")) correctHardQids.push(qid);
  }

  // Vector tu luan
  let wpmMax = 0, bsRatioMin = 1, essayCharsMax = 0, burstMax = 0;
  for (const v of Object.values((ledger && ledger.essay_vector) || {})) {
    if (!v || typeof v !== "object") continue;
    const chars = Number(v.chars || 0);
    const ks = Number(v.ks || 0);
    const bs = Number(v.bs || 0);
    const wpm = Number(v.wpm || 0);
    burstMax = Math.max(burstMax, Number(v.burst_max || 0));
    if (chars >= 150) {
      essayCharsMax = Math.max(essayCharsMax, chars);
      wpmMax = Math.max(wpmMax, wpm);
      if (ks > 0) bsRatioMin = Math.min(bsRatioMin, bs / ks);
    }
  }

  const acc = b => (byBloom[b].tot > 0 ? byBloom[b].ok / byBloom[b].tot : null);
  const avgSec = b => (byBloom[b].secCnt > 0 ? byBloom[b].secSum / byBloom[b].secCnt : 0);

  return {
    byBloom,
    acc_nb: acc("NB"),
    acc_th: acc("TH"),
    acc_vd: acc("VD"),
    acc_vdc: acc("VDC"),
    sec_nb: avgSec("NB"),
    sec_th: avgSec("TH"),
    sec_vd: avgSec("VD"),
    sec_vdc: avgSec("VDC"),
    wrongAnswers,
    chosenAnswers,
    itemMsMap,
    itemTsMap,
    correctHardQids,
    essay: { wpmMax, bsRatioMin: essayCharsMax >= 150 ? bsRatioMin : null, essayCharsMax, burstMax }
  };
}

export function computeUpdatedBaseline(prev, studentSbd, subjectCode, metrics) {
  const alpha = 0.3;
  const n = Number(prev?.exams_completed || 0);
  const ewma = (oldVal, newVal) => {
    if (newVal === null || newVal === undefined || !Number.isFinite(newVal)) return Number(oldVal || 0);
    if (n === 0 || !Number(oldVal)) return Number(newVal);
    return Number((alpha * newVal + (1 - alpha) * Number(oldVal)).toFixed(4));
  };

  return {
    student_sbd: String(studentSbd || "").trim().toUpperCase(),
    subject_code: String(subjectCode || "ALL").trim().toUpperCase(),
    exams_completed: n + 1,
    ewma_sec_nb: ewma(prev?.ewma_sec_nb, metrics.sec_nb || null),
    ewma_sec_th: ewma(prev?.ewma_sec_th, metrics.sec_th || null),
    ewma_sec_vd: ewma(prev?.ewma_sec_vd, metrics.sec_vd || null),
    ewma_sec_vdc: ewma(prev?.ewma_sec_vdc, metrics.sec_vdc || null),
    ewma_acc_nb: ewma(prev?.ewma_acc_nb, metrics.acc_nb),
    ewma_acc_th: ewma(prev?.ewma_acc_th, metrics.acc_th),
    ewma_acc_vd: ewma(prev?.ewma_acc_vd, metrics.acc_vd),
    ewma_acc_vdc: ewma(prev?.ewma_acc_vdc, metrics.acc_vdc),
    ewma_wpm: ewma(prev?.ewma_wpm, metrics.essay.wpmMax > 0 ? metrics.essay.wpmMax : null),
    ewma_bs_ratio: ewma(prev?.ewma_bs_ratio, metrics.essay.bsRatioMin)
  };
}

export function runVaultPsychometrics({ vaultId, subjectCode = "ALL", sessions = [], submissions = [], ledgers = [], baselines = [], bloomByQid = {} }) {
  const sessById = new Map(sessions.map(s => [s.session_id, s]));
  const ledById = new Map(ledgers.map(l => [l.session_id, l]));
  const baseBySbd = new Map(baselines.map(b => [String(b.student_sbd || "").toUpperCase(), b]));

  const rows = submissions.map(sub => {
    const sess = sessById.get(sub.session_id) || {};
    const led = ledById.get(sub.session_id) || null;
    const metrics = extractSessionMetrics({ submission: sub, session: sess, ledger: led, bloomByQid });
    return { sub, sess, led, metrics };
  });

  // 1. Phan phoi thoi gian toan khoi theo tung cau hoi (Median + MAD cho Time-Z)
  const itemTimesPool = new Map();
  for (const r of rows) {
    for (const [qid, ms] of Object.entries(r.metrics.itemMsMap)) {
      if (!itemTimesPool.has(qid)) itemTimesPool.set(qid, []);
      itemTimesPool.get(qid).push(ms);
    }
  }
  const itemStats = new Map();
  for (const [qid, arr] of itemTimesPool.entries()) {
    const med = median(arr);
    const m = Math.max(1000, mad(arr, med)); // San MAD = 1s tranh chia cho 0
    itemStats.set(qid, { med, mad: m, n: arr.length });
  }

  // 2. Quet cap Collusion (trung dap an SAI) & Temporal Synchrony (dong pha thoi gian)
  const collusionBySess = new Map();
  const syncBySess = new Map();
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const A = rows[i], B = rows[j];
      const wA = A.metrics.wrongAnswers, wB = B.metrics.wrongAnswers;
      let sharedWrong = 0, unionWrong = 0;
      const allW = new Set([...Object.keys(wA), ...Object.keys(wB)]);
      for (const qid of allW) {
        if (wA[qid] && wB[qid]) {
          unionWrong++;
          if (wA[qid] === wB[qid]) sharedWrong++;
        } else {
          unionWrong++;
        }
      }
      if (sharedWrong >= 4 && unionWrong > 0 && (sharedWrong / unionWrong) >= 0.65) {
        const ratio = Number((sharedWrong / unionWrong).toFixed(2));
        const pushC = (sid, peerSbd) => {
          if (!collusionBySess.has(sid)) collusionBySess.set(sid, []);
          collusionBySess.get(sid).push({ peer_sbd: peerSbd, shared_wrong: sharedWrong, ratio });
        };
        pushC(A.sub.session_id, B.sub.student_sbd);
        pushC(B.sub.session_id, A.sub.student_sbd);
      }

      // Temporal Synchrony (dong pha 2s..25s tren >= 8 cau chon giong nhau)
      const cA = A.metrics.chosenAnswers, cB = B.metrics.chosenAnswers;
      const tA = A.metrics.itemTsMap, tB = B.metrics.itemTsMap;
      let sameAnsCnt = 0, abSync = 0, baSync = 0;
      for (const qid of Object.keys(cA)) {
        if (cB[qid] !== undefined && cA[qid] === cB[qid] && tA[qid] > 0 && tB[qid] > 0) {
          sameAnsCnt++;
          const diff = tB[qid] - tA[qid];
          if (diff >= 2 && diff <= 25) abSync++;
          else if (diff <= -2 && diff >= -25) baSync++;
        }
      }
      if (sameAnsCnt >= 8) {
        if (abSync / sameAnsCnt >= 0.7) {
          if (!syncBySess.has(B.sub.session_id)) syncBySess.set(B.sub.session_id, []);
          syncBySess.get(B.sub.session_id).push({ leader_sbd: A.sub.student_sbd, synced_items: abSync, total_same: sameAnsCnt });
        }
        if (baSync / sameAnsCnt >= 0.7) {
          if (!syncBySess.has(A.sub.session_id)) syncBySess.set(A.sub.session_id, []);
          syncBySess.get(A.sub.session_id).push({ leader_sbd: B.sub.student_sbd, synced_items: baSync, total_same: sameAnsCnt });
        }
      }
    }
  }

  // 3. Tong hop 5 chi so + bang chung truc tiep -> Quyet dinh PENDING_VERIFICATION
  const casesToUpsert = [];
  const cleanBaselines = [];
  const report = [];

  for (const r of rows) {
    const { sub, led, metrics } = r;
    const signals = [];
    let risk = 0;
    let directEvidence = false;

    // A. Bang chung khang dinh truc tiep tu So cai Chuoi bam
    if (led?.honeypot_hit) {
      directEvidence = true;
      risk += 85;
      signals.push("AI_HONEYPOT_HIT");
    }
    if (led?.tamper_flag) {
      directEvidence = true;
      risk += 75;
      signals.push("EVIDENCE_CHAIN_TAMPERED");
    }
    if (Number(led?.violations_count || 0) >= 2) {
      directEvidence = true;
      risk += 55;
      signals.push(`HARD_LOCK_VIOLATIONS_${led.violations_count}`);
    }
    if (Number(led?.stale_photo_count || 0) >= 1) {
      risk += 25;
      signals.push(`STALE_GALLERY_PHOTO_${led.stale_photo_count}`);
    }
    if (Number(led?.risk_summary?.ai_burst_events || 0) >= 1) {
      risk += 35;
      signals.push(`AI_BURST_INSERT_${led.risk_summary.ai_burst_events}`);
    }

    // B. Chi so 1: Time-Z tren cau kho dung ([VD]/[VDC])
    let fastHardZ = 0;
    for (const qid of metrics.correctHardQids) {
      const st = itemStats.get(qid);
      const ms = metrics.itemMsMap[qid];
      if (st && st.n >= 3 && ms > 0) {
        const z = 0.6745 * (ms - st.med) / st.mad;
        if (z < -2.2) fastHardZ++;
      }
    }
    if (fastHardZ >= 2) {
      risk += 35;
      signals.push(`TIME_Z_FAST_HARD_${fastHardZ}`);
    }

    // C. Chi so 2: Person-Fit (Nghich ly Guttman: dung cau kho vuot troi cau de)
    const easyTot = metrics.byBloom.NB.tot + metrics.byBloom.TH.tot;
    const hardTot = metrics.byBloom.VD.tot + metrics.byBloom.VDC.tot;
    let guttmanGap = 0;
    if (easyTot >= 2 && hardTot >= 2) {
      const easyAcc = (metrics.byBloom.NB.ok + metrics.byBloom.TH.ok) / easyTot;
      const hardAcc = (metrics.byBloom.VD.ok + metrics.byBloom.VDC.ok) / hardTot;
      guttmanGap = Number((hardAcc - easyAcc).toFixed(3));
      if (guttmanGap >= 0.35) {
        risk += 35;
        signals.push(`PERSON_FIT_GUTTMAN_${guttmanGap}`);
      }
    }

    // D. Chi so 3: Collusion Index (Trung dap an SAI)
    const colList = collusionBySess.get(sub.session_id) || [];
    if (colList.length > 0) {
      risk += 45;
      signals.push(`COLLUSION_WRONG_ANS_${colList[0].peer_sbd}`);
    }

    // E. Chi so 4: Temporal Synchrony (Dong pha thoi gian chon dap an)
    const syncList = syncBySess.get(sub.session_id) || [];
    if (syncList.length > 0) {
      risk += 40;
      signals.push(`TEMPORAL_SYNCHRONY_${syncList[0].leader_sbd}`);
    }

    // F. Chi so 5: Ho so hanh vi doc ca nhan (Self-Baseline Deviation)
    const base = baseBySbd.get(String(sub.student_sbd || "").toUpperCase());
    let baselineShift = null;
    if (base && Number(base.exams_completed || 0) >= 2) {
      const curHardAcc = hardTot > 0 ? (metrics.byBloom.VD.ok + metrics.byBloom.VDC.ok) / hardTot : null;
      const baseHardAcc = (Number(base.ewma_acc_vd || 0) + Number(base.ewma_acc_vdc || 0)) / 2;
      const curHardSec = metrics.sec_vdc || metrics.sec_vd || 0;
      const baseHardSec = Number(base.ewma_sec_vdc || base.ewma_sec_vd || 0);
      const accJump = curHardAcc !== null ? (curHardAcc - baseHardAcc) : 0;
      const secDrop = (baseHardSec > 0 && curHardSec > 0) ? (1 - curHardSec / baseHardSec) : 0;

      const essayWpmSpike = (base.ewma_wpm > 0 && metrics.essay.wpmMax >= base.ewma_wpm * 2.2) &&
        (base.ewma_bs_ratio > 0 && metrics.essay.bsRatioMin !== null && metrics.essay.bsRatioMin <= base.ewma_bs_ratio * 0.25);

      if ((accJump >= 0.45 && secDrop >= 0.5) || essayWpmSpike) {
        risk += 45;
        baselineShift = { acc_jump: Number(accJump.toFixed(2)), sec_drop: Number(secDrop.toFixed(2)), essay_wpm_spike: essayWpmSpike };
        signals.push("SELF_BASELINE_DEVIATION");
      }
    }

    const compositeRisk = Math.min(100, Math.round(risk));
    const needsVerification = directEvidence || (signals.length >= 2 && compositeRisk >= 65);
    const psychoDetail = { fast_hard_z_count: fastHardZ, guttman_gap: guttmanGap, collusion: colList, synchrony: syncList, baseline_shift: baselineShift };

    report.push({
      session_id: sub.session_id,
      student_sbd: sub.student_sbd,
      phach_id: sub.phach_id,
      composite_risk: compositeRisk,
      needs_verification: needsVerification,
      signals,
      psychometric: psychoDetail
    });

    if (needsVerification) {
      casesToUpsert.push({
        vault_id: vaultId,
        session_id: sub.session_id,
        phach_id: sub.phach_id,
        student_sbd: sub.student_sbd,
        status: "PENDING_VERIFICATION",
        composite_risk: compositeRisk,
        trigger_signals: signals,
        psychometric: psychoDetail
      });
    } else {
      cleanBaselines.push(computeUpdatedBaseline(base, sub.student_sbd, subjectCode, metrics));
    }
  }

  return { report, casesToUpsert, cleanBaselines };
}
