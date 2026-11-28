// Dashboard: where you stand, how you're trending, and what to practise next.
import { h, icon, bandText, minutes, formatDate, percent, SKILLS, SKILL_NAMES } from "../util.js";
import { listAttempts, loadIndex, getSettings } from "../api.js";
import { analyse, attemptBand, ERROR_TAGS, WRITING_CRITERIA, SPEAKING_CRITERIA } from "../marking.js";
import { bandTrend, sparkline, accuracyBars, activityHeatmap } from "../charts.js";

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

function tile(label, value, note, iconName) {
  return h("div", { class: "tile" },
    h("span", { class: "tile-label" }, iconName ? icon(iconName) : null, label),
    h("span", { class: "tile-value", text: value }),
    note ? h("span", { class: "tile-note", text: note }) : null);
}

function skillCard(skill, stats) {
  const list = stats.series[skill];
  const current = stats.current[skill];
  const best = list.length ? Math.max(...list.map(point => point.band)) : null;
  const previous = list.length > 1 ? list.at(-2).band : null;
  const last = list.at(-1)?.band ?? null;
  const delta = previous !== null && last !== null ? last - previous : null;
  return h("a", { class: "skill-card", href: `#/practice?skill=${skill}`, style: { textDecoration: "none", color: "inherit" } },
    h("header", {}, h("span", { class: `skill-dot ${skill}` }), SKILL_NAMES[skill]),
    h("div", { style: { display: "flex", alignItems: "end", justifyContent: "space-between", gap: "8px" } },
      h("span", { class: "value", text: bandText(current) }),
      sparkline(list.slice(-12).map(point => point.band), skill)),
    h("div", { class: "meta" },
      h("span", { text: list.length ? `${list.length} scored · best ${bandText(best)}` : "Not attempted yet" }),
      delta !== null && delta !== 0 ? h("span", { class: delta > 0 ? "delta-up" : "delta-down", text: `${delta > 0 ? "+" : ""}${delta.toFixed(1)} last` }) : null));
}

function recommendations(stats, index, settings) {
  const items = [];
  const target = Number(settings.targetBand) || 7;
  const scored = SKILLS.filter(skill => stats.current[skill] !== null);
  if (!stats.attempts.length) {
    items.push(["target", "Take your first test", "Start with a complete Listening or Reading test. Your band, weak question types and progress will appear here."]);
  }
  if (scored.length) {
    const weakest = scored.reduce((a, b) => (stats.current[a] <= stats.current[b] ? a : b));
    if (stats.current[weakest] < target) {
      items.push(["target", `Focus on ${SKILL_NAMES[weakest]}`, `Your recent ${SKILL_NAMES[weakest]} average is band ${bandText(stats.current[weakest])}, ${(target - stats.current[weakest]).toFixed(1)} below your target of ${bandText(target)}.`]);
    }
  }
  const missing = SKILLS.filter(skill => stats.current[skill] === null);
  if (stats.attempts.length && missing.length) {
    items.push(["info", `Add ${missing.map(skill => SKILL_NAMES[skill]).join(" and ")}`, "Your overall band needs a score in all four skills. Mark Writing and Speaking yourself after each attempt."]);
  }
  const weakTypes = [];
  for (const skill of ["listening", "reading"]) {
    for (const [type, value] of Object.entries(stats.types[skill])) {
      if (value.total >= 5 && value.correct / value.total < 0.65) weakTypes.push({ skill, type, ...value, share: value.correct / value.total });
    }
  }
  weakTypes.sort((a, b) => a.share - b.share);
  for (const item of weakTypes.slice(0, 3)) {
    const label = index.questionTypes[item.type] ?? item.type;
    items.push(["alert", `${SKILL_NAMES[item.skill]}: ${label}`, `${percent(item.share)} correct (${item.correct}/${item.total}). ${TYPE_TIPS[item.type] ?? ""}`]);
  }
  const topTag = Object.entries(stats.tags).sort((a, b) => b[1] - a[1])[0];
  if (topTag && topTag[1] >= 3) {
    const name = ERROR_TAGS.find(([id]) => id === topTag[0])?.[1] ?? topTag[0];
    items.push(["info", `Most common cause: ${name.toLowerCase()}`, `You tagged ${topTag[1]} wrong answers this way. Review them in the logbook before your next test.`]);
  }
  if (stats.unansweredRate !== null && stats.unansweredRate > 0.04) {
    items.push(["hourglass", "Never leave a blank", `${percent(stats.unansweredRate)} of questions were left empty. There's no penalty for a wrong answer, so always make a guess.`]);
  }
  const shortEssays = stats.tests.filter(test => test.skill === "writing").flatMap(test => test.writing?.tasks ?? []).filter(task => task.words && task.words < task.minWords);
  if (shortEssays.length) {
    items.push(["writing", "Write to the word count", `${shortEssays.length} writing ${shortEssays.length === 1 ? "task was" : "tasks were"} under the minimum length. Short answers lose marks for task achievement.`]);
  }
  return items.slice(0, 5);
}

function nextTest(stats, index) {
  const done = new Set(stats.tests.map(attempt => `${attempt.book}/${attempt.test}/${attempt.skill}`));
  const order = SKILLS.filter(skill => skill === "listening" || skill === "reading")
    .sort((a, b) => (stats.current[a] ?? 0) - (stats.current[b] ?? 0));
  for (const skill of order) {
    for (const book of [...index.books].reverse()) {
      for (const test of book.tests) {
        const info = test[skill];
        if (!info || done.has(`${book.id}/${test.id}/${skill}`)) continue;
        if (info.keyed < info.questions) continue;
        if (skill === "listening" && !info.audio) continue;
        return { book, test, skill };
      }
    }
  }
  return null;
}

function criteriaCard(title, criteria, values) {
  const rows = criteria.map(criterion => ({ label: `${criterion.short} · ${criterion.name}`, value: values[criterion.id] }));
  const anyValue = rows.some(row => row.value !== null && row.value !== undefined);
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: title }), h("p", { text: "Average of your self-assessed bands" })),
    anyValue
      ? h("div", { class: "bars" }, rows.map(row => h("div", { class: "bar-row" },
        h("span", { class: "name", text: row.label }),
        h("span", { class: "track" }, h("span", { class: "fill", style: { width: `${((row.value ?? 0) / 9) * 100}%` } })),
        h("span", { class: "value", text: row.value === null || row.value === undefined ? "–" : `Band ${row.value.toFixed(1)}` }))))
      : h("p", { class: "chart-empty", text: "Mark a practice attempt against the four criteria to see your profile." }));
}

export async function renderDashboard() {
  const [attempts, index] = await Promise.all([listAttempts(), loadIndex()]);
  const settings = getSettings();
  const stats = analyse(attempts);
  const target = Number(settings.targetBand) || 7;
  const scored = SKILLS.filter(skill => stats.current[skill] !== null);
  const estimate = stats.overall ?? (scored.length ? Math.round((scored.reduce((sum, skill) => sum + stats.current[skill], 0) / scored.length) * 2) / 2 : null);
  const name = settings.candidateName ? `, ${settings.candidateName.split(" ")[0]}` : "";

  const hero = h("section", { class: "hero" },
    h("div", { class: "hero-band" },
      h("div", {}, h("div", { class: "label", text: stats.overall !== null ? "Estimated overall band" : scored.length ? `Average of ${scored.length} skill${scored.length === 1 ? "" : "s"} so far` : "Estimated overall band" }),
        h("div", { class: "figure" }, bandText(estimate), h("small", { text: `target ${bandText(target)}` }))),
      h("div", {}, h("div", { class: "goal-meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": "9", "aria-valuenow": String(estimate ?? 0), "aria-label": "Progress towards target band" },
        h("span", { style: { width: `${Math.min(100, ((estimate ?? 0) / target) * 100)}%` } })),
        h("p", { class: "sub", text: estimate === null ? "Finish a test to get your first estimate." : estimate >= target ? "You're at or above your target. Keep it steady under exam conditions." : `${(target - estimate).toFixed(1)} bands to go. Based on your last three scores in each skill.` }))),
    h("div", { class: "tiles" },
      tile("Tests completed", String(stats.tests.length), `${attempts.length - stats.tests.length} logbook entries`, "check"),
      tile("Practice time", minutes(stats.seconds), "Across all attempts", "clock"),
      tile("Day streak", String(stats.streak), stats.streak ? "Keep it going today" : "Practise today to start one", "fire"),
      tile("Questions marked", String(Object.values(stats.types).flatMap(Object.values).reduce((sum, item) => sum + item.total, 0)),
        stats.unansweredRate !== null ? `${percent(stats.unansweredRate)} left blank` : "Listening and Reading", "target")));

  const suggestion = nextTest(stats, index);
  const recos = recommendations(stats, index, settings);
  const recoCard = h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: "What to practise next" })),
    h("ul", { class: "reco-list" }, recos.map(([iconName, title, text]) => h("li", {}, icon(iconName), h("div", {}, h("b", { text: title }), h("p", { text }))))),
    suggestion ? h("div", { class: "btn-row", style: { marginTop: "14px" } },
      h("a", { class: "btn btn-accent btn-wrap", href: `#/exam/${suggestion.book.id}/${suggestion.test.id}/${suggestion.skill}` }, icon(suggestion.skill), `${SKILL_NAMES[suggestion.skill]}: ${suggestion.book.title}, ${suggestion.test.title}`),
      h("a", { class: "btn btn-secondary", href: "#/practice", text: "Choose another test" })) : null);

  const typeRows = skill => Object.entries(stats.types[skill])
    .map(([type, value]) => ({ label: index.questionTypes[type] ?? type, ...value }))
    .sort((a, b) => a.correct / a.total - b.correct / b.total);
  const typeSwitch = h("div", { class: "chips", role: "group", "aria-label": "Skill" });
  const typeBody = h("div");
  const showTypes = skill => {
    typeSwitch.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.skill === skill)));
    typeBody.replaceChildren(accuracyBars(typeRows(skill), { emptyText: `No ${SKILL_NAMES[skill]} questions marked yet.` }));
  };
  for (const skill of ["listening", "reading"]) {
    const button = h("button", { type: "button", text: SKILL_NAMES[skill], dataset: { skill } });
    button.addEventListener("click", () => showTypes(skill));
    typeSwitch.append(button);
  }
  showTypes(stats.types.reading && Object.keys(stats.types.reading).length > Object.keys(stats.types.listening).length ? "reading" : "listening");

  const sectionRows = [
    ...Object.entries(stats.sections.listening).map(([part, value]) => ({ label: `Listening Part ${part}`, ...value })),
    ...Object.entries(stats.sections.reading).map(([part, value]) => ({ label: `Reading Passage ${part}`, ...value })),
  ];
  const tagRows = ERROR_TAGS.map(([id, label]) => ({ label, count: stats.tags[id] ?? 0 })).filter(row => row.count);
  const tagTotal = tagRows.reduce((sum, row) => sum + row.count, 0);

  const recent = stats.attempts.slice(0, 6);
  const recentCard = h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: "Recent activity" }), h("a", { href: "#/logbook", text: "Open the logbook" })),
    recent.length ? h("div", { class: "table-wrap" }, h("table", { class: "data" },
      h("thead", {}, h("tr", {}, ["Date", "Skill", "Test", "Score", "Band"].map(text => h("th", { text })))),
      h("tbody", {}, recent.map(attempt => {
        const row = h("tr", { class: "clickable", tabindex: "0" },
          h("td", { text: formatDate(attempt.finishedAt ?? attempt.date) }),
          h("td", {}, h("span", { class: `skill-dot ${attempt.skill}` }), " ", SKILL_NAMES[attempt.skill] ?? "Journal"),
          h("td", { text: attempt.kind === "journal" ? (attempt.title || "Logged session") : `${attempt.bookTitle?.replace("Cambridge IELTS", "Cambridge")} ${attempt.testTitle}` }),
          h("td", { class: "num", text: attempt.score?.raw !== undefined && attempt.score?.raw !== null ? `${attempt.score.raw}/${attempt.score.max}` : "–" }),
          h("td", { class: "num", text: bandText(attemptBand(attempt)) }));
        const open = () => { location.hash = attempt.kind === "journal" ? "#/logbook" : `#/review/${encodeURIComponent(attempt.id)}`; };
        row.addEventListener("click", open);
        row.addEventListener("keydown", event => { if (event.key === "Enter") open(); });
        return row;
      })))) : h("p", { class: "chart-empty", text: "Nothing yet. Your attempts appear here as soon as you submit a test." }));

  return h("div", {},
    h("div", { class: "page-head" },
      h("div", {}, h("p", { class: "eyebrow", text: "Dashboard" }), h("h1", { text: `Your IELTS progress${name}` }),
        h("p", { text: "Every test you submit is marked, logged and analysed here. Writing and Speaking use your own marks against the official criteria." })),
      h("div", { class: "btn-row" }, h("a", { class: "btn btn-primary", href: "#/practice" }, icon("practice"), "Practice tests"))),
    hero,
    h("div", { class: "skill-cards" }, SKILLS.map(skill => skillCard(skill, stats))),
    h("div", { class: "grid grid-3", style: { alignItems: "start" } },
      h("section", { class: "card span-2" },
        h("div", { class: "card-head" }, h("h2", { text: "Band score trend" }), h("p", { text: "Each point is one scored attempt" })),
        bandTrend(stats.series, { target })),
      recoCard),
    h("div", { class: "grid grid-2", style: { marginTop: "18px" } },
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h2", { text: "Accuracy by question type" }), typeSwitch),
        h("p", { class: "tile-note", style: { margin: "-6px 0 12px" }, text: "Weakest first. Types below 60% (with at least three questions) are shaded darker." }),
        typeBody),
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h2", { text: "Accuracy by part" }), h("p", { text: "Later parts are usually harder" })),
        accuracyBars(sectionRows.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), { weakBelow: 0.6 }),
        h("h3", { style: { marginTop: "20px" }, text: "Why answers went wrong" }),
        tagRows.length
          ? h("div", { class: "bars" }, tagRows.sort((a, b) => b.count - a.count).map(row => h("div", { class: "bar-row" },
            h("span", { class: "name", text: row.label }),
            h("span", { class: "track" }, h("span", { class: "fill", style: { width: `${(row.count / tagTotal) * 100}%` } })),
            h("span", { class: "value", text: `${row.count} · ${percent(row.count / tagTotal)}` }))))
          : h("p", { class: "tile-note", text: "Tag your wrong answers on the review screen to see patterns here." }))),
    h("div", { class: "grid grid-2", style: { marginTop: "18px" } },
      criteriaCard("Writing criteria", WRITING_CRITERIA, stats.writing),
      criteriaCard("Speaking criteria", SPEAKING_CRITERIA, stats.speaking)),
    h("div", { class: "grid grid-2", style: { marginTop: "18px" } },
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h2", { text: "Practice activity" }), h("p", { text: "Minutes per day, last 18 weeks" })),
        activityHeatmap(stats.days)),
      recentCard));
}
