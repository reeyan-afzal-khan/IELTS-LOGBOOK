// Run the offline review over a simulated year boundary in an isolated browser.
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ channel: process.env.IELTS_BROWSER || undefined });
try {
  const url = new URL("../../web/index.html", import.meta.url).href;
  const page = await browser.newPage({ offline: true, timezoneId: "Asia/Karachi" });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const setDay = day => page.clock.setFixedTime(new Date(Date.UTC(2026, 11, 31 + day, 18, 55)));
  await setDay(0);
  await page.goto(url);
  await page.waitForSelector(".start-mock");
  const question = { n: 1, section: 1, type: "true-false-not-given", key: "FALSE", value: "TRUE", keyed: true, correct: false, tags: [] };
  const fixture = { id: "newest", book: "originals", test: "test-2", bookTitle: "Logbook Originals", testTitle: "Test 2",
    skill: "reading", kind: "test", score: { raw: 0, total: 1, max: 1, band: 0 }, questions: [question],
    finishedAt: "2026-12-31T09:30:00Z", durationSec: 1800 };
  const put = attempts => page.evaluate(a => localStorage.setItem("ielts.attempts.v1", JSON.stringify(a)), attempts);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem("ielts.attempts.v1"))[0]);
  await put([fixture]);
  const banner = page.locator(".retry-banner");
  const start = banner.locator(".btn-primary");
  for (const [day, due] of [[0, "2027-01-01"], [1, "2027-01-04"], [4, "2027-01-11"], [11, null]]) {
    await setDay(day);
    await page.reload();
    await start.click();
    await page.locator('input.retry-active[name="q1"][value="FALSE"]').check();
    await page.locator(".retry-bar .btn-primary").click();
    await page.waitForSelector(".retry-results");
    const saved = await read();
    assert.equal(saved.retries[1].due, due);
    assert.deepEqual(saved.questions, fixture.questions);
    assert.deepEqual(saved.score, fixture.score);
    await page.locator(".retry-feedback .btn-primary").click();
    await banner.waitFor();
    assert.equal(await start.count(), 0);
    console.log(day, await banner.innerText());
  }
  await setDay(30);
  await page.reload();
  await banner.waitFor();
  assert.equal(await start.count(), 0);
  assert.equal((await read()).retries[1].tries, 4);
  // More than 400 historical mistakes should remain browsable. Only the latest
  // attempt contributes to the active queue, even when older attempts are wrong.
  const older = Array.from({ length: 11 }, (_, i) => ({ ...fixture, id: "older-" + i,
    finishedAt: new Date(Date.UTC(2026, 11, i + 1)).toISOString(),
    questions: Array.from({ length: 40 }, (_, n) => ({ ...question, n: n + 1 })) }));
  await put([await read(), ...older]);
  await page.goto(url + "#/logbook");
  await page.reload();
  await page.getByRole("button", { name: "Mistakes notebook" }).click();
  await banner.waitFor();
  assert.equal(await start.count(), 0);
  const rows = page.locator(".answer-table tbody tr");
  assert.equal(await rows.count(), 100);
  const more = page.getByRole("button", { name: "Show more mistakes" });
  for (let i = 0; i < 4; i++) await more.click();
  assert.equal(await rows.count(), 441);
  assert.ok(await more.isHidden());
  assert.deepEqual(errors, []);
  console.log("All 441 historical marks accessible with zero due.");
} finally {
  await browser.close();
}
