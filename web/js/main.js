// Routing between the app's views and the full-screen exam.
import { h, toast } from "./util.js";
import { loadIndex, loadTest, loadSettings, migrateLegacyEntries, MODE, libraryFolder, reconnectFolder } from "./api.js";
import { Exam } from "./exam/runner.js";
import { SpeakingSession } from "./exam/speaking.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderLibrary, renderTest } from "./views/library.js";
import { renderLogbook } from "./views/logbook.js";
import { renderReview, renderMockSummary } from "./views/review.js";
import { renderSettings } from "./views/settings.js";
import { renderPages } from "./views/pages.js";
import { renderConnect } from "./views/connect.js";

const main = document.querySelector("#main");
const examRoot = document.querySelector("#exam");
let active = null;
let renderToken = 0;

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

async function startExam(book, testId, skill, { mock } = {}) {
  const test = await loadTest(book, testId);
  if (!test[skill]) {
    toast("This part isn't available for this test.", "bad");
    go(`#/test/${book}/${testId}`);
    return;
  }
  active?.destroy?.();
  const onExit = () => {
    active = null;
    go(mock ? `#/test/${book}/${testId}` : `#/test/${book}/${testId}`);
  };
  const onSubmitted = attempt => {
    active = null;
    if (mock) {
      const next = MOCK_ORDER.slice(MOCK_ORDER.indexOf(skill) + 1).find(name => test[name]);
      if (next && mock.continue) {
        go(`#/mock/${book}/${testId}/${next}/${mock.id}`);
        return;
      }
      go(`#/mock-summary/${mock.id}`);
      return;
    }
    go(`#/review/${encodeURIComponent(attempt.id)}`);
  };
  const steps = MOCK_ORDER.filter(name => test[name]);
  const mockInfo = mock ? { ...mock, step: steps.indexOf(skill) + 1, total: steps.length } : null;
  if (skill === "speaking") {
    active = new SpeakingSession({ root: examRoot, test, onExit, onSubmitted, mock: mockInfo });
    active.mount();
    return;
  }
  active = new Exam({ root: examRoot, test, skill, mode: mock ? "exam" : undefined, mock: mockInfo, onExit, onSubmitted });
  active.mount();
}

async function route() {
  const token = ++renderToken;
  const [path] = location.hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  const [area = "", ...rest] = parts;

  // On a static copy of the app (GitHub Pages) everything needs the library folder first.
  // #/connect opens the same screen to switch folders.
  if (MODE === "folder" && (!libraryFolder() || area === "connect")) {
    active?.destroy?.();
    active = null;
    setNav(area === "connect" ? "settings" : "");
    const view = await renderConnect(() => (area === "connect" ? go("#/") : route()));
    if (token === renderToken) main.replaceChildren(view);
    return;
  }

  if (area === "exam" || area === "mock") {
    const [book, testId, skill, mockId] = rest;
    if (active && active.test?.book === book && active.test?.id === testId && (active.skill ?? "speaking") === skill) return;
    setNav("practice");
    try {
      await startExam(book, testId, skill, area === "mock" ? { mock: { id: mockId || `mock-${Date.now().toString(36)}`, continue: true } } : {});
    } catch (error) {
      console.error(error);
      toast("That test couldn't be opened.", "bad");
      go("#/practice");
    }
    return;
  }

  if (active) {
    active.destroy?.();
    active = null;
  }
  const navArea = { "": "dashboard", practice: "practice", test: "practice", pages: "practice", logbook: "logbook", review: "logbook", "mock-summary": "logbook", settings: "settings" }[area] ?? "dashboard";
  setNav(navArea);
  main.replaceChildren(h("p", { class: "loading", text: "Loading…" }));
  try {
    let view;
    if (area === "" || area === "dashboard") view = await renderDashboard();
    else if (area === "practice") view = await renderLibrary(new URLSearchParams(location.hash.split("?")[1] ?? ""));
    else if (area === "test") view = await renderTest(rest[0], rest[1]);
    else if (area === "pages") view = await renderPages(rest[0], rest[1], rest[2]);
    else if (area === "logbook") view = await renderLogbook();
    else if (area === "review") view = await renderReview(rest[0]);
    else if (area === "mock-summary") view = await renderMockSummary(rest[0]);
    else if (area === "settings") view = await renderSettings();
    else view = h("div", {}, h("h1", { text: "Page not found" }), h("p", {}, h("a", { href: "#/", text: "Back to the dashboard" })));
    if (token !== renderToken) return;
    main.replaceChildren(view);
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  } catch (error) {
    console.error(error);
    if (token !== renderToken) return;
    const retry = h("button", { class: "btn btn-primary", type: "button", text: "Try again" });
    retry.addEventListener("click", route);
    main.replaceChildren(h("div", { class: "card" },
      h("h1", { text: "Something went wrong" }),
      h("p", { text: MODE === "folder"
        ? "Part of your library folder couldn't be read. Choose the data/library folder again in Settings, then try again."
        : error.status === 404 || MODE === "disk"
          ? "The practice library is missing from data/library. Run python tools/build_library.py from the project folder, then try again."
          : "Check that IELTS Logbook is running (node tools/serve.mjs), then try again." }),
      retry));
  }
}

// The colour theme switch in the sidebar: Auto follows the system; Light and Dark stick.
function setupThemeSwitch() {
  const buttons = [...document.querySelectorAll("[data-theme-choice]")];
  const apply = choice => {
    if (choice === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.themeChoice === choice)));
  };
  let saved = "auto";
  try { saved = localStorage.getItem("ielts.theme") || "auto"; } catch { /* storage blocked */ }
  apply(saved);
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const choice = button.dataset.themeChoice;
      try {
        if (choice === "auto") localStorage.removeItem("ielts.theme");
        else localStorage.setItem("ielts.theme", choice);
      } catch { /* storage blocked */ }
      apply(choice);
      window.dispatchEvent(new CustomEvent("themechange"));
    });
  }
}

setupThemeSwitch();
window.addEventListener("hashchange", route);
(async () => {
  await loadSettings();
  // Reopen last visit's library folder straight away when the browser still allows it.
  if (MODE === "folder") await reconnectFolder();
  if (MODE !== "folder" || libraryFolder()) loadIndex().catch(() => {});
  migrateLegacyEntries().then(moved => {
    if (moved) toast(`Moved ${moved} earlier logbook ${moved === 1 ? "entry" : "entries"} into your progress files.`, "good");
  }).catch(() => {});
  route();
})();
