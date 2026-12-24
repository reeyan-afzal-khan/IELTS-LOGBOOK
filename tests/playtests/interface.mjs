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
  const nav = async (name, ready) => {
    await press(`[data-nav="${name}"]`);
    await at(ready).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflow");
  };

  try {
    await page.goto(start);
    await at(".shelf").waitFor();
    // The first book is on the left. Whoever hasn't chosen yet is offered the newest.
    const order = await at(".shelf button").evaluateAll(books => books.map(book => book.value));
    assert.deepEqual(order, [...Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, "0")), "originals"]);
    assert.equal(await at(".start-mock h2").innerText(), "Cambridge IELTS 21");
    // The book you tap opens in full view, wherever it was on the shelf, and the panel follows.
    for (const [id, title] of [["09", "Cambridge IELTS 9"], ["21", "Cambridge IELTS 21"], ["originals", "Logbook Originals"]]) {
      await press(`.shelf [value="${id}"]`);
      assert.equal(await at(".start-mock h2").innerText(), title);
      assert.equal(await at(".start-cta").getAttribute("href"), `#/mock/${id}/test-1/listening`);
      await page.waitForFunction(value => {
        const shelf = document.querySelector(".shelf"), cover = shelf.querySelector(`[value="${value}"] .cover`);
        const [edge, open] = [shelf, cover].map(el => el.getBoundingClientRect());
        return getComputedStyle(cover).opacity === "1" && open.width === cover.parentNode.offsetWidth && open.left >= edge.left && open.right <= edge.right;
      }, id);
    }
    // The Originals have too many tests to show side by side. The list of their numbers opens beside its button and
    // leaves the page's scroll bar alone, so nothing shifts.
    const number = '[data-picker="Test"]';
    await press(number);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "hidden");
    if (width > 600) {
      const button = await at(number).boundingBox(), list = await at(".choices").boundingBox();
      assert.ok(Math.abs(list.y - button.y - button.height) < 12 || Math.abs(list.y + list.height - button.y) < 12, "list beside its button");
    }
    assert.equal(await at(".choice-grid button").count(), 52);
    assert.ok(await at(".choices").evaluate(d => d.scrollWidth <= d.clientWidth));
    await page.keyboard.press("Escape");
    await at(".choices").waitFor({ state: "detached" });
    assert.ok(await at(number).evaluate(el => document.activeElement === el));
    await press(number);
    await press('.choices[open] [value="test-52"]');
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/originals/test-52/listening");
    await press(".start-tests button:not(.picker)");
    assert.notEqual(await at(".start-cta").getAttribute("href"), "#/mock/originals/test-52/listening");
    await press('.shelf [value="12"]');
    assert.equal(await at('.shelf [aria-checked="true"]').getAttribute("value"), "12");
    await press('.start-tests button[value="test-8"]');
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/12/test-8/listening");
    // Practice tests has the same shelf, the same book out and its tests below: four to a row, two or one, never three
    // with the last left over.
    await nav("practice", ".book-test");
    assert.equal(await at(".shelf-panel h2").innerText(), "Cambridge IELTS 12");
    assert.deepEqual(await at(".book-test h3").allTextContents(), ["Test 5", "Test 6", "Test 7", "Test 8"]);
    assert.equal(await at(".module-row[href]").count(), 16);
    const tops = await at(".book-test").evaluateAll(tests => tests.map(test => Math.round(test.getBoundingClientRect().top)));
    assert.ok([1, 2, 4].includes(tops.filter(top => top === tops[0]).length), "tests in even rows");
    // Every book at once, until you pick one again.
    await press(".shelf-panel .start-details");
    await at(".test-line").first().waitFor();
    assert.equal(await at(".test-line").count(), 136);
    assert.equal(await at(".book h2").first().innerText(), "Cambridge IELTS 1");
    assert.equal(await at(".module-row[href]").count(), 544);
    await nav("practice", ".test-line");
    assert.equal(await at(".test-line").count(), 136);
    await press('.shelf [value="09"]');
    assert.equal(await at(".shelf-panel h2").innerText(), "Cambridge IELTS 9");
    assert.equal(await at(".book-test").count(), 4);
    await press('.shelf [value="originals"]');
    assert.equal(await at(".test-line").count(), 52);
    const search = at('[aria-label="Search Originals topics"]');
    await search.fill("canal boat");
    assert.ok(await at(".test-topic").count() >= 1);
    assert.match(await at(".test-topic").first().textContent(), /canal boat/i);
    await search.fill("pie chart");
    assert.deepEqual(await at(".test-title").allTextContents(), ["Test 18", "Test 39", "Test 49"]);
    await search.fill("");
    assert.equal(await at(".test-line").count(), 52);
    // A link can ask for one skill. The books you pick then keep to it.
    await page.evaluate(() => { location.hash = "#/practice?skill=reading"; });
    await at(".book-about .text-link").waitFor();
    await press('.shelf [value="12"]');
    assert.deepEqual(await at(".module-row").evaluateAll(links => links.map(link => link.getAttribute("href"))), [5, 6, 7, 8].map(n => `#/exam/12/test-${n}/reading`));
    await nav("study", ".sample-card");
    assert.equal(await at(".sample-card").count(), 54);
    // One search looks for a type or a topic in both tasks, and each tab counts what it found there.
    const find = async (text, ...counts) => {
      await at('.study [type="search"]').fill(text);
      await page.waitForFunction(wanted => [...document.querySelectorAll(".study-tab small")].map(count => count.textContent).join() === wanted, counts.join());
    };
    await find("pie", 7, 0);
    assert.equal(await at(".sample-card").count(), 7);
    await find("education", 0, 2);
    assert.match(await at(".sample-list").innerText(), /2 essays/);
    await press('.study-tab[value="task-2"]');
    await press('.sample-card[href$="/31"]');
    await at(".answer-box").first().waitFor();
    await page.goBack();
    // Coming back from a question, you find the same results.
    await at(".sample-card").first().waitFor();
    assert.equal(await at('.study [type="search"]').inputValue(), "education");
    assert.equal(await at(".sample-card").count(), 2);
    await find("", 54, 124);
    await press('.study-tab[value="task-1"]');
    // Every figure has a tile of the same size with its name on one line, the same distance from the next.
    const tiles = await at(".sample-card").evaluateAll(cards => cards.map(card => { const { x, y, width, height } = card.getBoundingClientRect(); return [x, y, width, height].map(Math.round); }));
    assert.equal(tiles.length, 54);
    assert.ok(tiles.every(([, , width, height]) => Math.abs(width - tiles[0][2]) < 2 && Math.abs(height - tiles[0][3]) < 2), "tiles of one size");
    const across = tiles[1][0] - tiles[0][0] - tiles[0][2], down = tiles.find(([, y]) => y > tiles[0][1])[1] - tiles[0][1] - tiles[0][3];
    assert.ok(Math.abs(across - down) < 3, `gaps of ${across} and ${down}`);
    await press('.study-tab[value="task-2"]');
    assert.equal(await at(".sample-card").count(), 124);
    // Before the first result, the page offers sessions to log, and each opens the form already filled in.
    await nav("logbook", ".first-page");
    await press('[aria-label="Log a session: Speaking class"]');
    assert.equal(await at('dialog[open] [name="title"]').inputValue(), "Speaking class");
    await page.keyboard.press("Escape");
    await at("dialog[open]").waitFor({ state: "detached" });
    await nav("settings", ".settings-grid");
    await press('.band-grid [value="7.5"]');
    await press('[aria-label="Colour theme"] [role="radio"][value="dark"]');
    await press('.settings-option [value="10"]');
    await page.reload();
    await at('.band-grid [value="7.5"][aria-checked="true"]').waitFor();
    await at('.settings-option [value="10"][aria-checked="true"]').waitFor();
    assert.equal(await at("html").getAttribute("data-theme"), "dark");
    // The dashboard offers the book you last picked, here or among the practice tests.
    await nav("dashboard", ".start-mock");
    assert.equal(await at(".start-cta").getAttribute("href"), "#/mock/12/test-5/listening");
    await press('.shelf [value="21"]');
    await press(".start-details");
    await at(".test-page .start-paper").first().waitFor();
    assert.equal(await at(".test-page .start-paper").count(), 4);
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
