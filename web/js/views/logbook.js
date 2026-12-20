// The logbook: every attempt and logged session, plus a notebook of mistakes.
import { h, icon, bandText, minutes, formatDate, formatTime, localDay, download, toast, confirmDialog, SKILLS, SKILL_NAMES } from "../util.js";
import { listAttempts, saveAttempt, deleteAttempt, loadIndex, saveWarning, TRASH_NOTE, BROWSER_PROGRESS } from "../api.js";
import { attemptBand, ERROR_TAGS } from "../marking.js";
import { retryCard } from "./retry.js";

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
    h("h2", { text: entry ? "Edit logged session" : "Log a practice session" }),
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

function entryCard(attempt, refresh) {
  const isTest = attempt.kind === "test";
  const band = attemptBand(attempt);
  const meta = [formatDate(attempt.finishedAt ?? attempt.date)];
  if (isTest) {
    meta.push(formatTime(attempt.finishedAt));
    meta.push(attempt.mode === "practice" ? "Practice mode" : "Exam conditions");
    if (attempt.durationSec) meta.push(minutes(attempt.durationSec));
    if (attempt.mock) meta.push("Full mock test");
  } else if (attempt.minutes) {
    meta.push(`${attempt.minutes} min`);
  }
  const actions = h("footer", { class: "entry-actions" });
  if (isTest) {
    const unmarked = band === null && (attempt.skill === "writing" || attempt.skill === "speaking");
    actions.append(h("a", { class: `btn btn-small ${unmarked ? "btn-primary" : "btn-secondary"}`, href: `#/review/${encodeURIComponent(attempt.id)}` },
      icon(unmarked ? "edit" : "right"), unmarked ? "Mark it" : "Review"));
  } else {
    const edit = h("button", { class: "btn btn-secondary btn-small", type: "button" }, icon("edit"), "Edit");
    edit.addEventListener("click", () => journalDialog(attempt, refresh));
    actions.append(edit);
  }
  const remove = h("button", { class: "btn btn-quiet btn-small", type: "button", "aria-label": "Delete this entry", title: "Delete" }, icon("trash"));
  remove.addEventListener("click", async () => {
    const ok = await confirmDialog({ title: "Delete this entry?", body: TRASH_NOTE, confirm: "Delete", danger: true });
    if (!ok) return;
    await deleteAttempt(attempt.id);
    toast("Entry deleted.");
    refresh();
  });
  actions.append(remove);
  const notes = [attempt.reflection, attempt.nextStep ? `Next: ${attempt.nextStep}` : ""].filter(Boolean).join(" · ");
  const kind = isTest ? (attempt.mock ? "Mock test" : "Test") : "Logged session";
  const scoreNote = isTest && attempt.score?.raw !== null && attempt.score?.raw !== undefined ? `${attempt.score.raw}/${attempt.score.max} correct`
    : band !== null ? "band" : isTest ? "not marked" : "";
  return h("li", { class: "entry", style: { "--skill": attempt.skill ? `var(--series-${attempt.skill})` : "var(--brand)" } },
    h("div", { class: "entry-top" },
      h("span", { class: "entry-icon" }, icon(attempt.skill ?? "logbook")),
      h("div", {},
        h("span", { class: "entry-kind", text: `${SKILL_NAMES[attempt.skill] ?? "Practice"} · ${kind}` }),
        h("p", { class: "entry-title", text: isTest ? `${attempt.bookTitle} · ${attempt.testTitle}` : attempt.title || "Logged session" })),
      band !== null || isTest ? h("div", { class: "entry-score" }, h("b", { text: bandText(band) }), h("span", { text: scoreNote })) : null),
    h("div", { class: "entry-meta" }, meta.map(item => h("span", { text: item }))),
    notes ? h("p", { class: "entry-notes", text: notes.length > 220 ? `${notes.slice(0, 220)}…` : notes }) : null,
    actions);
}

function mistakesView(attempts, index) {
  const wrong = [];
  for (const attempt of attempts) {
    if (attempt.kind !== "test" || !attempt.questions) continue;
    for (const question of attempt.questions) if (question.keyed && !question.correct) wrong.push({ attempt, question });
  }
  const filter = { skill: "all", type: "all", tag: "all" };
  const types = [...new Set(wrong.map(item => item.question.type))].sort();
  const typeSelect = h("select", { "aria-label": "Question type" }, h("option", { value: "all", text: "All question types" }),
    types.map(type => h("option", { value: type, text: index.questionTypes[type] ?? type })));
  const tagSelect = h("select", { "aria-label": "Reason" }, h("option", { value: "all", text: "Any reason" }), h("option", { value: "untagged", text: "Not tagged yet" }),
    ERROR_TAGS.map(([id, label]) => h("option", { value: id, text: label })));
  const skillSelect = h("select", { "aria-label": "Skill" }, [["all", "Listening and Reading"], ["listening", "Listening"], ["reading", "Reading"]].map(([value, text]) => h("option", { value, text })));
  const body = h("tbody");
  const count = h("p", { class: "tile-note", role: "status" });
  const more = h("button", { class: "btn btn-secondary btn-small", type: "button", text: "Show more mistakes" });
  let limit = 100;
  more.addEventListener("click", () => { limit += 100; draw(); });
  const draw = () => {
    const rows = wrong.filter(({ attempt, question }) => (filter.skill === "all" || attempt.skill === filter.skill)
      && (filter.type === "all" || question.type === filter.type)
      && (filter.tag === "all" || (filter.tag === "untagged" ? !(question.tags ?? []).length : (question.tags ?? []).includes(filter.tag))));
    more.hidden = rows.length <= limit;
    count.textContent = `${more.hidden ? "" : limit + " of "}${rows.length} wrong answer${rows.length === 1 ? "" : "s"}`;
    body.replaceChildren(...rows.slice(0, limit).map(({ attempt, question }) => {
      const row = h("tr", { class: "clickable", tabindex: "0" },
        h("td", { text: formatDate(attempt.finishedAt, true) }),
        h("td", { text: `${attempt.bookTitle?.replace("Cambridge IELTS ", "C")} ${attempt.testTitle} · ${SKILL_NAMES[attempt.skill]} Q${question.n}` }),
        h("td", { class: question.value ? "yours-bad" : "empty", text: question.value || "no answer" }),
        h("td", { text: question.key }),
        h("td", { text: index.questionTypes[question.type] ?? question.type }),
        h("td", { text: (question.tags ?? []).map(tag => ERROR_TAGS.find(([id]) => id === tag)?.[1] ?? tag).join(", ") || "–" }));
      const open = () => { location.hash = `#/review/${encodeURIComponent(attempt.id)}`; };
      row.addEventListener("click", open);
      row.addEventListener("keydown", event => { if (event.key === "Enter") open(); });
      return row;
    }));
  };
  for (const [select, key] of [[skillSelect, "skill"], [typeSelect, "type"], [tagSelect, "tag"]]) {
    select.addEventListener("change", () => { filter[key] = select.value; limit = 100; draw(); });
  }
  draw();
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: "Mistakes notebook" }), count),
    h("p", { class: "tile-note", style: { margin: "-6px 0 12px" }, text: "Every wrong answer from your Listening and Reading tests. Open one to see it in context and tag why it happened." }),
    h("div", { class: "filters" }, skillSelect, typeSelect, tagSelect),
    wrong.length ? h("div", { class: "table-wrap" }, h("table", { class: "data answer-table" },
      h("thead", {}, h("tr", {}, ["Date", "Question", "Your answer", "Correct answer", "Type", "Reason"].map(text => h("th", { text })))), body))
      : h("p", { class: "empty-note", text: "No mistakes recorded yet." }), more);
}

function summary(attempts) {
  const tests = attempts.filter(attempt => attempt.kind === "test");
  const seconds = attempts.reduce((sum, attempt) => sum + (attempt.durationSec ?? (attempt.minutes ? attempt.minutes * 60 : 0)), 0);
  const last = attempts[0];
  const stat = (name, value, label) => h("div", { class: "kpi" }, h("span", { class: "kpi-icon" }, icon(name)),
    h("span", { class: "kpi-value", text: value }), h("span", { class: "kpi-label", text: label }));
  return h("div", { class: "kpis" },
    stat("logbook", String(attempts.length), "Entries in the logbook"),
    stat("check", String(tests.length), `Tests submitted${tests.filter(test => test.mock).length ? ` · ${tests.filter(test => test.mock).length} in mocks` : ""}`),
    stat("clock", minutes(seconds), "Practice time recorded"),
    stat("calendar", last ? formatDate(last.finishedAt ?? last.date) : "–", "Last practice"));
}

export async function renderLogbook() {
  const [attempts, index] = await Promise.all([listAttempts(), loadIndex()]);
  const container = h("div", { class: "logbook" });
  const stats = h("div");
  const state = { view: "sessions", skill: "all", kind: "all" };
  const refresh = async () => {
    const fresh = await listAttempts({ refresh: true });
    attempts.splice(0, attempts.length, ...fresh);
    draw();
  };
  const viewChips = h("div", { class: "chips", role: "group", "aria-label": "View" });
  const body = h("div");
  for (const [value, label] of [["sessions", "Sessions"], ["mistakes", "Mistakes notebook"]]) {
    const button = h("button", { type: "button", text: label, "aria-pressed": String(state.view === value) });
    button.addEventListener("click", () => {
      state.view = value;
      viewChips.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      draw();
    });
    viewChips.append(button);
  }
  const skillSelect = h("select", { "aria-label": "Skill" }, [["all", "All skills"], ...SKILLS.map(skill => [skill, SKILL_NAMES[skill]])].map(([value, text]) => h("option", { value, text })));
  const kindSelect = h("select", { "aria-label": "Entry type" }, [["all", "Tests and logged sessions"], ["test", "Tests only"], ["journal", "Logged sessions only"]].map(([value, text]) => h("option", { value, text })));
  skillSelect.addEventListener("change", () => { state.skill = skillSelect.value; draw(); });
  kindSelect.addEventListener("change", () => { state.kind = kindSelect.value; draw(); });
  const sessionFilters = h("div", { class: "filters" }, skillSelect, kindSelect);

  function draw() {
    stats.replaceChildren(summary(attempts));
    sessionFilters.hidden = state.view === "mistakes";
    if (state.view === "mistakes") {
      body.replaceChildren(...[retryCard(attempts, index), mistakesView(attempts, index)].filter(Boolean));
      return;
    }
    const rows = attempts.filter(attempt => (state.skill === "all" || attempt.skill === state.skill) && (state.kind === "all" || attempt.kind === state.kind));
    const groups = new Map();
    for (const attempt of rows) {
      const date = new Date(attempt.finishedAt ?? attempt.date);
      const month = Number.isNaN(date.getTime()) ? "Undated" : date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
      if (!groups.has(month)) groups.set(month, []);
      groups.get(month).push(attempt);
    }
    body.replaceChildren(
      rows.length ? h("div", {}, [...groups].map(([month, list]) => h("section", { class: "month" },
        h("div", { class: "month-head" }, h("h2", { text: month }), h("span", { text: `${list.length} entr${list.length === 1 ? "y" : "ies"}` })),
        h("ul", { class: "entry-list" }, list.map(attempt => entryCard(attempt, refresh))))))
        : h("div", { class: "card" }, h("p", { class: "empty-note", text: attempts.length ? "Nothing matches these filters." : "No entries yet. Submit a practice test or log a session." })));
  }
  draw();

  const log = h("button", { class: "btn btn-primary", type: "button" }, icon("edit"), "Log a session");
  log.addEventListener("click", () => journalDialog(null, refresh));
  const csv = h("button", { class: "btn btn-secondary", type: "button" }, icon("download"), "CSV");
  csv.addEventListener("click", () => exportCsv(attempts));
  const json = h("button", { class: "btn btn-secondary", type: "button" }, icon("download"), "JSON");
  json.addEventListener("click", () => download(`ielts-logbook-${localDay(new Date())}.json`, JSON.stringify(attempts, null, 1)));
  container.append(
    h("div", { class: "page-head" },
      h("div", {}, h("p", { class: "eyebrow", text: "Logbook" }), h("h1", { text: "Practice history" }),
        h("p", { text: BROWSER_PROGRESS
          ? "Every submitted test is logged automatically with your answers, in this browser. Export them as JSON to back them up or analyse them elsewhere."
          : "Every submitted test is logged automatically with your answers. Each one is a JSON file in data/progress/attempts, easy to back up or analyse elsewhere." })),
      h("div", { class: "btn-row" }, log, csv, json)),
    stats,
    h("div", { class: "logbook-toolbar" }, viewChips, sessionFilters),
    body);
  return container;
}
