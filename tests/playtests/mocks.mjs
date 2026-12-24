// Optional integration test. Requires Playwright and Chromium or Edge. No personal profile or progress.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("../../", import.meta.url));
process.chdir(root);
mkdirSync("tmp", { recursive: true });
const output = mkdtempSync("tmp/playtest-");
const server = spawn(process.execPath, ["tools/serve.mjs", "0", "--progress", output], { stdio: ["ignore", "pipe", "inherit"] });
let browser;
try {
  const url = (await once(server.stdout, "data"))[0].toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({ channel: process.env.IELTS_BROWSER || undefined });
  const page = await browser.newPage({ viewport: { width: 1360, height: 880 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(url);
  await page.waitForSelector(".start-mock");
  const ids = await page.evaluate(async () => {
    const api = await import("/js/api.js");
    if (api.MODE !== "server" || (await api.listAttempts()).length) throw Error("Expected isolated empty server");
    const index = await api.loadIndex();
    return index.books.flatMap(book => book.tests.map(test => [book.id, test.id]));
  });
  const results = [];
  for (const id of ids) {
    console.log("Checking", id.join("/"));
    results.push(await page.evaluate(async ([book, testId]) => {
      const { loadTest } = await import("/js/api.js");
      const { Exam } = await import("/js/exam/runner.js");
      const { SpeakingSession } = await import("/js/exam/speaking.js");
      const test = await loadTest(book, testId);
      const root = document.querySelector("#exam");
      const check = (ok, message) => { if (!ok) throw Error(`${book}/${testId}: ${message}`); };
      const result = { book, testId };
      const mock = { id: `audit-${book}-${testId}`, step: 0, total: 4 };
      for (const skill of ["listening", "reading", "writing"]) {
        mock.step++;
        const exam = new Exam({ root, test, skill, mock });
        exam.mount();
        exam.start();
        if (skill === "listening") {
          // Decode the opening, seek to each subsequent part and verify playback there.
          const play = root.querySelector(".x-btn-play");
          check(play, "missing player");
          play.click();
          for (let i = 0; i < 200 && (play.isConnected || !exam.audio.element.currentTime); i++) {
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          check(!play.isConnected && exam.audio.element.currentTime > 0, "playback failed");
          exam.audio.pause();
          result.audio = Number(exam.audio.element.duration.toFixed(1));
          result.audioStarts = 1;
          for (let part = 1; part < exam.sections.length; part++) {
            const offset = exam.audio.partStart(part) + 0.1;
            check(offset < exam.audio.total, "part offset outside recording");
            await exam.audio.play(offset);
            const began = performance.now();
            while (exam.audio.position() < offset + 0.03 && performance.now() - began < 4000) {
              await new Promise(resolve => setTimeout(resolve, 15));
            }
            check(exam.audio.index === part && exam.audio.position() >= offset + 0.03, "seek failed for part " + (part + 1));
            exam.audio.pause();
            result.audioStarts++;
          }
          exam.audioFinished();
          check(exam.state.phase === "checking" && exam.checkSeconds === 120, "mock checking window");
        }
        if (skill !== "writing") {
          const empty = exam.buildAttempt(false);
          check(empty.score.raw === 0 && empty.score.band === 0 && empty.questions.every(q => !q.correct), "blank answers scored");
        }
        for (const [index, section] of exam.sections.entries()) {
          exam.showSection(index);
          const type = (input, value) => {
            input.value = value;
            input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
          };
          if (skill === "writing") {
            type(root.querySelector(".x-editor textarea"), "practice ".repeat(section.minWords));
            check(root.querySelector(".x-words").textContent.endsWith(String(section.minWords)), "word count");
            continue;
          }
          for (const q of exam.questions.filter(q => q.section === section.number)) {
            const answers = q.all ? q.all.map(a => a[0]) : [q.set && q.options ? q.accept[q.set.indexOf(q.n)] : q.accept[0]];
            const fields = [...exam.body.querySelectorAll(`.x-paper .x-gap[aria-label="Question ${q.n}"], .x-paper .x-gap[aria-label^="Question ${q.n},"]`)];
            if (fields.length) {
              fields.forEach((field, i) => type(field, fields.length === 1 ? answers.join(" + ") : answers[i]));
            } else {
              const choices = [...exam.body.querySelectorAll(`input[name="q${q.set?.[0] ?? q.n}"]`)];
              for (const answer of answers) {
                const input = choices.find(item => item.value === answer);
                check(input, `${skill} Q${q.n} missing input`);
                input.click();
              }
            }
          }
        }
        const record = exam.buildAttempt(false);
        if (skill === "writing") {
          result.writing = record.writing.tasks.length;
          check(result.writing === 2 && record.writing.tasks.every(t => t.words === t.minWords), "writing input");
        } else {
          result[skill] = record.score.raw;
          check(result[skill] === record.score.total, skill + " missed " + record.questions.filter(q => !q.correct).map(q => q.n));
          // A third pass with a mixture of keyed answers, blanks and wrong responses.
          // Keep whole sets together so a second choice cannot consume the same slot.
          const full = exam.state.answers;
          exam.state.answers = {};
          let expected = 0;
          for (const q of exam.questions) {
            const mode = (q.set?.[0] ?? q.n) % 4;
            if (mode < 2) {
              exam.state.answers[q.n] = full[q.n];
              expected++;
            } else if (mode === 2 && q.input === "text") exam.state.answers[q.n] = "unlistedanswer";
          }
          const mixed = exam.buildAttempt(false);
          check(mixed.score.raw === expected && mixed.score.max === record.score.max, skill + " mixed score");
          result[skill + "Mixed"] = expected;
          exam.state.answers = full;
        }
        exam.showSubmission();
        await exam.finish(true);
        check(!exam.unsavedAttempt, "save failed");
        exam.destroy();
      }
      mock.step++;
      const session = new SpeakingSession({ root, test, mock });
      session.mount();
      // No real microphone or network speech service. Run every examiner turn and the end screen.
      session.speak = async () => {};
      let micRequests = 0;
      session.ensureStream = async () => { micRequests++; throw Error("Simulated microphone denial"); };
      session.start();
      await new Promise(resolve => setTimeout(resolve, 0));
      for (let i = 1; i < session.steps.length; i++) await session.run(i);
      result.speaking = new Set(session.steps.map(s => s.part)).size;
      check(micRequests <= 1, "microphone requested again after denial");
      check(result.speaking === 3 && session.steps.some(s => s.talk) && root.textContent.includes("end of the Speaking test"), "speaking");
      session.destroy();
      return result;
    }, id));
  }
  // Exercise the successful recording path too. A synthetic tone is routed
  // only to a media stream, never to the speakers or a real microphone.
  const clips = await page.evaluate(async () => {
    const { loadTest, recordingSource } = await import("/js/api.js");
    const { SpeakingSession } = await import("/js/exam/speaking.js");
    const session = new SpeakingSession({ root: document.querySelector("#exam"), test: await loadTest("originals", "test-1") });
    const context = new AudioContext();
    const output = context.createMediaStreamDestination();
    const tone = context.createOscillator();
    tone.connect(output);
    session.stream = output.stream;
    session.ensureStream = async () => output.stream;
    try {
      await context.resume();
      tone.start();
      for (const part of [1, 2, 3]) {
        tone.frequency.value = 200 * part;
        if (!await session.startRecording(part)) throw Error("Recorder did not start");
        await new Promise(resolve => setTimeout(resolve, 700));
        await session.stopRecording();
      }
      const durations = [];
      for (const clip of session.recordings) {
        const response = await fetch(await recordingSource(clip));
        const decoded = await context.decodeAudioData(await response.arrayBuffer());
        if (decoded.duration < 0.3 || !decoded.getChannelData(0).some(value => Math.abs(value) > 0.01)) throw Error("Empty recording");
        durations.push(decoded.duration);
      }
      return durations;
    } finally {
      session.destroy();
      await context.close();
    }
  });
  assert.equal(clips.length, 3);
  const samples = await page.evaluate(async () => {
    const { loadSamples } = await import("/js/api.js");
    const { renderSample, renderStudy } = await import("/js/views/study.js");
    const data = await loadSamples(), counts = [];
    for (const number of [1, 2]) {
      const list = data["task" + number];
      // The list is for picking a question. It shows neither an answer nor the task's wording.
      const cards = await renderStudy(new URLSearchParams({ task: "task-" + number }));
      if (cards.querySelectorAll(".sample-card").length !== list.length) throw Error(`Task ${number} list`);
      for (const item of list) {
        if ([item.prompt, ...item.answer].some(text => cards.textContent.includes(text))) throw Error(`Task ${number} list, sample ${item.id}`);
        const view = await renderSample("task-" + number, item.id);
        document.querySelector("#main").replaceChildren(view);
        const answer = view.querySelector("textarea.answer-box");
        answer.value = "A short practice answer.";
        answer.dispatchEvent(new Event("input"));
        view.querySelector('[role=tab][value=answer]').click();
        view.querySelector('[role=tab][value=compare]').click();
        if (!view.querySelector(".compare-columns")) throw Error(`Task ${number} sample ${item.id}`);
      }
      counts.push(list.length);
    }
    return counts;
  });
  const attempts = await (await page.request.get(url + "api/attempts")).json();
  assert.equal(attempts.length, ids.length * 4);
  assert.equal(new Set(attempts.map(a => [a.book, a.test, a.skill].join("/"))).size, attempts.length);
  // Leave enough time for the first save to complete. A stale server response
  // used to detach the still-visible form from its stored scores.
  // The server lists the newest attempts first.
  for (const skill of ["writing", "speaking"]) {
    const { id } = attempts.find(a => a.skill === skill);
    await page.goto(url + "#/review/" + id);
    const pickers = page.locator(".band-picker");
    const mark = i => pickers.nth(i).getByText("7", { exact: true }).click();
    const saved = () => page.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith(id));
    await Promise.all([saved(), mark(0)]);
    const tile = page.locator(".score-strip .tile-value").first();
    assert.equal(await tile.textContent(), "–");
    for (let i = 1; i < (skill === "writing" ? 8 : 4); i++) await Promise.all([saved(), mark(i)]);
    assert.equal(await tile.textContent(), "7.0");
    await page.reload();
    assert.equal(await tile.textContent(), "7.0");
  }
  // Introduce one weak question type for a focused review, on the most recent paper with five of these questions.
  const trueFalse = attempt => attempt.questions.filter(q => q.type === "true-false-not-given");
  const weak = attempts.find(a => a.skill === "reading" && trueFalse(a).length >= 5);
  const missed = trueFalse(weak);
  for (const q of missed) { q.value = ""; q.correct = false; }
  weak.score.raw -= missed.length;
  weak.score.band = await page.evaluate(async score => (await import("/js/marking.js")).bandFor("reading", "academic", score.raw, score.max), weak.score);
  await page.request.put(url + "api/attempts/" + weak.id, { data: weak });
  await page.goto(url);
  await page.reload();
  // The bookshelf stays on top of your progress. On a book's spine, a dot is lit for each test you have started.
  await page.waitForSelector(".shelf-panel + .tab-bar");
  assert.equal(await page.locator(".shelf .is-started").count(), ids.filter(([book]) => book !== "originals").length);
  // Compare the same suggestion in Analysis, even if the overall average meets the target.
  await page.getByRole("button", { name: "Analysis", exact: true }).click();
  await page.locator(".dash-cards").getByRole("button", { name: "Reading", exact: true }).first().click();
  await page.locator(".practice-focus .text-link").click();
  await page.waitForSelector(".answer-table");
  assert.equal(await page.locator(".answer-table tbody tr").count(), missed.length);
  await page.locator(".retry-banner .btn-primary").click();
  const submit = page.locator(".retry-bar .btn-primary");
  await submit.waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal(await page.locator(".retry-results").count(), 0);
  for (const [i, q] of missed.slice(0, 5).entries()) {
    const key = i === 0 ? (q.key === "FALSE" ? "TRUE" : "FALSE") : q.key;
    await page.locator(`input.retry-active[name="q${q.n}"][value="${key}"]`).evaluate(el => el.click());
  }
  await submit.click();
  assert.match(await page.locator(".retry-feedback h2").innerText(), /4 of 5/);
  const savedReview = (await (await page.request.get(url + "api/attempts")).json()).find(a => a.id === weak.id);
  assert.deepEqual(savedReview.score, weak.score);
  assert.deepEqual(savedReview.questions, weak.questions);
  assert.equal(Object.keys(savedReview.retries).length, 5);
  assert.equal(savedReview.retries[missed[0].n].streak, 0);
  assert.equal(savedReview.retries[missed[1].n].streak, 1);
  await page.reload();
  await page.waitForSelector(".retry-work");
  assert.equal(await page.locator(".retry-jump button").count(), missed.length - 5);
  // In the logbook, a skill beside its time shows only its papers. In the notebook, a type you miss shows only its mistakes.
  const heard = attempts.find(a => a.skill === "listening");
  Object.assign(heard, { durationSec: 1900 });
  Object.assign(heard.questions.find(q => q.type !== "true-false-not-given"), { value: "", correct: false });
  await page.request.put(url + "api/attempts/" + heard.id, { data: heard });
  await page.request.put(url + "api/attempts/" + weak.id, { data: { ...savedReview, durationSec: 3300 } });
  await page.goto(url + "#/logbook");
  await page.reload();
  const entries = page.locator(".entries > li"), skill = page.locator('.log-time [value="reading"]');
  for (const [count, pressed] of [[ids.length, "true"], [attempts.length, "false"]]) {
    await skill.click();
    assert.equal(await entries.count(), count);
    assert.equal(await skill.getAttribute("aria-pressed"), pressed);
  }
  await page.getByRole("button", { name: "Mistakes notebook", exact: true }).click();
  const mistakes = page.locator(".mistake-table tbody tr"), type = page.locator(".tally button", { hasText: "True / False / Not Given" });
  for (const count of [missed.length, missed.length + 1]) {
    await type.click();
    assert.equal(await mistakes.count(), count);
  }
  assert.deepEqual(errors, []);
  writeFileSync(output + "/coverage.json", JSON.stringify({ results, samples, clips, browser: browser.version() }, null, 2));
  console.log({ tests: ids.length, submissions: attempts.length, samples, output });
} finally {
  await browser?.close();
  server.kill();
}
