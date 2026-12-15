"""Build the practice library the app reads (data/library): the Academic tests of Cambridge IELTS 1-21.

Inputs (data/sources)
  catalog.json                    every book and test, its page ranges and website pages
  website/<book>/*.html           test pages saved from the website: the Listening and Reading
                                  questions as text, with their answer keys
  book-pages/<book>/<n>.webp      page renders of the books, with their text in <book>.text.json:
                                  Writing tasks, transcripts, model answers, and the Listening and
                                  Reading tests the website doesn't have (pages.json caches crop boxes)
  answer-keys/<book>.json         answer keys typed from the books' key pages, for the tests the
                                  website lacks (OCR'd rows in answer-key-scans/ are a fallback)
  answer-corrections.json         your fixes to any answer key: {"17": {"test-1":
                                  {"reading": {"5": "newspapers"}}}}; applied last
  speaking.json                   every test's Speaking: Part 1 and Part 3 topics with their
                                  questions, and the Part 2 task card
  writing.json                    Writing tasks typed in for books with no Writing pages (6 and 10);
                                  a Task 1 chart saved as writing/<book>/<test>-task-1.(png|jpg|webp|html)
                                  is shown with its task
  audio.json                      where each Listening part starts in its test's recording
  writing-samples/                samples.json (Writing Task 1 reports and Task 2 essays, with model
                                  or sample answers) and task-1-NN.webp, the figure of each report

Outputs (data/library)
  index.js                        every book and test, with what each skill has
  books/<book>/<test>/            listening.js, reading.js, writing.js and speaking.js
                                  listening.webm is supplied separately and never overwritten
                                  figures/ holds labelled maps, diagrams and charts
                                  pages/ holds scans named by skill, use and page number
  samples/writing.js              the Writing samples, with samples/task-1/NN.webp figures
The build report (gaps and checks worth reviewing) goes to data/sources/build-report.txt.

Each data file is a small script holding JSON, `(window.IELTS_LIBRARY ...)<slot> = {...};`: opened
from disk the app runs it (browsers refuse fetch() for local files), and served or read from a
picked folder it parses the JSON after ' = '. The run ends by refreshing the app bundle for opening
web/index.html from disk (tools/bundle_web.py).

Usage: python tools/build_library.py [--skip-images]
"""

import argparse
import filecmp
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from html import escape
import io
import itertools
import json
import os
from pathlib import Path
import re
from runpy import run_path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "data" / "sources"
CATALOG = SOURCES / "catalog.json"
BOOK_PAGES = SOURCES / "book-pages"
PAGE_META = BOOK_PAGES / "pages.json"
WEBSITE = SOURCES / "website"
KEY_SCANS = SOURCES / "answer-key-scans"
EXTRACTED_KEYS = SOURCES / "answer-keys"
CORRECTIONS = SOURCES / "answer-corrections.json"
SPEAKING = SOURCES / "speaking.json"
TYPED_WRITING = SOURCES / "writing.json"
WRITING_CHARTS = SOURCES / "writing"
AUDIO_MANIFEST = SOURCES / "audio.json"
WRITING_SAMPLES = SOURCES / "writing-samples"
REPORT = SOURCES / "build-report.txt"
LIBRARY = ROOT / "data" / "library"
SKILLS = ("listening", "reading", "writing", "speaking")
SCHEMA_VERSION = 4
# Picture path in a source paper -> original file.
IMAGE_SOURCES = {}

TYPE_LABELS = {
    "form-completion": "Form completion",
    "note-completion": "Note completion",
    "table-completion": "Table completion",
    "flow-chart-completion": "Flow-chart completion",
    "summary-completion": "Summary completion",
    "sentence-completion": "Sentence completion",
    "diagram-labelling": "Diagram labelling",
    "map-labelling": "Plan, map or diagram labelling",
    "short-answer": "Short-answer questions",
    "multiple-choice": "Multiple choice",
    "multiple-choice-multi": "Multiple choice (more than one answer)",
    "matching": "Matching",
    "matching-headings": "Matching headings",
    "matching-information": "Matching information",
    "matching-features": "Matching features",
    "matching-sentence-endings": "Matching sentence endings",
    "true-false-not-given": "True / False / Not Given",
    "yes-no-not-given": "Yes / No / Not Given",
}
TIME_LIMITS = {"listening": 30 * 60, "reading": 60 * 60, "writing": 60 * 60, "speaking": 14 * 60}
ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv"]


# --- Text helpers -----------------------------------------------------------------------------

def norm(text):
    text = (text or "").replace("�", "-").replace("–", "-").replace("—", "-").replace("‒", "-")
    text = text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return text


def digits(token):
    """Read OCR'd digits (I, l, | for 1; O for 0). Returns 0 when the token is not a number."""
    value = token.translate(str.maketrans({"I": "1", "i": "1", "l": "1", "|": "1", "O": "0", "o": "0"}))
    return value if value.isdigit() else "0"


GROUP_HEADER = re.compile(
    r"\b(?:q|o|0)?uest[il1]ons?\s*([0-9IlO|]{1,2})\s*(?:-|to|and|&)\s*([0-9IlO|]{1,2})(?![0-9])", re.IGNORECASE)
SINGLE_HEADER = re.compile(r"^\s*(?:q|o)?uest[il1]on\s+([0-9IlO|]{1,2})\b(?!\s*(?:-|to|and|&))", re.IGNORECASE)
NOT_A_HEADER = re.compile(r"spend about|based on reading|answer sheet|which are based", re.IGNORECASE)


def group_headers(text):
    """[(offset, first, last)] for every 'Questions a-b' or 'Question n' heading in a page."""
    found = []
    offset = 0
    for line in norm(text).splitlines(keepends=True):
        if not NOT_A_HEADER.search(line):
            for match in GROUP_HEADER.finditer(line):
                first, last = int(digits(match[1])), int(digits(match[2]))
                if 1 <= first <= last <= 45 and last - first <= 15:
                    found.append((offset + match.start(), first, last))
            single = SINGLE_HEADER.match(line)
            if single:
                number = int(digits(single[1]))
                if 1 <= number <= 45:
                    found.append((offset + single.start(), number, number))
        offset += len(line)
    return found


def instructions_after(text, offset, limit=520):
    """The rubric that follows a 'Questions a-b' heading."""
    tail = norm(text)[offset:offset + limit]
    lines = [line.strip() for line in tail.splitlines()[1:] if line.strip()]
    kept = []
    for line in lines:
        if GROUP_HEADER.search(line) and kept and not NOT_A_HEADER.search(line):
            break
        kept.append(line)
        if len(" ".join(kept)) > 360:
            break
    return re.sub(r"\s+", " ", " ".join(kept)).strip()


# --- Answer variants ------------------------------------------------------------------------------

FIXED_ANSWERS = {"TRUE", "FALSE", "NOT GIVEN", "YES", "NO"}


def expand_parentheses(phrase, depth=0):
    match = re.search(r"\(([^()]*)\)", phrase)
    if not match or depth > 6:
        return [phrase]
    before, inner, after = phrase[:match.start()], match[1], phrase[match.end():]
    options = [""] + [part for part in inner.split("/") if part.strip()]
    results = []
    for option in options:
        joined = before + option + after
        results.extend(expand_parentheses(joined, depth + 1))
    return results


def expand_slashes(phrase):
    tokens = phrase.split()
    combos = [[]]
    for token in tokens:
        options = [part for part in token.split("/") if part] if "/" in token else [token]
        combos = [combo + [option] for combo in combos for option in options][:400]
    return [" ".join(combo) for combo in combos]


def accept_variants(raw):
    """Every acceptable written form of an answer-key entry, before normalisation."""
    text = norm(raw).strip()
    if text.upper() in FIXED_ANSWERS:
        return [text.upper()]
    text = re.sub(r"\((?:must|note|correct|with capital|spelling)[^)]*\)", " ", text, flags=re.IGNORECASE)
    # Examiner notes in older keys: "MUST STATE ALL THREE", "MUST BE IN ORDER", "ALTERNATIVE FORMS ACCEPTED".
    text = re.sub(r"\bMUST (?:STATE|BE|INCLUDE)\b[A-Z ]*?(?=[a-z0-9(£$]|$)|\bALTERNATIVE FORMS ACCEPTED\b|\b(?:IN )?(?:ANY|EITHER) ORDER\b", " ", text)
    accepted = re.findall(r"\bACCEPT\s+([^\s/]+)", text)
    text = re.sub(r"\bACCEPT\s+[^\s/]+", " ", text)
    text = re.sub(r"\bNOT\b(?!\s+GIVEN)[^/]*", " ", text)
    phrases = [p.strip() for p in re.split(r"//|\s/\s|;|\bOR\b", text) if p.strip()]
    variants = []
    for phrase in phrases:
        for whole in [phrase] + [p for p in phrase.split("/") if p.strip()]:
            for expanded in expand_parentheses(whole):
                for form in expand_slashes(expanded):
                    form = re.sub(r"\s+", " ", form).strip(" ,.;:")
                    if form and form not in variants:
                        variants.append(form)
    for word in accepted:
        for form in list(variants):
            tokens = form.split()
            best = max(range(len(tokens)), key=lambda i: similarity(tokens[i], word), default=None)
            if best is not None and similarity(tokens[best], word) > 0.5:
                swapped = " ".join(tokens[:best] + [word] + tokens[best + 1:])
                if swapped not in variants:
                    variants.append(swapped)
    return variants[:240]


def similarity(a, b):
    from difflib import SequenceMatcher
    return SequenceMatcher(None, a.lower(), b.lower()).ratio()


# --- Question types -----------------------------------------------------------------------------

def letter_options(instructions, answers):
    text = norm(instructions)
    span = re.search(r"\b([A-Z])\s*-\s*([A-Z])\b", text)
    if span and span[1] < span[2]:
        return [chr(c) for c in range(ord(span[1]), ord(span[2]) + 1)]
    listed = re.search(r"\b([A-Z])\s*,\s*([A-Z])(?:\s*,\s*([A-Z]))?(?:\s*,\s*([A-Z]))?\s*,?\s*or\s+([A-Z])\b", text)
    if listed:
        letters = [l for l in listed.groups() if l]
        return [chr(c) for c in range(ord("A"), ord(max(letters)) + 1)]
    used = [a for a in answers if re.fullmatch(r"[A-Z]", a)]
    # An unnumbered list can be the only indication of how far the options
    # go. Include distractors beyond the last correct letter.
    printed = set(re.findall(r"\b[A-P]\b", text))
    top = max(used + ["C"])
    while chr(ord(top) + 1) in printed and all(chr(c) in printed for c in range(ord("A"), ord(top) + 1)):
        top = chr(ord(top) + 1)
    return [chr(c) for c in range(ord("A"), ord(top) + 1)]


def roman_options(instructions, answers):
    span = re.search(r"\bi\s*-\s*([ivx]{1,5})\b", norm(instructions))
    if span and span[1] in ROMAN:
        return ROMAN[:ROMAN.index(span[1]) + 1]
    used = [ROMAN.index(a) for a in answers if a in ROMAN]
    return ROMAN[:max(used + [4]) + 3]


def classify(skill, instructions, answers):
    """Return (type, input kind, options) for a group of questions."""
    s = norm(instructions).lower()
    upper = [a.strip().upper() for a in answers if a]
    letters = all(re.fullmatch(r"[A-Z]", a) for a in upper) and upper
    if upper and all(a in {"YES", "NO", "NOT GIVEN"} for a in upper) and any(a in {"YES", "NO"} for a in upper) or re.search(r"yes.{0,4}no.{0,4}not given", s):
        return "yes-no-not-given", "choice", ["YES", "NO", "NOT GIVEN"]
    if upper and all(a in {"TRUE", "FALSE", "NOT GIVEN"} for a in upper) or re.search(r"true.{0,4}false.{0,4}not given", s):
        return "true-false-not-given", "choice", ["TRUE", "FALSE", "NOT GIVEN"]
    lower = [a.strip().lower() for a in answers if a]
    roman_answers = lower and all(a in ROMAN for a in lower) and any(len(a) > 1 for a in lower)
    headings_rubric = "list of headings" in s or "correct heading" in s
    if roman_answers or (headings_rubric and not letters and all(a in ROMAN for a in lower)):
        return "matching-headings", "choice", roman_options(instructions, lower)
    if re.search(r"(?:choose|circle) (two|three|four|five) letters?\b", s) and (letters or not answers):
        options = letter_options(instructions, upper)
        # The rubric is lower-cased here, so look for the letter range in lower case.
        stated = re.search(r"\b[a-z]\s*-\s*[a-z]\b|\bor\s+[a-z]\b", s)
        return "multiple-choice-multi", "multi", options if len(options) >= 5 or stated else list("ABCDE")
    if letters:
        options = letter_options(instructions, upper)
        if re.search(r"which (paragraph|section)|paragraph[s]? contain|section[s]? contain", s):
            kind = "matching-information"
        elif "ending" in s:
            kind = "matching-sentence-endings"
        elif re.search(r"label the (map|plan)|\bmap\b|\bplan\b", s):
            kind = "map-labelling"
        elif re.search(r"label the diagram|diagram", s):
            kind = "map-labelling" if skill == "listening" else "diagram-labelling"
        elif re.search(r"complete the (summary|notes|table|flow|sentences)", s) and re.search(r"box|list|from [a-l]", s):
            kind = "summary-completion" if "summary" in s else "sentence-completion" if "sentence" in s else "note-completion"
        elif re.search(r"choose the correct letter|circle the|correct answer", s) or (len(options) <= 4 and not re.search(r"match|look at the following|classify|list", s)):
            kind = "multiple-choice"
        else:
            kind = "matching" if skill == "listening" else "matching-features"
        return kind, "choice", options
    for pattern, kind in ((r"flow.?chart", "flow-chart-completion"), (r"complete the table|\btable\b", "table-completion"),
                          (r"complete the form|\bform\b", "form-completion"), (r"complete the notes|\bnotes\b", "note-completion"),
                          (r"summary", "summary-completion"), (r"label the (map|plan)", "map-labelling"),
                          (r"diagram|label", "diagram-labelling"), (r"sentence", "sentence-completion"),
                          (r"answer the questions|short answer|questions below", "short-answer")):
        if re.search(pattern, s):
            if kind == "map-labelling":
                kind = "diagram-labelling"
            return kind, "text", None
    return ("sentence-completion" if skill == "reading" else "note-completion"), "text", None


def word_limit(instructions):
    match = re.search(r"((?:NO MORE THAN|ONE|TWO|THREE|ONLY ONE)[A-Z /]*?(?:WORDS?|NUMBER)[A-Z /]*?)(?:\s+(?:from|for|in)\b|[.]|$)", norm(instructions))
    return re.sub(r"\s+", " ", match[1]).strip() if match else None


# --- Pages and images -------------------------------------------------------------------------------

def ink_blocks(inked, merge):
    """Runs of inked rows, joining gaps shorter than `merge` rows (lines of one paragraph): [(start, end)]."""
    import numpy as np
    blocks = []
    for row in np.flatnonzero(inked):
        if blocks and row - blocks[-1][1] <= merge:
            blocks[-1][1] = row + 1
        else:
            blocks.append([row, row + 1])
    return blocks


def is_footer(ink, block, above):
    """A page number, "→ p. 121" cross-reference or scan watermark at the foot of the page.

    Calibrated on every page of the library: such blocks sit in the bottom 14% of the page, are
    short and narrow, and stand further from the content above than any line spacing (2% or
    more), so the last line of a question list or answer key is never taken for one.
    """
    import numpy as np
    h, w = ink.shape
    start, end = block
    if start / h <= 0.86 or (end - start) / h >= 0.035:
        return False
    cols = np.flatnonzero(ink[start:end].sum(axis=0) > 0)
    span = (cols[-1] - cols[0] + 1) / w if cols.size else 0
    gap = (start - above[1]) / h
    return (span < 0.06 and gap >= 0.02) or (span < 0.40 and gap >= 0.025 and start / h > 0.88)


def content_box(blob):
    """Fractional crop box around the ink on a page, without its printed footer, with a small margin."""
    import numpy as np
    from PIL import Image
    image = Image.open(io.BytesIO(blob)).convert("L")
    width, height = image.size
    small = np.asarray(image.resize((max(1, width // 4), max(1, height // 4))))
    h, w = small.shape
    ink = small < 175
    blocks = ink_blocks(ink.sum(axis=1) > 2, merge=max(1, round(h * 0.008)))
    while len(blocks) > 1 and is_footer(ink, blocks[-1], blocks[-2]):
        blocks.pop()
    if not blocks:
        return width, height, [0, 0, 1, 1]
    top, bottom = blocks[0][0], blocks[-1][1]
    cols = np.flatnonzero(ink[top:bottom].sum(axis=0) > 2)
    if not cols.size:
        return width, height, [0, 0, 1, 1]
    pad = 0.025
    x0 = max(0.0, cols[0] / w - pad)
    x1 = min(1.0, (cols[-1] + 1) / w + pad)
    y0 = max(0.0, top / h - pad)
    y1 = min(1.0, bottom / h + pad)
    return width, height, [round(x0, 4), round(y0, 4), round(x1, 4), round(y1, 4)]


def standardise_widths(pages_meta):
    """Give the pages of a book one crop width, so its text shows at the same size on every page.

    Each crop keeps its own centre and is widened to the book's typical (median) text width;
    pages with wider content keep their own width.
    """
    widths = {}
    for (book, _, variant), meta in pages_meta.items():
        if variant == "full":
            widths.setdefault(book, []).append(meta["crop"][2] - meta["crop"][0])
    typical = {book: sorted(values)[len(values) // 2] for book, values in widths.items()}
    for (book, _, _), meta in pages_meta.items():
        x0, y0, x1, y1 = meta["crop"]
        target = typical.get(book, 0)
        if x1 - x0 < target:
            centre = (x0 + x1) / 2
            x0 = min(max(0.0, centre - target / 2), 1.0 - target)
            meta["crop"] = [round(x0, 4), y0, round(x0 + target, 4), y1]
    return pages_meta


def measure_page(job):
    key, path = job
    width, height, crop = content_box(path.read_bytes())
    return key, {"w": width, "h": height, "crop": crop, "size": path.stat().st_size}


def link_page(source, target):
    """Put a page render in the library without a second copy: a hard link where the disk allows it."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file() and (target.samefile(source) or filecmp.cmp(target, source, shallow=False)):
        return
    target.unlink(missing_ok=True)
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


HEX_GLYPHS = re.compile(r"(?:/G[0-9a-fA-F]{2}){2,}")


def clean_body(book_id, body, method):
    """Repairs the PDF import made to two books' text layers (from tools/import-cambridge.py)."""
    if body is None or method != "embedded":
        return body
    if book_id == "01":
        return HEX_GLYPHS.sub(lambda match: bytes.fromhex(match[0].replace("/G", "")).decode("cp1252", errors="replace"), body)
    if book_id == "02":
        lines = body.splitlines()
        width = max(map(len, lines), default=0)
        if width < 100:
            return body
        start, end = round(width * .42), round(width * .66)

        def ink(column):
            return sum(len(line[column - 2:column + 3].strip()) for line in lines)

        gutter = min(range(start, end), key=lambda column: (ink(column), abs(column - width * .52)))
        if ink(gutter) == 0:
            leaves = ["\n".join(leaf).strip() for leaf in ([line[:gutter] for line in lines], [line[gutter:] for line in lines])]
            return "\n\n".join(leaf for leaf in leaves if leaf)
    return body


class BookPages:
    """The books' page renders and text, laid out by data/sources/catalog.json."""

    def __init__(self, catalog):
        self.catalog = catalog
        self.texts = {}
        self.used = set()
        # A book's pages can be filed under another book's folder ('pageSource' in the catalog).
        BookPages.folders = {b["id"]: b.get("pageSource") or b["id"] for b in catalog["books"]}

    def text(self, book_id):
        if book_id not in self.texts:
            path = BOOK_PAGES / f"{self.folders.get(book_id, book_id)}.text.json"
            rows = json.loads(path.read_text(encoding="utf-8"))["pages"] if path.is_file() else []
            self.texts[book_id] = {(page, variant): (clean_body(book_id, body, method), method)
                                   for page, variant, body, method in rows}
        return self.texts[book_id]

    folders = {}

    @classmethod
    def file(cls, book_id, page, variant):
        return BOOK_PAGES / cls.folders.get(book_id, book_id) / f"{page}{'-prompt' if variant == 'prompt' else ''}.webp"

    def pages(self, book_id, ranges, crops=None, shown=True):
        texts = self.text(book_id)
        result = []
        for start, end in ranges:
            for page in range(start, end + 1):
                variant = "prompt" if str(page) in (crops or {}) else "full"
                if not self.file(book_id, page, variant).is_file():
                    continue
                body, method = texts.get((page, variant), (None, "visual"))
                result.append({"page_number": page, "variant": variant, "body": body, "text_source": method})
                if shown:
                    self.used.add((book_id, page, variant))
        return result

    def section(self, book, test, skill, kind, shown=True):
        material = test.get("skills", {}).get(skill)
        if not material or kind not in material:
            return None, []
        crops = material.get("promptCrop", {}) if kind == "pages" else {}
        row = {"question_count": material.get("questionCount") if kind == "pages" else None,
               "note": material.get("note") if kind == "pages" else None}
        return row, self.pages(book, material[kind], crops, shown)

    def every_page(self):
        """All page renders the catalog mentions: (book, page, variant) -> file."""
        found = {}
        for book in self.catalog["books"]:
            ranges = [r for test in book["tests"] for material in test.get("skills", {}).values()
                      for kind, value in material.items() if kind in ("pages", "answers", "transcript", "examples") for r in value]
            crops = {page for test in book["tests"] for material in test.get("skills", {}).values() for page in material.get("promptCrop", {})}
            for start, end in ranges:
                for page in range(start, end + 1):
                    for variant in ("full", "prompt") if str(page) in crops else ("full",):
                        path = self.file(book["id"], page, variant)
                        if path.is_file():
                            found[book["id"], page, variant] = path
        return found


# --- Building one test ---------------------------------------------------------------------------------

def page_ref(book, page, pages_meta):
    variant = page.get("variant", "full")
    meta = pages_meta.get((book, page["page_number"], variant), {"w": 1273, "h": 1800, "crop": [0, 0, 1, 1]})
    suffix = "-prompt" if variant == "prompt" else ""
    return {"n": page["page_number"], "src": f"pages/{book}/{page['page_number']}{suffix}.webp", **meta}


def resolve_groups(headers, first, last):
    """Pick the finest groups covering first..last; return [(first, last, page index, offset)]."""
    headers = [h for h in headers if first <= h[2] and h[3] <= last]
    unique = {}
    for page_index, offset, a, b in headers:
        unique.setdefault((a, b), (page_index, offset))
    owner = {}
    for number in range(first, last + 1):
        containing = [(b - a, a, b) for (a, b) in unique if a <= number <= b]
        if containing:
            owner[number] = min(containing)[1:]
    groups = {}
    for number, (a, b) in owner.items():
        groups.setdefault((a, b), []).append(number)
    result = []
    for (a, b), numbers in sorted(groups.items()):
        page_index, offset = unique[(a, b)]
        result.append([min(numbers), max(numbers), page_index, offset])
    # Questions no heading covered join a group of their own on the nearest page.
    covered = {n for g in result for n in range(g[0], g[1] + 1)}
    gaps = [n for n in range(first, last + 1) if n not in covered]
    for _, run in itertools.groupby(enumerate(gaps), key=lambda item: item[1] - item[0]):
        run = [n for _, n in run]
        before = [g for g in result if g[1] < run[0]]
        page_index = before[-1][2] if before else (result[0][2] if result else 0)
        result.append([run[0], run[-1], page_index, None])
    return sorted(result)


def split_sections(pages, pattern, count):
    """Find where each part/passage starts: {number: (page index, offset)}."""
    starts = {}
    for index, page in enumerate(pages):
        offset = 0
        for line in norm(page["body"] or "").splitlines(keepends=True):
            match = pattern.match(line)
            if match:
                number = int(digits(match[1]))
                if 1 <= number <= count and number not in starts:
                    starts[number] = (index, offset)
            offset += len(line)
    return starts


PART_LINE = re.compile(r"^\s*(?:PART|SECTION|Part|Section)\s*([1-4IlO])\b")
PASSAGE_LINE = re.compile(r"^\s*(?:READING\s+PASSAGE|Reading\s+Passage|SECTION)\s*([1-4Il])\s*(?:$|Questions)")
SPEND = re.compile(r"sp\s?end\s+about\s+\d+\s+minutes\s+on\s+questions?\s*([0-9IlO]{1,2})\s*(?:-|to|and)\s*([0-9IlO]{1,2})", re.IGNORECASE)


def split_passages(pages, headers, count):
    """Split a Reading paper into passages: [(first question, last question, [page indexes])].

    A passage starts on a page with a 'READING PASSAGE n' or 'SECTION n' heading, or with the
    rubric 'You should spend about 20 minutes on Questions a-b'. Either can be missing or misread
    in a scan, so both count, and prose that resumes right after question pages starts a passage too.
    """
    anchors = {0: None}
    prose = []
    for index, page in enumerate(pages):
        body = norm(page["body"] or "")
        flat = re.sub(r"[ \t]+", " ", body)
        prose.append(sum(1 for line in body.splitlines() if len(line.strip()) > 70))
        for match in SPEND.finditer(flat):
            first, last = int(digits(match[1])), int(digits(match[2]))
            if 1 <= first and first + 4 <= last <= count:
                anchors[index] = (first, last)
        if any(PASSAGE_LINE.match(line) for line in body.splitlines()):
            anchors.setdefault(index, None)
    has_questions = {h[0] for h in headers}
    for index in range(1, len(pages)):
        mentions = re.search(r"reading\s+passage\s*[1-4]", norm(pages[index]["body"] or ""), re.IGNORECASE)
        if (index not in anchors and index - 1 in has_questions and index not in has_questions
                and prose[index] >= 15 and mentions):
            anchors[index] = None
    starts = sorted(anchors)
    blocks = []
    for position, start in enumerate(starts):
        end = starts[position + 1] - 1 if position + 1 < len(starts) else len(pages) - 1
        indexes = list(range(start, end + 1))
        known = anchors[start]
        mine = [h for h in headers if h[0] in indexes]
        if known:
            first, last = known
        elif mine:
            first, last = min(h[2] for h in mine), max(h[3] for h in mine)
        else:
            first = last = None
        blocks.append([first, last, indexes, bool(known)])
    # Blocks without question headings belong to the passage that follows (a heading page before the text).
    merged = []
    for block in blocks:
        if merged and merged[-1][0] is None:
            block[2] = merged.pop()[2] + block[2]
        merged.append(block)
    if merged[-1][0] is None and len(merged) > 1:
        tail = merged.pop()
        merged[-1][2] += tail[2]
    # Make the question ranges continuous from 1 to the last question.
    merged = [block for block in merged if block[0] is not None] or [[1, count, list(range(len(pages))), False]]
    merged.sort(key=lambda block: block[0])
    if count == 40 and len(merged) == 3:
        # Academic papers split 1-13, 14-26, 27-40 (occasionally a question either way). A start taken
        # from question headings alone can be late when the first heading was misread.
        for block, (standard, allowed) in zip(merged, [(1, {1}), (14, {13, 14, 15}), (27, {26, 27, 28})]):
            if not block[3] and block[0] not in allowed:
                block[0] = standard
    merged[0][0] = 1
    for previous, block in zip(merged, merged[1:]):
        if block[0] <= previous[1] or block[0] > previous[1] + 1:
            previous[1] = block[0] - 1
    merged[-1][1] = count
    return [(first, last, indexes) for first, last, indexes, _ in merged if first <= last]


def answer_kind(raw):
    value = primary(raw)
    if not value or " + " in value:
        return None
    if value in ("TRUE", "FALSE") or (value == "NOT GIVEN"):
        return "tf"
    if value in ("YES", "NO"):
        return "yn"
    if re.fullmatch(r"[A-Z]", value):
        return "letter"
    if re.fullmatch(r"[ivx]{1,5}", value) and value in ROMAN:
        return "roman"
    return "text"


def split_by_answer_kind(groups, pages, answers):
    """Split a question group where its answers change kind (a misread heading can merge two groups).

    Yields (first, last, page index, offset, rubric); later runs get no rubric so the answers decide.
    """
    for a, b, page_index, offset in groups:
        text = (pages[page_index]["body"] or "") if pages else ""
        rubric = instructions_after(text, offset) if offset is not None and pages else ""
        runs, start, current = [], a, None
        for n in range(a, b + 1):
            kind = answer_kind(answers.get(str(n), ""))
            # NOT GIVEN belongs to both TRUE/FALSE and YES/NO sets.
            if answers.get(str(n), "").strip().upper().startswith("NOT GIVEN") and current in ("tf", "yn"):
                kind = current
            if kind and current and kind != current:
                runs.append((start, n - 1, current))
                start = n
            if kind:
                current = kind
        runs.append((start, b, current))
        for index, (first, last, _) in enumerate(runs):
            yield first, last, page_index, offset, rubric if index == 0 else ""


def primary(raw):
    """The answer itself when an older key adds a gloss: 'FALSE // F', 'v // Governments and ...'."""
    head = (raw or "").split("//")[0].strip()
    if re.fullmatch(r"[A-Z]|[ivx]{1,5}|TRUE|FALSE|NOT GIVEN|YES|NO", head):
        return head
    return (raw or "").strip()


def build_questions(skill, book, test_id, key, sections, pages, pages_meta, issues):
    """Turn answer keys and page headings into question groups for each part or passage.

    sections: [(number, first question, last question, [page indexes])]
    """
    answers = key.get("answers", {}) if key else {}
    sets = {}
    for group in (key or {}).get("groups", []):
        if group.get("mode") == "either" and len(group["numbers"]) > 1:
            for number in group["numbers"]:
                sets[number] = group["numbers"]
    all_required = {g["numbers"][0] for g in (key or {}).get("groups", []) if g.get("mode") == "all"}

    headers = []
    for index, page in enumerate(pages):
        for offset, a, b in group_headers(page["body"] or ""):
            headers.append((index, offset, a, b))

    built = []
    for number, first, last, page_indexes in sections:
        section_headers = [h for h in headers if h[0] in page_indexes or not page_indexes]
        groups = []
        for a, b, page_index, offset, rubric in split_by_answer_kind(resolve_groups(section_headers, first, last), pages, answers):
            group = build_group(skill, book, test_id, a, b, rubric, answers, sets, all_required, issues)
            group["page"] = pages[page_index]["page_number"] if pages else None
            groups.append(group)
        page_list = [page_ref(book, pages[i], pages_meta) for i in page_indexes] if page_indexes else []
        built.append({"number": number, "first": first, "last": last, "pages": page_list, "groups": groups})
    return built


def letters_only(value):
    """'A or D', 'A, E', 'B/C' -> 'A': the first letter stands for the group's kind of answer."""
    if re.fullmatch(r"[A-Z](?:\s*(?:,|/|&|\bor\b|\band\b)\s*[A-Z])+", value.strip(), re.IGNORECASE) and len(value.strip()) < 20:
        return value.strip()[0].upper()
    return value


def build_group(skill, book, test_id, a, b, rubric, answers, sets, all_required, issues):
    """One question group: its type, answer control, options and questions with accepted answers."""
    # A blank or stray answer ("." on the website) says nothing about the group's kind of answer.
    group_answers = [letters_only(primary(answers.get(str(n), ""))) for n in range(a, b + 1)
                     if " + " not in answers.get(str(n), "") and re.search(r"[A-Za-z0-9]", answers.get(str(n), ""))]
    for n in range(a, b + 1):
        if n in sets:
            group_answers.extend(re.findall(r"\b[A-Z]\b", answers.get(str(n), "").upper()))
    kind, control, options = classify(skill, rubric, group_answers)
    if any(n in sets for n in range(a, b + 1)) and control == "choice" and kind != "matching-headings":
        kind, control = "multiple-choice-multi", "multi"
        if not rubric and len(options) < 5:
            options = list("ABCDE")  # "Choose TWO letters, A-E" is by far the usual form
    questions = []
    for n in range(a, b + 1):
        raw = answers.get(str(n), "")
        question = {"n": n, "key": raw}
        if n in sets:
            question["set"] = sets[n]
        if n in all_required and " + " in raw:
            question["all"] = [accept_variants(piece) for piece in raw.split(" + ")]
            question["accept"] = []
        elif control in ("choice", "multi"):
            value = primary(raw)
            if not value:
                question["accept"] = []
            elif kind == "matching-headings":
                lead = re.match(r"^([ivx]{1,5})\b", value.lower())
                question["accept"] = [lead[1]] if lead and lead[1] in ROMAN else [value.lower()]
            elif kind in ("true-false-not-given", "yes-no-not-given"):
                question["accept"] = [value.upper()]
            elif n in sets:
                question["accept"] = re.findall(r"\b[A-Z]\b", value.upper())
            elif control == "multi" and re.fullmatch(r"[A-Z](?:\s*(?:,|&|\band\b)\s*[A-Z])+", value, re.I):
                # Older tests can require two ticks for a single mark.
                question["all"] = [[letter] for letter in re.findall(r"\b[A-Z]\b", value.upper())]
                question["accept"] = []
            else:
                letters = re.findall(r"\b[A-Z]\b", value.upper())
                # "B or C" on its own: either letter scores.
                question["accept"] = letters if re.search(r"\bor\b|/", value, re.IGNORECASE) else letters[:1]
            question["key"] = value if len(value) < len(raw) else raw
            offered = {str(option).lower() for option in options or []}
            answer = question["accept"][0] if question["accept"] else ""
            if answer and offered and answer.lower() not in offered:
                # The key outranks an option range guessed from a misread rubric: widen the range.
                if re.fullmatch(r"[A-Z]", answer) and all(re.fullmatch(r"[A-Z]", str(o)) for o in options):
                    options = [chr(c) for c in range(ord("A"), ord(max(answer, max(options))) + 1)]
                    offered = {o.lower() for o in options}
                elif kind == "matching-headings" and answer in ROMAN:
                    options = ROMAN[:max(ROMAN.index(answer) + 1, len(options))]
                    offered = set(options)
            if question["accept"] and offered and question["accept"][0].lower() not in offered:
                # Debris from an explanation page, not an answer: leave the question unmarked.
                issues.append(f"{book} {test_id} {skill} Q{n}: key '{raw[:40]}' is not one of the options")
                question["accept"], question["key"] = [], ""
        elif raw and ("(cid:" in raw or len(raw) > 90 or re.search(r"location of answer|paragraph headings|skills tested", raw, re.IGNORECASE)):
            issues.append(f"{book} {test_id} {skill} Q{n}: key looks like page debris, left unmarked")
            question["accept"], question["key"] = [], ""
        else:
            question["accept"] = accept_variants(raw) if raw else []
        if not raw:
            issues.append(f"{book} {test_id} {skill} Q{n}: no answer key")
        questions.append(question)
    return {"first": a, "last": b, "type": kind, "input": control, "options": options,
            "limit": word_limit(rubric) if control == "text" else None,
            "rubric": rubric[:400], "questions": questions}


def listening(source, book, test, key, audio, pages_meta, issues):
    row, pages = source.section(book, test, "listening", "pages")
    if not row:
        return None
    count = row["question_count"] or 40
    starts = split_sections(pages, PART_LINE, 4)
    starts.setdefault(1, (0, 0))
    headers = [(i, o, a, b) for i, p in enumerate(pages) for o, a, b in group_headers(p["body"] or "")]
    if count == 40:
        parts = standard_parts(pages, headers, starts)
        built = build_questions("listening", book, test["id"], key, [tuple(p) for p in parts], pages, pages_meta, issues)
        return listening_result(source, book, test, row, built, audio, pages_meta)
    parts = []
    numbers = sorted(starts)
    for position, number in enumerate(numbers):
        start_index, start_offset = starts[number]
        end_index = starts[numbers[position + 1]][0] if position + 1 < len(numbers) else len(pages) - 1
        mine = [h for h in headers if (h[0], h[1]) >= (start_index, start_offset)
                and (position + 1 >= len(numbers) or (h[0], h[1]) < starts[numbers[position + 1]])]
        firsts = [h[2] for h in mine]
        lasts = [h[3] for h in mine]
        parts.append([number, min(firsts) if firsts else None, max(lasts) if lasts else None,
                      list(range(start_index, end_index + 1))])
    # Fill question ranges: standard split when headings are missing or overlap.
    standard = count == 40 and len(parts) == 4
    for index, part in enumerate(parts):
        if standard:
            part[1], part[2] = index * 10 + 1, index * 10 + 10
        else:
            part[1] = part[1] or (parts[index - 1][2] + 1 if index else 1)
            part[2] = part[2] or (parts[index + 1][1] - 1 if index + 1 < len(parts) and parts[index + 1][1] else count)
    for index in range(1, len(parts)):
        parts[index][1] = max(parts[index][1], parts[index - 1][2] + 1)
    parts[-1][2] = max(parts[-1][2], count) if parts[-1][2] <= count else count
    if len(parts) != 4:
        issues.append(f"{book} {test['id']} listening: found {len(parts)} parts in the question pages")
    built = build_questions("listening", book, test["id"], key, [tuple(p) for p in parts], pages, pages_meta, issues)
    return listening_result(source, book, test, row, built, audio, pages_meta)


def standard_parts(pages, headers, starts):
    """Four parts of ten questions, with each page placed by the question headings it carries."""
    ranges = [(1, 10), (11, 20), (21, 30), (31, 40)]
    membership = []
    current = 0
    for index in range(len(pages)):
        here = {k for k, (a, b) in enumerate(ranges) for h in headers if h[0] == index and not (h[3] < a or h[2] > b) and h[3] - h[2] < 15}
        for number, (page_index, _) in starts.items():
            if page_index == index:
                here.add(number - 1)
        if not here:
            here = {current}
        membership.append(here)
        current = max(here)
    parts = []
    for k, (a, b) in enumerate(ranges):
        indexes = [i for i, here in enumerate(membership) if k in here]
        if indexes:
            indexes = list(range(min(indexes), max(indexes) + 1))
        elif parts and parts[-1][3]:
            indexes = [min(parts[-1][3][-1] + 1, len(pages) - 1)]
        else:
            indexes = [0]
        parts.append([k + 1, a, b, indexes])
    return parts


def listening_result(source, book, test, row, built, audio, pages_meta):
    for part in built:
        recording = audio.get(part["number"])
        if recording:
            part["audio"] = recording
    _, transcript_pages = source.section(book, test, "listening", "transcript")
    _, answer_pages = source.section(book, test, "listening", "answers")
    transcript = "\n".join((p["body"] or "").strip() for p in transcript_pages)
    return {
        "timeLimit": TIME_LIMITS["listening"],
        "questionCount": row["question_count"] or 40,
        "note": row["note"],
        "parts": built,
        "audioComplete": len(audio) >= len(built) and bool(audio),
        "transcript": {"pages": [page_ref(book, p, pages_meta) for p in transcript_pages],
                       "parts": split_transcript(transcript)} if transcript_pages else None,
        "answerPages": [page_ref(book, p, pages_meta) for p in answer_pages],
    }


def split_transcript(text):
    pieces = re.split(r"(?m)^\s*(?:SECTION|PART|Section|Part)\s*([1-4])\b[^\n]*$", norm(text))
    parts = {}
    for index in range(1, len(pieces) - 1, 2):
        number = int(pieces[index])
        parts.setdefault(str(number), pieces[index + 1].strip())
    return parts or ({"all": text.strip()} if text.strip() else {})


def reading(source, book, test, key, pages_meta, issues):
    row, pages = source.section(book, test, "reading", "pages")
    if not row:
        return None
    count = row["question_count"] or 40
    headers = [(i, o, a, b) for i, p in enumerate(pages) for o, a, b in group_headers(p["body"] or "")]
    passages = [[position + 1, first, last, indexes] for position, (first, last, indexes) in enumerate(split_passages(pages, headers, count))]
    if len(passages) != (4 if test["track"] == "general" and len(passages) == 4 else 3) and test["track"] != "general":
        issues.append(f"{book} {test['id']} reading: found {len(passages)} passages")
    built = build_questions("reading", book, test["id"], key, [tuple(p) for p in passages], pages, pages_meta, issues)
    for passage, (_, first, last, indexes) in zip(built, passages):
        question_pages, text_pages = [], []
        for i in indexes:
            body = norm(pages[i]["body"] or "")
            has_header = any(h[0] == i for h in headers)
            numbered = sum(1 for line in body.splitlines()
                           if re.match(rf"^\s*({'|'.join(str(n) for n in range(first, last + 1))})\b(?!\s*(?:%|per|years|people))", line))
            long_lines = sum(1 for line in body.splitlines() if len(line.strip()) > 70)
            is_question = has_header or (numbered >= 3 and long_lines < 18)
            (question_pages if is_question else text_pages).append(i)
        if indexes and indexes[0] not in text_pages:
            text_pages.insert(0, indexes[0])
        if not question_pages:
            question_pages = indexes[-1:]
        passage["textPages"] = [page_ref(book, pages[i], pages_meta) for i in text_pages]
        passage["questionPages"] = [page_ref(book, pages[i], pages_meta) for i in question_pages]
        passage["title"] = passage_title(pages[indexes[0]]["body"] or "", passage["number"])
        passage["text"] = "\n".join((pages[i]["body"] or "").strip() for i in text_pages)
        del passage["pages"]
    _, answer_pages = source.section(book, test, "reading", "answers")
    return {"timeLimit": TIME_LIMITS["reading"], "questionCount": count, "note": row["note"],
            "passages": built, "answerPages": [page_ref(book, p, pages_meta) for p in answer_pages]}


def passage_title(text, number):
    lines = [l.strip() for l in norm(text).splitlines() if l.strip()]
    for index, line in enumerate(lines):
        if re.search(r"reading passage\s*\d\s*(below|on the following)", line, re.IGNORECASE) or re.search(r"which are based on", line, re.IGNORECASE):
            for candidate in lines[index + 1:index + 6]:
                if re.search(r"reading passage|questions|you should|below|on pages?\b|^passage\b", candidate, re.IGNORECASE):
                    continue
                if 3 < len(candidate) < 80 and not re.match(r"^[A-H]\s", candidate):
                    return candidate.strip(" .")
    return f"Reading Passage {number}"


def writing(source, book, test, pages_meta):
    row, pages = source.section(book, test, "writing", "pages")
    if not row:
        return None
    _, examples = source.section(book, test, "writing", "examples")
    tasks = {}
    for index, page in enumerate(pages):
        body = norm(page["body"] or "")
        for match in re.finditer(r"WRITING\s*TASK\s*([12Il])", body, re.IGNORECASE):
            tasks.setdefault(int(digits(match[1])), index)
    if not tasks:
        tasks = {1: 0, 2: len(pages) - 1} if len(pages) > 1 else {1: 0}
    result = []
    order = sorted(tasks)
    for position, number in enumerate(order):
        start = tasks[number]
        end = tasks[order[position + 1]] if position + 1 < len(order) else len(pages)
        indexes = list(range(start, max(end, start + 1)))
        if position + 1 < len(order) and tasks[order[position + 1]] == start:
            indexes = [start]
        text = "\n".join(norm(pages[i]["body"] or "") for i in indexes)
        segment = text
        found = re.search(rf"WRITING\s*TASK\s*{number}(.*?)(?:WRITING\s*TASK\s*{number + 1}|$)", text, re.IGNORECASE | re.DOTALL)
        if found:
            segment = found[1]
        minutes = re.search(r"spend about (\d+) minutes", segment, re.IGNORECASE)
        words = re.search(r"at least (\d+) words", segment, re.IGNORECASE)
        prompt = re.sub(r"\n{3,}", "\n\n", segment).strip()
        result.append({"number": number, "pages": [page_ref(book, pages[i], pages_meta) for i in indexes],
                       "minutes": int(minutes[1]) if minutes else (20 if number == 1 else 40),
                       "minWords": int(words[1]) if words else (150 if number == 1 else 250),
                       "prompt": prompt[:2500]})
    return {"timeLimit": TIME_LIMITS["writing"], "note": row["note"], "tasks": result,
            "samplePages": [page_ref(book, p, pages_meta) for p in examples]}


def typed_writing(book, test, typed, pages_meta, issues):
    """Writing typed in from the book (data/sources/writing.json), for books with no Writing pages."""
    entry = typed.get(f"{book}/{test['id']}")
    if not entry:
        return None
    tasks = []
    for task in entry["tasks"]:
        number = task["number"]
        words = 150 if number == 1 else 250
        # The writing pane already displays the minimum length next to the suggested time.
        paragraphs = [f"<p>{escape(line)}</p>" for line in task["prompt"]]
        chart = next((path for path in sorted(WRITING_CHARTS.glob(f"{book}/{test['id']}-task-{number}.*"))
                      if path.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif")), None)
        item = {"number": number, "html": "", "pages": [], "minutes": 20 if number == 1 else 40, "minWords": words,
                "prompt": " ".join(task["prompt"])}
        graphic = WRITING_CHARTS / book / f"{test['id']}-task-{number}.html"
        if chart:
            picture = f"images/{book}/{test['id']}-task-{number}.webp"
            IMAGE_SOURCES[picture] = chart
            paragraphs.append(f'<p><img alt="" src="{picture}"/></p>')
        elif graphic.is_file():
            # Locally authored tables and vector diagrams are readable at exam zoom levels.
            markup = graphic.read_text(encoding="utf-8").strip()
            if not markup.startswith(("<table", "<svg")) or re.search(
                    r"<(?:script|iframe|object|embed|foreignObject|style|link)\b|\son\w+\s*=|(?:href|src)=['\"](?!#)", markup, re.I):
                raise ValueError(f"Expected a self-contained table or SVG in {graphic}")
            paragraphs.append(f'<div class="task-figure">{markup}</div>')
            item["redrawn"] = True
        if task.get("chart") and not chart and not item.get("redrawn"):
            item["chartMissing"] = True
            issues.append(f"{book} {test['id']} writing: no chart for Task {number}; save it as "
                          f"data/sources/writing/{book}/{test['id']}-task-{number}.png")
        item["html"] = "".join(paragraphs)
        tasks.append(item)
    note = entry.get("note") if any(task.get("redrawn") for task in tasks) else None
    return {"timeLimit": TIME_LIMITS["writing"], "note": note, "source": "typed", "tasks": tasks,
            "samplePages": []}


SPEAKING_NOTES = {
    "adapted": "This book's Speaking tests use an older role-play format, so this is a modern three-part test on the "
               "same topic. The book's original page is under Book pages.",
}


def speaking(source, book, test, pages_meta, typed):
    """Parts 1-3 from data/sources/speaking.json, with the book's Speaking page where there is one."""
    entry = typed.get(f"{book}/{test['id']}")
    if not entry:
        return None
    row, pages = source.section(book, test, "speaking", "pages")
    note = " ".join(filter(None, [row["note"] if row else None, SPEAKING_NOTES.get(entry["source"])])) or None
    parts = [{"number": 1, "topics": entry["part1"], "speak": 5 * 60},
             {"number": 2, "card": entry["part2"], "prepare": 60, "speak": 2 * 60},
             {"number": 3, "topics": entry["part3"], "speak": 5 * 60}]
    return {"timeLimit": TIME_LIMITS["speaking"], "note": note, "source": entry["source"],
            "pages": [page_ref(book, p, pages_meta) for p in pages], "parts": parts}


# --- Tests from the saved website pages ------------------------------------------------------------

def site_images(book, html, issues):
    """Point the page's pictures at their WebP copies (images/<book>/<name>.webp until the test is filed)."""
    def replace(match):
        name = match[1]
        source = WEBSITE / book / "images" / name
        if not source.is_file():
            issues.append(f"{book}: picture {name} is missing from the saved pages")
            return match[0]
        picture = f"images/{book}/{Path(name).stem}.webp"
        IMAGE_SOURCES[picture] = source
        return f'src="{picture}"'
    return re.sub(r'src="images/([^"]+)"', replace, html)


def place_image(source, target):
    """A picture as WebP in the library, made again only when its source changes."""
    if target.is_file() and target.stat().st_mtime >= source.stat().st_mtime:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.suffix.lower() == ".webp":
        shutil.copyfile(source, target)
        return
    from PIL import Image
    with Image.open(source) as image:
        image = image.convert("RGBA") if image.mode in ("P", "LA", "RGBA") else image.convert("RGB")
        image.save(target, "WEBP", quality=82, method=6)


SOURCE_PATH = re.compile(r"^(pages|images)/([^/\"]+)/([^/\"]+)$")
SOURCE_PATH_IN_HTML = re.compile(r'(\bsrc=")(pages|images)/([^/"]+)/([^/"]+)(")')


def file_under(value, folder, placed, skill=None):
    """Give every asset a meaningful test-local name, including images embedded in HTML."""
    figures = {}

    def move(path, label):
        match = SOURCE_PATH.match(path)
        if not match:
            return path
        kind, _, name = match.groups()
        if kind == "images":
            names = figures.setdefault(label, [])
            if name not in names:
                names.append(name)
            number = names.index(name) + 1
            suffix = "" if number == 1 else f"-{number}"
            new = f"{folder}/figures/{label}{suffix}.webp"
        else:
            page, _, extra = name.partition(".")[0].partition("-")
            filename = f"p{int(page):03d}{'-' + extra if extra else ''}.webp"
            new = f"{folder}/pages/{label}-{filename}" if skill else f"{folder}/{filename}"
        if new in placed and placed[new] != path:
            raise ValueError(f"Two different sources for {new}: {path} and {placed[new]}")
        placed[new] = path
        return new

    labels = {"answerPages": "answers", "samplePages": "models", "transcript": "transcript",
              "textPages": "passage", "questionPages": "questions"}
    sections = {"parts": "part", "passages": "passage", "tasks": "task"}

    def visit(item, label):
        if isinstance(item, dict):
            result = {}
            for key, child in item.items():
                if key == "src" and isinstance(child, str):
                    result[key] = move(child, label)
                elif key in sections and isinstance(child, list) and label == skill:
                    result[key] = [visit(part, f"{skill}-{sections[key]}-{part['number']}") for part in child]
                else:
                    result[key] = visit(child, f"{skill}-{labels[key]}" if key in labels else label)
            return result
        if isinstance(item, list):
            return [visit(child, label) for child in item]
        if isinstance(item, str) and 'src="' in item:
            return SOURCE_PATH_IN_HTML.sub(lambda m: m[1] + move(f"{m[2]}/{m[3]}/{m[4]}", label) + m[5], item)
        return item

    return visit(value, skill)


def numbers_in(text):
    """'23-25, 41' -> [23, 24, 25, 41]."""
    numbers = []
    for low, high in re.findall(r"(\d+)(?:-(\d+))?", text):
        numbers.extend(range(int(low), int(high or low) + 1))
    return numbers


def website_skill(book, test, skill, page, audio, issues, fixes=None):
    """A test's Listening or Reading from its saved website page."""
    parsed = WEBSITE_READER["parse_page"](WEBSITE / page["file"], page["skill"])
    where = f"{book['id']} {test['id']} {skill}"
    issues.extend(f"{where} (website): {issue}" for issue in parsed["issues"])
    answers = corrected({str(n): text for n, text in parsed["answers"].items()}, fixes)
    # A correction may have filled a question the page had no answer for.
    issues[:] = [issue for issue in issues if not (issue.startswith(f"{where} (website): questions") and "have no answer" in issue
                 and all(str(n) in answers for n in numbers_in(issue.split("questions", 1)[1])))]
    sets = {n: members for members in parsed["sets"] for n in members}
    sections = []
    for section in parsed["sections"]:
        groups = []
        for group in section["groups"]:
            built = build_group(skill, book["id"], test["id"], group["first"], group["last"], group["rubric"],
                                answers, sets, set(), issues)
            groups.append(built)
        entry = {"number": section["number"], "first": section["first"], "last": section["last"], "groups": groups}
        if skill == "listening":
            entry["html"] = site_images(book["id"], section["html"], issues)
            recording = audio.get(section["number"])
            if recording:
                entry["audio"] = recording
        else:
            entry["textHtml"] = site_images(book["id"], section["textHtml"], issues)
            entry["questionsHtml"] = site_images(book["id"], section["questionsHtml"], issues)
            entry["title"] = section.get("title") or f"Reading Passage {section['number']}"
        sections.append(entry)
    count = max([g["last"] for s in sections for g in s["groups"]] + [0])
    data = {"timeLimit": TIME_LIMITS[skill], "questionCount": count, "note": None, "source": "website"}
    if skill == "listening":
        data["parts"] = sections
        data["audioComplete"] = bool(audio) and all(s.get("audio") for s in sections)
    else:
        data["passages"] = sections
    return data


def website_writing(source, book, test, page, pages_meta, issues):
    """Writing Task 1 and 2 from the saved website page: the task as text, with its chart; the
    book's model answers, where there are any, as pages."""
    tasks = []
    for task in WEBSITE_READER["parse_writing"](WEBSITE / page["file"]):
        number = task["number"]
        words = re.search(r"at least (\d+) words", task["prompt"], re.IGNORECASE)
        tasks.append({"number": number, "html": site_images(book["id"], task["html"], issues), "pages": [],
                      "minutes": 20 if number == 1 else 40,
                      "minWords": int(words[1]) if words else (150 if number == 1 else 250),
                      "prompt": task["prompt"][:2500]})
    if [t["number"] for t in tasks] != [1, 2]:
        issues.append(f"{book['id']} {test['id']} writing (website): found tasks {[t['number'] for t in tasks]}")
    _, examples = source.section(book["id"], test, "writing", "examples")
    return {"timeLimit": TIME_LIMITS["writing"], "note": None, "source": "website", "tasks": tasks,
            "samplePages": [page_ref(book["id"], p, pages_meta) for p in examples]}


def add_book_material(source, book, test, skill, data, pages_meta):
    """Transcript and answer-key pages from the book, next to the website's questions."""
    if skill == "listening":
        _, transcript_pages = source.section(book["id"], test, "listening", "transcript")
        data["transcript"] = {"pages": [page_ref(book["id"], p, pages_meta) for p in transcript_pages],
                              "parts": split_transcript("\n".join((p["body"] or "").strip() for p in transcript_pages))} if transcript_pages else None
    _, answer_pages = source.section(book["id"], test, skill, "answers")
    data["answerPages"] = [page_ref(book["id"], p, pages_meta) for p in answer_pages]
    return data


def words_of(text):
    return set(re.findall(r"[a-z]{5,}", (text or "").lower()))


def check_match(source, book, test, skill, data, issues):
    """Warn when a website page doesn't look like the book test it is filed under."""
    _, pages = source.section(book["id"], test, skill, "pages", shown=False)
    if not pages:
        return
    book_words = words_of(" ".join(p["body"] or "" for p in pages))
    html = " ".join(s.get("html", "") + s.get("textHtml", "") + s.get("questionsHtml", "")
                    for s in data.get("parts", data.get("passages", [])))
    site_words = words_of(re.sub(r"<[^>]+>", " ", html))
    if len(book_words) > 150 and site_words:
        overlap = len(book_words & site_words) / len(site_words)
        if overlap < 0.35:
            issues.append(f"{book['id']} {test['id']} {skill}: the website page shares only {overlap:.0%} of its words "
                          "with the book's pages; check it is filed under the right test")


# --- Keys, corrections and audio -----------------------------------------------------------------

def page_keys(catalog, wanted):
    """Answer keys for the tests read from book pages, from the OCR'd key rows.

    wanted: {(book, test id, skill)}. Uses tools/answer_keys.py to read the rows.
    """
    if not wanted:
        return {}
    reader = run_path(str(ROOT / "tools" / "answer_keys.py"))
    books = {b["id"]: b for b in catalog["books"]}
    keys = {}
    for book_id in sorted({b for b, _, _ in wanted}):
        folder = books[book_id].get("pageSource") or book_id
        extracted = EXTRACTED_KEYS / f"{folder}.json"
        if extracted.is_file():
            tests = json.loads(extracted.read_text(encoding="utf-8"))["tests"]
            for test_id, skills in tests.items():
                for skill, key in skills.items():
                    if (book_id, test_id, skill) in wanted:
                        keys.setdefault(book_id, {}).setdefault(test_id, {})[skill] = key
            continue
        rows_file = KEY_SCANS / folder / "rows.json"
        if not rows_file.is_file():
            continue
        rows_by_page = {int(page): rows for page, rows in json.loads(rows_file.read_text(encoding="utf-8")).items()}
        for test in books[book_id]["tests"]:
            for skill in ("listening", "reading"):
                material = test.get("skills", {}).get(skill)
                if (book_id, test["id"], skill) not in wanted or not material or "answers" not in material:
                    continue
                answer_pages = [p for a, b in material["answers"] for p in range(a, b + 1)]
                if not all(p in rows_by_page for p in answer_pages):
                    continue
                rows = [row for p in answer_pages for row in rows_by_page[p]]
                expected = material.get("questionCount") or 40
                key, _ = reader["assemble"](reader["parse"](rows), test["id"], skill, expected)
                key["method"] = "ocr"
                keys.setdefault(book_id, {}).setdefault(test["id"], {})[skill] = key
    return keys


def load_corrections():
    """{book: {test: {skill: {number: answer}}}} from data/sources/answer-corrections.json."""
    if not CORRECTIONS.is_file():
        return {}
    data = json.loads(CORRECTIONS.read_text(encoding="utf-8"))
    return {book: tests for book, tests in data.items() if not book.startswith("_")}


def corrected(answers, fixes):
    """Answers with the hand fixes applied ({"5": "newspapers"}; an empty string removes a key)."""
    result = dict(answers)
    for number, text in (fixes or {}).items():
        if number.startswith("_"):
            continue
        if text:
            result[str(number)] = text
        else:
            result.pop(str(number), None)
    return result


def load_audio():
    """Each test's recording and where its parts start in it: {(book, test): {part: {src, duration, start}}}."""
    if not AUDIO_MANIFEST.is_file():
        return {}
    manifest = json.loads(AUDIO_MANIFEST.read_text(encoding="utf-8"))
    audio = {}
    for part in manifest["parts"]:
        src = part["file"]
        if (LIBRARY / src).is_file():
            audio.setdefault((part["book"], part["test"]), {})[part["part"]] = {
                "src": src, "duration": part.get("duration"), "start": part.get("start", 0)}
    return audio


def summarise(skill_data, skill):
    if not skill_data:
        return None
    if skill in ("listening", "reading"):
        sections = skill_data["parts"] if skill == "listening" else skill_data["passages"]
        questions = [q for s in sections for g in s["groups"] for q in g["questions"]]
        keyed = sum(1 for q in questions if q["accept"] or q.get("all"))
        summary = {"questions": skill_data["questionCount"], "keyed": keyed}
        if skill == "listening":
            durations = [p["audio"]["duration"] for p in sections if p.get("audio") and p["audio"].get("duration")]
            summary["audio"] = skill_data["audioComplete"]
            summary["duration"] = round(sum(durations), 1) if durations else None
        return summary
    if skill == "writing":
        return {"tasks": len(skill_data["tasks"]), "chartMissing": any(task.get("chartMissing") for task in skill_data["tasks"])}
    return {"parts": len(skill_data["parts"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--skip-images", action="store_true", help="Reuse the page crop boxes from the last build.")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if not CATALOG.is_file():
        raise SystemExit(f"Missing {CATALOG.relative_to(ROOT)}.")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    for book in catalog["books"]:
        book["tests"] = [test for test in book["tests"] if test["track"] == "academic"]
    typed_speaking = json.loads(SPEAKING.read_text(encoding="utf-8")) if SPEAKING.is_file() else {}
    typed = json.loads(TYPED_WRITING.read_text(encoding="utf-8")) if TYPED_WRITING.is_file() else {}
    source = BookPages(catalog)
    site_index = json.loads((WEBSITE / "index.json").read_text(encoding="utf-8")) if (WEBSITE / "index.json").is_file() else {"pages": []}
    site_pages = {(p["book"], Path(p["file"]).stem): p for p in site_index["pages"]}
    LIBRARY.mkdir(parents=True, exist_ok=True)

    # Crop boxes for every page render, measured once and kept while the file is unchanged.
    known = {}
    if PAGE_META.is_file():
        for key, value in json.loads(PAGE_META.read_text(encoding="utf-8")).items():
            book, page, variant = key.split("|")
            known[(book, int(page), variant)] = value
    every = source.every_page()
    todo = [] if args.skip_images else [(key, path) for key, path in every.items()
                                         if known.get(key, {}).get("size") != path.stat().st_size]
    if todo:
        print(f"Measuring {len(todo)} page renders...", flush=True)
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for key, value in pool.map(measure_page, todo, chunksize=16):
                known[key] = value
    pages_meta = standardise_widths({key: dict(value) for key, value in known.items() if key in every})

    audio = load_audio()
    issues = []
    page_based = set()
    for book in catalog["books"]:
        for test in book["tests"]:
            for skill in ("listening", "reading"):
                name = test.get("website", {}).get(skill)
                if not (name and (book["id"], name) in site_pages) and skill in test.get("skills", {}):
                    page_based.add((book["id"], test["id"], skill))
    keys = page_keys(catalog, page_based)
    corrections = load_corrections()
    for book_id, tests in corrections.items():
        for test_id, skills in tests.items():
            for skill, fixes in skills.items():
                key = keys.get(book_id, {}).get(test_id, {}).get(skill)
                if key:
                    key["answers"] = corrected(key.get("answers", {}), fixes)

    index = {"schema": SCHEMA_VERSION, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "questionTypes": TYPE_LABELS, "timeLimits": TIME_LIMITS, "books": []}
    placed = {}  # library path of each page and picture -> its path before filing
    for book in catalog["books"]:
        book_id = book["id"]
        if not book["tests"]:
            continue
        entry = {"id": book_id, "title": book["title"], "note": book.get("note"), "tests": []}
        for test in book["tests"]:
            data = {}
            test_audio = audio.get((book_id, test["id"]), {})
            for skill in ("listening", "reading"):
                name = test.get("website", {}).get(skill)
                page = site_pages.get((book_id, name)) if name else None
                if page:
                    result = website_skill(book, test, skill, page, test_audio, issues,
                                           corrections.get(book_id, {}).get(test["id"], {}).get(skill))
                    result = add_book_material(source, book, test, skill, result, pages_meta)
                    check_match(source, book, test, skill, result, issues)
                elif skill == "listening":
                    result = listening(source, book_id, test, keys.get(book_id, {}).get(test["id"], {}).get("listening"),
                                       test_audio, pages_meta, issues)
                else:
                    result = reading(source, book_id, test, keys.get(book_id, {}).get(test["id"], {}).get("reading"),
                                     pages_meta, issues)
                if result and (book_id, test["id"], skill) in page_based:
                    result["source"] = "book"
                    result["note"] = " ".join(filter(None, [result.get("note"), "Shown as the book's pages; the answer key was read from a scan, so check any surprising mark against the key pages."]))
                data[skill] = result
            name = test.get("website", {}).get("writing")
            page = site_pages.get((book_id, name)) if name else None
            data["writing"] = (website_writing(source, book, test, page, pages_meta, issues) if page
                               else writing(source, book_id, test, pages_meta) or typed_writing(book_id, test, typed, pages_meta, issues))
            data["speaking"] = speaking(source, book_id, test, pages_meta, typed_speaking)
            folder = f"books/{book_id}/{test['id']}"
            summary = {"id": test["id"], "title": test["title"], "track": test["track"], "folder": folder}
            for skill in SKILLS:
                if not data.get(skill):
                    continue
                module = {"schema": SCHEMA_VERSION, "book": book_id, "bookTitle": book["title"], "test": test["id"],
                          "title": test["title"], **file_under(data[skill], folder, placed, skill)}
                target = LIBRARY / folder / f"{skill}.js"
                target.parent.mkdir(parents=True, exist_ok=True)
                write_data(target, module, f'.tests["{folder}/{skill}"]')
                summary[skill] = summarise(data[skill], skill)
            if any(skill in summary for skill in SKILLS):
                entry["tests"].append(summary)
        index["books"].append(entry)

    # The pages and pictures the library shows: pages as hard links to the renders, pictures as WebP.
    for new, old in placed.items():
        kind, book, name = old.split("/")
        if kind == "pages":
            page, _, variant = Path(name).stem.partition("-")
            key = (book, int(page), "prompt" if variant == "prompt" else "full")
            link_page(every.get(key) or source.file(*key), LIBRARY / new)
        else:
            place_image(IMAGE_SOURCES[old], LIBRARY / new)
    samples = writing_samples()
    if samples:
        index["samples"] = samples
    # Only replace generated files. A rebuild must never sweep away a user's material.
    PAGE_META.write_text(json.dumps({f"{b}|{p}|{v}": m for (b, p, v), m in known.items()}), encoding="utf-8")

    write_data(LIBRARY / "index.js", index, ".index")
    keyed = [(b["id"], t["id"], s, t[s]) for b in index["books"] for t in b["tests"] for s in ("listening", "reading") if s in t]
    complete = sum(1 for *_, s in keyed if s["keyed"] >= s["questions"])
    unheard = [(b["id"], t["id"]) for b in index["books"] for t in b["tests"] if "listening" in t and not t["listening"]["audio"]]
    lines = [f"Library built {index['generated']}",
             f"{len(index['books'])} books, {sum(len(b['tests']) for b in index['books'])} tests, "
             f"{sum(path.startswith('pages/') for path in placed.values())} pages, "
             f"{sum(path.startswith('images/') for path in placed.values())} figures",
             f"Answer keys complete for {complete} of {len(keyed)} Listening/Reading sections", ""]
    lines += [f"{b} {t} {s}: {v['keyed']}/{v['questions']} keyed" for b, t, s, v in keyed if v["keyed"] < v["questions"]]
    lines += [f"{b} {t} listening: no recording in books/{b}/{t}/listening.webm" for b, t in unheard]
    lines += [""] + issues
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:4]))
    print(f"Report: {REPORT.relative_to(ROOT)} ({len(issues)} notes)")
    bundled = run_path(str(ROOT / "tools" / "bundle_web.py"), run_name="bundle_web")["build"]()
    print("App bundle for opening web/index.html from disk: " + ("rebuilt" if bundled else "up to date"))


def writing_samples():
    """The Writing samples: samples/writing.js and each Task 1 figure, from data/sources/writing-samples."""
    source = WRITING_SAMPLES / "samples.json"
    if not source.is_file():
        return None
    from PIL import Image
    data = json.loads(source.read_text(encoding="utf-8"))
    for sample in data["task1"]:
        figure = WRITING_SAMPLES / sample["figure"]
        target = f"samples/task-1/{sample['id']:02d}.webp"
        link_page(figure, LIBRARY / target)
        with Image.open(figure) as image:
            sample["figure"] = {"src": target, "w": image.width, "h": image.height}
    write_data(LIBRARY / "samples" / "writing.js", {"schema": SCHEMA_VERSION, **data}, '.tests["samples/writing"]')
    return {"writing": {"task1": len(data["task1"]), "task2": len(data["task2"])}}


def write_data(target, data, slot):
    """Write data as a script that stores it in window.IELTS_LIBRARY<slot>.

    The app runs the script when it is opened straight from disk, and otherwise reads the JSON
    after ' = ' (see read_data). U+2028 and U+2029 are escaped: valid in JSON, they end a line in
    older JavaScript engines.
    """
    payload = json.dumps(data, ensure_ascii=False, indent=2).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    script = f"(window.IELTS_LIBRARY = window.IELTS_LIBRARY || {{ tests: {{}} }}){slot} = {payload};\n"
    if target.is_file() and target.read_text(encoding="utf-8") == script:
        return
    temp = target.with_suffix(".js.tmp")
    temp.write_text(script, encoding="utf-8")
    temp.replace(target)


def read_data(path):
    """The data in a library script written by write_data."""
    text = Path(path).read_text(encoding="utf-8")
    start = text.index(" = ", text.index("})")) + 3
    return json.loads(text[start:text.rindex(";")])


WEBSITE_READER = run_path(str(ROOT / "tools" / "website.py"))

if __name__ == "__main__":
    main()
