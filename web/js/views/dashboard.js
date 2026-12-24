// Dashboard: the bookshelf to start a test from, and below it where you stand, how you're trending, where marks slip
// and what to practise next. The time range applies to scores and activity.
import { h, icon, bandText, minutes, formatDate, percent, localDay, SKILLS, SKILL_NAMES, section, sectionRow } from "../util.js";
import { listAttempts, loadIndex, getSettings, canAddFolder, prepareTest } from "../api.js";
import { testItems, testToOffer, pendingPractice, inShelfOrder, bookShelf, rememberTest, paperColumn, mockActions } from "./library.js";
import { picker } from "../picker.js";
import { retryCard } from "./retry.js";
import { practiceFocus, choosePaper, selfAssessmentFocus } from "../coach.js";
import { writingProgress } from "./study.js";
import { analyse, attemptBand, marksFor, ERROR_TAGS, WRITING_CRITERIA, SPEAKING_CRITERIA } from "../marking.js";
import { bandTrend, sparkline, accuracyBars, countBars, divergingBars, columns, stackedColumns, activityHeatmap, tableView } from "../charts.js";

export const TYPE_TIPS = {
  "form-completion": "Before the audio starts, read each line of the form and predict the kind of answer: a name, a number, a date or a noun.",
  "note-completion": "Read the words on both sides of each gap and check your answer fits the grammar and the word limit.",
  "table-completion": "Use the column and row headings to predict each answer; tables usually follow the order of the recording.",
  "flow-chart-completion": "Follow the arrows: each stage leads to the next, so the steps come in order.",
  "summary-completion": "Skim the summary for its topic first, then find the matching paragraph and look for paraphrases.",
  "sentence-completion": "Copy words exactly from the text and keep within the word limit; spelling counts.",
  "short-answer": "Answer with the fewest words that are correct; never go over the limit.",
  "map-labelling": "Find the starting point first and listen for direction words such as opposite, next to and beyond.",
  "diagram-labelling": "Work out what each part of the diagram does before reading; labels follow the description's order.",
  "multiple-choice": "Underline the key idea in each option. Speakers often mention a wrong option first, then reject it.",
  "multiple-choice-multi": "All the options are usually mentioned. Listen for which ones are confirmed and which are dismissed.",
  "matching": "Read the list of options first and listen for synonyms, not the exact words.",
  "matching-headings": "Read the first and last sentences of each paragraph and choose the heading that sums up the whole paragraph.",
  "matching-information": "Look for a specific detail such as an example, a reason or a figure, not the paragraph's main idea.",
  "matching-features": "Scan for each name or term first, then read the sentences around it closely.",
  "matching-sentence-endings": "The ending must complete the sentence both grammatically and in meaning.",
  "true-false-not-given": "FALSE means the text says the opposite. NOT GIVEN means it says nothing about that exact point.",
  "yes-no-not-given": "Focus on the writer's opinion, not facts. NO means the writer disagrees with the statement.",
};

function typeTip(skill, type) {
  if (skill === "reading") {
    if (type === "multiple-choice" || type === "multiple-choice-multi") return "Find the sentence that supports each choice. Eliminate options that only repeat a keyword.";
    if (type === "matching") return "Locate the name or phrase, then check the sentence before and after it for evidence.";
    if (type === "table-completion") return "Use the row and column headings to locate the right detail. Check spelling and the word limit.";
  }
  if (skill === "listening" && type === "sentence-completion") return "Predict the missing part of speech before listening. Check spelling and the word limit afterwards.";
  return TYPE_TIPS[type] ?? "";
}

const RANGES = [["all", "All time"], ["90", "Last 90 days"], ["30", "Last 30 days"]];
const RANGE_KEY = "ielts.dashboard.range";
const DAY = 86_400_000;
const when = attempt => new Date(attempt.finishedAt ?? attempt.date).getTime();

function inRange(attempts, range) {
  if (range === "all") return attempts;
  const since = Date.now() - Number(range) * DAY;
  return attempts.filter(attempt => when(attempt) >= since);
}

function weekStart(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date;
}

/** Consecutive weeks from the first attempt in range to this week (at most the last 16). */
function weeks(attempts) {
  if (!attempts.length) return [];
  const first = weekStart(Math.min(...attempts.map(when)));
  const last = weekStart(Date.now());
  const list = [];
  for (let cursor = new Date(first); cursor <= last; cursor.setDate(cursor.getDate() + 7)) list.push(new Date(cursor));
  return list.slice(-16).map(start => ({ start, key: localDay(start), label: formatDate(start, true) }));
}

const block = (title, note, ...body) => section(title, note, null, ...body);

function chips(options, current, onPick, label) {
  const group = h("div", { class: "chips", role: "group", "aria-label": label });
  for (const [value, text] of options) {
    const button = h("button", { type: "button", text, "aria-pressed": String(value === current) });
    button.addEventListener("click", () => {
      group.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      onPick(value);
    });
    group.append(button);
  }
  return group;
}

function skillIcon(skill) {
  return h("span", { class: "dash-symbol", style: { "--skill": `var(--series-${skill})` } }, icon(skill));
}

function dashboardHead(settings) {
  const name = settings.candidateName?.trim().split(/\s+/)[0];
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const target = bandText(Number(settings.targetBand) || 7);
  return h("header", { class: "dash-head" },
    h("h1", { text: name ? `Welcome back, ${name}` : "Dashboard" }),
    h("span", { class: "dash-date" }, icon("calendar"), date),
    h("a", { class: "dash-target", href: "#/settings", title: "Change your target band", "aria-label": `Target band ${target}, change in settings` },
      icon("target"), "Target band", h("strong", { text: target })));
}

function skillTile(skill, stats) {
  const list = stats.series[skill];
  const best = list.length ? Math.max(...list.map(point => point.band)) : null;
  const delta = list.length > 1 ? list.at(-1).band - list.at(-2).band : null;
  return h("a", { class: "skill-tile", href: `#/practice?skill=${skill}`, style: { "--skill": `var(--series-${skill})` } },
    h("header", {}, icon(skill), SKILL_NAMES[skill]),
    h("div", { class: "dash-score", title: "Average of up to three recent scores" }, bandText(stats.current[skill]),
      delta ? h("span", { class: delta > 0 ? "delta-up" : "delta-down", title: "Change from the previous attempt",
        text: `${delta > 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)}` }) : null),
    // Until there is a trend to draw, nine marks filled up to your band.
    list.length > 1 ? sparkline(list.slice(-12).map(point => point.band), skill)
      : h("span", { class: "marks", "aria-hidden": "true", style: { "--of": 9, "--need": best ?? 0 } }),
    h("span", { class: "dash-meta" }, list.length ? `${list.length} scored · Best ${bandText(best)}` : ["Practise", icon("arrow-right")]));
}

function kpi(iconName, value, label) {
  return h("div", { class: "kpi" }, h("span", { class: "kpi-icon" }, icon(iconName)), h("span", { class: "kpi-value", text: value }), h("span", { class: "kpi-label", text: label }));
}

// Keep the next paper consistent with the advice. Prioritise scores below target,
// then skills with no results, then the lowest remaining average.
function practiceOrder(stats, target) {
  const priority = skill => stats.current[skill] === null ? 1 : stats.current[skill] < target ? 0 : 2;
  return [...SKILLS].sort((a, b) => priority(a) - priority(b) || stats.current[a] - stats.current[b]);
}

function recommendations(stats, index, settings) {
  const items = [];
  const target = Number(settings.targetBand) || 7;
  const [weakest] = practiceOrder(stats, target);
  if (stats.current[weakest] !== null && stats.current[weakest] < target) {
    items.push(["target", `Focus on ${SKILL_NAMES[weakest]}`, `Your recent ${SKILL_NAMES[weakest]} average is band ${bandText(stats.current[weakest])}, ${(target - stats.current[weakest]).toFixed(1)} below your target of ${bandText(target)}.`]);
  }
  const missing = SKILLS.filter(skill => stats.current[skill] === null);
  if (stats.attempts.length && missing.length) {
    items.push(["info", `Add ${new Intl.ListFormat("en-GB").format(missing.map(skill => SKILL_NAMES[skill]))}`, "Your overall band needs a score in all four skills. Mark Writing and Speaking yourself after each attempt."]);
  }
  const weakTypes = [];
  for (const skill of ["listening", "reading"]) {
    for (const [type, value] of Object.entries(stats.types[skill])) {
      if (value.total >= 5 && value.correct / value.total < 0.65) weakTypes.push({ skill, type, ...value, share: value.correct / value.total });
    }
  }
  weakTypes.sort((a, b) => a.share - b.share);
  for (const item of weakTypes.slice(0, 2)) {
    items.push(["alert", `${SKILL_NAMES[item.skill]}: ${index.questionTypes[item.type] ?? item.type}`, `${percent(item.share)} correct (${item.correct}/${item.total}). ${typeTip(item.skill, item.type)}`]);
  }
  if (stats.unansweredRate !== null && stats.unansweredRate > 0.04) {
    items.push(["hourglass", "Never leave a blank", `${percent(stats.unansweredRate)} of questions were left empty. There's no penalty for a wrong answer, so always make a guess.`]);
  }
  const shortEssays = stats.tests.filter(test => test.skill === "writing").flatMap(test => test.writing?.tasks ?? []).filter(task => Number.isFinite(task.words) && task.words < task.minWords);
  if (shortEssays.length) {
    items.push(["writing", "Write to the word count", `${shortEssays.length} writing ${shortEssays.length === 1 ? "task was" : "tasks were"} under the minimum length. Short answers lose marks for task achievement.`]);
  }
  return items.slice(0, 4);
}

function focusDetail(focus, index, items) {
  const { skill, type, latest, latestMisses, previousAccuracy, reviewId } = focus;
  const right = latest.length - latestMisses;
  const review = items.some(item => item.mine.some(a => a.id === reviewId));
  const before = previousAccuracy === null ? "" : ` Earlier accuracy was ${percent(previousAccuracy)}.`;
  return h("div", { class: "practice-focus" },
    h("h3", { text: index.questionTypes[type] ?? type }),
    h("p", { text: `You got ${right} of ${latest.length} right on your last ${SKILL_NAMES[skill]} paper with this question type.${before}` }),
    h("p", { text: typeTip(skill, type) }),
    review ? h("a", { class: "text-link", href: `#/review/${encodeURIComponent(reviewId)}?type=${encodeURIComponent(type)}` },
      `Review ${latestMisses} missed ${latestMisses === 1 ? "answer" : "answers"}`, icon("arrow-right")) : null,
    h("details", {}, h("summary", { text: "Why this suggestion?" }),
      h("p", { text: `An experimental model trained on simulated results ranks question types using up to eight recent papers. You missed ${focus.misses} of ${focus.total} questions of this type. Only the latest try on each paper counts. Your band is scored separately.` })));
}

function practiceBlock(stats, items, index, settings) {
  const target = Number(settings.targetBand) || 7;
  const link = (item, label, detail) => h("a", { class: "dash-next", href: item.href ?? `#/exam/${item.book.id}/${item.test.id}/${item.skill}` },
    skillIcon(item.skill), h("span", {}, h("strong", { text: label }),
      h("small", { text: `${item.book.title} · ${item.test.title}` }), detail ? h("small", { text: detail }) : null), icon("arrow-right"));
  const hints = () => h("ul", { class: "reco-list" }, recommendations(stats, index, settings).slice(0, 2).map(([, title, text]) =>
    h("li", {}, h("b", { text: title }), h("p", { text }))));
  // An old unmarked exercise should not displace every future suggestion.
  const pending = stats.tests.slice(0, 2).find(a => ["writing", "speaking"].includes(a.skill) && attemptBand(a) === null &&
    stats.tests.find(t => t.skill === a.skill) === a && items.some(item => item.mine.includes(a)));
  if (pending) return block("Finish self-assessment", "",
    link({ skill: pending.skill, book: { title: pending.bookTitle }, test: { title: pending.testTitle }, href: `#/review/${encodeURIComponent(pending.id)}` },
      `Mark ${SKILL_NAMES[pending.skill]}`, "Complete all criteria to see your estimate."), hints());
  for (const skill of practiceOrder(stats, target)) {
    const objective = skill === "listening" || skill === "reading";
    const focus = objective ? practiceFocus(stats.tests, skill) : null;
    const next = choosePaper(items, skill, focus);
    if (!next) continue;
    const rubric = objective ? null : selfAssessmentFocus(stats.tests, skill);
    const action = link(next, `${next.count ? "Retake" : "Start"} ${SKILL_NAMES[skill]}`, next.matches
      ? `Full paper with ${next.matches} ${next.matches === 1 ? "question" : "questions"} of this type` : "");
    return block("Recommended practice", "", action, focus ? focusDetail(focus, index, items)
      : rubric ? h("div", { class: "practice-focus" }, h("h3", { text: rubric.name }),
        h("p", { text: `Recent self-assessment average ${rubric.average.toFixed(1)} out of 9.` }), h("p", { text: rubric.tip })) : hints());
  }
  return block("Recommended practice", "", h("a", { class: "btn btn-secondary", href: "#/practice", text: "Choose a test" }));
}

/** Accuracy per question type in the earlier and the recent half of the range. */
function risingFalling(tests, index) {
  const scored = tests.filter(test => test.questions && (test.skill === "listening" || test.skill === "reading")).sort((a, b) => when(a) - when(b));
  if (scored.length < 4) return [];
  const half = Math.floor(scored.length / 2);
  const tally = list => {
    const out = {};
    for (const test of list) {
      for (const question of test.questions) {
        if (!question.keyed) continue;
        const key = `${test.skill}|${question.type}`;
        const item = (out[key] ??= { correct: 0, total: 0 });
        item.total += 1;
        if (question.correct) item.correct += 1;
      }
    }
    return out;
  };
  const before = tally(scored.slice(0, half));
  const after = tally(scored.slice(half));
  const rows = [];
  for (const [key, recent] of Object.entries(after)) {
    const earlier = before[key];
    if (!earlier || earlier.total < 6 || recent.total < 6) continue;
    const [skill, type] = key.split("|");
    const a = Math.round((earlier.correct / earlier.total) * 100);
    const b = Math.round((recent.correct / recent.total) * 100);
    rows.push({ label: `${index.questionTypes[type] ?? type} (${SKILL_NAMES[skill]})`, before: a, after: b, delta: b - a, total: earlier.total + recent.total });
  }
  return rows.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, 8).sort((x, y) => y.delta - x.delta);
}

function findings(stats, rising, index, range) {
  const lines = [];
  const bold = text => h("b", { text });
  const changes = SKILLS.map(skill => {
    const list = stats.series[skill];
    if (list.length < 4) return null;
    const avg = items => Math.round((items.reduce((sum, item) => sum + item.band, 0) / items.length) * 2) / 2;
    return { skill, from: avg(list.slice(0, 3)), to: avg(list.slice(-3)) };
  }).filter(Boolean).sort((a, b) => (b.to - b.from) - (a.to - a.from));
  if (changes.length && changes[0].to !== changes[0].from) {
    const c = changes[0];
    lines.push([bold(SKILL_NAMES[c.skill]), ` ${c.to > c.from ? "rose" : "fell"} from band `, bold(bandText(c.from)), " to ", bold(bandText(c.to)), " (your first three scores against your last three)."]);
  }
  const types = [];
  for (const skill of ["listening", "reading"]) {
    for (const [type, value] of Object.entries(stats.types[skill])) if (value.total >= 8) types.push({ skill, type, ...value, share: value.correct / value.total });
  }
  types.sort((a, b) => a.share - b.share);
  if (types.length >= 2 && types[0].share < types.at(-1).share) {
    const weak = types[0];
    const strong = types.at(-1);
    lines.push([bold(index.questionTypes[weak.type] ?? weak.type), ` (${SKILL_NAMES[weak.skill]}) is your weakest question type at `, bold(percent(weak.share)),
      " correct; ", bold(index.questionTypes[strong.type] ?? strong.type), ` (${SKILL_NAMES[strong.skill]}) is your strongest at `, bold(percent(strong.share)), "."]);
  }
  const best = rising.find(row => row.delta > 0);
  if (best) lines.push(["Most improved: ", bold(best.label), ", up ", bold(`${best.delta} points`), ` (${best.before}% → ${best.after}%).`]);
  const parts = stats.sections.listening;
  if (parts[1]?.total >= 10 && parts[4]?.total >= 10) {
    const first = parts[1].correct / parts[1].total;
    const last = parts[4].correct / parts[4].total;
    if (first - last > 0.05) lines.push(["Listening accuracy drops from ", bold(percent(first)), " in Part 1 to ", bold(percent(last)), " in Part 4: practise the lecture-style final part."]);
  }
  const tagged = Object.entries(stats.tags).sort((a, b) => b[1] - a[1]);
  const tagTotal = tagged.reduce((sum, [, count]) => sum + count, 0);
  if (tagged.length && tagTotal >= 5) {
    const name = ERROR_TAGS.find(([id]) => id === tagged[0][0])?.[1] ?? tagged[0][0];
    lines.push([bold(name), " is the cause you tag most, ", bold(percent(tagged[0][1] / tagTotal)), " of the mistakes you tagged."]);
  }
  if (stats.unansweredRate !== null && stats.unansweredRate >= 0.02) {
    lines.push([bold(percent(stats.unansweredRate)), " of questions were left blank. A guess can only gain marks."]);
  }
  const span = range === "all" ? 30 : Math.min(30, Number(range));
  const recentDays = Object.keys(stats.days).filter(day => Date.now() - new Date(day).getTime() <= span * DAY).length;
  if (stats.attempts.length) lines.push(["You practised on ", bold(String(recentDays)), ` of the last ${span} days; your current streak is `, bold(`${stats.streak} day${stats.streak === 1 ? "" : "s"}`), "."]);
  const reading = stats.tests.filter(test => test.skill === "reading" && test.mode === "exam" && test.timeLimitSec && test.durationSec);
  if (reading.length >= 2) {
    const spare = reading.reduce((sum, test) => sum + (test.timeLimitSec - test.durationSec), 0) / reading.length;
    lines.push(["In Reading under exam conditions you finish with ", bold(minutes(Math.max(0, spare))), " to spare on average."]);
  }
  return lines.slice(0, 6);
}

function criteriaMeters(criteria, values) {
  const rows = criteria.map(criterion => ({ label: `${criterion.short} · ${criterion.name}`, value: values[criterion.id] }));
  return h("div", {},
    h("div", { class: "bars" }, rows.map(row => h("div", { class: "bar-row", title: `${row.label}: band ${Number.isFinite(row.value) ? row.value.toFixed(1) : "–"}` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "track" }, h("span", { class: "fill", style: { width: `${((row.value ?? 0) / 9) * 100}%` } })),
      h("span", { class: "value", text: Number.isFinite(row.value) ? `Band ${row.value.toFixed(1)}` : "–" })))),
    tableView(["Criterion", "Average band"], rows.map(row => [row.label, Number.isFinite(row.value) ? row.value.toFixed(1) : "–"])));
}

function recentTable(stats) {
  const recent = stats.attempts.slice(0, 6);
  if (!recent.length) return h("p", { class: "chart-empty", text: "Nothing yet. Your attempts appear here as soon as you submit a test." });
  return h("div", { class: "table-wrap" }, h("table", { class: "data" },
    h("thead", {}, h("tr", {}, ["Date", "Skill", "Test", "Score", "Band"].map((text, i) => h("th", { class: i > 2 ? "num" : null, text })))),
    h("tbody", {}, recent.map(attempt => {
      const day = attempt.finishedAt ?? attempt.date;
      const thisYear = new Date(day).getFullYear() === new Date().getFullYear();
      const row = h("tr", { class: "clickable", tabindex: "0" },
        h("td", { text: formatDate(day, thisYear) }),
        h("td", { class: "skill-name" }, h("span", { class: `skill-dot ${attempt.skill}` }), " ", SKILL_NAMES[attempt.skill] ?? "Journal"),
        h("td", { text: attempt.kind === "journal" ? (attempt.title || "Logged session") : `${attempt.bookTitle?.replace("Cambridge IELTS", "Cambridge")} ${attempt.testTitle}` }),
        h("td", { class: "num", text: attempt.score?.raw !== undefined && attempt.score?.raw !== null ? `${attempt.score.raw}/${attempt.score.max}` : "–" }),
        h("td", { class: "num", text: bandText(attemptBand(attempt)) }));
      const open = () => { location.hash = attempt.kind === "journal" ? "#/logbook" : `#/review/${encodeURIComponent(attempt.id)}`; };
      row.addEventListener("click", open);
      row.addEventListener("keydown", event => { if (event.key === "Enter") open(); });
      return row;
    }))));
}

// Progress through the Writing samples on the Study material page.
function writingBlock(index) {
  const totals = index.samples?.writing;
  if (!totals) return null;
  const progress = writingProgress();
  const row = (taskId, label, total) => {
    const { done, draft } = progress[taskId];
    return h("a", { class: "writing-row", href: `#/study${taskId === "task-2" ? "?task=task-2" : ""}` },
      h("span", {}, h("b", { text: label }), h("small", { text: `${done} of ${total} done${draft ? ` · ${draft} in progress` : ""}` })),
      h("span", { class: "writing-track", role: "meter", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(done), "aria-label": `${label} done` },
        h("span", { style: { width: `${(done / total) * 100}%` } })),
      icon("right"));
  };
  const last = progress.last;
  return section("Writing practice", "Single tasks from Study material", h("a", { class: "text-link", href: "#/study" }, "Open", icon("arrow-right")),
    h("a", { class: "dash-next", href: last ? `#/study/${last.taskId}/${last.id}` : "#/study" }, skillIcon("writing"),
      h("span", {}, h("strong", { text: last ? "Continue your draft" : "Practise one task" }),
        h("small", { text: last ? `${last.taskId === "task-1" ? "Task 1 report" : "Task 2 essay"} ${last.id}` : "Write against the clock, then compare with a sample" })),
      icon("arrow-right")),
    h("div", { class: "writing-rows" }, row("task-1", "Task 1 reports", totals.task1), row("task-2", "Task 2 essays", totals.task2)));
}

function overview(stats, items, index, settings, review) {
  const target = Number(settings.targetBand) || 7;
  const scored = SKILLS.filter(skill => stats.current[skill] !== null);
  const estimate = stats.overall ?? (scored.length ? Math.round((scored.reduce((sum, skill) => sum + stats.current[skill], 0) / scored.length) * 2) / 2 : null);
  const hero = h("section", { class: "dash-hero", "aria-label": "Band estimates" },
    h("div", { class: "hero-band" },
      h("h2", { text: stats.overall !== null ? "Overall estimate" : "Skill average" }),
      h("div", { class: "figure" }, bandText(estimate), h("small", { text: "/ 9" })),
      h("div", { class: "goal-meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": "9", "aria-valuenow": String(estimate ?? 0), "aria-label": `Target band ${bandText(target)}` },
        h("span", { style: { width: `${(estimate ?? 0) / 9 * 100}%` } }), h("i", { style: { left: `${target / 9 * 100}%` } })),
      h("p", { text: !scored.length ? "No scores yet" : scored.length < 4 ? `${scored.length} of 4 skills scored`
        : estimate >= target ? "On target" : `${(target - estimate).toFixed(1)} below target` })),
    SKILLS.map(skill => skillTile(skill, stats)));

  const questionCount = Object.values(stats.types).flatMap(Object.values).reduce((sum, item) => sum + item.total, 0);
  const kpis = h("div", { class: "kpis" },
    kpi("check", String(stats.tests.length), "Modules completed"),
    kpi("clock", minutes(stats.seconds), "Practice time"),
    kpi("fire", `${stats.streak} day${stats.streak === 1 ? "" : "s"}`, "Current streak"),
    kpi("target", questionCount.toLocaleString("en-GB"), stats.unansweredRate !== null ? `Questions · ${percent(stats.unansweredRate)} blank` : "Questions marked"));

  const reco = practiceBlock(stats, items, index, settings);
  const recent = section("Recent activity", null, h("a", { class: "text-link", href: "#/logbook" }, "Open logbook", icon("arrow-right")), recentTable(stats));
  // Two columns of about the same length: the fewer results there are to list, the more subjects to try.
  const stack = (...parts) => h("div", { class: "section-stack" }, parts);
  const subjects = subjectsBlock(items, Math.max(4, 9 - stats.attempts.length));
  return [hero, h("div", { class: "dash-strip" }, kpis, review),
    sectionRow([block("Band progress", "Each point shows a single attempt", bandTrend(stats.series, { target, width: 640 })), reco], "is-led"),
    sectionRow([stack(recent, subjects), stack(writingBlock(index), targetBlock(settings, stats))], "is-led"),
    h("p", { class: "dash-caption", text: "Band estimates use up to three recent scores per skill. Writing and Speaking scores come from your self-assessment." })];
}

function analysis(stats, index, settings, range, items) {
  const rows = [], charts = [], waiting = [];
  const parts = [
    ...Object.entries(stats.sections.listening).map(([part, value]) => ({ label: `Listening Part ${part}`, ...value })),
    ...Object.entries(stats.sections.reading).map(([part, value]) => ({ label: `Reading Passage ${part}`, ...value })),
  ];
  if (parts.length) {
    // Where marks slip: question types, weakest first, for one skill at a time.
    const typeRows = skill => Object.entries(stats.types[skill]).map(([type, value]) => ({ label: index.questionTypes[type] ?? type, ...value }))
      .sort((a, b) => a.correct / a.total - b.correct / b.total);
    const types = h("div", { class: "dash-types" });
    const firstSkill = Object.keys(stats.types.reading).length > Object.keys(stats.types.listening).length ? "reading" : "listening";
    const showTypes = skill => {
      const focus = practiceFocus(stats.tests, skill);
      const advice = focus ? focusDetail(focus, index, items) : null;
      advice?.prepend(h("p", { class: "eyebrow", text: "Focus on" }));
      advice?.classList.add("tinted");
      types.replaceChildren(...[accuracyBars(typeRows(skill), { emptyText: `No ${SKILL_NAMES[skill]} questions marked yet.` }), advice].filter(Boolean));
    };
    showTypes(firstSkill);
    rows.push(
      sectionRow([section("Where marks slip", "Accuracy by question type, weakest first. The line marks 60%.",
        chips([["listening", "Listening"], ["reading", "Reading"]], firstSkill, showTypes, "Skill"), types)]),
      sectionRow([block("Accuracy by part", "Later parts are usually harder",
        h("div", { class: "part-bars", style: { "--parts": parts.length } }, accuracyBars(parts)))]));
  } else {
    waiting.push(["Where marks slip", "Finish a Listening or Reading test to see which questions cost you marks."]);
  }

  // A chart with no results yet joins one short list, instead of leaving an empty space of its own.
  const chart = (title, subtitle, ready, draw, hint) => {
    if (ready) charts.push(block(title, subtitle, draw()));
    else waiting.push([title, hint]);
  };
  const rising = risingFalling(stats.tests, index);
  chart("Rising and falling", "Change in accuracy, earlier half of your tests against the recent half", rising.length,
    () => divergingBars(rising), "Sit a few more Listening or Reading tests to compare your earlier and recent results.");
  const causes = ERROR_TAGS.map(([id, label]) => ({ label, count: stats.tags[id] ?? 0 })).filter(row => row.count).sort((a, b) => b.count - a.count);
  chart("Why answers go wrong", "The causes you tagged on review screens", causes.length,
    () => countBars(causes, { unit: "mistakes" }), "Tag your wrong answers on the review screen to see patterns here.");
  for (const [skill, criteria] of [["writing", WRITING_CRITERIA], ["speaking", SPEAKING_CRITERIA]]) {
    chart(`${SKILL_NAMES[skill]} criteria`, "Average of your self-assessed bands", criteria.some(({ id }) => Number.isFinite(stats[skill][id])),
      () => criteriaMeters(criteria, stats[skill]), `Mark a ${SKILL_NAMES[skill]} attempt to see your profile.`);
  }

  // Pair the charts. An odd one out shares its row with the list; otherwise the list comes last.
  const later = waiting.length ? block("Still to come", "These fill in as you practise",
    h("ul", { class: "dash-later" }, waiting.map(([title, hint]) => h("li", {}, h("b", { text: title }), h("p", { text: hint }))))) : null;
  if (later && charts.length % 2) charts.push(later);
  for (let i = 0; i < charts.length; i += 2) rows.push(sectionRow(charts.slice(i, i + 2)));

  const insight = findings(stats, rising, index, range);
  const tips = recommendations(stats, index, settings);
  rows.push(sectionRow([
    insight.length ? block("Key findings", "", h("ul", { class: "findings" }, insight.map(parts => h("li", {}, ...parts)))) : null,
    tips.length ? block("What to practise next", "", h("ul", { class: "reco-list" }, tips.map(([, title, text]) =>
      h("li", {}, h("b", { text: title }), h("p", { text }))))) : null]));
  if (later && !charts.includes(later)) rows.push(sectionRow([later]));
  return [h("div", { class: "sections dash-cards" }, rows)];
}

function activity(stats) {
  const attempts = stats.attempts;
  const weekList = weeks(attempts);
  const mixBuckets = weekList.map(week => ({ label: week.label, values: {} }));
  const minuteBuckets = weekList.map(week => ({ label: week.label, value: 0 }));
  for (const attempt of attempts) {
    const key = localDay(weekStart(when(attempt)));
    const position = weekList.findIndex(week => week.key === key);
    if (position < 0) continue;
    if (attempt.skill) mixBuckets[position].values[attempt.skill] = (mixBuckets[position].values[attempt.skill] ?? 0) + 1;
    minuteBuckets[position].value += Math.round((attempt.durationSec ?? (attempt.minutes ? attempt.minutes * 60 : 0)) / 60);
  }
  minuteBuckets.forEach((bucket, position) => {
    const window = minuteBuckets.slice(Math.max(0, position - 3), position + 1);
    bucket.line = window.reduce((sum, item) => sum + item.value, 0) / window.length;
  });
  const mixBody = h("div");
  const showMix = mode => mixBody.replaceChildren(stackedColumns(mixBuckets, SKILLS, { mode, unit: "attempts", width: 440 }));
  showMix("count");
  const mix = section("Practice mix", "Attempts per week by skill", chips([["count", "Count"], ["share", "Share"]], "count", showMix, "Show as"), mixBody);
  const time = block("Practice time", "Minutes per week, with the four-week average",
    columns(minuteBuckets, { format: value => `${Math.round(value)}`, valueLabel: "Minutes", lineLabel: "4-week average", ariaLabel: "Practice minutes per week", width: 440 }));

  return [sectionRow([mix, time]), sectionRow([
    block("Practice activity", "Minutes per day over the last 18 weeks within your selected range", activityHeatmap(stats.days)),
    block("Recent activity", "", recentTable(stats))], "is-calendar")];
}

/** What the target takes in each paper: 40 marks for Listening and Reading, nine bands for the other two. */
function targetBlock(settings, stats) {
  const target = Number(settings.targetBand) || 7;
  return section(`What band ${bandText(target)} takes`, null, h("a", { class: "text-link", href: "#/settings", text: "Change target" }),
    h("ul", { class: "short-list start-target" }, SKILLS.map(skill => {
      const marked = skill === "listening" || skill === "reading";
      const need = marked ? marksFor(skill, target) : target;
      const now = stats.current[skill];
      return h("li", { style: { "--skill": `var(--series-${skill})` } },
        h("span", {}, SKILL_NAMES[skill], now === null ? null : h("small", { text: `now ${bandText(now)}` })),
        h("span", { class: "marks", style: { "--of": marked ? 40 : 9, "--need": need } }),
        h("b", { text: marked ? `${need} of 40` : `Band ${bandText(target)}` }));
    })));
}

/** Subjects from Originals that haven't been tried, Reading and Listening by turns: other ones each day. */
function subjectsBlock(items, most = 4) {
  const fresh = items.filter(item => item.test.topics && !item.mine.length);
  if (fresh.length < 4) return null;
  const count = Math.min(most, fresh.length);
  const day = Math.floor(Date.now() / DAY - new Date().getTimezoneOffset() / 1440);
  const picks = Array.from({ length: count }, (_, i) => {
    const skill = i % 2 ? "listening" : "reading", item = fresh[(day * count + i) % fresh.length];
    const subjects = item.test.topics[skill] ?? [];
    // The last Listening part is a lecture, the closest to a Reading subject.
    return { item, skill, subject: skill === "listening" ? subjects.at(-1) : subjects[day % subjects.length] };
  }).filter(pick => pick.subject);
  return section("Topics to try today", null, h("a", { class: "text-link", href: "#/practice?book=originals", text: "All Originals" }),
    h("ul", { class: "short-list" }, picks.map(({ item, skill, subject }) => h("li", { style: { "--skill": `var(--series-${skill})` } },
      icon(skill), h("a", { href: `#/exam/${item.book.id}/${item.test.id}/${skill}` }, subject), h("small", { text: item.test.title })))));
}

/** Everything there is to practise, and how much of it is done. */
function libraryBlock(items, index) {
  const progress = writingProgress(), samples = index.samples?.writing;
  const tests = own => items.filter(item => (item.book.id === "originals") === own);
  const rows = [["Cambridge IELTS", tests(false), "#/practice?book=all"], ["Logbook Originals", tests(true), "#/practice?book=originals"]]
    .map(([name, list, href]) => [name, list.filter(item => item.mine.length).length, list.length, "tests", href]);
  if (samples) rows.push(["Task 1 reports", progress["task-1"].done, samples.task1, "tasks", "#/study"],
    ["Task 2 essays", progress["task-2"].done, samples.task2, "tasks", "#/study?task=task-2"]);
  return section("Your library", null, h("a", { class: "text-link", href: "#/practice?book=all", text: "All tests" }),
    h("ul", { class: "short-list" }, rows.filter(([, , total]) => total).map(([name, done, total, unit, href]) => h("li", {},
      h("a", { href, text: name }), done ? h("span", { class: "writing-track" }, h("span", { style: { width: `${done / total * 100}%` } })) : null,
      h("b", { text: done ? `${done} of ${total}` : `${total} ${unit}` }))),
      !samples && canAddFolder() ? h("li", {}, h("a", { href: "#/connect", text: "Open your library folder" })) : null));
}

/** The bookshelf, the tests of the open book, and the way into the one you choose. onChoose hears of each choice. */
function startPanel(items, resume, onChoose) {
  const books = inShelfOrder(items);
  const first = testToOffer(items, resume);
  const kind = h("p", { class: "start-kind" }), title = h("h2");
  const tests = h("div", { class: "start-tests", role: "group", "aria-label": "Test" });
  const actions = h("div", { class: "btn-row" });
  const shelf = bookShelf(books, items, first.book.id, id => chooseBook(id));

  function chooseTest(item, remember = true) {
    const { test, resumeHref, start, href, ready, available } = item;
    if (remember) rememberTest(item);
    prepareTest(item.book.id, test.id);
    for (const button of tests.children) {
      if (button.setChoice) button.setChoice(test.id);
      else if (button.value) button.setAttribute("aria-pressed", String(button.value === test.id));
    }
    // A paper you left unfinished in this test comes before a new mock.
    const left = pendingPractice([item]);
    const details = h("a", { href, class: "start-details" }, "Test details", icon("right"));
    kind.textContent = left ? "Pick up where you left off" : "Full mock test";
    actions.replaceChildren(...left && !left.mock
      ? [h("a", { class: "btn start-cta", href: left.href }, `Resume ${SKILL_NAMES[left.skill]}`, icon("arrow-right")),
        h("div", { class: "start-about" }, h("span", { text: available.find(mod => mod.skill === left.skill).progress }), details)]
      : resumeHref || (ready && start) ? mockActions(item, details)
        : [h("a", { class: "btn start-cta", href }, "View test details", icon("arrow-right"))]);
    onChoose?.(item);
  }
  function chooseBook(id, selected) {
    const choices = items.filter(item => item.book.id === id);
    title.textContent = choices[0].book.title;
    if (choices.length > 4) {
      const started = new Set(choices.filter(i => i.started).map(i => i.test.id));
      const control = picker("Test", choices.map(i => [i.test.id, i.test.title]), selected?.test.id,
        value => chooseTest(choices.find(i => i.test.id === value)), { started });
      const fresh = choices.filter(i => !started.has(i.test.id));
      tests.replaceChildren(control);
      if (fresh.length > 1) tests.append(h("button", { type: "button", text: "Pick an untried test", onclick: () => {
        const pool = fresh.filter(i => i.test.id !== control.value);
        chooseTest(pool[Math.floor(Math.random() * pool.length)]);
      } }));
    } else tests.replaceChildren(...choices.map(item => h("button", {
      type: "button", value: item.test.id, text: item.test.title, onclick: () => chooseTest(item),
    })));
    chooseTest(selected ?? testToOffer(choices, pendingPractice(choices)), !selected);
  }
  chooseBook(first.book.id, first);
  return h("section", { class: "start-mock signature shelf-panel", "aria-label": "Bookshelf" },
    h("div", { class: "start-choice" }, kind, title, tests, actions), shelf);
}

/** Before the first result: what is in the test you choose on the shelf, what your target takes and what there is to practise. */
function firstSteps(items, index, settings, resume) {
  const papers = h("div", { class: "start-papers" });
  const selection = h("span", { role: "status" });
  const panel = startPanel(items, resume, item => {
    selection.replaceChildren(`Inside ${item.test.title}`, h("span", { class: "visually-hidden", text: `, ${item.book.title}` }));
    papers.replaceChildren(...item.available.map(mod => paperColumn(item, mod, index)));
  });
  const unfinished = items.filter(item => item.unfinished).length;
  return [panel, h("section", { class: "start-inside" },
    h("header", {}, h("h2", {}, selection), h("p", { text: "Take the papers in this order as a mock, or one at a time." }),
      h("a", { class: "text-link", href: unfinished > 1 ? "#/practice?status=active" : "#/practice?book=all" },
        unfinished > 1 ? `${unfinished} unfinished tests` : "All tests", icon("arrow-right"))),
    papers),
  h("div", { class: "short-lists" }, targetBlock(settings, analyse([])), subjectsBlock(items), libraryBlock(items, index))];
}

export async function renderDashboard() {
  const [all, index] = await Promise.all([listAttempts(), loadIndex()]);
  const settings = getSettings();
  const items = testItems(index, all);
  const resume = pendingPractice(items);
  const page = (...parts) => h("div", { class: "dashboard" }, dashboardHead(settings), ...parts);
  if (items.length && !all.length) return page(...firstSteps(items, index, settings, resume));
  let range = "all";
  try { range = sessionStorage.getItem(RANGE_KEY) || "all"; } catch { /* storage blocked */ }
  if (!RANGES.some(([value]) => value === range)) range = "all";
  const selector = picker("Time range", RANGES, range, value => {
    range = value;
    try { sessionStorage.setItem(RANGE_KEY, range); } catch { /* storage blocked */ }
    draw();
  });
  const tabs = ["Overview", "Analysis", "Activity"];
  let tab = tabs[0];
  const body = h("div", { class: "sections dash-body" });
  const menu = h("div", { class: "tabs", role: "group", "aria-label": "Dashboard views" },
    tabs.map(text => h("button", { type: "button", text, onclick: () => { tab = text; draw(); } })));
  function draw() {
    for (const button of menu.children) button.setAttribute("aria-pressed", String(button.textContent === tab));
    const stats = analyse(inRange(all, range));
    if (!stats.attempts.length) {
      body.replaceChildren(block("No practice in this period", "Choose a longer time range or start a new test."));
      return;
    }
    body.replaceChildren(...tab === "Overview" ? overview(stats, items, index, settings, retryCard(all, index))
      : tab === "Analysis" ? analysis(stats, index, settings, range, items) : activity(stats));
  }
  draw();
  return page(items.length ? startPanel(items, resume) : null, h("div", { class: "tab-bar" }, menu, selector), body);
}
