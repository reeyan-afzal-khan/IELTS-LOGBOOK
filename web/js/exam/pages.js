// Page images from the books, cropped to their content, with optional highlighting.
import { h } from "../util.js";
import { libraryUrl } from "../api.js";

/** A cropped page image. `page` comes from the library: { n, src, w, h, crop: [x0, y0, x1, y1] }. */
export function paper(page, { label, eager = false } = {}) {
  const [x0, y0, x1, y1] = page.crop ?? [0, 0, 1, 1];
  const width = Math.max(0.05, x1 - x0);
  const height = Math.max(0.05, y1 - y0);
  const wrap = h("div", {
    class: "paper",
    style: { aspectRatio: `${(width * page.w).toFixed(1)} / ${(height * page.h).toFixed(1)}` },
    dataset: { page: page.n },
  });
  wrap.append(h("img", {
    src: libraryUrl(page.src),
    alt: label ?? `Book page ${page.n}`,
    loading: eager ? "eager" : "lazy",
    decoding: "async",
    draggable: "false",
    style: {
      width: `${(100 / width).toFixed(3)}%`,
      height: `${(100 / height).toFixed(3)}%`,
      left: `${((-x0 / width) * 100).toFixed(3)}%`,
      top: `${((-y0 / height) * 100).toFixed(3)}%`,
    },
  }));
  return wrap;
}

/**
 * Let the user drag rectangles over a page to highlight it, like marking a paper.
 * `store` is an array of [x, y, w, h] fractions that is updated in place.
 * Highlighting only reacts while `isActive()` returns true; clicking a highlight removes it.
 */
export function highlightable(wrap, store, { isActive, onChange }) {
  const draw = () => {
    wrap.querySelectorAll(".hl").forEach(node => node.remove());
    store.forEach((rect, index) => {
      const mark = h("div", {
        class: "hl",
        title: "Click to remove this highlight",
        style: { left: `${rect[0] * 100}%`, top: `${rect[1] * 100}%`, width: `${rect[2] * 100}%`, height: `${rect[3] * 100}%` },
      });
      mark.addEventListener("click", event => {
        if (!isActive()) return;
        event.stopPropagation();
        store.splice(index, 1);
        draw();
        onChange?.();
      });
      wrap.append(mark);
    });
  };

  let start = null;
  let draft = null;
  const point = event => {
    const box = wrap.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))];
  };
  wrap.addEventListener("pointerdown", event => {
    if (!isActive() || event.button !== 0 || event.target.classList.contains("hl")) return;
    event.preventDefault();
    wrap.setPointerCapture(event.pointerId);
    start = point(event);
    draft = h("div", { class: "hl-draft" });
    wrap.append(draft);
  });
  wrap.addEventListener("pointermove", event => {
    if (!start || !draft) return;
    const [x, y] = point(event);
    Object.assign(draft.style, {
      left: `${Math.min(x, start[0]) * 100}%`, top: `${Math.min(y, start[1]) * 100}%`,
      width: `${Math.abs(x - start[0]) * 100}%`, height: `${Math.abs(y - start[1]) * 100}%`,
    });
  });
  const finish = event => {
    if (!start) return;
    const [x, y] = point(event);
    const rect = [Math.min(x, start[0]), Math.min(y, start[1]), Math.abs(x - start[0]), Math.abs(y - start[1])];
    draft?.remove();
    start = draft = null;
    if (rect[2] > 0.01 && rect[3] > 0.004) {
      store.push(rect.map(value => Math.round(value * 10000) / 10000));
      draw();
      onChange?.();
    }
  };
  wrap.addEventListener("pointerup", finish);
  wrap.addEventListener("pointercancel", () => {
    draft?.remove();
    start = draft = null;
  });
  draw();
}

/** A stack of pages with page numbers, used in the exam panes and the review screens. */
export function pageStack(pages, { highlights, isHighlighting, onChange, label = "Page" } = {}) {
  const stack = h("div", { class: "x-pages" });
  for (const page of pages ?? []) {
    const wrap = paper(page, { label: `${label}, book page ${page.n}` });
    const holder = h("div", { class: "x-page-wrap", id: `page-${page.n}` }, h("span", { class: "x-page-num", text: `p. ${page.n}` }), wrap);
    if (highlights) {
      highlights[page.n] ??= [];
      highlightable(wrap, highlights[page.n], { isActive: isHighlighting, onChange });
    }
    stack.append(holder);
  }
  return stack;
}
