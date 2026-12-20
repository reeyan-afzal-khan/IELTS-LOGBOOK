"""Prepare exact PDF page images and the app's local Cambridge catalog."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data" / "sources" / "books"
CATALOG = ROOT / "data" / "sources" / "catalog.json"
OUTPUT = ROOT / "data" / "sources" / "book-pages"
PAGE_SIZE = 1800
QUALITY = 85
BATCH_SIZE = 12
SKILLS = {"listening", "reading", "writing", "speaking"}
RANGE_FIELDS = {"pages", "answers", "transcript", "examples"}
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def poppler(*command):
    result = subprocess.run(command, capture_output=True, check=False)
    if result.returncode:
        error = result.stderr.decode(errors="replace").strip()
        raise ValueError(f"{command[0]} exited with status {result.returncode}. {error}")
    return result.stdout.decode(errors="replace")


def source_files():
    if not SOURCE.is_dir():
        raise ValueError(f"Missing source folder {SOURCE}.")
    files = {path.relative_to(SOURCE).as_posix(): path for path in SOURCE.rglob("*")
             if path.is_file() and path.suffix.lower() == ".pdf"}
    if not files:
        raise ValueError(f"No PDFs found in {SOURCE}.")
    return files


def page_count(path):
    info = poppler("pdfinfo", str(path))
    match = re.search(r"^Pages:\s+([1-9][0-9]*)\s*$", info, re.MULTILINE)
    if not match:
        raise ValueError(f"Cannot determine the page count for {path.name}.")
    return int(match[1])


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, content):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(content, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def validate_records(records, location):
    if not isinstance(records, list) or not all(isinstance(record, dict) for record in records):
        raise ValueError(f"{location} must be a list of records.")
    return records


def validate_slug(value, location):
    if not isinstance(value, str) or not SLUG.fullmatch(value):
        raise ValueError(f"Invalid ID {value!r} in {location}.")
    return value


def validate_title(record, location):
    title = record.get("title")
    if not isinstance(title, str) or not title.strip():
        raise ValueError(f"Missing title in {location}.")


def collect_pages(ranges, limit, location):
    if not isinstance(ranges, list) or not ranges:
        raise ValueError(f"Missing page ranges in {location}.")
    pages = set()
    for interval in ranges:
        if (not isinstance(interval, list) or len(interval) != 2
                or any(type(number) is not int for number in interval)
                or not 1 <= interval[0] <= interval[1] <= limit):
            raise ValueError(f"Invalid range {interval!r} in {location}. Valid pages are 1–{limit}.")
        pages.update(range(interval[0], interval[1] + 1))
    return pages


def book_pages(book, limit):
    book_id = book["id"]
    test_ids = set()
    pages = set()
    crops = {}
    for test in validate_records(book.get("tests"), f"{book_id} tests"):
        test_id = validate_slug(test.get("id"), book_id)
        location = f"{book_id}/{test_id}"
        validate_title(test, location)
        if test_id in test_ids or test.get("track") not in ("academic", "general", "shared"):
            raise ValueError(f"Duplicate test ID or invalid track in {location}.")
        test_ids.add(test_id)
        skills = test.get("skills")
        if not isinstance(skills, dict) or not skills or set(skills) - SKILLS:
            raise ValueError(f"Invalid skills in {location}.")
        for skill, material in skills.items():
            skill_location = f"{location}/{skill}"
            if not isinstance(material, dict) or "pages" not in material:
                raise ValueError(f"Missing practice pages in {skill_location}.")
            practice_pages = collect_pages(material["pages"], limit, f"{skill_location}/pages")
            pages.update(practice_pages)
            for field in material.keys() & (RANGE_FIELDS - {"pages"}):
                pages.update(collect_pages(material[field], limit, f"{skill_location}/{field}"))
            if "questionCount" in material:
                count = material["questionCount"]
                if type(count) is not int or count < 1:
                    raise ValueError(f"Invalid question count in {skill_location}.")
            prompt_crops = material.get("promptCrop", {})
            if not isinstance(prompt_crops, dict):
                raise ValueError(f"Invalid prompt crop map in {skill_location}.")
            for key, fraction in prompt_crops.items():
                if not re.fullmatch(r"[1-9][0-9]*", key):
                    raise ValueError(f"Invalid prompt crop page {key!r} in {skill_location}.")
                page = int(key)
                if page not in practice_pages or page in crops:
                    raise ValueError(f"Page {page} has an out-of-range or duplicate crop in {skill_location}.")
                if type(fraction) not in (int, float) or not 0 < fraction < 1:
                    raise ValueError(f"Invalid prompt crop fraction on page {page} in {skill_location}.")
                crops[page] = fraction

    for resource in validate_records(book.setdefault("resources", []), f"{book_id} resources"):
        validate_title(resource, f"{book_id} resources")
        location = f"{book_id}/{resource['title']}"
        validate_slug(resource.get("kind"), location)
        pages.update(collect_pages(resource.get("pages"), limit, location))
    if not pages:
        raise ValueError(f"{book_id} does not map any PDF pages.")
    return pages, crops


def catalog_jobs(files):
    if not CATALOG.is_file():
        raise ValueError(f"Missing {CATALOG}.")
    # Books with no PDF of their own (website-only books, or pages filed under another book) are skipped,
    # and so are books whose PDF isn't in data/sources/books: only the PDFs you have are imported.
    books = [book for book in validate_records(read_json(CATALOG)["books"], CATALOG.name)
             if book.get("file") and not book.get("pageSource") and book["file"] in files]
    seen_files = set()
    seen_ids = set()
    jobs = []
    for book in books:
        book_id = validate_slug(book.get("id"), "catalog")
        validate_title(book, book_id)
        filename = book.get("file")
        if not isinstance(filename, str) or filename not in files:
            raise ValueError(f"Unknown source PDF {filename!r} for {book_id}.")
        if book_id in seen_ids or filename in seen_files:
            raise ValueError(f"Duplicate book ID or source file for {book_id}.")
        seen_ids.add(book_id)
        seen_files.add(filename)
        path = files[filename]
        limit = page_count(path)
        if book.get("pageCount") != limit:
            raise ValueError(f"{filename} has {limit} pages. Catalog expects {book.get('pageCount')}.")
        pages, crops = book_pages(book, limit)
        jobs.append((book_id, path, pages, crops))
    if missing := files.keys() - seen_files:
        raise ValueError(f"PDFs missing from the catalog: {', '.join(sorted(missing))}.")
    return sorted(books, key=lambda book: book["id"]), jobs


def prerender_jobs(files, requested_ids):
    # The supplied filenames are stable before their page ranges are cataloged.
    jobs = []
    seen = set()
    for path in files.values():
        numbered = re.fullmatch(r"IELTS ([0-9]+)", path.stem, re.IGNORECASE)
        writing = re.match(r"Writing Samples Task ([12])\b", path.stem, re.IGNORECASE)
        if not numbered and not writing:
            raise ValueError(f"Cannot determine a book ID for {path.name}. Use the catalog build.")
        book_id = numbered[1] if numbered else f"writing-task-{writing[1]}"
        if book_id in seen:
            raise ValueError(f"Duplicate prerender ID {book_id}.")
        seen.add(book_id)
        if not requested_ids or book_id in requested_ids:
            jobs.append((book_id, path, set(range(1, page_count(path) + 1)), {}))
    if missing := set(requested_ids) - seen:
        raise ValueError(f"Unknown prerender IDs: {', '.join(sorted(missing))}.")
    return jobs


def render_batches(pages):
    batch = []
    for page in sorted(pages):
        if batch and (page != batch[-1] + 1 or len(batch) == BATCH_SIZE):
            yield batch
            batch = []
        batch.append(page)
    if batch:
        yield batch


def render_book(book_id, source, pages, crops, output_root=OUTPUT):
    from PIL import Image

    output = output_root / book_id
    output.mkdir(parents=True, exist_ok=True)
    cache = output / ".render-cache.json"
    source_stat = source.stat()
    signature = {
        "file": source.relative_to(SOURCE).as_posix(),
        "size": source_stat.st_size,
        "modified": source_stat.st_mtime_ns,
        "pageSize": PAGE_SIZE,
        "quality": QUALITY,
    }
    try:
        previous = read_json(cache)
        valid = set(previous["pages"]) if previous["source"] == signature else set()
    except (OSError, ValueError, TypeError, KeyError):
        valid = set()

    missing = {page for page in pages if page not in valid or not (output / f"{page}.webp").is_file()}
    for batch in render_batches(missing):
        with tempfile.TemporaryDirectory(prefix="ielts-pages-") as temp:
            temp_output = Path(temp) / "page"
            poppler("pdftoppm", "-cropbox", "-scale-to", str(PAGE_SIZE), "-f", str(batch[0]),
                    "-l", str(batch[-1]), str(source), str(temp_output))
            renders = {int(file.stem.split("-")[-1]): file for file in Path(temp).glob("page-*.ppm")}
            if renders.keys() != set(batch):
                raise ValueError(f"Missing rendered pages for {source.name}, pages {batch[0]}–{batch[-1]}.")
            for page, file in renders.items():
                target = output / f"{page}.webp"
                temporary = target.with_suffix(".tmp")
                with Image.open(file) as image:
                    image.save(temporary, format="WEBP", quality=QUALITY, method=3)
                temporary.replace(target)
        valid.update(batch)
        write_json(cache, {"source": signature, "pages": sorted(valid)})
    for page, fraction in crops.items():
        target = output / f"{page}-prompt.webp"
        temporary = target.with_suffix(".tmp")
        with Image.open(output / f"{page}.webp") as image:
            bottom = max(1, round(image.height * fraction))
            cropped = image.crop((0, 0, image.width, bottom))
            cropped.save(temporary, format="WEBP", lossless=True, method=3)
        temporary.replace(target)
    return book_id, len(pages), len(missing)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pre-render", nargs="*", metavar="BOOK_ID",
                        help="Cache full PDFs before cataloging. Omit IDs to cache every supplied book.")
    parser.add_argument("--workers", type=int, default=min(6, os.cpu_count() or 1),
                        help="Number of PDF files to render in parallel.")
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be at least one")
    for program in ("pdfinfo", "pdftoppm"):
        if not shutil.which(program):
            raise ValueError(f"Missing {program}. Install Poppler and add its tools to PATH.")
    try:
        from PIL import features
    except ImportError as error:
        raise ValueError("Missing Pillow. Install it with python -m pip install Pillow.") from error
    if not features.check("webp"):
        raise ValueError("Pillow does not have WebP support.")

    files = source_files()
    books = None
    if args.pre_render is not None:
        jobs = prerender_jobs(files, args.pre_render)
    else:
        books, jobs = catalog_jobs(files)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        pending = [pool.submit(render_book, *job) for job in jobs]
        for future in as_completed(pending):
            book_id, total, created = future.result()
            print(f"{book_id}: {total} pages ready ({created} rendered)", flush=True)
    if books is not None:
        write_json(OUTPUT / "catalog.json", {"books": books})
        print(f"Catalog ready for {len(books)} source PDFs.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        print(f"Material preparation failed: {error}", file=sys.stderr)
        raise SystemExit(1)
