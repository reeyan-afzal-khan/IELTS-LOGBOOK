// Answer controls for one group of questions, styled like the computer-delivered test.
import { h } from "../util.js";

const COUNT_WORDS = { 2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE" };

/** Adapt only complete paper directions. Instructions such as word limits,
 * option ranges and permission to reuse a letter must survive intact. */
export function screenInstructions(text) {
  if (!/answer sheet/i.test(text)) return text;
  const boxes = /\bin box(?:es|ed)?\s*(?:\d{1,3}(?:\s*(?:[-–—]|and|to|\s)\s*\d{1,2})?\s+)?(?:on|in|of) (?:your|the) answer sheet/gi;
  return text.replace(boxes, "@boxes@")
    .replace(/@boxes@\s*,?\s*write\b\s*:?/gi, "Choose one option for each statement.")
    .replace(/\s*\band write (?:it|them|your answers?)\s+@boxes@/gi, "")
    .replace(/\bwrite (?:your answers?|the (?:appropriate|correct) letters?)\s+@boxes@\.?/gi, "")
    .replace(/\bWrite the correct [fl]etter[.,]\s*([A-Z][-–—][A-Z])\.?\s+@boxes@/g, "Choose the correct letter, $1")
    .replace(/\bwrite (the (?:appropriate|correct) (?:letters?|numbers?)\b[^.!?@]{0,48}?),?\s+@boxes@/gi, "Choose $1")
    .replace(/,?\s+@boxes@/g, "")
    .replace(/@boxes@/g, "");
}

function letterSpan(options) {
  if (!options?.length) return "";
  if (options.length <= 4) return `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
  return `${options[0]}–${options.at(-1)}`;
}

export function rubricFor(group) {
  const { type, input, options, limit } = group;
  if (type === "true-false-not-given") return "Choose TRUE, FALSE or NOT GIVEN.";
  if (type === "yes-no-not-given") return "Choose YES, NO or NOT GIVEN.";
  if (type === "matching-headings") return `Choose the correct heading, ${options?.[0]}–${options?.at(-1)}, from the list.`;
  if (input === "multi") {
    const size = group.questions.find(q => q.set)?.set.length ?? 2;
    return `Choose ${COUNT_WORDS[size] ?? size} letters, ${letterSpan(options)}.`;
  }
  if (input === "choice") return `Choose the correct letter, ${letterSpan(options)}.`;
  if (limit) return `Write ${limit.replace(/\s+/g, " ")} for each answer.`;
  return "Write your answer in the box.";
}

function questionRow(n, ...children) {
  return h("div", { class: "x-q", id: `q-${n}`, dataset: { q: n } }, h("span", { class: "x-qn", text: n }), ...children);
}

function textInput(n, value, onInput, label, wide) {
  const input = h("input", {
    class: wide ? "x-input wide" : "x-input",
    type: "text",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    placeholder: String(label ?? n),
    "aria-label": `Question ${label ?? n}`,
    maxlength: "120",
  });
  input.value = value ?? "";
  input.addEventListener("input", () => onInput(input.value));
  return input;
}

/** A set has one answer per number. Some older questions require all
 * selections for one mark, stored as a fixed-length array at one number. */
export function bindCheckboxes(boxes, members, limit, state, hooks, review) {
  const chosen = new Set(members.flatMap(n => {
    const value = review ? review[n]?.value : state.answers[n];
    return Array.isArray(value) ? value : String(value ?? "").split(/\s*\+\s*/);
  }).filter(Boolean));
  const refresh = () => {
    const picked = boxes.filter(box => box.checked).map(box => box.value).sort();
    for (const box of boxes) box.disabled = Boolean(review) || (!box.checked && picked.length >= limit);
    return picked;
  };
  const sync = () => {
    const picked = refresh();
    if (members.length === 1) {
      hooks.onAnswer(members[0], Array.from({ length: limit }, (_, i) => picked[i] ?? ""));
    } else {
      members.forEach((n, i) => hooks.onAnswer(n, picked[i] ?? ""));
    }
  };
  for (const box of boxes) {
    box.checked = chosen.has(box.value);
    if (!review) {
      box.addEventListener("change", sync);
      box.addEventListener("focus", () => hooks.onFocus(members[0]));
    }
  }
  refresh();
}

/**
 * Render a question group.
 * state: { answers: {n: value}, flags: Set }
 * hooks: { onAnswer(n, value), onFocus(n), disabled }
 */
export function groupControls(group, state, hooks) {
  const section = h("section", { class: "x-group", id: `group-${group.first}`, "aria-label": `Questions ${group.first} to ${group.last}` },
    h("h3", { text: group.first === group.last ? `Question ${group.first}` : `Questions ${group.first}–${group.last}` }),
    h("p", { class: "x-rubric", text: rubricFor(group) }));

  const done = new Set();
  for (const question of group.questions) {
    const n = question.n;
    if (done.has(n)) continue;
    const value = state.answers[n];

    if (group.input === "multi" && question.set?.length > 1) {
      const members = question.set.filter(member => group.questions.some(q => q.n === member));
      members.forEach(member => done.add(member));
      const boxes = [];
      const choice = h("div", { class: "x-choice multi", role: "group", "aria-label": `Questions ${members.join(" and ")}` });
      for (const option of group.options ?? []) {
        const box = h("input", { type: "checkbox", value: option, name: `q${members[0]}` });
        boxes.push(box);
        choice.append(h("label", {}, box, option));
      }
      bindCheckboxes(boxes, members, members.length, state, hooks);
      const row = questionRow(members.join("–"), choice,
        h("span", { class: "x-multi-note", text: `Choose ${COUNT_WORDS[members.length] ?? members.length}. Each correct letter scores one mark.` }));
      row.id = `q-${members[0]}`;
      for (const member of members.slice(1)) row.append(h("span", { id: `q-${member}`, class: "visually-hidden" }));
      section.append(row);
      continue;
    }

    if (question.all?.length) {
      const parts = question.all.map((_, i) => Array.isArray(value) ? value[i] ?? "" : "");
      const inputs = question.all.map((_, index) => textInput(n, parts[index], text => {
        parts[index] = text;
        hooks.onAnswer(n, [...parts]);
      }, `${n}${String.fromCharCode(97 + index)}`));
      inputs.forEach(input => input.addEventListener("focus", () => hooks.onFocus(n)));
      section.append(questionRow(n, ...inputs, h("span", { class: "x-multi-note", text: "All answers are needed for this mark." })));
      continue;
    }

    if (group.input === "choice" || group.input === "multi") {
      const options = group.options ?? [];
      if (group.type === "matching-headings" || options.length > 9) {
        const select = h("select", { class: "x-select", "aria-label": `Question ${n}` },
          h("option", { value: "", text: "Select" }), options.map(option => h("option", { value: option, text: option })));
        select.value = value ?? "";
        select.addEventListener("change", () => hooks.onAnswer(n, select.value));
        select.addEventListener("focus", () => hooks.onFocus(n));
        section.append(questionRow(n, select));
      } else {
        const choice = h("div", { class: "x-choice", role: "radiogroup", "aria-label": `Question ${n}` });
        for (const option of options) {
          const radio = h("input", { type: "radio", name: `q${n}`, value: option });
          radio.checked = value === option;
          radio.addEventListener("change", () => hooks.onAnswer(n, option));
          radio.addEventListener("focus", () => hooks.onFocus(n));
          choice.append(h("label", {}, radio, option));
        }
        section.append(questionRow(n, choice));
      }
      continue;
    }

    const input = textInput(n, value, text => hooks.onAnswer(n, text), n, group.type === "short-answer");
    input.addEventListener("focus", () => hooks.onFocus(n));
    section.append(questionRow(n, input));
  }
  return section;
}

/** Is this question answered? Arrays need every part filled. */
export function answered(value) {
  if (Array.isArray(value)) return value.length > 0 && value.every(part => String(part ?? "").trim());
  return String(value ?? "").trim().length > 0;
}
