// Small SVG charts for the dashboard: band trend, sparkline, bar list, activity heatmap.
import { h, svg, formatDate, bandText, SKILL_NAMES } from "./util.js";

const SERIES_COLOUR = skill => `var(--series-${skill})`;

/** Band over time, one line per skill, with a hover crosshair and tooltip. */
export function bandTrend(series, { target } = {}) {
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
    // Show at least a week so a few same-day attempts don't squash the axis.
    const middle = (minTime + maxTime) / 2;
    minTime = middle - week / 2;
    maxTime = middle + week / 2;
  }
  const bands = points.map(point => point.band).concat(target ? [target] : []);
  const minBand = Math.max(0, Math.floor(Math.min(...bands) - 0.5));
  const maxBand = Math.min(9, Math.ceil(Math.max(...bands) + 0.5));
  const width = 760;
  const height = 260;
  const pad = { left: 36, right: 96, top: 14, bottom: 30 };
  const x = time => pad.left + ((time - minTime) / (maxTime - minTime)) * (width - pad.left - pad.right);
  const y = band => pad.top + (1 - (band - minBand) / (maxBand - minBand || 1)) * (height - pad.top - pad.bottom);

  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Band score over time for each skill" });
  for (let band = minBand; band <= maxBand; band += 1) {
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(band), y2: y(band), stroke: "var(--chart-grid)", "stroke-width": 1 }));
    chart.append(svg("text", { x: pad.left - 8, y: y(band) + 4, "text-anchor": "end", "font-size": 11, fill: "var(--chart-muted)", text: band.toFixed(0) }));
  }
  chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: height - pad.bottom, y2: height - pad.bottom, stroke: "var(--chart-axis)", "stroke-width": 1 }));
  const ticks = 5;
  for (let index = 0; index <= ticks; index += 1) {
    const time = minTime + ((maxTime - minTime) * index) / ticks;
    chart.append(svg("text", { x: x(time), y: height - 10, "text-anchor": "middle", "font-size": 11, fill: "var(--chart-muted)", text: formatDate(time, true) }));
  }
  if (target) {
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y(target), y2: y(target), stroke: "var(--ink-2)", "stroke-width": 1, "stroke-dasharray": "0" , opacity: ".35" }));
    chart.append(svg("text", { x: width - pad.right + 6, y: y(target) + 4, "font-size": 11, fill: "var(--ink-2)", text: `Target ${bandText(target)}` }));
  }
  const labels = [];
  for (const skill of skills) {
    const list = series[skill].map(point => ({ ...point, time: new Date(point.date).getTime() }));
    if (list.length > 1) {
      chart.append(svg("polyline", {
        points: list.map(point => `${x(point.time)},${y(point.band)}`).join(" "),
        fill: "none", stroke: SERIES_COLOUR(skill), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round",
      }));
    }
    for (const point of list) {
      chart.append(svg("circle", { cx: x(point.time), cy: y(point.band), r: 4.5, fill: SERIES_COLOUR(skill), stroke: "#fff", "stroke-width": 2 }));
    }
    const last = list.at(-1);
    labels.push({ skill, y: y(last.band), band: last.band });
  }
  // Direct labels at the right edge, nudged apart only when they would overlap.
  labels.sort((a, b) => a.y - b.y);
  for (let index = 1; index < labels.length; index += 1) {
    if (labels[index].y - labels[index - 1].y < 14) labels[index].y = labels[index - 1].y + 14;
  }
  for (const label of labels) {
    chart.append(svg("text", { x: width - pad.right + 8, y: label.y + 4, "font-size": 12, fill: "var(--ink)", text: `${SKILL_NAMES[label.skill]} ${bandText(label.band)}` }));
  }

  const cross = svg("line", { y1: pad.top, y2: height - pad.bottom, stroke: "var(--chart-axis)", "stroke-width": 1, visibility: "hidden" });
  chart.append(cross);
  const tip = h("div", { class: "chart-tooltip", hidden: true });
  const hit = svg("rect", { x: pad.left, y: 0, width: width - pad.left - pad.right, height, fill: "transparent" });
  chart.append(hit);
  hit.addEventListener("pointermove", event => {
    const box = chart.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * width;
    const nearest = points.reduce((best, point) => Math.abs(x(point.time) - px) < Math.abs(x(best.time) - px) ? point : best, points[0]);
    const same = points.filter(point => Math.abs(point.time - nearest.time) < 3_600_000);
    cross.setAttribute("x1", x(nearest.time));
    cross.setAttribute("x2", x(nearest.time));
    cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.replaceChildren(h("b", { text: formatDate(nearest.time) }), ...same.map(point => h("div", { text: `${SKILL_NAMES[point.skill]}: band ${bandText(point.band)}${point.kind === "journal" ? " (logged)" : ""}` })));
    tip.style.left = `${(x(nearest.time) / width) * 100}%`;
    tip.style.top = `${(Math.min(...same.map(point => y(point.band))) / height) * 100}%`;
  });
  hit.addEventListener("pointerleave", () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
  });

  const legend = h("div", { class: "chart-legend" }, skills.map(skill => h("span", {}, h("i", { style: { background: SERIES_COLOUR(skill) } }), SKILL_NAMES[skill])));
  root.append(legend, chart, tip, tableView(["Date", "Skill", "Band"], points.sort((a, b) => a.time - b.time).map(point => [formatDate(point.time), SKILL_NAMES[point.skill], bandText(point.band)])));
  return root;
}

export function sparkline(values, skill) {
  const width = 140;
  const height = 36;
  const node = svg("svg", { viewBox: `0 0 ${width} ${height}`, class: "spark", "aria-hidden": "true", preserveAspectRatio: "none" });
  if (values.length < 2) return node;
  const min = Math.min(...values) - 0.5;
  const max = Math.max(...values) + 0.5;
  const step = width / (values.length - 1);
  const yOf = value => height - 4 - ((value - min) / (max - min)) * (height - 8);
  node.append(svg("polyline", { points: values.map((value, index) => `${index * step},${yOf(value)}`).join(" "), fill: "none",
    stroke: SERIES_COLOUR(skill), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  node.append(svg("circle", { cx: (values.length - 1) * step, cy: yOf(values.at(-1)), r: 3.5, fill: SERIES_COLOUR(skill), stroke: "#fff", "stroke-width": 2 }));
  return node;
}

/** Horizontal bars of accuracy, weakest first. rows: [{ label, correct, total }] */
export function accuracyBars(rows, { weakBelow = 0.6, emptyText = "No marked questions yet." } = {}) {
  const root = h("div", { class: "bars" });
  if (!rows.length) {
    root.append(h("p", { class: "chart-empty", text: emptyText }));
    return root;
  }
  for (const row of rows) {
    const share = row.total ? row.correct / row.total : 0;
    const weak = row.total >= 3 && share < weakBelow;
    root.append(h("div", { class: weak ? "bar-row is-weak" : "bar-row", title: `${row.label}: ${row.correct} of ${row.total} correct` },
      h("span", { class: "name", text: row.label }),
      h("span", { class: "track" }, h("span", { class: "fill", style: { width: `${Math.max(2, share * 100)}%` } })),
      h("span", { class: "value", text: `${Math.round(share * 100)}% · ${row.correct}/${row.total}` })));
  }
  return h("div", {}, root, tableView(["Area", "Correct", "Total", "Accuracy"], rows.map(row => [row.label, row.correct, row.total, `${Math.round((row.correct / (row.total || 1)) * 100)}%`])));
}

/** Practice minutes per day for the last 18 weeks. days: { "YYYY-MM-DD": minutes } */
export function activityHeatmap(days) {
  const grid = h("div", { class: "heatmap", role: "img", "aria-label": "Practice activity by day for the last 18 weeks" });
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - (17 * 7 + today.getDay()));
  for (let cursor = new Date(start); cursor <= today; cursor.setDate(cursor.getDate() + 1)) {
    const local = new Date(cursor.getTime() - cursor.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const minutes = days[local] ?? 0;
    const level = minutes === 0 ? 0 : minutes < 20 ? 1 : minutes < 45 ? 2 : minutes < 90 ? 3 : 4;
    grid.append(h("span", { dataset: { level: String(level) }, title: `${formatDate(cursor)}: ${minutes ? `${minutes} min` : "no practice"}` }));
  }
  const legend = h("div", { class: "heat-legend" }, "Less",
    ...["#ececf0", "var(--seq-100)", "var(--seq-250)", "var(--seq-400)", "var(--seq-700)"].map(colour => h("span", { style: { background: colour } })), "More");
  return h("div", {}, grid, legend);
}

export function tableView(headings, rows) {
  return h("details", { class: "table-toggle" }, h("summary", { text: "Show as a table" }),
    h("div", { class: "table-wrap" }, h("table", { class: "data" },
      h("thead", {}, h("tr", {}, headings.map(text => h("th", { text })))),
      h("tbody", {}, rows.map(row => h("tr", {}, row.map(cell => h("td", { text: String(cell) }))))))));
}
