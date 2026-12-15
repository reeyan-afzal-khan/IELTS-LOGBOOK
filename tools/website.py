"""Read the saved website test pages (data/sources/website, from tools/fetch_site.py).

Each page is turned into the sections of one test (Listening parts or Reading passages)
as clean HTML, with the answer places marked for the app:

    <span class="q-slot" data-q="7"></span>        a gap in the text: the answer box goes here
    <span class="q-opt" data-q="11" data-v="A"></span>   a printed option: a radio button goes here
    <span class="q-ctl" data-q="14"></span>        the answer control for a question without a gap

plus each question group's number range and rubric, and the answer key printed under
"Show Answers". tools/build_library.py classifies the groups and builds the questions.

Usage (to check the pages): python tools/website.py [book ...]
"""

import json
from pathlib import Path
import re
import sys

from bs4 import BeautifulSoup, Comment, NavigableString, Tag

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "data" / "sources" / "website"

KEEP = {"p", "br", "strong", "b", "em", "i", "u", "sub", "sup", "ul", "ol", "li", "table", "thead", "tbody",
        "tfoot", "tr", "th", "td", "caption", "img", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr", "span", "div"}
DROP = {"script", "style", "audio", "video", "source", "button", "noscript", "iframe", "form", "svg", "figcaption"}
BLOCKS = {"p", "ul", "ol", "table", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr", "div", "figure", "img"}
DASH = r"\s*(?:-|–|—|to|and|&)\s*"
GROUP_HEAD = re.compile(rf"^\W{{0,3}}(?:(?:part|section)\s*\d\s*[:.\-–\s]*)?questions?\s+(\d{{1,2}})(?:{DASH}(\d{{1,2}}))?(?!\d)", re.IGNORECASE)
SECTION_HEAD = re.compile(r"^\W{0,3}(part|section|reading\s+passage)\s*(\d)\b", re.IGNORECASE)
SPEND = re.compile(rf"spend about \d+ minutes on questions?\s*(\d{{1,2}}){DASH}(\d{{1,2}})", re.IGNORECASE)
# "Read the text below and answer Questions 23-27": introduces a text, not a question group.
INTRO = re.compile(rf"read the (?:text|passage|advertisements?|information|extract)s?\b[^.]{{0,40}}answer questions?\s*(\d{{1,2}}){DASH}(\d{{1,2}})", re.IGNORECASE)
# A rubric that names its questions without a heading: "In boxes 1-7 ...", "(Questions 28-31)".
RUBRIC_RANGE = re.compile(rf"(?:boxes|questions?)\s*\(?(\d{{1,2}}){DASH}(\d{{1,2}})(?!\d)", re.IGNORECASE)
INSTRUCTION = re.compile(r"\b(?:write|choose|complete|match|look at|answer|label|classify|which)\b", re.IGNORECASE)
STEM = re.compile(r"^\s*\(?(\d{1,2})\s*[.):]?(?=\s|$|[A-Z‘'\"“(])")
GAP_RUN = re.compile(r"(?:…|\.{3,}|_{3,}|·{3,})[….·_\s]*")
NUMBER_BEFORE = re.compile(r"\(?\s*(\d{1,2})\s*\)?\s*[:.]?\s*$")
ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv"]
SITE_INDEX = re.compile(r"Cambridge IELTS Tests? 1 to \d+", re.I)


def text_of(node):
    return re.sub(r"\s+", " ", node.get_text(" ", strip=True) if isinstance(node, Tag) else str(node)).strip()


# --- Answer key ------------------------------------------------------------------------------------

def split_answers(html):
    """(question HTML, answer HTML): the key follows the site's 'Show Answers' button."""
    marker = re.search(r'<input[^>]*type="hidden"', html)
    if not marker:
        marker = re.search(r'<button[^>]*bg-showmore', html)
    if not marker:
        return html, ""
    return html[:marker.start()], html[marker.start():]


def parse_answers(html):
    soup = BeautifulSoup(html, "html.parser")
    for node in soup.select("input, button"):
        node.decompose()
    answers = {}
    lists = soup.select("ol")
    if lists and sum(len(o.find_all("li", recursive=False)) for o in lists) >= 10:
        number = 0
        for ol in lists:
            start = ol.get("start")
            if start and str(start).isdigit():
                number = int(start) - 1
            for li in ol.find_all("li", recursive=False):
                number += 1
                answers[number] = text_of(li)
        return answers
    text = soup.get_text("\n")
    for line in text.splitlines():
        line = line.strip().replace(" ", " ")
        if not line:
            continue
        pair = re.match(rf"^(?:Q\.?\s*)?(\d{{1,2}}){DASH}(\d{{1,2}})\s*[.):\-–]?\s*(.+)$", line)
        if pair and int(pair[2]) - int(pair[1]) in (1, 2):
            numbers = list(range(int(pair[1]), int(pair[2]) + 1))
            parts = [p for p in re.split(r"\s*(?:,|&|\band\b|\bor\b|\s)\s*", pair[3]) if p]
            if len(parts) == len(numbers) and all(re.fullmatch(r"[A-Za-z]", p) for p in parts):
                for n in numbers:
                    answers.setdefault(n, " or ".join(parts))
                continue
        single = re.match(r"^(?:Q\.?\s*)?(\d{1,2})\s*[.):\-–]?\s*(\S.*)$", line)
        if single and 1 <= int(single[1]) <= 45:
            answers.setdefault(int(single[1]), single[2].strip())
    return answers


def answer_sets(answers):
    """Questions answered in any order ('A or D' twice, 'A, E' twice) -> [[15, 16], ...]."""
    def letters(value):
        found = re.findall(r"\b[A-Z]\b", value.upper())
        rest = re.sub(r"\b[A-Za-z]\b|\bor\b|\band\b|[,&/;\s]", "", value, flags=re.IGNORECASE)
        return found if len(found) >= 2 and not rest else None

    sets, n = [], 1
    numbers = sorted(answers)
    while numbers and n <= numbers[-1]:
        here = letters(answers.get(n, ""))
        if here:
            size = len(here)
            members = [m for m in range(n, n + size) if letters(answers.get(m, "")) and set(letters(answers[m])) == set(here)]
            if len(members) == size:
                sets.append(members)
                n += size
                continue
        n += 1
    return sets


def group_letters(numbers, rubric, answers, sets):
    """Some keys list one letter per mark instead of repeating the set on each line.

    Only pool answers when the question asks for exactly that many letters. In
    particular, 'choose FOUR answers from the box' can be an ordered matching task.
    """
    count = {2: "TWO", 3: "THREE", 4: "FOUR", 5: "FIVE"}.get(len(numbers))
    if not count or any(n in group for group in sets for n in numbers):
        return
    if not re.search(rf"\b(?:(?:choose|circle) {count} letters?|(?:which|what) {count})\b", rubric, re.I):
        return
    letters = [re.sub(r"\s*\(in any order\)$", "", answers.get(n, ""), flags=re.I) for n in numbers]
    if len(set(letters)) != len(numbers) or not all(re.fullmatch("[A-Z]", letter) for letter in letters):
        return
    sets.append(numbers)
    for n in numbers:
        answers[n] = ", ".join(letters)


# --- Blocks and headings --------------------------------------------------------------------------

def tidy(soup):
    for node in soup.find_all(string=lambda s: isinstance(s, Comment)):
        node.extract()
    for node in soup.find_all(DROP):
        node.decompose()
    for node in soup.select("h1"):
        node.decompose()
    # Unwrap layout wrappers so the article's paragraphs become the blocks.
    changed = True
    while changed:
        changed = False
        for node in soup.find_all(["div", "figure", "section", "article", "center", "font"]):
            if node.find(BLOCKS - {"img"}) or node.name in ("figure", "center", "font"):
                node.unwrap()
                changed = True
                break


def repair_ranges(soup, path):
    """Reconcile misprinted headings with the numbered tasks in the saved pages."""
    page = f"{path.parent.name}/{path.stem}"
    fixes = {
        "02/listening-1": ("Part 3: Questions 31-36", "Part 4: Questions 31-35"),
        "03/academic-reading-1": ("Questions 29-30", "Questions 29-33"),
        "07/listening-4": ("Questions 13-17", "Questions 15-17"),
        "17/listening-3": ("Questions 1-7", "Questions 1-10"),
        "18/listening-3": ("Questions 1-5", "Questions 1-4"),
        "21/listening-4": ("Questions 15 and 16", "Questions 15-20"),
    }
    if page in fixes:
        before, after = fixes[page]
        text = soup.find(string=lambda s: s and before in s)
        if text:
            text.replace_with(text.replace(before, after, 1))
            # The site also prints duplicate inputs under the preceding
            # table or following plan. Leave the actual answer places alone.
            duplicates = {"02/listening-1": ["(36)"], "07/listening-4": ["(13)", "(14)"]}
            for label in duplicates.get(page, []):
                printed = soup.find("strong", string=label)
                if printed and printed.find_next_sibling("input"):
                    printed.find_next_sibling("input").decompose()
                    printed.decompose()
    if page == "21/listening-3":
        # The next question heading is attached to the final option of Q21–22.
        heading = "Questions 23 and 24"
        text = soup.find(string=lambda s: s and s.endswith(". " + heading))
        if text:
            para = soup.new_tag("p")
            para.append(soup.new_tag("strong"))
            para.strong.string = heading
            text.find_parent("p").insert_after(para)
            text.replace_with(text[:-len(heading)].rstrip())
    if page == "11/academic-reading-3":
        # The two stages of the Mary Rose diagram are in reverse order.
        first = soup.find("img", src="images/test-79-min.png")
        second = soup.find("img", src="images/test-79-1-min.png")
        if first and second and first.find_previous("img") is second:
            first["src"], second["src"] = second["src"], first["src"]


def split_paragraphs(soup):
    """Split a paragraph where a question heading starts after a line break inside it."""
    for p in list(soup.find_all("p")):
        pieces, current = [], []
        for child in list(p.children):
            if isinstance(child, Tag) and child.name == "br" and current:
                pieces.append(current)
                current = []
                continue
            current.append(child)
        pieces.append(current)
        if len(pieces) < 2:
            continue
        boxes = bool(p.find("input", attrs={"type": re.compile("checkbox|radio", re.I)}))

        def opens(piece):
            text = " ".join(text_of(n) for n in piece if text_of(n))
            # A new question group, or (among printed check boxes) the next multiple-choice question.
            return GROUP_HEAD.match(text) or (boxes and STEM.match(text) and re.match(r"^\s*\(?\d{1,2}\s*[.)]?\s+[A-Za-z‘'\"“]", text))
        starts = [i for i, piece in enumerate(pieces) if i and opens(piece)]
        if not starts:
            continue
        cuts = [0, *starts, len(pieces)]
        new = []
        for a, b in zip(cuts, cuts[1:]):
            para = soup.new_tag("p")
            for index in range(a, b):
                if index > a:
                    para.append(soup.new_tag("br"))
                for node in pieces[index]:
                    para.append(node.extract())
            new.append(para)
        for para in new:
            p.insert_before(para)
        p.decompose()


def blocks_of(soup):
    result = []
    for child in list(soup.children):
        if isinstance(child, NavigableString):
            if child.strip():
                para = soup.new_tag("p")
                child.replace_with(para)
                para.append(child)
                result.append(para)
            else:
                child.extract()
            continue
        if child.name in ("br",):
            child.decompose()
            continue
        if not text_of(child) and not child.find("img") and child.name != "img" and not child.find("input"):
            child.decompose()
            continue
        # A diagram can be an entire top-level block. A bare <img> cannot
        # hold controls, and clean() unwraps a <span>, losing its contents.
        if child.name in ("img", "span"):
            child = child.wrap(soup.new_tag("p"))
        result.append(child)
    return result


def heading_of(block):
    text = text_of(block)
    # These headings are printed only inside a diagram. Without a
    # boundary, the preceding group's instructions can turn gaps into radios.
    if not text and block.find("img"):
        diagram = {
            "images/test-32-min-1.png_": (20, 23, "Label the diagram. Choose ONE OR TWO WORDS."),
            "images/test-78-min-1.png": (20, 26, "Label the diagram. Choose ONE WORD."),
            "images/test-79-min.png": (9, 13, "Label the diagram. Choose NO MORE THAN TWO WORDS."),
            "images/lis-test173-3.png_": (26, 31, "Label the diagram. Write NO MORE THAN THREE WORDS."),
        }.get(block.img.get("src"))
        if diagram:
            first, last, rubric = diagram
            return {"kind": "group", "first": first, "last": last, "section": None, "rubric": rubric}
    if SPEND.search(text):
        match = SPEND.search(text)
        return {"kind": "spend", "first": int(match[1]), "last": int(match[2])}
    # A heading that starts "Questions 28-33" is a group, even when it goes on "Read the text and answer".
    group = GROUP_HEAD.match(text)
    if group and not re.search(r"which are based on", text[:120], re.IGNORECASE):
        first = int(group[1])
        last = int(group[2]) if group[2] else first
        section = SECTION_HEAD.match(text)
        return {"kind": "group", "first": first, "last": last, "section": int(section[2]) if section else None}
    if INTRO.search(text) and len(text) < 260:
        section = SECTION_HEAD.match(text)
        match = INTRO.search(text)
        return {"kind": "intro", "first": int(match[1]), "last": int(match[2]),
                "number": int(section[2]) if section else None}
    section = SECTION_HEAD.match(text)
    # "Reading Passage 2 has six paragraphs" is a rubric, not a heading.
    if section and len(text) < 160 and not re.search(r"\b(?:has|have|contains)\b|paragraphs|sections,", text, re.IGNORECASE):
        return {"kind": "section", "number": int(section[2]), "label": section[1].lower()}
    return None


def lines_of(block):
    """The block's text split at its line breaks."""
    lines, current = [], []
    for node in block.descendants:
        if isinstance(node, Tag) and node.name in ("br", "p", "li", "tr"):
            if current:
                lines.append(" ".join(current))
            current = []
        elif isinstance(node, NavigableString) and not isinstance(node, Comment) and node.strip():
            current.append(node.strip())
    if current:
        lines.append(" ".join(current))
    return [re.sub(r"\s+", " ", line).strip() for line in lines if line.strip()]


OPTION_LINE = re.compile(r"^(?:[A-L]|[ivx]{1,5})(?:[\s.)]|$)")


def option_lines(block):
    return sum(1 for line in lines_of(block) if OPTION_LINE.match(line) and len(line) < 160)


def is_prose(block):
    """Passage text: a long paragraph, not a question, a gap or a list of options."""
    text = text_of(block)
    # A single ellipsis in quoted speech is punctuation, not a blank to fill.
    return (len(text) > 220 and not re.search(r"…{2,}|\.{3,}|_{3,}|·{3,}", text) and not block.find("input")
            and not STEM.match(text) and not RUBRIC_RANGE.search(text)
            and option_lines(block) < 3)


def question_marker(block, numbers, options=True):
    """Does the block hold one of these questions: its number at a line start, its gap, or its options?"""
    if block.find("input"):
        return True
    for line in lines_of(block):
        stem = STEM.match(line)
        if stem and int(stem[1]) in numbers:
            return True
    text = text_of(block)
    for n in numbers:
        if re.search(rf"\(\s*{n}\s*\)", text) or re.search(rf"(?<![\d.£$]){n}\s*(?:…|\.{{2,}}|_{{2,}})", text):
            return True
    return options and option_lines(block) >= 3


# --- Marking answer places -----------------------------------------------------------------------

def preceding_text(node, limit=24):
    """The text just before a node inside its block, as (text, [string nodes])."""
    collected, nodes = "", []
    current = node
    while current is not None and len(collected) < limit:
        prev = current.previous_sibling
        while prev is None:
            current = current.parent
            if current is None or current.name in BLOCKS or current.name in ("td", "th", "li"):
                return collected, nodes
            prev = current.previous_sibling
        if isinstance(prev, Tag) and prev.name == "br":
            break
        piece = prev.get_text() if isinstance(prev, Tag) else str(prev)
        collected = piece + collected
        nodes.insert(0, prev)
        current = prev
    return collected, nodes


def strip_number_before(node, number):
    """Remove a printed '(7)' or '7' just before an answer place."""
    _, nodes = preceding_text(node)
    for prev in reversed(nodes):
        text = prev.get_text() if isinstance(prev, Tag) else str(prev)
        if not text.strip():
            continue
        match = re.search(rf"\(?\s*{number}\s*\)?\s*[:.]?\s*$", text)
        if not match:
            return
        if isinstance(prev, Tag):
            if text.strip() == match[0].strip():
                prev.decompose()
            else:
                for string in reversed(list(prev.find_all(string=True))):
                    if string.strip():
                        cut = re.search(rf"\(?\s*{number}\s*\)?\s*[:.]?\s*$", str(string))
                        if cut:
                            string.replace_with(str(string)[:cut.start()].rstrip() + " ")
                        break
        else:
            prev.replace_with(text[:match.start()].rstrip() + " ")
        return


def slot(soup, kind, numbers, value=None):
    span = soup.new_tag("span")
    span["class"] = kind
    span["data-q"] = ",".join(str(n) for n in numbers)
    if value:
        span["data-v"] = value
    return span


def mark_inputs(soup, blocks, gap_numbers, used, numbered_only=False):
    """Text inputs already on the page become answer slots.

    With numbered_only, only inputs with their number printed beside them; the rest are
    numbered in order afterwards, once the printed gaps have taken their numbers.
    """
    inputs = [i for b in blocks for i in ([b] if b.name == "input" else b.find_all("input"))
              if (i.get("type") or "text").lower() in ("text", "") and i.parent is not None]
    for node in inputs:
        before, _ = preceding_text(node)
        match = NUMBER_BEFORE.search(before)
        number = int(match[1]) if match and int(match[1]) in gap_numbers and int(match[1]) not in used else None
        if number is None:
            # The input's own number may come straight after it: "<input> (7)".
            after = node.next_sibling
            after_text = (after.get_text() if isinstance(after, Tag) else str(after or "")).strip()
            match = re.match(r"^\(?(\d{1,2})\)", after_text)
            if match and int(match[1]) in gap_numbers and int(match[1]) not in used:
                number = int(match[1])
        if number is None and numbered_only:
            continue
        if number is None:
            free = [n for n in gap_numbers if n not in used]
            if not free:
                node.decompose()
                continue
            number = free[0]
        else:
            strip_number_before(node, number)
        used.add(number)
        node.replace_with(slot(soup, "q-slot", [number]))


def mark_dot_gaps(soup, blocks, gap_numbers, used):
    """Printed gaps, '(7) ……' or '7 ________', become answer slots."""
    for block in blocks:
        for string in list(block.find_all(string=True)):
            if isinstance(string, Comment) or not GAP_RUN.search(str(string)):
                continue
            text = str(string)
            out, position = [], 0
            for run in GAP_RUN.finditer(text):
                head = text[position:run.start()]
                match = NUMBER_BEFORE.search(head)
                number, consumed = None, head
                if match and int(match[1]) in gap_numbers and int(match[1]) not in used:
                    number, consumed = int(match[1]), head[:match.start()]
                elif not head.strip():
                    # The number is in the element before, as in '<strong>(7)</strong> ……'.
                    prev = string.previous_sibling if position == 0 else None
                    prev_text = (prev.get_text() if isinstance(prev, Tag) else str(prev or "")).strip()
                    found = re.fullmatch(r"\(?(\d{1,2})\)?[:.]?", prev_text)
                    if found and int(found[1]) in gap_numbers and int(found[1]) not in used:
                        number = int(found[1])
                        prev.extract()
                if number is None:
                    out.append(text[position:run.end()])
                else:
                    used.add(number)
                    # A word printed straight after the dots ('……etc') gets a space after the box.
                    following = text[run.end():run.end() + 1]
                    trailing = " " if run[0].endswith(" ") or following.isalnum() or following == "(" else ""
                    out.extend([consumed.rstrip() + (" " if consumed.strip() else ""), slot(soup, "q-slot", [number]), trailing])
                position = run.end()
            if position == 0:
                continue
            out.append(text[position:])
            for piece in out:
                string.insert_before(piece if isinstance(piece, Tag) else NavigableString(piece))
            string.extract()


def mark_bare_numbers(soup, blocks, gap_numbers, used):
    """Gaps printed without dots: '(5)' inside a sentence, or a number ending a line ('appeared in the 5')."""
    free = [n for n in gap_numbers if n not in used]
    if not free:
        return
    for block in blocks:
        for string in list(block.find_all(string=True)):
            if isinstance(string, Comment) or not free:
                continue
            text = str(string)
            match = None
            for candidate in re.finditer(r"\((\d{1,2})\)", text):
                if int(candidate[1]) in free:
                    match = candidate
                    break
            if match is None:
                tail = re.search(r"(?<=\s)(\d{1,2})\s*$", text)
                after = string.next_sibling
                ends_line = after is None or (isinstance(after, Tag) and after.name == "br")
                # Not a question number that starts the line, and not the first word.
                heading = re.search(r"(?:questions?|\band|\bto|[-–—&])\s*$", text[:tail.start()] if tail else "", re.IGNORECASE)
                if tail and int(tail[1]) in free and ends_line and not STEM.match(text) and not heading \
                        and not GROUP_HEAD.match(text_of(block)) and len(text[:tail.start()].strip()) > 3:
                    match = tail
            if match is None:
                continue
            number = int(match[1])
            used.add(number)
            free.remove(number)
            string.insert_before(NavigableString(text[:match.start()].rstrip() + " "))
            string.insert_before(slot(soup, "q-slot", [number]))
            string.insert_before(NavigableString(" " + text[match.end():].lstrip() if text[match.end():].strip() else ""))
            string.extract()


# A gap printed in the text with its number: '(7) ……', '(7) £……' or '…… (7)'.
DOT_RUN = r"(?:…|\.{2,}|_{3,}|·{3,})[….·_]*"
PRINTED_GAP = re.compile(r"\(\s*(\d{1,2})\s*\)\s*([£$€]\s*)?" + DOT_RUN + r"|" + DOT_RUN + r"\s*\(\s*(\d{1,2})\s*\)")
# A tick table's column heading: 'A', or 'A – Strongly recommended'.
COLUMN_LETTER = re.compile(r"^\s*([A-Z])\s*(?:$|[–—\-:.)](?:\s|$))")


def has_class(node, name):
    value = node.get("class") if isinstance(node, Tag) else None
    return name in (value if isinstance(value, list) else str(value or "").split())


def box_lists(blocks):
    """Paragraphs that hold nothing but answer boxes and their numbers: the boxes some pages list
    under a table or form, apart from the gaps printed in it."""
    found = []
    for block in blocks:
        if not isinstance(block, Tag):
            continue
        for para in ([block] if block.name in ("p", "div") else []) + block.find_all(["p", "div"]):
            if para in found or not any(has_class(span, "q-slot") for span in para.find_all("span")):
                continue
            rest = "".join(str(s) for s in para.find_all(string=True) if not isinstance(s, Comment))
            if not re.sub(r"[\s\d().:]", "", rest):
                found.append(para)
    return found


def move_boxes_into_gaps(soup, blocks, gap_numbers):
    """Put each answer box that is listed apart from the text, or that found no place in its own
    question group, into the gap printed for it, '(7) ……': on the test, the box is the gap.

    Only numbers with exactly one printed gap move. Returns how many boxes moved.
    """
    lists = box_lists(blocks)
    candidates = {}
    for para in lists:
        for span in para.find_all("span"):
            if has_class(span, "q-slot"):
                candidates.setdefault(int(span["data-q"]), []).append(span)
    for block in blocks:
        if not isinstance(block, Tag):
            continue
        for span in ([block] if block.name == "span" else []) + block.find_all("span"):
            if has_class(span, "q-ctl") and re.fullmatch(r"\d{1,2}", span.get("data-q", "")):
                candidates.setdefault(int(span["data-q"]), []).append(span)
    boxes = {n: spans[0] for n, spans in candidates.items() if len(spans) == 1 and n in gap_numbers}
    if not boxes:
        return 0
    gaps = {}
    for block in blocks:
        if not isinstance(block, Tag):
            continue
        for string in block.find_all(string=True):
            if isinstance(string, Comment):
                continue
            for match in PRINTED_GAP.finditer(str(string)):
                number = int(match[1] or match[3])
                if number in boxes:
                    gaps.setdefault(number, []).append((string, match))
    by_string = {}
    for number, found in gaps.items():
        if len(found) == 1:
            string, match = found[0]
            by_string.setdefault(id(string), (string, []))[1].append((match, number))
    moved = 0
    for string, matches in by_string.values():
        text = str(string)
        pieces, position = [], 0
        for match, number in sorted(matches, key=lambda item: item[0].start()):
            before = text[position:match.start()]
            symbol = (match[2] or "").strip()
            space = " " if before and not before[-1].isspace() and before[-1] not in "(‘'\"“" else ""
            pieces.append(before + space + (symbol + " " if symbol else ""))
            box = boxes[number]
            box.extract()
            if has_class(box, "q-ctl"):
                box = slot(soup, "q-slot", [number])
            pieces.append(box)
            position = match.end()
            if text[position:position + 1].isalnum():
                pieces.append(" ")
            moved += 1
        pieces.append(text[position:])
        for piece in pieces:
            if isinstance(piece, Tag) or piece:
                string.insert_before(piece if isinstance(piece, Tag) else NavigableString(piece))
        string.extract()
    drop_empty(lists)
    return moved


def drop_empty(lists):
    """A list whose boxes have all moved has nothing left to show (html_of skips a block taken out)."""
    for para in lists:
        if para.parent is not None and not any(has_class(span, "q-slot") for span in para.find_all("span")):
            para.extract()


def tick_row(string):
    """The empty cells, with their column letters, after a question that starts a tick-table row
    ('27. Buying a computer', then a cell under A, B and C), or None."""
    cell = string.find_parent(["td", "th"])
    row = cell.parent if cell is not None else None
    if row is None or row.name != "tr":
        return None
    cells = row.find_all(["td", "th"], recursive=False)
    header = row.find_parent("table").find("tr")
    heads = header.find_all(["td", "th"], recursive=False) if header is not row else []
    if len(cells) < 3 or cells[0] is not cell or len(heads) != len(cells):
        return None
    found = []
    for head, other in zip(heads[1:], cells[1:]):
        letter = COLUMN_LETTER.match(head.get_text())
        if not letter or other.get_text().strip() or other.find(["img", "span", "input"]):
            return None
        found.append((other, letter[1]))
    return found


def line_of(string):
    """The strings of the line a string starts, and what ends it: a <br> or a block inside the
    paragraph or cell (None at the paragraph's or cell's end), with the paragraph or cell."""
    container = string.find_parent(["p", "td", "th", "li", "div", "h2", "h3", "h4", "h5", "h6"]) or string.parent
    strings = [string]
    for node in string.next_elements:
        if container not in node.parents:
            break
        if isinstance(node, Tag) and (node.name == "br" or node.name in BLOCKS or node.name in ("td", "th", "li")):
            return strings, node, container
        if isinstance(node, NavigableString) and not isinstance(node, Comment):
            strings.append(node)
    return strings, None, container


def put_on_line(string, box):
    """Put an answer box on the line that a question number starts: in its dotted gap, or at its end."""
    strings, end, container = line_of(string)
    for index, piece in enumerate(strings):
        text = str(piece)
        run = re.compile(DOT_RUN).search(text, STEM.match(text).end() if index == 0 else 0)
        if run:
            piece.insert_before(NavigableString(text[:run.start()].rstrip() + " "))
            piece.insert_before(box)
            if text[run.end():]:
                piece.insert_before(NavigableString(text[run.end():]))
            piece.extract()
            return
    if end is not None:
        end.insert_before(NavigableString(" "))
        end.insert_before(box)
    else:
        container.append(NavigableString(" "))
        container.append(box)


def move_boxes_to_questions(soup, blocks, gap_numbers):
    """Boxes still listed apart from the text go to their questions: the line that starts with the
    question's number ('37. a person interviewed in the street ……'), or, in a tick table, a radio
    button under each column letter, as on the test. A list moves only when every box in it finds
    exactly one such line; a lone control moves only into a tick table. Returns how many moved."""
    blocks = [block for block in blocks if isinstance(block, Tag) and block.parent is not None]
    lists = box_lists(blocks)
    starts = {}
    for string, number in line_starts(blocks):
        if not any(para in string.parents for para in lists):
            starts.setdefault(number, []).append(string)
    moves = []
    for para in lists:
        spans = [span for span in para.find_all("span") if has_class(span, "q-slot")]
        numbers = [int(span["data-q"]) for span in spans]
        if all(n in gap_numbers and len(starts.get(n, [])) == 1 for n in numbers):
            moves += list(zip(spans, numbers))
    for block in blocks:
        for span in ([block] if block.name == "span" else []) + block.find_all("span"):
            if has_class(span, "q-ctl") and re.fullmatch(r"\d{1,2}", span.get("data-q", "")):
                n = int(span["data-q"])
                if n in gap_numbers and len(starts.get(n, [])) == 1 and tick_row(starts[n][0]):
                    moves.append((span, n))
    done = set()
    for span, n in moves:
        span.extract()
        if n in done:
            continue  # a second control for a question already placed
        done.add(n)
        line = starts[n][0]
        cells = tick_row(line)
        if cells:
            for cell, letter in cells:
                cell.clear()
                cell.append(slot(soup, "q-opt", [n], letter))
        else:
            put_on_line(line, span)
    drop_empty(lists)
    return len(done)


def line_starts(blocks):
    """[(string node, question number)] for text that starts a line with a question number."""
    found = []
    for block in blocks:
        for string in block.find_all(string=True):
            if not str(string).strip():
                continue
            prev = string.previous_element
            # At the start of the block, a cell, a list item or after a <br>.
            starts_line = False
            walker = string
            while True:
                sibling = walker.previous_sibling
                while sibling is not None and isinstance(sibling, NavigableString) and not sibling.strip():
                    sibling = sibling.previous_sibling
                if sibling is None:
                    parent = walker.parent
                    if parent is None or parent is block or parent.name in ("p", "td", "th", "li", "div"):
                        starts_line = True
                        break
                    walker = parent
                    continue
                starts_line = isinstance(sibling, Tag) and sibling.name == "br"
                break
            if not starts_line:
                continue
            match = STEM.match(str(string))
            if match:
                found.append((string, int(match[1])))
    return found


def mark_options(soup, blocks, numbers, sets, used):
    """Printed check boxes become radio buttons (or check boxes for 'choose TWO') for their question."""
    boxes = [i for b in blocks for i in b.find_all("input") if (i.get("type") or "").lower() in ("checkbox", "radio")]
    if not boxes:
        return
    stems = {id(s): n for s, n in line_starts(blocks) if n in numbers}
    current = None
    group_sets = [s for s in sets if s[0] in numbers]
    plan = []
    for element in blocks[0].next_elements if False else iter_elements(blocks):
        if isinstance(element, NavigableString) and id(element) in stems:
            current = stems[id(element)]
        elif isinstance(element, Tag) and element.name == "input" and element in boxes:
            nxt = element.next_sibling
            while nxt is not None and not text_of(nxt):
                nxt = nxt.next_sibling
            letter = re.match(r"^\(?([A-Z])\b", text_of(nxt) if nxt is not None else "")
            target = None
            owner = next((s for s in group_sets if current in s), None) if current else None
            if owner:
                target = owner
            elif current is not None:
                target = [current]
            elif len(group_sets) == 1:
                target = group_sets[0]
            plan.append((element, target, letter[1] if letter else None, nxt))
    by_target = {}
    for element, target, letter, _ in plan:
        by_target.setdefault(tuple(target) if target else None, []).append(letter)
    for element, target, letter, nxt in plan:
        letters = by_target.get(tuple(target) if target else None, [])
        if not target or not letter or None in letters or len(set(letters)) != len(letters):
            element.decompose()
            continue
        # The radio button carries the letter, so the printed one goes: '<strong>A</strong>',
        # or the letter at the start of the text after the box, 'A he had witnessed'.
        if isinstance(nxt, Tag) and text_of(nxt) == letter:
            nxt.decompose()
        elif isinstance(nxt, NavigableString):
            printed = re.match(rf"^\s*\(?{letter}\)?[.:)]?(?=\s|$)", str(nxt))
            if printed:
                rest = str(nxt)[printed.end():]
                if rest:
                    nxt.replace_with(NavigableString(rest))
                else:
                    nxt.extract()
        place = slot(soup, "q-opt", target, letter)
        element.replace_with(place)
        # '<strong><input> A</strong> he had witnessed': with the letter gone the bold holds only the
        # box, so it goes too, and the option's text follows the box on its line.
        wrapper = place.parent
        if wrapper is not None and wrapper.name in ("strong", "b") and not text_of(wrapper):
            wrapper.unwrap()
        used.update(target)


def iter_elements(blocks):
    for block in blocks:
        yield block
        yield from block.descendants


def place_controls(soup, blocks, numbers, used):
    """An answer control after each question that has no slot: before the next question starts."""
    stems = [(s, n) for s, n in line_starts(blocks) if n in numbers]
    first_stem = {}
    for string, n in stems:
        first_stem.setdefault(n, string)
    wanted = [n for n in numbers if n not in used]
    missing = []
    order = sorted(first_stem.items(), key=lambda item: item[0])
    for n in wanted:
        if n not in first_stem:
            missing.append(n)
            continue
        later = [s for m, s in order if m > n]
        control = slot(soup, "q-ctl", [n])
        anchor = line_anchor(later[0]) if later else None
        top = next((b for b in blocks if anchor is b), None) if anchor is not None else None
        if anchor is None:
            blocks[-1].append(control)
        elif top is not None:
            # The next question starts a paragraph: close this one with the control.
            position = blocks.index(top)
            (blocks[position - 1] if position else top).append(control)
        else:
            anchor.insert_before(control)
        used.add(n)
    if missing:
        blocks[-1].append(slot(soup, "q-ctl", missing))
        used.update(missing)


def line_anchor(string):
    """The node a line starts at: its <br>'s position, or the start of its block."""
    walker = string
    while True:
        sibling = walker.previous_sibling
        while sibling is not None and isinstance(sibling, NavigableString) and not sibling.strip():
            sibling = sibling.previous_sibling
        if isinstance(sibling, Tag) and sibling.name == "br":
            return sibling
        parent = walker.parent
        if sibling is None and parent is not None and parent.name not in ("p", "td", "th", "li", "div", "[document]"):
            walker = parent
            continue
        if sibling is None:
            # Start of a block: the control goes at the end of the previous block.
            block = walker if walker.name in BLOCKS else walker.find_parent(list(BLOCKS | {"tr"}))
            while block is not None and block.parent is not None and block.parent.name not in ("[document]",):
                if block.parent.name in ("td", "th", "li"):
                    return block
                block = block.parent
            return block if block is not None else walker
        return walker


# --- Clean HTML ----------------------------------------------------------------------------------

def clean(soup):
    for node in [soup, *soup.find_all(True)]:
        if node.parent is None and node is not soup:
            continue
        if node.name in DROP or node.name == "input":
            node.decompose()
            continue
        if node.name not in KEEP:
            node.unwrap()
            continue
        attrs = {}
        if node.name == "img":
            attrs = {"src": node.get("src", ""), "alt": node.get("alt", "")}
        elif node.name in ("td", "th"):
            attrs = {k: node[k] for k in ("colspan", "rowspan") if node.get(k)}
        elif node.name == "span" and marker_class(node):
            attrs = {"class": marker_class(node), "data-q": node["data-q"]}
            if node.get("data-v"):
                attrs["data-v"] = node["data-v"]
        elif node.name == "ol" and node.get("start"):
            attrs = {"start": node["start"]}
        style = node.get("style", "") if hasattr(node, "get") else ""
        if node.name in ("p", "td", "th", "h2", "h3", "h4") and re.search(r"text-align:\s*center", style or ""):
            attrs["class"] = "center"
        node.attrs = attrs
        if node.name == "span" and not attrs:
            node.unwrap()


def marker_class(node):
    value = node.get("class")
    value = value[0] if isinstance(value, list) and value else value
    return value if value in ("q-slot", "q-opt", "q-ctl") else None


def html_of(blocks):
    return "".join(str(block) for block in blocks if block.parent is not None)


# --- Sections ----------------------------------------------------------------------------------------

def find_groups(blocks, answers):
    heads = []
    for index, block in enumerate(blocks):
        head = heading_of(block)
        if head:
            heads.append((index, head))
    groups = [(i, h) for i, h in heads if h["kind"] == "group" and 1 <= h["first"] <= h["last"] <= 45 and h["last"] - h["first"] <= 15]
    # Drop a heading whose range holds later, finer headings ("Part 2: Questions 11-20", then "Questions 11-15").
    kept = []
    for i, h in groups:
        inner = [g for j, g in groups if j != i and h["first"] <= g["first"] and g["last"] <= h["last"] and (g["first"], g["last"]) != (h["first"], h["last"])]
        if inner:
            # "Part 3: Questions 24-32" over "Questions 28-32": 24-27 stay with the broad heading.
            start = min(g["first"] for g in inner)
            if start > h["first"]:
                kept.append((i, {**h, "last": start - 1}))
            continue
        if kept and (kept[-1][1]["first"], kept[-1][1]["last"]) == (h["first"], h["last"]):
            continue
        kept.append((i, h))
    # A heading can be misprinted ("Questions 1-7" over notes that run to 10): questions in the key
    # that no heading covers belong to the group before them.
    # Rubrics that name their range stand in for missing headings.
    covered = {n for _, h in kept for n in range(h["first"], h["last"] + 1)}
    for index, block in enumerate(blocks):
        text = text_of(block)
        if len(text) > 420 or any(i == index for i, _ in kept) or INTRO.search(text) or SPEND.search(text):
            continue
        match = RUBRIC_RANGE.search(text)
        if not match or not INSTRUCTION.search(text):
            continue
        first, last = int(match[1]), int(match[2])
        if not (1 <= first <= last <= 45 and last - first <= 15):
            continue
        if sum(1 for n in range(first, last + 1) if n not in covered) * 2 > last - first + 1:
            kept.append((index, {"kind": "group", "first": first, "last": last, "section": None, "implied": True}))
            covered.update(range(first, last + 1))
    kept.sort(key=lambda item: item[0])
    # Questions with no heading at all after a section break ("SECTION 2", "Read the text below...")
    # form a group where they start, rather than joining the group before the break.
    covered = {n for _, h in kept for n in range(h["first"], h["last"] + 1)}
    loose = [n for n in sorted(answers) if n not in covered]
    runs = []
    for n in loose:
        if runs and n == runs[-1][-1] + 1:
            runs[-1].append(n)
        else:
            runs.append([n])
    kept_at = {i for i, _ in kept}
    breaks = [i for i, h in heads if h["kind"] in ("section", "intro", "spend") or (h["kind"] == "group" and i not in kept_at)]
    for run in runs:
        earlier = [i for i, h in kept if h["last"] < run[0]]
        after = earlier[-1] if earlier else -1
        target = next((b for b in range(after + 1, len(blocks))
                       if not heading_of(blocks[b]) and question_marker(blocks[b], set(run), options=False)), None)
        if target is not None and any(after < m < target for m in breaks) and len(run) <= 15:
            kept.append((target, {"kind": "group", "first": run[0], "last": run[-1], "section": None, "implied": True}))
    kept.sort(key=lambda item: item[0])
    top = max(answers) if answers else 0
    for position, (i, h) in enumerate(kept):
        following = kept[position + 1][1]["first"] if position + 1 < len(kept) else top + 1
        if following > h["last"] + 1 and following - 1 - h["first"] <= 15:
            kept[position] = (i, {**h, "last": following - 1, "stretched": True})
    trimmed = []
    for i, h in kept:
        if trimmed and h["first"] <= trimmed[-1][1]["last"]:
            h = {**h, "first": trimmed[-1][1]["last"] + 1, "trimmed": True}
            if h["first"] > h["last"]:
                continue
        trimmed.append((i, h))
    return heads, trimmed


def split_sections(skill, blocks, heads, groups, count):
    """[(section number, first block index, last block index)] for the parts or passages."""
    if not groups:
        return []
    starts = {}
    if skill == "listening":
        for i, h in heads:
            number = h.get("number") if h["kind"] == "section" else h.get("section")
            if number and 1 <= number <= 4 and number not in starts:
                starts[number] = i
        if len(starts) < 4:
            per = max(1, round(count / 4))
            for i, h in groups:
                number = min(4, (h["first"] - 1) // per + 1)
                starts.setdefault(number, i)
    else:
        windows = passage_windows(skill, count)
        kept = {i for i, _ in groups}

        def window_of(first):
            return next((k for k, (lo, hi) in enumerate(windows, 1) if lo <= first <= hi), None)

        markers = []
        for i, h in heads:
            if h["kind"] == "spend":
                markers.append((i, window_of(h["first"]), h["first"]))
            elif h["kind"] == "section" or (h["kind"] in ("group", "intro") and (h.get("section") or h.get("number"))):
                markers.append((i, h.get("number") or h.get("section"), h.get("first")))
            elif h["kind"] == "group" and i not in kept and h["last"] - h["first"] >= 9:
                # "Questions 15-27" over finer groups: the range of a whole section.
                markers.append((i, window_of(h["first"]), h["first"]))
        for i, number, first in markers:
            if not number or not 1 <= number <= 3 or number in starts:
                continue
            # The passage's first group, and its text if that comes first, can sit just above the marker.
            k = next((k for k, (j, h) in enumerate(groups) if first is not None and h["first"] == first), None)
            if k is None:
                k = next((k for k, (j, h) in enumerate(groups) if j >= i), None)
            starts[number] = min(i, passage_start(blocks, groups, k)) if k is not None and number > 1 else i
        starts.setdefault(1, 0)
        for number, (low, high) in enumerate(passage_windows(skill, count), 1):
            if number in starts:
                continue
            candidates = [(k, i, h) for k, (i, h) in enumerate(groups) if low <= h["first"] <= high]
            if not candidates:
                continue
            best = max(candidates, key=lambda c: prose_around(blocks, groups, c[0]))
            starts[number] = passage_start(blocks, groups, best[0])
    ordered = sorted((i, n) for n, i in starts.items())
    sections = []
    for position, (index, number) in enumerate(ordered):
        end = ordered[position + 1][0] - 1 if position + 1 < len(ordered) else len(blocks) - 1
        sections.append((number, index if position else 0, end))
    return sections


def passage_windows(skill, count):
    if skill == "general-reading":
        return [(1, 1), (8, 16), (20, 30)]
    return [(1, 1), (11, 16), (23, 30)]


def prose_around(blocks, groups, k):
    """How much passage text sits just before group k (after the previous group) or inside it."""
    index = groups[k][0]
    previous = groups[k - 1][0] if k else 0
    following = groups[k + 1][0] if k + 1 < len(groups) else len(blocks)
    before = sum(len(text_of(b)) for b in blocks[previous + 1:index] if is_prose(b))
    after = sum(len(text_of(b)) for b in blocks[index + 1:following] if is_prose(b))
    # Text just above a group opens a passage; text after it only when the questions come first
    # (matching headings), so the same text doesn't also pull the group before it.
    return before if before else after * 0.9


def passage_start(blocks, groups, k):
    """The first block of the passage that group k opens: its title and text if they come first."""
    index = groups[k][0]
    previous = groups[k - 1][0] if k else 0
    prose = [i for i in range(previous + 1, index) if is_prose(blocks[i])]
    if not prose:
        return index
    start = prose[0]
    # Take in the title lines just above the first paragraph, but not the last question's options.
    while start - 1 > previous:
        block = blocks[start - 1]
        text = text_of(block)
        if (len(text) >= 120 or STEM.match(text) or re.match(r"^[A-H]\s", text)
                or block.find(["input", "img"]) or option_lines(block) >= 2
                or GAP_RUN.search(text) or "•" in text):
            break
        start -= 1
        if SITE_INDEX.fullmatch(text):
            break
    return start


def group_extent(blocks, groups, k, section_end):
    """(first, last) block index of question group k: from its heading to its last question."""
    index, head = groups[k]
    limit = groups[k + 1][0] - 1 if k + 1 < len(groups) and groups[k + 1][0] <= section_end else section_end
    numbers = set(range(head["first"], head["last"] + 1))
    last = index
    for i in range(index + 1, limit + 1):
        if is_prose(blocks[i]) and i > last + 1 and not question_marker(blocks[i], numbers):
            # Passage text after the questions: a later marker would be a number in the passage.
            if any(is_prose(b) for b in blocks[last + 1:i]):
                break
        if question_marker(blocks[i], numbers):
            last = i
    following = next((j for j in range(last + 1, limit + 1) if is_prose(blocks[j])), None)
    if following is None:
        # No passage text before the next group: lists of options, people or endings belong here.
        return index, limit
    end = last
    while end + 1 < following and OPTION_LINE.match(text_of(blocks[end + 1])) and len(text_of(blocks[end + 1])) < 200:
        end += 1
    return index, end


def rubric_of(blocks, start, end, first):
    pieces = []
    for block in blocks[start:end + 1]:
        text = text_of(block)
        stem = STEM.match(text)
        if stem and int(stem[1]) >= first and pieces:
            break
        pieces.append(text)
        if len(" ".join(pieces)) > 420:
            break
    return re.sub(r"\s+", " ", " ".join(pieces)).strip()[:600]


def parse_page(path, skill):
    """Read one saved page: {'answers', 'sets', 'sections': [...], 'issues': [...]}."""
    html = path.read_text(encoding="utf-8")
    questions_html, answers_html = split_answers(html)
    answers = parse_answers(answers_html)
    sets = answer_sets(answers)
    soup = BeautifulSoup(questions_html, "html.parser")
    tidy(soup)
    repair_ranges(soup, path)
    split_paragraphs(soup)
    blocks = blocks_of(soup)
    count = max(answers) if answers else 40
    heads, groups = find_groups(blocks, answers)
    issues = []
    if not answers:
        issues.append("no answer key on the page")
    sections = split_sections(skill, blocks, heads, groups, count)
    result = []
    for number, start, end in sections:
        mine = [k for k, (i, _) in enumerate(groups) if start <= i <= end]
        extents = {k: group_extent(blocks, groups, k, end) for k in mine}
        in_group = {i for k in mine for i in range(extents[k][0], extents[k][1] + 1)}
        built_groups = []
        section_gaps = set()
        for k in mine:
            a, b = extents[k]
            head = groups[k][1]
            group_blocks = blocks[a:b + 1]
            numbers = list(range(head["first"], head["last"] + 1))
            used = set()
            group_letters(numbers, rubric_of(blocks, a, b, head["first"]), answers, sets)
            group_sets = [s for s in sets if s[0] in numbers]
            gap_numbers = [n for n in numbers if not any(n in s for s in group_sets)]
            section_gaps.update(gap_numbers)
            # Places with a printed number first, then printed options, then boxes in order.
            mark_inputs(soup, group_blocks, gap_numbers, used, numbered_only=True)
            mark_dot_gaps(soup, group_blocks, gap_numbers, used)
            mark_options(soup, group_blocks, numbers, sets, used)
            mark_inputs(soup, group_blocks, gap_numbers, used)
            mark_bare_numbers(soup, group_blocks, gap_numbers, used)
            rubric = head.get("rubric") or rubric_of(blocks, a, b, head["first"])
            place_controls(soup, group_blocks, numbers, used)
            built_groups.append({"first": head["first"], "last": head["last"], "rubric": rubric, "blocks": (a, b)})
        # Boxes some pages list under a table go into the gaps printed in it, or beside their
        # questions, as on the test.
        move_boxes_into_gaps(soup, blocks[start:end + 1], section_gaps)
        move_boxes_to_questions(soup, blocks[start:end + 1], section_gaps)
        text_blocks = [blocks[i] for i in range(start, end + 1) if i not in in_group]
        question_blocks = [blocks[i] for i in range(start, end + 1) if i in in_group]
        for block in blocks[start:end + 1]:
            # The saved articles include a site navigation link between passages.
            for link in block.find_all(string=SITE_INDEX):
                if SITE_INDEX.fullmatch(link.strip()):
                    link.extract()
            if not text_of(block) and not block.find(["img", "span"]):
                block.decompose()
                continue
            clean(block)
        firsts = [g["first"] for g in built_groups]
        lasts = [g["last"] for g in built_groups]
        section = {"number": number, "first": min(firsts) if firsts else None, "last": max(lasts) if lasts else None,
                   "groups": [{k: v for k, v in g.items() if k != "blocks"} for g in built_groups]}
        if skill == "listening":
            section["html"] = html_of(blocks[start:end + 1])
        else:
            section["textHtml"] = html_of(text_blocks)
            section["questionsHtml"] = html_of(question_blocks)
            section["title"] = passage_title(text_blocks, number)
        result.append(section)
    covered = sorted({n for s in result for g in s["groups"] for n in range(g["first"], g["last"] + 1)})
    missing = [n for n in sorted(answers) if n not in covered]
    if missing:
        issues.append(f"questions {compact(missing)} are in the key but not under a question heading")
    unkeyed = [n for n in covered if n not in answers]
    if unkeyed:
        issues.append(f"questions {compact(unkeyed)} have no answer")
    expected = 4 if skill == "listening" else 3
    if len(result) != expected:
        issues.append(f"found {len(result)} {'parts' if skill == 'listening' else 'passages'}")
    return {"answers": answers, "sets": sets, "sections": result, "issues": issues}


WRITING_TASK = re.compile(r"^\W{0,3}task\s*([12])\b\s*[:.\-–]?", re.IGNORECASE)


def parse_writing(path):
    """A Writing test page: [{'number', 'html', 'prompt'}] for Task 1 and Task 2.

    The website's own sample answers ("TASK 2 BAND 7 ANSWER") are left out: they aren't
    the book's model answers.
    """
    soup = BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
    tidy(soup)
    tasks, current, skipping = {}, None, False
    for block in blocks_of(soup):
        text = text_of(block)
        head = WRITING_TASK.match(text)
        if head and re.search(r"\b(?:band|answer|sample|model)\b", text[:70], re.IGNORECASE):
            skipping = True
            continue
        if head:
            current, skipping = int(head[1]), False
            # Drop the "Task 1:" label; the screen names the task.
            for node in block.find_all(string=re.compile(r"^\s*task\s*[12]\s*:?\s*$", re.IGNORECASE)):
                node.replace_with("")
            tasks[current] = [block]
            continue
        if not skipping and current is not None:
            tasks[current].append(block)
    result = []
    for number, blocks in sorted(tasks.items()):
        for block in blocks:
            clean(block)
        blocks = [b for b in blocks if text_of(b) or b.find("img") or b.name == "img"]
        html = re.sub(r"\bat lease\b", "at least", html_of(blocks))  # a typo on the website
        html = re.sub(r"<(strong|b|em|i|u)>\s*</\1>", "", html)
        prompt = re.sub(r"\bat lease\b", "at least", " ".join(text_of(b) for b in blocks)).strip()
        result.append({"number": number, "html": html, "prompt": prompt})
    return result


def passage_title(text_blocks, number):
    for block in text_blocks[:6]:
        text = text_of(block)
        if 3 < len(text) < 110 and not SPEND.search(text) and not SECTION_HEAD.match(text) \
                and not re.search(r"read the text|answer questions|you should spend|has (?:six|seven|eight|nine|five|four) paragraphs", text, re.IGNORECASE):
            return text.strip(" .")
    return None


def compact(numbers):
    runs, start, prev = [], None, None
    for n in numbers:
        if start is None:
            start = prev = n
        elif n == prev + 1:
            prev = n
        else:
            runs.append(f"{start}-{prev}" if prev != start else str(start))
            start = prev = n
    if start is not None:
        runs.append(f"{start}-{prev}" if prev != start else str(start))
    return ", ".join(runs)


def slots_in(html):
    found = {}
    for kind, numbers in re.findall(r'class="(q-slot|q-opt|q-ctl)" data-q="([\d,]+)"', html):
        for n in numbers.split(","):
            found.setdefault(int(n), set()).add(kind)
    return found


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    index = json.loads((SITE / "index.json").read_text(encoding="utf-8"))
    wanted = set(sys.argv[1:])
    for page in index["pages"]:
        if wanted and page["book"] not in wanted:
            continue
        # Writing pages are read elsewhere; General Training pages were taken out of the sources.
        if page["skill"] == "writing" or not (SITE / page["file"]).is_file():
            continue
        parsed = parse_page(SITE / page["file"], page["skill"])
        places = {}
        for section in parsed["sections"]:
            for key in ("html", "questionsHtml"):
                for n, kinds in slots_in(section.get(key, "")).items():
                    places.setdefault(n, set()).update(kinds)
        covered = [n for s in parsed["sections"] for g in s["groups"] for n in range(g["first"], g["last"] + 1)]
        unplaced = [n for n in covered if n not in places]
        summary = " ".join(f"{s['number']}:{s['first']}-{s['last']}" for s in parsed["sections"])
        kinds = {k: sum(1 for v in places.values() if k in v) for k in ("q-slot", "q-opt", "q-ctl")}
        notes = parsed["issues"] + ([f"no answer place for {compact(unplaced)}"] if unplaced else [])
        print(f"{page['book']} {page['skill']:16} {page['number']}  key {len(parsed['answers']):2}  [{summary}]  "
              f"slot {kinds['q-slot']:2} opt {kinds['q-opt']:2} ctl {kinds['q-ctl']:2}  {'; '.join(notes)}")


if __name__ == "__main__":
    main()
