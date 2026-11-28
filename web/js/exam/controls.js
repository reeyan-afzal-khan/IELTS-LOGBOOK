// Answer controls for one group of questions, styled like the computer-delivered test.
import { h } from "../util.js";

const COUNT_WORDS = { 2: "TWO", 3: "THREE", 4: "FOUR" };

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
    "aria-label": `Question ${n}`,
    maxlength: "120",
  });
  input.value = value ?? "";
  input.addEventListener("input", () => onInput(input.value));
  return input;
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
      const chosen = new Set(members.map(member => state.answers[member]).filter(Boolean));
      const boxes = [];
      const sync = () => {
        const picked = boxes.filter(box => box.checked).map(box => box.value).sort();
        members.forEach((member, index) => hooks.onAnswer(member, picked[index] ?? ""));
        for (const box of boxes) box.disabled = !box.checked && picked.length >= members.length;
      };
      const choice = h("div", { class: "x-choice multi", role: "group", "aria-label": `Questions ${members.join(" and ")}` });
      for (const option of group.options ?? []) {
        const box = h("input", { type: "checkbox", value: option, name: `q${members[0]}` });
        box.checked = chosen.has(option);
        box.addEventListener("change", sync);
        box.addEventListener("focus", () => hooks.onFocus(members[0]));
        boxes.push(box);
        choice.append(h("label", {}, box, option));
      }
      for (const box of boxes) box.disabled = !box.checked && chosen.size >= members.length;
      const row = questionRow(members.join("–"), choice,
        h("span", { class: "x-multi-note", text: `Choose ${COUNT_WORDS[members.length] ?? members.length}. Each correct letter scores one mark.` }));
      row.id = `q-${members[0]}`;
      for (const member of members.slice(1)) row.append(h("span", { id: `q-${member}`, class: "visually-hidden" }));
      section.append(row);
      continue;
    }

    if (question.all?.length) {
      const parts = Array.isArray(value) ? [...value] : ["", ""];
      const inputs = question.all.map((_, index) => textInput(n, parts[index], text => {
        parts[index] = text;
        hooks.onAnswer(n, [...parts]);
      }, `${n}${"ab"[index] ?? ""}`));
      inputs.forEach(input => input.addEventListener("focus", () => hooks.onFocus(n)));
      section.append(questionRow(n, ...inputs, h("span", { class: "x-multi-note", text: "Both answers are needed for this mark." })));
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
  if (Array.isArray(value)) return value.some(part => String(part ?? "").trim());
  return String(value ?? "").trim().length > 0;
}
