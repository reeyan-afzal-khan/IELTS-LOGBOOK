// Optional Playwright check. Use the local bundle or pass the public Pages URL as an argument.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const start = process.argv[2] || new URL("../../web/index.html", import.meta.url).href;
const browser = await chromium.launch({ channel: process.env.IELTS_BROWSER || undefined });

async function check(width, height) {
  const touch = width < 1400;
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(r.status() + " " + r.url()); });
  page.setDefaultTimeout(12000);
  const at = selector => page.locator(selector);
  const press = selector => touch ? at(selector).tap() : at(selector).click();
  const choose = async (name, id) => {
    await press(`[data-picker="${name}"]`);
    await press(`.choices[open] button[value="${id}"]`);
  };
  const nav = async (name, ready) => {
    await press(`[data-nav="${name}"]`);
    await at(ready).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflow");
  };

  try {
    await page.goto(start);
    await at(".start-picker").waitFor();
    await press(".start-picker");
    // A list opens beside its button and leaves the page's scroll bar alone, so nothing shifts.
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "hidden");
    if (width > 600) {
      const button = await at(".start-picker").boundingBox(), list = await at(".choices").boundingBox();
      assert.ok(Math.abs(list.y - button.y - button.height) < 12 || Math.abs(list.y + list.height - button.y) < 12, "list beside its button");
    }
    assert.equal(await at(".choice-grid button").count(), 21);
    assert.ok(await at(".book-choices").evaluate(d => d.scrollWidth <= d.clientWidth));
    await page.keyboard.press("Escape");
    await at(".choices").waitFor({ state: "detached" });
    assert.ok(await at(".start-picker").evaluate(el => document.activeElement === el));
    await choose("Book", "originals");
    await choose("Test", "test-52");
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/originals/test-52/listening");
    await press('.start-tests button:not(.picker)');
    assert.notEqual(await at(".start-cta").getAttribute("href"), "#/mock/originals/test-52/listening");
    await choose("Book", "12");
    await press('.start-tests button[value="test-8"]');
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/12/test-8/listening");
    await nav("practice", ".test-line");
    assert.equal(await at(".test-line").count(), 136);
    assert.equal(await at(".module-row[href]").count(), 544);
    await choose("Test", "test-2");
    await choose("Book", "12");
    assert.equal(await at(".test-line").count(), 4);
    await press('[data-picker="Test"]');
    assert.deepEqual(await at(".choice-list button").allTextContents(), ["All tests", "Test 5", "Test 6", "Test 7", "Test 8"]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await press('.practice-toolbar [value="reading"]');
    assert.equal(await at(".module-row").count(), 1);
    assert.equal(await at(".module-row").getAttribute("href"), "#/exam/12/test-5/reading");
    await choose("Status", "done");
    await at(".practice-books .empty-note").waitFor();
    await press(".practice-count button:visible");
    assert.equal(await at(".test-line").count(), 136);
    await press(".practice-count button:visible");
    assert.equal(await at(".test-line").count(), 52);
    const search = at('[aria-label="Search Originals topics"]');
    await search.fill("canal boat");
    assert.ok(await at(".test-topic").count() >= 1);
    assert.match(await at(".test-topic").first().textContent(), /canal boat/i);
    await search.fill("pie chart");
    assert.deepEqual(await at(".test-title").allTextContents(), ["Test 18", "Test 39", "Test 49"]);
    await search.fill("");
    await choose("Test", "test-52");
    assert.equal(await at(".test-topic").count(), 1);
    assert.equal(await at(".module-row[href]").count(), 4);
    await nav("study", ".sample-card");
    assert.equal(await at(".sample-card").count(), 54);
    await choose("Question type", "Bar chart");
    assert.ok(await at(".sample-card").count() > 0 && await at(".sample-card").count() < 54);
    await press('.study-tab[value="task-2"]');
    assert.equal(await at(".sample-card").count(), 124);
    await nav("logbook", ".logbook-toolbar");
    await nav("settings", ".settings-grid");
    await press('.band-grid [value="7.5"]');
    await press('[aria-label="Colour theme"] [role="radio"][value="dark"]');
    await press('.settings-option [value="10"]');
    await page.reload();
    await at('.band-grid [value="7.5"][aria-checked="true"]').waitFor();
    await at('.settings-option [value="10"][aria-checked="true"]').waitFor();
    assert.equal(await at("html").getAttribute("data-theme"), "dark");
    await nav("dashboard", ".start-picker");
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/12/test-8/listening");
    await choose("Book", "21");
    await press(".start-details");
    await at(".practice-modules").waitFor();
    assert.equal(await at(".practice-module").count(), 4);
    assert.deepEqual(errors, []);
    console.log(`${width}x${height} OK`);
  } finally {
    await page.close();
  }
}

try {
  for (const [width, height] of [[1318, 632], [824, 1170], [650, 740], [360, 760], [1440, 900]]) await check(width, height);
} finally {
  await browser.close();
}
