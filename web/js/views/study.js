// Study material: Writing samples to practise. Task 1 reports (a chart, table, map or process, with a
// model answer) and Task 2 essay questions (with a candidate's sample answer). Write your own answer
// against the clock, then compare it with the sample. Drafts stay in this browser. The list is for picking
// a question and never shows an answer: a report's card is its figure, an essay's card its title.
import { h, icon, blank, pageHead, words, clock, readJson, writeJson, toast, localDay } from "../util.js";
import { loadSamples, libraryUrl, saveAttempt, saveWarning } from "../api.js";
import { enlargeFigure } from "../exam/paper.js";

const STORE = "ielts.writing-samples.v1";
const TASKS = {
  "task-1": {
    key: "task1", number: 1, noun: "Report", plural: "reports", minutes: 20, minWords: 150, answerName: "Model answer",
    title: "Task 1 · Reports",
    instructions: ["Summarise the information by selecting and reporting the main features, and make comparisons where relevant."],
  },
  "task-2": {
    key: "task2", number: 2, noun: "Essay", plural: "essays", minutes: 40, minWords: 250, answerName: "Sample answer",
    title: "Task 2 · Essays",
    instructions: ["Give reasons for your answer and include any relevant examples from your own knowledge or experience."],
    types: ["Agree or disagree", "Compare or choose", "Advantages and disadvantages", "Direct question"],
  },
};

const TIPS = {
  "Line graph": ["Describe the overall trend first, then the biggest changes.", "Group lines that move together instead of describing each one in turn.", "Anchor each change in time: from 1990 to 2000, over the period, by 2010."],
  "Bar chart": ["Compare the highest and lowest bars and any striking gaps.", "Group categories that behave alike.", "Quote figures selectively: not every bar needs a number."],
  "Pie chart": ["Lead with the largest and smallest shares.", "With more than one chart, say which shares grew and which shrank.", "Use proportions: a quarter, just over half, the majority."],
  "Table": ["Pick out the highest, lowest and most unusual figures rather than listing every cell.", "Compare the rows or columns that tell a story.", "Round where it helps: roughly, just under, about."],
  "Map": ["Place each feature with direction words: north of, next to, opposite.", "Say what was added, removed or moved, or how the two sites differ.", "Use the passive for changes: was replaced by, has been extended."],
  "Process or diagram": ["Say in your overview how many stages there are and where the process starts and ends.", "Follow the order with sequencers: first, then, once, finally.", "Use the passive for man-made processes: is collected, is heated."],
  "Agree or disagree": ["Say how far you agree in the introduction and keep that view to the end.", "Give two or three reasons, each in its own paragraph.", "Acknowledge the other side briefly if it strengthens your case."],
  "Compare or choose": ["Explain both options fairly before you choose.", "Make your preference clear and give reasons for it.", "Use comparative language: whereas, by contrast, more … than."],
  "Advantages and disadvantages": ["Give a paragraph to each side.", "Support each point with an example or a consequence.", "If the task asks for your view, say which side outweighs the other."],
  "Direct question": ["Underline every question in the task and answer each one.", "Give each answer its own paragraph.", "Support your answers with specific examples."],
};

const STRUCTURE = {
  1: [["Introduction", "Say what the figure shows, in your own words."], ["Overview", "Two or three main features or trends."], ["Details", "Key figures for the first group of features."], ["Details", "Key figures for the rest, with comparisons."]],
  2: [["Introduction", "Paraphrase the question and give your position."], ["Body 1", "One main idea, explained and supported."], ["Body 2", "A second idea, or the other side."], ["Conclusion", "Restate your view in fresh words."]],
};

const CHECKS = {
  1: ["Opens by saying what the figure shows, in my own words", "Gives an overview of the main trends or differences", "Supports the key features with figures", "Makes comparisons where relevant", "Reports the data without opinions or reasons"],
  2: ["Answers every part of the question", "States a clear position early and keeps to it", "Gives each body paragraph one main idea", "Supports ideas with reasons and examples", "Ends with a conclusion that sums up my view"],
};

const LINKING = ["in conclusion", "to sum up", "to conclude", "in summary", "overall", "on the other hand", "in contrast", "by contrast", "on the contrary",
  "however", "whereas", "although", "even though", "though", "nevertheless", "nonetheless", "despite", "in spite of", "conversely", "while", "whilst",
  "similarly", "likewise", "in the same way", "moreover", "furthermore", "in addition", "additionally", "besides", "as well as", "also",
  "therefore", "thus", "hence", "consequently", "as a result", "because of", "because", "since", "due to", "owing to", "so that",
  "for example", "for instance", "such as", "in particular", "particularly", "especially", "in other words", "namely",
  "first of all", "firstly", "secondly", "second of all", "thirdly", "finally", "lastly", "first", "next", "then", "after that", "afterwards",
  "subsequently", "meanwhile", "once", "following this", "compared with", "compared to", "in comparison"];
const DATA_WORDS = String.raw`(?:increas(?:e[sd]?|ing)|ris(?:e[sn]?|ing)|rose|gr(?:ow|ew|own|owing|ows|owth)|climb(?:s|ed|ing)?|soar(?:s|ed|ing)?|surg(?:e[sd]?|ing)|jump(?:s|ed)?|peak(?:s|ed)?|decreas(?:e[sd]?|ing)|declin(?:e[sd]?|ing)|fall(?:s|ing|en)?|fell|drop(?:s|ped|ping)?|dip(?:s|ped)?|plummet(?:s|ed|ing)?|plung(?:e[sd]?|ing)|slump(?:s|ed)?|fluctuat(?:e[sd]?|ing|ions?)|stabili[sz](?:e[sd]?|ing)|level(?:led|ed)? off|doubl(?:e[sd]?|ing)|tripl(?:e[sd]?|ing)|halv(?:e[sd]?|ing)|steady|steadily|stable|constant|gradual(?:ly)?|slight(?:ly)?|sharp(?:ly)?|significant(?:ly)?|dramatic(?:ally)?|considerabl[ey]|rapid(?:ly)?|marginal(?:ly)?|substantial(?:ly)?|approximately|roughly|nearly|almost|just (?:over|under)|the (?:highest|lowest|largest|smallest|majority)|a (?:minority|quarter|third|half)|twice as|three times)`;
const OPINION = String.raw`(?:I (?:(?:strongly|firmly|really|do not|don't|can ?not|cannot|completely|partly|would|must) )*(?:believe|think|agree|disagree|prefer|feel|support|oppose|choose|recommend)|in my (?:opinion|view)|(?:from )?my point of view|personally|it seems to me|to my mind|I am (?:convinced|sure|certain))`;

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LINKING_RE = new RegExp(`\\b(?:${LINKING.map(escape).join("|")})\\b`, "gi");
const PATTERNS = {
  linking: LINKING_RE,
  data: new RegExp(`\\b${DATA_WORDS}\\b`, "gi"),
  opinion: new RegExp(`\\b${OPINION}\\b`, "gi"),
};

// --- Practice saved in this browser -----------------------------------------------------------

const allPractice = () => readJson(STORE, {});
const practiceOf = key => allPractice()[key] ?? {};
function savePractice(key, changes) {
  const all = allPractice();
  all[key] = { ...all[key], ...changes, updatedAt: new Date().toISOString() };
  return writeJson(STORE, all);
}
function statusOf(entry) {
  if (entry?.done) return "done";
  return words(entry?.text) ? "draft" : "new";
}
const STATUS_LABEL = { done: "Done", draft: "In progress", new: "Not started" };

/** Done and in-progress counts for each task, and the draft touched most recently. */
export function writingProgress() {
  const out = { "task-1": { done: 0, draft: 0 }, "task-2": { done: 0, draft: 0 }, last: null };
  for (const [key, entry] of Object.entries(allPractice())) {
    const [taskId, id] = key.split("/");
    const status = statusOf(entry);
    if (!out[taskId] || status === "new") continue;
    out[taskId][status] += 1;
    if (status === "draft" && (entry.updatedAt ?? "") >= (out.last?.updatedAt ?? "")) out.last = { taskId, id, updatedAt: entry.updatedAt ?? "" };
  }
  return out;
}

function typesOf(task, sample) {
  if (task.number === 2) return [sample.type];
  return sample.kinds.length > 1 ? [...sample.kinds, "Mixed"] : sample.kinds;
}
/** "Bar chart, pie chart and line graph" */
const kindsLabel = kinds => kinds.map((kind, at) => at ? kind.toLowerCase() : kind).join(", ").replace(/, ([^,]*)$/, " and $1");
/** "Bar, pie and line": short enough for one line under any figure. */
const shortLabel = kinds => kinds.length > 1 ? kindsLabel(kinds.map(kind => kind === "Process or diagram" ? "Diagram" : kind.split(" ")[0])) : kinds[0];
const typeLabel = (task, sample) => task.number === 2 ? sample.type : kindsLabel(sample.kinds);
const sampleTitle = (task, sample) => task.number === 2 ? sample.title : kindsLabel(sample.kinds);

function statusBadge(status) {
  if (status === "new") return null;
  return h("span", { class: `badge ${status === "done" ? "badge-good" : "badge-warn"}` }, icon(status === "done" ? "check" : "edit"), STATUS_LABEL[status]);
}

function missing() {
  return blank("study", h("h1", { text: "Writing samples" }),
    "This copy of the library has no Writing samples. Rebuild it with python tools/build_library.py.");
}

// --- The list ---------------------------------------------------------------------------------

// A figure is a drawing that the browser takes a while to read, so each stays ready for the next search or visit.
const thumbs = new WeakMap();
function thumb(sample) {
  if (!thumbs.has(sample)) {
    const { src, w, h: height } = sample.figure;
    // One that couldn't be loaded is made anew, and so tried again.
    thumbs.set(sample, h("span", { class: "sample-thumb" },
      h("img", { src: libraryUrl(src), alt: "", loading: "lazy", decoding: "async", width: w, height, onerror: () => thumbs.delete(sample) })));
  }
  return thumbs.get(sample);
}

/** A question to pick. A report is its figure, an essay its title, each with its number and how far you are with it. */
function sampleCard(taskId, task, sample, status) {
  const started = status !== "new";
  const props = { class: "sample-card", href: `#/study/${taskId}/${sample.id}`, "data-status": status,
    "aria-label": `${task.noun} ${sample.id}: ${sampleTitle(task, sample)}${started ? `, ${STATUS_LABEL[status].toLowerCase()}` : ""}` };
  const title = sampleTitle(task, sample);
  const line = [h("b", { text: String(sample.id) }), h("span", { text: task.number === 1 ? shortLabel(sample.kinds) : title, title }),
    started ? h("i", { class: "sample-mark", title: STATUS_LABEL[status] }, icon(status === "done" ? "check" : "edit")) : null];
  return h("a", props, task.number === 1 ? [thumb(sample), h("span", { class: "sample-line" }, line)] : line);
}

const wordsIn = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export async function renderStudy(params) {
  const data = await loadSamples();
  if (!data) return missing();
  const state = { task: TASKS[params.get("task")] ? params.get("task") : "task-1", q: params.get("q") ?? "" };
  const practice = allPractice();
  const statusIn = (taskId, sample) => statusOf(practice[`${taskId}/${sample.id}`]);
  const progress = writingProgress(), last = progress.last;
  const done = progress["task-1"].done + progress["task-2"].done;

  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Writing task" }, Object.entries(TASKS).map(([taskId, task]) =>
    h("button", { type: "button", value: taskId, class: "study-tab", onclick: () => { state.task = taskId; draw(); } }, task.title,
      h("small", { style: { minWidth: `${String(data[task.key].length).length}ch` } }))));
  const search = h("input", { type: "search", placeholder: "Search by type or topic", "aria-label": "Search by type or topic", value: state.q });
  const random = h("button", { class: "btn btn-secondary", type: "button" }, icon("shuffle"), "Random task");
  const list = h("div", { class: "sample-list" });
  const found = h("p", { class: "visually-hidden", role: "status" });
  let visible = [];

  /** The questions that have every word you typed, or a word that starts with it, in their text or type: "pie" finds the pie charts. */
  const matching = task => {
    const terms = wordsIn(state.q);
    return data[task.key].filter(sample => {
      const text = ` ${wordsIn([sample.title, sample.prompt, ...typesOf(task, sample)].join(" ")).join(" ")}`;
      return terms.every(term => text.includes(` ${term}`));
    });
  };

  function draw() {
    const task = TASKS[state.task];
    // Each tab counts what the search finds in it, so you see when the other task has more.
    let elsewhere = "";
    for (const button of tabs.children) {
      const { plural } = TASKS[button.value], samples = matching(TASKS[button.value]);
      if (button.value === state.task) visible = samples;
      else if (samples.length) elsewhere = `, but ${samples.length} ${samples.length === 1 ? plural.slice(0, -1) : plural} ${samples.length === 1 ? "does" : "do"}`;
      button.setAttribute("aria-pressed", String(button.value === state.task));
      button.lastChild.textContent = samples.length;
    }
    const cards = samples => samples.map(sample => sampleCard(state.task, task, sample, statusIn(state.task, sample)));
    list.classList.toggle("is-index", task.number === 2);
    if (!visible.length) list.replaceChildren(h("p", { class: "empty-note", text: `No ${task.plural} match${elsewhere || `. Try another word, such as ${task.number === 1 ? "map or transport" : "travel or children"}`}.` }));
    else if (task.number === 1) list.replaceChildren(...cards(visible));
    // The essays read as an index, under a heading for each type.
    else list.replaceChildren(...task.types.map(type => [type, visible.filter(sample => sample.type === type)]).filter(([, group]) => group.length)
      .map(([type, group]) => h("section", {}, h("h2", {}, type, h("small", { text: `${group.length} ${group.length === 1 ? "essay" : "essays"}` })), h("div", {}, cards(group)))));
    const query = new URLSearchParams(Object.entries(state).filter(([, value]) => value && value !== "task-1")).toString();
    found.textContent = state.q.trim() ? `${visible.length} of ${data[task.key].length} ${task.plural}` : "";
    // The list stays up while the next page loads, whose address is not its to change.
    const [page] = location.hash.split("?"), hash = `#/study${query ? `?${query}` : ""}`;
    if (page === "#/study" && location.hash !== hash) history.replaceState(null, "", hash);
  }

  let typing;
  search.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => { if (search.isConnected) { state.q = search.value; draw(); } }, 150);
  });
  random.addEventListener("click", () => {
    const pool = visible.length ? visible : data[TASKS[state.task].key];
    const fresh = pool.filter(sample => statusIn(state.task, sample) !== "done");
    const pick = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))];
    location.hash = `#/study/${state.task}/${pick.id}`;
  });
  draw();

  return h("div", { class: "study" },
    pageHead("Writing samples", "Write against the clock, then compare your answer with the sample.",
      done ? h("span", { class: "page-facts" }, h("b", { text: done }), ` of ${data.task1.length + data.task2.length} done`) : null,
      last && TASKS[last.taskId] ? h("a", { class: "btn btn-primary", href: `#/study/${last.taskId}/${last.id}` }, icon("play"), `Resume ${TASKS[last.taskId].noun.toLowerCase()} ${last.id}`) : null,
      random),
    h("div", { class: "tab-bar" }, tabs, h("label", { class: "search-box" }, icon("search"), search)),
    found, list);
}

// --- One sample -------------------------------------------------------------------------------

/** Text with the matches of the chosen patterns wrapped in <mark>. */
function marked(text, kinds) {
  const active = kinds.filter(kind => PATTERNS[kind]);
  if (!active.length) return [text];
  const combined = new RegExp(active.map(kind => `(${PATTERNS[kind].source})`).join("|"), "gi");
  const out = [];
  let last = 0;
  for (const match of text.matchAll(combined)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const kind = active[match.slice(1).findIndex(Boolean)];
    out.push(h("mark", { class: `tone tone-${kind}`, text: match[0] }));
    last = match.index + match[0].length;
  }
  out.push(text.slice(last));
  return out;
}

function textStats(paragraphs) {
  const text = paragraphs.join("\n");
  const sentences = (text.match(/[^.!?]+[.!?]+/g) ?? []).filter(item => words(item)).length || (words(text) ? 1 : 0);
  const count = words(text);
  const linking = [...new Set((text.match(LINKING_RE) ?? []).map(item => item.toLowerCase()))];
  return { words: count, paragraphs: paragraphs.filter(item => words(item)).length, sentences, average: sentences ? count / sentences : 0, linking };
}
const splitParagraphs = text => String(text ?? "").split(/\n\s*\n|\n/).map(item => item.trim()).filter(Boolean);

function taskBox(task, sample) {
  return h("div", { class: "task-box" },
    h("p", { class: "task-time" }, icon("clock"), `You should spend about ${task.minutes} minutes on this task.`),
    task.number === 2 ? h("p", { text: "Write about the following topic:" }) : null,
    h("p", { class: "task-prompt", text: sample.prompt }),
    task.instructions.map(text => h("p", { text })),
    h("p", { class: "task-min", text: `Write at least ${task.minWords} words.` }));
}

function figureButton(sample) {
  const { src, w, h: height, original } = sample.figure;
  const image = h("img", { src: libraryUrl(src), alt: `Figure for report ${sample.id}`, width: w, height });
  return h("div", {},
    h("button", { class: "task-figure", type: "button", title: "Enlarge the figure", onclick: () => enlargeFigure(image) },
      image, h("span", { class: "task-figure-zoom" }, icon("search"), "Enlarge")),
    original ? h("div", { class: "tile-note" }, "Redrawn for practice. Unlabelled values are approximate. ",
      h("button", { type: "button", class: "scan-toggle", text: "View source figure",
        onclick: () => enlargeFigure(h("img", { src: libraryUrl(original.src), alt: "Original figure" })) })) : null);
}

function guidance(task, sample) {
  const kinds = task.number === 2 ? [sample.type] : sample.kinds;
  return h("div", { class: "study-guide" },
    h("h3", { text: "A clear structure" }),
    h("ol", { class: "structure" }, STRUCTURE[task.number].map(([name, text]) => h("li", {}, h("b", { text: name }), h("span", { text })))),
    kinds.slice(0, 2).map(kind => h("div", { class: "tips" }, h("h3", { text: `Tips for this ${task.number === 1 ? "figure" : "question"}: ${kind.toLowerCase()}` }),
      h("ul", {}, TIPS[kind].map(text => h("li", { text }))))),
    h("h3", { text: "Before you finish" }),
    h("ul", { class: "tips-checks" }, CHECKS[task.number].map(text => h("li", {}, icon("check"), text))));
}

function answerView(task, sample) {
  const toggles = task.number === 1 ? [["linking", "Linking words"], ["data", "Trend and data language"]] : [["linking", "Linking words"], ["opinion", "Opinion phrases"]];
  const on = new Set();
  const body = h("div", { class: "model-text" });
  const draw = () => body.replaceChildren(...sample.answer.map((paragraph, at) =>
    h("p", { "data-n": String(at + 1) }, ...marked(paragraph, [...on]))));
  draw();
  const stats = textStats(sample.answer);
  return h("div", { class: "pane-panel" },
    h("div", { class: "pane-bar" },
      h("div", { class: "answer-stats" },
        sample.band ? h("span", { class: "badge", text: `Band ${sample.band}` }) : null,
        h("span", {}, h("b", { text: String(stats.words) }), " words"),
        h("span", {}, h("b", { text: String(stats.paragraphs) }), " paragraphs"),
        h("span", {}, h("b", { text: stats.average.toFixed(0) }), " words a sentence")),
      h("div", { class: "tone-toggles", role: "group", "aria-label": "Highlight" }, h("span", { text: "Highlight" }),
        toggles.map(([kind, label]) => h("button", { type: "button", class: `tone-toggle tone-${kind}`, "aria-pressed": "false",
          onclick: event => {
            if (on.has(kind)) on.delete(kind); else on.add(kind);
            event.currentTarget.setAttribute("aria-pressed", String(on.has(kind)));
            draw();
          } }, h("i"), label)))),
    h("div", { class: "pane-body" },
      body,
      task.number === 2 ? h("p", { class: "notice" }, icon("info"),
        h("span", { text: "A candidate's essay with no examiner's mark. Some sentences have errors, so use it for ideas and structure rather than as a model of accuracy." })) : null,
      sample.comment?.length ? h("div", { class: "examiner" }, h("h3", {}, icon("user"), sample.band ? `Examiner's comment · Band ${sample.band}` : "Examiner's comment"),
        sample.comment.map(text => h("p", { text }))) : null,
      sample.notes?.length ? h("div", { class: "examiner" }, h("h3", {}, icon("note"), "Notes on this answer"),
        h("dl", {}, sample.notes.map(text => {
          const [term, ...rest] = text.split(":");
          return [h("dt", { text: term }), h("dd", { text: rest.join(":").trim() })];
        }))) : null));
}

function compareView(task, sample, key, getText) {
  const holder = h("div", { class: "pane-body compare-view" });
  const draw = () => {
    const mine = splitParagraphs(getText());
    const a = textStats(mine);
    const b = textStats(sample.answer);
    const entry = practiceOf(key);
    const checks = new Set(entry.checks ?? []);
    const row = (label, yours, theirs, good) => h("tr", {}, h("th", { text: label }),
      h("td", { class: good === undefined ? "" : good ? "is-good" : "is-low", text: yours }), h("td", { text: theirs }));
    holder.replaceChildren(
      h("div", { class: "compare-top" },
        h("section", {}, h("h3", { text: "At a glance" }),
          h("div", { class: "table-wrap" }, h("table", { class: "data compare-table" },
            h("thead", {}, h("tr", {}, h("th", { text: "" }), h("th", { text: "Yours" }), h("th", { text: task.answerName }))),
            h("tbody", {},
              row("Words", String(a.words), String(b.words), a.words >= task.minWords),
              row("Paragraphs", String(a.paragraphs), String(b.paragraphs), a.paragraphs >= 3),
              row("Sentences", String(a.sentences), String(b.sentences)),
              row("Words a sentence", a.average ? a.average.toFixed(0) : "–", b.average.toFixed(0)),
              row("Linking words", String(a.linking.length), String(b.linking.length)))))),
        h("section", {}, h("h3", { text: "Check your answer" }),
          h("ul", { class: "checklist" },
            h("li", { class: a.words >= task.minWords ? "is-done" : "" }, h("span", { class: "check-auto" }, icon(a.words >= task.minWords ? "check" : "x")),
              `At least ${task.minWords} words (you have ${a.words})`),
            CHECKS[task.number].map((text, at) => h("li", {}, h("label", {},
              h("input", { type: "checkbox", checked: checks.has(at), onchange: event => {
                if (event.target.checked) checks.add(at); else checks.delete(at);
                savePractice(key, { checks: [...checks] });
              } }), text)))))),
      h("div", { class: "compare-columns" },
        h("section", {}, h("h3", { text: "Your answer" }),
          mine.length ? h("div", { class: "model-text plain" }, mine.map(text => h("p", {}, ...marked(text, ["linking"]))))
            : h("p", { class: "empty-note", text: "You haven't written anything yet." })),
        h("section", {}, h("h3", { text: task.answerName }),
          h("div", { class: "model-text plain" }, sample.answer.map(text => h("p", {}, ...marked(text, ["linking"])))))));
  };
  return { node: holder, draw };
}

export async function renderSample(taskId, id) {
  const data = await loadSamples();
  if (!data) return missing();
  const task = TASKS[taskId];
  const list = task ? data[task.key] : [];
  const at = list.findIndex(sample => String(sample.id) === String(id));
  const back = h("nav", { class: "crumbs" }, h("a", { href: `#/study${taskId === "task-2" ? "?task=task-2" : ""}` }, icon("arrow-left"), "Writing samples"));
  if (at < 0) return h("div", {}, back, blank("search", h("h1", { text: "Sample not found" }), "That sample isn't in this library."));
  const sample = list[at];
  const key = `${taskId}/${sample.id}`;
  const entry = practiceOf(key);
  const link = (target, label, after) => {
    const text = h("span", { class: "btn-label", text: label });
    const inside = after ? [text, icon("right")] : [icon("left"), text];
    return target
      ? h("a", { class: "btn btn-secondary", href: `#/study/${taskId}/${target.id}`, "aria-label": `${label}: ${task.noun} ${target.id}` }, inside)
      : h("button", { class: "btn btn-secondary", type: "button", disabled: true, "aria-label": label }, inside);
  };

  // --- Your answer: text, word count, timer ---
  const text = h("textarea", { class: "answer-box", spellcheck: "false", autocomplete: "off", "aria-label": "Your answer",
    placeholder: task.number === 1 ? "Start with a sentence that says what the figure shows…" : "Start with your introduction and position…" });
  text.value = entry.text ?? "";
  const count = h("b");
  const meter = h("span", { class: "word-meter" }, h("i"));
  const saved = h("span", { class: "save-state", role: "status" });
  const showCount = () => {
    const n = words(text.value);
    count.textContent = String(n);
    meter.firstChild.style.width = `${Math.min(100, (n / task.minWords) * 100)}%`;
    meter.classList.toggle("is-met", n >= task.minWords);
  };
  showCount();

  let seconds = entry.seconds ?? 0;
  let ticking = null;
  const limit = task.minutes * 60;
  const timeShown = h("span", { class: "timer-time" });
  const timeLabel = h("small", { text: "remaining" });
  const startStop = h("button", { class: "btn btn-small btn-primary", type: "button" });
  const showTime = () => {
    const left = limit - seconds;
    timeShown.textContent = left >= 0 ? clock(left) : `+${clock(-left)}`;
    timeLabel.textContent = left >= 0 ? `of ${task.minutes} min left` : "over time";
    timer.classList.toggle("is-over", left < 0);
    startStop.replaceChildren(icon(ticking ? "pause" : "play"), ticking ? "Pause" : seconds ? "Resume" : "Start timer");
  };
  const stop = () => {
    clearInterval(ticking);
    ticking = null;
    savePractice(key, { seconds });
    showTime();
  };
  startStop.addEventListener("click", () => {
    if (ticking) { stop(); return; }
    ticking = setInterval(() => {
      if (!startStop.isConnected) { stop(); return; }
      seconds += 1;
      if (seconds === limit) toast(`${task.minutes} minutes are up. Finish your sentence and check your answer.`, "info", 6000);
      if (seconds % 15 === 0) savePractice(key, { seconds });
      showTime();
    }, 1000);
    showTime();
    text.focus();
  });
  const resetTimer = h("button", { class: "btn btn-small btn-quiet", type: "button", title: "Reset the timer", "aria-label": "Reset the timer", onclick: () => {
    if (ticking) clearInterval(ticking);
    ticking = null;
    seconds = 0;
    savePractice(key, { seconds });
    showTime();
  } }, icon("replay"), h("span", { class: "btn-label", text: "Reset" }));
  const timer = h("div", { class: "timer" }, icon("clock"), h("span", {}, timeShown, timeLabel));
  showTime();

  let typing;
  text.addEventListener("input", () => {
    showCount();
    saved.textContent = "Saving…";
    clearTimeout(typing);
    typing = setTimeout(() => {
      const ok = savePractice(key, { text: text.value, seconds });
      saved.textContent = ok ? "Saved in this browser" : "Couldn't save: browser storage is full";
      doneButton.hidden = !words(text.value);
      markState();
    }, 400);
  });

  const state = h("span");
  const markState = () => state.replaceChildren(statusBadge(statusOf(practiceOf(key))) ?? "");
  const doneButton = h("button", { class: "btn btn-small btn-secondary", type: "button" });
  const showDone = () => doneButton.replaceChildren(icon("check"), practiceOf(key).done ? "Marked as done" : "Mark as done");
  doneButton.addEventListener("click", () => {
    savePractice(key, { text: text.value, seconds, done: !practiceOf(key).done });
    showDone();
    markState();
  });
  doneButton.hidden = !words(text.value);
  showDone();
  markState();

  const logButton = h("button", { class: "btn btn-small btn-secondary", type: "button", title: "Add this practice to your logbook" }, icon("logbook"), "Save to logbook");
  logButton.addEventListener("click", async () => {
    const n = words(text.value);
    if (!n) { toast("Write your answer first.", "bad"); return; }
    if (ticking) stop();
    const current = practiceOf(key);
    const record = {
      kind: "journal", skill: "writing", date: localDay(new Date()), finishedAt: new Date().toISOString(), band: null,
      minutes: seconds ? Math.max(1, Math.round(seconds / 60)) : null,
      title: `Writing Task ${task.number}, ${task.noun.toLowerCase()} ${sample.id}: ${task.number === 2 ? sample.title : typeLabel(task, sample)}`,
      reflection: `${n} words${n < task.minWords ? `, under the ${task.minWords}-word minimum` : ""}. Written in Study material.`, nextStep: "",
      ...(current.loggedId ? { id: current.loggedId } : {}),
    };
    logButton.disabled = true;
    const result = await saveAttempt(record);
    logButton.disabled = false;
    const warning = saveWarning(result);
    savePractice(key, { text: text.value, seconds, done: true, loggedId: result.attempt.id });
    showDone();
    markState();
    toast(warning ?? (current.loggedId ? "Logbook entry updated." : "Saved to your logbook."), warning ? "bad" : "good");
  });

  const clear = h("button", { class: "btn btn-small btn-quiet", type: "button", title: "Clear your answer", "aria-label": "Clear your answer" }, icon("trash"), h("span", { class: "btn-label", text: "Clear" }));
  clear.addEventListener("click", () => {
    if (!text.value.trim() || !window.confirm("Clear your answer to this task? This can't be undone.")) return;
    text.value = "";
    savePractice(key, { text: "", done: false, checks: [] });
    showCount();
    doneButton.hidden = true;
    showDone();
    markState();
  });

  // --- Tabs: write, read the sample, compare ---
  const compare = compareView(task, sample, key, () => text.value);
  const panels = {
    write: h("div", { class: "pane-panel write-panel" },
      h("div", { class: "pane-bar" },
        h("div", { class: "timer-group" }, timer, startStop, resetTimer),
        h("div", { class: "word-count" }, h("span", {}, count, " words"), meter, h("small", { text: `${task.minWords} minimum` }))),
      text,
      h("div", { class: "pane-foot" }, saved, h("span", { class: "spacer" }), clear, doneButton, logButton,
        h("button", { class: "btn btn-small btn-primary", type: "button", onclick: () => show("compare") }, "Compare", icon("arrow-right")))),
    answer: answerView(task, sample),
    compare: compare.node,
  };
  const tabs = (names, onPick, label) => {
    const list = h("div", { class: "tabs", role: "tablist", "aria-label": label });
    for (const [value, text] of names) {
      list.append(h("button", { type: "button", role: "tab", value, text, onclick: () => onPick(value),
        onkeydown: event => {
          if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
          const next = (names.findIndex(([name]) => name === value) + (event.key === "ArrowRight" ? 1 : names.length - 1)) % names.length;
          onPick(names[next][0]);
          list.children[next].focus();
        } }));
    }
    list.select = name => {
      for (const button of list.children) {
        const selected = button.value === name;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
      }
    };
    return list;
  };
  const workTabs = tabs([["write", "Your answer"], ["answer", task.answerName], ["compare", "Compare"]], name => show(name), "Your work");
  function show(name) {
    workTabs.select(name);
    for (const [panel, node] of Object.entries(panels)) node.hidden = panel !== name;
    if (name === "compare") compare.draw();
    if (name !== "write" && ticking) stop();
  }
  show(words(text.value) && entry.done ? "compare" : "write");

  // The task, and how to approach it: a tab beside a Task 1 figure, below a Task 2 question.
  const taskViews = task.number === 1
    ? { task: h("div", { class: "pane-body" }, taskBox(task, sample), figureButton(sample)), guide: h("div", { class: "pane-body", hidden: true }, guidance(task, sample)) }
    : { task: h("div", { class: "pane-body" }, taskBox(task, sample), h("div", { class: "guide-after" }, guidance(task, sample))) };
  const taskTabs = tabs([["task", `Writing Task ${task.number}`], ...(taskViews.guide ? [["guide", "How to approach it"]] : [])], name => {
    taskTabs.select(name);
    for (const [view, node] of Object.entries(taskViews)) node.hidden = view !== name;
  }, "Task");
  taskTabs.select("task");

  return h("div", { class: "study sample-page" },
    h("nav", { class: "crumbs" },
      h("a", { href: "#/study" }, icon("arrow-left"), "Writing samples"), "/",
      h("a", { href: `#/study${taskId === "task-2" ? "?task=task-2" : ""}`, text: `Task ${task.number} ${task.plural}` })),
    h("header", { class: "page-head sample-head" },
      h("div", { class: "page-title" }, h("h1", { text: sampleTitle(task, sample) }),
        h("span", { class: "page-facts", text: `${task.noun} ${sample.id} of ${list.length}${task.number === 2 ? ` · ${sample.type}` : ""}` }), state),
      h("div", { class: "btn-row" }, link(list[at - 1], "Previous"), link(list[at + 1], "Next", true))),
    h("div", { class: "sample-workspace" },
      h("section", { class: "pane task-pane", "aria-label": "The task" },
        h("header", { class: "tab-bar" }, taskTabs),
        ...Object.values(taskViews)),
      h("section", { class: "pane work-pane", "aria-label": "Your work" },
        h("header", { class: "tab-bar" }, workTabs),
        ...Object.values(panels))));
}
