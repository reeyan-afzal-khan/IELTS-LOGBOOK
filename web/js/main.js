// Routing between the app's views and the full-screen exam.
import { h, toast } from "./util.js";
import { loadIndex, loadTest, loadSettings, migrateLegacyEntries, FROM_DISK } from "./api.js";
import { Exam } from "./exam/runner.js";
import { SpeakingSession } from "./exam/speaking.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderLibrary, renderTest } from "./views/library.js";
import { renderLogbook } from "./views/logbook.js";
import { renderReview, renderMockSummary } from "./views/review.js";
import { renderSettings } from "./views/settings.js";
import { renderPages } from "./views/pages.js";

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
      h("p", { text: error.status === 404 || FROM_DISK
        ? "The practice library is missing from data/library. Run python tools/build_library.py from the project folder, then try again."
        : "Check that IELTS Logbook is running (Start IELTS Logbook.cmd), then try again." }),
      retry));
  }
}

window.addEventListener("hashchange", route);
(async () => {
  await loadSettings();
  loadIndex().catch(() => {});
  migrateLegacyEntries().then(moved => {
    if (moved) toast(`Moved ${moved} earlier logbook ${moved === 1 ? "entry" : "entries"} into your progress files.`, "good");
  }).catch(() => {});
  route();
})();
