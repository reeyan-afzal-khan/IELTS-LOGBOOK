// Small DOM and formatting helpers shared by every view.

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "style" && typeof value === "object") {
      // Custom properties ("--skill") need setProperty; plain assignment ignores them.
      for (const [name, rule] of Object.entries(value)) {
        if (name.startsWith("--")) node.style.setProperty(name, rule);
        else node.style[name] = rule;
      }
    }
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, value);
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child) node.append(child);
  return node;
}

// Long lists hold hundreds of icons, and copying one is quicker than making it.
const icons = new Map();
export function icon(name, label) {
  if (label) return svg("svg", { class: "icon", role: "img", "aria-label": label }, svg("use", { href: `#i-${name}` }));
  if (!icons.has(name)) icons.set(name, svg("svg", { class: "icon", "aria-hidden": "true" }, svg("use", { href: `#i-${name}` })));
  return icons.get(name).cloneNode(true);
}

/**
 * The skills' icons as pictures in the theme's colours, for the rows of a long list (--pic-<skill> in the
 * style sheets). A copy of the drawing in every row takes the browser about twice as long.
 */
export function drawSkillPictures() {
  const probes = SKILLS.map(skill => document.body.appendChild(h("i", { style: { color: `color-mix(in srgb, var(--series-${skill}) 90%, var(--ink))` } })));
  const colours = probes.map(probe => getComputedStyle(probe).color);
  probes.forEach(probe => probe.remove());
  SKILLS.forEach((skill, i) => document.documentElement.style.setProperty(`--pic-${skill}`, `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colours[i]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${document.getElementById(`i-${skill}`).innerHTML}</svg>`)}")`));
}

/** The top of a page: its title with a note on the same line, then what you can do there. */
export function pageHead(title, note, ...controls) {
  return h("header", { class: "page-head" },
    h("div", { class: "page-title" }, h("h1", { text: title }), note ? h("p", { text: note }) : null), ...controls);
}

/** A section of a page: its heading, an optional note and control, and its content. */
export function section(title, note, control, ...body) {
  return h("section", { class: "section" },
    h("div", { class: "section-head" }, h("div", {}, h("h2", { text: title }), note ? h("p", { text: note }) : null), control), ...body);
}

/** Sections share the width of a row. One on its own takes all of it. */
export function sectionRow(sections, shape = "") {
  return h("div", { class: `section-row ${shape}`.trim() }, sections);
}

/** A part of a page that opens on request. */
export function fold(title, note, badge, ...body) {
  return h("details", { class: "fold" },
    h("summary", {}, h("span", {}, h("b", { text: title }), note ? h("small", { text: note }) : null), badge, icon("right")),
    h("div", { class: "fold-body" }, ...body));
}

/** A page, or part of one, with nothing to show yet: what that means and what to do about it. */
export function blank(symbol, heading, text, ...body) {
  return h("section", { class: "blank" }, icon(symbol), heading, text ? h("p", { text }) : null, ...body);
}

/** One choice from a few: arrow keys move between them, and only the chosen one, or else the first, is a tab stop. */
export function radioGroup(name, options, current, onChange, className = "chips") {
  const group = h("div", { class: className, role: "radiogroup", "aria-label": name });
  const mark = value => {
    const buttons = [...group.children], chosen = buttons.find(item => item.value === value);
    for (const item of buttons) {
      item.tabIndex = item === (chosen ?? buttons[0]) ? 0 : -1;
      item.setAttribute("aria-checked", String(item === chosen));
    }
  };
  for (const [value, label, symbol] of options) {
    group.append(h("button", { type: "button", role: "radio", value, onclick: () => { mark(value); onChange(value); } },
      symbol ? icon(symbol) : null, label));
  }
  group.addEventListener("keydown", event => {
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const buttons = [...group.children];
    const next = buttons[(buttons.indexOf(event.target) + move + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
  mark(current);
  group.mark = mark;
  return group;
}

export const SKILLS = ["listening", "reading", "writing", "speaking"];
export const SKILL_NAMES = { listening: "Listening", reading: "Reading", writing: "Writing", speaking: "Speaking" };
export const TRACK_NAMES = { academic: "Academic", general: "General Training", shared: "Academic & General Training" };

export function bandText(band) {
  return typeof band === "number" && Number.isFinite(band) ? band.toFixed(1) : "–";
}

export function percent(value) {
  return Number.isFinite(value) ? `${Math.round(value * 100)}%` : "–";
}

export function minutes(seconds) {
  if (!Number.isFinite(seconds)) return "–";
  const total = Math.round(seconds / 60);
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  return `${hours} h ${String(total % 60).padStart(2, "0")} min`;
}

export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function formatDate(value, short = false) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "–" : (short ? shortDate : dateFormat).format(date);
}

export function formatTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date);
}

export function localDay(value) {
  const date = value instanceof Date ? value : new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function words(text) {
  const matches = String(text ?? "").trim().match(/[A-Za-z0-9À-ɏ]+(?:['’-][A-Za-z0-9À-ɏ]+)*/g);
  return matches ? matches.length : 0;
}

export function readJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function toast(message, kind = "info", duration = 4500) {
  let region = document.querySelector("#toasts");
  if (!region) {
    region = h("div", { id: "toasts", class: "toasts", role: "status", "aria-live": "polite" });
    document.body.append(region);
  }
  const item = h("div", { class: `toast toast-${kind}` }, message);
  region.append(item);
  setTimeout(() => item.remove(), duration);
}

export function confirmDialog({ title, body, confirm = "Confirm", cancel = "Cancel", danger = false }) {
  return new Promise(resolve => {
    const dialog = h("dialog", { class: "dialog", "aria-labelledby": "confirm-title" },
      h("form", { method: "dialog" },
        h("h2", { id: "confirm-title", text: title }),
        typeof body === "string" ? h("p", { text: body }) : body,
        h("div", { class: "dialog-actions" },
          h("button", { class: "btn btn-secondary", value: "cancel", type: "submit", text: cancel }),
          h("button", { class: danger ? "btn btn-danger" : "btn btn-primary", value: "ok", type: "submit", text: confirm }))));
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "ok");
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function download(filename, content, type = "application/json") {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
