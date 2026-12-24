// Marking, band conversion and the analytics behind the dashboard.
import { SKILLS, localDay } from "./util.js";

// --- Answers -------------------------------------------------------------------------------------

// An answer counts however it is punctuated, with British or American spelling, and with numbers,
// dates and times written any usual way. The words themselves must match the key, as in the test:
// a wrong plural or a misspelling is a wrong answer.

const UNITS = Object.fromEntries(("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
  + "sixteen seventeen eighteen nineteen").split(" ").map((word, i) => [word, i]));
const TENS = Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((word, i) => [word, (i + 2) * 10]));
const SCALES = { hundred: 100, thousand: 1000 };
const MONTHS = "january february march april may june july august september october november december".split(" ");
const MONTH = `(${MONTHS.map(name => name === "september" ? "sept?(?:ember)?" : name === "may" ? "may" : `${name.slice(0, 3)}(?:${name.slice(3)})?`).join("|")})`;

// American spellings, changed to the British ones the keys use.
const SPELLINGS = [
  [/\b(arm|behavi|cand|col|end|fav|flav|glam|harb|hon|hum|lab|neighb|od|parl|rum|sav|splend|tum|vap|vig)or(?=(?:able|al|ed|ers?|ful|hoods?|ing|ists?|ites?|less|ly|s|y)?\b)/g, "$1our"],
  [/\b(cent|fib|kilomet|centimet|millimet|lit|lust|met|theat)er(?=s?\b)/g, "$1re"],
  [/\b(\w{2,})iz(?=(?:e[drs]?|ers|ing|ations?|ational)\b)/g, "$1is"],
  [/\b(\w+)yz(?=(?:e[drs]?|ers|ing)\b)/g, "$1ys"],
  [/\b(cancel|channel|counsel|fuel|label|level|marvel|model|signal|travel|tunnel)(?=(?:ed|er|ers|ing|or|ors|ous)\b)/g, "$1l"],
  [/\b(enrol|instal)l(?=ments?\b)/g, "$1"],
  [/\b(skil|wil)lful/g, "$1ful"], [/\bfulfill(?=(?:s|ment)?\b)/g, "fulfil"], [/\bwoolen/g, "woollen"],
  [/\bprogram(?=s?\b)/g, "programme"], [/\b(catal|dial|anal)og(?=s?\b)/g, "$1ogue"],
  [/\bgray/g, "grey"], [/\bmold/g, "mould"], [/\bplow/g, "plough"], [/\btire(?=s?\b)/g, "tyre"],
  [/\bsulf/g, "sulph"], [/\baluminum/g, "aluminium"], [/\bjewelry/g, "jewellery"],
  [/\b(def|off)ense/g, "$1ence"], [/\blicens(?=es?\b)/g, "licenc"], [/\bpractis(?=es?\b)/g, "practic"],
  [/\bleukemi/g, "leukaemi"], [/\banemi/g, "anaemi"], [/\barcheolog/g, "archaeolog"], [/\bencyclopedi/g, "encyclopaedi"], [/\besthetic/g, "aesthetic"],
  [/\bartifact/g, "artefact"], [/\byogh?o?urt/g, "yogurt"], [/\bpajamas/g, "pyjamas"], [/\bmustache/g, "moustache"], [/\bcozy/g, "cosy"],
  [/\bskeptic/g, "sceptic"], [/\bjudgement/g, "judgment"], [/\bageing/g, "aging"], [/\binquir/g, "enquir"], [/\bmaneuver/g, "manoeuvre"],
];

/** "two hundred and fifty" becomes 250, "twenty five" 25. Other words are left alone. */
function numerals(text) {
  const words = text.split(" ");
  const out = [];
  for (let i = 0; i < words.length;) {
    let total = 0;
    let group = null;
    let next = i;
    if (words[i] === "a" && SCALES[words[i + 1]]) { group = 1; next += 1; }
    for (; next < words.length; next += 1) {
      const word = words[next];
      if (word in UNITS && (group === null || group % 100 === 0 || (group % 10 === 0 && group % 100 >= 20 && UNITS[word] < 10 && UNITS[word] > 0))) {
        group = (group ?? 0) + UNITS[word];
      } else if (word in TENS && (group === null || group % 100 === 0)) group = (group ?? 0) + TENS[word];
      else if (word === "hundred" && group > 0 && group < 100) group *= 100;
      else if (word === "thousand" && group > 0) { total += group * 1000; group = 0; }
      else if (!(word === "and" && /^(?:hundred|thousand)$/.test(words[next - 1]) && (words[next + 1] in UNITS || words[next + 1] in TENS))) break;
    }
    if (group === null) { out.push(words[i]); i += 1; }
    else { out.push(String(total + group)); i = next; }
  }
  return out.join(" ");
}

/** One spelling of a date: "the 5th of Sept", "September 5" and "5/9" are all "5 september". */
function dates(text) {
  const name = value => MONTHS.find(month => month.startsWith(value.slice(0, 3)));
  const whole = text.match(/^(\d{1,2})\/(\d{1,2})$/) ?? text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (whole) {
    const [day, month] = Number(whole[2]) > 12 ? [whole[2], whole[1]] : [whole[1], whole[2]];
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) return [`${Number(day)} ${MONTHS[month - 1]}`, whole[3]].filter(Boolean).join(" ");
  }
  return text
    .replace(new RegExp(`\\b(?:the )?(\\d{1,2})(?: of)? ${MONTH}\\b`, "g"), (_, day, month) => `${day} ${name(month)}`)
    .replace(new RegExp(`(?<!\\d )\\b${MONTH} (?:the )?(\\d{1,2})\\b(?!\\.)`, "g"), (_, month, day) => `${day} ${name(month)}`);
}

function plain(text) {
  let out = String(text ?? "")
    .replace(/½/g, " 1/2").replace(/¼/g, " 1/4").replace(/¾/g, " 3/4")
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['‘’ʼ`´“”"]/g, "")
    .replace(/[£$€¥]/g, " ")
    .replace(/&/g, " and ")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\b([ap])\s?\.\s?m\b\.?/g, "$1m")
    .replace(/\s*\boclock\b/g, "")
    .replace(/(\d)\s*[:.]\s*(\d\d)(?!\d)/g, "$1.$2")
    .replace(/(\d)\.00(?!\d)/g, "$1")
    .replace(/(\d)(?:st|nd|rd|th)\b/g, "$1")
    .replace(/(\d ?[cmk]?m?) ?(?:x|×|by) ?(?=\d)/g, "$1 ")
    .replace(/%|\bper cent\b/g, " percent")
    .replace(/[‐-―−]/g, "-")
    .replace(/[,;:!?()]/g, " ")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ").trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  for (const [pattern, british] of SPELLINGS) out = out.replace(pattern, british);
  return out;
}

const PREFIX = /\b(anti|bio|co|e|eco|ex|inter|micro|mid|mini|multi|non|post|pre|re|semi|sub)-(?=[a-z])/g;

/** The usual form of an answer: hyphens are spaces, and a range is "2 to 5". */
export function normalise(text) {
  const out = dates(plain(text)).replace(/(\d) ?- ?(?=\d)/g, "$1 to ").replace(/-/g, " ").replace(/\s+/g, " ").trim();
  return dates(numerals(out))
    .replace(/(\d) (?:pounds?|dollars?|euros?)\b/g, "$1")
    .replace(/(\d(?: ?[ap]m)?) and (?=\d)/g, "$1 to ");
}

/** Every form that can match the key: "co-operate" is also "cooperate", "9 am" is also "9am", and "three thirty" is 3.30. */
function forms(text) {
  const usual = normalise(text);
  const found = new Set([usual, normalise(plain(text).replace(PREFIX, "$1"))]);
  // The hyphens in a telephone number only separate its parts.
  if ((usual.match(/\d/g) ?? []).length > 6) found.add(plain(text).replace(/-/g, ""));
  for (const form of [...found]) if (/^\d+ \d\d(?: ?[ap]m)?$/.test(form)) found.add(form.replace(" ", "."));
  for (const form of [...found]) if (/\d/.test(form)) found.add(form.replace(/ /g, ""));
  found.delete("");
  return found;
}

const LIMITS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

/** "The library" earns the mark for "library" if the word limit leaves room for "the". */
function withoutArticle(text, limit) {
  const bare = plain(text).match(/^(?:the|an?) (.+)/)?.[1];
  const most = LIMITS[String(limit ?? "").match(/(\w+) WORDS?\b/)?.[1]] ?? Infinity;
  return bare && plain(text).split(" ").filter(word => !/\d/.test(word)).length <= most ? bare : "";
}

const matches = (accepted, answer, limit) => {
  if (!normalise(answer)) return false;
  const bare = withoutArticle(answer, limit);
  return [...forms(answer), ...(bare ? forms(bare) : [])].some(form => accepted.has(form));
};

const acceptedForms = new WeakMap();
/** Every form of every answer in a key's list. */
function formsOf(list) {
  if (!acceptedForms.has(list)) acceptedForms.set(list, new Set(list.flatMap(answer => [...forms(answer)])));
  return acceptedForms.get(list);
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
function matchesAll(parts, responses, limit) {
  if (parts.length !== responses.length) return false;
  if (!parts.length) return true;
  const [options, ...remaining] = parts;
  return responses.some((answer, i) => matches(formsOf(options), answer, limit)
    && matchesAll(remaining, responses.filter((_, j) => i !== j), limit));
}

/** The answers given for one mark, whether typed in a box each or all in one: "10 am and 4 pm". */
function pieces(raw, count) {
  const given = [raw].flat().map(part => String(part ?? "").trim()).filter(Boolean);
  if (given.length === count) return given;
  return given.join(" + ").replace(/(\d),(?=\d{3}\b)/g, "$1").split(/\s*(?:[,;/&+–—]|(?<=[\d\s])-|\band\b|\bto\b)\s*/i).filter(Boolean);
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
    const available = members.map(member => member.accept ?? []).filter(options => options.length);
    const keyed = available.length > 0;
    const used = new Set();
    for (const member of members) {
      const raw = answers[member.n];
      const value = normalise(raw);
      const slot = used.has(value) ? -1 : available.findIndex(options => matches(formsOf(options), raw, member.group?.limit));
      if (slot !== -1) {
        used.add(value);
        available.splice(slot, 1);
      }
      results[member.n] = { value: displayAnswer(raw), correct: slot !== -1, keyed };
    }
  }
  for (const question of questions) {
    if (results[question.n]) continue;
    const raw = answers[question.n];
    const limit = question.group?.limit;
    results[question.n] = { value: displayAnswer(raw), keyed: isKeyed(question),
      correct: question.all?.length ? matchesAll(question.all, pieces(raw, question.all.length), limit)
        : matches(formsOf(question.accept ?? []), raw, limit) };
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

/** The fewest marks out of 40 that earn a band in Listening or Academic Reading. */
export function marksFor(skill, band) {
  return (skill === "listening" ? TABLES.listening : TABLES.academicReading).findLast(([, value]) => value >= band)?.[0] ?? 40;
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

function criteriaMean(scores, criteria) {
  const values = criteria.map(({ id }) => scores?.[id]);
  if (!values.every(value => Number.isFinite(value) && value >= 0 && value <= 9)) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function criteriaBand(scores, criteria = scores?.task != null ? WRITING_CRITERIA : SPEAKING_CRITERIA) {
  const mean = criteriaMean(scores, criteria);
  return mean === null ? null : roundBand(mean);
}

/** Combine the two complete, unrounded means. Task 2 counts twice. */
export function writingBand(tasks) {
  const mean = number => criteriaMean(tasks?.find(task => task.number === number)?.scores, WRITING_CRITERIA);
  const first = mean(1), second = mean(2);
  return first === null || second === null ? null : roundBand((first + 2 * second) / 3);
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
  // Older reviews cached a band after the very first click. Leave manual entries alone.
  if (attempt?.kind === "test") {
    if (attempt.skill === "writing" && attempt.writing) return writingBand(attempt.writing.tasks);
    if (attempt.skill === "speaking" && attempt.speaking) return criteriaBand(attempt.speaking.scores);
  }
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
    days[day] = (days[day] ?? 0) + Math.round((spent || 0) / 60);
  }
  let streak = 0;
  for (let cursor = new Date(); ; cursor.setDate(cursor.getDate() - 1)) {
    const day = localDay(cursor);
    if (Object.hasOwn(days, day)) streak += 1;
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
