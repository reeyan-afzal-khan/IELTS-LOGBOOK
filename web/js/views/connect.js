// Folder mode (a static copy of the app, such as the GitHub Pages site): choose the library folder on
// this computer. The site comes with the Logbook Originals at most; everything else is read from your
// own copy of data/library, in this browser, and never uploaded.
import { h, icon } from "../util.js";
import { canAddFolder, canPickFolder, connectFolder, librarySource, loadIndex, rememberedFolder, siteHasTests } from "../api.js";

/** On a phone or tablet: what the site holds, instead of asking for a folder that is on a computer. */
function siteTests(index) {
  return h("section", { class: "card connect" },
    h("p", { class: "eyebrow", text: "Study material" }),
    h("h1", { text: "Logbook Originals" }),
    h("p", { text: "This site comes with the Logbook Originals mock tests. Open one for its transcript, answer keys and model Writing answers." }),
    h("div", { class: "btn-row" }, index.books.flatMap(book => book.tests.map(test =>
      h("a", { class: "btn btn-primary", href: `#/test/${book.id}/${test.id}`, text: `Open ${test.title}` })))),
    h("p", { class: "tile-note", text: "The Cambridge tests and the Writing samples aren't published here." }));
}

/** The "open your library" screen. Calls onConnected once a library folder is open. */
export async function renderConnect(onConnected) {
  const index = await loadIndex().catch(() => null);
  if (index && librarySource() === "site" && !canAddFolder()) return siteTests(index);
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
      ? "This site comes with the Logbook Originals mock tests. The Cambridge tests and the Writing samples aren't published here: they open from your own copy of the library on this computer."
      : "This site holds only the app. The tests open from your own copy of the library on this computer." }),
    h("p", { text: "Choose its data/library folder, or the IELTS-LOGBOOK folder that contains it. Your browser reads it here; nothing is uploaded." }),
    h("div", { class: "btn-row" }, buttons, input,
      hasTests ? h("a", { class: "btn btn-quiet", href: "#/practice", text: "Practise with the Originals" }) : null),
    status,
    h("p", { class: "tile-note", text: canPickFolder()
      ? "Edge and Chrome remember the folder. When they next ask to let the site view it, choose “Allow on every visit” and it opens by itself from then on. Your progress is kept in this browser."
      : "This browser can't remember folders, so you'll choose it on each visit (Edge and Chrome remember it). Your progress is kept in this browser." }));
}
