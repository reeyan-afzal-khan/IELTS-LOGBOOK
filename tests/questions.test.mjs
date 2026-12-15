import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { answered, bindCheckboxes, screenInstructions } from "../web/js/exam/controls.js";
import { markAnswers, questionsOf } from "../web/js/marking.js";

function choices(members, limit, answers = {}, review) {
  const boxes = [..."ABCDE"].map(value => Object.assign(new EventTarget(), { value }));
  const hooks = { onAnswer(n, value) { answers[n] = value; } };
  bindCheckboxes(boxes, members, limit, { answers }, hooks, review);
  function click(i) {
    const box = boxes[i];
    if (box.disabled) return;
    box.checked = !box.checked;
    box.dispatchEvent(new Event("change"));
  }
  return { boxes, click, answers };
}

test("choose two across two marks, including resume and changing a selection", () => {
  const { boxes, click, answers } = choices([7, 8], 2, { 7: "C" });
  assert.equal(boxes[2].checked, true);
  click(0);
  click(1);
  assert.deepEqual(answers, { 7: "A", 8: "C" });
  assert.equal(boxes[1].disabled, true);
  click(2);
  assert.deepEqual(answers, { 7: "A", 8: "" });
  assert.equal(boxes[1].disabled, false);
});

test("two required ticks at one number earn one mark and survive review", () => {
  const { click, answers } = choices([19], 2);
  const key = [{ n: 19, all: [["C"], ["A"]] }];
  click(2);
  assert.equal(answered(answers[19]), false);
  assert.equal(markAnswers(key, answers)[19].correct, false);
  click(0);
  assert.equal(answered(answers[19]), true);
  const marks = markAnswers(key, answers);
  assert.equal(marks[19].correct, true);
  assert.equal(markAnswers(key, { 19: ["A", "B", "C"] })[19].correct, false);
  const { boxes } = choices([19], 2, {}, marks);
  assert.ok(boxes.every(box => box.disabled));
  assert.deepEqual(boxes.filter(box => box.checked).map(box => box.value), ["A", "C"]);
});

test("any-order text answers cannot score twice for two spellings of one answer", () => {
  const questions = [
    { n: 1, set: [1, 2], accept: ["colour", "color"] },
    { n: 2, set: [1, 2], accept: ["size"] },
  ];
  assert.ok(!markAnswers(questions, { 1: "colour", 2: "color" })[2].correct);
  assert.ok(Object.values(markAnswers(questions, { 1: "size", 2: "Colour" })).every(q => q.correct));
  assert.equal(answered(["one", "", "three"]), false);
  assert.equal(answered([]), false);
});

test("remove print directions while preserving limits, option ranges and reuse rules", () => {
  const limit = "Choose ONE WORD ONLY from the passage for each answer.";
  assert.equal(screenInstructions(limit + " Write your answers in boxes 18–21 on your answer sheet.").trim(), limit);
  assert.equal(screenInstructions("Write the correct letter, A-G, in boxes 14-17 on your answer sheet. NB You may use any letter more than once."),
    "Choose the correct letter, A-G. NB You may use any letter more than once.");
  assert.equal(screenInstructions("Choose TWO letters A-E and write them in boxes 23 and 24 on your answer sheet."), "Choose TWO letters A-E.");
});

// Parse the local data without executing a library script.
function moduleData(path) {
  const source = readFileSync(new URL(`../data/library/books/${path}.js`, import.meta.url), "utf8");
  return JSON.parse(source.slice(source.indexOf(" = ", source.indexOf("})")) + 3, source.lastIndexOf(";")));
}

test("imported diagrams, lists, answer places and headings stay with their own passage", () => {
  const reading = moduleData("21/test-1/reading");
  assert.match(reading.passages[1].questionsHtml, /List of People/i);
  assert.doesNotMatch(reading.passages[2].textHtml, /List of People/i);
  const wheel = moduleData("11/test-1/reading").passages[1];
  assert.match(wheel.questionsHtml, /<img /);
  assert.equal(wheel.groups.find(g => g.first === 20)?.input, "text");
  const hyacinth = moduleData("21/test-4/reading").passages[0];
  assert.match(hyacinth.questionsHtml, /class="q-slot" data-q="13"/);
});

test("letter sets score in either order and matching questions stay ordered", () => {
  const listening = moduleData("13/test-2/listening");
  const key = questionsOf({ listening }, "listening");
  const marks = markAnswers(key, { 17: "E", 18: "C" });
  assert.ok(marks[17].correct && marks[18].correct);
  assert.equal(markAnswers(key, { 17: "C", 18: "C" })[18].correct, false);
  const modern = moduleData("21/test-3/listening");
  const matching = questionsOf({ listening: modern }, "listening").find(q => q.n === 17);
  assert.equal(matching.set, undefined);
  assert.equal(markAnswers([matching], { 17: "A" })[17].correct, false);
});

test("every keyed Listening and Reading question offers and accepts its answer", () => {
  const books = new URL("../data/library/books/", import.meta.url);
  let modules = 0;
  for (const book of readdirSync(books).filter(name => /^\d+$/.test(name))) {
    for (const id of readdirSync(new URL(`${book}/`, books)).filter(name => /^test-\d+$/.test(name))) {
      for (const skill of ["listening", "reading"]) {
        const path = `${book}/${id}/${skill}`;
        const data = moduleData(path);
        const questions = questionsOf({ [skill]: data }, skill);
        assert.equal(questions.length, data.questionCount, path);
        const sections = data.parts ?? data.passages;
        const responses = {};
        for (const q of questions) {
          const key = q.all ? q.all.map(options => options[0])
            : q.set && q.input === "multi" ? q.accept[q.set.length - q.set.indexOf(q.n) - 1] : q.accept[0];
          responses[q.n] = key;
          const section = sections.find(item => item.number === q.section);
          const html = section.html ?? section.questionsHtml;
          let offered = q.options;
          if (html) {
            const tags = [...html.matchAll(/class="q-(\w+)" data-q="([\d,]+)"(?: data-v="([^"]+)")?/g)]
              .filter(match => match[2].split(",").includes(String(q.n)));
            assert.equal(new Set(tags.map(match => match[1])).size, 1, `${path} Q${q.n} missing or conflicting controls`);
            if (tags[0][1] === "opt") offered = tags.map(match => match[3]);
          }
          if (offered) {
            for (const answer of [key].flat()) assert.ok(offered.includes(answer), `${path} Q${q.n} missing option`);
          }
        }
        const marks = markAnswers(questions, responses);
        for (const q of questions) assert.ok(marks[q.n].correct, `${path} Q${q.n} key failed`);
        modules++;
      }
    }
  }
  assert.ok(modules > 0);
});
