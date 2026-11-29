// Question papers as text (from the saved website pages), with the answer boxes where the
// questions are, as in computer-delivered IELTS. The library marks each answer place:
//   <span class="q-slot" data-q="7">        a gap: a text box (or a letter list) goes here
//   <span class="q-opt" data-q="11" data-v="A">   a printed option: its radio button (check box for "choose TWO")
//   <span class="q-ctl" data-q="14">        a question without a gap: its answer control
import { h } from "../util.js";
import { libraryUrl } from "../api.js";

const COUNT_WORDS = { 2: "TWO", 3: "THREE", 4: "FOUR" };

function groupFor(section, n) {
  return section.groups?.find(group => n >= group.first && n <= group.last);
}

function questionFor(section, n) {
  return groupFor(section, n)?.questions.find(question => question.n === n);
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
  return template.content;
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

function textBox(n, state, hooks, { review, wide = false } = {}) {
  const input = h("input", {
    class: wide ? "x-gap wide" : "x-gap", type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    placeholder: String(n), "aria-label": `Question ${n}`, maxlength: "120",
  });
  input.value = review ? (review[n]?.value ?? "") : (state.answers[n] ?? "");
  if (review) {
    input.readOnly = true;
    judge(input, review[n]);
  } else {
    input.addEventListener("input", () => hooks.onAnswer(n, input.value));
    input.addEventListener("focus", () => hooks.onFocus(n));
  }
  return input;
}

function letterList(n, options, state, hooks, { review } = {}) {
  const select = h("select", { class: "x-gap x-gap-select", "aria-label": `Question ${n}` },
    h("option", { value: "", text: String(n) }), (options ?? []).map(option => h("option", { value: option, text: option })));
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

/** Radio buttons in a row (TRUE / FALSE / NOT GIVEN, A B C D). */
function radioRow(n, options, state, hooks, { review } = {}) {
  const row = h("span", { class: "x-choice x-inline-choice", role: "radiogroup", "aria-label": `Question ${n}` });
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

/** Check boxes for a "choose TWO" set: the letters picked fill the set's questions in order. */
function setBoxes(members, options, state, hooks, { review } = {}) {
  const chosen = new Set(members.map(member => (review ? review[member]?.value : state.answers[member])).filter(Boolean));
  const row = h("span", { class: "x-choice x-inline-choice multi", role: "group", "aria-label": `Questions ${members.join(" and ")}` });
  const boxes = [];
  const sync = () => {
    const picked = boxes.filter(box => box.checked).map(box => box.value).sort();
    members.forEach((member, index) => hooks.onAnswer(member, picked[index] ?? ""));
    for (const box of boxes) box.disabled = !box.checked && picked.length >= members.length;
  };
  for (const option of options ?? []) {
    const box = h("input", { type: "checkbox", value: option, name: `q${members[0]}` });
    box.checked = chosen.has(option);
    if (review) box.disabled = true;
    else {
      box.addEventListener("change", sync);
      box.addEventListener("focus", () => hooks.onFocus(members[0]));
    }
    boxes.push(box);
    row.append(h("label", {}, box, option));
  }
  if (!review) for (const box of boxes) box.disabled = !box.checked && chosen.size >= members.length;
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
  const holder = h("span", { class: "x-q x-ctl" }, h("span", { class: "x-qn", text: members.join("–") }));
  anchor(holder, members);
  if (members.length > 1) {
    holder.append(setBoxes(members, group?.options, state, hooks, options),
      review ? null : h("span", { class: "x-multi-note", text: `Choose ${COUNT_WORDS[members.length] ?? members.length}.` }));
    if (review) members.forEach(member => judge(holder, review[member]));
  } else if (group?.input === "choice" || group?.input === "multi") {
    const choices = group.options ?? [];
    holder.append(group.type === "matching-headings" || choices.length > 7
      ? letterList(n, choices, state, hooks, options) : radioRow(n, choices, state, hooks, options));
  } else {
    holder.append(textBox(n, state, hooks, { ...options, wide: group?.type === "short-answer" }));
  }
  if (review) members.forEach(member => {
    const note = keyNote(review[member]);
    if (note) holder.append(note);
  });
  return { holder, members };
}

/** Turn a printed option ("A  dark red") into a labelled radio button or check box. */
function option(span, section, state, hooks, { review }) {
  const members = span.dataset.q.split(",").map(Number);
  const value = span.dataset.v;
  const multi = members.length > 1;
  const input = h("input", { type: multi ? "checkbox" : "radio", name: `q${members[0]}`, value });
  const label = h("label", { class: "x-opt" }, input, h("b", { class: "x-opt-letter", text: value }));
  span.replaceWith(label);
  // The option's text runs to the end of its line.
  let next = label.nextSibling;
  while (next && !(next.nodeName === "BR" || next.nodeType === 1 && (next.matches?.(".q-opt, .x-opt, p, div, table, ul, ol")))) {
    const moving = next;
    next = next.nextSibling;
    label.append(moving);
  }
  if (next?.nodeName === "BR") next.remove();
  const current = members.map(member => (review ? review[member]?.value : state.answers[member]));
  input.checked = current.includes(value);
  if (review) {
    input.disabled = true;
    const keyed = members.flatMap(member => questionFor(section, member)?.accept ?? []);
    if (keyed.includes(value)) label.classList.add("is-key");
    if (input.checked) label.classList.add(keyed.includes(value) ? "is-right" : "is-wrong");
  }
  return { label, input, members, value };
}

/**
 * Render a question paper (or a passage) with live answer places.
 * state.answers holds the answers; hooks: { onAnswer(n, value), onFocus(n) }.
 * options.review: { [n]: { value, correct, keyed, key } } shows a marked paper instead.
 */
export function renderPaper(html, section, state, hooks, options = {}) {
  const root = h("div", { class: "x-paper" });
  root.append(fragment(html));

  for (const span of [...root.querySelectorAll(".q-slot")]) {
    const n = Number(span.dataset.q.split(",")[0]);
    const group = groupFor(section, n);
    const box = group?.input === "choice" || group?.input === "multi"
      ? letterList(n, group.options, state, hooks, options) : textBox(n, state, hooks, options);
    const holder = h("span", { class: "x-q x-slot", id: `q-${n}`, dataset: { q: n } }, box);
    const note = options.review ? keyNote(options.review[n]) : null;
    if (note) holder.append(note);
    span.replaceWith(holder);
  }

  const sets = new Map();
  for (const span of [...root.querySelectorAll(".q-opt")]) {
    const made = option(span, section, state, hooks, options);
    const key = made.members.join(",");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(made);
  }
  for (const [key, items] of sets) {
    const members = key.split(",").map(Number);
    const block = items[0].label.closest("p, li, td, div") ?? items[0].label;
    if (!block.id) {
      block.classList.add("x-q", "x-opt-block");
      anchor(block, members);
    } else {
      // Another question already owns this paragraph: anchor on this question's own options.
      items.forEach(item => item.label.classList.add("x-q"));
      anchor(items[0].label, members);
    }
    if (options.review) {
      members.forEach(member => judge(block, options.review[member]));
      continue;
    }
    const inputs = items.map(item => item.input);
    if (members.length > 1) {
      const sync = () => {
        const picked = inputs.filter(input => input.checked).map(input => input.value).sort();
        members.forEach((member, index) => hooks.onAnswer(member, picked[index] ?? ""));
        for (const input of inputs) input.disabled = !input.checked && picked.length >= members.length;
      };
      inputs.forEach(input => input.addEventListener("change", sync));
      const count = inputs.filter(input => input.checked).length;
      for (const input of inputs) input.disabled = !input.checked && count >= members.length;
    } else {
      inputs.forEach(input => input.addEventListener("change", () => hooks.onAnswer(members[0], input.value)));
    }
    inputs.forEach(input => input.addEventListener("focus", () => hooks.onFocus(members[0])));
  }

  const done = new Set(sets.size ? [...sets.keys()].flatMap(key => key.split(",").map(Number)) : []);
  for (const span of [...root.querySelectorAll(".q-ctl")]) {
    const numbers = span.dataset.q.split(",").map(Number);
    const holders = [];
    for (const n of numbers) {
      if (done.has(n)) continue;
      const { holder, members } = control(n, section, state, hooks, options);
      members.forEach(member => done.add(member));
      holders.push(holder);
    }
    span.replaceWith(...holders);
  }
  return root;
}

// --- Highlighting text ------------------------------------------------------------------------------

function textNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest("select, option, .x-qn, .x-key, button")
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function offsetOf(root, container, offset) {
  let total = 0;
  for (const node of textNodes(root)) {
    if (node === container) return total + offset;
    if (container.nodeType === 1 && container.contains(node) && [...container.childNodes].indexOf(node) >= offset) return total;
    total += node.length;
  }
  return total;
}

function unmark(root) {
  for (const mark of [...root.querySelectorAll("mark.x-mark")]) mark.replaceWith(...mark.childNodes);
  root.normalize();
}

function mark(root, ranges) {
  unmark(root);
  if (!ranges.length) return;
  let position = 0;
  const pieces = [];
  for (const node of textNodes(root)) {
    const start = position;
    const end = position + node.length;
    position = end;
    ranges.forEach(([a, b], index) => {
      const from = Math.max(a, start);
      const to = Math.min(b, end);
      if (from < to && node.data.slice(from - start, to - start).trim()) pieces.push({ node, from: from - start, to: to - start, index });
    });
  }
  for (const piece of pieces.reverse()) {
    let target = piece.node;
    if (piece.to < target.length) target.splitText(piece.to);
    if (piece.from > 0) target = target.splitText(piece.from);
    const wrap = h("mark", { class: "x-mark", title: "Click to remove this highlight", dataset: { range: piece.index } });
    target.replaceWith(wrap);
    wrap.append(target);
  }
}

/**
 * Select text to highlight it while isActive() is true; click a highlight to remove it.
 * `store` is an array of [start, end] character offsets that is updated in place.
 */
export function textHighlighter(root, store, { isActive, onChange }) {
  const merge = () => {
    store.sort((a, b) => a[0] - b[0]);
    for (let i = store.length - 1; i > 0; i -= 1) {
      if (store[i][0] <= store[i - 1][1]) {
        store[i - 1][1] = Math.max(store[i - 1][1], store[i][1]);
        store.splice(i, 1);
      }
    }
  };
  root.addEventListener("mouseup", () => {
    if (!isActive()) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const start = offsetOf(root, range.startContainer, range.startOffset);
    const end = offsetOf(root, range.endContainer, range.endOffset);
    if (end - start < 2) return;
    store.push([start, end]);
    merge();
    selection.removeAllRanges();
    mark(root, store);
    onChange?.();
  });
  root.addEventListener("click", event => {
    const hit = event.target.closest?.("mark.x-mark");
    if (!hit || !isActive()) return;
    store.splice(Number(hit.dataset.range), 1);
    mark(root, store);
    onChange?.();
  });
  mark(root, store);
}
