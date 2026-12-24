"""Build the public site in tmp/site from web/ and the generated library.

.github/workflows/pages.yml runs this on every push to main and publishes the result with GitHub
Pages. To see the site on this computer first, run it and serve the folder:

    python tools/build_site.py
    python -m http.server 5182 --bind 127.0.0.1 --directory tmp/site

Python's server can't start part-way through a file, so Parts 2 to 4 of a recording replay from the
beginning there. GitHub Pages can.

Publish the indexed tests, Writing samples and their media. Never copy data/ as a whole:
it may also contain source files and personal progress.

GitHub answers slowly at times, however small the file, so the site is built to ask for little. The
style sheets become one file, and the library's text is also packed into a few downloads that sw.js
saves in the browser, so that papers open from there.
"""

import gzip
import hashlib
import json
import re
import shutil
from pathlib import Path

from bundle_web import build as bundle_app

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
LIBRARY = ROOT / "data" / "library"
SITE = ROOT / "tmp" / "site"

RECORDINGS = {".webm", ".mp3", ".ogg", ".m4a"}
MEDIA = RECORDINGS | {".webp", ".svg", ".jpg", ".jpeg"}
SKILLS = ("listening", "reading", "writing", "speaking")
PACK_TESTS = 8  # at most, in one download for the offline copy
STYLES = re.compile(r'(?: *<link rel="stylesheet" href="\./css/[\w-]+\.css">\n)+')


def published(folder):
    """Every file under a folder of the site, as paths relative to the site, in a fixed order."""
    return sorted(path.relative_to(SITE).as_posix() for path in folder.rglob("*") if path.is_file())


def clear():
    """Start from an empty folder, so nothing is left over from an earlier build."""
    if SITE.exists():
        try:
            shutil.rmtree(SITE)
        except OSError as error:
            raise SystemExit(f"Couldn't clear tmp/site: {error}. Close the preview that has it open, then run this again.")


def copy_app():
    """The app itself. Its guide (web/README.md) is for the repository, not the site."""
    for name in ("library", "data"):
        if (WEB / name).exists():
            raise SystemExit(f"web/{name} must not exist: everything in web/ is published.")
    bundle_app()
    shutil.copytree(WEB, SITE, ignore=shutil.ignore_patterns("README.md"))
    for path in published(SITE):
        if Path(path).suffix.lower() in RECORDINGS | {".webp", ".jpg", ".jpeg", ".pdf", ".sqlite"}:
            raise SystemExit(f"Unexpected media or database in web/: {path}")
    speed_up_page()


def speed_up_page():
    """Load the style sheets as one file, and the catalogue alongside the app instead of after it."""
    page = SITE / "index.html"
    html = page.read_text(encoding="utf-8")
    found = STYLES.findall(html)
    if len(found) != 1:
        raise SystemExit("web/index.html should list its style sheets together, one link to a line.")
    sheets = [SITE / path for path in re.findall(r"css/[\w-]+\.css", found[0])]
    styles = re.sub(r"/\*.*?\*/", "", "\n".join(sheet.read_text(encoding="utf-8") for sheet in sheets), flags=re.S)
    for sheet in sheets:
        sheet.unlink()
    write(SITE / "css" / "site.css", "\n".join(line.strip() for line in styles.splitlines() if line.strip()) + "\n")
    write(page, html.replace(found[0], '  <link rel="stylesheet" href="./css/site.css">\n'
                             '  <link rel="preload" href="./library/index.js" as="fetch" crossorigin>\n'))


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def write_data(path, prefix, data):
    """Write a library script without the spacing that makes the generated one readable."""
    write(SITE / "library" / path, f"{prefix}{json.dumps(data, ensure_ascii=False, separators=(',', ':'))};\n")


def read_data(path):
    """Read the JSON embedded in a generated library script."""
    text = (LIBRARY / path).read_text(encoding="utf-8")
    start = text.index(" = ", text.index("})")) + len(" = ")
    return text[:start], json.loads(text[start:text.rindex(";")])


def copy_paper(path):
    """Copy one data script and just the figures and audio it references."""
    write_data(path, *read_data(path))
    refs = set(re.findall(r"\b(?:books|samples)/[\w/-]+\.(?!js\b)\w+", (LIBRARY / path).read_text(encoding="utf-8")))
    for ref in refs:
        media = LIBRARY / ref
        if (not ref.startswith(f"{Path(path).parent.as_posix()}/") or media.suffix.lower() not in MEDIA
                or not media.is_file() or not media.stat().st_size):
            raise SystemExit(f"{path} needs a valid library file: {ref}")
        target = SITE / "library" / ref
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(media, target)


def copy_library():
    """Use the same catalogue as the disk and local server versions."""
    prefix, index = read_data("index.js")
    # Rebuilding identical papers should not invalidate the offline cache.
    index.pop("generated", None)
    for book in index["books"]:
        for test in book["tests"]:
            folder = test["folder"]
            if not re.fullmatch(r"books/(?:\d{2}|originals)/test-\d+", folder):
                raise SystemExit(f"Unexpected library folder: {folder}")
            for skill in SKILLS:
                if skill in test:
                    copy_paper(f"{folder}/{skill}.js")

    _, samples = read_data("samples/writing.js")
    counts = {task: len(samples[task]) for task in ("task1", "task2")}
    if index.get("samples", {}).get("writing") != counts:
        raise SystemExit("Writing sample counts do not match the library index. Run python tools/build_library.py.")
    copy_paper("samples/writing.js")
    write_data("index.js", prefix, index)
    return index


def pack_library(index):
    """
    The library's text once more, in a few compressed downloads that sw.js saves in the browser: the
    Writing samples with their redrawn figures, then the tests, newest book first. Returns what's in each.
    """
    library = SITE / "library"
    packs = {"samples": [path.relative_to(library).as_posix() for path in sorted((library / "samples").rglob("*"))
                         if path.suffix in {".js", ".svg"}]}
    for book in sorted(index["books"], key=lambda book: int(book["id"]) if book["id"].isdigit() else 0, reverse=True):
        tests = book["tests"]
        for start in range(0, len(tests), PACK_TESTS):
            name = book["id"] if len(tests) <= PACK_TESTS else f"{book['id']}-{start // PACK_TESTS + 1}"
            packs[name] = [f"{test['folder']}/{skill}.js" for test in tests[start:start + PACK_TESTS] for skill in SKILLS if skill in test]
    (library / "offline").mkdir()
    for name, paths in packs.items():
        texts = {path: (library / path).read_bytes().decode("utf-8") for path in paths}
        data = json.dumps(texts, ensure_ascii=False, separators=(",", ":")).encode()
        (library / "offline" / f"{name}.gz").write_bytes(gzip.compress(data, 9, mtime=0))
    return {f"offline/{name}.gz": paths for name, paths in packs.items()}


def stamp(packs):
    """Name this version in the offline copy (sw.js) and list the published papers and figures there."""
    digest = hashlib.sha256()
    for path in published(SITE):
        digest.update(path.encode() + b"\0" + (SITE / path).read_bytes() + b"\0")
    build = digest.hexdigest()[:12]
    library = SITE / "library"
    listed = {"index.js", *packs, *(path for paths in packs.values() for path in paths)}
    figures = [path.relative_to(library).as_posix() for path in sorted(library.rglob("*"))
               if path.is_file() and path.suffix.lower() not in RECORDINGS]
    # sw.js checks each file against its hash before saving it (hashOf there).
    papers = {pack: {path: hashlib.sha256((library / path).read_bytes()).hexdigest()[:10] for path in paths}
              for pack, paths in {**packs, "": [path for path in figures if path not in listed]}.items()}
    papers = json.dumps(papers, separators=(",", ":"))
    worker = SITE / "sw.js"
    text = worker.read_text(encoding="utf-8")
    for old, new in (('const BUILD = "dev";', f'const BUILD = "{build}";'), ("const LIBRARY = {};", f"const LIBRARY = {papers};")):
        if text.count(old) != 1:
            raise SystemExit(f"web/sw.js should say {old} exactly once.")
        text = text.replace(old, new)
    worker.write_text(text, encoding="utf-8", newline="\n")
    return build


def main():
    clear()
    copy_app()
    index = copy_library()
    build = stamp(pack_library(index))
    files = published(SITE)
    size = sum((SITE / path).stat().st_size for path in files) / 1e6
    tests = sum(len(book["tests"]) for book in index["books"])
    samples = sum(index["samples"]["writing"].values())
    print(f"Built {SITE.relative_to(ROOT).as_posix()}: {len(files)} files, {size:.1f} MB, version {build}. "
          f"Library: {tests} tests in {len(index['books'])} books, {samples} Writing samples.")


if __name__ == "__main__":
    main()
