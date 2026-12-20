// Question papers, with the answer boxes where the questions are, as in computer-delivered IELTS.
// The library (tools/papers.py) marks each answer place:
//   <span class="q-slot" data-q="7">        a gap: a text box (or a letter list) goes here
//   <span class="q-opt" data-q="11" data-v="A">   a printed option: its radio button (check box for "choose TWO")
//   <span class="q-ctl" data-q="14">        a question without a gap: its answer control
import { h, icon } from "../util.js";
import { libraryUrl } from "../api.js";
import { bindCheckboxes, screenInstructions } from "./controls.js";

const COUNT_WORDS = { 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE" };

function groupFor(section, n) {
  return section.groups?.find(group => n >= group.first && n <= group.last);
}

function questionFor(section, n) {
  return groupFor(section, n)?.questions.find(question => question.n === n);
}

export function enlargeFigure(figure) {
  const copy = figure.cloneNode(true);
  for (const name of ["tabindex", "role", "title", "loading"]) copy.removeAttribute(name);
  const close = h("button", { type: "button", text: "Close" });
  const zoom = h("button", { type: "button", text: "Zoom in" });
  const dialog = h("dialog", { class: "paper-figure-dialog", "aria-label": "Enlarged figure" },
    h("div", {}, zoom, close), copy);
  zoom.addEventListener("click", () => {
    zoom.textContent = dialog.classList.toggle("is-zoomed") ? "Fit to width" : "Zoom in";
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

/** The library's HTML as nodes, with pictures pointed at the library. */
function fragment(html) {
  const template = document.createElement("template");
  template.innerHTML = html ?? "";
  template.content.querySelectorAll("script, iframe, object, embed, style, link").forEach(node => node.remove());
  for (const img of template.content.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (src && !/^(?:[a-z]+:|\/\/)/i.test(src)) img.src = libraryUrl(src);
    img.loading = "lazy";
    img.decoding = "async";
    img.draggable = false;
  }
  for (const drawing of template.content.querySelectorAll(".paper-drawing")) {
    const scan = drawing.querySelector(".paper-scan");
    const toggle = h("button", { type: "button", class: "scan-toggle", text: "View source scan", "aria-expanded": "false" });
    toggle.addEventListener("click", () => {
      scan.hidden = !scan.hidden;
      toggle.textContent = scan.hidden ? "View source scan" : "Hide source scan";
      toggle.setAttribute("aria-expanded", String(!scan.hidden));
    });
    drawing.insertBefore(toggle, scan);
  }
  for (const figure of template.content.querySelectorAll("img, .task-figure > svg")) {
    figure.setAttribute("tabindex", "0");
    figure.setAttribute("role", "button");
    const name = figure.getAttribute("aria-label") || figure.getAttribute("alt") || "figure";
    figure.setAttribute("aria-label", "Enlarge " + name);
    figure.setAttribute("title", "Enlarge figure");
    const open = event => {
      event.preventDefault();
      event.stopPropagation();
      enlargeFigure(figure);
    };
    figure.addEventListener("click", open);
    figure.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") open(event);
    });
  }
  return template.content;
}

function adaptInstructions(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (/answer sheet/i.test(node.data)) node.data = screenInstructions(node.data);
  }
  // Empty lines in the original HTML marked page breaks in the printed test.
  for (const p of root.querySelectorAll("p")) {
    while (p.lastChild && (p.lastChild.nodeName === "BR" ||
        (p.lastChild.nodeType === Node.TEXT_NODE && !p.lastChild.data.trim()))) {
      p.lastChild.remove();
    }
    if (!p.textContent.trim() && !p.querySelector("img, .q-slot, .q-opt, .q-ctl")) p.remove();
  }
}

/** Mark how an answer did, in the review. */
function judge(element, result) {
  if (!result) return;
  if (!result.keyed) element.classList.add("is-unkeyed");
  else element.classList.add(result.correct ? "is-right" : "is-wrong");
}

function keyNote(result) {
  if (!result || !result.keyed || result.correct) return null;
  return h("span", { class: "x-key", title: "Correct answer", text: result.key || "–" });
}

/** A box to type in. A question with two gaps has a box for each, and a list of answers. */
function textBox(n, state, hooks, { review, wide = false, part = 0, parts = 1 } = {}) {
  const input = h("input", {
    class: wide ? "x-gap wide" : "x-gap", type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    placeholder: String(n), "aria-label": parts > 1 ? `Question ${n}, box ${part + 1} of ${parts}` : `Question ${n}`, maxlength: "120",
  });
  const value = review ? review[n]?.value : state.answers[n];
  const typed = Array.isArray(value) ? value : parts > 1 && review ? String(value ?? "").split(" + ") : [value];
  input.value = typed[part] ?? "";
  if (review) {
    input.readOnly = true;
    judge(input, review[n]);
  } else {
    input.addEventListener("input", () => {
      if (parts === 1) return hooks.onAnswer(n, input.value);
      const given = [state.answers[n]].flat();
      hooks.onAnswer(n, Array.from({ length: parts }, (_, i) => i === part ? input.value : given[i] ?? ""));
    });
    input.addEventListener("focus", () => hooks.onFocus(n));
  }
  return input;
}

function letterList(n, options, state, hooks, { review, placeholder = String(n) } = {}) {
  const select = h("select", { class: "x-gap x-gap-select", "aria-label": `Question ${n}` },
    h("option", { value: "", text: placeholder }), (options ?? []).map(option => h("option", { value: option, text: option })));
  select.value = review ? (review[n]?.value ?? "") : (state.answers[n] ?? "");
  if (review) {
    select.disabled = true;
    judge(select, review[n]);
  } else {
    select.addEventListener("change", () => hooks.onAnswer(n, select.value));
    select.addEventListener("focus", () => hooks.onFocus(n));
  }
  return select;
}

/** Radio buttons, one option to a row as in the official test (TRUE / FALSE / NOT GIVEN, A B C D). */
function radioRow(n, options, state, hooks, { review } = {}) {
  const row = h("span", { class: "x-choice x-inline-choice x-choice-list", role: "radiogroup", "aria-label": `Question ${n}` });
  const value = review ? review[n]?.value : state.answers[n];
  for (const option of options ?? []) {
    const radio = h("input", { type: "radio", name: `q${n}`, value: option });
    radio.checked = value === option;
    if (review) radio.disabled = true;
    else {
      radio.addEventListener("change", () => hooks.onAnswer(n, option));
      radio.addEventListener("focus", () => hooks.onFocus(n));
    }
    row.append(h("label", {}, radio, option));
  }
  if (review) judge(row, review[n]);
  return row;
}

/** Check boxes for a set that doesn't have options printed on separate lines. */
function setBoxes(members, limit, options, state, hooks, { review } = {}) {
  const row = h("span", { class: "x-choice x-inline-choice multi", role: "group", "aria-label": `Question ${members.join(" to ")}, choose ${limit}` });
  const boxes = [];
  for (const option of options ?? []) {
    const box = h("input", { type: "checkbox", value: option, name: `q${members[0]}` });
    boxes.push(box);
    row.append(h("label", {}, box, option));
  }
  bindCheckboxes(boxes, members, limit, state, hooks, review);
  return row;
}

function anchor(holder, members) {
  holder.id = `q-${members[0]}`;
  holder.dataset.q = members[0];
  for (const member of members.slice(1)) holder.append(h("span", { id: `q-${member}`, class: "visually-hidden" }));
}

/** The answer control for one question (or one "choose TWO" set) without a gap in the text. */
function control(n, section, state, hooks, options) {
  const group = groupFor(section, n);
  const question = questionFor(section, n);
  const review = options.review;
  const members = question?.set?.length > 1 ? question.set.filter(member => groupFor(section, member)) : [n];
  const limit = question?.all?.length || members.length;
  const range = members.length > 1 ? `${members[0]}–${members.at(-1)}` : n;
  const holder = h("span", { class: "x-q x-ctl" }, h("span", { class: "x-qn", text: range }));
  anchor(holder, members);
  if (group?.input === "text") {
    const wide = group.type === "short-answer";
    for (let part = 0; part < limit; part += 1) holder.append(textBox(n, state, hooks, { ...options, wide, part, parts: limit }));
  } else if (limit > 1) {
    holder.append(setBoxes(members, limit, group?.options, state, hooks, options));
    if (!review) holder.append(h("span", { class: "x-multi-note", text: `Choose ${COUNT_WORDS[limit] ?? limit}.` }));
  } else {
    const choices = group?.options ?? [];
    holder.append(group?.type?.startsWith("matching") || choices.length > 7
      ? letterList(n, choices, state, hooks, { ...options, placeholder: "" }) : radioRow(n, choices, state, hooks, options));
  }
  if (review) {
    const missed = members.map(member => review[member]).find(result => result?.keyed && !result.correct);
    if (missed) holder.append(keyNote(missed));
  }
  return { holder, members };
}

/** Take the printed number off "14. Paragraph B", so its number box can stand there instead. */
function takeNumber(text, n) {
  const number = text?.nodeType === Node.TEXT_NODE && text.data.match(new RegExp(`^\\s*${n}\\.?\\s+`));
  if (number) text.data = text.data.slice(number[0].length);
  return Boolean(number);
}

/** Give a statement and its control one row: [14] Paragraph B, and its answer. */
function joinStatement(span, holder, n) {
  const line = [];
  for (let node = span.previousSibling; node && node.nodeName !== "BR"; node = node.previousSibling) line.unshift(node);
  if (takeNumber(line[0], n)) holder.querySelector(".x-qn").after(h("span", { class: "x-statement" }, line));
}

/** Turn a printed option ("A  dark red") into a labelled radio button or check box. */
function option(span, section, state, { review }) {
  const members = span.dataset.q.split(",").map(Number);
  const value = span.dataset.v;
  const multi = members.length > 1 || questionFor(section, members[0])?.all?.length > 1;
  const input = h("input", { type: multi ? "checkbox" : "radio", name: `q${members[0]}`, value });
  const label = h("label", { class: "x-opt" }, input, h("b", { class: "x-opt-letter", text: value }));
  span.replaceWith(label);
  // The option's text runs to the end of its line.
  const description = h("span");
  let next = label.nextSibling;
  while (next && !(next.nodeName === "BR" || next.nodeType === 1 && (next.matches?.(".q-opt, .x-opt, p, div, table, ul, ol")))) {
    const moving = next;
    next = next.nextSibling;
    description.append(moving);
  }
  if (description.textContent.trim() || description.querySelector("img")) label.append(description);
  if (next?.nodeName === "BR") next.remove();
  if (!multi) input.checked = value === (review ? review[members[0]]?.value : state.answers[members[0]]);
  return { label, input, members, value };
}

function reviewOptions(items, section, members) {
  const keyed = members.flatMap(member => {
    const question = questionFor(section, member);
    return question?.all?.flat() ?? question?.accept ?? [];
  });
  for (const { label, input, value } of items) {
    input.disabled = true;
    if (keyed.includes(value)) label.classList.add("is-key");
    if (input.checked) label.classList.add(keyed.includes(value) ? "is-right" : "is-wrong");
  }
}

/**
 * Render a question paper (or a passage) with live answer places.
 * state.answers holds the answers; hooks: { onAnswer(n, value), onFocus(n) }.
 * options.review: { [n]: { value, correct, keyed, key } } shows a marked paper instead.
 */
export function renderPaper(html, section, state, hooks, options = {}) {
  const root = h("div", { class: "x-paper" });
  root.append(fragment(html));
  if (html === section.questionsHtml) adaptInstructions(root);

  const gaps = [...root.querySelectorAll(".q-slot")];
  for (const span of gaps) {
    const n = Number(span.dataset.q);
    const group = groupFor(section, n);
    const own = gaps.filter(gap => gap.dataset.q === span.dataset.q);
    const part = own.indexOf(span);
    const box = group?.input === "choice" || group?.input === "multi"
      ? letterList(n, group.options, state, hooks, options)
      : textBox(n, state, hooks, { ...options, part, parts: own.length });
    const holder = h("span", { class: "x-q x-slot", id: part ? null : `q-${n}`, dataset: { q: n } }, box);
    const note = options.review && part === own.length - 1 ? keyNote(options.review[n]) : null;
    if (note) holder.append(note);
    span.replaceWith(holder);
  }

  const sets = new Map();
  for (const span of [...root.querySelectorAll(".q-opt")]) {
    const made = option(span, section, state, options);
    const key = made.members.join(",");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(made);
  }
  for (const [key, items] of sets) {
    const members = key.split(",").map(Number);
    // In a tick table a question's options sit in separate cells: its row holds them.
    const cells = new Set(items.map(item => item.label.closest("td, th")));
    const row = cells.size > 1 && !cells.has(null) ? items[0].label.closest("tr") : null;
    const block = row ?? items[0].label.closest("p, li, td, div") ?? items[0].label;
    if (!block.id) {
      block.classList.add("x-q", "x-opt-block");
      if (members.length === 1 && takeNumber(block.firstChild, members[0])) block.prepend(h("span", { class: "x-qn", text: members[0] }));
      anchor(block, members);
    } else {
      // Another question already owns this paragraph: anchor on this question's own options.
      items.forEach(item => item.label.classList.add("x-q"));
      anchor(items[0].label, members);
    }
    const inputs = items.map(item => item.input);
    const limit = questionFor(section, members[0])?.all?.length || members.length;
    if (limit > 1) {
      bindCheckboxes(inputs, members, limit, state, hooks, options.review);
    } else if (!options.review) {
      inputs.forEach(input => input.addEventListener("change", () => hooks.onAnswer(members[0], input.value)));
      inputs.forEach(input => input.addEventListener("focus", () => hooks.onFocus(members[0])));
    }
    if (options.review) reviewOptions(items, section, members);
  }

  const done = new Set(sets.size ? [...sets.keys()].flatMap(key => key.split(",").map(Number)) : []);
  for (const span of [...root.querySelectorAll(".q-ctl")]) {
    const numbers = span.dataset.q.split(",").map(Number);
    const holders = [];
    for (const n of numbers) {
      if (done.has(n)) continue;
      const { holder, members } = control(n, section, state, hooks, options);
      members.forEach(member => done.add(member));
      if (numbers.length === 1) joinStatement(span, holder, n);
      holders.push(holder);
    }
    span.replaceWith(...holders);
  }
  return root;
}

// --- Highlights and notes ---------------------------------------------------------------------------
// As in the official test: select some words, right-click them and choose Highlight or Note.
// Right-click a highlight to clear it. Places are character offsets into the paper's text, so they
// stay put when the paper is drawn again.

function textNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest("select, option, .x-qn, .x-key, button, svg")
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

/** How many characters of the paper's text come before a point in it. */
function offsetOf(root, container, offset) {
  const point = document.createRange();
  point.setStart(container, offset);
  point.collapse(true);
  let total = 0;
  for (const node of textNodes(root)) {
    if (node === container) return total + offset;
    if (point.comparePoint(node, 0) >= 0) return total;
    total += node.length;
  }
  return total;
}

function unmark(root) {
  for (const mark of [...root.querySelectorAll("mark.x-mark")]) mark.replaceWith(...mark.childNodes);
  root.normalize();
}

/** Wrap the highlighted and noted stretches of text in <mark>s. They may overlap. */
function paint(root, highlights, notes) {
  unmark(root);
  const spans = [
    ...highlights.map(([a, b], index) => ({ a, b, hl: index })),
    ...notes.map(note => ({ a: note.range[0], b: note.range[1], note: note.id })),
  ].filter(span => span.b > span.a);
  if (!spans.length) return;
  let position = 0;
  const work = [];
  for (const node of textNodes(root)) {
    const start = position;
    const end = position + node.length;
    position = end;
    const touching = spans.filter(span => span.a < end && span.b > start);
    if (!touching.length) continue;
    const cuts = new Set([0, node.length]);
    for (const span of touching) {
      cuts.add(Math.max(0, span.a - start));
      cuts.add(Math.min(node.length, span.b - start));
    }
    work.push({ node, start, cuts: [...cuts].sort((x, y) => x - y), touching });
  }
  for (const { node, start, cuts, touching } of work) {
    let rest = node;
    for (let k = 1; k < cuts.length; k += 1) {
      const piece = rest;
      if (k < cuts.length - 1) rest = piece.splitText(cuts[k] - cuts[k - 1]);
      const from = start + cuts[k - 1];
      const to = start + cuts[k];
      const over = touching.filter(span => span.a <= from && span.b >= to);
      if (!over.length || !piece.data.trim()) continue;
      const highlight = over.find(span => span.hl !== undefined);
      const note = over.find(span => span.note !== undefined);
      const mark = h("mark", { class: `x-mark${highlight ? " is-hl" : ""}${note ? " is-note" : ""}` });
      if (highlight) mark.dataset.hl = String(highlight.hl);
      if (note) {
        mark.dataset.note = note.note;
        mark.title = "Click to open your note";
      }
      piece.replaceWith(mark);
      mark.append(piece);
    }
  }
}

let openMenu = null;

/** A small right-click menu. items: [{ label, icon, run }] */
export function contextMenu(x, y, items) {
  openMenu?.close();
  const menu = h("div", { class: "x-menu", role: "menu" });
  const close = () => {
    menu.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", close);
    window.removeEventListener("resize", close);
    if (openMenu?.menu === menu) openMenu = null;
  };
  const outside = event => {
    if (!menu.contains(event.target)) close();
  };
  const onKey = event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  for (const item of items) {
    const button = h("button", { type: "button", role: "menuitem" }, icon(item.icon), h("span", { text: item.label }));
    button.addEventListener("click", () => {
      close();
      item.run();
    });
    menu.append(button);
  }
  (document.querySelector("#exam:not([hidden])") ?? document.body).append(menu);
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 8))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 8))}px`;
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  openMenu = { menu, close };
}

/**
 * Highlights and notes on a paper drawn from text.
 * highlights: [[start, end]], changed in place. notes(): this paper's notes ({ id, range }).
 * addNote(range, quote) makes a note; openNote(id) shows it; onChange() after any change.
 * Returns { repaint } for when notes change elsewhere.
 */
export function annotate(root, { highlights, notes, addNote, openNote, onChange }) {
  const merge = () => {
    highlights.sort((a, b) => a[0] - b[0]);
    for (let i = highlights.length - 1; i > 0; i -= 1) {
      if (highlights[i][0] <= highlights[i - 1][1]) {
        highlights[i - 1][1] = Math.max(highlights[i - 1][1], highlights[i][1]);
        highlights.splice(i, 1);
      }
    }
  };
  const repaint = () => paint(root, highlights, notes());
  root.addEventListener("contextmenu", event => {
    if (event.target.closest?.("input, textarea, select, button")) return;
    const selection = window.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null;
    const inside = range && root.contains(range.startContainer) && root.contains(range.endContainer);
    const hit = event.target.closest?.("mark.x-mark");
    const items = [];
    if (inside) {
      const start = offsetOf(root, range.startContainer, range.startOffset);
      const end = offsetOf(root, range.endContainer, range.endOffset);
      const quote = selection.toString().replace(/\s+/g, " ").trim();
      if (end > start && quote) {
        items.push({ label: "Note", icon: "note", run: () => {
          window.getSelection()?.removeAllRanges();
          addNote([start, end], quote);
          repaint();
        } });
        items.push({ label: "Highlight", icon: "highlight", run: () => {
          window.getSelection()?.removeAllRanges();
          highlights.push([start, end]);
          merge();
          repaint();
          onChange?.();
        } });
      }
    } else if (hit) {
      if (hit.dataset.hl !== undefined) {
        items.push({ label: "Clear", icon: "x", run: () => {
          highlights.splice(Number(hit.dataset.hl), 1);
          repaint();
          onChange?.();
        } });
      }
      if (highlights.length) {
        items.push({ label: "Clear all", icon: "trash", run: () => {
          highlights.length = 0;
          repaint();
          onChange?.();
        } });
      }
      if (hit.dataset.note) items.push({ label: "Open note", icon: "note", run: () => openNote(hit.dataset.note) });
    }
    if (!items.length) return;
    event.preventDefault();
    contextMenu(event.clientX, event.clientY, items);
  });
  root.addEventListener("click", event => {
    const hit = event.target.closest?.("mark.x-mark.is-note");
    if (hit && window.getSelection()?.isCollapsed !== false) openNote(hit.dataset.note);
  });
  repaint();
  return { repaint };
}
