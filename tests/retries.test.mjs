import test from "node:test";
import assert from "node:assert/strict";
import { nextReview, reviewQueue, retryBatch, checkRetry } from "../web/js/retries.js";
import { practiceHistory, features, predict } from "../web/js/practice-history.js";
import { WEIGHTS } from "../web/js/practice-weights.js";

const day = n => new Date(2026, 11, 31 + n, 23, 59);
const index = { books: [{ id: "b", tests: [{ id: "t" }] }] };
const question = n => ({ n, type: "choice", section: 1, correct: false, keyed: true });
const attempt = overrides => ({
  kind: "test", id: "old", book: "b", test: "t", skill: "reading", finishedAt: day(-4).toISOString(),
  questions: [question(1)], ...overrides,
});
const questions = Array.from({ length: 7 }, (_, i) => ({ n: i + 1, accept: ["ABCDEFG"[i]], set: i >= 4 && i < 6 ? [5, 6] : undefined }));
const paper = { id: "t", book: "b", reading: { passages: [{ number: 1, groups: [{ type: "choice", questions }] }] } };

test("calendar review waits 1, 3 and 7 days, then retires with no early advancement", () => {
  let s = nextReview(null, true, day(0));
  assert.deepEqual(s, { last: "2026-12-31", due: "2027-01-01", tries: 1, streak: 1 });
  assert.equal(nextReview(s, false, day(0)), s);
  s = nextReview(s, true, day(1));
  assert.equal(s.due, "2027-01-04");
  assert.equal(nextReview(s, true, day(3)), s);
  s = nextReview(s, true, day(4));
  assert.equal(s.due, "2027-01-11");
  assert.equal(nextReview(s, false, day(11)).due, "2027-01-12");
  assert.equal(nextReview(s, false, day(11)).streak, 0);
  s = nextReview(s, true, day(11));
  assert.equal(s.due, null);
  assert.equal(nextReview(s, false, day(99)), s);
});

test("the latest attempt supersedes mistakes even when the previous review is opened directly", () => {
  const attempts = [attempt(), attempt({ id: "journal", kind: "journal" }), attempt({ id: "missing", book: "unknown" }),
    attempt({ id: "new", finishedAt: day(-1).toISOString(), questions: [{ ...question(1), correct: true }, { ...question(2), keyed: false }] }),
    attempt({ id: "other", skill: "listening" })];
  assert.deepEqual(reviewQueue(attempts, index).ready.map(item => item.attempt.id), ["other"]);
  assert.equal(reviewQueue(attempts, index, { id: "old" }).ready.length, 0);
  assert.equal(attempts[0].id, "old");
});

test("due dates come before new work, with upcoming and completed marks kept separate", () => {
  const a = attempt({ questions: [1, 2, 3, 4, 5].map(question), retries: {
    2: { due: "2026-12-31" }, 3: { due: "2026-12-12" }, 4: { due: null }, 5: { due: "2027-01-11" },
  } });
  const q = reviewQueue([a], index, { now: day(0) });
  assert.deepEqual(q.ready.map(item => item.question.n), [3, 2, 1]);
  assert.deepEqual([q.waiting, q.retired, q.next], [1, 1, "2027-01-11"]);
  assert.equal(reviewQueue([a], index, { now: day(11) }).ready.length, 4);
});

test("limit each batch to one section and five marks without splitting linked sets", () => {
  const a = attempt({ questions: [...questions.map(q => question(q.n)), { ...question(8), section: 2 }] });
  const queue = reviewQueue([a], index);
  assert.deepEqual(retryBatch(queue, paper).due, [1, 2, 3, 4, 7]);
  assert.deepEqual(retryBatch(queue, paper, 6).due, [1, 2, 3, 5, 6]);
  assert.equal(retryBatch(queue, paper, 8), null);
  assert.equal(retryBatch(queue, { ...paper, book: "other" }), null);
  assert.equal(retryBatch(reviewQueue([attempt({ questions: [{ ...question(1), type: "changed" }] })], index), paper), null);
});

test("a partial set needs both answers and only the originally missed mark has a schedule", () => {
  const a = attempt({ questions: [{ ...question(5), correct: true }, question(6)], score: { band: 6 } });
  const before = structuredClone(a);
  const batch = retryBatch(reviewQueue([a], index), paper);
  assert.deepEqual(batch.questions.map(q => q.n), [5, 6]);
  assert.equal(checkRetry(batch, { 5: "E", 6: "E" }, day(0)).correct, 0);
  const result = checkRetry(batch, { 5: "F", 6: "E" }, day(0));
  assert.equal(result.correct, 1);
  assert.deepEqual(Object.keys(result.retries), ["6"]);
  assert.equal(result.retries[6].streak, 1);
  assert.deepEqual(a, before);
});

test("the coach responds to the most recent two papers without learning from retries", () => {
  function risk(lateErrors) {
    const records = Array.from({ length: 6 }, (_, i) => attempt({
      test: String(i), finishedAt: day(i).toISOString(),
      questions: [{ ...question(1), correct: i !== 5 }, { ...question(2), type: "gap", correct: lateErrors ? i < 4 : i >= 2 }],
      retries: { 1: { streak: 4, due: null } },
    }));
    const h = practiceHistory(records, "reading");
    assert.equal(h.total, 12);
    assert.equal(h.misses, 3);
    assert.equal(h.recentTotal, 4);
    return predict(WEIGHTS, features(h, h.types.get("choice")));
  }
  assert.ok(risk(true) > risk(false));
});
