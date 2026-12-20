"""Read the Listening and Reading papers: data/sources/listening and data/sources/reading.

One Markdown file holds a test's whole paper for one skill, with the answers at the end.
data/sources/papers.md explains the format; tools/build_library.py builds the library from it.

The questions become HTML with the answer places marked for the app:

    <span class="q-slot" data-q="7"></span>              a gap in the text: the answer box goes here
    <span class="q-opt" data-q="11" data-v="A"></span>   a printed option: a radio button goes here
    <span class="q-ctl" data-q="14"></span>              the answer control for a question without a gap

Usage (to check the files): python tools/papers.py [book ...]
"""

from html import escape
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "data" / "sources"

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
TYPES = {label.lower(): kind for kind, label in TYPE_LABELS.items()}
FIXED_OPTIONS = {"true-false-not-given": ["TRUE", "FALSE", "NOT GIVEN"], "yes-no-not-given": ["YES", "NO", "NOT GIVEN"]}
COUNTS = {"ONE": 1, "TWO": 2, "THREE": 3, "FOUR": 4, "FIVE": 5}
ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv"]

SECTION = re.compile(r"# (?:Part|Passage) (\d)(?:: (.+))?")
GROUP = re.compile(r"## Questions? (\d+)(?:-(\d+))?")
MARK = re.compile(r"\[Q(\d+)(?:-(\d+))?(?: (answer|[A-Za-z]{1,4}))?\]")
PICTURE = re.compile(r"!\[([^\]]*)\]\(([^()\s]+)\)")
ANSWER = re.compile(r"(\d+)\. (.+)")
ANY_ORDER = re.compile(r"(\d+)-(\d+) in any order:")


class PaperError(ValueError):
    """A line of a paper that doesn't follow the format."""


# --- Answers ------------------------------------------------------------------------------------------

def expand_brackets(phrase):
    """'(the) (big/old) house(s)' -> every way to read it."""
    match = re.search(r"\(([^()]*)\)", phrase)
    if not match:
        return [phrase]
    before, after = phrase[:match.start()], phrase[match.end():]
    return [text for part in ["", *match[1].split("/")] for text in expand_brackets(before + part + after)]


def expand_slashes(phrase):
    """'will/may survive' -> 'will survive', 'may survive'."""
    forms = [""]
    for word in phrase.split():
        forms = [f"{form} {part}" for form in forms for part in word.split("/") if part]
    return [form.strip() for form in forms]


def fits(answer, limit):
    """Is an answer inside its word limit? Numbers are not words."""
    most = re.search(r"(\w+) WORDS?\b", limit or "")
    count = sum(1 for word in answer.split() if re.search(r"[A-Za-z]", word) and not re.search(r"\d", word))
    return not most or count <= COUNTS.get(most[1], 99)


def accepted(text, limit=None):
    """Every answer a key accepts: ' / ' parts alternatives and brackets hold optional words.
    The optional words count only while they fit the word limit."""
    forms = []
    for phrase in text.replace("’", "'").split(" / "):
        words = [word.strip(" ,;:") for form in expand_brackets(phrase) for word in expand_slashes(form)]
        short = [word for word in words if fits(word, limit)]
        forms += [word for word in short or words if word and word not in forms]
    return list(dict.fromkeys(forms))


def read_answers(path, lines):
    """{number: text} and the sets that go in any order: {number: [every number of the set]}."""
    answers, sets = {}, {}
    for line in filter(None, (line.strip() for line in lines)):
        together = ANY_ORDER.fullmatch(line)
        if together:
            numbers = list(range(int(together[1]), int(together[2]) + 1))
            sets.update({n: numbers for n in numbers})
            continue
        match = ANSWER.fullmatch(line)
        if not match:
            raise PaperError(f"{path}: expected an answer such as '7. library', found {line!r}")
        if int(match[1]) in answers:
            raise PaperError(f"{path}: question {match[1]} has two answers")
        answers[int(match[1])] = match[2].strip()
    return answers, sets


# --- Text to HTML ---------------------------------------------------------------------------------------

class Page:
    """Turns a paper's text into HTML. picture(name, description) gives a picture's <img>."""

    def __init__(self, picture):
        self.picture = picture

    def inline(self, text):
        stars = text.replace("\\*", "\0")
        html = escape(stars, quote=False).replace("&lt;br&gt;", "<br/>")
        html = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", html)
        html = PICTURE.sub(lambda m: self.picture(m[2], m[1]), html)
        return MARK.sub(self.mark, html).replace("\0", "*")

    @staticmethod
    def mark(match):
        numbers = ",".join(str(n) for n in range(int(match[1]), int(match[2] or match[1]) + 1))
        if not match[3]:
            return f'<span class="q-slot" data-q="{numbers}"></span>'
        if match[3] == "answer":
            return f'<span class="q-ctl" data-q="{numbers}"></span>'
        return f'<span class="q-opt" data-q="{numbers}" data-v="{match[3]}"></span>'

    def table(self, rows):
        html = []
        cells = [[cell.strip() for cell in re.split(r"(?<!\\)\|", row.strip().strip("|"))] for row in rows]
        headed = len(cells) > 1 and all(re.fullmatch(r":?-+:?", cell) for cell in cells[1])
        for index, row in enumerate(cells):
            if headed and index == 1:
                continue
            tag = "th" if headed and index == 0 else "td"
            html.append("<tr>" + "".join(f"<{tag}>{self.inline(cell)}</{tag}>" for cell in row) + "</tr>")
        return "<table>" + "".join(html) + "</table>"

    def bullets(self, lines):
        """'• ' items, with 'o ' and '– ' items under them."""
        html, nested = [], False
        for line in lines:
            mark, text = line[0], self.inline(line[2:])
            if mark == "•":
                html.append(("</ul>" if nested else "") + ("</li>" if html else "") + f"<li>{text}")
                nested = False
            else:
                html.append(("" if nested else "<ul>") + f"<li>{text}</li>")
                nested = True
        return "<ul>" + "".join(html) + ("</ul>" if nested else "") + "</li></ul>"

    def blocks(self, lines):
        """Paragraphs, lists, tables, headings and pictures. Blank lines part paragraphs."""
        html, kind, held = [], None, []

        def flush():
            if held:
                html.append({"table": self.table, "list": self.bullets}.get(
                    kind, lambda rows: f"<p>{'<br/>'.join(self.inline(row) for row in rows)}</p>")(held))
                held.clear()

        for line in (line.strip() for line in lines):
            centred = re.fullmatch(r"-> (.+) <-", line)
            if not line or line.startswith("### ") or centred or PICTURE.fullmatch(line):
                flush()
                kind = None
                if line.startswith("### "):
                    html.append(f"<h3>{self.inline(line[4:])}</h3>")
                elif centred:
                    html.append(f'<p class="center">{self.inline(centred[1])}</p>')
                elif line:
                    html.append(f"<p>{self.inline(line)}</p>")
                continue
            now = ("table" if line.startswith("|") else "list" if line.startswith("• ")
                   or kind == "list" and re.match(r"[o–] ", line) else "text")
            if now != kind:
                flush()
                kind = now
            held.append(line)
        flush()
        return "".join(html)


# --- Question groups ----------------------------------------------------------------------------------

def read_options(path, kind, choose):
    """The options of 'A-F', 'i-x', 'M, S, A' or 'TWO of A-E', and how many to choose."""
    if kind in FIXED_OPTIONS:
        return FIXED_OPTIONS[kind], 1
    if not choose:
        return None, 1
    several = re.fullmatch(r"([A-Z]+) of (.+)", choose)
    listed = several[2] if several else choose
    count = COUNTS.get(several[1], 0) if several else 1
    span = re.fullmatch(r"([A-Za-z]+)-([A-Za-z]+)", listed)
    if span and span[1] in ROMAN and span[2] in ROMAN:
        options = ROMAN[ROMAN.index(span[1]):ROMAN.index(span[2]) + 1]
    elif span and len(span[1]) == len(span[2]) == 1:
        options = [chr(code) for code in range(ord(span[1]), ord(span[2]) + 1)]
    else:
        options = [option.strip() for option in listed.split(",")]
    if len(options) < 2 or not count:
        raise PaperError(f"{path}: can't read 'Choose: {choose}'")
    return options, count


def word_limit(text):
    """NO MORE THAN TWO WORDS AND/OR A NUMBER, as the instructions put it."""
    limit = re.search(r"\*\*([^*]*\b(?:WORDS?|NUMBERS?)\b[^*]*)\*\*", text)
    return re.sub(r"\s+", " ", limit[1]).strip(" .") if limit else None


def read_group(path, heading, lines, answers, sets, issues):
    """One 'Questions 1-7' section: (group for the library, its lines without the settings)."""
    first, last = int(heading[1]), int(heading[2] or heading[1])
    settings = {}
    body = list(lines)
    while body and (not body[0].strip() or re.match(r"(Type|Choose): ", body[0])):
        line = body.pop(0)
        if line.strip():
            name, _, value = line.partition(": ")
            settings[name] = value.strip()
    where = f"{path} questions {first}-{last}"
    kind = TYPES.get(settings.get("Type", "").lower())
    if not kind:
        raise PaperError(f"{where}: needs a 'Type:' line with one of: {', '.join(TYPE_LABELS.values())}")
    options, count = read_options(where, kind, settings.get("Choose"))
    control = "text" if options is None else "multi" if count > 1 else "choice"

    text = "\n".join(body)
    places = {}
    for match in MARK.finditer(text):
        numbers = list(range(int(match[1]), int(match[2] or match[1]) + 1))
        for n in numbers:
            places.setdefault(n, set()).add("gap" if not match[3] else "control" if match[3] == "answer" else "option")
            if not first <= n <= last:
                raise PaperError(f"{where}: {match[0]} belongs to another group of questions")
        if len(numbers) > 1 and sets.get(numbers[0]) != numbers:
            issues.append(f"{where}: {match[0]} needs '{numbers[0]}-{numbers[-1]} in any order:' in the answers")
        if match[3] and match[3] != "answer" and options and match[3] not in options:
            issues.append(f"{where}: {match[0]} isn't one of the options, {', '.join(options)}")

    limit = word_limit(text) if control == "text" else None
    questions = []
    for n in range(first, last + 1):
        if len(places.get(n, ())) != 1:
            issues.append(f"{where}: question {n} has {'no answer place' if n not in places else 'more than one kind of answer place'}")
        questions.append(read_question(where, n, answers, sets, options, limit, issues))
    rubric = re.sub(r"\*\*|\\", "", " ".join(re.split(r"\n\s*\n", MARK.split(text)[0].strip())[0].split()))
    group = {"first": first, "last": last, "type": kind, "input": control, "options": options,
             "limit": limit, "rubric": rubric[:400], "questions": questions}
    return group, body


def read_question(where, n, answers, sets, options, limit, issues):
    """A question with its key: accept lists the right answers, all the parts that are all needed."""
    text = answers.get(n, "")
    members = sets.get(n)
    question = {"n": n, "key": ", ".join(answers.get(m, "") for m in members) if members else text}
    if members:
        question["set"] = members
    if not text:
        issues.append(f"{where}: question {n} has no answer")
    parts = [accepted(part, limit) for part in text.split(" + ")]
    if len(parts) > 1:
        question["accept"], question["all"] = [], parts
    elif members and options:
        question["accept"] = [answers[m] for m in members if m in answers]
    else:
        question["accept"] = parts[0]
    wrong = [answer for answer in sum(question.get("all", []), question["accept"]) if options and answer not in options]
    if wrong:
        issues.append(f"{where}: the answer to question {n}, {text}, isn't one of the options")
    return question


# --- Papers ---------------------------------------------------------------------------------------------

def read_paper(path, skill, picture):
    """A test's Listening parts or Reading passages, and what to check: (sections, issues)."""
    name = path.relative_to(SOURCES).as_posix() if path.is_relative_to(SOURCES) else path.name
    paper, _, key = path.read_text(encoding="utf-8-sig").replace("\r\n", "\n").partition("\n# Answers\n")
    key, _, notes = key.partition("\n# Explanations\n")
    answers, sets = read_answers(name, key.split("\n"))
    explanations = {}
    for line in filter(None, map(str.strip, notes.splitlines())):
        match = ANSWER.fullmatch(line)
        if not match or int(match[1]) not in answers or int(match[1]) in explanations:
            raise PaperError(f"{name}: expected one explanation per keyed question, found {line!r}")
        explanations[int(match[1])] = match[2]
    page, issues = Page(picture), []
    sections, lines, heading = [], [], None

    def close():
        """File the lines since the last heading."""
        if not sections:
            if any(line.strip() for line in lines):
                raise PaperError(f"{name}: must start with '# {'Part' if skill == 'listening' else 'Passage'} 1'")
            return
        section, rows = sections[-1], lines
        if heading:
            group, rows = read_group(name, heading, lines, answers, sets, issues)
            for question in group["questions"]:
                if question["n"] in explanations:
                    question["explanation"] = explanations[question["n"]]
            section["groups"].append(group)
            section["questions"] += f"<p><strong>Question{'s' if heading[2] else ''} {heading[1]}{'–' + heading[2] if heading[2] else ''}</strong></p>"
        section["questions" if heading else "text"] += page.blocks(rows)

    for line in paper.split("\n"):
        start, group = SECTION.fullmatch(line.strip()), GROUP.fullmatch(line.strip())
        if start or group:
            close()
            lines, heading = [], group
            if start:
                sections.append({"number": int(start[1]), "title": start[2], "groups": [], "text": "", "questions": ""})
        elif re.match(r"##? ", line):
            raise PaperError(f"{name}: unknown heading {line.strip()!r}")
        else:
            lines.append(line)
    close()

    expected = 4 if skill == "listening" else 3
    if [section["number"] for section in sections] != list(range(1, expected + 1)):
        raise PaperError(f"{name}: expected {expected} {'parts' if skill == 'listening' else 'passages'}")
    asked = [n for section in sections for group in section["groups"] for n in range(group["first"], group["last"] + 1)]
    if asked != list(range(1, len(asked) + 1)):
        issues.append(f"{name}: the question numbers don't run from 1 to {len(asked)}")
    for n in sorted(set(answers) - set(asked)):
        issues.append(f"{name}: there is an answer to question {n}, but no question")

    result = []
    for section in sections:
        groups = section["groups"]
        entry = {"number": section["number"], "first": groups[0]["first"], "last": groups[-1]["last"], "groups": groups}
        if skill == "listening":
            entry["html"] = section["text"] + section["questions"]
        else:
            title = section["title"]
            entry["textHtml"] = (f"<h2>{page.inline(title)}</h2>" if title else "") + section["text"]
            entry["questionsHtml"] = section["questions"]
            entry["title"] = title or f"Reading Passage {section['number']}"
        result.append(entry)
    return result, issues


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    papers = [(path, skill) for skill in ("listening", "reading") for path in sorted((SOURCES / skill).glob("*/test-*.md"))
              if not sys.argv[1:] or path.parent.name in sys.argv[1:]]
    found = []
    for path, skill in papers:
        def picture(name, _, folder=path.parent):
            if not (folder / name).is_file():
                found.append(f"{path.relative_to(SOURCES).as_posix()}: picture {name} is missing")
            return name
        try:
            found += read_paper(path, skill, picture)[1]
        except PaperError as error:
            found.append(str(error))
    print("\n".join(found) or "Nothing to fix.")
    print(f"{len(papers)} papers read")
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
