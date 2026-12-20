import { localDay } from "./util.js";
import { markAnswers, questionsOf, isKeyed } from "./marking.js";

// The stored attempt holds only the schedule, never a replacement exam answer.
// Use local calendar days so daylight saving and midnight don't shift the due date.
const intervals = [1, 3, 7];
export function nextReview(previous, passed, now = new Date()) {
  const today = localDay(now);
  if (previous && (!previous.due || previous.due > today)) return previous;
  const streak = passed ? (previous?.streak ?? 0) + 1 : 0;
  const days = intervals[Math.max(0, streak - 1)];
  const due = days ? localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12)) : null;
  return { streak, due, last: today, tries: (previous?.tries ?? 0) + 1 };
}

// Count previously missed marks. A control may later require several marks to
// be retried together, but only original mistakes appear in the schedule.
export function reviewQueue(attempts, index, { id, now = new Date() } = {}) {
  const today = localDay(now);
  const books = new Set(index.books.flatMap(book => book.tests.map(test => book.id + "/" + test.id)));
  const seen = new Set(), ready = [];
  let waiting = 0, retired = 0, next = null;
  const latest = attempts.filter(a => a.kind === "test" && a.id && ["listening", "reading"].includes(a.skill) && Array.isArray(a.questions))
    .sort((a, b) => String(b.finishedAt ?? b.date).localeCompare(String(a.finishedAt ?? a.date)));
  for (const a of latest) {
    const paper = a.book + "/" + a.test;
    const key = paper + "/" + a.skill;
    if (seen.has(key) || !books.has(paper)) continue;
    seen.add(key);
    if (id && id !== a.id) continue;
    for (const q of a.questions) {
      if (!q.keyed || q.correct !== false) continue;
      const record = a.retries?.[q.n];
      if (record?.due === null) retired++;
      else if (record?.due > today) {
        waiting++;
        if (!next || record.due < next) next = record.due;
      } else ready.push({ attempt: a, question: q, due: record?.due });
    }
  }
  // Scheduled reviews first, then new mistakes in newest-paper order.
  ready.sort((a, b) => (a.due ?? "z").localeCompare(b.due ?? "z"));
  return { ready, waiting, retired, next };
}

export function retryBatch(queue, test, first) {
  const start = queue.ready.find(item => item.question.n === first) ?? queue.ready[0];
  if (!start) return null;
  const { attempt, question } = start;
  const data = test[attempt.skill];
  const section = (data?.parts ?? data?.passages)?.find(p => p.number === question.section);
  if (!section || test.id !== attempt.test || test.book !== attempt.book) return null;
  const current = questionsOf(test, attempt.skill).filter(q => q.section === section.number && isKeyed(q));
  const due = queue.ready.filter(item => item.attempt.id === attempt.id && item.question.section === section.number);
  const selected = new Set();
  for (const { question: old } of [start, ...due]) {
    const q = current.find(item => item.n === old.n);
    if (selected.has(old.n)) continue;
    if (!q || (old.type && q.type !== old.type) || (old.key && q.key && old.key !== q.key)) return null;
    const members = q.set?.length ? q.set : [q.n];
    if (selected.size && selected.size + members.length > 5) continue;
    for (const n of members) selected.add(n);
    if (selected.size >= 5) break;
  }
  const questions = current.filter(q => selected.has(q.n));
  if (!questions.length || selected.size !== questions.length) return null;
  return { attempt, section, questions, due: due.map(item => item.question.n).filter(n => selected.has(n)) };
}

export function checkRetry(batch, answers, now = new Date()) {
  const marks = markAnswers(batch.questions, answers);
  const retries = { ...batch.attempt.retries };
  let correct = 0;
  for (const n of batch.due) {
    const q = batch.questions.find(question => question.n === n);
    // A shuffled multi-answer set has no stable one-to-one pairing of
    // response slots with keys. Require the whole set before advancing it.
    const passed = (q.set?.length ? q.set : [n]).every(number => marks[number]?.correct);
    if (passed) correct++;
    retries[n] = nextReview(retries[n], passed, now);
  }
  return { marks, correct, retries };
}
