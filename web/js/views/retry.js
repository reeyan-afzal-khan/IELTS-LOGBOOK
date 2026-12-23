import { h, icon, formatDate, SKILL_NAMES, blank } from "../util.js";
import { listAttempts, loadIndex, loadTest, saveAttempt, saveWarning, librarySource } from "../api.js";
import { renderPaper } from "../exam/paper.js";
import { answered } from "../exam/controls.js";
import { partPlayer, transcriptParts, transcriptText, answerExplanation } from "./material.js";
import { reviewQueue, retryBatch, checkRetry } from "../retries.js";

const dueDate = day => formatDate(day + "T12:00:00", true);
const linkTo = item => `#/retry/${encodeURIComponent(item.attempt.id)}/${item.question.n}`;
const countText = n => `${n} ${n === 1 ? "mistake" : "mistakes"}`;

export function retryCard(attempts, index, id) {
  const { ready, waiting, retired, next } = reviewQueue(attempts, index, { id });
  if (!ready.length && !waiting && !retired) return null;
  const first = ready[0];
  const message = first ? `${countText(ready.length)} due${id ? " on this paper" : ""}` : "Review complete";
  const detail = first ? `${SKILL_NAMES[first.attempt.skill]} next. Try up to five questions before seeing the key.`
    : next ? `Your next review is due on ${dueDate(next)}.` : "You’ve completed every scheduled review for these questions.";
  return h("section", { class: "retry-banner", "aria-label": "Mistake review" },
    h("div", { class: "retry-symbol" }, icon("replay")),
    h("div", { class: "retry-intro" }, h("h2", { text: message }), h("p", { text: detail })),
    waiting || retired ? h("div", { class: "retry-counts" },
      h("span", {}, h("b", { text: waiting }), " scheduled"), h("span", {}, h("b", { text: retired }), " completed")) : null,
    first ? h("a", { class: "btn btn-primary", href: linkTo(first) }, "Retry mistakes", icon("arrow-right")) : null);
}

function paperPane(title, content) {
  return h("section", { class: "retry-pane" }, h("h2", { text: title }),
    h("div", { class: "review-paper", tabindex: "0", "aria-label": title, role: "region" }, content));
}

function retryResults(batch, result, index) {
  const { correct, marks, retries } = result;
  const { questions, due } = batch;
  const rows = questions.map(q => {
    const mark = marks[q.n];
    const scheduled = due.includes(q.n);
    const day = retries[q.n]?.due;
    const note = !scheduled ? "Part of the set" : day ? `Retry ${dueDate(day)}` : "Review complete";
    return h("li", { class: "retry-row" },
      h("span", { class: mark.correct ? "badge badge-good" : "badge badge-bad", text: `Q${q.n}  ${mark.correct ? "Correct" : "Missed"}` }),
      h("div", {}, h("b", { text: index.questionTypes[q.type] ?? q.type }),
        h("p", {}, "Your answer was ", h("strong", { text: mark.value || "blank" }), "."),
        mark.correct ? null : h("p", {}, "The key gives ", h("strong", { text: q.key || q.accept.join(" / ") }), "."),
        answerExplanation(q.explanation)),
      h("small", { text: note }));
  });
  return h("div", {}, h("p", { class: "eyebrow", text: "Review results" }),
    h("h2", { text: `${correct} of ${due.length} previous ${due.length === 1 ? "mistake" : "mistakes"} corrected` }),
    h("ul", { class: "retry-results" }, rows));
}

export async function renderRetry(id, first) {
  const [attempts, index] = await Promise.all([listAttempts({ refresh: true }), loadIndex()]);
  const queue = reviewQueue(attempts, index, { id });
  const pending = queue.ready[0];
  const back = h("a", { href: "#/", class: "dash-link" }, icon("arrow-left"), "Dashboard");
  const home = h("a", { class: "btn btn-secondary", href: "#/" }, icon("arrow-left"), "Dashboard");
  if (!pending) return h("div", { class: "sections" }, blank("check", h("h1", { text: "Nothing due on this paper" }),
    "Only the latest attempt on each paper in your current library counts.", home), retryCard(attempts, index));
  const attempt = pending.attempt;
  const test = await loadTest(attempt.book, attempt.test);
  const batch = retryBatch(queue, test, first);
  if (!batch) return blank("alert", h("h1", { text: "Questions unavailable" }),
    "The current paper no longer matches this attempt. Open the original library or take the updated test.", home);
  const { questions, section, due } = batch;
  const reading = attempt.skill === "reading";
  const title = `${SKILL_NAMES[attempt.skill]} · ${reading ? "Passage" : "Part"} ${section.number}`;
  const state = { answers: {} };
  const save = h("button", { type: "button", class: "btn btn-primary", disabled: true, text: "Check answers" });
  const meter = h("span", { role: "status" });
  const warning = h("p", { class: "tile-note", role: "alert" });
  const resultBox = h("section", { class: "retry-feedback", tabindex: "-1", hidden: true });
  const jump = h("div", { class: "retry-jump", role: "group", "aria-label": "Go to question" });
  const controls = new Map();
  const numbers = new Set(questions.map(q => q.n));
  function sync() {
    let complete = 0;
    for (const [i, q] of questions.entries()) {
      const done = answered(state.answers[q.n]);
      if (done) complete++;
      jump.children[i].classList.toggle("filled", done);
      jump.children[i].setAttribute("aria-label", `Question ${q.n}, ${done ? "answered" : "unanswered"}`);
    }
    meter.textContent = `${complete} of ${questions.length} answered`;
    save.disabled = complete !== questions.length;
  }
  const hooks = { onAnswer(n, value) { state.answers[n] = value; sync(); }, onFocus() {} };
  const paper = renderPaper(reading ? section.questionsHtml : section.html, section, state, hooks);
  for (const input of paper.querySelectorAll("input, select")) {
    const n = Number(input.name?.match(/^q(\d+)$/)?.[1] ?? input.closest("[data-q]")?.dataset.q);
    if (!numbers.has(n)) {
      input.disabled = true;
      input.classList.add("retry-inactive");
      continue;
    }
    if (!controls.has(n)) controls.set(n, input);
    input.closest(".x-q")?.classList.add("is-current");
    input.classList.add("retry-active");
  }
  for (const q of questions) {
    const field = controls.get(q.n) ?? controls.get(q.set?.[0]);
    jump.append(h("button", { type: "button", text: String(q.n), onclick() {
      field?.scrollIntoView({ block: "center", inline: "nearest" });
      field?.focus({ preventScroll: true });
    } }));
  }
  sync();
  const player = !reading && partPlayer(section.audio);
  const transcript = !reading && transcriptParts(test.listening).find(p => p.number === section.number);
  const hasSet = questions.some(q => q.set?.length > 1);
  const sectionLabel = `Questions ${questions.map(q => q.n).join(", ")}`;
  const instructions = hasSet ? "Answer every item in a linked set. The entire set must be correct to advance."
    : "Answer the highlighted questions. Other questions are here for context.";
  const work = h("div", { class: `retry-work${reading ? " reading" : ""}` },
    reading ? paperPane("Reading passage", renderPaper(section.textHtml, section, state, hooks)) : null,
    paperPane(sectionLabel, paper));
  const toolbar = h("div", { class: "retry-bar" }, jump, meter, save);
  const view = h("div", { class: "retry-view" },
    h("nav", { class: "crumbs" }, back, h("span", { text: "/" }), "Mistake review"),
    h("div", { class: "page-head" }, h("div", {},
      h("p", { class: "eyebrow", text: `${test.bookTitle} · ${test.title}` }), h("h1", { text: title }),
      h("p", { text: `${instructions} Your original band stays the same.` }))),
    player || (!reading ? h("p", { class: "notice notice-warn", text: "This recording is unavailable. Reopen your library to play it." }) : null),
    toolbar, warning, resultBox, work,
    h("p", { class: "tile-note", text: "Correct answers come back after 1, 3 and 7 days. A fourth correct review completes the question. Misses return tomorrow." }));
  if (player) player.addEventListener("error", () => {
    warning.textContent = `Audio could not load. Check your connection${librarySource() === "site" ? "" : " or library folder"}.`;
  });
  // Scroll only the question pane, leaving the heading and audio in view.
  requestAnimationFrame(() => {
    const input = controls.values().next().value;
    const pane = paper.parentElement;
    if (input && view.isConnected) {
      const offset = input.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      if (offset > pane.clientHeight - 80) pane.scrollTop = offset - 140;
    }
  });
  save.addEventListener("click", async () => {
    if (save.disabled) return;
    save.disabled = true;
    if (player) player.pause();
    const result = checkRetry(batch, state.answers);
    const fields = [...paper.querySelectorAll(".retry-active")];
    const enabled = fields.filter(field => !field.disabled);
    fields.forEach(field => { field.disabled = true; });
    try {
      const current = await listAttempts({ refresh: true });
      const fresh = reviewQueue(current, index, { id: attempt.id });
      const latest = fresh.ready[0]?.attempt;
      if (!latest || due.some(n => !fresh.ready.some(item => item.question.n === n))) {
        warning.textContent = "This review has changed. Return to the dashboard for your current questions.";
        return;
      }
      const retries = { ...latest.retries };
      for (const n of due) retries[n] = result.retries[n];
      const saved = await saveAttempt({ ...latest, retries });
      if (saved.failed) throw new Error("Save failed");
      warning.textContent = saveWarning(saved) ?? "";
      const updated = current.map(a => a.id === latest.id ? saved.attempt : a);
      const next = reviewQueue(updated, index).ready[0];
      const follow = next ? h("a", { class: "btn btn-primary", href: linkTo(next) }, "Next review", icon("arrow-right"))
        : h("a", { class: "btn btn-primary", href: "#/", text: "Back to dashboard" });
      resultBox.replaceChildren(h("div", {}, retryResults(batch, result, index),
        transcript ? h("details", { class: "retry-transcript" }, h("summary", { text: "Read the transcript" }),
          transcriptText(transcript, result.marks, player, section.audio?.start)) : null,
        h("div", { class: "btn-row" }, follow, h("a", { class: "btn btn-secondary", href: `#/review/${encodeURIComponent(attempt.id)}`, text: "Full review" }))));
      toolbar.hidden = true;
      resultBox.hidden = false;
      resultBox.focus({ preventScroll: true });
      resultBox.scrollIntoView({ block: "nearest" });
    } catch {
      warning.textContent = "This review could not be saved. Keep this page open, check your storage and try again.";
      enabled.forEach(field => { field.disabled = false; });
      save.disabled = false;
    }
  });
  return view;
}
