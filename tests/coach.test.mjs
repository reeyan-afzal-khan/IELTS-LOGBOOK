import test from "node:test";
import assert from "node:assert/strict";
import { analyse, attemptBand, bandFor, criteriaBand, marksFor, overallBand, writingBand } from "../web/js/marking.js";
import { choosePaper, focusProgress, practiceFocus, selfAssessmentFocus } from "../web/js/coach.js";
import { features, predict, practiceHistory } from "../web/js/practice-history.js";
import { WEIGHTS } from "../web/js/practice-weights.js";
import { localDay } from "../web/js/util.js";

const task = (number, scores = {}) => ({ number, scores: { grammar: 6, task: 6, coherence: 6, lexis: 6, ...scores } });
const speech = { fluency: 7, pronunciation: 6, grammar: 6.5, lexis: 7.5 };
test("all nine Academic bands and both quarter-band rounding boundaries", () => {
  for (const [skill, thresholds] of [["listening", [16,18,23,26,30,32,35,37,39]], ["reading", [15,19,23,27,30,33,35,37,39]]]) {
    thresholds.forEach((n, i) => {
      assert.equal(bandFor(skill, "academic", n, 40), 5 + i / 2);
      assert.equal(bandFor(skill, "academic", n - 1, 40), 4.5 + i / 2);
    });
    for (const n of [39, 40, 41, 42]) assert.equal(bandFor(skill, "academic", n, n), 9);
    // The dashboard shows how many marks a target takes: enough for the band, with none to spare.
    for (let band = 4; band <= 9; band += 0.5) {
      const need = marksFor(skill, band);
      assert.ok(bandFor(skill, "academic", need, 40) >= band && bandFor(skill, "academic", need - 1, 40) < band, `${skill} ${band}: ${need}`);
    }
  }
  const scores = { listening: 7, reading: 7, speaking: 7 };
  assert.equal(overallBand(scores), null);
  assert.equal(overallBand({ ...scores, writing: 8 }), 7.5);
  assert.equal(overallBand({ ...scores, writing: 6 }), 7);
});

test("incomplete or invalid criteria cannot leak into bands, including earlier saved reviews", () => {
  assert.equal(criteriaBand(speech), 7);
  for (const value of [null, undefined, NaN, "7", -1, 10]) {
    assert.equal(criteriaBand({ ...speech, grammar: value, extra: 8 }), null);
    assert.equal(writingBand([task(1), task(2, { lexis: value })]), null);
  }
  assert.equal(writingBand([task(1)]), null);
  const old = { kind: "test", skill: "speaking", speaking: { scores: { grammar: 7 } }, score: { band: 7 } };
  assert.equal(attemptBand(old), null);
  assert.equal(analyse([old]).current.speaking, null);
  assert.equal(attemptBand({ kind: "test", skill: "writing", score: { band: 9 }, writing: { tasks: [task(1)] } }), null);
  assert.equal(attemptBand({ kind: "journal", skill: "speaking", band: 6.5 }), 6.5);
});

test("Writing weights the unrounded task means and respects task numbers", () => {
  // 6.0 and 6.25 would round twice to give 6.5. The weighted mean is 6.167.
  assert.equal(writingBand([task(2, { grammar: 7 }), task(1)]), 6);
  const tasks = [task(2, { task: 9, grammar: 9, coherence: 9, lexis: 9 }), task(1)];
  assert.equal(writingBand(tasks), 8);
  const result = selfAssessmentFocus([{ kind: "test", skill: "speaking", speaking: { scores: speech } }], "speaking");
  assert.equal(result.name, "Pronunciation");
  assert.ok(result.tip.length);
  assert.equal(selfAssessmentFocus([], "writing"), null);
});

function attempt(id, wrong, type = "matching", total = 10) {
  return { id: String(id), kind: "test", skill: "reading", book: "21", test: "test-" + id, finishedAt: new Date(2026, 0, id).toISOString(),
    questions: Array.from({ length: total }, (_, i) => ({ type, keyed: true, correct: i >= wrong })) };
}
test("coach uses prior papers, excludes unkeyed questions, retakes, journals and sparse data", () => {
  const last = attempt(10, 2);
  last.questions.push({ keyed: false, type: "matching", correct: false });
  const list = [last, { ...attempt(6, 10), test: last.test }, { ...attempt(9, 9), kind: "journal" }, attempt(5, 4)];
  const focus = practiceFocus(list, "reading");
  assert.equal(focus.total, 20);
  assert.equal(focus.latestMisses, 2);
  assert.equal(focus.reviewId, "10");
  assert.equal(focus.previousAccuracy, 0.6);
  assert.ok(focus.risk > 0 && focus.risk < 1);
  assert.equal(practiceFocus(list, "listening"), null);
  assert.equal(practiceFocus([attempt(1, 4, "matching", 4)], "reading"), null);
  assert.equal(practiceFocus([...list, attempt(11, 0)], "reading"), null);
  assert.equal(practiceHistory(Array.from({ length: 12 }, (_, i) => attempt(i, 1)), "reading").total, 80);
});

test("model responds to errors and to improvement, including perfect and zero scores", () => {
  const probabilities = [0, 1, 5, 10].map(n => {
    const history = practiceHistory([attempt(1, n)], "reading");
    return predict(WEIGHTS, features(history, history.types.get("matching")));
  });
  assert.ok(probabilities.every((v, i) => Number.isFinite(v) && v > 0 && v < 1 && (!i || v > probabilities[i-1])));
  const tests = [attempt(1, 4), attempt(2, 8, "headings")];
  assert.equal(practiceFocus(tests, "reading").type, "headings");
  assert.equal(practiceFocus([...tests, attempt(3, 0, "headings")], "reading").type, "matching");
});

test("recommended paper offers the focus type, honours availability and prefers unseen tests", () => {
  const item = (id, count, matching, notes = []) => ({ book: { id: "01" }, test: { id, reading: { typeCounts: { matching } } },
    available: [{ skill: "reading", count, notes }] });
  const items = [item("a", 0, 0), item("b", 1, 12), item("c", 0, 6), item("d", 0, 20, ["missing"])];
  assert.equal(choosePaper(items, "reading", { type: "matching" }).test.id, "c");
  assert.equal(choosePaper(items, "reading", { type: "unknown" }).test.id, "a");
  assert.equal(choosePaper(items, "listening"), null);
});

test("unrecorded practice time does not add ten invented minutes to the activity view", () => {
  const now = new Date();
  const stats = analyse([{ kind: "journal", date: now.toISOString() }]);
  assert.equal(stats.days[localDay(now)], 0);
  assert.equal(stats.seconds, 0);
  assert.equal(stats.streak, 1);
});

test("review compares fresh papers without including future results, a retake or a different type", () => {
  const past = attempt(1, 7), now = attempt(2, 0, "matching", 6), future = attempt(3, 9, "headings");
  assert.deepEqual(focusProgress(now, [future, now, past]), { type: "matching", before: 3, previousTotal: 10, now: 6, total: 6 });
  assert.equal(focusProgress({ ...now, test: past.test }, [past]), null);
  assert.equal(focusProgress(now, [future]), null);
  assert.equal(focusProgress(future, [past]), null);
});
