"""Render the book PDFs in data/sources/books and read their text, for tools/build_library.py.

Writes data/sources/book-pages/<book>/<page>.webp (page renders) and <book>.text.json (each page's
text: the PDF's own text layer, or Windows OCR for scans), as laid out in data/sources/catalog.json. Only the
PDFs you have are imported; pages already rendered and read are reused.

Usage: python tools/import/import_books.py [--workers 4]
"""

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
import json
import logging
from pathlib import Path
import re
from runpy import run_path
import shutil
import subprocess
import sys
import tempfile
import textwrap

try:
    from PIL import Image
    from pypdf import PdfReader
except ImportError as error:
    raise SystemExit("Install the import dependencies with python -m pip install Pillow pypdf.") from error


TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[1]
WORK = ROOT / "data" / "sources" / "book-pages"
RENDERER = run_path(str(TOOLS / "render_pages.py"))
SECTION_NAMES = {"pages": "Test pages", "answers": "Answer key", "transcript": "Transcript", "examples": "Sample responses"}
HEX_GLYPHS = re.compile(r"(?:/G[0-9a-fA-F]{2}){2,}")


def tidy(text):
    if not text:
        return None
    text = textwrap.dedent("\n".join(line.rstrip() for line in text.replace("\x00", "").splitlines())).strip()
    return text or None


def clean_body(book_id, body, method):
    if body is None or method != "embedded":
        return body
    if book_id == "01":
        # Some embedded fonts expose their WinAnsi character codes as glyph names.
        return HEX_GLYPHS.sub(lambda match: bytes.fromhex(match[0].replace("/G", "")).decode("cp1252", errors="replace"), body)
    if book_id == "02":
        # The PDF holds two pages in each spread. Find the blank centre gutter
        # in the fixed-width extraction and keep the left-to-right page order.
        lines = body.splitlines()
        width = max(map(len, lines))
        if width < 100:
            return body
        start, end = round(width * .42), round(width * .66)

        def ink(column):
            return sum(len(line[column - 2:column + 3].strip()) for line in lines)

        gutter = min(range(start, end), key=lambda column: (ink(column), abs(column - width * .52)))
        if ink(gutter) == 0:
            leaves = [tidy("\n".join(leaf)) for leaf in ([line[:gutter] for line in lines], [line[gutter:] for line in lines])]
            return "\n\n".join(leaf for leaf in leaves if leaf)
    return body


def image_for(images, page, variant):
    suffix = "-prompt" if variant == "prompt" else ""
    return images / f"{page}{suffix}.webp"


def extraction_fingerprint(source, images, wanted):
    source_info = source.stat()
    return {"size": source_info.st_size, "modified": source_info.st_mtime_ns,
            "extractor": 1,
            "assets": {f"{page}-{variant}": image_for(images, page, variant).stat().st_size
                       for page, variant in wanted}}


def useful_embedded(text):
    if not text or text.count("\ufffd") > 4:
        return False
    # Scans can include an embedded watermark or footer without an embedded body.
    return sum(character.isalpha() for character in text) >= 110


def ocr_pages(images, missing, workspace):
    with tempfile.TemporaryDirectory(prefix="ocr-", dir=workspace) as temp:
        directory = Path(temp)
        files = {}
        for page, variant in missing:
            with Image.open(image_for(images, page, variant)) as image:
                image = image.convert("L")
                # One older book is printed as spreads. Read each leaf in order.
                if variant == "full" and image.width > image.height * 1.14:
                    middle = image.width // 2
                    panels = [image.crop((0, 0, middle, image.height)),
                              image.crop((middle, 0, image.width, image.height))]
                else:
                    panels = [image]
                names = []
                for number, panel in enumerate(panels):
                    name = f"{page}-{variant}-{number}"
                    panel.save(directory / f"{name}.jpg", quality=95)
                    names.append(name)
                files[page, variant] = names

        output = directory / "recognized.json"
        subprocess.run(["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                        "-File", str(TOOLS / "recognize-pages.ps1"), "-ImageDirectory", str(directory),
                        "-OutputFile", str(output)], check=True)
        recognized = json.loads(output.read_text(encoding="utf-8"))
    return {key: tidy("\n\n".join(recognized[name] for name in names)) for key, names in files.items()}


def extract_book(book_id, source, pages, crops, image_root):
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    images = image_root / book_id
    wanted = sorted([(page, "full") for page in pages] + [(page, "prompt") for page in crops])
    cache = WORK / f"{book_id}.text.json"
    fingerprint = extraction_fingerprint(source, images, wanted)
    try:
        previous = json.loads(cache.read_text(encoding="utf-8"))
        if previous["source"] == fingerprint:
            return book_id, previous["pages"]
    except (OSError, ValueError, KeyError, TypeError):
        pass

    texts = {}
    missing = []
    reader = PdfReader(source)
    for page, variant in wanted:
        text = None
        if variant == "full":
            try:
                text = tidy(reader.pages[page - 1].extract_text(extraction_mode="layout"))
            except Exception as error:
                print(f"{book_id} page {page}: PDF text could not be extracted ({error}); using OCR.", file=sys.stderr)
        if useful_embedded(text):
            texts[page, variant] = (text, "embedded")
        else:
            texts[page, variant] = (text, "embedded")
            missing.append((page, variant))

    if missing:
        for key, text in ocr_pages(images, missing, WORK).items():
            fallback, _ = texts[key]
            if text and (not fallback or len(text) >= len(fallback)):
                texts[key] = (text, "ocr")
            elif not fallback:
                texts[key] = (None, "visual")

    rows = [[page, variant, *texts[page, variant]] for page, variant in wanted]
    RENDERER["write_json"](cache, {"source": fingerprint, "pages": rows})
    return book_id, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=4, help="Number of books to prepare in parallel.")
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")
    if not shutil.which("pdfinfo") or not shutil.which("pdftoppm"):
        parser.error("Install Poppler and add pdfinfo and pdftoppm to PATH.")
    if not shutil.which("powershell.exe"):
        parser.error("Windows PowerShell and the English OCR language pack are required to read scans.")

    WORK.mkdir(parents=True, exist_ok=True)
    books, jobs = RENDERER["catalog_jobs"](RENDERER["source_files"]())
    image_root = RENDERER["OUTPUT"]
    # Rendering uses native processes. Keep the existing page cache for this import when available.
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(lambda job: RENDERER["render_book"](*job, image_root), jobs))

    texts = {}
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        pending = [pool.submit(extract_book, *job, image_root) for job in jobs]
        for future in as_completed(pending):
            book_id, rows = future.result()
            texts[book_id] = rows
            print(f"{book_id}: {len(rows)} pages copied", flush=True)

    counts = {}
    for rows in texts.values():
        for *_, method in rows:
            counts[method] = counts.get(method, 0) + 1
    summary = ", ".join(f"{count} {method}" for method, count in counts.items())
    print(f"Book pages ready in {WORK.relative_to(ROOT)}: {len(books)} books, {sum(counts.values())} pages ({summary}).")
    print("Next: python tools/build_library.py")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Cambridge import failed: {error}", file=sys.stderr)
        raise SystemExit(1)
