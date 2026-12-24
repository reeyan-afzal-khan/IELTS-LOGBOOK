// Routing between the app's views and the full-screen exam.
import { h, blank, toast, drawSkillPictures } from "./util.js";
import { loadIndex, loadTest, loadSettings, migrateLegacyEntries, MODE, libraryFolder, libraryReady, reconnectFolder, prepareTest, prepareSamples } from "./api.js";
import { Exam } from "./exam/runner.js";
import { SpeakingSession } from "./exam/speaking.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderLibrary, renderTest } from "./views/library.js";
import { renderLogbook } from "./views/logbook.js";
import { renderReview, renderMockSummary } from "./views/review.js";
import { renderRetry } from "./views/retry.js";
import { renderSettings } from "./views/settings.js";
import { renderMaterial } from "./views/material.js";
import { renderStudy, renderSample } from "./views/study.js";
import { renderConnect } from "./views/connect.js";

const main = document.querySelector("#main");
const examRoot = document.querySelector("#exam");
document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});
let active = null;
let renderToken = 0;
let waiting;

const MOCK_ORDER = ["listening", "reading", "writing", "speaking"];

function setNav(area) {
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === area) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

export function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

const showLoading = () => main.replaceChildren(h("p", { class: "loading", text: "Loading…" }));

/** Leave the page as it is while the next one loads, unless that takes long enough to notice. */
function waitForPage() {
  clearTimeout(waiting);
  waiting = setTimeout(showLoading, 150);
  return waiting;
}

async function startExam(book, testId, skill, mock, token) {
  const test = await loadTest(book, testId);
  if (token !== renderToken) return;
  if (mock && MOCK_ORDER.some(name => !test[name])) {
    toast("Open the test details to check which sections are available.", "bad");
    go(`#/test/${book}/${testId}`);
    return;
  }
  if (!MOCK_ORDER.includes(skill) || !test[skill]) {
    toast("This part isn't available for this test.", "bad");
    go(`#/test/${book}/${testId}`);
    return;
  }
  active?.destroy?.();
  const onExit = () => {
    active = null;
    go(`#/test/${book}/${testId}`);
  };
  const onSubmitted = attempt => {
    active = null;
    if (mock) {
      const id = encodeURIComponent(attempt.mock?.id ?? mock.id);
      const next = MOCK_ORDER.slice(MOCK_ORDER.indexOf(skill) + 1).find(name => test[name]);
      if (next && mock.continue) {
        go(`#/mock/${book}/${testId}/${next}/${id}`);
        return;
      }
      go(`#/mock-summary/${id}`);
      return;
    }
    go(`#/review/${encodeURIComponent(attempt.id)}`);
  };
  const steps = MOCK_ORDER.filter(name => test[name]);
  const mockInfo = mock ? { ...mock, step: steps.indexOf(skill) + 1, total: steps.length } : null;
  active = skill === "speaking" ? new SpeakingSession({ root: examRoot, test, onExit, onSubmitted, mock: mockInfo })
    : new Exam({ root: examRoot, test, skill, mode: mock ? "exam" : undefined, mock: mockInfo, onExit, onSubmitted });
  active.mount();
  // The page underneath is drawn again afterwards. Until then it would only slow the exam down.
  showLoading();
}

/** The "open your library" screen (folder mode), then onConnected once a folder is open. */
async function showConnect(token, onConnected, area = "") {
  active?.destroy?.();
  active = null;
  setNav(area);
  const view = await renderConnect(onConnected);
  if (token === renderToken) main.replaceChildren(view);
}

async function route() {
  for (const player of main.querySelectorAll("audio.transcript-audio")) player.pause();
  const token = ++renderToken;
  clearTimeout(waiting);
  const [path] = location.hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  const [area = "", ...rest] = parts;

  // A static copy of the app (GitHub Pages) opens with the tests that come with the site, or with the
  // index of your library folder saved on your last visit. Whatever needs the folder itself asks for
  // it first. #/connect opens a folder or switches to another.
  if (MODE === "folder" && (area === "connect" || !(await libraryReady()))) {
    if (token === renderToken) await showConnect(token, () => (area === "connect" ? go("#/") : route()), area === "connect" ? "settings" : "");
    return;
  }

  if (area === "exam" || area === "mock") {
    const [book, testId, skill, mockId] = rest;
    if (active && active.test?.book === book && active.test?.id === testId && (active.skill ?? "speaking") === skill
        && Boolean(active.mock) === (area === "mock") && (!active.mock || active.mock.id === mockId)) return;
    setNav("practice");
    const loading = waitForPage();
    try {
      const mock = area === "mock" ? { id: mockId || `mock-${Date.now().toString(36)}`, continue: true } : null;
      if (mock && !mockId) history.replaceState(null, "", `#${path}/${mock.id}`);
      await startExam(book, testId, skill, mock, token);
    } catch (error) {
      if (token !== renderToken) return;
      if (error.status === "no-library") {
        if (token === renderToken) await showConnect(token, route, "practice");
        return;
      }
      console.error(error);
      toast("That test couldn't be opened.", "bad");
      go("#/practice");
    } finally {
      clearTimeout(loading);
    }
    return;
  }

  if (active) {
    active.destroy?.();
    active = null;
  }
  const navArea = { "": "dashboard", practice: "practice", test: "practice", material: "practice", study: "study", logbook: "logbook", review: "logbook", "mock-summary": "logbook", settings: "settings" }[area] ?? "dashboard";
  setNav(area === "retry" ? "logbook" : navArea);
  const loading = waitForPage();
  try {
    let view;
    if (area === "" || area === "dashboard") view = await renderDashboard();
    else if (area === "practice") view = await renderLibrary(new URLSearchParams(location.hash.split("?")[1] ?? ""));
    else if (area === "test") view = await renderTest(rest[0], rest[1]);
    else if (area === "material") view = await renderMaterial(rest[0], rest[1], rest[2]);
    else if (area === "study") view = rest[0] ? await renderSample(rest[0], rest[1]) : await renderStudy(new URLSearchParams(location.hash.split("?")[1] ?? ""));
    else if (area === "logbook") view = await renderLogbook();
    else if (area === "review") view = await renderReview(rest[0]);
    else if (area === "retry") view = await renderRetry(rest[0], Number(rest[1]));
    else if (area === "mock-summary") view = await renderMockSummary(rest[0]);
    else if (area === "settings") view = await renderSettings();
    else view = blank("search", h("h1", { text: "Page not found" }), "The address may have been mistyped, or the page has moved.",
      h("a", { class: "btn btn-primary", href: "#/", text: "Back to the dashboard" }));
    if (token !== renderToken) return;
    main.replaceChildren(view);
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  } catch (error) {
    if (token !== renderToken) return;
    if (error.status === "no-library") {
      await showConnect(token, route, navArea);
      return;
    }
    console.error(error);
    const retry = h("button", { class: "btn btn-primary", type: "button", text: "Try again" });
    retry.addEventListener("click", route);
    main.replaceChildren(blank("alert", h("h1", { text: "Something went wrong" }), MODE === "folder"
      ? libraryFolder()
        ? "Part of your library folder couldn't be read. Choose the data/library folder again in Settings, then try again."
        : "Part of the site couldn't be downloaded. Check your connection, then try again."
      : error.status === 404 || MODE === "disk"
        ? "The practice library is missing from data/library. Run python tools/build_library.py from the project folder, then try again."
        : "Check that IELTS Logbook is running (node tools/serve.mjs), then try again.", retry));
  } finally {
    clearTimeout(loading);
  }
}

// Load what a link opens while it is pointed at, touched or focused, so its page is ready sooner. A short
// wait leaves out the links that a pointer or a scrolling finger only passes over.
function setupEarlyLoading() {
  let resting;
  const rest = event => {
    clearTimeout(resting);
    const [, area, book, test] = event.target.closest?.('a[href^="#/"]')?.getAttribute("href").split("?")[0].split("/") ?? [];
    if (area === "study") resting = setTimeout(prepareSamples, 60);
    else if (test && ["test", "material", "exam", "mock"].includes(area)) resting = setTimeout(prepareTest, 60, book, test);
  };
  for (const type of ["pointerover", "focusin"]) document.addEventListener(type, rest);
  document.addEventListener("pointerout", () => clearTimeout(resting));
}

// The colour theme switch in the sidebar: Auto follows the system; Light and Dark stick.
function setupThemeSwitch() {
  const buttons = [...document.querySelectorAll("[data-theme-choice]")];
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let choice = "light";
  const apply = () => {
    const dark = choice === "dark" || (choice === "auto" && system.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#101627" : "#fef9f4";
    drawSkillPictures();
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.themeChoice === choice)));
  };
  try { choice = localStorage.getItem("ielts.theme") || "light"; } catch { /* storage blocked */ }
  apply();
  system.addEventListener("change", () => { if (choice === "auto") apply(); });
  for (const button of buttons) {
    button.addEventListener("click", () => {
      choice = button.dataset.themeChoice;
      try { localStorage.setItem("ielts.theme", choice); } catch { /* storage blocked */ }
      apply();
      window.dispatchEvent(new CustomEvent("themechange"));
    });
  }
}

// On a static copy of the app (the GitHub Pages site), keep the app's own files in this browser so
// later visits open at once, offline too (sw.js). A new version is ready from the next visit.
function keepOfflineCopy() {
  if (MODE !== "folder" || !navigator.serviceWorker) return;
  const updating = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating && examRoot.hidden) toast("IELTS Logbook has been updated. Reload the page to use the new version.");
  });
  navigator.serviceWorker.register("./sw.js").then(saveLibrary)
    .catch(error => console.warn("The offline copy of the app couldn't be set up.", error));
}

// Then save the library's text too, so papers open without waiting for the connection: about 3.5 MB in
// all, once, and later only what an update changed. The offline copy fetches it one download at a time,
// and not while the page is hidden, a test is open or the connection is mobile, slow or saving data.
async function saveLibrary(registration) {
  const { saveData, type, effectiveType } = navigator.connection ?? {};
  if (saveData || type === "cellular" || /2g/.test(effectiveType)) return;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const saveNext = () => new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => resolve(event.data);
    registration.active?.postMessage("save-library", [port2]);
  });
  await navigator.serviceWorker.ready;
  await wait(3000);
  do {
    while (document.hidden || !examRoot.hidden) await wait(1000);
  } while (await saveNext());
}

setupThemeSwitch();
setupEarlyLoading();
window.addEventListener("hashchange", route);
(async () => {
  await loadSettings();
  // Reopen last visit's library folder straight away when the browser still allows it.
  if (MODE === "folder") await reconnectFolder();
  loadIndex().catch(() => {});
  migrateLegacyEntries().then(moved => {
    if (moved) toast(`Moved ${moved} earlier logbook ${moved === 1 ? "entry" : "entries"} into your progress files.`, "good");
  }).catch(() => {});
  await route().catch(error => console.error(error));
  keepOfflineCopy();
})();
