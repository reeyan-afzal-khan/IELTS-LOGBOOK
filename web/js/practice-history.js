// Shared by training and the offline coach. Each paper contributes once per skill.
// The newest result replaces any earlier retake, even if the score went down.
export function practiceHistory(attempts, skill) {
  const papers = new Set();
  const types = new Map();
  const totals = { misses: 0, total: 0, recentMisses: 0, recentTotal: 0, types };
  const recent = attempts.filter(a => a.kind === "test" && a.skill === skill && Array.isArray(a.questions))
    .sort((a, b) => String(b.finishedAt ?? b.date).localeCompare(String(a.finishedAt ?? a.date)));
  for (const attempt of recent) {
    const paper = attempt.book && attempt.test ? attempt.book + "/" + attempt.test : attempt.id;
    if (papers.has(paper)) continue;
    const keyed = attempt.questions.filter(q => q.keyed && q.type && typeof q.correct === "boolean");
    if (!keyed.length) continue;
    papers.add(paper);
    const seen = new Set();
    for (const q of keyed) {
      if (!types.has(q.type)) types.set(q.type, { type: q.type, total: 0, misses: 0, papers: 0, latest: [] });
      const row = types.get(q.type);
      if (!seen.has(q.type)) row.papers++;
      seen.add(q.type);
      row.total++;
      totals.total++;
      if (papers.size <= 2) {
        totals.recentTotal++;
        if (!q.correct) totals.recentMisses++;
      }
      if (row.papers === 1) row.latest.push(q.correct);
      if (!q.correct) {
        row.misses++;
        totals.misses++;
        row.reviewId ??= attempt.id;
      }
    }
    if (papers.size === 8) break;
  }
  return totals;
}

// Estimate a type's error rate with the learner's skill average as a prior.
// Smoothing avoids infinite log odds on perfect or completely missed papers.
export function features(history, row) {
  const rate = (history.misses + 1) / (history.total + 2);
  const typeRate = (row.misses + 8 * rate) / (row.total + 8);
  const latest = row.latest.filter(ok => !ok).length;
  const recentRate = (latest + 8 * typeRate) / (row.latest.length + 8);
  const logit = p => Math.log(p / (1 - p));
  const recentSkill = (history.recentMisses + 16 * rate) / (history.recentTotal + 16);
  return [1, logit(rate), logit(typeRate) - logit(rate), logit(recentRate) - logit(typeRate),
    Math.log1p(row.total), logit(recentSkill) - logit(rate)];
}

export function predict(weights, values) {
  const logOdds = values.reduce((sum, value, i) => sum + value * weights[i], 0);
  return 1 / (1 + Math.exp(-logOdds));
}
