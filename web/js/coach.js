import { practiceHistory, features, predict } from "./practice-history.js";
import { WEIGHTS } from "./practice-weights.js";
import { attemptBand, WRITING_CRITERIA, SPEAKING_CRITERIA } from "./marking.js";

// Rank question types, never score people. Show observed results instead of
// presenting a probability learned on synthetic data as a personal fact.
export function practiceFocus(tests, skill) {
  const history = practiceHistory(tests, skill);
  const candidates = [];
  for (const row of history.types.values()) {
    if (row.total < 5 || !row.latest.includes(false)) continue;
    const risk = predict(WEIGHTS, features(history, row));
    const latestMisses = row.latest.filter(ok => !ok).length;
    const previous = row.total - row.latest.length;
    const previousAccuracy = previous ? 1 - (row.misses - latestMisses) / previous : null;
    candidates.push({ ...row, skill, risk, previousAccuracy, latestMisses });
  }
  return candidates.sort((a, b) => b.risk - a.risk || b.misses - a.misses)[0] ?? null;
}

export function choosePaper(items, skill, focus) {
  const options = [];
  for (const { book, test, available } of items) {
    const mod = available.find(m => m.skill === skill && !m.notes.length);
    if (!mod) continue;
    const matches = focus ? test[skill]?.typeCounts?.[focus.type] ?? 0 : 0;
    options.push({ book, test, skill, count: mod.count, matches });
  }
  // If the library has no type index, retain the normal least-practised order.
  const matching = options.filter(option => option.matches > 0);
  return (matching.length ? matching : options).sort((a, b) => a.count - b.count || b.matches - a.matches)[0] ?? null;
}

// Reconstruct the previous focus without using today's result or any future
// attempts. A retake of the same paper is a poor check for transfer.
export function focusProgress(attempt, attempts) {
  const when = Date.parse(attempt.finishedAt);
  const earlier = attempts.filter(a => a.skill === attempt.skill && a.kind === "test" && Date.parse(a.finishedAt) < when);
  if (!Number.isFinite(when) || earlier.some(a => a.book === attempt.book && a.test === attempt.test)) return null;
  const focus = practiceFocus(earlier, attempt.skill);
  if (!focus) return null;
  const questions = attempt.questions.filter(q => q.type === focus.type && q.keyed && typeof q.correct === "boolean");
  if (!questions.length) return null;
  return { type: focus.type, before: focus.latest.length - focus.latestMisses, previousTotal: focus.latest.length,
    now: questions.filter(q => q.correct).length, total: questions.length };
}

const exercises = {
  writing: {
    task: "Underline each instruction before you write. Check the overview in Task 1 and your position in Task 2.",
    coherence: "Write a one-line purpose for each paragraph. Move any sentence that does not serve that purpose.",
    grammar: "Recheck five sentences for verb tense, subject agreement and missing articles. Rewrite each error.",
    lexis: "Find three vague words in your answer and replace each with a more precise expression.",
  },
  speaking: {
    fluency: "Record a one-minute answer. Give a reason and a concrete example, then repeat it with fewer pauses.",
    pronunciation: "Listen back to thirty seconds. Mark unclear words, stress the key syllables and record the answer again.",
    grammar: "Answer a Part 3 question using a contrast and a conditional. Listen back for tense errors.",
    lexis: "Choose a Part 2 topic. Describe it twice using different words for three key ideas.",
  },
};

export function selfAssessmentFocus(tests, skill) {
  const criteria = skill === "writing" ? WRITING_CRITERIA : SPEAKING_CRITERIA;
  const complete = tests.filter(t => t.skill === skill && t[skill] && attemptBand(t) !== null)
    .sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt))).slice(0, 3);
  if (!complete.length) return null;
  const averages = criteria.map(({ id, name }) => {
    const sum = complete.reduce((total, t) => {
      if (skill === "speaking") return total + t.speaking.scores[id];
      const score = n => t.writing.tasks.find(task => task.number === n).scores[id];
      return total + (score(1) + 2 * score(2)) / 3;
    }, 0);
    return { name, average: sum / complete.length, tip: exercises[skill][id] };
  });
  return averages.sort((a, b) => a.average - b.average)[0];
}
