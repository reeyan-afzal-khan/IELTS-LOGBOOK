// Folder mode (a static copy of the app, such as the GitHub Pages site): choose the library folder on
// this computer. The site holds only the app; the tests are read from your own copy of data/library,
// in this browser, and never uploaded.
import { h, icon } from "../util.js";
import { canPickFolder, connectFolder, rememberedFolder } from "../api.js";

/** The "open your library" screen. Calls onConnected once a library folder is open. */
export async function renderConnect(onConnected) {
  const remembered = await rememberedFolder();
  const status = h("p", { class: "connect-status", role: "status" });
  const input = h("input", { type: "file", webkitdirectory: true, multiple: true, hidden: true, "aria-label": "Your library folder" });
  const choose = h("button", { class: remembered ? "btn btn-secondary" : "btn btn-primary", type: "button" }, icon("practice"), "Choose your library folder");
  const again = remembered
    ? h("button", { class: "btn btn-primary", type: "button" }, icon("replay"), `Open “${remembered.name}” again`)
    : null;
  const buttons = [again, choose].filter(Boolean);

  const open = async source => {
    buttons.forEach(button => { button.disabled = true; });
    status.textContent = "Reading your library…";
    try {
      const name = await connectFolder(source, (done, total) => {
        status.textContent = `Reading your library: ${done.toLocaleString()} of ${total.toLocaleString()} files…`;
      });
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
    h("p", { text: "This site holds only the app. The tests come from your own copy of the library on this computer: choose its data/library folder, or the IELTS-LOGBOOK folder that contains it. Your browser reads it here; nothing is uploaded." }),
    h("div", { class: "btn-row" }, buttons, input),
    status,
    h("p", { class: "tile-note", text: canPickFolder()
      ? "Edge and Chrome remember the folder, so next time it opens with one click. Your progress is kept in this browser."
      : "This browser can't remember folders, so you'll choose it on each visit (Edge and Chrome remember it). Your progress is kept in this browser." }));
}
