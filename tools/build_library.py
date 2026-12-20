"""Build the Academic practice library for Cambridge IELTS 1-21 and Logbook Originals.

Inputs (data/sources)
  catalog.json, originals.json    imported books and independent mock tests
  listening/<book>/<test>.md      each Listening paper and its answers, with any maps and diagrams beside it
  reading/<book>/<test>.md        each Reading paper: passages, questions and answers (see papers.md)
  transcripts/<book>/<test>.md    each Listening test's transcript: "## Part 1" to "## Part 4", then a
                                  paragraph per turn ("WOMAN: Hello."), with [Q1] after the sentence
                                  that answers question 1
  writing/<book>/<test>.md        each Writing test: "# Task 1" and "# Task 2" as printed, with the
                                  Task 1 figure beside it, then its model or sample answers and the
                                  examiner's comments (see writing/README.md)
  speaking.json                   every test's Speaking: Part 1 and Part 3 topics with their
                                  questions, and the Part 2 task card
  audio.json                      where each Listening part starts in its test's recording
  writing-samples/                samples.json (Writing Task 1 reports and Task 2 essays, with model
                                  or sample answers) and task-1-NN.webp, the figure of each report

Outputs (data/library)
  index.js                        every book and test, with what each skill has
  books/<book>/<test>/            listening.js, reading.js, writing.js and speaking.js, with the
                                  answer keys, transcript and model answers as text
                                  listening.webm is supplied separately and never overwritten
                                  figures/ holds maps, diagrams and charts
  samples/writing.js              the Writing samples, with SVG drawings and WebP references
The build report (gaps and checks worth reviewing) goes to tmp/build-report.txt.

Each data file is a small script holding JSON, `(window.IELTS_LIBRARY ...)<slot> = {...};`: opened
from disk the app runs it (browsers refuse fetch() for local files), and served or read from a
picked folder it parses the JSON after ' = '. The run ends by refreshing the app bundle for opening
web/index.html from disk (tools/bundle_web.py).

Usage: python tools/build_library.py
"""

import argparse
import filecmp
from datetime import datetime, timezone
from html import escape, unescape
import json
import os
from pathlib import Path
import re
import shutil
import sys

from PIL import Image

from bundle_web import build as bundle_app
from figures import draw, stack
from papers import TYPE_LABELS, read_paper

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "data" / "sources"
CATALOG = SOURCES / "catalog.json"
SPEAKING = SOURCES / "speaking.json"
TRANSCRIPTS = SOURCES / "transcripts"
WRITING = SOURCES / "writing"
CHARTS = json.loads((WRITING / "figures.json").read_text(encoding="utf-8"))
AUDIO_MANIFEST = SOURCES / "audio.json"
WRITING_SAMPLES = SOURCES / "writing-samples"
REPORT = ROOT / "tmp" / "build-report.txt"
LIBRARY = ROOT / "data" / "library"
SKILLS = ("listening", "reading", "writing", "speaking")
SCHEMA_VERSION = 4
TIME_LIMITS = {"listening": 30 * 60, "reading": 60 * 60, "writing": 60 * 60, "speaking": 14 * 60}


class Figures:
    """A test's pictures, saved in its figures folder: reading/21/test-1-passage-2.webp becomes
    books/21/test-1/figures/reading-passage-2.webp."""

    def __init__(self, folder, skill, beside, issues):
        self.folder, self.skill, self.beside, self.issues = folder, skill, beside, issues
        self.placed = {}

    def __call__(self, name, description):
        """The <img> for a picture beside the test's text file. Its size holds its place while it loads."""
        source = self.beside.parent / name
        label = Path(name).stem.removeprefix(f"{self.beside.stem}-")
        target = f"{self.folder}/figures/{self.skill}-{label}.webp"
        if not source.is_file():
            self.issues.append(f"{self.beside.relative_to(SOURCES).as_posix()}: picture {name} is missing")
            return ""
        if self.placed.setdefault(target, source) != source:
            raise ValueError(f"{self.beside}: {name} and {self.placed[target].name} would both be saved as {target}")
        place_image(source, LIBRARY / target)
        with Image.open(source) as image:
            width, height = image.size
        scan = f'<img alt="{escape(description)}" src="{target}" width="{width}" height="{height}"/>'
        drawing = source.with_suffix(".svg")
        if self.skill != "writing" and drawing.is_file():
            return (f'<span class="task-figure paper-drawing">{redrawn_figure(drawing)}'
                    f'<span class="paper-scan" hidden>{scan}</span></span>')
        return scan


def place_image(source, target):
    """A picture as WebP in the library, made again only when its source changes."""
    if source.suffix.lower() == ".webp":
        link_file(source, target)
        return
    if target.is_file() and target.stat().st_mtime >= source.stat().st_mtime:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        image = image.convert("RGBA") if image.mode in ("P", "LA", "RGBA") else image.convert("RGB")
        image.save(target, "WEBP", quality=82, method=6)


def link_file(source, target):
    """Put a picture in the library without a second copy: a hard link where the disk allows it."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file() and (target.samefile(source) or filecmp.cmp(target, source, shallow=False)):
        return
    target.unlink(missing_ok=True)
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


# --- Listening and Reading ----------------------------------------------------------------------------

def scored_skill(skill, book, test, folder, audio, issues):
    """A Listening or Reading test from its text file (tools/papers.py reads it)."""
    path = SOURCES / skill / book / f"{test['id']}.md"
    if not path.is_file():
        issues.append(f"{book} {test['id']} {skill}: no {path.relative_to(ROOT).as_posix()}")
        return None
    figures = Figures(folder, skill, path, issues)
    sections, found = read_paper(path, skill, figures)
    issues.extend(found)
    data = {"timeLimit": TIME_LIMITS[skill], "questionCount": sections[-1]["last"]}
    if skill == "listening":
        for part in sections:
            if part["number"] in audio:
                part["audio"] = audio[part["number"]]
        lines = transcript(book, test, data["questionCount"], issues)
        for section in lines or []:
            offsets = audio.get(section["number"], {}).pop("turns", None)
            if offsets is not None:
                for line, offset in zip(section["lines"], offsets, strict=True):
                    line["start"] = offset
        data.update(parts=sections, audioComplete=all("audio" in part for part in sections), transcript=lines)
    else:
        data["passages"] = sections
    return data


# --- Transcripts and Writing ---------------------------------------------------------------------------

def text_sections(path):
    """A Markdown file's sections: [(heading, [paragraph, ...])]. Blank lines part the paragraphs."""
    sections = []
    for block in re.split(r"\n\s*\n", path.read_text(encoding="utf-8-sig").replace("\r\n", "\n")):
        block = block.strip()
        while block.startswith("#"):
            heading, _, block = block.partition("\n")
            sections.append((heading.strip(), []))
            block = block.strip()
        if not block:
            continue
        if not sections:
            raise ValueError(f"{path.relative_to(ROOT)} must start with a heading, not {block[:40]!r}")
        sections[-1][1].append(block)
    return sections


SPEAKER = re.compile(r"^([A-Z][A-Z0-9 .'&-]{0,40}): +")
QUESTION_MARK = re.compile(r"\[Q(\d+)\]")
TIME_MARK = re.compile(r"^\[(\d+):([0-5]\d(?:\.\d+)?)\] +")


def transcript(book, test, count, issues):
    """A Listening transcript from transcripts/<book>/<test>.md: [{number, lines: [{speaker, text}]}].

    A paragraph with no name carries on from the speaker before it. [Q7] in the text marks the answer
    to question 7.
    """
    path = TRANSCRIPTS / book / f"{test['id']}.md"
    if not path.is_file():
        return None
    parts = []
    sections = text_sections(path)
    automatic = bool(sections and sections[0] == ("# Machine transcript", []))
    for heading, paragraphs in sections[int(automatic):]:
        match = re.fullmatch(r"## Part ([1-4])", heading)
        if not match:
            raise ValueError(f"{path.relative_to(ROOT)}: expected '## Part 1' to '## Part 4', found {heading!r}")
        lines = []
        for paragraph in paragraphs:
            paragraph = re.sub(r"\s+", " ", paragraph)
            if automatic:
                stamp = TIME_MARK.match(paragraph)
                if not stamp:
                    raise ValueError(f"{path}: missing timestamp in {paragraph[:50]}")
                lines.append({"start": 60 * int(stamp[1]) + float(stamp[2]), "speaker": "",
                              "text": paragraph[stamp.end():]})
                continue
            speaker = SPEAKER.match(paragraph)
            lines.append({"speaker": speaker[1] if speaker else "", "text": paragraph[speaker.end():] if speaker else paragraph})
        parts.append({"number": int(match[1]), "lines": lines})
        if automatic:
            parts[-1]["source"] = "machine"
    if [part["number"] for part in parts] != [1, 2, 3, 4]:
        issues.append(f"{book} {test['id']} transcript: found parts {[part['number'] for part in parts]}")
    beyond = sorted({int(n) for part in parts for line in part["lines"] for n in QUESTION_MARK.findall(line["text"]) if not 1 <= int(n) <= count})
    if beyond:
        issues.append(f"{book} {test['id']} transcript: marks questions {beyond}, but the test has {count}")
    return parts


FIGURE_LINE = re.compile(r"!\[([^\]]*)\]\(([^()\s]+)\)")
WRITING_HEADING = re.compile(r"# (?:Task ([12])|(Model|Practice) answer: Task ([12])|(Sample) answer: Task ([12]), Band (\d(?:\.\d)?))")


def writing(book, test, folder, issues):
    """Writing from writing/<book>/<test>.md: both tasks, then any model or sample answers with comments."""
    path = WRITING / book / f"{test['id']}.md"
    where = f"{book} {test['id']} writing"
    if not path.is_file():
        issues.append(f"{where}: no {path.relative_to(ROOT).as_posix()}")
        return None
    figures = Figures(folder, "writing", path, issues)
    tasks, samples, notes = [], [], []
    for heading, paragraphs in text_sections(path):
        if heading == "## Examiner's comment" and samples:
            samples[-1]["comment"] = paragraphs
            continue
        match = WRITING_HEADING.fullmatch(heading)
        if not match:
            raise ValueError(f"{path.relative_to(ROOT)}: unknown heading {heading!r}; see data/sources/writing/README.md")
        if match[1]:
            task, note = writing_task(path, int(match[1]), paragraphs, figures)
            tasks.append(task)
            notes += note
        else:
            samples.append({"task": int(match[3] or match[5]), "kind": "model" if match[2] else "sample",
                            "band": match[6], "answer": paragraphs, "comment": []})
            if match[2] == "Practice":
                samples[-1]["source"] = "logbook"
    if [task["number"] for task in tasks] != [1, 2]:
        issues.append(f"{where}: found tasks {[task['number'] for task in tasks]}")
    return {"timeLimit": TIME_LIMITS["writing"], "note": " ".join(notes) or None, "tasks": tasks, "samples": samples}


def writing_task(path, number, paragraphs, figures):
    """One task as the exam screen shows it: (task, notes)."""
    minutes, words = (20, 150) if number == 1 else (40, 250)
    html, prompt, notes = [], [], []
    figure = redrawn = False
    for paragraph in paragraphs:
        picture = FIGURE_LINE.fullmatch(paragraph)
        if picture:
            figure = True
            if picture[2].endswith(".html"):
                html.append(f'<div class="task-figure">{redrawn_figure(path.parent / picture[2])}</div>')
                redrawn = path.parent.name != "originals"
            else:
                scan = figures(picture[2], picture[1])
                key = path.parent.name + path.stem.removeprefix("test-")
                plan = (path.parent / picture[2]).with_suffix(".svg")
                if key in CHARTS or plan.is_file():
                    redrawn = True
                    drawing = redrawn_figure(plan) if plan.is_file() else "".join(draw(spec) for spec in CHARTS[key])
                    approximate = any(spec[0] in ("line", "bar", "horizontal") and spec[-1] is not True
                                      for spec in CHARTS.get(key, []))
                    caption = "Redrawn for practice." + (" Unlabelled values are approximate." if approximate else "")
                    html.append(f'<div class="task-figure">{drawing}</div>'
                                f'<small class="drawing-note">{caption}</small>'
                                f'<details class="source-figure"><summary>View source scan</summary>{scan}</details>')
                else:
                    html.append(f"<p>{scan}</p>")
        elif paragraph.startswith(">"):
            notes.append(re.sub(r"\s*\n>\s*", " ", paragraph.lstrip("> ")))
        # The exam screen prints the time and length above the task, as the real test does.
        elif re.fullmatch(r"You should spend about \d+ minutes on this task\.", paragraph):
            minutes = int(re.search(r"\d+", paragraph)[0])
        elif re.fullmatch(r"(?:You should write|Write) at least \d+ words\.", paragraph):
            words = int(re.search(r"\d+", paragraph)[0])
        else:
            lines = paragraph.split("\n")
            if all(line.startswith("- ") for line in lines):
                html.append("<ul>" + "".join(f"<li>{escape(line[2:], quote=False)}</li>" for line in lines) + "</ul>")
            else:
                html.append(f"<p>{'<br/>'.join(escape(line, quote=False) for line in lines)}</p>")
            prompt.append(" ".join(lines))
    task = {"number": number, "html": "".join(html), "minutes": minutes, "minWords": words, "prompt": " ".join(prompt)}
    if redrawn:
        task["redrawn"] = True
    if number == 1 and not figure:
        task["chartMissing"] = True
        figures.issues.append(f"{path.relative_to(SOURCES).as_posix()}: no figure for Task 1")
    return task, notes


def redrawn_figure(path):
    """A redrawn chart: one table or vector drawing with nothing that loads or runs."""
    markup = path.read_text(encoding="utf-8").strip()
    if not markup.startswith(("<table", "<svg")) or re.search(
            r"<(?:script|iframe|object|embed|foreignObject|style|link)\b|\son\w+\s*=|(?:href|src)=['\"](?!#)", markup, re.I):
        raise ValueError(f"Expected a self-contained table or SVG in {path}")
    return markup


SPEAKING_NOTES = {
    "adapted": "This book's Speaking tests use an older role-play format, so this is a modern three-part test on the "
               "same topic.",
}


def speaking(book, test, typed):
    """Parts 1-3 from data/sources/speaking.json."""
    entry = typed.get(f"{book}/{test['id']}")
    if not entry:
        return None
    note = " ".join(filter(None, [test.get("skills", {}).get("speaking", {}).get("note"), SPEAKING_NOTES.get(entry["source"])])) or None
    parts = [{"number": 1, "topics": entry["part1"], "speak": 5 * 60},
             {"number": 2, "card": entry["part2"], "prepare": 60, "speak": 2 * 60},
             {"number": 3, "topics": entry["part3"], "speak": 5 * 60}]
    data = {"timeLimit": TIME_LIMITS["speaking"], "note": note, "source": entry["source"], "parts": parts}
    timing = SOURCES / "examiner" / f"{test['id']}.json"
    if book == "originals" and timing.is_file():
        data["examiner"] = json.loads(timing.read_text(encoding="utf-8"))
    return data


# --- The library files ----------------------------------------------------------------------------------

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
            if "turns" in part:
                audio[(part["book"], part["test"])][part["part"]]["turns"] = part["turns"]
    return audio


def summarise(skill_data, skill):
    if not skill_data:
        return None
    if skill in ("listening", "reading"):
        sections = skill_data["parts"] if skill == "listening" else skill_data["passages"]
        questions = [q for s in sections for g in s["groups"] for q in g["questions"]]
        keyed = sum(1 for q in questions if q["accept"] or q.get("all"))
        summary = {"questions": skill_data["questionCount"], "keyed": keyed}
        # Match practice suggestions without opening every paper and its media.
        counts = {}
        for section in sections:
            for group in section["groups"]:
                kind = group["type"]
                counts[kind] = counts.get(kind, 0) + len(group["questions"])
        summary["typeCounts"] = counts
        if skill == "listening":
            durations = [p["audio"]["duration"] for p in sections if p.get("audio") and p["audio"].get("duration")]
            summary["audio"] = skill_data["audioComplete"]
            summary["duration"] = round(sum(durations), 1) if durations else None
        return summary
    if skill == "writing":
        return {"tasks": len(skill_data["tasks"]), "chartMissing": any(task.get("chartMissing") for task in skill_data["tasks"])}
    return {"parts": len(skill_data["parts"])}


def original_topics(data):
    """Index short labels only. Searching must not load papers or reveal answers."""
    topics = {}
    if data["reading"]:
        topics["reading"] = [part["title"] for part in data["reading"]["passages"]]
    if data["listening"]:
        topics["listening"] = [unescape(title) for part in data["listening"]["parts"]
                               for title in re.findall(r"<h3>([^<]+)</h3>", part["html"])]
    if data["speaking"]:
        topics["speaking"] = [topic["topic"] for part in data["speaking"]["parts"]
                              for topic in part.get("topics", [])]
    if data["writing"]:
        figure = data["writing"]["tasks"][0]["html"]
        label = re.search(r'aria-label="([^"]+)"|<(?:caption|title)\b[^>]*>([^<]+)<', figure)
        kind = re.search(r"\b(table|bar chart|line graph|graph|pie charts?|plans|diagram)\b", figure, re.I)
        topics["writing"] = ([unescape(label[1] or label[2])] if label else []) + (
            [kind[1].capitalize()] if kind else [])
    return topics


def main():
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    catalog["books"].append(json.loads((SOURCES / "originals.json").read_text(encoding="utf-8")))
    typed_speaking = json.loads(SPEAKING.read_text(encoding="utf-8"))
    audio = load_audio()
    issues = []
    index = {"schema": SCHEMA_VERSION, "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
             "questionTypes": TYPE_LABELS, "timeLimits": TIME_LIMITS, "books": []}
    for book in catalog["books"]:
        book_id = book["id"]
        entry = {"id": book_id, "title": book["title"], "note": book.get("note"), "tests": []}
        for test in book["tests"]:
            if test["track"] != "academic":
                continue
            folder = f"books/{book_id}/{test['id']}"
            recording = audio.get((book_id, test["id"]), {})
            data = {
                "listening": scored_skill("listening", book_id, test, folder, recording, issues),
                "reading": scored_skill("reading", book_id, test, folder, {}, issues),
                "writing": writing(book_id, test, folder, issues),
                "speaking": speaking(book_id, test, typed_speaking),
            }
            summary = {"id": test["id"], "title": test["title"], "track": test["track"], "folder": folder}
            if book_id == "originals":
                summary["topics"] = original_topics(data)
            for skill in SKILLS:
                if not data[skill]:
                    continue
                module = {"schema": SCHEMA_VERSION, "book": book_id, "bookTitle": book["title"], "test": test["id"],
                          "title": test["title"], **data[skill]}
                target = LIBRARY / folder / f"{skill}.js"
                target.parent.mkdir(parents=True, exist_ok=True)
                write_data(target, module, f'.tests["{folder}/{skill}"]')
                summary[skill] = summarise(data[skill], skill)
            entry["tests"].append(summary)
        if entry["tests"]:
            index["books"].append(entry)
    samples = writing_samples()
    if samples:
        index["samples"] = samples
    write_data(LIBRARY / "index.js", index, ".index")

    keyed = [(b["id"], t["id"], s, t[s]) for b in index["books"] for t in b["tests"] for s in ("listening", "reading") if s in t]
    complete = sum(1 for *_, s in keyed if s["keyed"] >= s["questions"])
    unheard = [(b["id"], t["id"]) for b in index["books"] for t in b["tests"] if "listening" in t and not t["listening"]["audio"]]
    lines = [f"Library built {index['generated']}",
             f"{len(index['books'])} books, {sum(len(b['tests']) for b in index['books'])} tests, "
             f"{sum(s['questions'] for *_, s in keyed):,} Listening and Reading questions",
             f"Answer keys complete for {complete} of {len(keyed)} Listening/Reading sections", ""]
    lines += [f"{b} {t} listening: no recording in books/{b}/{t}/listening.webm" for b, t in unheard]
    lines += issues
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:4]))
    print(f"Report: {REPORT.relative_to(ROOT)} ({len(issues)} notes)")
    print("App bundle for opening web/index.html from disk: " + ("rebuilt" if bundle_app() else "up to date"))


def writing_samples():
    """The Writing samples: samples/writing.js and each Task 1 figure, from data/sources/writing-samples."""
    source = WRITING_SAMPLES / "samples.json"
    if not source.is_file():
        return None
    specs = json.loads((WRITING_SAMPLES / "figures.json").read_text(encoding="utf-8"))
    data = json.loads(source.read_text(encoding="utf-8"))
    for sample in data["task1"]:
        figure = WRITING_SAMPLES / sample["figure"]
        target = f"samples/task-1/{sample['id']:02d}.webp"
        link_file(figure, LIBRARY / target)
        with Image.open(figure) as image:
            sample["figure"] = {"src": target, "w": image.width, "h": image.height}
        spec = specs.get(f"{sample['id']:02d}")
        plan = figure.with_suffix(".svg")
        if isinstance(spec, str):
            # Some study reports use exactly the same visual as a full paper.
            plan = WRITING / spec[:2] / f"test-{spec[2]}-task-1.svg"
            spec = CHARTS.get(spec)
        if spec or plan.is_file():
            markup, width, height = stack([draw(chart) for chart in spec] if spec else [redrawn_figure(plan)])
            drawing = target.replace(".webp", ".svg")
            output = LIBRARY / drawing
            if not output.exists() or output.read_text(encoding="utf-8") != markup:
                output.write_text(markup, encoding="utf-8")
            sample["figure"] = {"src": drawing, "w": width, "h": height, "original": sample["figure"]}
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


if __name__ == "__main__":
    main()
