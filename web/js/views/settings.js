// Settings: your target band, the exam screen beside a picture of it, the app's theme and where everything is kept.
import { h, svg, icon, section, pageHead, radioGroup, SKILL_NAMES } from "../util.js";
import { marksFor } from "../marking.js";
import { getSettings, saveSettings, loadIndex, MODE, BROWSER_PROGRESS, libraryFolder, librarySource, canAddFolder } from "../api.js";
import { SIZES, CONTRASTS, applyDisplay, candidateLabel } from "../exam/controls.js";
import { renderPaper } from "../exam/paper.js";

const BANDS = [5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9];

/** The bands with the marks out of 40 that each takes in Listening and Reading. With onPick they are the choice of a target. */
export function bandScale(target, onPick) {
  const skills = ["listening", "reading"];
  const columns = BANDS.map(band => {
    const marks = skills.map(skill => marksFor(skill, band));
    return [String(band), [h("span", { class: "visually-hidden", text: `Band ${band.toFixed(1)}: ${marks[0]} marks in Listening, ${marks[1]} in Reading` }),
      [h("b", { text: band.toFixed(1) }), marks.map(mark => h("span", { text: String(mark) }))].flat().map(node => { node.setAttribute("aria-hidden", "true"); return node; })]];
  });
  return h("div", { class: "band-scale" },
    h("div", { "aria-hidden": "true" }, h("span", { text: "Band" }), skills.map(skill => h("span", { style: { "--skill": `var(--series-${skill})` } }, icon(skill), h("i", { text: SKILL_NAMES[skill] })))),
    onPick ? radioGroup("Target band", columns, String(target), onPick, "band-grid")
      : h("ul", { class: "band-grid" }, columns.map(([value, inside]) => h("li", { class: value === String(target) ? "is-target" : null }, inside))));
}

// --- The exam screen ----------------------------------------------------------------------------------

// The paper in the picture below. It isn't one of the library's tests.
const SAMPLE = {
  textHtml: `<h2>How plants tell the time</h2>
<p><strong>A</strong> In 1729 the French astronomer Jean-Jacques d'Ortous de Mairan shut a mimosa in a dark cupboard. The plant spreads its leaves by day and folds them at night, and he wanted to know whether sunlight made it do so. It did not. In complete darkness the leaves went on opening and closing at their usual hours.</p>
<p><strong>B</strong> It took two more centuries to explain why. Plants, like animals, carry an internal clock: a small set of genes whose activity rises and falls about once a day. Light does not drive this clock. It only corrects it, much as a listener might set a watch by the radio.</p>
<p><strong>C</strong> Good timing pays. Leaves that prepare for dawn before it comes can start making food with the first light, and a flower that saves its scent for the hours when its pollinators are flying wastes very little of it.</p>
<p><strong>D</strong> Farmers may benefit too. A crop moved far to the north meets summer days longer than any its ancestors knew, and may flower too early or not at all. Breeders now look for plants whose clocks suit their new home.</p>`,
  questionsHtml: `<p><strong>Questions 1–5</strong></p>
<p>Do the statements agree with the information in the passage? Choose <strong>TRUE</strong> if the statement agrees, <strong>FALSE</strong> if it contradicts the passage or <strong>NOT GIVEN</strong> if there is no information about it.</p>
<p>1. De Mairan wanted to find out what made the leaves move. <span class="q-ctl" data-q="1"></span><br/>2. The mimosa stopped moving its leaves in the dark. <span class="q-ctl" data-q="2"></span><br/>3. De Mairan tested several kinds of plant. <span class="q-ctl" data-q="3"></span><br/>4. Light keeps a plant's internal clock running. <span class="q-ctl" data-q="4"></span><br/>5. Some flowers release their scent at chosen hours. <span class="q-ctl" data-q="5"></span></p>`,
  groups: [{ first: 1, last: 5, type: "true-false-not-given", input: "choice", options: ["TRUE", "FALSE", "NOT GIVEN"], questions: [1, 2, 3, 4, 5].map(n => ({ n })) }],
};
const SAMPLE_ANSWERS = { 1: "TRUE", 2: "FALSE" };
const SAMPLE_QUESTION = 3;

/** A picture of the exam screen in your settings, drawn by the exam's own code and made smaller. */
function examPreview() {
  const pane = (name, html) => h("div", { class: `x-scroll ${name}` }, renderPaper(html, SAMPLE, { answers: SAMPLE_ANSWERS }, { onAnswer() {}, onFocus() {} }));
  const questions = pane("x-questions", SAMPLE.questionsHtml);
  questions.querySelector(`#q-${SAMPLE_QUESTION}`)?.classList.add("is-current");
  const number = n => h("button", { type: "button", class: `x-qbtn${n in SAMPLE_ANSWERS ? " is-answered" : ""}${n === SAMPLE_QUESTION ? " is-current" : ""}`, text: n });
  const part = (n, count) => h("div", { class: `x-part${count ? "" : " is-active"}` },
    h("span", { class: "x-part-label" }, h("b", { text: `Part ${n}` }), count ? h("span", { class: "x-count", text: `0 of ${count}` }) : null),
    count ? null : h("div", { class: "x-qnav" }, Array.from({ length: 13 }, (_, i) => number(i + 1))));
  const candidate = h("b");
  const screen = h("div", { class: "exam" },
    h("div", { class: "x-header" }, h("span", { class: "x-logo", text: "IELTS" }), h("div", { class: "x-id" }, candidate),
      h("span", { class: "x-timer" }, icon("clock"), "52 minutes left"),
      h("div", { class: "x-tools" }, ["bell", "menu", "note"].map(symbol => h("span", { class: "x-tool" }, icon(symbol))))),
    h("div", { class: "x-banner" }, h("div", { class: "x-partbox" }, h("h2", { text: "Part 1" }), h("p", { text: "Read the text and answer questions 1–13." }))),
    h("div", { class: "x-main" }, h("div", { class: "x-body" },
      h("div", { class: "x-split" }, pane("x-passage", SAMPLE.textHtml), h("div", { class: "x-divider" }), questions),
      h("div", { class: "x-float-nav" }, h("button", { type: "button" }, icon("arrow-left")), h("button", { type: "button" }, icon("arrow-right"))))),
    h("div", { class: "x-footer" }, h("span", { class: "x-review" }, h("input", { type: "checkbox" }), "Review"),
      h("div", { class: "x-parts" }, part(1), part(2, 13), part(3, 14)), h("span", { class: "x-submit" }, icon("check"))));
  const frame = h("div", { class: "exam-preview", "aria-hidden": "true" }, screen);
  frame.inert = true;
  frame.show = settings => {
    applyDisplay(screen, settings);
    candidate.textContent = candidateLabel(settings, "Academic Reading");
  };
  // As wide as the exam would be here, up to a small laptop, then scaled down to the space there is.
  new ResizeObserver(() => {
    const width = Math.min(1000, window.innerWidth);
    frame.style.setProperty("--screen", `${width}px`);
    frame.style.setProperty("--scale", frame.clientWidth / width);
  }).observe(frame);
  return frame;
}

const option = (title, note, control, className = "") => h("div", { class: `settings-option ${className}`.trim() },
  h("div", {}, h("b", { text: title }), note ? h("small", { text: note }) : null), control);

function examSection(settings) {
  const preview = examPreview();
  const shown = { ...settings };
  const show = changes => preview.show(Object.assign(shown, changes));
  const save = changes => { show(changes); saveSettings(changes); };
  const field = (label, key, maxlength, placeholder) => {
    const input = h("input", { type: "text", maxlength, value: settings[key] ?? "", placeholder });
    input.addEventListener("input", () => show({ [key]: input.value.trim() }));
    input.addEventListener("change", () => save({ [key]: input.value.trim() }));
    return h("label", { class: "field" }, label, input);
  };
  const sample = (key, value) => h("span", { class: "tile-sample", dataset: { [key]: value }, text: "Aa" });
  show();
  return h("div", { class: "settings-exam" },
    section("Exam screen", null, null, h("div", { class: "settings-controls" },
      h("div", { class: "settings-fields" }, field("Name", "candidateName", "60", "As on your ID"), field("Candidate number", "candidateNumber", "20", "For example 000123")),
      option("Text size", null, radioGroup("Text size", SIZES.map(([value, label]) => [value, [sample("size", value), label]]),
        settings.examTextSize ?? "standard", value => save({ examTextSize: value }), "tiles")),
      option("Colours", null, radioGroup("Colours", CONTRASTS.map(([value, label]) => [value, [sample("contrast", value), label]]),
        settings.examContrast ?? "standard", value => save({ examContrast: value }), "tiles")),
      option("Time to check Listening answers", "For a single paper. Full mocks always allow 2 minutes.",
        radioGroup("Time to check Listening answers", [["2", "2 minutes"], ["10", "10 minutes"]], String(settings.listeningCheckMinutes ?? 2),
          value => save({ listeningCheckMinutes: Number(value) })), "is-line"))),
    h("figure", { class: "settings-preview" }, preview,
      h("figcaption", { text: "How a test will look. You can also change the text size and colours during a test, under Options." })));
}

// --- The app ------------------------------------------------------------------------------------------

/** A small picture of the app in a theme. Auto is half light and half dark. */
function themePicture(look) {
  const box = (x, y, width, height, name, rx = 2) => svg("rect", { x, y, width, height, rx, class: name });
  const app = name => svg("g", { class: `look-${name}` }, box(0, 0, 132, 84, "look-page", 0), box(0, 0, 32, 84, "look-side", 0),
    [16, 25, 34].map(y => box(7, y, 18, 3, "look-line")), box(41, 10, 30, 5, "look-ink"), box(41, 21, 82, 28, "look-panel", 5), box(48, 36, 20, 7, "look-button"),
    [57, 65, 73].map(y => [box(41, y, 36, 3, "look-line"), box(87, y, 36, 3, "look-line")]));
  const picture = svg("svg", { class: "theme-picture", viewBox: "0 0 132 84", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" }, app(look === "dark" ? "dark" : "light"));
  if (look === "auto") {
    const dark = app("dark");
    dark.setAttribute("clip-path", "url(#theme-half)");
    picture.append(svg("clipPath", { id: "theme-half" }, svg("polygon", { points: "80 0 132 0 132 84 52 84" })), dark);
  }
  return picture;
}

// The sidebar switch owns the theme; these buttons press it, and follow it when it changes.
function themeChoice() {
  const sidebar = value => document.querySelector(`[data-theme-choice="${value}"]`);
  const current = () => document.querySelector("[data-theme-choice][aria-pressed='true']")?.dataset.themeChoice ?? "light";
  const group = radioGroup("Colour theme", [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([value, label]) => [value, [themePicture(value), label]]),
    current(), value => sidebar(value)?.click(), "tiles");
  const follow = () => {
    if (!group.isConnected) { window.removeEventListener("themechange", follow); return; }
    group.mark(current());
  };
  window.addEventListener("themechange", follow);
  return group;
}

const list = rows => h("ul", { class: "short-list" }, rows.map(([symbol, label, place, href]) =>
  h("li", {}, icon(symbol), href ? h("a", { href, text: label }) : h("span", { text: label }), h("small", { text: place }))));
const link = (href, text) => h("a", { class: "text-link", href, text });

/** Where your work is: files in data/progress when the app's server runs, otherwise this browser. Drafts are always in the browser. */
function storageSection() {
  const place = name => (BROWSER_PROGRESS ? "This browser" : `data/progress/${name}`);
  return section("Where your work is kept", null, link("#/logbook", "Open logbook"), list([
    ["target", "Results and answers", place("attempts")], ["speaking", "Speaking recordings", place("recordings")],
    ["edit", "Unfinished tests and essays", "This browser"], ["trash", "Deleted entries", place("trash")],
  ]));
}

/** What there is to practise and where it is read from. A static site may also read the library in a folder of your own. */
function librarySection(index) {
  const books = index?.books ?? [], samples = index?.samples?.writing;
  const originals = books.find(book => book.id === "originals"), cambridge = books.filter(book => book !== originals);
  const site = MODE === "folder" && librarySource() === "site";
  const source = MODE !== "folder" ? "data/library" : libraryFolder() ?? (site ? "This site" : "Not open on this visit");
  const action = MODE !== "folder" || (site && !canAddFolder()) ? link("#/practice?book=all", "All tests")
    : link("#/connect", libraryFolder() ? "Choose another folder" : "Open your library folder");
  return section("Your library", site && canAddFolder() ? "Open your own copy of data/library to add the Cambridge tests and Writing samples. Nothing is uploaded." : null, action, list([
    cambridge.length && ["practice", "Cambridge IELTS", `${cambridge.length} books, ${cambridge.reduce((sum, book) => sum + book.tests.length, 0)} tests`, "#/practice?book=all"],
    originals && ["practice", "Logbook Originals", `${originals.tests.length} tests`, "#/practice?book=originals"],
    samples && ["study", "Writing samples", `${samples.task1} reports, ${samples.task2} essays`, "#/study"],
    ["folder", "Read from", source],
  ].filter(Boolean)));
}

export async function renderSettings() {
  const settings = getSettings();
  // Settings also open when the library can't be read.
  const index = await loadIndex().catch(() => null);
  return h("div", { class: "settings" },
    pageHead("Settings", BROWSER_PROGRESS ? "Changes save automatically in this browser." : "Changes save automatically on this computer."),
    h("div", { class: "settings-grid" },
      section("Target band", "Your dashboard measures progress towards it. Under each band are the marks it takes, out of 40.", null,
        bandScale(settings.targetBand ?? 7, value => saveSettings({ targetBand: Number(value) }))),
      examSection(settings),
      h("div", { class: "short-lists" }, section("App theme", null, null, themeChoice(), h("p", { class: "settings-note", text: "The exam screen keeps its own colours." })), storageSection(), librarySection(index))));
}
