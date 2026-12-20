// Shared library and filter controls. The native modal provides focus containment,
// Escape and focus restoration. The choices use the app's colours on every platform.
import { h, icon } from "./util.js";

export function picker(label, options, current, onPick, { books = false, started = new Set() } = {}) {
  const caption = h("span");
  const trigger = h("button", { type: "button", class: "picker", "aria-haspopup": "dialog",
    "aria-expanded": "false", dataset: { picker: label } }, books ? icon("practice") : null, caption, icon("right"));

  trigger.setChoice = (value, choices = options) => {
    options = choices;
    const [id, name, short] = options.find(([key]) => key === value) ?? options[0];
    trigger.value = id;
    caption.textContent = short ?? name;
    trigger.setAttribute("aria-label", `${label}, ${name}`);
  };
  trigger.setChoice(current);

  trigger.addEventListener("click", () => {
    const tests = label === "Test" && options.length > 9;
    const title = books ? "Choose a book" : tests ? "Choose a test" : label;
    const dialog = h("dialog", { class: books || tests ? "choices book-choices" : "choices list-choices", "aria-label": title });
    const close = () => dialog.close();
    const heading = h("header", {}, h("h2", { text: title }),
      h("button", { type: "button", "aria-label": "Close", onclick: close }, icon("x")));
    const list = h("div", { class: "choice-list" });
    const grid = h("div", { class: "choice-grid" });
    for (const [id, name] of options) {
      const numbered = (books && /^\d+$/.test(id)) || (tests && /^test-\d+$/.test(id));
      const selected = id === trigger.value;
      const button = h("button", {
        type: "button", class: started.has(id) ? "has-progress" : undefined, value: id,
        "aria-label": started.has(id) ? name + ", started" : name, "aria-pressed": String(selected), autofocus: selected,
        onclick: () => {
          close();
          trigger.setChoice(id);
          onPick(id);
        },
      }, numbered ? Number(id.replace("test-", "")) : [books ? icon(id === "all" ? "practice" : "study") : null, name, selected ? icon("check") : null]);
      (numbered ? grid : list).append(button);
    }
    dialog.append(heading, list);
    if (grid.childElementCount) dialog.append(h("h3", { text: tests ? "Test number" : "Cambridge IELTS" }), grid);
    dialog.addEventListener("click", event => {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    });
    dialog.addEventListener("keydown", event => {
      const buttons = [...dialog.querySelectorAll("button[value]")];
      const i = buttons.indexOf(document.activeElement);
      const stride = grid.contains(document.activeElement) ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
      const next = { Home: 0, End: buttons.length - 1, ArrowLeft: i - 1, ArrowRight: i + 1,
        ArrowUp: i - stride, ArrowDown: i + stride }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      buttons[Math.max(0, Math.min(next, buttons.length - 1))].focus();
    });
    // Short lists open next to their filter. On phones the same options form a bottom sheet.
    function position() {
      if (books || tests) return;
      dialog.removeAttribute("style");
      if (window.innerWidth <= 600) return;
      const rect = trigger.getBoundingClientRect();
      const below = innerHeight - rect.bottom - 20;
      const above = rect.top - 20;
      const flip = below < dialog.offsetHeight && above > below;
      if (Math.max(above, below) < 140) return;
      dialog.style.maxHeight = `${flip ? above : below}px`;
      dialog.style.margin = "0";
      dialog.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - dialog.offsetWidth - 12))}px`;
      dialog.style.top = `${flip ? rect.top - dialog.offsetHeight - 8 : rect.bottom + 8}px`;
    }
    dialog.addEventListener("close", () => {
      trigger.setAttribute("aria-expanded", "false");
      window.removeEventListener("resize", position);
      window.removeEventListener("hashchange", close);
      dialog.remove();
    });
    trigger.setAttribute("aria-expanded", "true");
    document.body.append(dialog);
    dialog.showModal();
    position();
    dialog.querySelector("[autofocus]")?.scrollIntoView({ block: "nearest" });
    window.addEventListener("resize", position);
    window.addEventListener("hashchange", close);
  });
  return trigger;
}

export function bookPicker(books, current, onPick, { filter = false, started } = {}) {
  const options = books.map(book => {
    const short = book.id === "originals" ? "Originals" : `Book ${Number(book.id)}`;
    return [book.id, book.title, filter ? short : book.title];
  });
  if (filter) options.unshift(["all", "All books"]);
  return picker("Book", options, current, onPick, { books: true, started });
}
