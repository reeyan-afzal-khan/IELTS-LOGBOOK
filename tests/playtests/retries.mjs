// Exercise the actual offline bundle in a disposable profile. No microphone, network or server.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { questionsOf } from "../../web/js/marking.js";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright");
const load = path => {
  const script = readFileSync(new URL(`../../data/library/${path}.js`, import.meta.url), "utf8");
  return JSON.parse(script.slice(script.indexOf(" = ", script.indexOf("})")) + 3, script.lastIndexOf(";")));
};
const browser = await chromium.launch({ channel: process.env.IELTS_BROWSER || undefined });
const output = new URL("../../tmp/", import.meta.url);
const errors = [], coverage = [];
try {
  const page = await browser.newPage({ offline: true });
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(new URL("../../web/index.html", import.meta.url).href);
  await page.waitForSelector(".start-mock");
  const widths = [320, 390, 768, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 850 });
    await page.locator('[data-theme-choice="' + (width === 320 || width === 768 ? "dark" : "light") + '"]').click();
    coverage.push(...await testWidth(width));
  }
  assert.deepEqual(errors, []);
  mkdirSync(output, { recursive: true });
  writeFileSync(new URL("retry-coverage.json", output), JSON.stringify(coverage, null, 2));
  console.log("Modules", coverage.length, ...["batches", "sections", "marks"].map(key => [key, coverage.reduce((n, row) => n + row[key], 0)]));

  async function testWidth(width) {
    const rows = [];
    for (const book of load("index").books) {
      for (const test of book.tests) for (const skill of ["reading", "listening"]) {
        const data = load(test.folder + "/" + skill);
        const keys = questionsOf({ [skill]: data }, skill);
        const fixture = {
          kind: "test", book: book.id, test: test.id, bookTitle: book.title, testTitle: test.title, skill,
          id: [book.id, test.id, skill].join("-"), finishedAt: new Date().toISOString(), score: { raw: 0, band: 0, max: keys.length },
          questions: keys.map(({ n, type, section, key }) => ({ n, type, section, key, correct: false, keyed: true, value: "" })),
        };
        const inputs = Object.fromEntries(keys.map(q => [q.n, {
          answers: q.all ? q.all.map(list => list[0]) : [q.set && q.options ? q.accept[q.set.indexOf(q.n)] : q.accept[0]],
          group: q.set?.[0] ?? q.n,
        }]));
        const report = await page.evaluate(async ({ fixture, inputs }) => {
          const store = "ielts.attempts.v1";
          localStorage.setItem(store, JSON.stringify([fixture]));
          const check = (condition, text) => { if (!condition) throw Error(fixture.id + " " + text); };
          const wait = async ready => {
            for (let t = 0; t < 500; t++) {
              if (ready()) return;
              await new Promise(resolve => setTimeout(resolve, 6));
            }
            throw Error(fixture.id + " timeout " + location.hash + " " + document.querySelector("#main").innerText.slice(0, 130));
          };
          const seen = new Set();
          let batches = 0;
          const sections = new Set();
          location.hash = `#/retry/${fixture.id}/1`;
          while (seen.size < fixture.questions.length) {
            await wait(() => document.querySelector(".retry-bar:not([hidden])"));
            check(!document.querySelector(".retry-work .x-key, .retry-results, .retry-transcript"), "early answer reveal");
            const button = document.querySelector(".retry-bar .btn-primary");
            check(button.disabled, "empty batch accepted");
            const numbers = [...document.querySelectorAll(".retry-jump button")].map(b => Number(b.textContent));
            check(numbers.length > 0 && numbers.length <= 5, "unexpected batch size");
            const root = document.querySelector(".retry-work");
            for (const n of numbers) {
              const { answers, group } = inputs[n];
              const fields = [...root.querySelectorAll(`.retry-active.x-gap[aria-label="Question ${n}"], .retry-active.x-gap[aria-label^="Question ${n},"]`)];
              if (fields.length) {
                fields.forEach((field, i) => {
                  check(!field.disabled, "disabled Q" + n);
                  field.value = fields.length === 1 ? answers.join(" + ") : answers[i];
                  field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
                });
              } else {
                for (const answer of answers) {
                  const choices = [...root.querySelectorAll(`input.retry-active[name="q${group}"]`)];
                  const option = choices.find(c => c.value === answer);
                  check(option && !option.disabled, "no active option Q" + n);
                  option.click();
                }
              }
              check(!seen.has(n), "repeat in same day Q" + n);
              seen.add(n);
              sections.add(fixture.questions.find(q => q.n === n).section);
            }
            check(!button.disabled, "complete batch blocked " + numbers);
            check(document.documentElement.scrollWidth <= innerWidth + 1, "horizontal overflow at " + innerWidth);
            button.click();
            button.click();
            await wait(() => document.querySelector(".retry-results"));
            check(!document.querySelector(".retry-results .badge-bad"), "correct key rejected " + numbers);
            document.querySelector(".retry-transcript summary")?.click();
            check(document.documentElement.scrollWidth <= innerWidth + 1, "feedback overflow at " + innerWidth);
            const [stored] = JSON.parse(localStorage.getItem(store));
            check(stored.score.raw === 0 && stored.score.band === 0 && !stored.questions.some(q => q.correct || q.value), "original changed");
            check(Object.keys(stored.retries).length === seen.size && Object.values(stored.retries).every(r => r.tries === 1 && r.streak === 1), "schedule");
            batches++;
            if (seen.size < fixture.questions.length) {
              const next = document.querySelector('.retry-feedback a[href^="#/retry/"]');
              check(next, "no next review");
              next.click();
            }
          }
          return { marks: seen.size, batches, sections: sections.size };
        }, { fixture, inputs });
        assert.equal(report.marks, keys.length);
        assert.equal(report.sections, (data.parts ?? data.passages).length);
        rows.push({ book: book.id, test: test.id, skill, width, ...report });
      }
      console.log("Width", width, "completed book", book.id);
    }
    return rows;
  }
} finally {
  await browser.close();
}
