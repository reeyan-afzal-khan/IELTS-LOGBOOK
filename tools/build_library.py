"""Build the practice library the app reads (data/library) from the Cambridge sources.

Inputs
  data/cambridge/library.sqlite              page text and page images (tools/import-cambridge.py)
  data/cambridge/answer-keys/<book>.json     extracted answer keys (tools/answer_keys.py)
  data/cambridge/answer-keys/corrections.json  hand fixes, applied last
  data/library/audio/manifest.json           organised recordings (tools/organize_audio.py)

Outputs (plain files, safe to read and edit by hand; rebuilt on every run)
  data/library/index.json                    every book and test, with what is available
  data/library/tests/<book>/<test>.json      one file per test: parts, passages, questions, answers
  data/library/pages/<book>/<page>.webp      page images; crop boxes are stored in the test files
  data/library/report.txt                    gaps and checks worth reviewing

Each JSON file also gets a .js twin holding the same data as a script, which the app reads when
web/index.html is opened straight from disk (browsers refuse fetch() for local files). The run
ends by refreshing the app bundle for that case (tools/bundle_web.py).

Usage: python tools/build_library.py [--skip-images]
"""

import argparse
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
import io
import itertools
import json
from pathlib import Path
import re
from runpy import run_path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
CAMBRIDGE = ROOT / "data" / "cambridge"
SQLITE = CAMBRIDGE / "library.sqlite"
KEYS = CAMBRIDGE / "answer-keys"
CORRECTIONS = KEYS / "corrections.json"
LIBRARY = ROOT / "data" / "library"
AUDIO_MANIFEST = LIBRARY / "audio" / "manifest.json"
SCHEMA_VERSION = 1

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
        return [chr(c) for c in range(ord(min(letters)), ord(max(letters)) + 1)]
    used = [a for a in answers if re.fullmatch(r"[A-Z]", a)]
    top = max(used + ["C"])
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
    if re.search(r"choose (two|three|four)\b", s) and (letters or not answers):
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


def export_page(job):
    book, page, variant, blob, target = job
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.is_file() or target.stat().st_size != len(blob):
        target.write_bytes(blob)
    width, height, crop = content_box(blob)
    return (book, page, variant), {"w": width, "h": height, "crop": crop}


class Source:
    """Read access to the imported Cambridge material."""

    def __init__(self, path):
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row

    def books(self):
        return self.db.execute("SELECT * FROM books ORDER BY ordinal").fetchall()

    def tests(self, book):
        return self.db.execute("SELECT * FROM tests WHERE book_id = ? ORDER BY ordinal", (book,)).fetchall()

    def section(self, book, test, skill, kind):
        row = self.db.execute("SELECT * FROM sections WHERE book_id = ? AND test_id = ? AND skill = ? AND kind = ?",
                              (book, test, skill, kind)).fetchone()
        if not row:
            return None, []
        pages = self.db.execute("""
            SELECT p.page_number, p.variant, p.body, p.text_source FROM section_pages sp
            JOIN pages p ON p.id = sp.page_id WHERE sp.section_id = ? ORDER BY sp.position""", (row["id"],)).fetchall()
        return row, [dict(page) for page in pages]

    def resources(self, book):
        result = []
        for row in self.db.execute("SELECT * FROM sections WHERE book_id = ? AND kind = 'resource' ORDER BY ordinal", (book,)):
            pages = self.db.execute("""
                SELECT p.page_number, p.variant FROM section_pages sp JOIN pages p ON p.id = sp.page_id
                WHERE sp.section_id = ? ORDER BY sp.position""", (row["id"],)).fetchall()
            result.append((row, [dict(page) for page in pages]))
        return result

    def image_jobs(self):
        for row in self.db.execute("""
            SELECT DISTINCT p.book_id, p.page_number, p.variant, p.image FROM pages p
            JOIN section_pages sp ON sp.page_id = p.id"""):
            suffix = "-prompt" if row["variant"] == "prompt" else ""
            yield (row["book_id"], row["page_number"], row["variant"], row["image"],
                   LIBRARY / "pages" / row["book_id"] / f"{row['page_number']}{suffix}.webp")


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
            group_answers = [primary(answers.get(str(n), "")) for n in range(a, b + 1) if " + " not in answers.get(str(n), "")]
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
                    else:
                        question["accept"] = re.findall(r"\b[A-Z]\b", value.upper())[:1]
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
            groups.append({"first": a, "last": b, "page": pages[page_index]["page_number"] if pages else None,
                           "type": kind, "input": control, "options": options,
                           "limit": word_limit(rubric) if control == "text" else None,
                           "rubric": rubric[:400], "questions": questions})
        page_list = [page_ref(book, pages[i], pages_meta) for i in page_indexes] if page_indexes else []
        built.append({"number": number, "first": first, "last": last, "pages": page_list, "groups": groups})
    return built


def listening(source, book, test, key, audio, pages_meta, issues):
    row, pages = source.section(book, test["id"], "listening", "pages")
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
    _, transcript_pages = source.section(book, test["id"], "listening", "transcript")
    _, answer_pages = source.section(book, test["id"], "listening", "answers")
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
    row, pages = source.section(book, test["id"], "reading", "pages")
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
    _, answer_pages = source.section(book, test["id"], "reading", "answers")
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
    row, pages = source.section(book, test["id"], "writing", "pages")
    if not row:
        return None
    _, examples = source.section(book, test["id"], "writing", "examples")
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


CUE_BOILERPLATE = re.compile(r"will have to talk|about the topic for|one to two minutes|minute to think|think about what|going to say|make some notes|help you if you wish|^\s*you\s*$|^\s*minutes\.\s*you\s*$", re.IGNORECASE)


def cue_card(text):
    """The Part 2 task card without the printed side note about timing and notes."""
    kept = []
    for line in text.splitlines():
        left = re.split(r"\s{6,}", line.strip())[0] if re.search(r"\S\s{6,}\S", line) else line
        if CUE_BOILERPLATE.search(left):
            continue
        kept.append(left.rstrip())
    return "\n".join(kept)


# OCR reads "PART 1" as "PART i", "Parti" or "PART l", so accept those for the digit 1.
SPEAKING_PART = re.compile(r"(?m)^\s*(?i:PART)\s*([1-3Iil])(?![A-Za-z0-9])[^\n]*$")
CUE_START = re.compile(r"(?m)^\s*Describe\b")
DISCUSSION_START = re.compile(r"(?mi)^[^\n]*\btopics\s*:|^\s*Discussion\b|^\s*Example questions")
RUNNING_HEAD = re.compile(r"(?mi)^\s*speaking\s*$")


def speaking_sections(text):
    """Split the Speaking pages into {part number: text}, by the PART headings or, failing that, by layout."""
    pieces = SPEAKING_PART.split(text)
    sections = {}
    for index in range(1, len(pieces) - 1, 2):
        sections.setdefault(int(digits(pieces[index])), pieces[index + 1])
    if sections:
        return sections
    # Some text layers lose the headings. Part 2 is the cue card ("Describe ..."), and
    # Part 3 starts at the discussion topics after it.
    cue = CUE_START.search(text)
    if not cue:
        return {}
    discussion = DISCUSSION_START.search(text, cue.end())
    end = discussion.start() if discussion else len(text)
    sections = {1: RUNNING_HEAD.sub("", text[:cue.start()]), 2: text[cue.start():end]}
    if discussion:
        sections[3] = text[discussion.start():]
    return sections


def speaking(source, book, test, pages_meta):
    row, pages = source.section(book, test["id"], "speaking", "pages")
    if not row:
        return None
    text = "\n".join(norm(p["body"] or "") for p in pages)
    parts = []
    for number, body in sorted(speaking_sections(text).items()):
        if number not in (1, 2, 3):
            continue
        if number == 2:
            body = cue_card(body)
        # Drop the printed page numbers ("23", "-28-") that end up after the last part.
        lines = [line.rstrip() for line in body.strip().splitlines() if not re.fullmatch(r"\W*\d{1,3}\W*", line)]
        parts.append({"number": number, "text": re.sub(r"\n{3,}", "\n\n", "\n".join(lines).strip())[:2500]})
    timings = {1: {"speak": 5 * 60}, 2: {"prepare": 60, "speak": 2 * 60}, 3: {"speak": 5 * 60}}
    for part in parts:
        part.update(timings.get(part["number"], {}))
    return {"timeLimit": TIME_LIMITS["speaking"], "note": row["note"],
            "pages": [page_ref(book, p, pages_meta) for p in pages], "parts": parts}


# --- Keys, corrections and audio -----------------------------------------------------------------

TRANSCRIBED = KEYS / "transcribed.txt"


def load_transcribed(path):
    """Hand-checked keys: '== <book> <test> <skill>' then '<n> answer', '<a>-<b> either X Y', '<n> all a + b'."""
    result, current = {}, None
    for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        header = re.match(r"^==\s*(\S+)\s+(\S+)\s+(listening|reading)\s*$", line)
        if header:
            current = {"answers": {}, "groups": [], "replace": True, "checked": True}
            result.setdefault(header[1], {}).setdefault(header[2], {})[header[3]] = current
            continue
        if current is None:
            raise ValueError(f"{path.name} line {number}: answer before any '==' heading")
        either = re.match(r"^(\d+)-(\d+)\s+either\s+(.+)$", line)
        if either:
            numbers = list(range(int(either[1]), int(either[2]) + 1))
            items = [item.strip() for item in either[3].split(";")] if ";" in either[3] else either[3].split()
            if len(items) != len(numbers):
                raise ValueError(f"{path.name} line {number}: {len(items)} answers for {len(numbers)} questions")
            for n, item in zip(numbers, items):
                current["answers"][str(n)] = item
            current["groups"].append({"numbers": numbers, "mode": "either"})
            continue
        together = re.match(r"^(\d+)\s+all\s+(.+)$", line)
        if together:
            current["answers"][together[1]] = " + ".join(part.strip() for part in together[2].split("+"))
            current["groups"].append({"numbers": [int(together[1])], "mode": "all"})
            continue
        single = re.match(r"^(\d+)\s+(.+)$", line)
        if not single:
            raise ValueError(f"{path.name} line {number}: can't read '{raw}'")
        current["answers"][single[1]] = single[2].strip()
    return result


def apply_fixes(keys, fixes):
    for book, tests in fixes.items():
        if book.startswith("_"):
            continue
        for test_id, skills in tests.items():
            if test_id.startswith("_"):
                continue
            for skill, fix in skills.items():
                if skill.startswith("_"):
                    continue
                entry = keys.setdefault(book, {}).setdefault(test_id, {}).setdefault(skill, {"answers": {}, "groups": []})
                if fix.get("replace"):
                    entry["answers"] = {}
                    entry["groups"] = []
                entry["answers"].update({str(n): text for n, text in fix.get("answers", {}).items()})
                if "groups" in fix:
                    entry["groups"] = fix["groups"]
                entry["corrected"] = True
                if fix.get("checked"):
                    entry["checked"] = True


def load_keys():
    keys = {}
    for path in sorted(KEYS.glob("*.json")):
        if path.name == "corrections.json":
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        keys[data["book"]] = data["tests"]
    if TRANSCRIBED.is_file():
        apply_fixes(keys, load_transcribed(TRANSCRIBED))
    if CORRECTIONS.is_file():
        apply_fixes(keys, json.loads(CORRECTIONS.read_text(encoding="utf-8")))
    return keys


def load_audio():
    if not AUDIO_MANIFEST.is_file():
        return {}
    manifest = json.loads(AUDIO_MANIFEST.read_text(encoding="utf-8"))
    audio = {}
    for part in manifest["parts"]:
        if (LIBRARY / "audio" / part["file"]).is_file():
            audio.setdefault((part["book"], part["test"]), {})[part["part"]] = {
                "src": f"audio/{part['file']}", "duration": part.get("duration")}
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
        return {"tasks": len(skill_data["tasks"])}
    return {"parts": len(skill_data["parts"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--skip-images", action="store_true", help="Reuse crop boxes from the last build.")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if not SQLITE.is_file():
        raise SystemExit("Missing data/cambridge/library.sqlite. Run tools/import-cambridge.py first.")
    source = Source(SQLITE)
    LIBRARY.mkdir(parents=True, exist_ok=True)

    meta_file = LIBRARY / "pages" / "pages.json"
    pages_meta = {}
    if args.skip_images and meta_file.is_file():
        for key, value in json.loads(meta_file.read_text(encoding="utf-8")).items():
            book, page, variant = key.split("|")
            pages_meta[(book, int(page), variant)] = value
    else:
        jobs = list(source.image_jobs())
        print(f"Exporting {len(jobs)} page images...", flush=True)
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for key, value in pool.map(export_page, jobs, chunksize=16):
                pages_meta[key] = value
        pages_meta = standardise_widths(pages_meta)
        meta_file.parent.mkdir(parents=True, exist_ok=True)
        meta_file.write_text(json.dumps({f"{b}|{p}|{v}": m for (b, p, v), m in pages_meta.items()}), encoding="utf-8")

    keys = load_keys()
    audio = load_audio()
    issues = []
    index = {"schema": SCHEMA_VERSION, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "questionTypes": TYPE_LABELS, "timeLimits": TIME_LIMITS, "books": [], "resources": []}
    for book in source.books():
        book_id = book["id"]
        tests = source.tests(book_id)
        resources = []
        for row, pages in source.resources(book_id):
            resources.append({"id": f"{book_id}-resource-{row['ordinal'] + 1}", "title": row["title"], "kind": row["resource_kind"],
                              "pages": [page_ref(book_id, p, pages_meta) for p in pages]})
        if not tests:
            index["resources"].append({"book": book_id, "title": book["title"], "items": resources})
            continue
        entry = {"id": book_id, "title": book["title"], "note": book["note"], "tests": [], "resources": resources}
        for test in tests:
            test_keys = keys.get(book_id, {}).get(test["id"], {})
            data = {"schema": SCHEMA_VERSION, "book": book_id, "bookTitle": book["title"], "id": test["id"],
                    "title": test["title"], "track": test["track"]}
            data["listening"] = listening(source, book_id, test, test_keys.get("listening"),
                                          audio.get((book_id, test["id"]), {}), pages_meta, issues)
            data["reading"] = reading(source, book_id, test, test_keys.get("reading"), pages_meta, issues)
            data["writing"] = writing(source, book_id, test, pages_meta)
            data["speaking"] = speaking(source, book_id, test, pages_meta)
            data = {k: v for k, v in data.items() if v is not None}
            target = LIBRARY / "tests" / book_id / f"{test['id']}.json"
            target.parent.mkdir(parents=True, exist_ok=True)
            write_data(target, data, f'.tests["{book_id}/{test["id"]}"]')
            summary = {"id": test["id"], "title": test["title"], "track": test["track"],
                       "file": f"tests/{book_id}/{test['id']}.json"}
            for skill in ("listening", "reading", "writing", "speaking"):
                value = summarise(data.get(skill), skill)
                if value:
                    summary[skill] = value
            entry["tests"].append(summary)
        index["books"].append(entry)

    write_data(LIBRARY / "index.json", index, ".index")
    keyed = [(b["id"], t["id"], s, t[s]) for b in index["books"] for t in b["tests"] for s in ("listening", "reading") if s in t]
    complete = sum(1 for *_, s in keyed if s["keyed"] >= s["questions"])
    lines = [f"Library built {index['generated']}",
             f"{len(index['books'])} books, {sum(len(b['tests']) for b in index['books'])} tests",
             f"Answer keys complete for {complete} of {len(keyed)} Listening/Reading sections", ""]
    lines += [f"{b} {t} {s}: {v['keyed']}/{v['questions']} keyed" for b, t, s, v in keyed if v["keyed"] < v["questions"]]
    lines += [""] + issues
    (LIBRARY / "report.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:4]))
    print(f"Report: {(LIBRARY / 'report.txt').relative_to(ROOT)} ({len(issues)} notes)")
    bundled = run_path(str(ROOT / "tools" / "bundle_web.py"), run_name="bundle_web")["build"]()
    print("App bundle for opening web/index.html from disk: " + ("rebuilt" if bundled else "up to date"))


def write_data(target, data, slot):
    """Write data as JSON, and as a script that stores it in window.IELTS_LIBRARY<slot>.

    The script copy is what the app reads when it is opened straight from disk.
    """
    target.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    # U+2028 and U+2029 are valid in JSON but end a line in older JavaScript engines.
    compact = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    script = f"(window.IELTS_LIBRARY = window.IELTS_LIBRARY || {{ tests: {{}} }}){slot} = {compact};\n"
    target.with_suffix(".js").write_text(script, encoding="utf-8")


if __name__ == "__main__":
    main()
