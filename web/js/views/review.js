// Reviewing a finished attempt: marks, mistakes, reflections and self-assessment.
import { h, icon, bandText, minutes, clock, formatDate, formatTime, percent, words, debounce, toast, confirmDialog, SKILL_NAMES, TRACK_NAMES } from "../util.js";
import { listAttempts, getAttempt, saveAttempt, deleteAttempt, loadTest, loadIndex, recordingSource, saveWarning, TRASH_NOTE } from "../api.js";
import { ERROR_TAGS, WRITING_CRITERIA, SPEAKING_CRITERIA, BAND_GUIDE, criteriaBand, writingBand, attemptBand, overallBand, questionsOf } from "../marking.js";
import { accuracyBars } from "../charts.js";
import { focusProgress } from "../coach.js";
import { retryCard } from "./retry.js";
import { renderPaper } from "../exam/paper.js";
import { taskPaper, transcriptParts, transcriptText, partPlayer, writingAnswer, answerExplanation } from "./material.js";

function scoreTile(label, value, note) {
  return h("div", { class: "tile" }, h("span", { class: "tile-label", text: label }), h("span", { class: "tile-value", text: value }), note ? h("span", { class: "tile-note", text: note }) : null);
}

function bandPicker(value, onPick) {
  const picker = h("div", { class: "band-picker", role: "group" });
  for (const band of [4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9]) {
    const button = h("button", { type: "button", text: band % 1 ? band.toFixed(1) : String(band), "aria-pressed": String(value === band), title: BAND_GUIDE[Math.floor(band)] ?? "" });
    button.addEventListener("click", () => {
      picker.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      onPick(band);
    });
    picker.append(button);
  }
  return picker;
}

function criteriaForm(criteria, scores, onChange) {
  return h("div", { class: "criteria" }, criteria.map(criterion => h("div", { class: "criterion" },
    h("b", { text: `${criterion.short} · ${criterion.name}` }),
    bandPicker(scores[criterion.id], band => {
      scores[criterion.id] = band;
      onChange();
    }),
    h("p", { text: criterion.help }))));
}

function reflectionCard(attempt, persist) {
  const reflection = h("textarea", { rows: "3", maxlength: "3000", placeholder: "What went well, what went wrong, what surprised you?" });
  reflection.value = attempt.reflection ?? "";
  const nextStep = h("textarea", { rows: "3", maxlength: "3000", placeholder: "One specific thing to practise next time." });
  nextStep.value = attempt.nextStep ?? "";
  const save = debounce(() => {
    attempt.reflection = reflection.value.trim();
    attempt.nextStep = nextStep.value.trim();
    persist("Notes saved.");
  }, 900);
  reflection.addEventListener("input", save);
  nextStep.addEventListener("input", save);
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: "Reflection" }), h("p", { text: "Saved automatically to your logbook" })),
    h("div", { class: "grid grid-2" },
      h("label", { class: "field" }, "What happened in this test?", reflection),
      h("label", { class: "field" }, "What will you practise next?", nextStep)));
}

function header(attempt, extra) {
  const name = attempt.kind === "journal" ? "Logged session" : SKILL_NAMES[attempt.skill];
  return [
    h("nav", { class: "crumbs" }, h("a", { href: "#/logbook" }, icon("arrow-left"), "Logbook"), h("span", { text: "/" }), h("span", { text: name })),
    h("div", { class: "page-head" },
      h("div", {}, h("p", { class: "eyebrow", text: `${SKILL_NAMES[attempt.skill] ?? ""} review` }),
        h("h1", { text: `${attempt.bookTitle ?? ""} · ${attempt.testTitle ?? ""}` }),
        h("p", { text: `${formatDate(attempt.finishedAt)} at ${formatTime(attempt.finishedAt)} · ${attempt.mode === "practice" ? "Practice mode" : "Exam conditions"} · ${TRACK_NAMES[attempt.track] ?? ""}${attempt.timeUp ? " · Time ran out" : ""}` })),
      extra)];
}

function actions(attempt) {
  const again = h("a", { class: "btn btn-primary", href: `#/exam/${attempt.book}/${attempt.test}/${attempt.skill}` }, icon("replay"), "Sit again");
  const test = h("a", { class: "btn btn-secondary", href: `#/test/${attempt.book}/${attempt.test}` }, "Test page");
  const remove = h("button", { class: "btn btn-quiet", type: "button" }, icon("trash"), "Delete");
  remove.addEventListener("click", async () => {
    const ok = await confirmDialog({ title: "Delete this attempt?", body: TRASH_NOTE, confirm: "Delete", danger: true });
    if (!ok) return;
    await deleteAttempt(attempt.id);
    toast("Attempt deleted.");
    location.hash = "#/logbook";
  });
  return h("div", { class: "btn-row" }, again, test, remove);
}

function persistFor(attempt) {
  // The API queues writes. Delay only the confirmation, so navigating away
  // immediately after rating a criterion cannot drop the last mark.
  const confirmSaved = debounce(message => toast(message, "good", 1800), 600);
  return async message => {
    const result = await saveAttempt(attempt);
    // Keep the live objects the form is editing, even after a server round-trip.
    attempt.savedAt = result.attempt.savedAt;
    const warning = saveWarning(result);
    if (warning) toast(warning, "bad", 5000);
    else if (message) confirmSaved(message);
  };
}

// --- Listening and Reading ------------------------------------------------------------------------------

function answersTable(attempt, index, persist, test) {
  const key = new Map(questionsOf(test, attempt.skill).map(q => [q.n, q]));
  const focus = new URLSearchParams(location.hash.split("?")[1] ?? "").get("type");
  const missed = attempt.questions.filter(q => q.keyed && !q.correct && q.type === focus);
  const filter = { mode: missed.length ? "focus" : "all" };
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Show" });
  const body = h("tbody");
  const wrong = attempt.questions.filter(q => q.keyed && !q.correct).length;
  const flagged = attempt.questions.filter(q => q.flagged).length;
  const modes = [["all", `All ${attempt.questions.length}`], ["wrong", `Wrong ${wrong}`], ["flagged", `Flagged ${flagged}`]];
  if (missed.length) {
    modes.unshift(["focus", `${index.questionTypes[focus] ?? focus} (${missed.length})`]);
    chips.style.flexWrap = "wrap";
    chips.style.borderRadius = "16px";
  }
  for (const [value, label] of modes) {
    const button = h("button", { type: "button", text: label, "aria-pressed": String(filter.mode === value) });
    button.addEventListener("click", () => {
      filter.mode = value;
      chips.querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      draw();
    });
    chips.append(button);
  }
  const saveTags = () => persist("Tags saved.");
  function draw() {
    const rows = filter.mode === "focus" ? missed : attempt.questions.filter(q => filter.mode === "all" || (filter.mode === "wrong" ? q.keyed && !q.correct : q.flagged));
    body.replaceChildren(...rows.map(q => {
      const question = key.get(q.n);
      const mark = !q.keyed ? h("span", { class: "badge badge-muted", text: "No key" })
        : q.correct ? h("span", { class: "mark-ok" }, icon("check", "Correct")) : h("span", { class: "mark-bad" }, icon("x", "Wrong"));
      const tags = h("div", { class: "tags" });
      if (q.keyed && !q.correct) {
        const chosen = h("span", { class: "tags" });
        const showChosen = () => chosen.replaceChildren(...(q.tags ?? []).map(id =>
          h("span", { class: "badge", text: ERROR_TAGS.find(([tag]) => tag === id)?.[1] ?? id })));
        const options = h("div", { class: "tags", hidden: true });
        for (const [id, label] of ERROR_TAGS) {
          const toggle = h("button", { class: "tag-toggle", type: "button", text: label, "aria-pressed": String((q.tags ?? []).includes(id)) });
          toggle.addEventListener("click", () => {
            q.tags = (q.tags ?? []).includes(id) ? q.tags.filter(tag => tag !== id) : [...(q.tags ?? []), id];
            toggle.setAttribute("aria-pressed", String(q.tags.includes(id)));
            showChosen();
            saveTags();
          });
          options.append(toggle);
        }
        const open = h("button", { class: "tag-toggle", type: "button", "aria-expanded": "false", text: (q.tags ?? []).length ? "Edit" : "+ Reason" });
        open.addEventListener("click", () => {
          options.hidden = !options.hidden;
          open.setAttribute("aria-expanded", String(!options.hidden));
          open.textContent = options.hidden ? ((q.tags ?? []).length ? "Edit" : "+ Reason") : "Done";
        });
        showChosen();
        tags.append(chosen, open, options);
      }
      return h("tr", {},
        h("td", { class: "num" }, h("b", { text: q.n }), q.flagged ? h("span", { class: "x-flag-mark", title: "Flagged for review" }, " ", icon("flag")) : null),
        h("td", { class: q.value ? (q.keyed && !q.correct ? "yours-bad" : "") : "empty", text: q.value || "no answer" }),
        h("td", {}, q.key || "–", question && question.key === q.key ? answerExplanation(question.explanation) : null),
        h("td", { class: "mark" }, mark),
        h("td", { text: index.questionTypes[q.type] ?? q.type ?? "" }),
        h("td", {}, tags));
    }));
    if (!rows.length) body.append(h("tr", {}, h("td", { colspan: "6", class: "empty", text: "Nothing to show." })));
  }
  draw();
  return h("section", { class: "card" },
    h("div", { class: "card-head", style: { flexWrap: "wrap" } }, h("h2", { text: "Answers" }), chips),
    h("p", { class: "tile-note", style: { margin: "-4px 0 10px" }, text: "Tag why each wrong answer happened. The dashboard adds these up so you can see your patterns." }),
    h("div", { class: "table-wrap" }, h("table", { class: "data answer-table" },
      h("thead", {}, h("tr", {}, ["#", "Your answer", "Correct answer", "", "Question type", "Why it went wrong"].map(text => h("th", { text })))),
      body)));
}

function listenAgain(test, attempt) {
  const data = test.listening;
  const marks = Object.fromEntries(attempt.questions.map(q => [q.n, { key: q.key, correct: q.keyed ? q.correct : undefined }]));
  const script = transcriptParts(data);
  const container = h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { text: script.length ? "Listen again with the transcript" : "Listen again" }),
      h("p", { text: script.length ? "Play each part and follow the script to find what you missed" : "Play each part to find what you missed. This test has no transcript." })));
  for (const part of data.parts) {
    const wrong = attempt.questions.filter(q => q.section === part.number && q.keyed && !q.correct).map(q => q.n);
    const details = h("details", { class: "book", style: { marginBottom: "10px" } },
      h("summary", { style: { gridTemplateColumns: "1fr auto" } },
        h("span", {}, h("b", { text: `Part ${part.number}` }), h("span", { class: "book-meta", text: `Questions ${part.first}–${part.last}${wrong.length ? ` · wrong: ${wrong.join(", ")}` : " · all correct"}` })),
        part.audio ? h("span", { class: "badge", text: clock(part.audio.duration ?? 0) }) : h("span", { class: "badge badge-warn", text: "No audio" })));
    const inner = h("div", { style: { padding: "0 18px 18px" } });
    const player = partPlayer(part.audio);
    if (player) inner.append(player);
    if (part.html) inner.append(h("p", { class: "paper-label", text: "Your answers on the question paper" }), markedPaper(part.html, part, attempt));
    const spoken = script.find(item => item.number === part.number);
    if (spoken) inner.append(h("p", { class: "paper-label", text: spoken.source === "machine"
      ? "Transcript" : "Transcript. Each number marks the words that answer that question." }),
      transcriptText(spoken, marks, player, part.audio?.start));
    details.append(inner);
    container.append(details);
  }
  return container;
}

/** A question paper with this attempt's answers in place, marked right or wrong. */
function markedPaper(html, section, attempt) {
  const review = {};
  for (const q of attempt.questions ?? []) review[q.n] = { value: q.value, correct: q.correct, keyed: q.keyed, key: q.key };
  return h("div", { class: "review-paper" }, renderPaper(html, section, { answers: {} }, { onAnswer() {}, onFocus() {} }, { review }));
}

async function objectiveReview(attempt) {
  const [test, index, attempts] = await Promise.all([loadTest(attempt.book, attempt.test), loadIndex(), listAttempts()]);
  const progress = focusProgress(attempt, attempts);
  const persist = persistFor(attempt);
  const sectionLabel = attempt.skill === "listening" ? "Part" : "Passage";
  const sections = {};
  const types = {};
  for (const q of attempt.questions) {
    if (!q.keyed) continue;
    (sections[q.section] ??= { correct: 0, total: 0 }).total += 1;
    (types[q.type] ??= { correct: 0, total: 0 }).total += 1;
    if (q.correct) {
      sections[q.section].correct += 1;
      types[q.type].correct += 1;
    }
  }
  const score = attempt.score ?? {};
  const answeredCount = attempt.questions.filter(q => q.value).length;
  const used = attempt.durationSec ?? 0;
  const view = h("div", {}, ...header(attempt, actions(attempt)),
    h("div", { class: "score-strip" },
      scoreTile("Band", bandText(score.band), score.partialKey ? `Scaled from ${score.max} keyed questions` : `${SKILL_NAMES[attempt.skill]} conversion table`),
      scoreTile("Correct", score.raw !== null && score.raw !== undefined ? `${score.raw} / ${score.max}` : "–", `${answeredCount} of ${attempt.questions.length} answered`),
      scoreTile("Accuracy", score.max ? percent(score.raw / score.max) : "–", `${attempt.questions.filter(q => q.flagged).length} flagged for review`),
      scoreTile("Time used", minutes(used), attempt.timeLimitSec ? `of ${minutes(attempt.timeLimitSec)}` : "")),
    retryCard(attempts, index, attempt.id),
    progress ? h("div", { class: "notice", style: { marginBottom: "18px" } }, icon("target"),
      h("p", {}, h("b", { text: index.questionTypes[progress.type] ?? progress.type }),
        ` — You got ${progress.now} of ${progress.total} right (${percent(progress.now / progress.total)}) on this paper. You got ${progress.before} of ${progress.previousTotal} (${percent(progress.before / progress.previousTotal)}) on the previous paper with this question type. `,
        h("a", { href: "#/", text: "See your next practice suggestion" }))) : null,
    score.partialKey ? h("div", { class: "notice notice-warn", style: { marginBottom: "18px" } }, icon("alert"),
      h("p", { text: `This copy's answer key covers ${score.max} of ${score.total} questions, so the band is estimated from those. Unkeyed answers show "No key".` })) : null,
    h("div", { class: "grid grid-2", style: { marginBottom: "18px" } },
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: `By ${sectionLabel.toLowerCase()}` })),
        accuracyBars(Object.entries(sections).map(([number, value]) => ({ label: `${sectionLabel} ${number}`, ...value })), { weakBelow: 0.6 })),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "By question type" })),
        accuracyBars(Object.entries(types).map(([type, value]) => ({ label: index.questionTypes[type] ?? type, ...value })).sort((a, b) => a.correct / a.total - b.correct / b.total), { weakBelow: 0.6 }))),
    answersTable(attempt, index, persist, test),
    reflectionCard(attempt, persist),
    attempt.skill === "listening" ? listenAgain(test, attempt) : null,
    attempt.skill === "reading" ? h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", { text: "Passages" }), h("p", { text: "Find where each answer came from" })),
      test.reading.passages.map(passage => h("details", { class: "book", style: { marginBottom: "10px" } },
        h("summary", { style: { gridTemplateColumns: "1fr" } }, h("b", { text: passage.title === `Reading Passage ${passage.number}` ? `Passage ${passage.number}` : `Passage ${passage.number}: ${passage.title}` })),
        h("div", { style: { padding: "0 18px 18px" } },
          h("div", { class: "review-split" }, markedPaper(passage.textHtml, passage, attempt), markedPaper(passage.questionsHtml, passage, attempt)))))) : null);
  return view;
}

// --- Writing ------------------------------------------------------------------------------------------

function textStats(text) {
  const total = words(text);
  const sentences = (text.match(/[^.!?]+[.!?]+/g) ?? []).length || (total ? 1 : 0);
  const paragraphs = text.split(/\n\s*\n|\n/).filter(line => line.trim()).length;
  const tokens = (text.toLowerCase().match(/[a-z']+/g) ?? []);
  const variety = tokens.length ? new Set(tokens).size / tokens.length : 0;
  return { total, sentences, paragraphs, average: sentences ? total / sentences : 0, variety };
}

async function writingReview(attempt) {
  const test = await loadTest(attempt.book, attempt.test);
  const persist = persistFor(attempt);
  const tasks = attempt.writing?.tasks ?? [];
  const samples = test.writing?.samples ?? [];
  const overall = h("span", { class: "tile-value", "aria-live": "polite" });
  const markingNote = h("span", { class: "tile-note" });
  const refresh = () => {
    for (const task of tasks) task.band = criteriaBand(task.scores, WRITING_CRITERIA);
    attempt.writing.band = writingBand(tasks);
    attempt.score = { band: attempt.writing.band };
    overall.textContent = bandText(attempt.writing.band);
    const marked = tasks.reduce((count, task) => count + WRITING_CRITERIA.filter(c => Number.isFinite(task.scores?.[c.id])).length, 0);
    markingNote.textContent = attempt.writing.band === null ? `${marked} of 8 marked. Complete both tasks for an estimate.` : "Self-assessed. Task 2 counts twice as much as Task 1.";
  };
  refresh();
  const saveMarks = () => persist("Marks saved.");
  const cards = tasks.map(task => {
    const prompt = test.writing?.tasks.find(item => item.number === task.number);
    const stats = textStats(task.text);
    const taskBand = h("b", { text: bandText(task.band) });
    return h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", { text: `Task ${task.number}` }),
        h("p", {}, `${stats.total} words`, task.minWords && stats.total < task.minWords ? h("span", { class: "badge badge-bad", style: { marginLeft: "8px" }, text: `${task.minWords - stats.total} under the minimum` }) : null)),
      h("div", { class: "grid grid-2" },
        h("div", {},
          h("div", { class: "essay", text: task.text || "No answer written." }),
          h("p", { class: "tile-note", text: `${stats.paragraphs} paragraphs · ${stats.sentences} sentences · ${stats.average.toFixed(1)} words per sentence · ${percent(stats.variety)} different words` }),
          prompt ? h("details", { class: "table-toggle" }, h("summary", { text: "Show the task" }), taskPaper(prompt)) : null,
          samples.filter(sample => sample.task === task.number).map(sample => h("details", { class: "table-toggle" },
            h("summary", { text: sample.kind === "model" ? "Show the model answer" : `Show the Band ${sample.band} sample answer` }), writingAnswer(sample)))),
        h("div", {},
          h("h3", {}, "Mark this task (band ", taskBand, ")"),
          criteriaForm(WRITING_CRITERIA, task.scores ??= {}, () => {
            refresh();
            taskBand.textContent = bandText(task.band);
            saveMarks();
          }))));
  });
  return h("div", {}, ...header(attempt, actions(attempt)),
    h("div", { class: "score-strip" },
      h("div", { class: "tile" }, h("span", { class: "tile-label", text: "Writing band" }), overall, markingNote),
      scoreTile("Task 1 length", `${tasks.find(t => t.number === 1)?.words ?? 0} words`, "At least 150"),
      scoreTile("Task 2 length", `${tasks.find(t => t.number === 2)?.words ?? 0} words`, "At least 250"),
      scoreTile("Time used", minutes(attempt.durationSec), `of ${minutes(attempt.timeLimitSec)}`)),
    h("div", { class: "notice", style: { marginBottom: "18px" } }, icon("info"),
      h("p", { text: samples.length
        ? "Read each answer critically and compare it with the example answer for the task. Then choose a band for each criterion. Hover over a band to see what it means."
        : "Read each answer critically, then choose a band for each criterion. Hover over a band to see what it means." })),
    ...cards,
    reflectionCard(attempt, persist));
}

// --- Speaking -----------------------------------------------------------------------------------------

/** A player for one saved recording; its address comes from the server or this browser's storage. */
function recordingPlayer(item) {
  const player = h("audio", { controls: true, preload: "none", style: { width: "100%" } });
  const note = h("p", { class: "tile-note" });
  recordingSource(item).then(source => {
    if (source) player.src = source;
    else note.textContent = "This recording isn't saved in this browser.";
  });
  return h("div", {}, player, note);
}

async function speakingReview(attempt) {
  const test = await loadTest(attempt.book, attempt.test);
  const persist = persistFor(attempt);
  const speaking = attempt.speaking ??= { recordings: [], scores: {} };
  const overall = h("span", { class: "tile-value", "aria-live": "polite", text: bandText(criteriaBand(speaking.scores)) });
  const markingNote = h("span", { class: "tile-note" });
  const refresh = () => {
    const band = criteriaBand(speaking.scores);
    attempt.score = { band };
    overall.textContent = bandText(band);
    const marked = SPEAKING_CRITERIA.filter(c => Number.isFinite(speaking.scores?.[c.id])).length;
    markingNote.textContent = band === null ? `${marked} of 4 marked. Rate all four criteria for an estimate.` : "Self-assessed average of the four criteria.";
  };
  refresh();
  const saveMarks = () => persist("Marks saved.");
  return h("div", {}, ...header(attempt, actions(attempt)),
    h("div", { class: "score-strip" },
      h("div", { class: "tile" }, h("span", { class: "tile-label", text: "Speaking band" }), overall, markingNote),
      scoreTile("Recordings", String(speaking.recordings.length), "One per part"),
      scoreTile("Time", minutes(attempt.durationSec), "Real test: 11–14 minutes"),
      scoreTile("Part 2 talk", (() => {
        const part = speaking.recordings.find(item => item.part === 2);
        return part ? clock(part.seconds) : "–";
      })(), "Aim for the full two minutes")),
    h("div", { class: "grid grid-2" },
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Your recordings" })),
        speaking.recordings.length ? speaking.recordings.map(item => h("div", { style: { marginBottom: "12px" } },
          h("b", { text: `Part ${item.part}` }), h("span", { class: "tile-note", text: ` · ${clock(item.seconds)}` }),
          recordingPlayer(item)))
          : h("p", { class: "empty-note", text: "No recordings were saved for this attempt." }),
        speaking.notes ? h("div", {}, h("h3", { text: "Your Part 2 notes" }), h("div", { class: "essay", text: speaking.notes })) : null),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Mark yourself" })),
        criteriaForm(SPEAKING_CRITERIA, speaking.scores, () => {
          refresh();
          saveMarks();
        }))),
    reflectionCard(attempt, persist),
    test.speaking ? speakingQuestions(test.speaking) : null);
}

/** The test's questions: Part 1 and 3 topics, and the Part 2 card. */
function speakingQuestions(data) {
  const parts = data.parts ?? [];
  const topics = list => (list ?? []).map(topic => h("div", { class: "speak-topic" },
    h("h4", { text: topic.topic }), h("ul", {}, topic.questions.map(question => h("li", { text: question })))));
  const card = parts.find(part => part.number === 2)?.card;
  return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "The questions" })),
    data.note ? h("p", { class: "tile-note", text: data.note }) : null,
    h("div", { class: "speak-parts" },
      h("div", {}, h("h3", { text: "Part 1" }), topics(parts.find(part => part.number === 1)?.topics)),
      card ? h("div", {}, h("h3", { text: "Part 2" }), h("div", { class: "speak-card" },
        h("p", {}, h("b", { text: card.task })),
        card.points?.length ? h("p", { text: "You should say:" }) : null,
        card.points?.length ? h("ul", {}, card.points.map(point => h("li", { text: point }))) : null,
        card.explain ? h("p", { text: card.explain }) : null)) : null,
      h("div", {}, h("h3", { text: "Part 3" }), topics(parts.find(part => part.number === 3)?.topics))));
}

export async function renderReview(id) {
  const attempt = await getAttempt(id);
  if (!attempt) {
    return h("div", { class: "card" }, h("h1", { text: "Attempt not found" }), h("p", {}, "It may have been deleted. ", h("a", { href: "#/logbook", text: "Back to the logbook" })));
  }
  if (attempt.kind === "journal") {
    location.hash = "#/logbook";
    return h("p");
  }
  if (attempt.skill === "writing") return writingReview(attempt);
  if (attempt.skill === "speaking") return speakingReview(attempt);
  return objectiveReview(attempt);
}

export async function renderMockSummary(mockId) {
  const attempts = (await listAttempts({ refresh: true })).filter(attempt => attempt.mock?.id === mockId)
    .sort((a, b) => (a.mock.step ?? 0) - (b.mock.step ?? 0));
  if (!attempts.length) return h("div", { class: "card" }, h("h1", { text: "Mock test not found" }));
  const bands = Object.fromEntries(attempts.map(attempt => [attempt.skill, attemptBand(attempt)]));
  const overall = overallBand(bands);
  const first = attempts[0];
  return h("div", {},
    h("div", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "Full mock test" }),
      h("h1", { text: `${first.bookTitle} · ${first.testTitle}` }),
      h("p", { text: overall !== null ? "All four modules are scored." : "Mark your Writing and Speaking to complete the overall band." }))),
    h("div", { class: "score-strip" }, ["listening", "reading", "writing", "speaking"].map(skill => {
      const attempt = attempts.find(item => item.skill === skill);
      return h("a", { class: "tile", href: attempt ? `#/review/${encodeURIComponent(attempt.id)}` : `#/exam/${first.book}/${first.test}/${skill}`, style: { textDecoration: "none", color: "inherit" } },
        h("span", { class: "tile-label" }, h("span", { class: `skill-dot ${skill}` }), SKILL_NAMES[skill]),
        h("span", { class: "tile-value", text: bandText(bands[skill] ?? null) }),
        h("span", { class: "tile-note", text: attempt ? (bands[skill] === null ? "Open to mark it" : "Open the review") : "Not taken yet" }));
    })),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Overall band" })),
      h("p", { class: "tile-value", style: { fontSize: "48px", margin: 0 }, text: bandText(overall) }),
      h("p", { class: "tile-note", text: "IELTS averages the four skill bands and rounds to the nearest half band." })));
}
