"""Check the practice library for missing pages and content, and list what to gather.

Reads the library the app uses (data/library: index.js, tests/, pages/, audio/) and the
import catalog, then writes docs/catalogue/library-status.json: every book, test and
module with its counts and status, and a list of material to gather. The file holds
metadata only (titles, counts, statuses and our own notes), never text from the books,
so it is safe to keep in Git. docs/catalogue/catalogue.typ turns it into a PDF.

Usage: python tools/library_status.py [--pdf]
  --pdf   also compile docs/catalogue/catalogue.pdf with the Typst compiler in
          .typst-setup/bin (or typst on PATH)
"""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
LIBRARY = ROOT / "data" / "library"
CATALOG = ROOT / "data" / "catalog.json"
AUDIO_MASTERS = ROOT / "data" / "sources" / "audio"
BOOK_PDFS = ROOT / "data" / "sources" / "books"
OUTPUT = ROOT / "docs" / "catalogue"
SERIES = range(1, 22)  # Cambridge IELTS 1-21

# What a complete test has, module by module. General Training tests in Books 1-10 have
# only Reading and Writing; their Listening and Speaking are the Academic tests'.
EXPECTED = {"listening": {"questions": 40, "parts": 4},
            "reading": {"questions": 40, "passages": 3},
            "writing": {"tasks": 2},
            "speaking": {"parts": 3}}
MODULES = ("listening", "reading", "writing", "speaking")
GATHER = {
    "book": "Book PDF",
    "audio": "Listening recordings",
    "key": "Answer key pages",
    "paper": "Question paper pages",
    "transcript": "Listening transcripts",
    "model": "Writing model answers",
    "pages": "Page images",
    "edition": "General Training edition",
}


def read_data(path):
    """The JSON inside a library data file, "(window.IELTS_LIBRARY = ...)<slot> = {...};"."""
    text = path.read_text(encoding="utf-8")
    start = text.index(" = ", text.index("})")) + 3
    return json.loads(text[start:text.rindex(";")])


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def page_refs(value):
    """Every page or audio file a test file points to."""
    if isinstance(value, dict):
        source = value.get("src")
        if isinstance(source, str) and source.startswith(("pages/", "audio/")):
            yield source
        for item in value.values():
            yield from page_refs(item)
    elif isinstance(value, list):
        for item in value:
            yield from page_refs(item)


def catalog_notes():
    """{(book, test, skill): note} and {book: note} from the import catalog."""
    module_notes, book_notes = {}, {}
    for book in read_json(CATALOG)["books"] if CATALOG.is_file() else []:
        if book.get("note"):
            book_notes[book["id"]] = book["note"]
        for test in book.get("tests", []):
            for skill, material in test.get("skills", {}).items():
                if material.get("note"):
                    module_notes[book["id"], test["id"], skill] = material["note"]
    return module_notes, book_notes


# Each check returns (counts, findings). A finding is (gap, text): gap names the material to
# gather (a GATHER key), or None for something that is just how this book is printed.

def missing_parts(items, expected, noun):
    """'Part 4 missing …' for the numbered parts, passages or tasks a module lacks."""
    found = {item.get("number") for item in items}
    gone = [number for number in range(1, expected + 1) if number not in found] or [expected]
    names = f"{noun} {gone[0]}" if len(gone) == 1 else f"{noun}s {', '.join(map(str, gone[:-1]))} and {gone[-1]}"
    return f"{names} missing from the question paper"


def key_finding(keyed, questions, answer_pages):
    if keyed == 0 and not answer_pages:
        return "key", "no answer key in this copy"
    return "key", f"{keyed} of {questions} answers keyed"


def listening_status(data, summary):
    findings = []
    expected = EXPECTED["listening"]
    parts, keyed = len(data["parts"]), summary.get("keyed", 0)
    if parts < expected["parts"]:
        findings.append(("paper", missing_parts(data["parts"], expected["parts"], "Part")))
    elif data["questionCount"] != expected["questions"]:
        findings.append((None, f"{data['questionCount']} questions, as printed in this edition"))
    if keyed < data["questionCount"]:
        findings.append(key_finding(keyed, data["questionCount"], data.get("answerPages")))
    recorded = sum(1 for part in data["parts"] if part.get("audio"))
    if not data.get("audioComplete"):
        findings.append(("audio", "no recording" if not recorded else f"recordings for {recorded} of {parts} parts"))
    has_transcript = bool((data.get("transcript") or {}).get("pages"))
    if not has_transcript:
        findings.append(("transcript", "no transcript"))
    minutes = sum((part.get("audio") or {}).get("duration", 0) for part in data["parts"]) / 60
    return {"questions": data["questionCount"], "keyed": keyed, "parts": parts, "recorded": recorded,
            "minutes": round(minutes, 1), "transcript": has_transcript}, findings


def reading_status(data, summary, track):
    findings = []
    expected = EXPECTED["reading"]
    passages, keyed = len(data["passages"]), summary.get("keyed", 0)
    if track == "academic" and passages < expected["passages"]:
        findings.append(("paper", missing_parts(data["passages"], expected["passages"], "Passage")))
    if data["questionCount"] != expected["questions"]:
        findings.append((None, f"{data['questionCount']} questions, as printed in this edition"))
    if keyed < data["questionCount"]:
        findings.append(key_finding(keyed, data["questionCount"], data.get("answerPages")))
    return {"questions": data["questionCount"], "keyed": keyed, "passages": passages}, findings


def writing_status(data):
    findings = []
    tasks = len(data["tasks"])
    if tasks < EXPECTED["writing"]["tasks"]:
        findings.append(("paper", missing_parts(data["tasks"], EXPECTED["writing"]["tasks"], "Task")))
    if not data.get("samplePages"):
        findings.append(("model", "no model answers"))
    return {"tasks": tasks, "models": len(data.get("samplePages") or [])}, findings


def speaking_status(data, role_play):
    findings = []
    parts = data.get("parts") or []
    if not parts and data.get("pages"):
        findings.append((None, "role-play cue cards, as printed in this edition" if role_play
                         else "prompts shown as the printed page; the parts aren't split out"))
    elif len(parts) < EXPECTED["speaking"]["parts"]:
        findings.append(("paper", missing_parts(parts, EXPECTED["speaking"]["parts"], "Part")))
    return {"parts": len(parts)}, findings


def module_state(findings):
    if any(gap for gap, _ in findings):
        return "gaps"
    return "note" if findings else "ready"


def test_span(titles):
    """'Tests 1–4', 'Test 2' or 'Tests 1–4, Test A and Test B' for a list of test titles."""
    numbers = sorted(int(match[1]) for title in titles if (match := re.fullmatch(r"Test (\d+)", title)))
    others = [title for title in titles if not re.fullmatch(r"Test \d+", title)]
    runs = []
    for number in numbers:
        if runs and number == runs[-1][1] + 1:
            runs[-1][1] = number
        else:
            runs.append([number, number])
    names = [("Tests " if len(numbers) > 1 else "Test ")
             + ", ".join(f"{a}–{b}" if b > a else str(a) for a, b in runs)] if numbers else []
    names += others
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def checklist_lines(tests):
    """One line per module and finding, naming the tests it affects: 'Tests 1–4 · Listening: no recording'."""
    grouped = {}
    for item in tests:
        grouped.setdefault((item["module"], item["detail"]), []).append(item["test"])
    return [f"{test_span(titles)} · {module.title()}: {detail}" for (module, detail), titles in grouped.items()]


def audit():
    index = read_data(LIBRARY / "index.js")
    module_notes, book_notes = catalog_notes()
    manifest_path = LIBRARY / "audio" / "manifest.json"
    manifest = read_json(manifest_path) if manifest_path.is_file() else {"parts": []}
    audio_books = sorted({part["book"] for part in manifest["parts"]})
    books, gather, missing_files = [], {}, []

    def need(kind, book, detail, test=None, module=None, optional=False):
        """Collect one checklist line per book and kind, with the tests it affects."""
        item = gather.setdefault((kind, book), {"kind": kind, "label": GATHER[kind], "book": book,
                                                "detail": "", "optional": optional, "tests": []})
        if test:
            item["tests"].append({"test": test, "module": module, "detail": detail})
        else:
            item["detail"] = detail

    for book in index["books"]:
        entry = {"id": book["id"], "number": int(re.match(r"\d+", book["id"])[0]), "title": book["title"],
                 "note": book_notes.get(book["id"], ""), "tests": []}
        for summary in book["tests"]:
            test = read_data(LIBRARY / summary["file"])
            for source in page_refs(test):
                if not (LIBRARY / source).is_file():
                    missing_files.append(source)
            row = {"id": test["id"], "title": test["title"], "track": test["track"], "modules": {}}
            for module in MODULES:
                data = test.get(module)
                if not data:
                    continue
                if module == "listening":
                    counts, findings = listening_status(data, summary.get("listening", {}))
                elif module == "reading":
                    counts, findings = reading_status(data, summary.get("reading", {}), test["track"])
                elif module == "writing":
                    counts, findings = writing_status(data)
                else:
                    counts, findings = speaking_status(data, "role-play" in book_notes.get(book["id"], ""))
                note = module_notes.get((book["id"], test["id"], module))
                row["modules"][module] = {"state": module_state(findings), "issues": [text for _, text in findings],
                                          "note": note or "", **counts}
                for gap, text in findings:
                    if gap:
                        need(gap, book["id"], text, test["title"], module)
            entry["tests"].append(row)
        entry["tracks"] = sorted({test["track"] for test in entry["tests"]})
        books.append(entry)

    present = {book["id"] for book in books}
    for number in SERIES:
        book_id = f"{number:02d}"
        if book_id not in present:
            detail = "Not in the library. Needs the book PDF with its official answer key"
            if book_id in audio_books:
                detail += "; the recordings are already organised"
            need("book", book_id, detail + ".")
    for book in books:
        # Books 1-10 print General Training Reading and Writing tests alongside the Academic ones;
        # from Book 11 on, General Training is a separate edition.
        if "general" not in book["tracks"] and book["id"].isdigit():
            if book["number"] <= 10:
                need("paper", book["id"], "The General Training Reading and Writing tests are missing from this copy.")
            else:
                need("edition", book["id"], "Your copy is the Academic edition.", optional=True)
    if not status_pdfs():
        need("book", "all", "No book PDFs on this computer. The library already has every catalogued page; "
             "the PDFs are only needed to re-import a book or fix its page ranges.", optional=True)
    for item in gather.values():
        item["lines"] = checklist_lines(item["tests"])

    modules = [module for book in books for test in book["tests"] for module in test["modules"].values()]
    listening = [test["modules"]["listening"] for book in books for test in book["tests"] if "listening" in test["modules"]]
    status = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "library": index.get("generated"),
        "summary": {
            "books": len(books),
            "tests": sum(len(book["tests"]) for book in books),
            "academic": sum(test["track"] == "academic" for book in books for test in book["tests"]),
            "general": sum(test["track"] == "general" for book in books for test in book["tests"]),
            "modules": len(modules),
            "ready": sum(module["state"] != "gaps" for module in modules),
            "listeningHours": round(sum(module["minutes"] for module in listening) / 60, 1),
            "recordedTests": sum(module["recorded"] == module["parts"] for module in listening),
            "listeningTests": len(listening),
            "pages": sum(1 for _ in (LIBRARY / "pages").rglob("*.webp")),
            "missingFiles": len(missing_files),
            "bookPdfs": status_pdfs(),
            "audioMasters": len(list(AUDIO_MASTERS.rglob("*.mp3"))) if AUDIO_MASTERS.is_dir() else 0,
        },
        "books": books,
        "gather": sorted(gather.values(), key=lambda item: (item["optional"], list(GATHER).index(item["kind"]), item["book"])),
        "missingFiles": missing_files[:50],
    }
    return status


def status_pdfs():
    return len(list(BOOK_PDFS.rglob("*.pdf"))) if BOOK_PDFS.is_dir() else 0


def compile_pdf():
    local = ROOT / ".typst-setup" / "bin" / ("typst.exe" if sys.platform == "win32" else "typst")
    typst = str(local) if local.is_file() else shutil.which("typst")
    if not typst:
        raise SystemExit("Typst is missing. Run .typst-setup/windows/step01-install.bat (or the unix script) first.")
    subprocess.run([typst, "compile", "--root", str(ROOT), str(OUTPUT / "catalogue.typ"), str(OUTPUT / "catalogue.pdf")],
                   check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pdf", action="store_true", help="Also compile docs/catalogue/catalogue.pdf with Typst.")
    args = parser.parse_args()
    if not (LIBRARY / "index.js").is_file():
        raise SystemExit("Missing data/library/index.js. Build the library first with tools/build_library.py.")
    status = audit()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    target = OUTPUT / "library-status.json"
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(status, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    temporary.replace(target)
    summary = status["summary"]
    print(f"{summary['books']} books, {summary['tests']} tests; {summary['ready']} of {summary['modules']} modules "
          f"without gaps; {summary['missingFiles']} missing files.")
    print(f"To gather: {sum(not item['optional'] for item in status['gather'])} items "
          f"(+{sum(item['optional'] for item in status['gather'])} optional). Wrote {target.relative_to(ROOT)}.")
    if args.pdf:
        compile_pdf()
        print(f"Wrote {(OUTPUT / 'catalogue.pdf').relative_to(ROOT)}.")


if __name__ == "__main__":
    main()
