// Run from the project root. Never opens data/progress or sends anything over the network.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { questionsOf, markAnswers, bandFor, writingBand, criteriaBand, overallBand, roundBand,
  WRITING_CRITERIA, SPEAKING_CRITERIA } from "../web/js/marking.js";
import { features, predict, practiceHistory } from "../web/js/practice-history.js";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
function read(path) {
  const text = readFileSync(`data/library/${path}.js`, "utf8");
  return JSON.parse(text.slice(text.indexOf(" = ", text.indexOf("})")) + 3, text.lastIndexOf(";")));
}
const seed = 20261220;
function random(start) {
  let n = start;
  return () => ((n = (Math.imul(1664525, n) + 1013904223) >>> 0) / 4294967296);
}
const noise = rng => (rng() + rng() + rng() - 1.5) * 2;
const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const bands = Array.from({ length: 9 }, (_, i) => 5 + i / 2);
const skills = ["listening", "reading"];
const index = read("index");
const papers = index.books.flatMap(book => book.tests.map(test => {
  const module = skill => read(`${test.folder}/${skill}`);
  const result = { book: book.id, test: test.id, title: book.title, name: test.title };
  for (const skill of skills) {
    const qs = questionsOf({ [skill]: module(skill) }, skill);
    assert.equal(qs.length, test[skill].keyed);
    assert.deepEqual(qs.reduce((out, q) => { out[q.type] = (out[q.type] ?? 0) + 1; return out; }, {}), test[skill].typeCounts);
    result[skill] = qs;
  }
  assert.deepEqual(module("writing").tasks.map(t => t.number), [1, 2]);
  assert.deepEqual(module("speaking").parts.map(p => p.number), [1, 2, 3]);
  return result;
}));

// Band labels set an expected raw score near the midpoint of each practice range.
// A person's relative strengths persist between sittings. Noise adds day-to-day variation.
const anchors = Object.fromEntries(skills.map(skill => [skill, bands.map(band => {
  const marks = Array.from({ length: 41 }, (_, i) => i).filter(n => bandFor(skill, "academic", n, 40) === band);
  return (marks[0] + marks.at(-1)) / 2;
})]));
function learner(band, rng, frequencies) {
  const bias = {};
  for (const skill of skills) {
    for (const type of Object.keys(index.questionTypes)) bias[skill + type] = 0.78 * noise(rng);
  }
  const level = {};
  // Centre each profile across the library so a common type being a personal
  // weakness does not silently move the entire profile by a band.
  for (const skill of skills) {
    const target = anchors[skill][bands.indexOf(band)] / 40;
    const offsets = [];
    for (const [key, count] of frequencies[skill]) {
      const [type, section] = key.split("/");
      offsets.push([bias[skill + type] - section * 0.19, count]);
    }
    const total = offsets.reduce((n, [, count]) => n + count, 0);
    let lo = -12, hi = 12;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      const expected = offsets.reduce((n, [delta, count]) => n + count / (1 + Math.exp(-mid - delta)), 0);
      if (expected < total * target) lo = mid;
      else hi = mid;
    }
    level[skill] = (lo + hi) / 2;
  }
  return { band, bias, rng, level };
}

function distribution(pool) {
  return Object.fromEntries(skills.map(skill => {
    const frequencies = new Map();
    for (const paper of pool) for (const q of paper[skill]) {
      const key = q.type + "/" + q.section;
      frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
    }
    return [skill, frequencies];
  }));
}
function draw(person, paper, skill, exact = false) {
  const { rng, bias, band, level } = person;
  const qs = paper[skill];
  const day = noise(rng) * 0.22;
  const base = level[skill] + day;
  const values = qs.map(q => {
    const score = base + bias[skill + q.type] - q.section * 0.19;
    const u = rng();
    return score - Math.log(u / (1 - u));
  });
  if (!exact) return values.map(v => v >= 0);
  // A separate deterministic band-boundary check, excluded from stochastic averages.
  const minimum = Array.from({ length: qs.length + 1 }, (_, n) => n).find(n => bandFor(skill, "academic", n, qs.length) === band);
  assert.ok(minimum);
  const best = [...values].sort((a, b) => b - a)[minimum - 1];
  return values.map(v => v >= best);
}

function sit(person, paper, skill, exact) {
  const qs = paper[skill], rng = person.rng;
  const hits = draw(person, paper, skill, exact);
  const answers = {};
  const wrongOptions = new Map();
  for (const [i, q] of qs.entries()) {
    const value = q.all ? q.all.map(opts => opts[0]) : q.set && q.options ? q.accept[q.set.indexOf(q.n)] : q.accept[0];
    if (hits[i]) {
      answers[q.n] = q.input === "text" && typeof value === "string" && rng() < 0.4 ? value.toUpperCase() : value;
    } else if (rng() < 0.08 || q.all) {
      answers[q.n] = "";
    } else if (q.options?.length) {
      const group = q.set?.[0] ?? q.n;
      if (!wrongOptions.has(group)) wrongOptions.set(group, q.options.filter(v => !q.accept.includes(v)));
      const left = wrongOptions.get(group);
      answers[q.n] = left.splice(Math.floor(rng() * left.length), 1)[0] ?? "";
    } else {
      // Spelling or transcription error. Avoid forming a correct alternative by accident.
      answers[q.n] = String(value).slice(0, -1) + (String(value).endsWith("x") ? "z" : "x");
    }
  }
  const results = markAnswers(qs, answers);
  const marked = Object.values(results);
  const raw = marked.filter(m => m.correct).length;
  assert.equal(raw, hits.filter(Boolean).length, `${paper.book}/${paper.test}/${skill} scoring mismatch`);
  return { raw, max: qs.length, blank: marked.filter(m => !m.value).length, band: bandFor(skill, "academic", raw, qs.length),
    misses: qs.filter(q => !results[q.n].correct).map(q => q.n) };
}
function mock(person, paper, exact = false) {
  const { band, rng } = person;
  const listening = sit(person, paper, "listening", exact);
  const reading = sit(person, paper, "reading", exact);
  function rubric(criteria) {
    const offset = noise(rng) * 0.32;
    return Object.fromEntries(criteria.map(({ id }) => [id, exact ? band :
      Math.max(4, Math.min(9, roundBand(band + offset + noise(rng) * 0.42)))]));
  }
  const tasks = [1, 2].map(number => ({ number, scores: rubric(WRITING_CRITERIA) }));
  const scores = rubric(SPEAKING_CRITERIA);
  const writing = writingBand(tasks), speaking = criteriaBand(scores);
  const overall = overallBand({ listening: listening.band, reading: reading.band, writing, speaking });
  if (exact) for (const value of [listening.band, reading.band, writing, speaking, overall]) assert.equal(value, band);
  return { profile: band, book: paper.title, test: paper.name, listening, reading, writing, speaking, overall,
    marks: [...tasks.flatMap(t => Object.values(t.scores)), ...Object.values(scores)] };
}
const libraryMix = distribution(papers);
const controls = bands.map(b => mock(learner(b, random(seed + b * 2), libraryMix), papers.find(p => p.book === "originals"), true));
const rng = random(seed);
const simulations = bands.flatMap(band => {
  const person = learner(band, rng, libraryMix);
  return papers.map(paper => mock(person, paper));
});

// Keep the original nine examples unchanged. The extended run adds 24 new
// learners per band, each with a different random stream and type profile.
function replication(replica) {
  return bands.flatMap((band, i) => {
    const person = learner(band, random(seed + 100000 + 100 * replica + i), libraryMix);
    return papers.map(paper => mock(person, paper));
  });
}
function expand() {
  const rows = [], people = [], checks = [];
  for (let replica = 0; replica < 25; replica++) {
    const group = replica === 0 ? simulations : replication(replica);
    for (const band of bands) {
      const set = group.filter(v => v.profile === band);
      const learnerId = `B${band.toFixed(1)}-${String(replica + 1).padStart(2, "0")}`;
      const avg = fn => set.reduce((n, v) => n + fn(v), 0) / set.length;
      const totals = set.map(v => v.overall);
      people.push([learnerId, band, set.length, avg(v => v.listening.band), avg(v => v.reading.band),
        avg(v => v.writing), avg(v => v.speaking), avg(v => v.overall), Math.min(...totals), Math.max(...totals),
        totals.filter(v => v === band).length, totals.filter(v => Math.abs(v - band) <= 0.5).length]);
      for (const v of set) {
        rows.push([learnerId, band, v.book, v.test, v.listening.band, v.reading.band, v.writing, v.speaking, v.overall,
          v.listening.raw, v.listening.max, v.listening.blank, v.reading.raw, v.reading.max, v.reading.blank]);
      }
    }
    console.log("Completed cohort", replica + 1, "of 25");
  }
  for (const band of bands) {
    const person = learner(band, random(seed + 50000 + band * 2), libraryMix);
    for (const p of papers) {
      const c = mock(person, p, true);
      checks.push([band, c.book, c.test, c.listening.raw, c.listening.max, c.reading.raw, c.reading.max, c.overall]);
    }
  }
  writeFileSync("tmp/replications.json", JSON.stringify({ rows, people, checks }));
  console.log("Variable mocks", rows.length, "objective items", rows.reduce((n, v) => n + v[10] + v[13], 0), "controls", checks.length);
}

// A separate cohort for the model. Both learners and papers are disjoint between
// train and validation. For speed use the generated correctness labels directly.
// Each row represents a binomial count for one type on an unseen next paper.
function cohort(pool, perBand, start, change = 1) {
  const rng = random(start);
  const mix = distribution(pool);
  const rows = [];
  for (const band of bands) for (let i = 0; i < perBand; i++) {
    const person = learner(band, rng, mix);
    const drift = 0.05 * noise(rng);
    const remaining = [...pool], past = [];
    for (let t = 0; t < 10; t++) {
      const paper = pick(remaining, rng);
      remaining.splice(remaining.indexOf(paper), 1);
      for (const skill of skills) {
        const history = practiceHistory(past, skill);
        const hits = draw(person, paper, skill);
        const questions = paper[skill].map((q, j) => ({ type: q.type, keyed: true, correct: hits[j] }));
        const groups = new Map();
        for (const q of questions) {
          const row = history.types.get(q.type);
          if (!row || row.total < 5) continue;
          if (!groups.has(q.type)) groups.set(q.type, { x: features(history, row), n: 0, errors: 0, band,
            eligible: row.latest.includes(false), session: `${band}-${i}-${t}-${skill}`,
            skillRate: history.misses / history.total, typeRate: row.misses / row.total });
          const group = groups.get(q.type);
          group.n++;
          if (!q.correct) group.errors++;
        }
        rows.push(...groups.values());
        past.push({ kind: "test", book: paper.book, test: paper.test, skill, questions, date: String(t) });
        // Some learners make progress and some regress. A type can change
        // independently of the whole skill. No intervention effect is assumed.
        person.level[skill] += change * (drift + 0.13 * noise(rng));
        for (const type of new Set(questions.map(q => q.type))) {
          person.bias[skill + type] += change * 0.22 * noise(rng);
        }
      }
    }
  }
  return rows;
}

// Penalised logistic regression using Newton steps with a small, dense Hessian.
function fit(rows) {
  const w = rows[0].x.map(() => 0);
  const size = w.length;
  for (let step = 0; step < 16; step++) {
    const matrix = w.map((v, i) => [...w.map((_, j) => i && i === j ? 2 : 0), i ? -2 * v : 0]);
    for (const { x, errors, n } of rows) {
      const p = predict(w, x);
      for (let i = 0; i < size; i++) {
        matrix[i][size] += (errors - n * p) * x[i];
        for (let j = 0; j < size; j++) matrix[i][j] += n * p * (1 - p) * x[i] * x[j];
      }
    }
    for (let i = 0; i < size; i++) {
      const pivot = matrix[i][i];
      assert.ok(pivot > 1e-10);
      for (let j = i; j <= size; j++) matrix[i][j] /= pivot;
      for (let k = 0; k < size; k++) if (k !== i) {
        const factor = matrix[k][i];
        for (let j = i; j <= size; j++) matrix[k][j] -= factor * matrix[i][j];
      }
    }
    for (let i = 0; i < size; i++) w[i] += matrix[i][size];
    if (matrix.every(row => Math.abs(row[size]) < 1e-8)) break;
  }
  return w.map(v => Number(v.toFixed(8)));
}
function evaluate(rows, weights) {
  const totals = { questions: 0, model: 0, skill: 0, type: 0, smoothed: 0 };
  for (const { n, errors, x, skillRate, typeRate } of rows) {
    const loss = p => errors * (1 - p) ** 2 + (n - errors) * p ** 2;
    totals.questions += n;
    totals.model += loss(predict(weights, x));
    totals.skill += loss(skillRate);
    totals.type += loss(typeRate);
    totals.smoothed += loss(1 / (1 + Math.exp(-x[1] - x[2])));
  }
  for (const k of ["model", "skill", "type", "smoothed"]) totals[k] /= totals.questions;
  return totals;
}
const trainPool = papers.filter((_, i) => i % 5 !== 0);
const holdPool = papers.filter((_, i) => i % 5 === 0);
// Historical weights are a fixed comparator, never fitted on this evaluation.
const previous = [-0.06709578, 0.94013788, 0.85756795, 0.25459816, 0.01702838, 0];
function benchmark(rows, weights) {
  const metrics = evaluate(rows, weights);
  const sessions = new Map();
  for (const row of rows) {
    if (!row.eligible) continue;
    if (!sessions.has(row.session)) sessions.set(row.session, []);
    sessions.get(row.session).push(row);
  }
  let choices = 0, top = 0, uniform = 0;
  for (const list of sessions.values()) {
    if (list.length < 2) continue;
    choices++;
    const ranked = list.sort((a, b) => predict(weights, b.x) - predict(weights, a.x));
    top += ranked[0].errors / ranked[0].n;
    uniform += list.reduce((n, r) => n + r.errors / r.n, 0) / list.length;
  }
  const report = { ...metrics, previous: evaluate(rows, previous).model, choices, top: top / choices, uniform: uniform / choices };
  assert.ok(Object.values(report).every(Number.isFinite), "Invalid benchmark");
  return report;
}
const trainCount = 270, holdCount = 70;
const train = cohort(trainPool, trainCount, seed + 1000);
const hold = cohort(holdPool, holdCount, seed + 13000);
const weights = fit(train);
const validation = benchmark(hold, weights);
const stress = [0, 2].map((factor, i) => ({ factor, learners: 30 * bands.length,
  ...benchmark(cohort(holdPool, 30, seed + 14000 + i, factor), weights) }));
const model = { seed, weights, trainPapers: trainPool.length, testPapers: holdPool.length,
  trainLearners: trainCount * bands.length, testLearners: holdCount * bands.length, trainQuestions: evaluate(train, weights).questions,
  stress, validation, byBand: bands.map(b => evaluate(hold.filter(row => row.band === b), weights)) };
console.log({ papers: papers.length, simulations: simulations.length, controls: controls.length, trainQuestions: model.trainQuestions, weights, validation, stress });
assert.ok(validation.model < validation.skill && validation.model < validation.type, "No improvement over simple baselines");
const source = "// Generated by node tools/simulate.mjs --train from synthetic histories only.\n"
  + `export const WEIGHTS = ${JSON.stringify(weights)};\n`;
const path = "web/js/practice-weights.js";
if (process.argv.includes("--train")) writeFileSync(path, source);
else assert.equal(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), source, "Stale model. Review results and run with --train.");

// Replay the first eight mocks per profile through the actual coach. Freeze at
// that point so later results cannot affect which unseen paper is selected.
const { practiceFocus, choosePaper } = await import("../web/js/coach.js");
const options = [...index.books].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0)).flatMap(book => book.tests.map(test => ({ book, test,
  available: skills.map(skill => ({ skill, notes: [], count: +papers.slice(0, 8).some(p => p.book === book.id && p.test === test.id) })) })));
const practice = bands.flatMap(profile => skills.map(skill => {
  const past = simulations.filter(row => row.profile === profile).slice(0, 8).map((row, i) => {
    const paper = papers[i];
    return { skill, kind: "test", date: String(i), book: paper.book, test: paper.test,
      questions: paper[skill].map(q => ({ keyed: true, type: q.type, correct: !row[skill].misses.includes(q.n) })) };
  });
  const focus = practiceFocus(past, skill);
  const next = choosePaper(options, skill, focus);
  return { profile, skill, type: focus ? index.questionTypes[focus.type] : null,
    misses: focus?.misses, total: focus?.total, paper: next.book.title + " / " + next.test.title, count: next.matches };
}));
mkdirSync("tmp", { recursive: true });
writeFileSync("tmp/simulation.json", JSON.stringify({ bands, anchors, controls, simulations, practice, model }, null, 2));
if (process.argv.includes("--extended")) expand();
