// Dashboard and review charts share colour roles with the skill cards in app.css.
// Detailed plots offer keyboard navigation and a table view.
import { h, svg, formatDate, bandText, SKILL_NAMES } from "./util.js";

const SERIES_COLOUR = skill => `var(--series-${skill})`;

/** One floating tooltip per chart. rows: [{ colour, value, label }] with the value leading. */
function tooltip(root, plot = root) {
  const tip = h("div", { class: "chart-tooltip", hidden: true, role: "status" });
  Object.assign(tip.style, { transform: "none", width: "max-content", maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" });
  root.append(tip);
  return {
    show(title, rows, xPercent, yPercent) {
      tip.replaceChildren(h("b", { text: title }), ...rows.map(row => h("div", { class: "row" },
        row.colour ? h("i", { style: { background: row.colour } }) : null, h("strong", { text: row.value }), row.label ? ` ${row.label}` : "")));
      tip.hidden = false;
      // The plot can have a wrapped legend above it and an expanded table below.
      // Position from the actual plot and keep the tooltip within its card.
      const outer = root.getBoundingClientRect();
      const box = plot.getBoundingClientRect();
      const x = box.left - outer.left + box.width * xPercent / 100;
      const y = box.top - outer.top + box.height * yPercent / 100;
      const above = y - tip.offsetHeight - 12;
      const top = above + outer.top >= 0 ? above : y + 12;
      tip.style.left = `${Math.max(0, Math.min(x - tip.offsetWidth / 2, outer.width - tip.offsetWidth))}px`;
      tip.style.top = `${Math.min(top, window.innerHeight - outer.top - tip.offsetHeight - 8)}px`;
    },
    hide() { tip.hidden = true; },
  };
}

export function tableView(headings, rows) {
  return h("details", { class: "table-toggle" }, h("summary", { text: "Show as a table" }),
    h("div", { class: "table-wrap" }, h("table", { class: "data" },
      h("thead", {}, h("tr", {}, headings.map(text => h("th", { text })))),
      h("tbody", {}, rows.map(row => h("tr", {}, row.map(cell => h("td", { text: String(cell) }))))))));
}

function legend(items, box = false) {
  return h("div", { class: "chart-legend" }, items.map(([colour, label]) => h("span", {}, h("i", { class: box ? "box" : undefined, style: { background: colour } }), label)));
}

// Draw in CSS pixels, including after the dashboard grid changes columns. Keep the
// interactive element outside the drawing layer so resizing preserves keyboard focus.
function responsivePlot(node, initialWidth, draw) {
  let width = initialWidth;
  draw(width);
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(([entry]) => {
    if (!node.isConnected) return observer.disconnect();
    const next = node.clientWidth || Math.round(entry.contentRect.width);
    if (next && next !== width) {
      width = next;
      draw(width);
    }
  });
  observer.observe(node);
}

const validBand = value => Number.isFinite(value) && value >= 0 && value <= 9;

/** Place the most recent band labels within the plot, even if all four scores are tied. */
function endLabels(plot, labels, right, top, bottom) {
  labels.sort((a, b) => a.y - b.y);
  let next = top;
  for (const label of labels) {
    label.y = Math.max(next, label.y);
    next = label.y + 19;
  }
  next = bottom;
  for (const label of labels.reverse()) {
    const y = Math.min(label.y, next);
    next = y - 19;
    plot.append(svg("rect", { x: right + 12, y: y - 1.5, width: 11, height: 3, rx: 1.5, fill: SERIES_COLOUR(label.skill) }),
      svg("text", { x: right + 29, y: y + 4, "font-size": 12, fill: "var(--ink)", text: `${SKILL_NAMES[label.skill]} ${bandText(label.band)}` }));
  }
}

/** Band over time. One point per attempt, with the exact scores also available as a table. */
export function bandTrend(series, { target, width = 760 } = {}) {
  const root = h("div", { class: "chart" });
  const points = Object.entries(series).flatMap(([skill, list]) => list.map(({ date, band }) => {
    // Parse date-only journal entries in local time to avoid shifting them to the preceding day.
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(date);
    const time = new Date(dateOnly ? `${date}T00:00:00` : date ?? NaN).getTime();
    return { skill, time, band, dateOnly };
  })).filter(p => validBand(p.band) && Number.isFinite(p.time)).sort((a, b) => a.time - b.time);
  if (!points.length) {
    root.append(h("p", { class: "chart-empty", text: "Complete a scored attempt to see your band over time." }));
    return root;
  }

  const byTime = new Map();
  const lines = new Map();
  for (const point of points) {
    if (!byTime.has(point.time)) byTime.set(point.time, []);
    byTime.get(point.time).push(point);
    if (!lines.has(point.skill)) lines.set(point.skill, []);
    lines.get(point.skill).push(point);
  }
  const skills = Object.keys(series).filter(skill => lines.has(skill));
  const times = [...byTime.keys()];
  const start = times[0], end = times.at(-1);
  const sameDay = formatDate(start) === formatDate(end);
  const sameYear = new Date(start).getFullYear() === new Date(end).getFullYear();
  const withTime = start !== end && sameDay && !points.some(point => point.dateOnly);
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", second: end - start < 60_000 ? "2-digit" : undefined,
  });
  const stamp = time => byTime.get(time).every(p => p.dateOnly) ? formatDate(time) : `${formatDate(time)} · ${clock.format(time)}`;
  const bands = points.map(p => p.band);
  if (validBand(target)) bands.push(target);
  const low = Math.max(0, Math.floor(Math.min(...bands) - 0.25));
  const high = Math.min(9, Math.ceil(Math.max(...bands) + 0.25));
  const chart = svg("svg", { role: "group", "aria-label": "Band over time by skill" });
  const plot = svg("g", { "aria-hidden": "true" });
  const cross = svg("line", { stroke: "var(--chart-axis)", "stroke-dasharray": "3 3", visibility: "hidden" });
  const hit = svg("rect", { fill: "transparent", tabindex: "0", role: "slider", "aria-label": "Explore scores by date",
    "aria-valuemin": 1, "aria-valuemax": times.length, "aria-valuenow": times.length });
  chart.append(plot, cross, hit);
  const key = legend(skills.map(skill => [SERIES_COLOUR(skill), SKILL_NAMES[skill]]));
  if (validBand(target)) key.append(h("span", {}, h("i", { style: { borderTop: "2px dashed var(--accent)" } }), `Target ${bandText(target)}`));
  if (withTime) key.append(h("span", { text: formatDate(start) }));
  root.append(key, chart);
  const tip = tooltip(root, chart);
  const hide = () => { tip.hide(); cross.setAttribute("visibility", "hidden"); };
  let index = times.length - 1;
  let x, y, height;

  responsivePlot(chart, width, size => {
    hide();
    width = size;
    height = Math.round(Math.max(205, Math.min(285, width * 0.4)));
    chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const compact = width < 510;
    const left = 32, right = width - (compact ? 10 : 124), top = 12, bottom = height - 30;
    const span = right - left;
    x = time => left + span * (start === end ? 0.5 : (time - start) / (end - start));
    y = band => bottom - (band - low) / (high - low) * (bottom - top);
    plot.replaceChildren();
    const step = high - low <= 3 ? 0.5 : high - low <= 6 ? 1 : 2;
    for (let band = low; ; band = Math.min(high, band + step)) {
      plot.append(svg("line", { x1: left, x2: right, y1: y(band), y2: y(band), stroke: band === low ? "var(--chart-axis)" : "var(--chart-grid)" }),
        svg("text", { x: left - 8, y: y(band) + 4, "text-anchor": "end", "font-size": 12, fill: "var(--muted)", text: bandText(band) }));
      if (band === high) break;
    }
    // Only label observed dates. Reserve room for the last one before adding intermediate ticks.
    const labels = new Set();
    const gap = withTime ? 90 : sameYear ? 85 : 135;
    let previous = -Infinity;
    for (const time of times) {
      const text = withTime ? clock.format(time) : formatDate(time, sameYear && start !== end);
      if (labels.has(text) || (time !== end && time !== start && (x(time) - previous < gap || right - x(time) < gap))) continue;
      const anchor = start === end ? "middle" : time === start ? "start" : time === end ? "end" : "middle";
      plot.append(svg("text", { x: x(time), y: height - 6, "text-anchor": anchor, "font-size": 12, fill: "var(--muted)", text }));
      labels.add(text);
      previous = x(time);
    }
    if (validBand(target)) plot.append(svg("line", { x1: left, x2: right, y1: y(target), y2: y(target),
      stroke: "var(--accent)", "stroke-dasharray": "5 5", "stroke-width": 1.5, opacity: 0.7 }));
    const latest = [];
    for (const skill of skills) {
      const list = lines.get(skill);
      const colour = SERIES_COLOUR(skill);
      if (list[0].time !== list.at(-1).time) {
        const coords = list.map(p => `${x(p.time)},${y(p.band)}`).join(" ");
        if (skills.length === 1) plot.append(svg("polygon", { points: `${left},${bottom} ${coords} ${right},${bottom}`, fill: colour, opacity: 0.06 }));
        plot.append(svg("polyline", { points: coords, fill: "none", stroke: colour, "stroke-width": 2.25, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      }
      latest.push({ skill, y: y(list.at(-1).band), band: list.at(-1).band });
    }
    // Draw points last. Split coincident markers between skills rather than hiding
    // all but the last score when several skills were logged together.
    for (const point of points) {
      const { skill, time, band } = point;
      const shared = byTime.get(time).filter(p => p.band === band);
      const marker = shared.length === 1
        ? { r: point === lines.get(skill).at(-1) ? 5 : 3.5, fill: SERIES_COLOUR(skill), stroke: "var(--chart-ring)", "stroke-width": 1.5 }
        : { r: 3, fill: "none", stroke: SERIES_COLOUR(skill), "stroke-width": 6,
            pathLength: shared.length, "stroke-dasharray": `1 ${shared.length - 1}`, "stroke-dashoffset": -shared.indexOf(point) };
      plot.append(svg("circle", { cx: x(time), cy: y(band), ...marker }));
    }
    if (!compact) endLabels(plot, latest, right, top, bottom);
    cross.setAttribute("y1", top);
    cross.setAttribute("y2", bottom);
    hit.setAttribute("x", left - 6);
    hit.setAttribute("width", span + 12);
    hit.setAttribute("height", height);
  });

  const showAt = at => {
    index = at;
    const time = times[index], group = byTime.get(time);
    const rows = group.map(p => ({ colour: SERIES_COLOUR(p.skill), value: `Band ${bandText(p.band)}`, label: SKILL_NAMES[p.skill] }));
    hit.setAttribute("aria-valuenow", index + 1);
    hit.setAttribute("aria-valuetext", [stamp(time), ...rows.map(r => `${r.label} ${r.value}`)].join(", "));
    cross.setAttribute("x1", x(time));
    cross.setAttribute("x2", x(time));
    cross.setAttribute("visibility", "visible");
    tip.show(stamp(time), rows, x(time) / width * 100, Math.min(...group.map(p => y(p.band))) / height * 100);
  };
  hit.addEventListener("pointermove", event => {
    const box = chart.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * width;
    const nearest = times.reduce((best, time, i) => Math.abs(x(time) - px) < Math.abs(x(times[best]) - px) ? i : best, 0);
    if (index !== nearest || cross.getAttribute("visibility") === "hidden") showAt(nearest);
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("focus", () => showAt(index));
  hit.addEventListener("blur", hide);
  hit.addEventListener("keydown", event => {
    if (event.key === "Escape") return hide();
    const move = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowDown: index - 1, ArrowUp: index + 1, Home: 0, End: times.length - 1 }[event.key];
    if (!Number.isFinite(move)) return;
    event.preventDefault();
    showAt(Math.min(times.length - 1, Math.max(0, move)));
  });
  root.append(tableView(["Date", "Skill", "Band"], points.map(p => [stamp(p.time), SKILL_NAMES[p.skill], bandText(p.band)])));
  return root;
}

export function sparkline(values, skill) {
  const scores = values.filter(validBand);
  const node = svg("svg", { class: "spark", "aria-hidden": "true", viewBox: "0 0 140 34" });
  if (!scores.length) return node;
  const colour = SERIES_COLOUR(skill);
  const min = Math.min(...scores) - 0.25;
  const max = Math.max(...scores) + 0.25;
  responsivePlot(node, 140, width => {
    const height = node.clientHeight || 34;
    node.setAttribute("viewBox", `0 0 ${width} ${height}`);
    node.replaceChildren();
    const x = i => scores.length === 1 ? width / 2 : 5 + i / (scores.length - 1) * (width - 10);
    const y = score => 5 + (max - score) / (max - min) * (height - 10);
    if (scores.length > 1) {
      const coords = scores.map((score, i) => `${x(i)},${y(score)}`).join(" ");
      node.append(svg("polygon", { points: `5,${height} ${coords} ${width - 5},${height}`, fill: colour, opacity: 0.09 }),
        svg("polyline", { points: coords, fill: "none", stroke: colour, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    node.append(svg("circle", { cx: x(scores.length - 1), cy: y(scores.at(-1)), r: 4, fill: colour, stroke: "var(--chart-ring)", "stroke-width": 1.5 }));
  });
  return node;
}

/** A bar list with one tooltip: rows are focusable and announce themselves. */
function barList(className, rows, render) {
  const root = h("div", { class: "chart" });
  const list = h("div", { class: className });
  root.append(list);
  const tip = tooltip(root);
  rows.forEach(row => {
    const node = render(row);
    node.classList.add("mark");
    node.tabIndex = 0;
    const show = () => {
      const box = node.getBoundingClientRect();
      const outer = root.getBoundingClientRect();
      tip.show(row.tipTitle ?? row.label, row.tipRows ?? [], ((box.left + box.width * 0.62 - outer.left) / outer.width) * 100, ((box.top - outer.top) / outer.height) * 100);
    };
    node.addEventListener("pointerenter", show);
    node.addEventListener("focus", show);
    node.addEventListener("pointerleave", () => tip.hide());
    node.addEventListener("blur", () => tip.hide());
    list.append(node);
  });
  return root;
}

/** Ranked accuracy bars, weakest first. rows: [{ label, correct, total }] */
export function accuracyBars(rows, { weakBelow = 0.6, emptyText = "No marked questions yet." } = {}) {
  if (!rows.length) return h("p", { class: "chart-empty", text: emptyText });
  const chart = barList("bars", rows.map(row => {
    const share = row.total ? row.correct / row.total : 0;
    return { ...row, share, tipTitle: row.label, tipRows: [{ colour: "var(--seq-400)", value: `${Math.round(share * 100)}%`, label: `correct, ${row.correct} of ${row.total}` }] };
  }), row => {
    const weak = row.total >= 3 && row.share < weakBelow;
    return h("div", { class: weak ? "bar-row is-weak" : "bar-row", "aria-label": `${row.label}: ${Math.round(row.share * 100)}% correct, ${row.correct} of ${row.total}` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "track" },
        h("span", { class: "fill", style: { width: `${row.share * 100}%` } }),
        h("span", { class: "threshold", style: { left: `${weakBelow * 100}%` }, "aria-hidden": "true" })),
      h("span", { class: "value" }, `${Math.round(row.share * 100)}%`, h("small", {}, h("span", { text: " · " }), `${row.correct}/${row.total}`)));
  });
  return h("div", {}, chart, tableView(["Area", "Correct", "Total", "Accuracy"], rows.map(row => [row.label, row.correct, row.total, `${Math.round((row.correct / (row.total || 1)) * 100)}%`])));
}

/** Ranked counts: rows [{ label, count }] as bars of share of the total. */
export function countBars(rows, { unit = "" } = {}) {
  const total = rows.reduce((sum, row) => sum + row.count, 0) || 1;
  const chart = barList("bars", rows.map(row => ({ ...row, tipTitle: row.label,
    tipRows: [{ colour: "var(--seq-400)", value: String(row.count), label: `${unit} · ${Math.round((row.count / total) * 100)}%` }] })), row =>
    h("div", { class: "bar-row", "aria-label": `${row.label}: ${row.count}` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "track" }, h("span", { class: "fill", style: { width: `${Math.max(2, (row.count / Math.max(...rows.map(item => item.count))) * 100)}%` } })),
      h("span", { class: "value" }, String(row.count), h("small", { text: ` · ${Math.round((row.count / total) * 100)}%` }))));
  return h("div", {}, chart, tableView(["Cause", "Count", "Share"], rows.map(row => [row.label, row.count, `${Math.round((row.count / total) * 100)}%`])));
}

/** Change per row in percentage points, centred on zero. rows: [{ label, before, after, delta, total }] */
export function divergingBars(rows, { before = "Earlier", after = "Recent" } = {}) {
  if (!rows.length) return h("p", { class: "chart-empty", text: "Sit a few more tests: this compares your earlier and recent attempts." });
  const scale = Math.max(10, ...rows.map(row => Math.abs(row.delta)));
  const signed = delta => `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${Math.abs(delta)}`;
  const chart = barList("diverge", rows.map(row => ({ ...row, tipTitle: row.label, tipRows: [
    { colour: row.delta >= 0 ? "var(--div-up)" : "var(--div-down)", value: `${signed(row.delta)} pts`, label: "" },
    { value: `${row.before}% → ${row.after}%`, label: `${before.toLowerCase()} → ${after.toLowerCase()}` }] })), row =>
    h("div", { class: "diverge-row", "aria-label": `${row.label}: ${row.delta ? `${row.delta > 0 ? "up" : "down"} ${Math.abs(row.delta)} points` : "no change"}, ${row.before}% to ${row.after}%` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "axis" }, h("span", { class: row.delta >= 0 ? "up" : "down", style: { width: `${(Math.abs(row.delta) / scale) * 50}%` } })),
      h("span", { class: "value", text: `${row.delta > 0 ? "▲ " : row.delta < 0 ? "▼ " : ""}${signed(row.delta)}` })));
  return h("div", {},
    h("div", { class: "diverge-key" }, h("span", {}, h("i", { style: { background: "var(--div-up)" } }), "Better than before"), h("span", {}, h("i", { style: { background: "var(--div-down)" } }), "Worse than before")),
    chart,
    tableView(["Question type", before, after, "Change (points)"], rows.map(row => [row.label, `${row.before}%`, `${row.after}%`, signed(row.delta)])));
}

const roundedTop = (x, top, width, base, r = 4) => {
  const radius = Math.min(r, width / 2, Math.max(0, base - top));
  return `M${x},${base}V${top + radius}Q${x},${top} ${x + radius},${top}H${x + width - radius}Q${x + width},${top} ${x + width},${top + radius}V${base}Z`;
};

function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

/** Weekly plots share the same labels. Avoid fractional attempts and repeated rounded ticks. */
function columnAxes(chart, buckets, { width, height, pad, top, y, cx, format, share = false }) {
  const axes = svg("g", { fill: "var(--muted)" });
  chart.append(axes);
  responsivePlot(chart, width, size => {
    axes.replaceChildren();
    const font = Math.min(16, 12 * width / size);
    axes.setAttribute("font-size", font);
    const integerScale = !share && Number.isInteger(top);
    // Even, whole steps: 0, 2, 4 … 10, not 0, 3, 5, 8, 10.
    const ticks = integerScale ? [String(top).startsWith("5") ? 5 : 4, 5, 2, 1].find(count => top % count === 0) : 4;
    for (let i = 0; i <= ticks; i += 1) {
      const value = top * i / ticks;
      axes.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), stroke: i ? "var(--chart-grid)" : "var(--chart-axis)" }),
        svg("text", { x: pad.left - 6, y: y(value) + font * 0.35, "text-anchor": "end", text: format(value) }));
    }
    // Label weeks at an even distance, counting back from the latest.
    const step = Math.max(1, Math.ceil(buckets.length * 70 / (size - pad.left)));
    for (let index = buckets.length - 1; index >= 0; index -= step) {
      const x = Math.min(cx(index), width - 2.1 * font);
      axes.append(svg("text", { x, y: height - 7, "text-anchor": "middle", text: buckets[index].label }));
    }
  });
}

/**
 * Columns, one per bucket, with an optional line (same unit, same axis).
 * buckets: [{ label, value, line? }]; format(value) for ticks and tooltips.
 */
export function columns(buckets, { format = String, valueLabel = "Value", lineLabel = null, ariaLabel = "Column chart", width = 760 } = {}) {
  const root = h("div", { class: "chart" });
  if (!buckets.length || buckets.every(bucket => !bucket.value)) {
    root.append(h("p", { class: "chart-empty", text: "Nothing in this range yet." }));
    return root;
  }
  const height = Math.round(width * 0.5);
  const pad = { left: 40, right: 8, top: 12, bottom: 30 };
  const top = niceMax(Math.max(...buckets.map(bucket => Math.max(bucket.value, bucket.line ?? 0))));
  const band = (width - pad.left - pad.right) / buckets.length;
  const barWidth = Math.min(24, band * 0.62);
  const y = value => pad.top + (1 - value / top) * (height - pad.top - pad.bottom);
  const cx = index => pad.left + band * (index + 0.5);
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": ariaLabel });
  columnAxes(chart, buckets, { width, height, pad, top, y, cx, format });
  root.append(lineLabel ? legend([["var(--seq-400)", valueLabel]], true) : h("span"), chart);
  const tip = tooltip(root, chart);
  buckets.forEach((bucket, index) => {
    const x0 = cx(index) - barWidth / 2;
    if (bucket.value > 0) chart.append(svg("path", { d: roundedTop(x0, y(bucket.value), barWidth, y(0)), fill: "var(--seq-400)" }));
    const hit = svg("rect", { x: cx(index) - band / 2, y: pad.top, width: band, height: height - pad.top - pad.bottom, fill: "transparent", class: "mark", tabindex: "0",
      "aria-label": `${bucket.label}: ${format(bucket.value)}` });
    const show = () => tip.show(bucket.label, [{ colour: "var(--seq-400)", value: format(bucket.value), label: valueLabel },
      ...(bucket.line !== undefined && lineLabel ? [{ colour: "currentColor", value: format(Math.round(bucket.line)), label: lineLabel }] : [])],
      (cx(index) / width) * 100, (y(Math.max(bucket.value, bucket.line ?? 0)) / height) * 100);
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", () => tip.hide());
    hit.addEventListener("blur", () => tip.hide());
    chart.append(hit);
  });
  if (lineLabel) {
    const points = buckets.flatMap((bucket, index) => bucket.line === undefined ? [] : [[cx(index), y(bucket.line)]]);
    if (points.length > 1) chart.append(svg("polyline", { points: points.join(" "), fill: "none", stroke: "var(--ink-2)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "pointer-events": "none" }));
    if (points.length === 1) chart.append(svg("circle", { cx: points[0][0], cy: points[0][1], r: 4, fill: "var(--ink-2)", "pointer-events": "none" }));
    root.querySelector(".chart-legend")?.append(h("span", {}, h("i", { style: { background: "var(--ink-2)" } }), lineLabel));
  }
  root.append(tableView(["Period", valueLabel, ...(lineLabel ? [lineLabel] : [])],
    buckets.map(bucket => [bucket.label, format(bucket.value), ...(lineLabel ? [bucket.line === undefined ? "–" : format(Math.round(bucket.line))] : [])])));
  return root;
}

/**
 * Stacked columns by bucket and skill. buckets: [{ label, values: { skill: number } }].
 * mode "share" stacks to 100%; "count" stacks the numbers. 2px surface gaps between segments.
 */
export function stackedColumns(buckets, skills, { mode = "count", unit = "attempts", width = 760 } = {}) {
  const root = h("div", { class: "chart" });
  const totals = buckets.map(bucket => skills.reduce((sum, skill) => sum + (bucket.values[skill] ?? 0), 0));
  if (!totals.some(Boolean)) {
    root.append(h("p", { class: "chart-empty", text: "Nothing in this range yet." }));
    return root;
  }
  const height = Math.round(width * 0.5);
  const pad = { left: 40, right: 8, top: 12, bottom: 30 };
  const top = mode === "share" ? 1 : niceMax(Math.max(...totals));
  const band = (width - pad.left - pad.right) / buckets.length;
  const barWidth = Math.min(24, band * 0.62);
  const y = value => pad.top + (1 - value / top) * (height - pad.top - pad.bottom);
  const cx = index => pad.left + band * (index + 0.5);
  const format = value => (mode === "share" ? `${Math.round(value * 100)}%` : String(Math.round(value)));
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Practice by skill per week (${mode === "share" ? "share" : unit})` });
  columnAxes(chart, buckets, { width, height, pad, top, y, cx, format, share: mode === "share" });
  root.append(legend(skills.map(skill => [SERIES_COLOUR(skill), SKILL_NAMES[skill]]), true), chart);
  const tip = tooltip(root, chart);
  buckets.forEach((bucket, index) => {
    const total = totals[index];
    let running = 0;
    const present = skills.filter(skill => bucket.values[skill]);
    present.forEach((skill, position) => {
      const value = mode === "share" ? bucket.values[skill] / total : bucket.values[skill];
      const base = y(running);
      running += value;
      const topY = y(running);
      const gap = position < present.length - 1 ? 2 : 0;
      const x0 = cx(index) - barWidth / 2;
      const segmentTop = topY + gap;
      if (base - segmentTop <= 0.5) return;
      chart.append(position === present.length - 1
        ? svg("path", { d: roundedTop(x0, segmentTop, barWidth, base), fill: SERIES_COLOUR(skill) })
        : svg("rect", { x: x0, y: segmentTop, width: barWidth, height: base - segmentTop, fill: SERIES_COLOUR(skill) }));
    });
    const hit = svg("rect", { x: cx(index) - band / 2, y: pad.top, width: band, height: height - pad.top - pad.bottom, fill: "transparent", class: "mark", tabindex: "0",
      "aria-label": `${bucket.label}: ${skills.map(skill => `${SKILL_NAMES[skill]} ${bucket.values[skill] ?? 0}`).join(", ")}` });
    const show = () => tip.show(bucket.label, skills.filter(skill => bucket.values[skill]).map(skill => ({ colour: SERIES_COLOUR(skill),
      value: mode === "share" ? `${Math.round((bucket.values[skill] / (total || 1)) * 100)}%` : String(bucket.values[skill]), label: SKILL_NAMES[skill] })),
      (cx(index) / width) * 100, (y(mode === "share" ? 1 : total) / height) * 100);
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", () => tip.hide());
    hit.addEventListener("blur", () => tip.hide());
    chart.append(hit);
  });
  root.append(tableView(["Week", ...skills.map(skill => SKILL_NAMES[skill]), "Total"],
    buckets.map((bucket, index) => [bucket.label, ...skills.map(skill => bucket.values[skill] ?? 0), totals[index]])));
  return root;
}

/** Practice minutes per day for the last 18 weeks. days: { "YYYY-MM-DD": minutes } */
export function activityHeatmap(days) {
  const grid = h("div", { class: "heatmap", role: "img", "aria-label": "Practice activity by day for the last 18 weeks" });
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - (17 * 7 + today.getDay()));
  const rows = [];
  for (let cursor = new Date(start); cursor <= today; cursor.setDate(cursor.getDate() + 1)) {
    const local = new Date(cursor.getTime() - cursor.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const minutes = days[local] ?? 0;
    const level = minutes === 0 ? 0 : minutes < 20 ? 1 : minutes < 45 ? 2 : minutes < 90 ? 3 : 4;
    grid.append(h("span", { dataset: { level: String(level) }, title: `${formatDate(cursor)}: ${minutes ? `${minutes} min` : "no practice"}` }));
    if (minutes) rows.push([formatDate(cursor), `${minutes} min`]);
  }
  const key = h("div", { class: "heat-legend" }, "Less",
    ...["var(--seq-0)", "var(--seq-100)", "var(--seq-250)", "var(--seq-400)", "var(--seq-700)"].map(colour => h("span", { style: { background: colour } })), "More");
  return h("div", {}, grid, key, tableView(["Day", "Practice"], rows.reverse()));
}
