// Practice library and the page for one test.
import { h, icon, bandText, minutes, formatDate, SKILLS, SKILL_NAMES, TRACK_NAMES } from "../util.js";
import { loadIndex, loadTest, listAttempts } from "../api.js";
import { attemptBand } from "../marking.js";
import { savedExamState } from "../exam/runner.js";

function attemptsByTest(attempts) {
  const map = new Map();
  for (const attempt of attempts) {
    if (attempt.kind !== "test") continue;
    const key = `${attempt.book}/${attempt.test}/${attempt.skill}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(attempt);
  }
  return map;
}

function availability(skill, info) {
  if (!info) return null;
  if (skill === "listening" || skill === "reading") {
    const notes = [];
    if (skill === "listening" && !info.audio) notes.push(["badge-warn", "No audio"]);
    if (info.keyed < info.questions) notes.push(["badge-warn", info.keyed ? `Key ${info.keyed}/${info.questions}` : "No key"]);
    return notes;
  }
  return [];
}

function skillCell(book, test, skill, history) {
  const info = test[skill];
  if (!info) return h("td", {}, h("span", { class: "badge badge-muted", text: "Not in book" }));
  const attempts = history.get(`${book.id}/${test.id}/${skill}`) ?? [];
  const bands = attempts.map(attemptBand).filter(Number.isFinite);
  const best = bands.length ? Math.max(...bands) : null;
  const cell = h("div", { class: "skill-cell" });
  if (attempts.length) {
    cell.append(h("span", { class: "best", text: best !== null ? `Band ${bandText(best)}` : "Done" }),
      h("span", { class: "sub", text: `${attempts.length} attempt${attempts.length === 1 ? "" : "s"}` }));
  } else {
    cell.append(h("a", { href: `#/exam/${book.id}/${test.id}/${skill}`, text: "Start" }));
  }
  const notes = availability(skill, info) ?? [];
  if (notes.length) cell.append(h("span", {}, notes.map(([kind, text]) => h("span", { class: `badge ${kind}`, text }))));
  return h("td", {}, cell);
}

export async function renderLibrary(params) {
  const [index, attempts] = await Promise.all([loadIndex(), listAttempts()]);
  const history = attemptsByTest(attempts);
  const state = { skill: params.get("skill") ?? "all", track: params.get("track") ?? "all", status: params.get("status") ?? "all" };

  const skillChips = h("div", { class: "chips", role: "group", "aria-label": "Skill" });
  for (const [value, label] of [["all", "All skills"], ...SKILLS.map(skill => [skill, SKILL_NAMES[skill]])]) {
    const button = h("button", { type: "button", text: label, "aria-pressed": String(state.skill === value) });
    button.addEventListener("click", () => {
      state.skill = value;
      skillChips.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      draw();
    });
    skillChips.append(button);
  }
  const track = h("select", { "aria-label": "Test type" },
    [["all", "Academic and General Training"], ["academic", "Academic"], ["general", "General Training"]].map(([value, label]) => h("option", { value, text: label })));
  track.value = state.track;
  track.addEventListener("change", () => { state.track = track.value; draw(); });
  const status = h("select", { "aria-label": "Status" },
    [["all", "Any status"], ["todo", "Not attempted"], ["done", "Attempted"], ["ready", "Fully marked (key and audio)"]].map(([value, label]) => h("option", { value, text: label })));
  status.value = state.status;
  status.addEventListener("change", () => { state.status = status.value; draw(); });

  const list = h("div", { class: "book-list" });
  const total = h("p", { class: "tile-note", role: "status" });

  function draw() {
    const skills = state.skill === "all" ? SKILLS : [state.skill];
    const rows = [];
    let count = 0;
    // Newest book first; the unofficial practice set (not a Cambridge book) last.
    const order = book => (/^\d+$/.test(book.id) ? Number(book.id) : -1);
    const books = [...index.books].sort((a, b) => order(b) - order(a));
    books.forEach((book, position) => {
      const tests = book.tests.filter(test => {
        if (state.track !== "all" && test.track !== state.track && test.track !== "shared") return false;
        if (!skills.some(skill => test[skill])) return false;
        const done = skills.some(skill => history.has(`${book.id}/${test.id}/${skill}`));
        if (state.status === "todo" && done) return false;
        if (state.status === "done" && !done) return false;
        if (state.status === "ready") {
          return skills.some(skill => {
            const info = test[skill];
            if (!info) return false;
            if (skill === "listening") return info.audio && info.keyed >= info.questions;
            if (skill === "reading") return info.keyed >= info.questions;
            return true;
          });
        }
        return true;
      });
      if (!tests.length) return;
      count += tests.length;
      const attempted = tests.filter(test => SKILLS.some(skill => history.has(`${book.id}/${test.id}/${skill}`))).length;
      const audio = tests.filter(test => test.listening?.audio).length;
      const details = h("details", { class: "book", open: position < 3 || state.skill !== "all" || state.status !== "all" ? true : undefined },
        h("summary", {},
          /^\d+$/.test(book.id)
            ? h("span", { class: "book-cover", "aria-hidden": "true" }, h("span", {}, book.id.replace(/^0/, ""), h("small", { text: "IELTS" })))
            : h("span", { class: "book-cover extra", "aria-hidden": "true" }, h("span", {}, "+", h("small", { text: "EXTRA" }))),
          h("span", {}, h("span", { class: "book-title", text: book.title }),
            h("span", { class: "book-meta" },
              h("span", { text: `${tests.length} test${tests.length === 1 ? "" : "s"}` }),
              tests.some(test => test.listening) ? h("span", { text: audio ? `Audio for ${audio} of ${tests.filter(test => test.listening).length}` : "No audio yet" }) : null,
              h("span", { text: [...new Set(tests.map(test => TRACK_NAMES[test.track]))].join(" · ") }))),
          h("span", { class: "book-progress" }, h("span", {}, h("b", { text: `${attempted}/${tests.length}` }), " attempted"),
            h("span", { class: "meter", "aria-hidden": "true" }, h("i", { style: { width: `${tests.length ? (attempted / tests.length) * 100 : 0}%` } })))),
        h("div", { class: "table-wrap" }, h("table", { class: "test-table" },
          h("thead", {}, h("tr", {}, h("th", { text: "Test" }), skills.map(skill => h("th", { text: SKILL_NAMES[skill] })))),
          h("tbody", {}, tests.map(test => h("tr", {},
            h("td", {}, h("a", { href: `#/test/${book.id}/${test.id}`, text: test.title }), test.track === "general" ? h("div", {}, h("span", { class: "badge badge-muted", text: "General Training" })) : null),
            skills.map(skill => skillCell(book, test, skill, history))))))),
        book.note ? h("p", { class: "book-note", text: book.note }) : null);
      rows.push(details);
    });
    total.textContent = `${count} test${count === 1 ? "" : "s"} shown`;
    list.replaceChildren(...rows);
    if (!rows.length) list.append(h("div", { class: "card" }, h("p", { class: "empty-note", text: "No tests match these filters." })));
    const query = new URLSearchParams(Object.entries(state).filter(([, value]) => value !== "all"));
    const hash = `#/practice${query.toString() ? `?${query}` : ""}`;
    // Keep the filters in the address without triggering a re-render.
    if (location.hash !== hash) window.history.replaceState(null, "", hash);
  }
  draw();

  return h("div", {},
    h("div", { class: "page-head" },
      h("div", {}, h("p", { class: "eyebrow", text: "Practice tests" }), h("h1", { text: "Cambridge IELTS library" }),
        h("p", { text: "Pick a test to sit one module, or the full mock test. Listening and Reading are marked automatically; Writing and Speaking are marked by you against the official criteria." }))),
    h("div", { class: "filters" }, skillChips, track, status, total),
    list);
}

function moduleCard(book, test, data, skill, history) {
  const info = test[skill];
  const attempts = history.get(`${book.id}/${test.id}/${skill}`) ?? [];
  const saved = savedExamState(book.id, test.id, skill);
  const facts = [];
  if (skill === "listening") {
    facts.push(`${info.questions} questions in 4 parts`);
    facts.push(info.audio ? `Recording: ${minutes(info.duration)} plus check time` : "No recording yet (practise with the timer only)");
    facts.push(info.keyed >= info.questions ? "Marked automatically" : `Answer key for ${info.keyed} of ${info.questions} questions`);
  } else if (skill === "reading") {
    facts.push(`${info.questions} questions in 3 parts, 60 minutes`);
    facts.push(info.keyed >= info.questions ? "Marked automatically" : `Answer key for ${info.keyed} of ${info.questions} questions`);
  } else if (skill === "writing") {
    facts.push("Task 1 (150+ words) and Task 2 (250+ words), 60 minutes");
    facts.push("Word counter, then mark yourself with the four criteria");
    if (data.writing?.samplePages?.length) facts.push("Model answers to compare with");
  } else {
    facts.push("Parts 1, 2 and 3 with timers, about 14 minutes");
    facts.push("Recorded so you can listen back and mark yourself");
  }
  const bands = attempts.map(attemptBand).filter(Number.isFinite);
  return h("section", { class: "module-card", style: { "--skill": `var(--series-${skill})` } },
    h("header", {}, icon(skill), h("h2", { text: SKILL_NAMES[skill] })),
    h("ul", {}, facts.map(fact => h("li", { text: fact }))),
    attempts.length ? h("p", { class: "tile-note", style: { margin: 0 } }, `${attempts.length} attempt${attempts.length === 1 ? "" : "s"}`, bands.length ? ` · best band ${bandText(Math.max(...bands))}` : "") : null,
    h("div", { class: "actions" },
      h("a", { class: saved ? "btn btn-accent" : "btn btn-primary", href: `#/exam/${book.id}/${test.id}/${skill}` }, icon("play"), saved ? "Resume" : "Start")));
}

export async function renderTest(bookId, testId) {
  const [index, attempts, data] = await Promise.all([loadIndex(), listAttempts(), loadTest(bookId, testId)]);
  const book = index.books.find(item => item.id === bookId);
  const test = book?.tests.find(item => item.id === testId);
  if (!book || !test) throw Object.assign(new Error("Test not found"), { status: 404 });
  const history = attemptsByTest(attempts);
  const mine = attempts.filter(attempt => attempt.book === bookId && attempt.test === testId && attempt.kind === "test");
  const modules = SKILLS.filter(skill => test[skill]);
  const study = [];
  if (data.listening?.transcript?.pages?.length) study.push(["listening-transcript", "Listening transcript"]);
  if (data.listening?.answerPages?.length) study.push(["listening-answers", "Listening answer key"]);
  if (data.reading?.answerPages?.length) study.push(["reading-answers", "Reading answer key"]);
  if (data.writing?.samplePages?.length) study.push(["writing-samples", "Writing model answers"]);

  return h("div", {},
    h("nav", { class: "crumbs" }, h("a", { href: "#/practice" }, icon("arrow-left"), "Practice tests"), h("span", { text: "/" }), h("span", { text: book.title })),
    h("div", { class: "page-head" },
      h("div", {}, h("p", { class: "eyebrow", text: book.title }), h("h1", { text: test.title }),
        h("p", {}, h("span", { class: "badge", text: TRACK_NAMES[test.track] }), book.note ? ` ${book.note}` : ""))),
    modules.length >= 3 ? h("section", { class: "mock-banner" },
      h("div", {}, h("h2", { text: "Full mock test" }),
        h("p", { text: `${modules.map(skill => SKILL_NAMES[skill]).join(", then ")}, back to back under exam conditions, the way test day runs.` })),
      h("a", { class: "btn btn-secondary", href: `#/mock/${book.id}/${test.id}/${modules[0]}` }, icon("play"), "Start the mock test")) : null,
    h("div", { class: "test-hero" }, modules.map(skill => moduleCard(book, test, data, skill, history))),
    h("div", { class: "grid grid-2" },
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h2", { text: "Your attempts" })),
        mine.length ? h("div", { class: "table-wrap" }, h("table", { class: "data" },
          h("thead", {}, h("tr", {}, ["Date", "Module", "Mode", "Score", "Band"].map(text => h("th", { text })))),
          h("tbody", {}, mine.map(attempt => {
            const row = h("tr", { class: "clickable", tabindex: "0" },
              h("td", { text: formatDate(attempt.finishedAt) }),
              h("td", {}, h("span", { class: `skill-dot ${attempt.skill}` }), " ", SKILL_NAMES[attempt.skill]),
              h("td", { text: attempt.mode === "practice" ? "Practice" : "Exam" }),
              h("td", { class: "num", text: attempt.score?.raw !== null && attempt.score?.raw !== undefined ? `${attempt.score.raw}/${attempt.score.max}` : "–" }),
              h("td", { class: "num", text: bandText(attemptBand(attempt)) }));
            const open = () => { location.hash = `#/review/${encodeURIComponent(attempt.id)}`; };
            row.addEventListener("click", open);
            row.addEventListener("keydown", event => { if (event.key === "Enter") open(); });
            return row;
          })))) : h("p", { class: "empty-note", text: "You haven't sat this test yet." })),
      h("section", { class: "card" },
        h("div", { class: "card-head" }, h("h2", { text: "Study material" }), h("p", { text: "Best opened after you've sat the test" })),
        study.length ? h("div", { class: "btn-row" }, study.map(([kind, label]) => h("a", { class: "btn btn-secondary", href: `#/pages/${book.id}/${test.id}/${kind}`, text: label })))
          : h("p", { class: "empty-note", text: "This copy has no transcripts, keys or model answers for this test." }))));
}
