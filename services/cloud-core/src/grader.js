function normShort(v) {
  return String(v ?? "").trim().replace(/\s+/g, "").replace(/,/g, ".").toLowerCase();
}

export function gradeObjectiveSubmission({ codePack, policySnapshot, keysByQid, studentAnswers }) {
  const sp = (policySnapshot && policySnapshot.scoring_policy) || {};
  const mcPts = Number(sp.mc_pts ?? 0.25);
  const tfMax = Number(sp.tf_max_pts ?? 1.0);
  const tfMode = sp.tf_mode || "progressive";
  const tfSteps = Array.isArray(sp.tf_steps) ? sp.tf_steps : [0.1, 0.25, 0.5, 1.0];
  const shortPts = Number(sp.short_pts ?? 0.5);

  let objectiveScore = 0;
  let hasEssay = false;
  const breakdown = [];

  for (const q of codePack.clean_questions || []) {
    const qid = q.question_id;
    const keyRow = keysByQid[qid];
    const ap = (keyRow && keyRow.answer_payload) || {};
    const ans = studentAnswers ? studentAnswers[qid] : undefined;

    if (q.q_type === "mc") {
      // Quy doi chi so phuong an sau khi da xao tron option_perm
      const perm = codePack.option_perms && codePack.option_perms[qid];
      const origChosen = (perm && Number.isInteger(ans)) ? perm[ans] : ans;
      const correct = Number(origChosen) === Number(ap.correct_index);
      const earned = correct ? mcPts : 0;
      objectiveScore += earned;
      breakdown.push({ question_id: qid, q_type: "mc", folder_path: q.folder_path, earned, max: mcPts, correct });
    } else if (q.q_type === "tf") {
      const truth = Array.isArray(ap.tf_answers) ? ap.tf_answers : [];
      const stu = Array.isArray(ans) ? ans : [];
      let rightCnt = 0;
      for (let i = 0; i < truth.length; i++) {
        if (Boolean(stu[i]) === Boolean(truth[i]) && stu[i] !== undefined && stu[i] !== null) rightCnt++;
      }
      let earned = 0;
      if (tfMode === "progressive") {
        earned = rightCnt > 0 ? Number(tfSteps[Math.min(rightCnt, tfSteps.length) - 1] || 0) : 0;
      } else {
        earned = truth.length ? Number(((tfMax / truth.length) * rightCnt).toFixed(4)) : 0;
      }
      objectiveScore += earned;
      breakdown.push({ question_id: qid, q_type: "tf", folder_path: q.folder_path, earned, max: tfMax, right_count: rightCnt });
    } else if (q.q_type === "short") {
      const accepted = Array.isArray(ap.accepted) ? ap.accepted : [ap.short_answer];
      const normStu = normShort(ans);
      const correct = Boolean(normStu) && accepted.some(a => normShort(a) === normStu);
      const earned = correct ? shortPts : 0;
      objectiveScore += earned;
      breakdown.push({ question_id: qid, q_type: "short", folder_path: q.folder_path, earned, max: shortPts, correct });
    } else if (q.q_type === "essay") {
      hasEssay = true;
      breakdown.push({ question_id: qid, q_type: "essay", folder_path: q.folder_path, earned: null, max: Number(sp.essay_pts ?? 1.0), state: "AWAITING_GRADING" });
    }
  }

  objectiveScore = Number(objectiveScore.toFixed(2));
  return {
    objective_score: objectiveScore,
    essay_score: hasEssay ? null : 0,
    total_score: objectiveScore,
    grading_state: hasEssay ? "AWAITING_ESSAY_GRADING" : "FINALIZED",
    breakdown
  };
}