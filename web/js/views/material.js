// A test's study material as text: the transcript, answer keys, and model or sample Writing answers.
// The test page links to each on its own screen; the review screens show them beside your attempt.
import { h, icon, words } from "../util.js";
import { loadIndex, loadTest } from "../api.js";
import { renderPaper } from "../exam/paper.js";

/** Text from the Markdown sources: **bold**, ~~crossed out~~ and line breaks. */
function rich(text) {
  return text.split(/(\*\*[^*]+\*\*|~~[^~]+~~|\n)/).filter(Boolean).map(piece =>
    piece === "\n" ? h("br")
      : piece.startsWith("**") ? h("b", { text: piece.slice(2, -2) })
        : piece.startsWith("~~") ? h("s", { text: piece.slice(2, -2) }) : piece);
}

const paragraphs = list => list.map(text => {
  const lines = text.split("\n");
  return lines.every(line => line.startsWith("- "))
    ? h("ul", {}, lines.map(line => h("li", {}, rich(line.slice(2))))) : h("p", {}, rich(text));
});

// --- Transcripts --------------------------------------------------------------------------------

/** The transcript's parts, or [] when the library has none for this test. */
export const transcriptParts = listening => Array.isArray(listening?.transcript) ? listening.transcript : [];

/**
 * One part of a transcript. Each numbered mark sits after the words that answer that question.
 * answers: { number: { key, correct? } }; with correct, marks show what you got right and wrong.
 */
export function transcriptText(part, answers = {}) {
  const mark = number => {
    const answer = answers[number];
    const state = answer?.correct === undefined ? "" : answer.correct ? " is-right" : " is-wrong";
    return h("span", { class: `answer-mark${state}`, title: answer?.key ? `Question ${number}: ${answer.key}` : `Question ${number}` },
      h("span", { class: "visually-hidden", text: "Answer to question " }), String(number));
  };
  const spoken = part.lines.some(line => line.speaker);
  return h("div", { class: spoken ? "transcript" : "transcript is-talk" }, part.lines.map(line => {
    const text = h("p", {}, line.text.split(/(\[Q\d+\])/).filter(Boolean).map(piece => {
      const number = piece.match(/^\[Q(\d+)\]$/)?.[1];
      return number ? mark(Number(number)) : rich(piece);
    }));
    return spoken ? h("div", { class: "turn" }, h("b", { text: line.speaker }), text) : text;
  }));
}

function transcriptView(test) {
  const { parts } = test.listening;
  const answers = {};
  for (const question of questionsOf(parts)) answers[question.n] = { key: question.key };
  return transcriptParts(test.listening).map(part => {
    const section = parts.find(item => item.number === part.number);
    return h("section", { class: "card material-part", id: `part-${part.number}` },
      h("div", { class: "card-head" }, h("h2", { text: `Part ${part.number}` }),
        section ? h("p", { text: `Questions ${section.first}–${section.last}` }) : null),
      transcriptText(part, answers));
  });
}

// --- Answer keys --------------------------------------------------------------------------------

const questionsOf = sections => sections.flatMap(section => section.groups.flatMap(group => group.questions));

function answerKey(sections, name) {
  return h("div", { class: "key-grid" }, sections.map(section => h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: `${name} ${section.number}` }), h("p", { text: `Questions ${section.first}–${section.last}` })),
    h("ol", { class: "key-list" }, keyRows(section).map(([numbers, answer, note]) =>
      h("li", {}, h("b", { text: numbers }), h("span", {}, answer || "–", note ? h("small", { text: note }) : null)))))));
}

/** [numbers, answer, note] for each question, with answers that go in any order on one row. */
function keyRows(section) {
  const rows = [];
  const done = new Set();
  for (const question of questionsOf([section])) {
    if (done.has(question.n)) continue;
    const set = question.set ?? [question.n];
    const same = set.length > 1 && questionsOf([section]).filter(other => set.includes(other.n)).every(other => other.key === question.key);
    if (same) set.forEach(number => done.add(number));
    rows.push(same ? [`${set[0]}–${set.at(-1)}`, question.key, "in any order"] : [String(question.n), question.key, set.length > 1 ? "in any order" : ""]);
  }
  return rows;
}

// --- Writing answers ----------------------------------------------------------------------------

const answerTitle = sample => sample.kind === "model" ? "Model answer" : "Sample answer";

/** A model or sample answer with the examiner's comment. */
export function writingAnswer(sample) {
  const total = words(sample.answer.join("\n").replace(/~~[^~]+~~/g, ""));
  return h("div", { class: "writing-answer" },
    h("div", { class: "writing-answer-head" },
      h("h3", { text: answerTitle(sample) }),
      sample.band ? h("span", { class: "badge", text: `Band ${sample.band}` }) : null,
      h("span", { class: "tile-note", text: `${total} words` })),
    h("p", { class: "tile-note", text: sample.kind === "model"
      ? "Written by an examiner as an example of a very good answer. It is one of many possible approaches."
      : `Written by a candidate who achieved Band ${sample.band}. Mistakes are left as they were written.` }),
    h("div", { class: "essay-text" }, paragraphs(sample.answer)),
    sample.comment?.length ? h("div", { class: "examiner" },
      h("h3", {}, icon("user"), sample.kind === "model" ? "Comments from another examiner" : "Examiner's comment"),
      paragraphs(sample.comment)) : null);
}

/** A Writing task as it appears in the test. */
export const taskPaper = task => h("div", { class: "review-paper" },
  renderPaper(task.html, { groups: [] }, { answers: {} }, { onAnswer() {}, onFocus() {} }));

function writingView(test) {
  const { tasks, samples } = test.writing;
  return tasks.filter(task => samples.some(sample => sample.task === task.number)).map(task =>
    h("section", { class: "card material-part" },
      h("div", { class: "card-head" }, h("h2", { text: `Task ${task.number}` })),
      h("div", { class: "writing-pair" }, taskPaper(task),
        h("div", {}, samples.filter(sample => sample.task === task.number).map(writingAnswer)))));
}

// --- Pages --------------------------------------------------------------------------------------

const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What a test has to study: [{ kind, skill, title, size, view }]. */
export function studyMaterial(test) {
  const { listening, reading, writing } = test;
  const keyed = sections => questionsOf(sections).filter(question => question.key).length;
  return [
    transcriptParts(listening).length ? { kind: "listening-transcript", skill: "listening", title: "Listening transcript",
      size: plural(transcriptParts(listening).length, "part"), view: () => transcriptView(test) } : null,
    listening && keyed(listening.parts) ? { kind: "listening-answers", skill: "listening", title: "Listening answer key",
      size: plural(keyed(listening.parts), "answer"), view: () => answerKey(listening.parts, "Part") } : null,
    reading && keyed(reading.passages) ? { kind: "reading-answers", skill: "reading", title: "Reading answer key",
      size: plural(keyed(reading.passages), "answer"), view: () => answerKey(reading.passages, "Passage") } : null,
    writing?.samples?.length ? { kind: "writing-answers", skill: "writing",
      title: writing.samples.every(sample => sample.kind === "model") ? "Writing model answers"
        : writing.samples.some(sample => sample.kind === "model") ? "Writing model and sample answers" : "Writing sample answers",
      size: plural(writing.samples.length, "answer"), view: () => writingView(test) } : null,
  ].filter(Boolean);
}

export async function renderMaterial(bookId, testId, kind) {
  const [index, test] = await Promise.all([loadIndex(), loadTest(bookId, testId)]);
  const book = index.books.find(item => item.id === bookId);
  const all = studyMaterial(test);
  const item = all.find(entry => entry.kind === kind);
  const name = `${book?.title ?? ""} · ${test.title}`;
  return h("div", { class: "material" },
    h("nav", { class: "crumbs" }, h("a", { href: `#/test/${bookId}/${testId}` }, icon("arrow-left"), name)),
    h("div", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: name }), h("h1", { text: item?.title ?? "Study material" }),
      kind === "listening-transcript" && item ? h("p", { text: "Each number marks the words that answer that question. Point to it for the answer." }) : null)),
    all.length > 1 ? h("nav", { class: "chips material-tabs", "aria-label": "Study material" }, all.map(entry =>
      h("a", { href: `#/material/${bookId}/${testId}/${entry.kind}`, "aria-current": entry === item ? "page" : undefined }, entry.title))) : null,
    item ? item.view() : h("div", { class: "card" }, h("p", { class: "empty-note", text: "This copy doesn't include this material." })));
}
