// EduShield v8.0 — Bounded Async Grading Pool (Exponential Backoff + Dead-Letter) & Crash Reconciler

export function createAsyncGradingPool(concurrency = 4, { maxRetries = 3, baseBackoffMs = 50 } = {}) {
  const queue = [];
  const deadLetters = [];
  let active = 0;
  let failed = 0;
  let retried = 0;
  let drainResolvers = [];
  const notifyDrain = () => {
    if (active === 0 && queue.length === 0) {
      const list = drainResolvers;
      drainResolvers = [];
      for (const fn of list) fn();
    }
  };
  const runWithRetry = async (entry) => {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        await entry.taskFn();
        return;
      } catch (err) {
        if (attempt < maxRetries) {
          retried++;
          const backoffMs = baseBackoffMs * Math.pow(2, attempt - 1);
          await new Promise(r => setTimeout(r, backoffMs));
        } else {
          failed++;
          deadLetters.push({ meta: entry.meta || null, error: String(err && err.message || err), ts: new Date().toISOString() });
        }
      }
    }
  };
  const pump = () => {
    while (active < concurrency && queue.length > 0) {
      const entry = queue.shift();
      active++;
      runWithRetry(entry).finally(() => {
        active--;
        pump();
        notifyDrain();
      });
    }
  };
  return {
    enqueue(taskFn, meta = null) { queue.push({ taskFn, meta }); setImmediate(pump); },
    pendingCount() { return active + queue.length; },
    failedCount() { return failed; },
    retriedCount() { return retried; },
    deadLetters() { return [...deadLetters]; },
    stats() { return { pending: active + queue.length, retried, failed, dead_letters: deadLetters.length, maxRetries }; },
    drain(maxWaitMs = 120) {
      if (active === 0 && queue.length === 0) return Promise.resolve();
      return Promise.race([
        new Promise(res => drainResolvers.push(res)),
        new Promise(res => setTimeout(res, maxWaitMs))
      ]);
    }
  };
}

export function createEssayReconciler({ store, gradingPool, evaluateEssayJobAsync, aiProvider }) {
  return async function reconcilePendingEssays(ctx, vaultId = "") {
    const subs = await store.listSubmissions(ctx, vaultId ? { vault_id: vaultId } : {});
    const pendingSubs = (subs || []).filter(sub => sub.grading_state === "AWAITING_ESSAY_GRADING");
    const existingJobs = await store.listGradingJobs(ctx, vaultId ? { vault_id: vaultId } : {});
    const doneKeys = new Set((existingJobs || []).map(j => `${j.phach_id}:${j.question_id}`));
    const vaultsSeen = new Map();
    let requeued = 0;

    for (const sub of pendingSubs) {
      if (!vaultsSeen.has(sub.vault_id)) {
        const v = await store.getVault(ctx, sub.vault_id);
        const ans = await store.listEssayAnswersByVault(ctx, sub.vault_id);
        vaultsSeen.set(sub.vault_id, { vault: v, ans: ans || [] });
      }
      const pack = vaultsSeen.get(sub.vault_id);
      if (!pack || !pack.vault) continue;
      const gMode = (pack.vault.policy_snapshot && pack.vault.policy_snapshot.essay_grading_mode) || "AI_DRAFT_HUMAN_APPROVE";
      const myEssays = pack.ans.filter(a => a.phach_id === sub.phach_id);
      for (const ea of myEssays) {
        const key = `${ea.phach_id}:${ea.question_id}`;
        if (doneKeys.has(key)) continue;
        doneKeys.add(key);
        requeued++;
        const bgCtx = { ...ctx };
        const bgVid = sub.vault_id;
        gradingPool.enqueue(async () => {
          const qb = await store.getInternalQuestionBundle(bgCtx, ea.question_id);
          const anc = await store.getGradingAnchors(bgCtx, bgVid, ea.question_id);
          const ev = await evaluateEssayJobAsync({
            phachId: ea.phach_id, questionId: ea.question_id,
            compositeAnswer: ea.composite_answer,
            keyRow: qb ? qb.keys : null, anchors: anc, gradingMode: gMode, aiProvider
          });
          await store.saveGradingJob(bgCtx, { vault_id: bgVid, ...ev });
        }, { phachId: ea.phach_id, qid: ea.question_id, source: "RECONCILE" });
      }
    }
    return { ok: true, requeued_count: requeued, pending_in_pool: gradingPool.pendingCount() };
  };
}
