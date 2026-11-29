// SVG and HTML charts for the dashboard and reviews. Colours come from CSS roles (app.css):
// the four skills are the validated categorical slots 1-4, magnitude is the sequential blue
// ramp, and change is the blue/red diverging pair. Every chart has a hover/focus tooltip and a
// table view, and never relies on colour alone.
import { h, svg, formatDate, bandText, SKILL_NAMES } from "./util.js";

const SERIES_COLOUR = skill => `var(--series-${skill})`;

/** One floating tooltip per chart. rows: [{ colour, value, label }] with the value leading. */
function tooltip(root) {
  const tip = h("div", { class: "chart-tooltip", hidden: true, role: "status" });
  root.append(tip);
  return {
    show(title, rows, xPercent, yPercent) {
      tip.replaceChildren(h("b", { text: title }), ...rows.map(row => h("div", { class: "row" },
        row.colour ? h("i", { style: { background: row.colour } }) : null, h("strong", { text: row.value }), row.label ? ` ${row.label}` : "")));
      tip.style.left = `${Math.min(92, Math.max(8, xPercent))}%`;
      tip.style.top = `${Math.max(0, yPercent)}%`;
      tip.hidden = false;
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

/** Band over time, one line per skill, with a crosshair, a tooltip and direct end labels. */
export function bandTrend(series, { target, width = 760 } = {}) {
  const skills = Object.keys(series).filter(skill => series[skill].length);
  const root = h("div", { class: "chart" });
  if (!skills.length) {
    root.append(h("p", { class: "chart-empty", text: "Finish a test to see your band trend here." }));
    return root;
  }
  const points = skills.flatMap(skill => series[skill].map(point => ({ ...point, skill, time: new Date(point.date).getTime() })));
  const times = points.map(point => point.time);
  let minTime = Math.min(...times);
  let maxTime = Math.max(...times);
  const week = 86_400_000 * 7;
  if (maxTime - minTime < week) {
    const middle = (minTime + maxTime) / 2;
    minTime = middle - week / 2;
    maxTime = middle + week / 2;
  }
  const bands = points.map(point => point.band).concat(target ? [target] : []);
  const minBand = Math.max(0, Math.floor(Math.min(...bands) - 0.5));
  const maxBand = Math.min(9, Math.ceil(Math.max(...bands) + 0.5));
  const height = Math.round(width * 0.4);
  const pad = { left: 30, right: 112, top: 12, bottom: 30 };
  const x = time => pad.left + ((time - minTime) / (maxTime - minTime)) * (width - pad.left - pad.right);
  const y = band => pad.top + (1 - (band - minBand) / (maxBand - minBand || 1)) * (height - pad.top - pad.bottom);

  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Band score over time for each skill" });
  for (let band = minBand; band <= maxBand; band += 1) {
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(band), y2: y(band), stroke: "var(--chart-grid)", "stroke-width": 1 }));
    chart.append(svg("text", { x: pad.left - 8, y: y(band) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--chart-muted)", text: band.toFixed(0) }));
  }
  chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: height - pad.bottom, y2: height - pad.bottom, stroke: "var(--chart-axis)", "stroke-width": 1 }));
  const ticks = width < 600 ? 3 : 5;
  for (let index = 0; index <= ticks; index += 1) {
    const time = minTime + ((maxTime - minTime) * index) / ticks;
    chart.append(svg("text", { x: x(time), y: height - 9, "text-anchor": "middle", "font-size": 11, fill: "var(--chart-muted)", text: formatDate(time, true) }));
  }
  if (target) {
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(target), y2: y(target), stroke: "var(--accent)", "stroke-width": 1, opacity: ".55" }));
    chart.append(svg("text", { x: pad.left + 4, y: y(target) - 5, "font-size": 11, fill: "var(--ink-2)", text: `Target ${bandText(target)}` }));
  }
  const labels = [];
  for (const skill of skills) {
    const list = series[skill].map(point => ({ ...point, time: new Date(point.date).getTime() }));
    if (list.length > 1) {
      chart.append(svg("polyline", { points: list.map(point => `${x(point.time)},${y(point.band)}`).join(" "),
        fill: "none", stroke: SERIES_COLOUR(skill), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    for (const point of list) {
      chart.append(svg("circle", { cx: x(point.time), cy: y(point.band), r: 4, fill: SERIES_COLOUR(skill), stroke: "var(--chart-ring)", "stroke-width": 2 }));
    }
    labels.push({ skill, y: y(list.at(-1).band), band: list.at(-1).band });
  }
  labels.sort((a, b) => a.y - b.y);
  for (let index = 1; index < labels.length; index += 1) {
    if (labels[index].y - labels[index - 1].y < 15) labels[index].y = labels[index - 1].y + 15;
  }
  for (const label of labels) {
    chart.append(svg("rect", { x: width - pad.right + 8, y: label.y - 1.5, width: 10, height: 3, rx: 1.5, fill: SERIES_COLOUR(label.skill) }));
    chart.append(svg("text", { x: width - pad.right + 23, y: label.y + 4, "font-size": 12, fill: "var(--ink)", text: `${SKILL_NAMES[label.skill]} ${bandText(label.band)}` }));
  }

  const cross = svg("line", { y1: pad.top, y2: height - pad.bottom, stroke: "var(--chart-axis)", "stroke-width": 1, visibility: "hidden" });
  chart.append(cross);
  const hit = svg("rect", { x: pad.left, y: 0, width: width - pad.left - pad.right, height, fill: "transparent", tabindex: "0", "aria-label": "Band trend: move the pointer or use the arrow keys" });
  chart.append(hit);
  const sorted = [...points].sort((a, b) => a.time - b.time);
  root.append(legend(skills.map(skill => [SERIES_COLOUR(skill), SKILL_NAMES[skill]])), chart);
  const tip = tooltip(root);
  let focusIndex = sorted.length - 1;
  const showAt = point => {
    const same = sorted.filter(item => Math.abs(item.time - point.time) < 3_600_000 * 12);
    cross.setAttribute("x1", x(point.time));
    cross.setAttribute("x2", x(point.time));
    cross.setAttribute("visibility", "visible");
    tip.show(formatDate(point.time), same.map(item => ({ colour: SERIES_COLOUR(item.skill), value: `Band ${bandText(item.band)}`, label: SKILL_NAMES[item.skill] })),
      (x(point.time) / width) * 100, (Math.min(...same.map(item => y(item.band))) / height) * 100);
  };
  hit.addEventListener("pointermove", event => {
    const box = chart.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * width;
    const nearest = sorted.reduce((best, point) => Math.abs(x(point.time) - px) < Math.abs(x(best.time) - px) ? point : best, sorted[0]);
    showAt(nearest);
  });
  hit.addEventListener("pointerleave", () => { tip.hide(); cross.setAttribute("visibility", "hidden"); });
  hit.addEventListener("focus", () => showAt(sorted[focusIndex]));
  hit.addEventListener("blur", () => { tip.hide(); cross.setAttribute("visibility", "hidden"); });
  hit.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    focusIndex = Math.min(sorted.length - 1, Math.max(0, focusIndex + (event.key === "ArrowRight" ? 1 : -1)));
    showAt(sorted[focusIndex]);
  });
  root.append(tableView(["Date", "Skill", "Band"], sorted.map(point => [formatDate(point.time), SKILL_NAMES[point.skill], bandText(point.band)])));
  return root;
}

export function sparkline(values, skill) {
  const width = 140;
  const height = 34;
  const node = svg("svg", { viewBox: `0 0 ${width} ${height}`, class: "spark", "aria-hidden": "true", preserveAspectRatio: "none" });
  if (values.length < 2) return node;
  const min = Math.min(...values) - 0.5;
  const max = Math.max(...values) + 0.5;
  const step = width / (values.length - 1);
  const yOf = value => height - 4 - ((value - min) / (max - min)) * (height - 8);
  node.append(svg("polyline", { points: values.map((value, index) => `${index * step},${yOf(value)}`).join(" "), fill: "none",
    stroke: SERIES_COLOUR(skill), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }));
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
        h("span", { class: "fill", style: { width: `${Math.max(2, row.share * 100)}%` } }),
        h("span", { class: "threshold", style: { left: `${weakBelow * 100}%` }, "aria-hidden": "true" })),
      h("span", { class: "value" }, `${Math.round(row.share * 100)}%`, h("small", { text: ` · ${row.correct}/${row.total}` })));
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
  const chart = barList("diverge", rows.map(row => ({ ...row, tipTitle: row.label, tipRows: [
    { colour: row.delta >= 0 ? "var(--div-up)" : "var(--div-down)", value: `${row.delta >= 0 ? "+" : "−"}${Math.abs(row.delta)} pts`, label: "" },
    { value: `${row.before}% → ${row.after}%`, label: `${before.toLowerCase()} → ${after.toLowerCase()}` }] })), row =>
    h("div", { class: "diverge-row", "aria-label": `${row.label}: ${row.delta >= 0 ? "up" : "down"} ${Math.abs(row.delta)} points, ${row.before}% to ${row.after}%` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "axis" }, h("span", { class: row.delta >= 0 ? "up" : "down", style: { width: `${(Math.abs(row.delta) / scale) * 50}%` } })),
      h("span", { class: "value", text: `${row.delta >= 0 ? "▲ +" : "▼ −"}${Math.abs(row.delta)}` })));
  return h("div", {},
    h("div", { class: "diverge-key" }, h("span", {}, h("i", { style: { background: "var(--div-up)" } }), "Better than before"), h("span", {}, h("i", { style: { background: "var(--div-down)" } }), "Worse than before")),
    chart,
    tableView(["Question type", before, after, "Change (points)"], rows.map(row => [row.label, `${row.before}%`, `${row.after}%`, `${row.delta >= 0 ? "+" : ""}${row.delta}`])));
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
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (top * tick) / 4;
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), stroke: tick ? "var(--chart-grid)" : "var(--chart-axis)", "stroke-width": 1 }));
    chart.append(svg("text", { x: pad.left - 8, y: y(value) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--chart-muted)", text: format(value) }));
  }
  const every = Math.ceil(buckets.length / Math.max(3, Math.floor(width / 80)));
  buckets.forEach((bucket, index) => {
    if (index % every === 0) {
      chart.append(svg("text", { x: cx(index), y: height - 9, "text-anchor": "middle", "font-size": 11, fill: "var(--chart-muted)", text: bucket.label }));
    }
  });
  root.append(lineLabel ? legend([["var(--seq-400)", valueLabel]], true) : h("span"), chart);
  const tip = tooltip(root);
  buckets.forEach((bucket, index) => {
    const x0 = cx(index) - barWidth / 2;
    if (bucket.value > 0) chart.append(svg("path", { d: roundedTop(x0, y(bucket.value), barWidth, y(0)), fill: "var(--seq-400)" }));
    const hit = svg("rect", { x: cx(index) - band / 2, y: pad.top, width: band, height: height - pad.top - pad.bottom, fill: "transparent", class: "mark", tabindex: "0",
      "aria-label": `${bucket.label}: ${format(bucket.value)}` });
    const show = () => tip.show(bucket.label, [{ colour: "var(--seq-400)", value: format(bucket.value), label: valueLabel },
      ...(bucket.line !== undefined && lineLabel ? [{ colour: "var(--ink-2)", value: format(Math.round(bucket.line)), label: lineLabel }] : [])],
      (cx(index) / width) * 100, (y(Math.max(bucket.value, bucket.line ?? 0)) / height) * 100);
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", () => tip.hide());
    hit.addEventListener("blur", () => tip.hide());
    chart.append(hit);
  });
  if (lineLabel) {
    const points = buckets.map((bucket, index) => bucket.line === undefined ? null : `${cx(index)},${y(bucket.line)}`).filter(Boolean);
    if (points.length > 1) chart.append(svg("polyline", { points: points.join(" "), fill: "none", stroke: "var(--ink-2)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "pointer-events": "none" }));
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
  const height = Math.round(width * 0.52);
  const pad = { left: 38, right: 8, top: 12, bottom: 30 };
  const top = mode === "share" ? 1 : niceMax(Math.max(...totals));
  const band = (width - pad.left - pad.right) / buckets.length;
  const barWidth = Math.min(24, band * 0.62);
  const y = value => pad.top + (1 - value / top) * (height - pad.top - pad.bottom);
  const cx = index => pad.left + band * (index + 0.5);
  const format = value => (mode === "share" ? `${Math.round(value * 100)}%` : String(Math.round(value)));
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Practice by skill per week (${mode === "share" ? "share" : unit})` });
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (top * tick) / 4;
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), stroke: tick ? "var(--chart-grid)" : "var(--chart-axis)", "stroke-width": 1 }));
    chart.append(svg("text", { x: pad.left - 8, y: y(value) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--chart-muted)", text: format(value) }));
  }
  const every = Math.ceil(buckets.length / Math.max(3, Math.floor(width / 80)));
  root.append(legend(skills.map(skill => [SERIES_COLOUR(skill), SKILL_NAMES[skill]]), true), chart);
  const tip = tooltip(root);
  buckets.forEach((bucket, index) => {
    if (index % every === 0) {
      chart.append(svg("text", { x: cx(index), y: height - 9, "text-anchor": "middle", "font-size": 11, fill: "var(--chart-muted)", text: bucket.label }));
    }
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
