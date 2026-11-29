// Settings: candidate details, targets and exam display.
import { h, icon, toast } from "../util.js";
import { getSettings, saveSettings, loadIndex, MODE, BROWSER_PROGRESS, libraryFolder } from "../api.js";

function radioGroup(name, options, current, onChange) {
  return h("div", { class: "chips", role: "radiogroup", "aria-label": name }, options.map(([value, label]) => {
    const button = h("button", { type: "button", role: "radio", text: label, "aria-pressed": String(current === value), "aria-checked": String(current === value) });
    button.addEventListener("click", () => {
      button.parentElement.querySelectorAll("button").forEach(item => {
        item.setAttribute("aria-pressed", String(item === button));
        item.setAttribute("aria-checked", String(item === button));
      });
      onChange(value);
    });
    return button;
  }));
}

export async function renderSettings() {
  const settings = getSettings();
  const index = await loadIndex().catch(() => null);
  const save = async changes => {
    await saveSettings(changes);
    toast("Settings saved.", "good", 1500);
  };
  const name = h("input", { type: "text", maxlength: "60", value: settings.candidateName ?? "", placeholder: "Your name as on your ID" });
  const number = h("input", { type: "text", maxlength: "20", value: settings.candidateNumber ?? "", placeholder: "e.g. 000123" });
  name.addEventListener("change", () => save({ candidateName: name.value.trim() }));
  number.addEventListener("change", () => save({ candidateNumber: number.value.trim() }));
  const target = h("select", { "aria-label": "Target band" }, [5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9].map(band => h("option", { value: String(band), text: band.toFixed(1) })));
  target.value = String(settings.targetBand ?? 7);
  target.addEventListener("change", () => save({ targetBand: Number(target.value) }));

  const books = index?.books ?? [];
  const tests = books.flatMap(book => book.tests);
  const audio = tests.filter(test => test.listening?.audio).length;
  const keyed = tests.flatMap(test => ["listening", "reading"].map(skill => test[skill]).filter(Boolean));
  const complete = keyed.filter(info => info.keyed >= info.questions).length;

  return h("div", {},
    h("div", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "Settings" }), h("h1", { text: "Settings" }),
      h("p", { text: BROWSER_PROGRESS ? "Saved in this browser." : "Saved on this computer in data/progress/settings.json." }))),
    h("div", { class: "grid grid-2" },
      h("section", { class: "card" },
        h("h2", { text: "Candidate details" }),
        h("p", { class: "tile-note", text: "Shown in the exam header, as on test day." }),
        h("div", { class: "grid grid-2" }, h("label", { class: "field" }, "Name", name), h("label", { class: "field" }, "Candidate number", number)),
        h("h2", { style: { marginTop: "22px" }, text: "Target" }),
        h("label", { class: "field" }, h("span", {}, "Overall band you're aiming for ", h("small", { text: "(shown on the dashboard)" })), target)),
      h("section", { class: "card" },
        h("h2", { text: "Exam display" }),
        h("p", { class: "tile-note", text: "The same options as the computer-delivered test. You can also change them during a test with the gear button." }),
        h("div", { class: "switch-row" }, h("span", {}, h("b", { text: "Text size" }), h("small", { text: "Questions, answers and page images" })),
          radioGroup("Text size", [["standard", "Standard"], ["large", "Large"], ["xlarge", "Extra large"]], settings.examTextSize ?? "standard", value => save({ examTextSize: value }))),
        h("div", { class: "switch-row" }, h("span", {}, h("b", { text: "Colours" }), h("small", { text: "High-contrast schemes invert the book pages too" })),
          radioGroup("Colours", [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]], settings.examContrast ?? "standard", value => save({ examContrast: value }))),
        h("div", { class: "switch-row" }, h("span", {}, h("b", { text: "Listening check time" }), h("small", { text: "After the recording: 2 minutes on computer, 10 on paper" })),
          radioGroup("Check time", [["2", "2 minutes"], ["10", "10 minutes"]], String(settings.listeningCheckMinutes ?? 2), value => save({ listeningCheckMinutes: Number(value) })))),
      h("section", { class: "card span-2" },
        h("h2", { text: "Your library and data" }),
        h("div", { class: "grid grid-3" },
          h("div", { class: "tile" }, h("span", { class: "tile-label" }, icon("practice"), "Books and tests"), h("span", { class: "tile-value", text: `${books.length} · ${tests.length}` }), h("span", { class: "tile-note", text: "Cambridge IELTS books and tests" })),
          h("div", { class: "tile" }, h("span", { class: "tile-label" }, icon("listening"), "Listening audio"), h("span", { class: "tile-value", text: `${audio}/${tests.filter(test => test.listening).length}` }), h("span", { class: "tile-note", text: "Tests with every part recorded" })),
          h("div", { class: "tile" }, h("span", { class: "tile-label" }, icon("check"), "Complete answer keys"), h("span", { class: "tile-value", text: `${complete}/${keyed.length}` }), h("span", { class: "tile-note", text: "Listening and Reading sections" }))),
        h("ul", { style: { marginTop: "16px", color: "var(--ink-2)" } },
          MODE === "folder"
            ? libraryFolder()
              ? h("li", {}, h("b", { text: "Library folder: " }), h("code", { text: libraryFolder() }), ", read from this computer and never uploaded. ", h("a", { href: "#/connect", text: "Choose another folder" }), ".")
              : h("li", {}, h("b", { text: "Library folder: " }), "not open yet on this visit, so these figures come from the copy of its index this browser keeps. ", h("a", { href: "#/connect", text: "Open the folder" }), ".")
            : null,
          BROWSER_PROGRESS
            ? h("li", {}, h("b", { text: "Progress: " }), "kept in this browser. Export it from the Logbook to back it up.",
              MODE === "disk" ? [" Run ", h("code", { text: "node tools/serve.mjs" }), " instead to keep it as files in ", h("code", { text: "data/progress" }), "."] : null)
            : h("li", {}, h("b", { text: "Progress: " }), h("code", { text: "data/progress/attempts/*.json" }), " (one file per attempt), recordings in ", h("code", { text: "data/progress/recordings" }), ", deleted entries in ", h("code", { text: "data/progress/trash" }), "."),
          h("li", {}, h("b", { text: "Library: " }), h("code", { text: "data/library/index.js" }), " and one data file per test in ", h("code", { text: "data/library/tests" }), ". Rebuild with ", h("code", { text: "python tools/build_library.py" }), "."),
          h("li", {}, h("b", { text: "Answer key fixes: " }), "edit ", h("code", { text: "data/sources/answer-corrections.json" }), ", then rebuild the library."),
          h("li", {}, h("b", { text: "New audio: " }), "drop a book's recordings into ", h("code", { text: "data/sources/audio/IELTS NN/" }), ", then run ", h("code", { text: "python tools/organize_audio.py" }), " and ", h("code", { text: "python tools/build_library.py --skip-images" }), ".")))));
}
