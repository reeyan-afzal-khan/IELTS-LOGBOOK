// Shared library and filter controls. The native modal provides focus containment,
// Escape and focus restoration. The choices use the app's colours on every platform.
// They open beside their control and leave the page as it is: not dimmed, not moved, its
// scroll bar in place. On phones the same choices rise from the bottom edge.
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
    dialog.append(heading);
    if (list.childElementCount) dialog.append(list);
    if (grid.childElementCount) dialog.append(h("h3", { text: tests ? "Test number" : "Cambridge IELTS" }), grid);
    const outside = ({ target, clientX: x, clientY: y }) => {
      const rect = dialog.getBoundingClientRect();
      return !dialog.contains(target) || (target === dialog && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom));
    };
    dialog.addEventListener("click", event => {
      if (!dialog.open || !outside(event)) return;
      close();
      // One click is enough to go from this control to the next.
      const next = document.elementsFromPoint(event.clientX, event.clientY).map(el => el.closest(".picker")).find(Boolean);
      if (!next || next === trigger) return;
      next.focus();
      next.click();
    });
    // The page holds still under open choices. Hiding its scroll bar instead would shift everything sideways.
    const hold = event => {
      const zooming = event.ctrlKey || event.touches?.length > 1;
      if (!zooming && (outside(event.touches?.[0] ?? event) || dialog.scrollHeight <= dialog.clientHeight)) event.preventDefault();
    };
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
    let offset;
    function position() {
      dialog.removeAttribute("style");
      dialog.classList.remove("opens-up");
      offset = null;
      if (window.innerWidth <= 600) return;
      const html = document.documentElement, rect = trigger.getBoundingClientRect();
      const below = html.clientHeight - rect.bottom - 20, above = rect.top - 20;
      if (Math.max(above, below) < 140) return;
      const flip = below < dialog.offsetHeight && above > below;
      // Line up with the control's left edge, or with its right edge where the page's column ends.
      const column = (trigger.closest(".page > *") ?? html).getBoundingClientRect();
      const right = rect.left + dialog.offsetWidth > column.right;
      dialog.classList.toggle("opens-up", flip);
      Object.assign(dialog.style, { margin: "0", minWidth: `${rect.width}px`, maxHeight: `${flip ? above : below}px`,
        transformOrigin: `${right ? "right" : "left"} ${flip ? "bottom" : "top"}` });
      const left = Math.max(column.left, Math.min(right ? rect.right - dialog.offsetWidth : rect.left, column.right - dialog.offsetWidth));
      offset = { x: left - rect.left, y: flip ? -dialog.offsetHeight - 8 : rect.height + 8 };
      follow();
    }
    // Should the page still scroll, for example by its scroll bar, the choices stay with their control.
    function follow() {
      if (!offset) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return close();
      dialog.style.left = `${rect.left + offset.x}px`;
      dialog.style.top = `${rect.top + offset.y}px`;
    }
    const opened = new AbortController();
    const watch = (type, run, options) => window.addEventListener(type, run, { ...options, signal: opened.signal });
    dialog.addEventListener("close", () => {
      trigger.setAttribute("aria-expanded", "false");
      opened.abort();
      dialog.inert = true;
      // Leave after the closing fade, or at once where there is none.
      Promise.allSettled(dialog.getAnimations().map(fade => fade.finished)).then(() => dialog.remove());
    });
    trigger.setAttribute("aria-expanded", "true");
    // Never two at once: one that is still fading out makes way.
    document.querySelector(".choices")?.remove();
    document.body.append(dialog);
    dialog.showModal();
    position();
    dialog.querySelector("[autofocus]")?.scrollIntoView({ block: "nearest" });
    watch("resize", position);
    watch("scroll", follow, { passive: true });
    watch("hashchange", close);
    // Browsers let only the window hold back scrolling beside the choices.
    watch("wheel", hold, { passive: false });
    watch("touchmove", hold, { passive: false });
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
