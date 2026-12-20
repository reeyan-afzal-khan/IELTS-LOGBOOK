// Optional library picker for static copies distributed without the full library.
import { h, icon } from "../util.js";
import { canAddFolder, canPickFolder, connectFolder, librarySource, loadIndex, rememberedFolder, siteHasTests } from "../api.js";

/** A bookmark to the old folder picker can now open the published library directly. */
function siteLibrary(index) {
  return h("section", { class: "card connect" },
    h("h1", { text: "Your IELTS library" }),
    h("p", { text: "Open a test for its transcript, answer keys and practice questions." }),
    h("div", { class: "btn-row" },
      h("a", { class: "btn btn-primary", href: "#/practice", text: "Practice tests" }),
      index.samples?.writing ? h("a", { class: "btn btn-secondary", href: "#/study", text: "Writing samples" }) : null));
}

/** The "open your library" screen. Calls onConnected once a library folder is open. */
export async function renderConnect(onConnected) {
  const index = await loadIndex().catch(() => null);
  if (index && librarySource() === "site" && !canAddFolder()) return siteLibrary(index);
  const [remembered, hasTests] = await Promise.all([rememberedFolder(), siteHasTests()]);
  const status = h("p", { class: "connect-status", role: "status" });
  const input = h("input", { type: "file", webkitdirectory: true, multiple: true, hidden: true, "aria-label": "Your library folder" });
  const choose = h("button", { class: remembered ? "btn btn-secondary" : "btn btn-primary", type: "button" }, icon("practice"), "Choose your library folder");
  const again = remembered
    ? h("button", { class: "btn btn-primary", type: "button" }, icon("replay"), `Open “${remembered.name}” again`)
    : null;
  const buttons = [again, choose].filter(Boolean);

  const open = async source => {
    buttons.forEach(button => { button.disabled = true; });
    status.textContent = "Opening your library…";
    try {
      const name = await connectFolder(source);
      status.textContent = `Opened “${name}”.`;
      onConnected();
    } catch (error) {
      status.textContent = error.message;
      buttons.forEach(button => { button.disabled = false; });
    }
  };

  choose.addEventListener("click", async () => {
    if (!canPickFolder()) {
      input.click();
      return;
    }
    try {
      await open({ handle: await window.showDirectoryPicker({ id: "ielts-library", mode: "read" }) });
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = error.message;
    }
  });
  input.addEventListener("change", () => {
    if (input.files.length) open({ files: input.files });
  });
  again?.addEventListener("click", async () => {
    try {
      if (await remembered.requestPermission({ mode: "read" }) === "granted") await open({ handle: remembered });
    } catch (error) {
      status.textContent = error.message;
    }
  });

  return h("section", { class: "card connect" },
    h("p", { class: "eyebrow", text: "Your library" }),
    h("h1", { text: "Open your IELTS library" }),
    h("p", { text: hasTests
      ? "You can add Writing samples and more practice tests from a library on this computer."
      : "This site holds only the app. The tests open from your own copy of the library on this computer." }),
    h("p", { text: "Choose its data/library folder, or the IELTS-LOGBOOK folder that contains it. Your browser reads it here; nothing is uploaded." }),
    h("div", { class: "btn-row" }, buttons, input,
      hasTests ? h("a", { class: "btn btn-quiet", href: "#/practice", text: "Browse available tests" }) : null),
    status,
    h("p", { class: "tile-note", text: canPickFolder()
      ? "Edge and Chrome remember the folder. When they next ask to let the site view it, choose “Allow on every visit” and it opens by itself from then on. Your progress is kept in this browser."
      : "This browser can't remember folders, so you'll choose it on each visit (Edge and Chrome remember it). Your progress is kept in this browser." }));
}
