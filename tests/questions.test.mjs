import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answered, bindCheckboxes, screenInstructions } from "../web/js/exam/controls.js";
import { markAnswers, questionsOf } from "../web/js/marking.js";
import { words } from "../web/js/util.js";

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

const mark = (key, given, limit) => markAnswers([{ n: 1, accept: [key], group: { limit } }], { 1: given })[1].correct;

test("numbers, dates, times and spellings count however they are usually written", () => {
  for (const [key, ...answers] of [
    ["28 June", "June 28th", "the 28th of June", "28/6"], ["9.30 am", "9:30am", "9.30 a.m."], ["£15", "15", "15 pounds", "fifteen"],
    ["3,000", "3000", "three thousand"], ["20%", "20 per cent", "twenty percent"], ["2-5", "2 to 5", "two to five"],
    ["250", "two hundred and fifty"], ["free-range", "free range"], ["co-operative", "cooperative", "co operative"], ["11 am", "11.00am"], ["WS6 2YH", "ws62yh"], ["men's", "mens"],
    ["3.30", "three thirty", "3:30"], ["67.50", "sixty-seven fifty", "£67.50"],
    ["27 January 1973", "27-1-1973", "27/01/1973", "27.1.1973"],
    ["theatre", "Theater"], ["organisation", "organization"], ["travelling", "traveling"], ["harbour", "harbor"],
  ]) for (const answer of answers) assert.ok(mark(key, answer), `${answer} for ${key}`);
});

test("misspellings, wrong plurals and wrong figures are wrong answers", () => {
  for (const [key, answer] of [["library", "libary"], ["socks", "sock"], ["15", "50"], ["9 am", "9 pm"], ["5 June", "5 July"],
    ["2-5", "25"], ["3.30", "330"], ["3.30", "three thirteen"], ["wildlife", "wild life"], ["part-time", "par-ttime"], ["library", ""]]) assert.ok(!mark(key, answer), `${answer} for ${key}`);
});

test("an extra article counts only inside the word limit", () => {
  assert.ok(mark("library", "the library", "NO MORE THAN TWO WORDS"));
  assert.ok(!mark("library", "the library", "ONE WORD ONLY"));
  assert.ok(mark("village hall", "a village hall", "NO MORE THAN THREE WORDS AND/OR A NUMBER"));
  assert.ok(mark("brother-in-law", "the brother-in-law", "NO MORE THAN TWO WORDS"));
});

test("a question with two gaps takes the answers in two boxes or in one", () => {
  const key = [{ n: 1, all: [["10 am", "10"], ["4.30 pm", "4.30"]] }];
  for (const given of [["10", "4.30"], ["4.30 pm", "10am"], ["10 and 4.30", ""], "10 am to 4.30 pm"]) {
    assert.ok(markAnswers(key, { 1: given })[1].correct, JSON.stringify(given));
  }
  assert.ok(!markAnswers(key, { 1: ["10", ""] })[1].correct);
  assert.ok(!markAnswers(key, { 1: ["10", "10 am"] })[1].correct);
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
  for (const book of readdirSync(books).filter(name => /^\d+$/.test(name) || name === "originals")) {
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
            : q.set && q.options ? q.accept[q.set.length - q.set.indexOf(q.n) - 1] : q.accept[0];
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

const originals = Array.from({ length: 52 }, (_, index) => index + 1);

test("all Originals have aligned Listening markers, timed turns and Reading explanations", () => {
  for (const no of originals) {
    const id = "test-" + no;
    const load = skill => moduleData(`originals/${id}/${skill}`);
    const listening = load("listening"), reading = load("reading");
    assert.equal(listening.parts.length, 4);
    assert.equal(listening.transcript.length, 4);
    for (const [index, part] of listening.transcript.entries()) {
      const refs = part.lines.flatMap(line => [...line.text.matchAll(/\[Q(\d+)\]/g)].map(m => +m[1]));
      assert.deepEqual(refs, Array.from({ length: 10 }, (_, i) => 10 * index + i + 1));
      let previous = -1;
      for (const line of part.lines) {
        assert.ok(line.start > previous && line.start < listening.parts[index].audio.duration, id);
        assert.doesNotMatch(line.text, /\s[ABQ]: /);
        previous = line.start;
      }
    }
    assert.equal(reading.passages.length, 3);
    assert.equal(load("speaking").parts.length, 3);
    for (const skill of ["listening", "reading"]) {
      const questions = questionsOf({ listening, reading }, skill);
      assert.equal(questions.length, 40);
      assert.ok(Object.values(markAnswers(questions, {})).every(mark => !mark.correct));
      if (skill === "reading" || no >= 3) for (const q of questions) {
        assert.ok(q.explanation?.length > 20, `${id} Q${q.n}`);
        const section = skill === "reading" ? reading.passages[q.section-1] : listening.parts[q.section-1];
        assert.ok(!(section.questionsHtml ?? section.html).includes(q.explanation));
      }
    }
  }
});

test("the 50 new Originals have distinct passages, Listening topics and essay questions", () => {
  const passages = new Set(), topics = new Set(), essays = new Set();
  for (const n of originals.slice(2)) {
    const load = skill => moduleData("originals/test-" + n + "/" + skill);
    const reading = load("reading").passages;
    // Count the passages themselves, excluding titles and paragraph letters.
    const count = reading.map(p => p.textHtml.replace(/<h2>.*?<\/h2>|<strong>[A-H]<\/strong>/g, "")
      .replace(/<[^>]+>/g, " ").trim().split(/\s+/).length)
      .reduce((a, b) => a + b, 0);
    assert.ok(count >= 2150 && count <= 2750, "Test " + n + " has " + count + " words");
    for (const passage of reading) passages.add(passage.title);
    for (const part of load("listening").parts) topics.add(part.html.match(/<h3>(.*?)<\/h3>/)?.[1]);
    essays.add(load("writing").tasks[1].html);
  }
  assert.ok(!topics.has(undefined));
  assert.equal(topics.size, 200);
  assert.equal(passages.size, 150);
  assert.equal(essays.size, 50);
});

test("each Original has a complete examiner recording and a unique cue card", () => {
  const exporter = fileURLToPath(new URL("../tools/import/examiner_lines.mjs", import.meta.url));
  const scripts = JSON.parse(execFileSync(process.execPath, [exporter]));
  const cards = new Set();
  for (const n of originals) {
    const id = "test-" + n;
    const { parts, examiner } = moduleData("originals/" + id + "/speaking");
    cards.add(parts[1].card.task);
    assert.equal(examiner.src, "books/originals/" + id + "/examiner.m4a");
    assert.deepEqual(Object.keys(examiner.clips), scripts[id], id);
    let previous = -1;
    for (const [start, end] of Object.values(examiner.clips)) {
      assert.ok(start > previous && end > start, id);
      previous = end;
    }
  }
  assert.equal(cards.size, 52);
});

test("machine transcripts cover every part with ordered, playable offsets", () => {
  for (const book of ["04", "06", "10"]) for (const id of [1, 2, 3, 4]) {
    const { parts, transcript } = moduleData(`${book}/test-${id}/listening`);
    assert.equal(transcript.length, 4);
    for (const [i, part] of transcript.entries()) {
      assert.equal(part.source, "machine");
      assert.ok(part.lines.length >= 8);
      let previous = -1;
      for (const line of part.lines) {
        assert.ok(line.text.trim() && line.start > previous && line.start < parts[i].audio.duration);
        previous = line.start;
      }
    }
  }
});

test("independent Writing models are attributed, ungraded and meet both word counts", () => {
  for (const book of ["01", "04", "06", "10", "originals"]) {
    const ids = book === "01" ? [1, 2, 4] : book === "originals" ? originals : [1, 2, 3, 4];
    for (const id of ids) {
      const { tasks, samples } = moduleData(`${book}/test-${id}/writing`);
      assert.deepEqual(samples.map(s => s.task), [1, 2]);
      for (const sample of samples) {
        assert.equal(sample.source, "logbook");
        assert.equal(sample.band, null);
        const length = words(sample.answer.join(" "));
        assert.ok(length >= tasks[sample.task-1].minWords, `${book}/${id} Task ${sample.task}: ${length} words`);
      }
    }
  }
  assert.ok(moduleData("21/test-1/writing").samples.every(sample => !sample.source));
});

test("each scanned mock Writing figure has a scalable redraw and retains the scan", () => {
  const books = new URL("../data/library/books/", import.meta.url);
  for (const book of readdirSync(books).filter(name => /^\d+$/.test(name))) {
    for (const id of readdirSync(new URL(`${book}/`, books)).filter(name => /^test-\d+$/.test(name))) {
      const task = moduleData(`${book}/${id}/writing`).tasks[0];
      assert.ok(task.redrawn, book + id);
      assert.match(task.html, /<(?:svg|table)\b/);
      const scans = task.html.match(/<img /g)?.length ?? 0;
      assert.equal(task.html.match(/View source scan/g)?.length ?? 0, scans);
      assert.doesNotMatch(task.html, /NaN|Infinity|<script|<foreignObject/);
    }
  }
});

test("every Listening and Reading scan has a drawing and a retained original", () => {
  const books = new URL("../data/library/books/", import.meta.url);
  const counts = { listening: 0, reading: 0 };
  for (const book of readdirSync(books)) {
    for (const id of readdirSync(new URL(book + "/", books)).filter(name => /^test-\d+$/.test(name))) {
      for (const skill of Object.keys(counts)) {
        const data = moduleData([book, id, skill].join("/"));
        for (const section of data.parts ?? data.passages) {
          const html = [section.html, section.textHtml, section.questionsHtml].join("");
          const scans = html.match(/<img /g)?.length ?? 0;
          assert.equal(html.match(/class="paper-scan" hidden><img /g)?.length ?? 0, scans);
          assert.equal(html.match(/class="task-figure paper-drawing"><svg /g)?.length ?? 0, scans);
          assert.doesNotMatch(html, /<script|<foreignObject|NaN|Infinity/);
          counts[skill] += scans;
        }
      }
    }
  }
  assert.ok(counts.listening >= 46 && counts.reading >= 22, JSON.stringify(counts));
});

test("Listening accepts words heard on the recording and the corrected conference document", () => {
  for (const [paper, n, value] of [["04/test-4", 8, "music"], ["04/test-4", 8, "tapes"],
    ["06/test-4", 6, "conference pack"], ["10/test-1", 32, "power"], ["10/test-1", 39, "method"],
    ["10/test-3", 31, "achievement"], ["10/test-3", 40, "innovation"], ["10/test-4", 4, "morning"],
    ["10/test-4", 19, "guided tour"]]) {
    const key = questionsOf({ listening: moduleData(paper + "/listening") }, "listening");
    assert.ok(markAnswers(key, { [n]: value })[n].correct, value);
  }
});
