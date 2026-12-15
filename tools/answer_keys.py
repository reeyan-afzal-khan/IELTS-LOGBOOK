"""Extract Listening and Reading answer keys from the Cambridge IELTS PDFs.

Text-based PDFs are read with pdfplumber. Scanned PDFs are rendered at 300 DPI and
read with Windows OCR one answer row at a time: each row is cropped, its whitespace
closed up and a filler word appended, so single-letter answers that a whole-page OCR
pass skips are kept.

Writes data/sources/answer-keys/<book>.json with the raw answer text for every question,
grouped by test and skill, and a list of problems to review. tools/build_library.py uses these
for tests that aren't in the saved website pages; data/sources/answer-corrections.json fixes
any key, whatever its source.

Usage: python tools/answer_keys.py [book ...] [--refresh-ocr]
Requires: pdfplumber, Pillow, numpy, Poppler or Xpdf pdftoppm, Windows OCR.
"""

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "tools"
SOURCE = ROOT / "data" / "sources" / "books"
CATALOG = ROOT / "data" / "sources" / "catalog.json"
OUTPUT = ROOT / "data" / "sources" / "answer-keys"
CACHE = ROOT / "data" / "sources" / "answer-key-scans"
DPI = 300
INK = 150
FILLER = "zebra"

NUMBER_TOKEN = re.compile(r"^(?:\d{1,2}|[IlO]{1,2}|[1-4][IlO]|[IlO][0-9])$")
OCR_DIGITS = str.maketrans({"I": "1", "l": "1", "|": "1", "O": "0", "o": "0", "D": "0"})
HEADER = re.compile(
    r"^(?:(?:section|part)\s*([0-9IVXl]+)|reading\s+passage\s*([0-9Il]+))\s*[,.:]?\s*(?:[^\s]*uestions|questions)?"
    r"\s*([0-9Il]+)\s*-\s*([0-9Il]+)", re.IGNORECASE)
GROUP = re.compile(r"^(\d{1,2})\s*(?:&|and|-|to)\s*(\d{1,2})(?!\d)\s*(.*)$", re.IGNORECASE)
ROW = re.compile(r"^(\d{1,2})(?!\d)\s*[.,]?\s*(.*)$")
ORDER_WORDS = re.compile(r"(?:\bin\s*)?(?:either|\bany)\s*order\b[;:,.]?", re.IGNORECASE)
BOTH = re.compile(r"\bboth\s+(?:answers\s+)?required\b.*$", re.IGNORECASE)


def catalog():
    books = json.loads(CATALOG.read_text(encoding="utf-8"))["books"]
    # Only books with a PDF of their own.
    return {book["id"]: book for book in books if book.get("file") and not book.get("pageSource")}


def answer_targets(book):
    """[(test id, skill, [pages], expected question count)] for one catalog book."""
    targets = []
    for test in book["tests"]:
        for skill in ("listening", "reading"):
            material = test["skills"].get(skill)
            if material and material.get("answers"):
                pages = [p for start, end in material["answers"] for p in range(start, end + 1)]
                targets.append((test["id"], skill, pages, material.get("questionCount", 40)))
    return targets


def clean_text(text):
    text = text.replace("\u2013", "-").replace("\u2014", "-").replace("\u2012", "-").replace("\ufffd", "-")
    text = text.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    return re.sub(r"\s+", " ", text).strip()


# --- Text-based PDFs ----------------------------------------------------------------------

def number_word(text):
    return bool(re.fullmatch(r"\d{1,2}(?:\s*[&-]\s*\d{1,2})?[.,]?", text))


def cluster(values, gap):
    groups = []
    for value in sorted(values):
        if groups and value - groups[-1][-1] <= gap:
            groups[-1].append(value)
        else:
            groups.append([value])
    return groups


def pdf_rows(pdf, page_number):
    page = pdf.pages[page_number - 1]
    words = [w for w in page.extract_words(x_tolerance=1.5, y_tolerance=2.5) if w["text"].strip()]
    width, height = page.width, page.height
    for word in words:
        word["text"] = clean_text(word["text"])
    # A question number starts a row when nothing sits just to its left on the same line.
    starts = []
    for word in words:
        if not number_word(word["text"]):
            continue
        left = [o for o in words if o is not word and abs(o["top"] - word["top"]) < 3 and word["x0"] - 40 < o["x1"] <= word["x0"] + 0.5]
        if not left:
            starts.append(word["x0"])
    columns = [min(group) for group in cluster(starts, 45) if len(group) >= 3] or [0.0]
    by_column = {}
    for word in words:
        index = max([i for i, start in enumerate(columns) if word["x0"] >= start - 9] or [0])
        by_column.setdefault(index, []).append(word)
    rows = []
    for index in sorted(by_column):
        # Group words into lines by vertical centre: bold numbers and answers differ in size.
        lines = []
        for word in sorted(by_column[index], key=lambda w: ((w["top"] + w["bottom"]) / 2, w["x0"])):
            centre = (word["top"] + word["bottom"]) / 2
            size = word["bottom"] - word["top"]
            if lines and abs(centre - lines[-1]["centre"]) < 0.55 * max(size, lines[-1]["size"]):
                lines[-1]["words"].append(word)
            else:
                lines.append({"centre": centre, "size": size, "words": [word]})
        for line in lines:
            items = sorted(line["words"], key=lambda w: w["x0"])
            top = min(w["top"] for w in items)
            bottom = max(w["bottom"] for w in items)
            rows.append({"page": page_number, "col": index, "y": round(top / height, 4),
                         "x": round(items[0]["x0"] / width, 4), "h": round((bottom - top) / height, 4),
                         "text": " ".join(w["text"] for w in items)})
    return rows


# --- Scanned PDFs ---------------------------------------------------------------------------

def render(book_id, source, page):
    target = CACHE / book_id / f"{page}.png"
    if not target.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as temp:
            subprocess.run(["pdftoppm", "-r", str(DPI), "-gray", "-png", "-f", str(page), "-l", str(page),
                            str(source), str(Path(temp) / "page")], check=True, capture_output=True)
            produced = next(Path(temp).glob("page*.png"))
            produced.replace(target)
    return target


def ocr(images, directory):
    output = directory / "ocr.json"
    subprocess.run(["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                    "-File", str(TOOLS / "ocr-words.ps1"), "-ImageDirectory", str(directory), "-OutputFile", str(output)],
                   check=True, capture_output=True)
    return json.loads(output.read_text(encoding="utf-8"))


def ocr_layout(lines, width, height):
    """Find column starts, the right edge of the text and the answer table's vertical extent."""
    starts, top, bottom = [], None, height
    right = max([w[1] + w[3] for line in lines for w in line["words"] if len(w[0]) > 1] + [int(width * 0.6)])
    for line in lines:
        text = clean_text(line["text"])
        first = line["words"][0]
        if re.search(r"if\s+you\s+score", text, re.IGNORECASE):
            bottom = min(bottom, first[2] - 15)
        if HEADER.search(text) or re.match(r"^(?:section|part|reading passage)\s*[0-9IVXl]", text, re.IGNORECASE):
            top = first[2] - 10 if top is None else min(top, first[2] - 10)
        for word in line["words"][:1]:
            if NUMBER_TOKEN.match(word[0]) or re.fullmatch(r"\d{1,2}\s*[&-]\s*\d{1,2}", word[0]):
                starts.append(word[1])
    columns = [min(group) for group in cluster(starts, 90) if len(group) >= 3]
    if not columns:
        columns = [int(width * 0.06)]
    if top is None or top > bottom:
        top = int(height * 0.08)
    # Scan borders and gutter shadows sit outside the text; keep them out of the row profile.
    return columns, max(0, top), bottom, min(width, right + 60)


def row_bands(ink, top, bottom, left, right):
    region = ink[top:bottom, left:right]
    profile = region.sum(axis=1)
    bands, start = [], None
    for y, value in enumerate(profile):
        if value > 1 and start is None:
            start = y
        elif value <= 1 and start is not None:
            bands.append([start, y])
            start = None
    if start is not None:
        bands.append([start, len(profile)])
    merged = []
    for band in bands:
        if merged and band[0] - merged[-1][1] <= 3:
            merged[-1][1] = band[1]
        else:
            merged.append(band)
    heights = [b - a for a, b in merged if b - a >= 12]
    typical = float(np.median(heights)) if heights else 40
    # Tightly set rows can touch; split a band about twice the usual height at its thinnest point.
    split = []
    for a, b in merged:
        if typical * 1.65 <= b - a <= typical * 3.2:
            middle = profile[a + int((b - a) * 0.3):a + int((b - a) * 0.7)]
            cut = a + int((b - a) * 0.3) + int(np.argmin(middle))
            split += [[a, cut], [cut, b]]
        else:
            split.append([a, b])
    return [(a + top, b + top) for a, b in split if b - a >= 12 and b - a <= typical * 3.2]


def squeeze(gray, gap=22):
    ink = (gray < INK).any(axis=0)
    keep, run = [], 0
    for x, has_ink in enumerate(ink):
        run = 0 if has_ink else run + 1
        if run <= gap:
            keep.append(x)
    return gray[:, keep]


def ocr_rows(book_id, source, pages, refresh=False):
    """Read scanned answer pages row by row. Cached per book."""
    cache = CACHE / book_id / "rows.json"
    if cache.is_file() and not refresh:
        cached = json.loads(cache.read_text(encoding="utf-8"))
        if set(map(int, cached)) >= set(pages):
            return {int(page): rows for page, rows in cached.items()}
    images = {page: render(book_id, source, page) for page in pages}
    font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 40)
    with tempfile.TemporaryDirectory(prefix="keys-") as temp:
        directory = Path(temp)
        whole = directory / "whole"
        whole.mkdir()
        for page, path in images.items():
            Image.open(path).save(whole / f"{page}.png")
        layouts = ocr(images, whole)
        stacks = directory / "stacks"
        stacks.mkdir()
        meta = {}
        for page, path in images.items():
            gray = np.array(Image.open(path).convert("L"))
            height, width = gray.shape
            info = layouts[f"{page}.png"]
            columns, top, bottom, right = ocr_layout(info["lines"], width, height)
            edges = [max(0, start - 40) for start in columns] + [right]
            ink = gray < INK
            # Mask long vertical strokes (scan borders, rules): no glyph is taller than ~70 px at 300 DPI.
            region = ink[top:bottom]
            for x in np.where(region.sum(axis=0) > 120)[0]:
                column = region[:, x]
                runs = np.diff(np.flatnonzero(np.diff(np.concatenate(([0], column.astype(np.int8), [0])))))[::2]
                if runs.size and runs.max() > 90:
                    ink[top:bottom, x] = False
            pieces, entries = [], []
            for index, (left, right) in enumerate(zip(edges, edges[1:])):
                for band_top, band_bottom in row_bands(ink, top, bottom, left, right):
                    crop = gray[max(0, band_top - 6):band_bottom + 6, left:right]
                    if not (crop < INK).any():
                        continue
                    squeezed = squeeze(crop)
                    piece = Image.new("L", (squeezed.shape[1] + 300, max(squeezed.shape[0], 64)), 255)
                    piece.paste(Image.fromarray(squeezed), (0, (piece.height - squeezed.shape[0]) // 2))
                    ImageDraw.Draw(piece).text((squeezed.shape[1] + 34, (piece.height - 46) // 2), FILLER, fill=0, font=font)
                    pieces.append(piece)
                    cols = np.where((crop < INK).any(axis=0))[0]
                    entries.append({"col": index, "top": band_top, "bottom": band_bottom,
                                    "left": int(left + cols[0]), "width": width, "height": height})
            # Windows OCR refuses images taller than 10,000 px, so stack rows in chunks.
            chunks, current, height_used = [], [], 40
            for piece, entry in zip(pieces, entries):
                if current and height_used + piece.height + 44 > 9000:
                    chunks.append(current)
                    current, height_used = [], 40
                current.append((piece, entry))
                height_used += piece.height + 44
            if current:
                chunks.append(current)
            for number, chunk in enumerate(chunks):
                canvas = Image.new("L", (max(p.width for p, _ in chunk) + 80, sum(p.height + 44 for p, _ in chunk) + 80), 255)
                y = 40
                name = f"{page}-{number}.png"
                for piece, entry in chunk:
                    canvas.paste(piece, (40, y))
                    entry["stack"] = [y, y + piece.height]
                    entry["chunk"] = name
                    y += piece.height + 44
                canvas.save(stacks / name)
                # Keep a copy for checking what OCR was given.
                canvas.save(CACHE / book_id / f"{page}.rows-{number}.png")
            meta[page] = entries
        recognized = ocr(images, stacks)
    result = {}
    for page, entries in meta.items():
        words_by_entry = {i: [] for i in range(len(entries))}
        for name in sorted({entry["chunk"] for entry in entries}):
            for line in recognized[name]["lines"]:
                for word in line["words"]:
                    centre = word[2] + word[4] / 2
                    for i, entry in enumerate(entries):
                        if entry["chunk"] == name and entry["stack"][0] - 12 <= centre <= entry["stack"][1] + 12:
                            words_by_entry[i].append(word)
                            break
        rows = []
        for i, entry in enumerate(entries):
            words = [w for w in sorted(words_by_entry[i], key=lambda w: w[1]) if w[0].lower() != FILLER]
            text = clean_text(" ".join(w[0] for w in words))
            rows.append({"page": page, "col": entry["col"], "y": round(entry["top"] / entry["height"], 4),
                         "x": round(entry["left"] / entry["width"], 4),
                         "h": round((entry["bottom"] - entry["top"]) / entry["height"], 4),
                         "box": [entry["left"], entry["top"], entry["bottom"]], "text": text})
        result[page] = rows
    cache.parent.mkdir(parents=True, exist_ok=True)
    previous = json.loads(cache.read_text(encoding="utf-8")) if cache.is_file() else {}
    previous.update({str(page): rows for page, rows in result.items()})
    cache.write_text(json.dumps(previous, ensure_ascii=False), encoding="utf-8")
    return result


# --- Single letters that OCR could not read ----------------------------------------------------

def clusters(gray, gap=14):
    """Horizontal runs of ink in a row image, as (x0, x1) pairs."""
    ink = (gray < INK).any(axis=0)
    runs, start, blank = [], None, 0
    for x, value in enumerate(ink):
        if value:
            if start is None:
                start = x
            blank = 0
        elif start is not None:
            blank += 1
            if blank >= gap:
                runs.append((start, x - blank + 1))
                start, blank = None, 0
    if start is not None:
        runs.append((start, len(ink) - blank))
    return runs


def glyph_vector(gray):
    """Normalise one glyph to a 28x28 ink map so shapes can be compared."""
    ink = gray < INK
    rows, cols = np.flatnonzero(ink.any(axis=1)), np.flatnonzero(ink.any(axis=0))
    if not rows.size or not cols.size:
        return None
    crop = ink[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1]
    height, width = crop.shape
    scale = 24 / max(height, width)
    image = Image.fromarray((crop * 255).astype(np.uint8)).resize((max(1, round(width * scale)), max(1, round(height * scale))))
    canvas = np.zeros((28, 28), dtype=np.float32)
    small = np.asarray(image, dtype=np.float32) / 255
    top, left = (28 - small.shape[0]) // 2, (28 - small.shape[1]) // 2
    canvas[top:top + small.shape[0], left:left + small.shape[1]] = small
    vector = canvas.flatten() - canvas.mean()
    norm_value = np.linalg.norm(vector)
    return vector / norm_value if norm_value else None


def row_image(book_id, row):
    left, top, bottom = row["box"]
    page = np.asarray(Image.open(CACHE / book_id / f"{row['page']}.png").convert("L"))
    return page[max(0, top - 4):bottom + 4, left:min(page.shape[1], left + 700)]


def fill_unread_letters(book_id, rows_by_page):
    """Classify the lone letter beside numbers that OCR read without their answer."""
    samples, unknown = {}, []
    for page, rows in rows_by_page.items():
        for row in rows:
            if "box" not in row or row.get("glyph"):
                continue
            text = clean_text(row["text"])
            image = None
            if not text:
                image = row_image(book_id, row)
                parts = clusters(image)
                height = image.shape[0]
                glyphs = [p for p in parts if p[1] - p[0] < height * 1.3]
                if len(parts) == 1 and glyphs:
                    unknown.append((row, parts[0], ""))        # a lone letter in an "either order" group
                elif len(parts) == 2 and parts[1] in glyphs:
                    unknown.append((row, parts[1], "# "))      # number and letter, both unread
                continue
            numbered = re.fullmatch(r"([0-9IlO]{1,2})\s*([A-Za-z])?", text)
            lone = re.fullmatch(r"([A-Za-z])", text)
            if not numbered and not lone:
                continue
            image = row_image(book_id, row)
            parts = clusters(image)
            if lone and len(parts) == 1 and lone[1].upper() in "ABCDEFGHIJKL" and lone[1] not in "il":
                vector = glyph_vector(image[:, parts[0][0]:parts[0][1]])
                if vector is not None:
                    samples.setdefault(lone[1].upper(), []).append(vector)
                continue
            if not numbered:
                continue
            letter = numbered[2]
            if letter and len(parts) == 2 and letter.upper() in "ABCDEFGHIJKL":
                vector = glyph_vector(image[:, parts[1][0]:parts[1][1]])
                if vector is not None:
                    samples.setdefault(letter.upper(), []).append(vector)
            elif not letter and len(parts) == 2:
                unknown.append((row, parts[1], None))
    if not unknown:
        return 0
    font_samples = {}
    for name in ("arial.ttf", "arialbd.ttf"):
        font = ImageFont.truetype(f"C:/Windows/Fonts/{name}", 44)
        for letter in "ABCDEFGHIJKL":
            canvas = Image.new("L", (60, 60), 255)
            ImageDraw.Draw(canvas).text((8, 2), letter, fill=0, font=font)
            vector = glyph_vector(np.asarray(canvas))
            if vector is not None:
                font_samples.setdefault(letter, []).append(vector)
    templates = {letter: np.mean(samples.get(letter) or font_samples[letter], axis=0) for letter in "ABCDEFGHIJKL"}
    filled = 0
    for row, (x0, x1), prefix in unknown:
        vector = glyph_vector(row_image(book_id, row)[:, x0:x1])
        if vector is None:
            continue
        scores = sorted(((float(vector @ (t / np.linalg.norm(t))), letter) for letter, t in templates.items()), reverse=True)
        (best, letter), (second, _) = scores[0], scores[1]
        if best >= 0.72 and best - second >= 0.06:
            row["text"] = f"{clean_text(row['text'])} {letter}" if prefix is None else f"{prefix}{letter}"
            row["glyph"] = round(best, 3)
            filled += 1
        elif prefix == "":
            row["text"] = "?"  # keep the place of an unread letter in its group
    return filled


# --- Parsing rows into answers ---------------------------------------------------------------

def to_number(token):
    token = token.translate(OCR_DIGITS)
    return int(token) if token.isdigit() else None


LOOSE_DIGITS = str.maketrans({"I": "1", "i": "1", "l": "1", "|": "1", "O": "0", "o": "0", "S": "5", "s": "5",
                              "Z": "2", "z": "2", "G": "6", "g": "9", "B": "8"})


def read_leading_number(text, expected):
    """Read the question number at the start of an OCR row, allowing for misread digits.

    Returns (number, rest) or (None, text). Loose readings (IS for 15, i for 1, 191 for
    "19 I") are only accepted when they give the number the sequence expects.
    """
    match = re.match(r"^(\d{1,2})(?!\d)\s*[.,]?\s*(.*)$", text)
    if match:
        return int(match[1]), match[2].strip()
    if text.startswith("# ") and expected:  # number unread, letter matched by shape
        return expected, text[2:].strip()
    first, _, rest = text.partition(" ")
    glued = re.fullmatch(r"(\d{1,2})(1)", first)
    if glued and expected and int(glued[1]) == expected:
        return expected, ("I " + rest).strip()
    loose = first.translate(LOOSE_DIGITS)
    if loose.isdigit() and len(first) <= 2 and expected and int(loose) == expected:
        return expected, rest.strip()
    return None, text


def strip_order_words(text):
    return ORDER_WORDS.sub("", text).strip(" ;:,")


def parse(rows):
    """Turn rows (in reading order) into segments of answers keyed by test and skill hints."""
    segments = []
    current = {"test": None, "skill": None, "answers": {}, "groups": []}
    segments.append(current)
    pending = None          # an "IN EITHER ORDER" group still collecting answers
    last = None             # (number, row) of the last answer, for wrapped lines
    expected = None         # the question number the next row should carry

    def next_numbered(index):
        """The number on the next row that starts with one, if it is close by."""
        for row in rows[index + 1:index + 4]:
            match = re.match(r"^(\d{1,2})(?!\d)", clean_text(row["text"]))
            if match:
                return int(match[1])
            if re.match(r"^\d{1,2}\s*(?:&|-)", clean_text(row["text"])):
                return None
        return None

    def new_segment(**changes):
        nonlocal current
        if current["answers"]:
            current = {**{"test": current["test"], "skill": current["skill"]}, "answers": {}, "groups": [], **changes}
            segments.append(current)
        else:
            current.update(changes)

    for index, row in enumerate(rows):
        text = clean_text(row["text"])
        if not text or (text == "?" and pending is None):
            continue
        upper = text.upper()
        compact = re.sub(r"[^A-Z]", "", upper)
        test_match = re.search(r"\b(?:PRACTICE\s+)?TEST\s+([0-9]{1,2}|[A-D])\b", upper)
        if test_match and len(text) < 40 and not ROW.match(text):
            ident = test_match[1]
            new_segment(test=f"general-{ident.lower()}" if ident.isalpha() else f"test-{int(ident)}")
            pending = last = None
            continue
        numbered = bool(re.match(r"^[0-9IlO]{1,2}\b", text)) and bool(ROW.match(text.translate(OCR_DIGITS)))
        if re.fullmatch(r"(?:ACADEMIC|GENERALTRAINING)?READING(?:ANSWERKEYS?)?", compact) and len(text) < 40 and not numbered:
            new_segment(skill="reading")
            pending = last = None
            continue
        if re.fullmatch(r"LISTENING(?:ANSWERKEYS?)?", compact) and not numbered:
            new_segment(skill="listening")
            pending = last = None
            continue
        if re.search(r"if\s+you\s+score", text, re.IGNORECASE):
            pending = last = None
            continue
        header = HEADER.search(text)
        if (header or re.match(r"^(?:section|part|reading\s+passage)\s*[0-9IVXl]{1,3}\b\s*[,.:]?", text, re.IGNORECASE)
                or re.match(r"^\S?\S?uestions?\s*[0-9Il]", text, re.IGNORECASE)) and not ROW.match(text):
            pending = last = None
            if header:
                start = to_number(header[3]) or None
                expected = start
            continue
        group = GROUP.match(text)
        if group and int(group[2]) > int(group[1]) and int(group[2]) - int(group[1]) <= 4 and (ORDER_WORDS.search(group[3]) or not group[3].strip() or re.fullmatch(r"[A-Z](?:\s*[,&]?\s*[A-Z])*", group[3].strip())):
            numbers = list(range(int(group[1]), int(group[2]) + 1))
            rest = strip_order_words(group[3])
            pending = {"numbers": numbers, "mode": "either", "answers": []}
            current["groups"].append(pending)
            for letter in re.findall(r"\b[A-Z]\b", rest):
                pending["answers"].append(letter)
            last = None
            expected = numbers[-1] + 1
            if len(pending["answers"]) >= len(numbers):
                pending = None
            continue
        if ORDER_WORDS.fullmatch(text) or re.fullmatch(r"(?:IN\s*)?(?:EITHER|ANY)\s*ORDER", upper):
            # The pair label was lost ("5-6 IN EITHER ORDER" read as "IN EITHER ORDER"):
            # the following lone-letter rows answer the next questions in sequence.
            if expected:
                letters = 0
                for following in rows[index + 1:index + 4]:
                    if re.fullmatch(r"[A-Za-z]?", clean_text(following["text"])):
                        letters += 1
                    else:
                        break
                if letters >= 2:
                    pending = {"numbers": list(range(expected, expected + letters)), "mode": "either", "answers": []}
                    current["groups"].append(pending)
                    expected += letters
                    last = None
            continue
        number, rest = read_leading_number(text, expected)
        if number is None and expected and pending is None and not re.fullmatch(r"[A-Za-z]", text) \
                and next_numbered(index) == expected + 1 and (not last or row["col"] == last[1]["col"]):
            # An answer whose number was lost, sitting between N-1 and N+1.
            number, rest = expected, text
        if number is not None and number > 45:
            number = None
        if number is not None:
            expected = number + 1
            remainder = strip_order_words(BOTH.sub("", rest))
            if BOTH.search(rest) or (ORDER_WORDS.search(rest) and not remainder):
                # A single question that needs two answers ("19 EITHER ORDER" / "BOTH REQUIRED FOR ONE MARK").
                pending = {"numbers": [number], "mode": "all", "answers": []}
                current["groups"].append(pending)
                if remainder:
                    pending["answers"].append(remainder)
                last = None
                continue
            # An order label printed beside a neighbouring answer belongs to the nearby group.
            rest = remainder if ORDER_WORDS.search(rest) else rest
            if number in current["answers"] and current["answers"][number]:
                new_segment()
            current["answers"][number] = rest
            pending = None
            last = (number, row)
            continue
        if pending is not None:
            pending["answers"].append(text if text != "?" else "")
            if pending["mode"] == "either" and len(pending["answers"]) >= len(pending["numbers"]):
                pending = None
            continue
        if last and row["col"] == last[1]["col"] and 0 < row["y"] - last[1]["y"] < last[1]["h"] * 3.2 and row["x"] >= last[1]["x"]:
            number = last[0]
            current["answers"][number] = f"{current['answers'][number]} {text}".strip()
            last = (number, row)
    return [segment for segment in segments if segment["answers"] or segment["groups"]]


ROMAN = re.compile(r"^(?:i{1,3}|iv|v|vi{1,3}|ix|x|xi{1,3})$")


def tidy_letters(answers):
    """Normalise single-character answers that OCR reads inconsistently (c/C, 1/I)."""
    def neighbours(number):
        return [answers.get(number - 1, ""), answers.get(number + 1, "")]

    for number, text in list(answers.items()):
        value = text.strip().rstrip(".,")
        if len(value) != 1:
            answers[number] = text.strip()
            continue
        around = [n.strip() for n in neighbours(number)]
        roman = any(len(n) > 1 and ROMAN.match(n) for n in around)
        letters = sum(1 for n in around if re.fullmatch(r"[A-Z]", n))
        if value in "1lI|" and (letters or roman):
            answers[number] = "i" if roman else "I"
        elif value.isalpha():
            answers[number] = value.lower() if roman and value.lower() in "ivx" else value.upper()
        else:
            answers[number] = value


def assemble(segments, test_id, skill, expected):
    """Pick the segments that belong to one test and skill and merge them."""
    def same_test(hint):
        return hint is None or hint == test_id or (test_id == "general" and hint.startswith("general"))

    def fits(segment):
        return segment["skill"] in (None, skill) and same_test(segment["test"])
    chosen = [s for s in segments if fits(s)]
    exact = [s for s in chosen if s["test"] is not None and same_test(s["test"]) and s["skill"] == skill]
    if exact:
        chosen = exact
    answers, groups = {}, []
    for segment in chosen:
        for number, text in segment["answers"].items():
            if 1 <= number <= expected:
                answers.setdefault(number, text)
        for group in segment["groups"]:
            if all(1 <= n <= expected for n in group["numbers"]):
                groups.append(group)
    for group in groups:
        # OCR can read a pair label such as "21&22" as "21"; two letters and a free
        # next number show it was a pair.
        number = group["numbers"][0]
        if (group["mode"] == "all" and len(group["numbers"]) == 1 and len(group["answers"]) == 2
                and number + 1 <= expected and not answers.get(number + 1)
                and all(re.fullmatch(r"[A-Za-z]", a.strip()) for a in group["answers"])):
            group["numbers"], group["mode"] = [number, number + 1], "either"
    for group in groups:
        if group["mode"] == "either":
            for number, text in zip(group["numbers"], group["answers"]):
                answers.setdefault(number, text)
        else:
            answers.setdefault(group["numbers"][0], " + ".join(group["answers"]))
    tidy_letters(answers)
    issues = []
    missing = [n for n in range(1, expected + 1) if not answers.get(n)]
    if missing:
        issues.append(f"missing answers for {', '.join(map(str, missing))}")
    for group in groups:
        need = len(group["numbers"]) if group["mode"] == "either" else 2
        if len(group["answers"]) < need:
            issues.append(f"group {group['numbers']} has {len(group['answers'])} of {need} answers")
    return {"answers": {str(n): answers[n] for n in sorted(answers)},
            "groups": [{"numbers": g["numbers"], "mode": g["mode"]} for g in groups]}, issues


def comparable(text):
    text = text.lower().replace(" / ", "/").replace("//", "/")
    return re.sub(r"[^a-z0-9/()]+", "", text)


def combine(text_key, ocr_key, expected):
    """Merge the text-layer and OCR readings of one answer key, noting disagreements."""
    if text_key is None:
        return ocr_key, []
    answers, notes = {}, []
    for number in range(1, expected + 1):
        n = str(number)
        a, b = text_key["answers"].get(n), (ocr_key or {"answers": {}})["answers"].get(n)
        if a and b and comparable(a) != comparable(b):
            notes.append(f"Q{n}: text layer '{a}' vs OCR '{b}'")
        if a or b:
            answers[n] = a or b
    groups = text_key["groups"] or (ocr_key or {}).get("groups", [])
    return {"answers": answers, "groups": groups}, notes


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("books", nargs="*", help="Book IDs to extract, such as 05 17. Default: all.")
    parser.add_argument("--refresh-ocr", action="store_true", help="Run OCR again instead of using the cache.")
    parser.add_argument("--prefer-ocr", nargs="*", default=[], metavar="BOOK",
                        help="Books whose text layer is itself a poor OCR; trust our OCR first.")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    import pdfplumber

    books = catalog()
    wanted = args.books or sorted(b for b in books if books[b]["tests"])
    OUTPUT.mkdir(parents=True, exist_ok=True)
    summary = []
    for book_id in wanted:
        book = books[book_id]
        source = SOURCE / book["file"]
        if not source.is_file():
            print(f"{book_id}: {book['file']} isn't in {SOURCE.relative_to(ROOT)}, skipped")
            continue
        targets = answer_targets(book)
        pages = sorted({p for _, _, ps, _ in targets for p in ps})
        if not pages:
            continue
        with pdfplumber.open(source) as pdf:
            text_layer = {p: len(re.findall(r"[A-Za-z]", pdf.pages[p - 1].extract_text() or "")) > 150 for p in pages}
            text_rows = {p: pdf_rows(pdf, p) for p in pages if text_layer[p]}
        ocr_rows_by_page = ocr_rows(book_id, source, pages, args.refresh_ocr)
        filled = fill_unread_letters(book_id, ocr_rows_by_page)
        if filled:
            print(f"{book_id}: matched {filled} single letters the OCR missed", flush=True)
        tests, issues = {}, []
        for test_id, skill, answer_pages, expected in targets:
            readings = {}
            for method, rows_by_page in (("text", text_rows), ("ocr", ocr_rows_by_page)):
                if all(p in rows_by_page for p in answer_pages):
                    rows = [row for p in answer_pages for row in rows_by_page[p]]
                    readings[method] = assemble(parse(rows), test_id, skill, expected)
            first, second = ("ocr", "text") if book_id in args.prefer_ocr else ("text", "ocr")
            primary = readings.get(first) or readings.get(second)
            secondary = readings.get(second) if first in readings else None
            key, notes = combine(primary[0], secondary[0] if secondary else None, expected)
            missing = [n for n in range(1, expected + 1) if not key["answers"].get(str(n))]
            problems = [f"missing answers for {', '.join(map(str, missing))}"] if missing else []
            problems += [p for p in primary[1] if not p.startswith("missing")]
            key["pages"] = answer_pages
            key["expected"] = expected
            key["method"] = first if first in readings else second
            key["disagreements"] = notes
            tests.setdefault(test_id, {})[skill] = key
            issues.extend(f"{test_id} {skill}: {problem}" for problem in problems)
            issues.extend(f"{test_id} {skill}: {note}" for note in notes)
        result = {"book": book_id, "tests": tests, "issues": issues}
        (OUTPUT / f"{book_id}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        complete = sum(1 for t in tests.values() for k in t.values() if len(k["answers"]) >= k["expected"])
        total = sum(len(t) for t in tests.values())
        summary.append(f"{book_id}: {complete}/{total} keys complete, {len(issues)} issues")
        print(summary[-1], flush=True)
        for issue in issues:
            print(f"    {issue}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Answer key extraction failed: {error}", file=sys.stderr)
        raise SystemExit(1)
