// The logbook: every attempt and logged session, plus a notebook of mistakes.
import { h, icon, section, pageHead, blank, bandText, minutes, formatDate, formatTime, localDay, download, toast, confirmDialog, SKILLS, SKILL_NAMES } from "../util.js";
import { listAttempts, saveAttempt, deleteAttempt, loadIndex, getSettings, saveWarning, TRASH_NOTE, BROWSER_PROGRESS } from "../api.js";
import { attemptBand, ERROR_TAGS } from "../marking.js";
import { testItems, testToOffer, pendingPractice, mockActions, paperTime, questionTypes } from "./library.js";
import { retryCard } from "./retry.js";
import { bandScale } from "./settings.js";

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCsv(attempts) {
  const header = ["date", "kind", "skill", "book", "test", "mode", "raw", "max", "band", "minutes", "title", "reflection", "next_step"];
  const rows = attempts.map(attempt => [
    localDay(attempt.finishedAt ?? attempt.date), attempt.kind, attempt.skill, attempt.book ?? "", attempt.test ?? "", attempt.mode ?? "",
    attempt.score?.raw ?? "", attempt.score?.max ?? "", attemptBand(attempt) ?? "",
    attempt.durationSec ? Math.round(attempt.durationSec / 60) : attempt.minutes ?? "", attempt.title ?? "", attempt.reflection ?? "", attempt.nextStep ?? "",
  ].map(csvCell).join(","));
  download(`ielts-logbook-${localDay(new Date())}.csv`, [header.join(","), ...rows].join("\n"), "text/csv");
}

/** Log a session, or change one that has an id. An entry without one only fills the form in. */
function journalDialog(entry, onSaved) {
  const today = localDay(new Date());
  const form = h("form", { method: "dialog", class: "dialog-body" });
  const date = h("input", { type: "date", name: "date", required: true, value: entry?.date ?? today, max: today });
  const skill = h("select", { name: "skill", required: true }, SKILLS.map(value => h("option", { value, text: SKILL_NAMES[value] })));
  skill.value = entry?.skill ?? "reading";
  const band = h("input", { type: "number", name: "band", min: "0", max: "9", step: "0.5", inputmode: "decimal", value: entry?.band ?? "" });
  const time = h("input", { type: "number", name: "minutes", min: "0", max: "600", step: "5", value: entry?.minutes ?? "" });
  const title = h("input", { type: "text", name: "title", maxlength: "160", value: entry?.title ?? "", placeholder: "e.g. Vocabulary for environment topics" });
  const reflection = h("textarea", { name: "reflection", rows: "3", maxlength: "3000" });
  reflection.value = entry?.reflection ?? "";
  const nextStep = h("textarea", { name: "nextStep", rows: "2", maxlength: "3000" });
  nextStep.value = entry?.nextStep ?? "";
  const status = h("p", { class: "tile-note", role: "alert" });
  const cancel = h("button", { class: "btn btn-secondary", type: "button", text: "Cancel" });
  const save = h("button", { class: "btn btn-primary", type: "submit", text: "Save" });
  form.append(
    h("h2", { text: entry?.id ? "Edit logged session" : "Log a practice session" }),
    h("p", { text: "For practice done outside the app: a teacher's mock, a speaking class, vocabulary work." }),
    h("div", { class: "grid grid-3" }, h("label", { class: "field" }, "Date", date), h("label", { class: "field" }, "Skill", skill),
      h("label", { class: "field" }, h("span", {}, "Band ", h("small", { text: "(optional)" })), band)),
    h("div", { class: "grid grid-2" }, h("label", { class: "field" }, "What did you practise?", title), h("label", { class: "field" }, h("span", {}, "Minutes ", h("small", { text: "(optional)" })), time)),
    h("label", { class: "field" }, "What went well or badly?", reflection),
    h("label", { class: "field" }, "What will you practise next?", nextStep),
    status, h("div", { class: "dialog-actions" }, cancel, save));
  const dialog = h("dialog", { class: "dialog", style: { maxWidth: "640px" } }, form);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const bandValue = band.value === "" ? null : Number(band.value);
    if (bandValue !== null && (bandValue < 0 || bandValue > 9 || !Number.isInteger(bandValue * 2))) {
      status.textContent = "Bands go from 0 to 9 in steps of 0.5.";
      return;
    }
    const record = {
      ...(entry ?? {}), kind: "journal", skill: skill.value, date: date.value, finishedAt: `${date.value}T12:00:00.000Z`,
      band: bandValue, minutes: time.value === "" ? null : Number(time.value), title: title.value.trim(),
      reflection: reflection.value.trim(), nextStep: nextStep.value.trim(),
    };
    save.disabled = true;
    const result = await saveAttempt(record);
    const warning = saveWarning(result);
    toast(warning ?? "Session logged.", warning ? "bad" : "good");
    dialog.close();
    onSaved();
  });
  document.body.append(dialog);
  dialog.showModal();
  title.focus();
}

const lengthOf = attempt => attempt.durationSec ?? (attempt.minutes ?? 0) * 60;
const countOf = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A line of the ledger. Its title opens the entry, and the whole line is that link, apart from the delete button. */
function entryRow(attempt, refresh) {
  const isTest = attempt.kind === "test";
  const band = attemptBand(attempt);
  const when = attempt.finishedAt ?? attempt.date;
  const skill = SKILL_NAMES[attempt.skill] ?? "Practice";
  const title = isTest ? `${attempt.bookTitle} · ${attempt.testTitle}` : attempt.title || "Logged session";
  const unmarked = isTest && band === null && (attempt.skill === "writing" || attempt.skill === "speaking");
  const about = `${title}, ${skill}, ${formatDate(when, true)}`;
  const open = isTest ? h("a", { class: "entry-open", href: `#/review/${encodeURIComponent(attempt.id)}`, "aria-label": `${unmarked ? "Mark" : "Review"} ${about}`, text: title })
    : h("button", { class: "entry-open", type: "button", "aria-label": `Edit ${about}`, text: title, onclick: () => journalDialog(attempt, refresh) });
  const remove = h("button", { class: "entry-remove", type: "button", "aria-label": `Delete ${about}`, title: "Delete" }, icon("trash"));
  remove.addEventListener("click", async () => {
    const ok = await confirmDialog({ title: "Delete this entry?", body: TRASH_NOTE, confirm: "Delete", danger: true });
    if (!ok) return;
    await deleteAttempt(attempt.id);
    toast("Entry deleted.");
    refresh();
  });
  const notes = [attempt.reflection, attempt.nextStep ? `Next: ${attempt.nextStep}` : ""].filter(Boolean).join(" · ");
  const { raw, max } = attempt.score ?? {};
  return h("li", { class: "entry", style: { "--skill": attempt.skill ? `var(--series-${attempt.skill})` : "var(--brand)" } },
    h("span", { class: "entry-date" }, h("b", { text: formatDate(when, true) }), isTest ? h("span", { text: formatTime(when) }) : null),
    h("span", { class: "entry-skill" }, icon(attempt.skill ?? "logbook"), h("span", { text: skill })),
    h("div", { class: "entry-name" }, open, notes ? h("p", { text: notes }) : null),
    h("span", { class: "entry-kind", text: !isTest ? "Logged session" : attempt.mock ? "Mock test" : attempt.mode === "practice" ? "Practice mode" : "Exam conditions" }),
    h("span", { class: "entry-time", text: lengthOf(attempt) ? minutes(lengthOf(attempt)) : "" }),
    h("span", { class: "entry-correct" }, isTest && Number.isFinite(raw) ? [h("b", { text: String(raw) }), ` of ${max}`] : null),
    h("span", { class: "entry-band" }, unmarked ? h("span", { class: "entry-mark" }, icon("edit"), "Mark it")
      : band === null ? null : [h("i", { class: "marks", style: { "--of": 9, "--need": band } }), h("b", {}, h("span", { class: "visually-hidden", text: "Band " }), bandText(band))]),
    h("span", { class: "entry-actions" }, remove, icon("right")));
}

/** The entries of a month. Its heading also names the columns, and stays in sight while you scroll through the month. */
function monthBlock(month, list, refresh) {
  const time = timeOf(list);
  return h("section", {}, h("header", { class: "entry" }, h("h2", { text: month }),
    h("span", { class: "entry-total", text: [countOf(list.length, "entry", "entries"), time ? minutes(time) : ""].filter(Boolean).join(" · ") }),
    [["kind", "Conditions"], ["time", "Time"], ["correct", "Correct"], ["band", "Band"]].map(([name, text]) => h("span", { class: `entry-${name}`, "aria-hidden": "true", text }))),
  h("ul", { class: "entries" }, list.map(attempt => entryRow(attempt, refresh))));
}

const timeOf = list => list.reduce((sum, attempt) => sum + lengthOf(attempt), 0);

/** What the entries add up to, how their time is shared between the skills, and the entries themselves, month by month.
 * Choose a skill beside its time to see only its entries, and again to see them all. */
function sessionsView(attempts, state, refresh) {
  const spent = SKILLS.map(skill => [skill, timeOf(attempts.filter(attempt => attempt.skill === skill))]).filter(([, seconds]) => seconds);
  if (!spent.some(([skill]) => skill === state.skill)) state.skill = null;
  const figures = h("dl"), ledger = h("div", { class: "ledger" });
  const figure = (value, label) => h("div", {}, h("dt", { text: label }), h("dd", { text: value }));
  const share = ([skill, seconds]) => {
    const text = [icon(skill), SKILL_NAMES[skill], h("b", { text: minutes(seconds) })];
    return h("li", { style: { "--skill": `var(--series-${skill})` } }, spent.length < 2 ? h("span", {}, text)
      : h("button", { type: "button", value: skill, onclick: () => { state.skill = state.skill === skill ? null : skill; show(); } }, text));
  };
  const time = h("div", { class: "log-time" },
    h("div", { "aria-hidden": "true" }, spent.map(([skill, seconds]) => h("i", { dataset: { skill }, style: { flexGrow: seconds, "--skill": `var(--series-${skill})` } }))),
    h("ul", {}, spent.map(share)));

  function show() {
    const rows = attempts.filter(attempt => !state.skill || attempt.skill === state.skill);
    const tests = rows.filter(attempt => attempt.kind === "test"), mocks = tests.filter(test => test.mock).length;
    const [last] = rows, total = timeOf(rows);
    for (const part of time.querySelectorAll("i")) part.classList.toggle("is-off", Boolean(state.skill) && part.dataset.skill !== state.skill);
    for (const button of time.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.value === state.skill));
      button.title = button.value === state.skill ? "Show every skill" : `Show only ${SKILL_NAMES[button.value]}`;
    }
    figures.replaceChildren(figure(String(rows.length), rows.length === 1 ? "Entry" : "Entries"),
      figure(String(tests.length), `${tests.length === 1 ? "Paper" : "Papers"} submitted${mocks ? `, ${mocks} in mocks` : ""}`),
      figure(total ? minutes(total) : "–", "Practice time"), figure(formatDate(last.finishedAt ?? last.date, true), "Last practice"));
    const months = new Map();
    for (const attempt of rows) {
      const date = new Date(attempt.finishedAt ?? attempt.date);
      const month = Number.isNaN(date.getTime()) ? "Undated" : date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(attempt);
    }
    ledger.replaceChildren(...[...months].map(([month, list]) => monthBlock(month, list, refresh)));
  }
  show();
  return [h("div", { class: "log-summary" }, figures, spent.length ? time : null), ledger];
}

/** A list of amounts, each over its bar. With onPick, a line is a button. */
function tally(rows, onPick) {
  const most = Math.max(...rows.map(row => row.value));
  return h("ul", { class: "tally" }, rows.map(row => {
    const line = [h("span", { text: row.label }), h("b", { text: row.text ?? String(row.value) }), h("i", { style: { "--share": row.value / most } })];
    return h("li", {}, onPick ? h("button", { type: "button", "aria-pressed": "false", onclick: () => onPick(row) }, line) : h("div", {}, line));
  }));
}

// --- The mistakes notebook ----------------------------------------------------------------------------

function mistakesView(attempts, index, items) {
  const wrong = [];
  for (const attempt of attempts) {
    if (attempt.kind !== "test" || !attempt.questions) continue;
    for (const question of attempt.questions) if (question.keyed && !question.correct) wrong.push({ attempt, question });
  }
  if (!wrong.length) return noMistakes(index, items);
  const typeName = type => index.questionTypes[type] ?? type;
  const body = h("tbody");
  const count = h("p", { class: "tile-note", role: "status" });
  const more = h("button", { class: "btn btn-secondary btn-small", type: "button", text: "Show more mistakes" });
  let chosen = null, limit = 100;
  more.addEventListener("click", () => { limit += 100; draw(); });

  // With the table: the types you miss most and the reasons you gave. Choose one to see only those mistakes, and again to see them all.
  const aside = h("aside", { class: "mistake-aside" });
  const pick = row => {
    chosen = chosen === row ? null : row;
    limit = 100;
    draw();
  };
  const lists = [
    ["Missed most", [...new Set(wrong.map(({ question }) => question.type))].map(type => [typeName(type), question => question.type === type])],
    ["Why", [["Not tagged yet", question => !question.tags?.length], ...ERROR_TAGS.map(([id, label]) => [label, question => question.tags?.includes(id)])]],
  ].map(([title, tests]) => {
    const rows = tests.map(([label, test]) => ({ label, wrong: wrong.filter(({ question }) => test(question)) }))
      .map(row => ({ ...row, value: row.wrong.length })).filter(row => row.value).sort((a, b) => b.value - a.value).slice(0, 7);
    const list = tally(rows, pick);
    aside.append(section(title, null, null, list));
    return [rows, [...list.querySelectorAll("button")]];
  });

  const draw = () => {
    for (const [rows, buttons] of lists) buttons.forEach((button, at) => button.setAttribute("aria-pressed", String(rows[at] === chosen)));
    const rows = chosen?.wrong ?? wrong;
    more.hidden = rows.length <= limit;
    count.textContent = `${more.hidden ? "" : `${limit} of `}${countOf(rows.length, "wrong answer")}`;
    body.replaceChildren(...rows.slice(0, limit).map(({ attempt, question }) => {
      const why = (question.tags ?? []).map(tag => ERROR_TAGS.find(([id]) => id === tag)?.[1] ?? tag).join(", ");
      const row = h("tr", { class: "clickable", tabindex: "0" },
        h("td", { text: formatDate(attempt.finishedAt, true) }),
        h("td", { style: { "--skill": `var(--series-${attempt.skill})` } }, icon(attempt.skill), h("span", { class: "visually-hidden", text: `${SKILL_NAMES[attempt.skill]}, ` }),
          `${attempt.bookTitle?.replace("Cambridge IELTS ", "C")} ${attempt.testTitle} · Q${question.n}`),
        h("td", { class: question.value ? "yours-bad" : "empty", text: question.value || "no answer" }),
        h("td", { text: question.key }),
        h("td", { text: typeName(question.type) }),
        h("td", { class: why ? null : "empty", text: why || "–" }));
      const open = () => { location.hash = `#/review/${encodeURIComponent(attempt.id)}`; };
      row.addEventListener("click", open);
      row.addEventListener("keydown", event => { if (event.key === "Enter") open(); });
      return row;
    }));
  };
  draw();
  return [retryCard(attempts, index), h("div", { class: "mistakes" }, aside,
    section("Your wrong answers", "Open one to see it in context and say why it happened.", count,
      h("div", { class: "table-wrap" }, h("table", { class: "data answer-table mistake-table" },
        h("thead", {}, h("tr", {}, ["Date", "Question", "Your answer", "Correct answer", "Type", "Reason"].map(text => h("th", { text })))), body)), more))];
}

/** Before the first mistake: how the notebook works, and the questions to expect, counted over the whole library. */
function noMistakes(index, items) {
  const item = items.length ? testToOffer(items) : null;
  const expect = skill => {
    const types = {};
    for (const { test } of items) for (const [type, count] of questionTypes(test[skill], index)) types[type] = (types[type] ?? 0) + count;
    const all = Object.values(types).reduce((sum, count) => sum + count, 0);
    if (!all) return null;
    const rows = Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value, text: `${Math.round(value / all * 100)}%` }));
    const block = section(`Most common in ${SKILL_NAMES[skill]}`, null, h("a", { class: "text-link", href: `#/practice?skill=${skill}`, text: "Practise" }), tally(rows));
    block.style.setProperty("--skill", `var(--series-${skill})`);
    return block;
  };
  const listening = item?.modules.find(mod => mod.skill === "listening" && mod.info);
  return [h("section", { class: "retry-banner" }, h("div", { class: "retry-symbol" }, icon("check")),
    h("div", { class: "retry-intro" }, h("h2", { text: "No mistakes yet" }), h("p", { text: "Wrong answers from your Listening and Reading papers are kept here, so you can try them again." })),
    listening ? h("a", { class: "btn btn-primary", href: listening.href }, `${listening.label} a Listening paper`, icon("arrow-right")) : null),
  h("div", { class: "short-lists" }, section("How it works", null, null, h("ol", { class: "short-list steps" },
    ["Submit a Listening or Reading paper", "See each wrong answer beside the key", "Say why it happened", "Try up to five again before seeing the key", "Repeat after 1, 3 and 7 days until it sticks"].map(text => h("li", {}, h("span", { text })))),
  h("h3", { text: "Reasons to choose from" }), h("ul", { class: "reasons" }, ERROR_TAGS.map(([, text]) => h("li", { class: "badge badge-muted", text })))),
  expect("listening"), expect("reading"))];
}

// --- Before the first entry ---------------------------------------------------------------------------

/** A page of the logbook with four blank lines, for the papers of the test on offer, and other ways to begin. */
function firstPage(items, resume, onLog) {
  const item = testToOffer(items, resume);
  const today = formatDate(new Date(), true);
  const blank = (text, before = "") => h("span", {}, before, h("i"), text);
  const page = h("div", { class: "blank-page", "aria-hidden": "true" },
    h("p", {}, h("b", { text: `${item.book.title} · ${item.test.title}` }), ["Time", "Marks", "Band"].map(text => h("span", { text }))),
    item.modules.map(({ skill }) => h("p", { style: { "--skill": `var(--series-${skill})` } }, h("time", { text: today }), icon(skill), h("b", { text: SKILL_NAMES[skill] }),
      h("span", { text: paperTime(skill, item.test) }), skill === "listening" || skill === "reading" ? blank(" of 40") : h("span", { text: "You mark it" }), blank(""))));
  const line = (skill, main, end) => h("li", { style: { "--skill": `var(--series-${skill})` } }, icon(skill), main, h("small", { text: end }));
  const link = (href, text) => h("a", { class: "text-link", href, text });
  const target = Number(getSettings().targetBand) || 7;
  return [
    h("section", { class: "start-mock signature first-page" },
      h("div", { class: "start-choice" }, h("h2", { text: "No entries yet" }), h("p", { text: "One mock test fills your first four lines" }),
        h("div", { class: "btn-row" }, item.resumeHref || item.start ? mockActions(item, h("a", { class: "start-details", href: "#/practice" }, "Choose another test", icon("right")))
          : h("a", { class: "btn start-cta", href: "#/practice" }, "Browse practice tests", icon("arrow-right")))), page),
    section("What your marks will mean", `Marks out of 40, and the band they earn. Your target is ${bandText(target)}.`, link("#/settings", "Change target"), bandScale(target)),
    h("div", { class: "short-lists" },
      section("Or one paper at a time", null, resume ? link("#/practice?status=active", "Unfinished tests") : link("#/practice?book=all", "All tests"), h("ul", { class: "short-list" },
        item.available.map(mod => line(mod.skill, h("a", { href: mod.href, "aria-label": `${mod.label} ${SKILL_NAMES[mod.skill]}, ${item.book.title}, ${item.test.title}` },
          mod.saved ? `Resume ${SKILL_NAMES[mod.skill]}` : SKILL_NAMES[mod.skill]), mod.progress ?? paperTime(mod.skill, item.test))))),
      section("Practised somewhere else?", null, null, h("ul", { class: "short-list" },
        [["speaking", "Speaking class"], ["writing", "Essay marked by a teacher"], ["listening", "Podcast or lecture"], ["reading", "Vocabulary work"]].map(([skill, title]) =>
          line(skill, h("button", { type: "button", text: title, "aria-label": `Log a session: ${title}`, onclick: () => onLog({ skill, title }) }), "Log it")))),
      section("What an entry keeps", null, null, h("ul", { class: "short-list" },
        [["target", "Your marks, band and time", "Every paper"], ["check", "Each answer beside the key", "Listening, Reading"], ["edit", "Your essays and recordings", "Writing, Speaking"], ["note", "What went well, what comes next", "Logged sessions"]]
          .map(([symbol, text, end]) => h("li", {}, icon(symbol), h("span", { text }), h("small", { text: end })))))),
  ];
}

export async function renderLogbook() {
  const [attempts, index] = await Promise.all([listAttempts(), loadIndex()]);
  const items = testItems(index, attempts);
  const state = { view: "sessions", skill: null };
  const refresh = async () => {
    const fresh = await listAttempts({ refresh: true });
    attempts.splice(0, attempts.length, ...fresh);
    draw();
  };
  const views = h("div", { class: "tabs", role: "group", "aria-label": "View" });
  const body = h("div", { class: "log-body" });
  for (const [value, label] of [["sessions", "Sessions"], ["mistakes", "Mistakes notebook"]]) {
    const button = h("button", { type: "button", text: label, "aria-pressed": String(state.view === value) });
    button.addEventListener("click", () => {
      state.view = value;
      views.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      draw();
    });
    views.append(button);
  }

  function draw() {
    // There is nothing to export before the first entry.
    csv.hidden = json.hidden = !attempts.length;
    const parts = state.view === "mistakes" ? mistakesView(attempts, index, items)
      : attempts.length ? sessionsView(attempts, state, refresh)
        : items.length ? firstPage(items, pendingPractice(items), entry => journalDialog(entry, refresh))
          : [blank("logbook", h("h2", { text: "No practice sessions yet" }), "Your results will appear here after your first test. You can also log a session you completed elsewhere.")];
    body.replaceChildren(...parts.filter(Boolean));
  }

  const log = h("button", { class: "btn btn-primary", type: "button" }, icon("edit"), "Log a session");
  log.addEventListener("click", () => journalDialog(null, refresh));
  const csv = h("button", { class: "btn btn-secondary", type: "button" }, icon("download"), "CSV");
  csv.addEventListener("click", () => exportCsv(attempts));
  const json = h("button", { class: "btn btn-secondary", type: "button" }, icon("download"), "JSON");
  json.addEventListener("click", () => download(`ielts-logbook-${localDay(new Date())}.json`, JSON.stringify(attempts, null, 1)));
  draw();
  return h("div", { class: "logbook" },
    pageHead("Logbook", BROWSER_PROGRESS ? "Your results and practice sessions in this browser." : "Your results and practice sessions on this computer.",
      h("div", { class: "btn-row" }, log, csv, json)),
    h("div", { class: "tab-bar" }, views),
    body);
}
