// Marking, band conversion and the analytics behind the dashboard.
import { SKILLS, localDay } from "./util.js";

// --- Answers -------------------------------------------------------------------------------------

export function normalise(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”"]/g, "")
    .replace(/[£$€¥]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\s*,\s*/g, " ")
    .replace(/(\d)\s*[:.]\s*(\d\d)\b/g, "$1.$2")
    .replace(/\s*%/g, " percent")
    .replace(/\bper cent\b/g, "percent")
    .replace(/[‐-―-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;:!?]+$/g, "")
    .trim();
}

const accepted = new WeakMap();
function acceptSet(question) {
  if (!accepted.has(question)) accepted.set(question, new Set((question.accept ?? []).map(normalise).filter(Boolean)));
  return accepted.get(question);
}

/** Flatten a test section's groups into questions that carry their group's details. */
export function questionsOf(test, skill) {
  const sections = skill === "listening" ? test.listening?.parts : test.reading?.passages;
  const list = [];
  for (const section of sections ?? []) {
    for (const group of section.groups) {
      for (const question of group.questions) {
        list.push({ ...question, section: section.number, type: group.type, input: group.input, options: group.options, group });
      }
    }
  }
  return list.sort((a, b) => a.n - b.n);
}

export function isKeyed(question) {
  return Boolean(question.all?.length || question.accept?.length);
}

export function displayAnswer(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join(" + ");
  return String(value ?? "").trim();
}

/** Each required part consumes a different response, in any order. */
function matchesAll(parts, responses) {
  if (parts.length !== responses.length) return false;
  if (!parts.length) return true;
  const [options, ...remaining] = parts;
  const accepted = options.map(normalise);
  return responses.some((answer, i) => accepted.includes(answer)
    && matchesAll(remaining, responses.filter((_, j) => i !== j)));
}

/**
 * Mark answers against the key.
 * answers: { [questionNumber]: string | string[] }
 * Returns { [n]: { value, correct, keyed } }.
 */
export function markAnswers(questions, answers) {
  const results = {};
  const sets = new Map();
  for (const question of questions) {
    if (question.set?.length > 1) {
      const key = question.set.join(",");
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(question);
    }
  }
  for (const members of sets.values()) {
    // Each key earns at most one mark, even when it accepts several spellings.
    const available = members.map(acceptSet).filter(options => options.size);
    const keyed = available.length > 0;
    const used = new Set();
    for (const member of members) {
      const value = normalise(answers[member.n]);
      const slot = available.findIndex(options => options.has(value));
      const correct = slot !== -1 && !used.has(value);
      if (correct) {
        used.add(value);
        available.splice(slot, 1);
      }
      results[member.n] = { value: displayAnswer(answers[member.n]), correct, keyed };
    }
  }
  for (const question of questions) {
    if (results[question.n]) continue;
    const raw = answers[question.n];
    if (question.all?.length) {
      const pieces = (Array.isArray(raw) ? raw : String(raw ?? "").split(/\s*(?:,|;|\/|&|\+|\band\b)\s*/))
        .map(normalise).filter(Boolean);
      const correct = matchesAll(question.all, pieces);
      results[question.n] = { value: displayAnswer(raw), correct, keyed: true };
      continue;
    }
    const value = normalise(raw);
    const keyed = acceptSet(question).size > 0;
    results[question.n] = { value: displayAnswer(raw), correct: keyed && Boolean(value) && acceptSet(question).has(value), keyed };
  }
  return results;
}

// --- Bands ----------------------------------------------------------------------------------------

// Raw score (out of 40) to band, as published with the Cambridge practice tests.
const TABLES = {
  listening: [[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5], [16, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [1, 1], [0, 0]],
  academicReading: [[39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [1, 1], [0, 0]],
  generalReading: [[40, 9], [39, 8.5], [37, 8], [36, 7.5], [34, 7], [32, 6.5], [30, 6], [27, 5.5], [23, 5], [19, 4.5], [15, 4], [12, 3.5], [9, 3], [6, 2.5], [4, 2], [1, 1], [0, 0]],
};

export function bandFor(skill, track, raw, max) {
  const scaled = max && max !== 40 ? Math.round((raw * 40) / max) : raw;
  const table = skill === "listening" ? TABLES.listening : track === "general" ? TABLES.generalReading : TABLES.academicReading;
  return table.find(([minimum]) => scaled >= minimum)?.[1] ?? 0;
}

export const roundBand = value => Math.round(value * 2) / 2;

export function overallBand(bands) {
  const values = SKILLS.map(skill => bands[skill]).filter(Number.isFinite);
  if (values.length < 4) return null;
  return roundBand(values.reduce((a, b) => a + b, 0) / values.length);
}

export const WRITING_CRITERIA = [
  { id: "task", short: "TA/TR", name: "Task achievement / response", help: "Covers every part of the task with a clear position (Task 2) or a clear overview and key features (Task 1)." },
  { id: "coherence", short: "CC", name: "Coherence and cohesion", help: "Logical organisation, paragraphing, and linking that helps rather than distracts." },
  { id: "lexis", short: "LR", name: "Lexical resource", help: "Range and precision of vocabulary, collocation, spelling and word formation." },
  { id: "grammar", short: "GRA", name: "Grammatical range and accuracy", help: "Variety of structures and how many sentences are error-free." },
];

export const SPEAKING_CRITERIA = [
  { id: "fluency", short: "FC", name: "Fluency and coherence", help: "Speaking at length without noticeable effort, with ideas that connect." },
  { id: "lexis", short: "LR", name: "Lexical resource", help: "Enough vocabulary to discuss topics flexibly, including paraphrase and idiomatic language." },
  { id: "grammar", short: "GRA", name: "Grammatical range and accuracy", help: "Mix of simple and complex structures and how often they are accurate." },
  { id: "pronunciation", short: "P", name: "Pronunciation", help: "How easily you are understood, with natural stress, rhythm and intonation." },
];

export const BAND_GUIDE = {
  9: "Expert: fully accurate and natural with only the rarest slip.",
  8: "Very good: wide range, occasional inaccuracies that rarely affect meaning.",
  7: "Good: flexible and mostly accurate; some errors but meaning is always clear.",
  6: "Competent: generally effective; errors are noticeable but rarely block meaning.",
  5: "Modest: partial control; frequent errors and limited range.",
  4: "Limited: basic competence; frequent problems with understanding and expression.",
};

export function criteriaBand(scores) {
  const values = Object.values(scores ?? {}).filter(Number.isFinite);
  return values.length ? roundBand(values.reduce((a, b) => a + b, 0) / values.length) : null;
}

/** Task 2 counts twice as much as Task 1. */
export function writingBand(tasks) {
  const bands = tasks.map(task => ({ band: criteriaBand(task.scores), weight: task.number === 2 ? 2 : 1 })).filter(item => item.band !== null);
  if (!bands.length) return null;
  const weight = bands.reduce((sum, item) => sum + item.weight, 0);
  return roundBand(bands.reduce((sum, item) => sum + item.band * item.weight, 0) / weight);
}

// --- Analytics -------------------------------------------------------------------------------------

export const ERROR_TAGS = [
  ["spelling", "Spelling or plural"],
  ["misheard", "Misheard or missed it"],
  ["paraphrase", "Missed the paraphrase"],
  ["distractor", "Fell for a distractor"],
  ["instructions", "Word limit or instructions"],
  ["vocabulary", "Didn't know a word"],
  ["time", "Ran out of time"],
  ["guess", "Guessed"],
];

export function attemptBand(attempt) {
  return Number.isFinite(attempt?.score?.band) ? attempt.score.band : Number.isFinite(attempt?.band) ? attempt.band : null;
}

/** Everything the dashboard shows, computed from saved attempts. */
export function analyse(attempts) {
  const tests = attempts.filter(item => item.kind === "test");
  const series = Object.fromEntries(SKILLS.map(skill => [skill, []]));
  for (const attempt of attempts) {
    const band = attemptBand(attempt);
    if (band === null || !series[attempt.skill]) continue;
    series[attempt.skill].push({ date: attempt.finishedAt ?? attempt.date, band, id: attempt.id, kind: attempt.kind,
      label: attempt.title ?? "" });
  }
  for (const list of Object.values(series)) list.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const current = {};
  for (const skill of SKILLS) {
    const recent = series[skill].slice(-3);
    current[skill] = recent.length ? roundBand(recent.reduce((sum, item) => sum + item.band, 0) / recent.length) : null;
  }

  const types = { listening: {}, reading: {} };
  const sections = { listening: {}, reading: {} };
  const mistakes = [];
  const tags = {};
  let unanswered = 0;
  let answeredTotal = 0;
  for (const attempt of tests) {
    if (!attempt.questions || !types[attempt.skill]) continue;
    for (const question of attempt.questions) {
      if (!question.keyed) continue;
      const byType = (types[attempt.skill][question.type] ??= { correct: 0, total: 0 });
      byType.total += 1;
      if (question.correct) byType.correct += 1;
      const bySection = (sections[attempt.skill][question.section] ??= { correct: 0, total: 0 });
      bySection.total += 1;
      if (question.correct) bySection.correct += 1;
      answeredTotal += 1;
      if (!question.value) unanswered += 1;
      if (!question.correct) {
        mistakes.push({ attempt, question });
        for (const tag of question.tags ?? []) tags[tag] = (tags[tag] ?? 0) + 1;
      }
    }
  }

  const days = {};
  let seconds = 0;
  for (const attempt of attempts) {
    const when = attempt.finishedAt ?? attempt.date;
    if (!when) continue;
    const day = localDay(when);
    const spent = attempt.durationSec ?? (attempt.minutes ? attempt.minutes * 60 : 0);
    seconds += spent || 0;
    days[day] = (days[day] ?? 0) + Math.max(1, Math.round((spent || 600) / 60));
  }
  let streak = 0;
  for (let cursor = new Date(); ; cursor.setDate(cursor.getDate() - 1)) {
    const day = localDay(cursor);
    if (days[day]) streak += 1;
    else if (streak > 0 || day !== localDay(new Date())) break;
  }

  const writing = { task: [], coherence: [], lexis: [], grammar: [] };
  const speaking = { fluency: [], lexis: [], grammar: [], pronunciation: [] };
  for (const attempt of tests) {
    if (attempt.skill === "writing") {
      for (const task of attempt.writing?.tasks ?? []) {
        for (const [key, value] of Object.entries(task.scores ?? {})) if (Number.isFinite(value)) writing[key]?.push(value);
      }
    }
    if (attempt.skill === "speaking") {
      for (const [key, value] of Object.entries(attempt.speaking?.scores ?? {})) if (Number.isFinite(value)) speaking[key]?.push(value);
    }
  }
  const average = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

  return {
    attempts, tests, series, current, overall: overallBand(current),
    types, sections, mistakes, tags, days, streak, seconds,
    unansweredRate: answeredTotal ? unanswered / answeredTotal : null,
    writing: Object.fromEntries(Object.entries(writing).map(([key, list]) => [key, average(list)])),
    speaking: Object.fromEntries(Object.entries(speaking).map(([key, list]) => [key, average(list)])),
  };
}
