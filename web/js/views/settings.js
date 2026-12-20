// Settings: candidate details, target band, appearance and exam display.
import { h, icon, toast } from "../util.js";
import { getSettings, saveSettings, MODE, BROWSER_PROGRESS, libraryFolder, librarySource, canAddFolder } from "../api.js";

const BANDS = [5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9];

function radioGroup(name, options, current, onChange, className = "chips") {
  const group = h("div", { class: className, role: "radiogroup", "aria-label": name });
  const mark = value => group.querySelectorAll("button").forEach(item => {
    item.setAttribute("aria-pressed", String(item.value === value));
    item.setAttribute("aria-checked", String(item.value === value));
  });
  for (const [value, label] of options) {
    group.append(h("button", { type: "button", role: "radio", value, text: label, onclick: () => { mark(value); onChange(value); } }));
  }
  mark(current);
  group.mark = mark;
  return group;
}

function section(iconName, title, note, ...body) {
  return h("section", { class: "card settings-card" },
    h("header", {}, h("span", { class: "settings-icon" }, icon(iconName)), h("div", {}, h("h2", { text: title }), note ? h("p", { text: note }) : null)),
    ...body);
}

function option(title, note, control) {
  return h("div", { class: "settings-option" }, h("b", { text: title }), h("small", { text: note }), control);
}

// The sidebar switch owns the theme; these buttons press it, and follow it when it changes.
function themeChoice() {
  const sidebar = value => document.querySelector(`[data-theme-choice="${value}"]`);
  const current = () => document.querySelector("[data-theme-choice][aria-pressed='true']")?.dataset.themeChoice ?? "light";
  const group = radioGroup("Colour theme", [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]], current(), value => sidebar(value)?.click(), "chips chips-fill");
  const follow = () => {
    if (!group.isConnected) { window.removeEventListener("themechange", follow); return; }
    group.mark(current());
  };
  window.addEventListener("themechange", follow);
  return group;
}

// On a static site: which tests are in use, and the way to your own library folder, if this device has one.
function librarySection() {
  const siteOnly = librarySource() === "site";
  if (siteOnly && !canAddFolder()) return null;
  const [name, note, action] = libraryFolder() ? [libraryFolder(), "Open in this browser", "Choose another folder"]
    : siteOnly ? ["Logbook Originals", "The mock tests that come with this site", "Open your library folder"]
      : ["Not open on this visit", "The dashboard uses the copy of its index saved on your last visit.", "Open the folder"];
  return section("study", "Library folder", siteOnly
    ? "Open your own copy of data/library to add the Cambridge tests and Writing samples. Nothing is uploaded."
    : "The tests are read from your own copy of data/library. Nothing is uploaded.",
    h("div", { class: "switch-row" },
      h("span", {}, h("b", { text: name }), h("small", { text: note })),
      h("a", { class: "btn btn-secondary btn-small", href: "#/connect", text: action })));
}

export async function renderSettings() {
  const settings = getSettings();
  const save = async changes => {
    await saveSettings(changes);
    toast("Settings saved.", "good", 1500);
  };
  const name = h("input", { type: "text", maxlength: "60", value: settings.candidateName ?? "", placeholder: "Your name as on your ID" });
  const number = h("input", { type: "text", maxlength: "20", value: settings.candidateNumber ?? "", placeholder: "e.g. 000123" });
  name.addEventListener("change", () => save({ candidateName: name.value.trim() }));
  number.addEventListener("change", () => save({ candidateNumber: number.value.trim() }));
  const target = String(settings.targetBand ?? 7);

  return h("div", { class: "settings" },
    h("div", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "Settings" }), h("h1", { text: "Settings" }),
      h("p", { text: BROWSER_PROGRESS ? "Changes save as you make them, in this browser." : "Changes save as you make them, in data/progress/settings.json on this computer." }))),
    h("div", { class: "settings-grid" },
      section("user", "Candidate details", "Shown in the exam header, as on test day.",
        h("div", { class: "settings-fields" }, h("label", { class: "field" }, "Name", name), h("label", { class: "field" }, "Candidate number", number))),
      section("target", "Target band", "The overall band you're aiming for. The dashboard measures your scores against it.",
        radioGroup("Target band", BANDS.map(band => [String(band), band.toFixed(1)]), target, value => save({ targetBand: Number(value) }), "band-grid")),
      section("dashboard", "Appearance", "Auto follows your system setting. The exam screens always use their own colours.",
        themeChoice())),
    section("settings", "Exam display", "You can also change these during a test from the Options menu.",
      h("div", { class: "settings-options" },
        option("Text size", "Questions, answers and page images",
          radioGroup("Text size", [["standard", "Standard"], ["large", "Large"], ["xlarge", "Extra large"]], settings.examTextSize ?? "standard", value => save({ examTextSize: value }), "chips chips-fill")),
        option("Colours", "High-contrast schemes invert the book pages too",
          radioGroup("Colours", [["standard", "Black on white"], ["dark", "White on black"], ["yellow", "Yellow on black"]], settings.examContrast ?? "standard", value => save({ examContrast: value }), "chips chips-fill")),
        option("Listening check time", "Full mocks always give you 2 minutes. Choose extra time for individual practice.",
          radioGroup("Check time", [["2", "2 minutes"], ["10", "10 minutes"]], String(settings.listeningCheckMinutes ?? 2), value => save({ listeningCheckMinutes: Number(value) }), "chips chips-fill")))),
    MODE === "folder" ? librarySection() : null);
}
