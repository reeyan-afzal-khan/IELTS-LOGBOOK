// Practice tests and the overview shared by individual modules and full mocks.
import { h, icon, section, sectionRow, bandText, minutes, formatDate, SKILLS, SKILL_NAMES } from "../util.js";
import { loadIndex, loadTest, listAttempts, getSettings, canAddFolder } from "../api.js";
import { attemptBand } from "../marking.js";
import { savedExamState } from "../exam/runner.js";
import { picker, bookPicker } from "../picker.js";
import { studyMaterial } from "./material.js";

const STATUS = [
  ["all", "Any status"], ["active", "In progress"], ["todo", "Not attempted"],
  ["done", "Attempted"], ["ready", "Exam ready"],
];

function issues(skill, info) {
  if (!info) return ["Unavailable"];
  const notes = [];
  if (skill === "listening" && !info.audio) notes.push("No audio");
  if (info.keyed < info.questions) notes.push(info.keyed ? `Key ${info.keyed}/${info.questions}` : "No answer key");
  if (skill === "writing" && info.chartMissing) notes.push("No Task 1 chart");
  return notes;
}

// listAttempts returns newest first. Reuse the same progress and availability on both screens.
export function testInfo(book, test, attempts, data) {
  const mine = attempts.filter(a => a.kind === "test" && a.book === book.id && a.test === test.id);
  const base = `${book.id}/${test.id}`;
  const modules = SKILLS.map(skill => {
    const info = data && !data[skill] ? null : test[skill];
    const history = mine.filter(a => a.skill === skill);
    const bands = history.map(attemptBand).filter(Number.isFinite);
    const canResume = info && skill !== "speaking";
    const saved = canResume && savedExamState(book.id, test.id, skill);
    const mock = canResume && savedExamState(book.id, test.id, skill, true);
    const notes = issues(skill, info);
    if (skill === "writing" && !notes.length && data?.writing?.tasks?.some(task => task.chartMissing)) notes.push("No Task 1 chart");
    return {
      skill, info, notes, count: history.length, best: bands.length ? Math.max(...bands) : null,
      label: saved ? "Resume" : history.length ? "Retake" : "Start", saved: Boolean(saved),
      savedDate: saved?.savedAt ?? saved?.startedAt, mockDate: mock?.savedAt ?? mock?.startedAt,
      href: `#/exam/${base}/${skill}`, mockId: mock?.mockId,
    };
  });
  const available = modules.filter(m => m.info);
  // Leaving after submitting a module, before starting the next, leaves no draft.
  const last = mine.find(a => a.mock?.id);
  const lastStep = available.findIndex(m => m.skill === last?.skill);
  const next = lastStep >= 0 && available[lastStep + 1];
  const pending = available.find(m => m.mockId);
  const resume = pending ?? (next && { skill: next.skill, mockId: last.mock.id, mockDate: last.finishedAt });
  const start = available.length === SKILLS.length ? `#/mock/${base}/${available[0].skill}` : null;
  const resumeHref = resume && `#/mock/${base}/${resume.skill}/${encodeURIComponent(resume.mockId)}`;
  return {
    book, test, mine, modules, available, href: `#/test/${base}`,
    start, resume, resumeHref, ready: modules.every(m => !m.notes.length),
  };
}

// A direct link to one skill, with progress shown below its name.
function moduleRow(item, mod) {
  const { skill, info, saved, label, href, count, best, notes } = mod;
  const name = SKILL_NAMES[skill];
  const state = !info ? "Unavailable" : saved ? "Resume" : count ? (best === null ? `${count} attempt${count === 1 ? "" : "s"}` : `Best ${bandText(best)}`) : null;
  const content = [
    h("span", { class: "module-icon" }, icon(skill)),
    h("span", { class: "module-name" }, name, notes.length && info ? h("small", { text: notes.join(" · ") }) : null,
      state ? h("small", { class: "module-state", text: state }) : null),
  ];
  const style = { "--skill": `var(--series-${skill})` };
  const kind = saved ? " is-saved" : count ? " is-done" : "";
  if (!info) return h("span", { class: "module-row is-off", style }, ...content);
  return h("a", { class: `module-row${kind}`, href, style, "aria-label": `${label} ${name}, ${item.book.title}, ${item.test.title}` }, ...content);
}

function buildRow(item, skills) {
  const { book, test, href, start, ready } = item;
  const resumeHref = ready && item.resumeHref;
  const title = `${book.title}, ${test.title}`;
  const shown = item.modules.filter(m => skills.includes(m.skill));
  const done = item.available.filter(m => m.count).length;
  const active = Boolean(item.resume) || item.modules.some(m => m.saved);
  const [state, tone] = active ? ["In progress", "badge-warn"] : done && done === item.available.length ? ["Complete", "badge-good"]
    : done ? [`${done} of ${item.available.length} done`, "badge-muted"] : [null, ""];
  // Show the missing-material warning before a timed mock starts.
  const action = resumeHref ? "Resume mock" : start && ready ? "Full mock" : "Check details";
  return h("article", { class: `test-line${active ? " is-active" : ""}`, "aria-label": title },
    h("header", {},
      h("a", { class: "test-title", href, "aria-label": `${title}, details and study material` }, test.title, icon("right")),
      state ? h("span", { class: `badge ${tone}`, text: state }) : null),
    h("div", { class: "module-list" }, shown.map(mod => moduleRow(item, mod))),
    h("footer", {},
      h("a", { class: `btn btn-small ${resumeHref ? "btn-primary" : "btn-quiet"}`, href: resumeHref || (ready && start) || href,
        "aria-label": `${action}, ${title}` }, icon("play"), action)));
}

/** A test's row, made once for each choice of skills. Filters and searches rearrange the same rows. */
function testRow(item, skills) {
  item.rows ??= {};
  const row = item.rows[skills] ??= buildRow(item, skills);
  row.querySelector(".test-topic")?.remove();
  if (item.topic) row.querySelector(".test-title").after(h("small", { class: "test-topic", text: item.topic }));
  return row;
}

function bookSection(book, tests, skills) {
  const attempted = tests.filter(item => item.modules.some(m => skills.includes(m.skill) && m.count)).length;
  const hasAudio = tests.every(item => item.test.listening?.audio);
  return h("section", { class: "book", "aria-label": book.title },
    h("header", { class: "book-head" },
      h("span", { class: "practice-cover", "aria-hidden": "true" }, book.id === "originals" ? icon("study") : Number(book.id)),
      h("div", {}, h("h2", { text: book.title }),
        h("small", { text: `${tests.length} test${tests.length === 1 ? "" : "s"}${hasAudio ? " · Audio included" : ""}` })),
      h("span", { class: "practice-progress" }, `${attempted} of ${tests.length} attempted`,
        h("span", { class: "practice-track" }, h("span", { style: { width: `${100 * attempted / tests.length}%` } })))),
    book.note ? h("p", { class: "practice-note" }, icon("info"), book.note) : null,
    tests.map(item => testRow(item, skills)));
}

export async function renderLibrary(params) {
  const [index, attempts] = await Promise.all([loadIndex(), listAttempts()]);
  // Follow the same newest-first order as the dashboard.
  const books = [...index.books].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
  const collection = books.map(book => ({ book, tests: book.tests.map(test => testInfo(book, test, attempts)) }));
  const state = { skill: SKILLS.includes(params.get("skill")) ? params.get("skill") : "all" };
  const skillTabs = h("div", { class: "tabs", role: "group", "aria-label": "Skill" },
    [["all", "All skills"], ...SKILLS.map(skill => [skill, SKILL_NAMES[skill]])].map(([value, text]) =>
      h("button", { type: "button", value, onclick: () => change("skill", value) },
        icon(value === "all" ? "dashboard" : value), text)));

  const list = h("div", { class: "practice-books sections" });
  function change(key, value) {
    state[key] = value;
    draw();
    // While browsing a long list, bring the first match back under the sticky toolbar.
    if (total.getBoundingClientRect().top < 0) total.scrollIntoView({ block: "start" });
  }
  const started = new Set(collection.filter(({ tests }) => tests.some(item => item.mine.length || item.resume || item.modules.some(m => m.saved))).map(({ book }) => book.id));
  const numbers = new Map(books.flatMap(book => book.tests.map(test => [test.id, test.title])));
  const testOptions = [["all", "All tests"], ...[...numbers].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))];
  const bookControl = bookPicker(books, params.get("book") ?? "all", id => change("book", id), { filter: true, started });
  const testControl = picker("Test", testOptions, params.get("test"), id => change("test", id));
  const status = picker("Status", STATUS, params.get("status"), id => change("status", id));
  Object.assign(state, { book: bookControl.value, test: testControl.value, status: status.value });
  const total = h("span", { role: "status" });
  const originals = books.find(b => b.id === "originals");
  const search = h("input", { type: "search", placeholder: "Search topics or chart types",
    "aria-label": "Search Originals topics", value: params.get("q") ?? "", oninput: () => draw() });
  const searchBox = h("label", { class: "search-box" }, icon("search"), search);
  const shortcut = originals && h("button", { class: "btn btn-small btn-quiet", type: "button",
    onclick: () => change("book", "originals") }, icon("study"), `Originals (${originals.tests.length})`);
  const reset = h("button", { class: "btn btn-small btn-quiet", type: "button", text: "Clear filters",
    onclick: () => {
      for (const key of Object.keys(state)) state[key] = "all";
      search.value = "";
      draw();
      skillTabs.querySelector("button").focus();
    } });

  function draw() {
    const selected = books.find(book => book.id === state.book);
    // Some books have different test numbers, e.g. Cambridge 12 contains Tests 5–8.
    const choices = selected ? testOptions.filter(([id]) => id === "all" || selected.tests.some(test => test.id === id)) : testOptions;
    testControl.setChoice(state.test, choices);
    state.test = testControl.value;
    status.setChoice(state.status);
    bookControl.setChoice(state.book);
    skillTabs.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(state.skill === button.value)));
    const skills = state.skill === "all" ? SKILLS : [state.skill];
    searchBox.hidden = selected?.id !== "originals" || !selected.tests.some(test => test.topics);
    if (searchBox.hidden) search.value = "";
    const term = search.value.trim().toLowerCase();
    const filters = new URLSearchParams(Object.entries(state).filter(([, value]) => value !== "all"));
    if (term) filters.set("q", search.value.trim());
    const query = filters.toString();
    const sections = [];
    let count = 0;
    for (const { book, tests } of collection) {
      if (selected && book !== selected) continue;
      const visible = tests.filter(item => {
        if (state.test !== "all" && item.test.id !== state.test) return false;
        const topics = item.test.topics ?? {};
        const labels = state.skill === "all" ? Object.values(topics).flat() : topics[state.skill] ?? [];
        item.topic = labels.find(label => label.toLowerCase().includes(term));
        if (term && !item.topic) return false;
        const modules = item.available.filter(m => skills.includes(m.skill));
        if (!modules.length) return false;
        const done = modules.some(m => m.count);
        const active = modules.some(m => m.saved || m.skill === item.resume?.skill);
        if (state.status === "active") return active;
        if (state.status === "todo") return !done && !active;
        if (state.status === "done") return done;
        if (state.status === "ready") return modules.length === skills.length && modules.every(m => !m.notes.length);
        return true;
      });
      if (!visible.length) continue;
      count += visible.length;
      sections.push(bookSection(book, visible, skills));
    }
    reset.hidden = !query;
    if (shortcut) shortcut.hidden = !!query;
    total.textContent = `${count} test${count === 1 ? "" : "s"} in ${sections.length} book${sections.length === 1 ? "" : "s"}`;
    list.replaceChildren(...sections);
    if (!count) list.append(h("p", { class: "empty-note", text: term
      ? "No matching topics. Try a shorter search or choose All skills."
      : "No tests match these filters. Try another book or clear the filters." }));
    // The list stays up while the next page loads, whose address is not its to change.
    const [page] = location.hash.split("?"), hash = `#/practice${query ? `?${query}` : ""}`;
    if (page === "#/practice" && location.hash !== hash) window.history.replaceState(null, "", hash);
  }
  draw();

  const all = collection.flatMap(group => group.tests);
  const active = all.filter(item => item.resume || item.modules.some(m => m.saved));
  const modules = all.flatMap(item => item.available);
  const attempted = all.filter(item => item.mine.length).length;
  return h("div", { class: "practice" },
    h("div", { class: "page-head" },
      h("div", {}, h("h1", { text: "Practice tests" }),
        h("p", { text: "Pick a skill or a full mock. Tap a test name for answer keys and transcripts." })),
      h("div", { class: "practice-summary" },
        h("span", {}, h("b", { text: `${attempted}/${all.length}` }), "tests attempted"),
        h("span", {}, h("b", { text: `${modules.filter(m => m.count).length}/${modules.length}` }), "modules done"),
        active.length ? h("a", { class: "btn btn-primary", href: "#/practice?status=active" }, icon("play"), `Resume practice (${active.length})`) : null)),
    h("div", { class: "tab-bar practice-toolbar" },
      skillTabs, h("div", { class: "filters" }, books.length > 1 ? bookControl : null, testControl, status)),
    h("div", { class: "practice-count" }, total, shortcut, searchBox, reset),
    list,
    canAddFolder() ? h("div", { class: "notice practice-more" }, icon("practice"),
      h("p", {}, h("b", { text: "Have the full library on this computer?" }),
        " Open its folder to add the Cambridge tests and Writing samples. Nothing is uploaded."),
      h("a", { class: "btn btn-small btn-secondary", href: "#/connect", text: "Open your library folder" })) : null);
}

function moduleCard(mod, data) {
  const { skill, info, saved, label, href, count, best } = mod;
  const check = Number(getSettings().listeningCheckMinutes) || 2;
  const [time, format, marking] = {
    listening: [info.audio ? `${minutes(info.duration)} + ${check} min to check` : "Timer only",
      `${info.questions} questions in 4 parts`, "The recording plays once."],
    reading: ["60 minutes", `${info.questions} questions in 3 parts`, "Read and answer side by side."],
    writing: ["60 minutes", "Task 1 · 150+ words", "Task 2 · 250+ words"],
    speaking: ["11–14 minutes", "3 parts with a virtual examiner", "Use a microphone to record your answers."],
  }[skill];
  const score = skill === "writing" ? (data.writing?.samples?.length ? "Self-marking · Example answers" : "Self-marking")
    : skill === "speaking" ? "Self-marking" : info.keyed >= info.questions ? "Automatic marking" : "Partial marking";
  const history = count ? `${count} attempt${count === 1 ? "" : "s"}${best === null ? "" : ` · Best ${bandText(best)}`}` : "";
  return h("section", { class: "practice-module", style: { "--skill": `var(--series-${skill})` } },
    h("h2", {}, icon(skill), SKILL_NAMES[skill]),
    h("strong", { text: time }),
    h("div", {}, h("p", { text: format }), h("p", { text: marking }),
      skill === "writing" && data.writing?.tasks?.some(task => task.redrawn)
        ? h("p", { class: "tile-note", text: "Task 1 uses a redrawn figure." }) : null),
    h("div", { class: "practice-module-actions" },
      h("span", { text: score }),
      history ? h("span", { text: history }) : null,
      h("a", { class: saved ? "btn btn-primary" : "btn btn-secondary", href,
        "aria-label": `${label} ${SKILL_NAMES[skill]}` }, icon(count && !saved ? "replay" : "play"), label)));
}

function mockBanner(item) {
  const { available, start, resume, resumeHref } = item;
  const skills = available.filter(m => m.skill !== "speaking").map(m => SKILL_NAMES[m.skill]);
  const text = `Complete ${new Intl.ListFormat("en-GB").format(skills)} on computer in that order.`
    + (available.some(m => m.skill === "speaking") ? " Finish with a simulation of the face-to-face Speaking test." : "");
  return h("section", { class: "mock-banner signature" },
    h("div", {}, h("h2", { text: "Full mock test" }), h("p", { text })),
    h("div", { class: "btn-row" },
      resume ? h("a", { class: "btn btn-primary", href: resumeHref }, icon("play"), `Resume · ${SKILL_NAMES[resume.skill]}`) : null,
      h("a", { class: resume ? "btn btn-secondary" : "btn btn-primary", href: start },
        icon(resume ? "replay" : "play"), resume ? "New mock" : "Start mock test")));
}

function attemptsPanel(attempts) {
  return section("Your attempts", null, null,
    ...attempts.length ? attempts.map(attempt => {
      const raw = attempt.score?.raw;
      const mode = attempt.mock ? "Mock" : attempt.mode === "practice" ? "Practice" : "Exam";
      const score = attemptBand(attempt);
      return h("a", { class: "practice-resource", href: `#/review/${encodeURIComponent(attempt.id)}`, style: { "--skill": `var(--series-${attempt.skill})` } },
        icon(attempt.skill), h("span", {}, SKILL_NAMES[attempt.skill],
          h("small", { text: `${formatDate(attempt.finishedAt)} · ${mode}` })),
        h("span", {}, Number.isFinite(score) ? `Band ${bandText(score)}` : "Review",
          Number.isFinite(raw) ? h("small", { text: `${raw}/${attempt.score.max}` }) : null), icon("right"));
    }) : [h("p", { class: "empty-note", text: "Your results will appear here when you submit a module." })]);
}

export async function renderTest(bookId, testId) {
  const [index, attempts, data] = await Promise.all([loadIndex(), listAttempts(), loadTest(bookId, testId)]);
  const book = index.books.find(item => item.id === bookId);
  const test = book?.tests.find(item => item.id === testId);
  if (!book || !test) throw Object.assign(new Error("Test not found"), { status: 404 });
  const item = testInfo(book, test, attempts, data);
  const notes = item.modules.flatMap(mod => {
    const name = SKILL_NAMES[mod.skill];
    if (test[mod.skill] && !mod.info) return [`The ${name} file is missing from your local library. Restore it and reopen the library.`];
    return mod.notes.map(note => `${name} · ${note}`);
  });
  const study = studyMaterial(data);

  return h("div", { class: "practice" },
    h("nav", { class: "crumbs", "aria-label": "Practice tests" },
      h("a", { href: "#/practice" }, icon("arrow-left"), "Practice tests"), "/",
      h("a", { href: `#/practice?book=${book.id}`, text: book.title })),
    h("div", { class: "page-head" }, h("div", {}, h("div", { class: "eyebrow", text: "Academic" }),
      h("h1", { text: `${book.title} · ${test.title}` }),
      book.note ? h("p", { text: book.note }) : null)),
    h("div", { class: "sections" },
      notes.length ? h("div", { class: "notice notice-warn", role: "status" }, icon("alert"),
        h("div", {}, h("strong", { text: "Full mock unavailable" }), notes.map(text => h("p", { text })),
          item.available.length ? h("p", { text: "You can still practise the available skills individually." }) : null)) : null,
      item.ready && item.start ? mockBanner(item) : null,
      h("div", { class: "practice-modules" }, item.available.map(mod => moduleCard(mod, data))),
      sectionRow([attemptsPanel(item.mine), section("Study material", null, null,
        ...study.length ? study.map(item => h("a", { class: "practice-resource", href: `#/material/${book.id}/${test.id}/${item.kind}`, style: { "--skill": `var(--series-${item.skill})` } },
          icon(item.skill), h("span", { text: item.title }), h("small", { text: item.size }), icon("right")))
          : [h("p", { class: "empty-note", text: "This copy has no transcript, answer keys or example answers for this test." })])])));
}
