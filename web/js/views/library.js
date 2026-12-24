// Practice tests: the library book by book, and the page of a single test.
import { h, svg, icon, section, pageHead, radioGroup, bandText, minutes, formatDate, words, readJson, writeJson, SKILLS, SKILL_NAMES } from "../util.js";
import { loadIndex, loadTest, listAttempts, getSettings, canAddFolder } from "../api.js";
import { attemptBand } from "../marking.js";
import { savedExamState } from "../exam/runner.js";
import { answered } from "../exam/controls.js";
import { picker } from "../picker.js";
import { studyMaterial } from "./material.js";

const CHOICE = "ielts.practice-selection";

function issues(skill, info) {
  if (!info) return ["Unavailable"];
  const notes = [];
  if (skill === "listening" && !info.audio) notes.push("No audio");
  if (info.keyed < info.questions) notes.push(info.keyed ? `Key ${info.keyed}/${info.questions}` : "No answer key");
  if (skill === "writing" && info.chartMissing) notes.push("No Task 1 chart");
  return notes;
}

/** How far a saved paper got, in words and as a share of the whole. */
function progressOf(saved, info, skill) {
  if (skill === "writing") {
    const written = Object.values(saved.essays ?? {}).reduce((sum, text) => sum + words(text), 0);
    return { progress: `${written} ${written === 1 ? "word" : "words"} written`, share: Math.min(1, written / 400) };
  }
  const done = Object.values(saved.answers ?? {}).filter(answered).length;
  return { progress: `${done} of ${info.questions} answered`, share: done / info.questions };
}

// listAttempts returns newest first. Reuse the same progress and availability on every screen.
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
      label: saved ? "Resume" : history.length ? "Retake" : "Start", saved: Boolean(saved), ...(saved ? progressOf(saved, info, skill) : { share: 0 }),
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
  const unfinished = Boolean(resume) || modules.some(m => m.saved);
  return {
    book, test, data, mine, modules, available, href: `#/test/${base}`,
    start, resume, resumeHref, ready: modules.every(m => !m.notes.length), unfinished, started: unfinished || mine.length > 0,
  };
}

/** Every test in the library, the newest book first and the Originals last. */
export function testItems(index, attempts) {
  return [...index.books].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0)).flatMap(book => book.tests.map(test => testInfo(book, test, attempts)));
}

/** The paper or mock you left most recently. */
export function pendingPractice(items) {
  const drafts = [];
  for (const { book, test, resume, resumeHref, available } of items) {
    if (resumeHref) drafts.push({ book, test, skill: resume.skill, href: resumeHref, mock: true, date: resume.mockDate });
    for (const mod of available) {
      if (mod.saved) drafts.push({ book, test, skill: mod.skill, href: mod.href, date: mod.savedDate });
    }
  }
  return drafts.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0];
}

/** The test to offer: the one you left, or else the one you last chose on the dashboard, or the first that is complete. */
export function testToOffer(items, pending) {
  const last = readJson(CHOICE, null);
  return items.find(item => item.test === pending?.test)
    ?? items.find(item => item.book.id === last?.book && item.test.id === last.test)
    ?? items.find(item => item.ready) ?? items[0];
}

/** Keep the test you choose, so that the dashboard and the practice page open where you left them. */
export const rememberTest = ({ book, test }) => writeJson(CHOICE, { book: book.id, test: test.id });

// --- A book and a test, as the dashboard shows them too --------------------------------------------

/** A book's cover: the one facing out on the dashboard's shelf, and on the book's own pages. */
function bookCover(book) {
  const number = Number(book.id);
  return h("span", { class: "cover", "aria-hidden": "true" },
    svg("svg", { viewBox: "0 0 156 204", preserveAspectRatio: "xMidYMax slice" }, svg("use", { href: "#cover" })),
    h("b", { text: "IELTS" }), h("small", { text: number ? "Academic" : "Originals" }),
    h("strong", {}, number || [book.tests.length, h("i", { text: "tests" })]));
}

/** Its spine: the book's number over a dot for each test, lit once that test is started. */
function bookSpine(book, tests) {
  return h("span", { class: "spine", "aria-hidden": "true" }, h("span", {}, Number(book.id) || [h("span", { text: "Logbook " }), "Originals"]),
    tests.length > 4 ? null : h("span", { class: "spine-tests" }, tests.map(item => h("i", { class: item.started ? "is-started" : null }))));
}

/** The books in the order they stand in: from the first to the newest, and then the Originals. */
export const inShelfOrder = items => [...new Set(items.map(item => item.book))].sort((a, b) => (Number(a.id) || Infinity) - (Number(b.id) || Infinity));

/** The library as a shelf of spines, the chosen book facing out. */
export function bookShelf(books, items, current, onPick) {
  const shelf = radioGroup("Books on the shelf", books.map(book =>
    [book.id, [bookSpine(book, items.filter(item => item.book === book)), bookCover(book)]]),
  current, id => { shelf.show(id); onPick(id); }, "shelf");
  books.forEach((book, i) => {
    const started = items.filter(item => item.book === book && item.started).length;
    const button = shelf.children[i];
    button.title = started ? `${book.title}, ${started} of ${book.tests.length} tests started` : book.title;
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("is-original", !Number(book.id));
  });
  // Where the shelf is too narrow for every book, it scrolls and fades out on the side that has more.
  const fade = () => {
    const more = shelf.scrollWidth - shelf.clientWidth - shelf.scrollLeft;
    shelf.style.setProperty("--fade-left", shelf.scrollLeft > 2 ? "28px" : "0px");
    shelf.style.setProperty("--fade-right", more > 2 ? "28px" : "0px");
  };
  // One book closes while another opens, so work out where the open one will end up instead of measuring it on the way.
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  shelf.show = (id, behavior = still.matches ? "instant" : "smooth") => {
    if (id) shelf.mark(id);
    const style = getComputedStyle(shelf);
    const [closed, open, gap, pad] = ["--closed", "--open", "column-gap", "padding-left"].map(name => parseFloat(style.getPropertyValue(name)));
    const place = [...shelf.children].findIndex(button => button.getAttribute("aria-checked") === "true");
    shelf.scrollTo({ left: pad + place * (closed + gap) - (shelf.clientWidth - open) / 2, behavior });
  };
  shelf.addEventListener("scroll", fade, { passive: true });
  new ResizeObserver(() => { shelf.show(null, "instant"); fade(); }).observe(shelf);
  return shelf;
}

/** How long a paper takes. Listening includes the time to check your answers. */
export function paperTime(skill, test) {
  const audio = test.listening?.duration;
  if (skill === "listening") return audio ? minutes(audio + (Number(getSettings().listeningCheckMinutes) || 2) * 60) : "Audio";
  return skill === "speaking" ? "11–14 min" : "60 min";
}

/** The question types in a Listening or Reading paper, the most common first. */
export function questionTypes(info, index) {
  const counts = {};
  for (const [type, count] of Object.entries(info?.typeCounts ?? {})) {
    const name = (index.questionTypes[type] ?? type).replace(/ \(.*/, "");
    counts[name] = (counts[name] ?? 0) + count;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}

/** What is in a paper, in up to four lines: its subjects where the library names them, or else its parts or question types. */
function paperLines(skill, { test, data }, index) {
  if (skill === "writing") return [["Task 1 report", "150+ words"], ["Task 2 essay", "250+ words"], ["Time to spend", "20 + 40 min"], ["Marks", "Task 2 counts double"]];
  const subjects = test.topics?.[skill] ?? (skill === "reading" ? data?.reading?.passages?.map(part => part.title) : null);
  if (skill === "speaking") {
    // The library names a subject for the interview and two for the discussion.
    return subjects ? [[subjects[0], "Part 1"], ["A talk from a cue card", "Part 2"], ...subjects.slice(1, 3).map(subject => [subject, "Part 3"])]
      : [["Interview", "4–5 min"], ["Time to prepare", "1 min"], ["Long turn", "Up to 2 min"], ["Discussion", "4–5 min"]];
  }
  if (subjects?.every(Boolean)) {
    const all = subjects.length === (skill === "reading" ? 3 : 4);
    return [...subjects.map((subject, i) => [subject, all ? `Part ${i + 1}` : ""]), ...skill === "reading" ? [["Time for each part", "20 min"]] : []];
  }
  const lines = questionTypes(test[skill], index);
  if (lines.length > 4) {
    const rest = lines.splice(3);
    lines.push([`${rest.length} other types`, rest.reduce((sum, [, count]) => sum + count, 0)]);
  }
  return lines;
}

const listOf = lines => h("ul", {}, lines.map(([name, value]) => h("li", {}, h("span", { text: name }), h("span", { text: value }))));

/** One paper of a test: what is in it, how far you got and the way in. The line above it fills as you answer. */
export function paperColumn(item, mod, index) {
  const { skill, info, notes, count, best, progress } = mod;
  const amount = info.questions ? `${info.questions} questions` : skill === "writing" ? "2 tasks" : "3 parts";
  // The test's own page already says what is missing from it.
  const check = notes.length > 0 && !item.data;
  const action = check ? "Check details" : mod.label;
  const state = notes[0] ?? progress ?? (best !== null ? `Best band ${bandText(best)}` : count ? `${count} ${count === 1 ? "attempt" : "attempts"}` : null);
  return h("article", { class: "start-paper", style: { "--skill": `var(--series-${skill})`, "--done": count ? 1 : mod.share } },
    h("header", {}, icon(skill), h("h3", { text: SKILL_NAMES[skill] }), h("small", { text: `${amount} · ${paperTime(skill, item.test)}` })),
    listOf(paperLines(skill, item, index)),
    h("footer", {}, h("a", { href: check ? item.href : mod.href,
      "aria-label": `${action} ${SKILL_NAMES[skill]}, ${item.book.title}, ${item.test.title}` }, action, icon("arrow-right")),
      state ? h("span", { text: state }) : null));
}

/** Start a full mock test or go on with one, how long that takes, and one more link. */
export function mockActions(item, link) {
  const { test, start, resume, resumeHref } = item;
  const audio = test.listening?.duration;
  // A mock adds two minutes to check Listening answers, an hour each for Reading and Writing, and up to 14 minutes for Speaking.
  const length = resumeHref ? `Paused at ${SKILL_NAMES[resume.skill]}` : audio ? `About ${minutes(audio + 136 * 60)}` : null;
  return [h("a", { class: "btn start-cta", href: resumeHref || start }, resumeHref ? "Resume mock" : "Start mock test", icon("arrow-right")),
    h("div", { class: "start-about" }, length ? h("span", { text: length }) : null, link)];
}

// --- Practice tests --------------------------------------------------------------------------------

// A direct link to one paper. Its ring fills as you answer and then holds your best band.
function paperLink(item, mod, ...text) {
  const { skill, info, saved, label, href, count, best, share, notes } = mod;
  const name = SKILL_NAMES[skill];
  const done = count && !saved;
  const state = !info ? "unavailable" : saved ? mod.progress
    : count ? (best === null ? `${count} ${count === 1 ? "attempt" : "attempts"}, not scored` : `best band ${bandText(best)}`) : null;
  const about = [state, ...info ? notes : []].filter(Boolean).join(", ");
  const kind = !info ? " is-off" : saved ? " is-saved" : done ? " is-done" : "";
  const props = {
    class: `module-row${kind}`, style: { "--skill": `var(--series-${skill})`, "--pic": `var(--pic-${skill})`, "--share": share },
    title: `${info ? `${label} ` : ""}${name}${about ? `: ${about}` : ""}`,
  };
  const mark = h("span", { class: "ring" }, done ? best === null ? icon("check") : bandText(best) : null,
    info && notes.length ? h("i", {}, "!") : null);
  if (!info) return h("span", props, mark, ...text);
  return h("a", { ...props, href, "aria-label": `${label} ${name}, ${item.book.title}, ${item.test.title}${about ? `, ${about}` : ""}` }, mark, ...text);
}

const titleLink = ({ book, test, href }) =>
  h("a", { class: "test-title", href, "aria-label": `${book.title}, ${test.title}, details and study material`, text: test.title });

function mockLink({ book, test, href, start, ready, resumeHref }) {
  const resume = ready && resumeHref;
  // Show the missing-material warning before a timed mock starts.
  const action = resume ? "Resume mock" : start && ready ? "Full mock" : "Check details";
  return h("a", { class: `test-mock${resume ? " is-paused" : ""}`, href: resume || (ready && start) || href, title: action,
    "aria-label": `${action}, ${book.title}, ${test.title}` }, h("span", { text: action }));
}

/** A test as one line, made once: a search or another view of the shelf rearranges the same lines. */
function testLine(item, skills, index) {
  const one = skills.length === 1 && skills[0];
  const line = item.line ??= h("li", { class: "test-line" }, titleLink(item),
    h("span", { class: "module-list" }, item.modules.filter(m => skills.includes(m.skill))
      .map(mod => paperLink(item, mod, one ? h("span", { text: mod.label }) : null))),
    one ? null : mockLink(item));
  // The subject you searched for, or else what the chosen paper holds. Without a choice, an Original goes by its passages.
  const topics = item.test.topics?.[one || "reading"];
  const about = item.topic ?? (topics ? topics.join(" · ") : one ? questionTypes(item.test[one], index).map(([name]) => name).join(", ") : "");
  line.querySelector(".test-topic")?.remove();
  if (about) line.firstChild.after(h("small", { class: "test-topic", text: about, title: about }));
  return line;
}

const testList = (tests, skills, index) =>
  h("ul", { class: `test-list${tests[0].book.tests.length > 4 ? " is-long" : ""}` }, tests.map(item => testLine(item, skills, index)));

const countOf = (count, name) => `${count} ${name}${count === 1 ? "" : "s"}`;
const doneOf = (tests, skills) => {
  const all = tests.flatMap(item => item.available.filter(m => skills.includes(m.skill)));
  const done = all.filter(m => m.count).length;
  return done ? `${done} of ${all.length}` : null;
};

const bookHref = (book, skills) => `#/practice?book=${book.id}${skills.length === 1 ? `&skill=${skills[0]}` : ""}`;

/** One book among the others: its spine, and a line for each test. */
function bookBlock(book, tests, skills, index) {
  const done = doneOf(tests, skills);
  return h("section", { class: "book", "aria-label": book.title, style: { "--tests": tests.length } }, bookSpine(book, tests),
    h("header", {}, h("h2", {}, h("a", { href: bookHref(book, skills), title: book.note }, book.title, book.note ? icon("info") : null)),
      done ? h("small", {}, done, h("span", { text: " done" })) : null),
    testList(tests, skills, index));
}

/** Originals among the other books: too many tests for a spine's height, so its cover stands beside them. */
function originalsBlock(book, tests, skills, index) {
  const done = doneOf(tests, skills);
  return h("section", { class: "book-page", "aria-label": book.title }, bookCover(book),
    h("header", {}, h("h2", {}, h("a", { href: bookHref(book, skills) }, book.title)),
      h("small", { text: [countOf(tests.length, "test"), done && `${done} papers done`].filter(Boolean).join(" · ") })),
    testList(tests, skills, index));
}

/** A test in its open book: its papers, with every question type in them. */
function testColumn(item, skills, index) {
  return h("article", { class: "book-test", "aria-label": `${item.book.title}, ${item.test.title}` },
    h("header", {}, h("h3", {}, titleLink(item)), skills.length > 1 ? mockLink(item) : null),
    item.modules.filter(m => skills.includes(m.skill)).map(mod => h("div", { class: "book-paper" },
      paperLink(item, mod, h("span", { class: "paper-name" }, h("b", { text: SKILL_NAMES[mod.skill] }), h("small", { text: paperTime(mod.skill, item.test) })),
        mod.info ? h("span", { class: "paper-go" }, mod.label, icon("arrow-right")) : null),
      mod.info?.typeCounts ? listOf(questionTypes(mod.info, index)) : null)));
}

/**
 * The shelf, with the book that faces out open below it. Links can also ask for a single skill (?skill=reading), for
 * the tests you left unfinished (?status=active), or for every book at once (?book=all).
 */
export async function renderLibrary(params) {
  const [index, attempts] = await Promise.all([loadIndex(), listAttempts()]);
  const items = testItems(index, attempts);
  const books = inShelfOrder(items);
  const pending = pendingPractice(items);
  const unfinished = items.filter(item => item.unfinished);
  const skill = SKILLS.find(name => name === params.get("skill"));
  const skills = skill ? [skill] : SKILLS;
  const active = params.get("status") === "active" && unfinished.length > 0;
  const find = id => books.find(book => book.id === id);
  // The page opens on the book you last picked, or on all of them if you last asked for those.
  const asked = params.get("book"), last = readJson(CHOICE, null);
  if (asked === "all") writeJson(CHOICE, { ...last, all: true });
  let open = find(asked) ?? (active || asked === "all" || last?.all ? null : find(last?.book) ?? testToOffer(items, pending)?.book);

  const title = h("h2");
  const facts = h("p", { class: "shelf-facts", role: "status" });
  const all = h("a", { class: "start-details", href: `#/practice?book=all${skill ? `&skill=${skill}` : ""}` }, "All books", icon("right"));
  const shelf = bookShelf(books, items, open?.id, id => {
    open = find(id);
    const tests = items.filter(item => item.book === open);
    rememberTest(tests.find(item => last?.book === id && item.test.id === last.test) ?? tests[0]);
    draw();
  });
  const note = h("p");
  const search = h("input", { type: "search", placeholder: "Search topics or chart types",
    "aria-label": "Search Originals topics", value: params.get("q") ?? "", oninput: () => draw() });
  const searchBox = h("label", { class: "search-box" }, icon("search"), search);
  const allSkills = skill && h("a", { class: "text-link", text: "Show all skills" });
  const about = h("div", { class: "book-about" }, note, searchBox, allSkills);
  const list = h("div", { class: "practice-books", dataset: { skill: skill ?? "all" } });

  function draw() {
    searchBox.hidden = !open?.tests.some(test => test.topics);
    if (searchBox.hidden) search.value = "";
    const term = search.value.trim().toLowerCase();
    const tests = items.filter(item => {
      if (open ? item.book !== open : active && !item.unfinished) return false;
      const topics = item.test.topics ?? {};
      item.topic = term ? (skill ? topics[skill] ?? [] : Object.values(topics).flat()).find(label => label.toLowerCase().includes(term)) : null;
      return (!term || item.topic) && item.available.some(mod => skills.includes(mod.skill));
    });
    const own = tests.filter(item => !Number(item.book.id)).length;
    const audio = open && skills.includes("listening") && tests.reduce((sum, item) => sum + (item.test.listening?.duration ?? 0), 0);
    const done = doneOf(tests, skills);
    title.textContent = open ? open.title : active ? "Unfinished tests" : "All books";
    facts.replaceChildren(...[open || active ? countOf(tests.length, "test") : `${countOf(tests.length - own, "Cambridge test")}${own ? ` and ${own} Originals` : ""}`,
      audio ? `${minutes(audio)} of recordings` : null, done && !active ? `${done} papers done` : null].filter(Boolean).map(text => h("span", { text })));
    all.hidden = books.length < 2 || !(open || active);
    note.textContent = skill ? `${SKILL_NAMES[skill]} papers only.` : open?.note ?? "";
    if (allSkills) allSkills.href = open ? `#/practice?book=${open.id}` : active ? "#/practice?status=active" : "#/practice?book=all";
    about.hidden = !note.textContent && searchBox.hidden;

    if (!tests.length) list.replaceChildren(h("p", { class: "empty-note", text: term ? "No matching topics. Try a shorter search." : "This book has no such papers." }));
    else if (open) list.replaceChildren(open.tests.length > 4 ? testList(tests, skills, index) : h("div", { class: "book-tests" }, tests.map(item => testColumn(item, skills, index))));
    else {
      const blocks = books.map(book => [book, tests.filter(item => item.book === book)]).filter(([, some]) => some.length);
      list.replaceChildren(h("div", { class: "books" }, blocks.filter(([book]) => Number(book.id)).map(([book, some]) => bookBlock(book, some, skills, index))),
        ...blocks.filter(([book]) => !Number(book.id)).map(([book, some]) => originalsBlock(book, some, skills, index)));
    }
    // The page stays up while the next one loads, whose address is not its to change.
    const query = new URLSearchParams(open ? { book: open.id } : active ? { status: "active" } : { book: "all" });
    if (skill) query.set("skill", skill);
    if (term) query.set("q", search.value.trim());
    if (location.hash.split("?")[0] === "#/practice") window.history.replaceState(null, "", `#/practice?${query}`);
  }
  draw();

  const attempted = items.filter(item => item.mine.length).length;
  const papers = items.flatMap(item => item.available).filter(mod => mod.count).length;
  const several = unfinished.length > 1;
  return h("div", { class: "practice" },
    pageHead("Practice tests", "Pick a book, then take one paper or a full mock.",
      attempted ? h("span", { class: "page-facts" }, h("b", { text: attempted }), ` of ${items.length} tests`,
        h("span", {}, " · ", h("b", { text: papers }), ` ${papers === 1 ? "paper" : "papers"} done`)) : null,
      several || pending ? h("a", { class: "btn btn-primary", href: several ? "#/practice?status=active" : pending.href,
        title: several ? "Show your unfinished tests" : `${pending.book.title} · ${pending.test.title}` }, icon("play"),
      h("span", {}, "Resume", h("span", { text: several ? " practice" : pending.mock ? " mock" : ` ${SKILL_NAMES[pending.skill]}` }), several ? ` (${unfinished.length})` : null)) : null),
    h("section", { class: "start-mock signature shelf-panel", "aria-label": "Bookshelf" }, h("div", { class: "start-choice" }, title, facts, all), shelf),
    about, list,
    canAddFolder() ? h("div", { class: "notice practice-more" }, icon("practice"),
      h("p", {}, h("b", { text: "Have the full library on this computer?" }),
        " Open its folder to add the Cambridge tests and Writing samples. Nothing is uploaded."),
      h("a", { class: "btn btn-small btn-secondary", href: "#/connect", text: "Open your library folder" })) : null);
}

// --- One test --------------------------------------------------------------------------------------

const listLine = (skill, ...parts) => h("li", { style: { "--skill": `var(--series-${skill})` } }, icon(skill), ...parts);

function attemptsList(attempts) {
  return section("Your attempts", null, null, attempts.length ? h("ul", { class: "short-list" }, attempts.map(attempt => {
    const raw = attempt.score?.raw, band = attemptBand(attempt);
    const mode = attempt.mock ? "Mock" : attempt.mode === "practice" ? "Practice" : "Exam";
    return listLine(attempt.skill, h("a", { href: `#/review/${encodeURIComponent(attempt.id)}`, text: SKILL_NAMES[attempt.skill] }),
      h("small", { text: [formatDate(attempt.finishedAt), mode, Number.isFinite(raw) ? `${raw}/${attempt.score.max}` : null].filter(Boolean).join(" · ") }),
      h("b", { text: Number.isFinite(band) ? `Band ${bandText(band)}` : ["writing", "speaking"].includes(attempt.skill) ? "Mark it" : "Review" }));
  })) : h("p", { class: "empty-note", text: "Your results will appear here when you submit a paper." }));
}

/** How each paper runs, and who marks it. */
function paperNotes(item) {
  const { data } = item;
  const auto = ({ keyed, questions }) => keyed >= questions ? "Marked for you" : `${keyed} of ${questions} marked for you`;
  const about = {
    listening: info => ["The recording plays once", auto(info)],
    reading: info => ["Text and questions side by side", auto(info)],
    writing: () => [data.writing?.tasks?.some(task => task.redrawn) ? "Task 1 uses a redrawn figure" : "Your words are counted as you write", "You mark it"],
    speaking: () => ["A virtual examiner asks, you record", "You mark it"],
  };
  return section("Good to know", null, null, h("ul", { class: "short-list" }, item.available.map(({ skill, info }) => {
    const [text, marking] = about[skill](info);
    return listLine(skill, text, h("small", { text: marking }));
  })));
}

/** The book's other tests: side by side, or in a list where there are too many. */
function testSwitch(book, test, attempts) {
  if (book.tests.length > 4) {
    const started = new Set(book.tests.filter(other => testInfo(book, other, attempts).started).map(({ id }) => id));
    const control = picker("Test", book.tests.map(({ id, title }) => [id, title]), test.id,
      id => { location.hash = `#/test/${book.id}/${id}`; }, { started });
    const at = book.tests.indexOf(test);
    const step = (other, text) => other ? h("a", { href: `#/test/${book.id}/${other.id}`, text }) : null;
    return h("div", { class: "start-tests", role: "group", "aria-label": "Test" }, control, step(book.tests[at - 1], "Previous"), step(book.tests[at + 1], "Next"));
  }
  return h("nav", { class: "start-tests", "aria-label": `Tests in ${book.title}` }, book.tests.map(({ id, title }) =>
    h("a", { href: `#/test/${book.id}/${id}`, "aria-current": id === test.id ? "page" : null, text: title })));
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
  const material = studyMaterial(data);
  const study = section("Study material", null, null, material.length ? h("ul", { class: "short-list" }, material.map(({ skill, kind, title, size }) =>
    listLine(skill, h("a", { href: `#/material/${book.id}/${test.id}/${kind}`, text: title }), h("small", { text: size }))))
    : h("p", { class: "empty-note", text: "This copy has no transcript, answer keys or example answers for this test." }));
  const mine = attemptsList(item.mine);

  return h("div", { class: "practice test-page" },
    h("nav", { class: "crumbs", "aria-label": "Practice tests" },
      h("a", { href: "#/practice" }, icon("arrow-left"), "Practice tests"), "/",
      h("a", { href: `#/practice?book=${book.id}`, text: book.title })),
    h("section", { class: "start-mock signature" },
      h("div", { class: "start-choice" }, h("h1", { text: `${book.title} · ${test.title}` }),
        testSwitch(book, test, attempts),
        item.ready && item.start ? h("div", { class: "btn-row" }, mockActions(item, item.resume
          ? h("a", { class: "start-details", href: item.start }, "Start a new mock", icon("right"))
          : h("span", { text: "All four papers in exam order" }))) : null),
      bookCover(book)),
    notes.length ? h("div", { class: "notice notice-warn", role: "status" }, icon("alert"),
      h("div", {}, h("strong", { text: "Full mock unavailable" }), notes.map(text => h("p", { text })),
        item.available.length ? h("p", { text: "You can still practise the available skills individually." }) : null)) : null,
    h("section", { class: "start-inside" },
      h("header", {}, h("h2", { text: `Inside ${test.title}` }), h("p", { text: book.note ?? "Take the papers in this order as a mock, or one at a time." })),
      h("div", { class: "start-papers" }, item.available.map(mod => paperColumn(item, mod, index)))),
    h("div", { class: "short-lists" }, item.mine.length ? [mine, study] : study, paperNotes(item), item.mine.length ? null : mine));
}
