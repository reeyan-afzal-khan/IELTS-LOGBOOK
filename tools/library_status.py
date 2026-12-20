"""Validate the Academic test library without executing JavaScript or rebuilding any files.

Run python tools/library_status.py [--json PATH]. Structural errors exit with status 1.
Declared chart gaps and unavailable study extras are listed separately. A broken file
reference is always an error, even when the link belongs to a study page.
"""

import argparse
from collections import Counter, defaultdict
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import re

LIBRARY = Path(__file__).resolve().parents[1] / "data" / "library"
SECTIONS = {"listening": ("parts", 4), "reading": ("passages", 3),
            "writing": ("tasks", 2), "speaking": ("parts", 3)}
WRAPPER = "(window.IELTS_LIBRARY = window.IELTS_LIBRARY || { tests: {} })"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_data(path, slot):
    """Validate the slot used on disk and the JSON read by the server and folder picker."""
    text = path.read_text(encoding="utf-8-sig").strip()
    prefix = f"{WRAPPER}{slot} = "
    require(text.startswith(prefix) and text.endswith(";"), f"expected a library script assigning {slot}")
    data = json.loads(text[len(prefix):-1])
    require(isinstance(data, dict) and data.get("schema") == 4, "expected a schema 4 object")
    return data


def nonblank(value):
    return isinstance(value, str) and bool(value.strip())


def keyed(question):
    def alternatives(values):
        return isinstance(values, list) and any(nonblank(value) for value in values)

    # In a two-field answer each required field needs its own set of accepted variants.
    both = question.get("all")
    if both:
        return isinstance(both, list) and all(alternatives(field) for field in both)
    return alternatives(question.get("accept"))


def check_sequence(row, numbers):
    require(numbers and row["first"] == numbers[0] and row["last"] == numbers[-1]
            and all(type(n) is int and n == numbers[0] + i for i, n in enumerate(numbers)),
            f"invalid question sequence starting at {row.get('first')}")


class Paper(HTMLParser):
    """Find answer controls and image paths in rendered HTML, including quoted attributes."""

    def __init__(self, markup):
        super().__init__()
        self.positions = set()
        self.media = []
        self.figure = False
        self.feed(markup)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ("img", "audio", "video", "source"):
            self.media.append(attrs.get("src"))
        if tag in ("img", "svg", "table"):
            self.figure = True
        if {"q-opt", "q-slot", "q-ctl"}.intersection((attrs.get("class") or "").split()):
            self.positions.update(int(n) for n in (attrs.get("data-q") or "").split(","))


def media_refs(value):
    if isinstance(value, list):
        for item in value:
            yield from media_refs(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            if key == "src":
                yield item
            elif key.lower().endswith("html") and item:
                yield from Paper(item).media
            else:
                yield from media_refs(item)


def check_questions(section, skill):
    """Position numbers come from the paper, not a fixed 40-question assumption."""
    positions, unkeyed = [], []
    for group in section["groups"]:
        questions = group["questions"]
        numbers = [q["n"] for q in questions]
        check_sequence(group, numbers)
        require(group.get("input") in ("text", "choice", "multi"), f"Q{numbers[0]} has no input type")
        if group["input"] != "text":
            require(group.get("options"), f"Q{numbers[0]} has no options")
        positions.extend(numbers)
        unkeyed.extend(q["n"] for q in questions if not keyed(q))
        require(all(nonblank(q.get("key")) for q in questions),
                f"incomplete answer key text for Q{numbers[0]} to Q{numbers[-1]}")

    check_sequence(section, positions)
    if skill == "reading":
        require(nonblank(section.get("textHtml")), f"missing passage {section['number']}")
    html = section.get("questionsHtml" if skill == "reading" else "html")
    require(nonblank(html), f"missing question paper in section {section['number']}")
    mismatch = set(positions) ^ Paper(html).positions
    require(not mismatch, f"answer controls disagree with questions {sorted(mismatch)}")
    return positions, unkeyed


def check_recording(parts, summary):
    elapsed = 0
    for part in parts:
        audio = part.get("audio") or {}
        require(nonblank(audio.get("src")), f"missing recording for part {part['number']}")
        require(audio["src"] == parts[0]["audio"]["src"], "expected one recording for this test")
        require(math.isclose(audio["start"], elapsed, abs_tol=0.1),
                f"incorrect start time for part {part['number']}")
        require(math.isfinite(audio["duration"]) and audio["duration"] > 0,
                f"invalid duration for part {part['number']}")
        elapsed += audio["duration"]
    require(summary.get("audio") and math.isclose(summary["duration"], elapsed, abs_tol=0.1),
            "recording summary disagrees with the parts")


def check_transcript(parts, count, sections):
    require([part["number"] for part in parts] == [1, 2, 3, 4], "expected transcript parts 1 to 4")
    for part, section in zip(parts, sections):
        require(part["lines"] and all(nonblank(line["text"]) for line in part["lines"]), f"empty transcript in part {part['number']}")
        if part.get("source") == "machine" or any("start" in line for line in part["lines"]):
            starts = [line["start"] for line in part["lines"]]
            require(0 <= starts[0] and starts[-1] < section["audio"]["duration"]
                    and all(a < b for a, b in zip(starts, starts[1:])),
                    f"invalid transcript times in part {part['number']}")
        marked = [int(n) for line in part["lines"] for n in re.findall(r"\[Q(\d+)\]", line["text"])]
        require(all(1 <= n <= count for n in marked), f"transcript part {part['number']} marks a question the test doesn't have")


def check_speaking(parts):
    for part in (parts[0], parts[2]):
        require(part.get("topics") and all(topic.get("questions") and all(map(nonblank, topic["questions"]))
                                           for topic in part["topics"]),
                f"missing speaking questions in part {part['number']}")
    card = parts[1]["card"]
    require(nonblank(card.get("task")) and card.get("points") and all(map(nonblank, card["points"])),
            "incomplete part 2 topic card")


class Audit:
    def __init__(self, library):
        self.library = library.resolve()
        self.errors = []
        self.incomplete = []
        self.supplements = defaultdict(list)
        self.files = set()
        self.counts = Counter()

    def check_media(self, owner, data):
        for src in media_refs(data):
            if (not nonblank(src) or not re.fullmatch(r"(?:books|samples)/[\w./-]+", src)
                    or ".." in src.split("/")):
                self.errors.append(f"{owner}: invalid media path {src!r}")
                continue
            if src in self.files:
                continue
            self.files.add(src)
            path = (self.library / src).resolve()
            if self.library not in path.parents or not path.is_file() or not path.stat().st_size:
                self.errors.append(f"{owner}: missing or empty media file {src}")

    def check_module(self, folder, skill, data, summary):
        field, expected = SECTIONS[skill]
        sections = data[field]
        require([s["number"] for s in sections] == list(range(1, expected + 1)),
                f"expected {field} 1 to {expected}")
        require(data["timeLimit"] > 0, "missing time limit")
        if skill in ("listening", "reading"):
            positions, missing = [], []
            for section in sections:
                numbers, unkeyed = check_questions(section, skill)
                positions.extend(numbers)
                missing.extend(unkeyed)
            count = len(positions)
            self.counts["questions"] += count
            self.counts["keyed"] += count - len(missing)
            require(positions == list(range(1, count + 1)), "question numbers skip or repeat across sections")
            require(data.get("questionCount") == summary.get("questions") == count,
                    f"question count disagrees with {count} positions")
            require(not missing, f"missing answer keys for questions {missing}")
            require(summary.get("keyed") == count, f"index should list {count} keyed questions")
            if skill == "listening":
                require(data.get("audioComplete"), "recording marked incomplete")
                check_recording(sections, summary)
                self.counts["recordings"] += 1
                if data.get("transcript"):
                    check_transcript(data["transcript"], count, sections)
                else:
                    self.supplements["transcripts"].append(folder)
        else:
            require(summary.get(field) == expected, f"index should list {expected} {field}")
            if skill == "speaking":
                check_speaking(sections)
                return
            for task in sections:
                require(nonblank(task.get("html")), f"missing task {task['number']}")
                require(task["minWords"] > 0 and task["minutes"] > 0, "invalid Writing limits")
            task = sections[0]
            missing = bool(task.get("chartMissing"))
            require(missing == summary.get("chartMissing"), "chart status disagrees with the index")
            if missing:
                self.incomplete.append(folder)
            else:
                require(Paper(task["html"]).figure, "Task 1 has no visual")
            for sample in data["samples"]:
                require(sample["task"] in (1, 2) and sample["answer"] and all(map(nonblank, sample["answer"] + sample["comment"])),
                        "empty model or sample answer")
                require(sample["kind"] == "model" or sample["kind"] == "sample" and sample["band"], "sample answer without a band")
            if not data["samples"]:
                self.supplements["writing models"].append(folder)

    def check_samples(self, counts):
        """The Study material page: Task 1 reports with a chart each, and Task 2 essays."""
        data = read_data(self.library / "samples" / "writing.js", '.tests["samples/writing"]')
        self.check_media("samples/writing.js", data)
        for task, needs in (("task1", ("prompt", "figure", "answer")), ("task2", ("prompt", "title", "answer"))):
            rows = data[task]
            require(len(rows) == counts.get(task), f"index should list {len(rows)} {task} samples")
            require([row["id"] for row in rows] == list(range(1, len(rows) + 1)), f"{task} IDs skip or repeat")
            for row in rows:
                require(all(row.get(field) for field in needs), f"{task} sample {row['id']} is incomplete")
            self.counts[f"{task}Samples"] = len(rows)

    def check_index(self):
        index = read_data(self.library / "index.js", ".index")
        self.check_media("index.js", index)
        tests = set()
        books = set()
        for book in index["books"]:
            book_id = book["id"]
            require(re.fullmatch(r"\d{2}|originals", book_id) and book_id not in books, "invalid or duplicate book ID")
            books.add(book_id)
            self.counts["books"] += 1
            for test in book["tests"]:
                if test.get("track") != "academic":
                    continue
                name = test["id"]
                folder = test.get("folder")
                if not re.fullmatch(r"test-\d+", name) or folder != f"books/{book_id}/{name}" or folder in tests:
                    self.errors.append(f"{book_id}/{name}: invalid or duplicate test folder {folder!r}")
                    continue
                tests.add(folder)
                self.counts["tests"] += 1
                for skill in SECTIONS:
                    path = f"{folder}/{skill}.js"
                    self.counts["modules"] += 1
                    try:
                        data = read_data(self.library / path, f'.tests["{folder}/{skill}"]')
                        require(data["book"] == book_id and data["test"] == name, "wrong book or test ID")
                        self.check_media(path, data)
                        require(isinstance(test.get(skill), dict), "missing skill summary in index.js")
                        self.check_module(folder, skill, data, test[skill])
                    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
                        self.errors.append(f"{path}: {exc}")
        require(tests, "no Academic tests found")
        if index.get("samples"):
            try:
                self.check_samples(index["samples"].get("writing") or {})
            except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
                self.errors.append(f"samples/writing.js: {exc}")
        # Use the catalogue only for coverage. Older books have varying question counts.
        catalog = self.library.parent / "sources" / "catalog.json"
        if catalog.is_file():
            source = json.loads(catalog.read_text(encoding="utf-8-sig"))
            originals = catalog.with_name("originals.json")
            if originals.is_file():
                source["books"].append(json.loads(originals.read_text(encoding="utf-8-sig")))
            expected = {f"books/{book['id']}/{test['id']}" for book in source["books"]
                        for test in book.get("tests", []) if test["track"] == "academic"}
            self.errors.extend(f"index.js: missing test {folder}" for folder in sorted(expected - tests))


def audit(library=LIBRARY):
    checks = Audit(library)
    try:
        checks.check_index()
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        checks.errors.append(f"index.js: {exc}")
    checks.counts.update(mediaFiles=len(checks.files), errors=len(checks.errors),
                         missingCharts=len(checks.incomplete))
    return {"summary": checks.counts, "errors": checks.errors, "missingCharts": checks.incomplete,
            "unavailableExtras": checks.supplements}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--json", type=Path, metavar="PATH", help="Write a detailed JSON report.")
    args = parser.parse_args()
    report = audit()
    counts = report["summary"]
    print(f"Academic library: {counts['books']} books, {counts['tests']} tests, {counts['modules']} modules.")
    print(f"{counts['keyed']:,}/{counts['questions']:,} answers keyed, {counts['recordings']} recordings, "
          f"{counts['mediaFiles']:,} referenced media files.")
    if counts["task1Samples"] or counts["task2Samples"]:
        print(f"Writing samples: {counts['task1Samples']} Task 1 reports, {counts['task2Samples']} Task 2 essays.")
    if report["missingCharts"]:
        print("Incomplete Writing Task 1 (no chart): " + ", ".join(report["missingCharts"]))
    if report["unavailableExtras"]:
        print("Optional material unavailable: " + ", ".join(
            f"{name} ({len(tests)})" for name, tests in sorted(report["unavailableExtras"].items())) + ".")
    print(f"Structural errors: {counts['errors']}")
    for message in report["errors"][:12]:
        print(f"  {message}")
    if counts["errors"] > 12:
        print("  Use --json PATH for the complete list.")
    if args.json:
        try:
            args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        except OSError as exc:
            parser.error(str(exc))
    return int(bool(report["errors"]))


if __name__ == "__main__":
    raise SystemExit(main())
