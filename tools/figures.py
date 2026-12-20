"""Draw the Task 1 charts as standalone SVG from the editor's readings of the source figures.
Numerical axes use the scale in the scan. Only show data labels where they appear in print.
"""
from html import escape
import math
import re
from textwrap import wrap

INK, MUTED, GRID = "#152e47", "#40596f", "#d5dfe8"
COLOURS = ["#147c79", "#3456a5", "#d47728", "#8651a0", "#bb4257", "#729239", "#597283", "#9b5a31"]
WIDTH = 760


class Canvas:
    def __init__(self, title):
        self.title = title
        self.items = []
        self.text(18, 33, title, 23, "start", bold=True, width=726)

    def text(self, x, y, label, size=18, anchor="middle", colour=INK, bold=False, width=None):
        text = escape(str(label))
        weight = 700 if bold else 400
        if width:
            # Fit long labels without truncating axis units or category names.
            estimate = sum(0.29 if c in "iIilj .,'!:|" else 0.83 if c in "mwMW%@" else
                           0.68 if c.isupper() else 0.56 for c in text)
            size = min(size, width / max(estimate, 1))
        self.items.append(f'<text x="{x:g}" y="{y:g}" text-anchor="{anchor}" font-size="{size:.1f}" '
                          f'font-weight="{weight}" fill="{colour}">{text}</text>')

    def rect(self, x, y, w, h, fill, r=0):
        self.items.append(f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" rx="{r}" fill="{fill}"/>')

    def path(self, d, stroke, width=2, fill="none", dash=""):
        pattern = f' stroke-dasharray="{dash}"' if dash else ""
        self.items.append(f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"{pattern}/>')

    def finish(self, h):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {h:g}" role="img" '
                f'aria-label="{escape(self.title)}" font-family="Arial, sans-serif" stroke-linejoin="round">'
                + f'<rect width="100%" height="100%" fill="white"/>{"".join(self.items)}</svg>')

    def legend(self, keys, lines=False):
        x, y = 20, 68
        for i, key in enumerate(keys):
            span = len(key) * 9.4 + 61
            if x + span > WIDTH and x > 20:
                x, y = 20, y + 30
            if lines:
                self.path(f"M{x} {y-6}h30", COLOURS[i], 4, dash=patterns(i))
            else:
                self.rect(x, y-16, 26, 17, COLOURS[i], 2)
            self.text(x+37, y, key, 18, "start", width=span-44)
            x += span
        return y+30


def patterns(i):
    return ["", "12 5", "4 4", "14 4 3 4", "20 6", "5 3 10 3", "3 5", ""][i]


def graph(kind, title, labels, names, values, maximum, tick, minimum=0, exact=False):
    c = Canvas(title)
    labels = labels.split("|")
    names = names.split("|") if names else []
    if len(values) != (len(names) or 1) or any(len(s) != len(labels) for s in values):
        raise ValueError(f"Inconsistent series in {title}")
    line = kind == "line"
    horizontal = kind == "horizontal"
    top = c.legend(names, line) if names else 65
    left = 230 if horizontal else 80
    right = 682 if horizontal and exact else 725
    height = max(255, len(labels) * max(49, len(values)*26+18)) if horizontal else 330
    bottom = top+height
    def fraction(v):
        return (v-minimum)/(maximum-minimum)
    def axis(v):
        return left + (right-left)*fraction(v) if horizontal else bottom-height*fraction(v)
    for i in range(math.floor((maximum-minimum)/tick + 0.001)+1):
        v = minimum+tick*i
        pos = axis(v)
        shade = MUTED if abs(v)<1e-8 else GRID
        if horizontal:
            c.path(f"M{pos:g} {top}V{bottom}", shade, 1.5)
            c.text(pos, bottom+26, f"{v:g}", 17, colour=MUTED)
        else:
            c.path(f"M{left} {pos:g}H{right}", shade, 1.5)
            c.text(left-12, pos+6, f"{v:g}", 17, "end", MUTED)
    step = (height if horizontal else right-left)/(len(labels)-int(line))
    centres = []
    maxrows = 1
    for j, label in enumerate(labels):
        centre = (top if horizontal else left)+step*(j+(0 if line else .5))
        centres.append(centre)
        if horizontal:
            parts = wrap(label, 23)
            for k, text in enumerate(parts):
                c.text(left-13, centre+6+(k-(len(parts)-1)/2)*20, text, 18, "end", width=left-23)
        else:
            parts = wrap(label, max(int(step/10), 4), break_long_words=False, break_on_hyphens=False)
            maxrows = max(len(parts), maxrows)
            for k, text in enumerate(parts):
                c.text(centre, bottom+27+k*20, text, 17, width=max(46,step-4))
    zero = axis(max(minimum, 0))
    bar = step*.76/len(values)
    for i, series in enumerate(values):
        colour = COLOURS[i]
        path = ""
        for centre, v in zip(centres, series):
            if v is None:
                continue
            if not minimum <= v <= maximum:
                raise ValueError(f"{title}: {v} outside axis")
            pos = axis(v)
            x = centre+(i-len(values)/2)*bar
            if line:
                path += f"{'L' if path else 'M'}{centre:g} {pos:g}"
                if len(labels) <= 15:
                    c.items.append(f'<circle cx="{centre:g}" cy="{pos:g}" r="4.6" fill="{colour}"/>')
            elif horizontal:
                c.rect(min(zero,pos), x, abs(pos-zero), bar*.92, colour)
                if exact:
                    c.text(pos+6, x+bar/2+5, v, 16, "start", width=68)
            else:
                c.rect(x, min(zero,pos), bar*.92, abs(pos-zero), colour)
                if exact:
                    c.text(x+bar*.46, pos-6 if v>=0 else pos+17, v, 16, width=bar-1)
        if path:
            c.path(path, colour, 4, dash=patterns(i))
    return c.finish(bottom+25+maxrows*21)


def pie(title, keys, panels, unit="%"):
    c = Canvas(title)
    keys = keys.split("|")
    y = 48
    for name, values in panels.items():
        if len(values) != len(keys) or (unit=="%" and abs(sum(values)-100)>1):
            raise ValueError(f"Invalid pie in {title}: {values}")
        if name:
            c.text(18, y+24, name, 20, "start", MUTED, bold=True)
            y += 33
        h = max(230, 32*len(keys)+12)
        cy = y+h/2
        angle = -math.pi/2
        def arc(a):
            return f"{140+103*math.cos(a):.2f} {cy+103*math.sin(a):.2f}"
        for i, (key, value) in enumerate(zip(keys,values)):
            part = value/sum(values)
            end = angle+math.tau*part
            if value:
                c.path(f"M140 {cy}L{arc(angle)}A103 103 0 {int(part>.5)} 1 {arc(end)}Z", "white", 2, COLOURS[i])
            angle = end
            row = cy+(i-(len(keys)-1)/2)*32
            c.rect(295, row-9, 20, 18, COLOURS[i], 2)
            c.text(328, row+6, key, 19, "start", width=315)
            c.text(733, row+6, f"{value}{unit}", 19, "end", bold=True)
        y += h+10
        c.path(f"M18 {y-5}H742", GRID, 1)
    return c.finish(y+5)


def table(title, columns, rows, first=235):
    c = Canvas(title)
    y = 52
    for i, row in enumerate([columns]+rows):
        cells = row.split("|")
        if len(cells) != len(columns.split("|")):
            raise ValueError(f"Wrong column count in {title}")
        rest = (724-first)/(len(cells)-1)
        lines = [wrap(cell, max(5, int(((rest if j else first)-12)/9)), break_long_words=False,
                      break_on_hyphens=False) for j,cell in enumerate(cells)]
        h = max(map(len, lines))*22+21
        c.rect(18, y, 724, h, INK if not i else "#edf4f7" if i%2 else "#f9fbfc")
        for j, cell in enumerate(lines):
            x = 29 if not j else 18+first+(j-.5)*rest
            for k, text in enumerate(cell):
                c.text(x, y+h/2+6+22*(k-(len(cell)-1)/2), text, 18, "middle" if j else "start",
                       INK if i else "white", not i or not j, (rest if j else first)-12)
        y += h
    return c.finish(y+12)


def draw(spec):
    kind, *args = spec
    if kind == "pie":
        return pie(*args)
    if kind == "table":
        return table(*args)
    if kind not in ("line", "bar", "horizontal"):
        raise ValueError(kind)
    return graph(*spec)


def stack(drawings):
    """Give several related figures one intrinsic size for an external SVG image."""
    offset = 0
    layers = []
    for svg in drawings:
        height = int(re.search(r'viewBox="0 0 760 (\d+)"', svg)[1])
        layers.append(svg.replace("<svg ", f'<svg width="{WIDTH}" height="{height}" y="{offset}" ', 1))
        offset += height
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{offset}" '
            f'viewBox="0 0 {WIDTH} {offset}">' + "".join(layers) + "</svg>\n", WIDTH, offset)
