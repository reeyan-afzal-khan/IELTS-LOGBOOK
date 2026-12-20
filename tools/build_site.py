"""Build the public site in tmp/site: the app (web/) with the Logbook Originals as its library.

.github/workflows/pages.yml runs this on every push to main and publishes the result with GitHub
Pages. To see the site on this computer first, run it and serve the folder:

    python tools/build_site.py
    python -m http.server 5182 --bind 127.0.0.1 --directory tmp/site

Python's server can't start part-way through a file, so Parts 2 to 4 of a recording replay from the
beginning there. GitHub Pages can.

Only the books in SITE_BOOKS go online. The Cambridge tests and the Writing samples belong to their
publishers, so they stay in data/library: on the site you open your own copy of that folder, and the
browser reads it without uploading anything (folder mode in web/js/api.js).
"""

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

SITE_BOOKS = ["originals"]
RECORDINGS = {".webm", ".mp3", ".ogg", ".m4a"}
MEDIA = RECORDINGS | {".webp", ".jpg", ".jpeg", ".pdf", ".sqlite"}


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


def copy_library():
    """The published books, and the library's index cut down to them."""
    text = (LIBRARY / "index.js").read_text(encoding="utf-8")
    start = text.index(" = ", text.index("})")) + len(" = ")
    index = json.loads(text[start:text.rindex(";")])
    index["books"] = [book for book in index["books"] if book["id"] in SITE_BOOKS]
    if len(index["books"]) != len(SITE_BOOKS):
        raise SystemExit(f"data/library/index.js doesn't list all of {', '.join(SITE_BOOKS)}: run python tools/build_library.py.")
    # The samples aren't published, and the build time would make every library build a new version.
    index.pop("samples", None)
    index.pop("generated", None)
    for book in index["books"]:
        for test in book["tests"]:
            shutil.copytree(LIBRARY / test["folder"], SITE / "library" / test["folder"])
    payload = json.dumps(index, ensure_ascii=False, separators=(",", ":"))
    (SITE / "library" / "index.js").write_text(f"{text[:start]}{payload};\n", encoding="utf-8", newline="\n")
    return index


def check():
    """Stop if anything outside the published books would go online, or if one of their files is missing."""
    allowed = tuple(f"library/books/{book}/" for book in SITE_BOOKS)
    for path in published(SITE):
        outside = path.startswith("library/") and path != "library/index.js" and not path.startswith(allowed)
        if outside or (Path(path).suffix.lower() in MEDIA and not path.startswith(allowed)):
            raise SystemExit(f"{path} must not be published. Only these books go online: {', '.join(SITE_BOOKS)}.")
    for script in (SITE / "library" / "books").rglob("*.js"):
        for path in set(re.findall(r"\bbooks/[\w/-]+\.(?!js\b)\w+", script.read_text(encoding="utf-8"))):
            if not (SITE / "library" / path).is_file():
                raise SystemExit(f"{script.relative_to(SITE).as_posix()} needs {path}, which isn't on the site.")


def stamp():
    """Name this version in the offline copy (sw.js) and list the published papers there."""
    digest = hashlib.sha256()
    for path in published(SITE):
        digest.update(path.encode() + b"\0" + (SITE / path).read_bytes() + b"\0")
    build = digest.hexdigest()[:12]
    papers = [f"./{path}" for path in published(SITE / "library") if Path(path).suffix.lower() not in RECORDINGS]
    worker = SITE / "sw.js"
    text = worker.read_text(encoding="utf-8")
    for old, new in (('const BUILD = "dev";', f'const BUILD = "{build}";'), ("const LIBRARY = [];", f"const LIBRARY = {json.dumps(papers)};")):
        if text.count(old) != 1:
            raise SystemExit(f"web/sw.js should say {old} exactly once.")
        text = text.replace(old, new)
    worker.write_text(text, encoding="utf-8", newline="\n")
    return build


def main():
    clear()
    copy_app()
    index = copy_library()
    check()
    build = stamp()
    files = published(SITE)
    size = sum((SITE / path).stat().st_size for path in files) / 1e6
    books = ", ".join(f"{book['title']} ({len(book['tests'])} tests)" for book in index["books"])
    print(f"Built {SITE.relative_to(ROOT).as_posix()}: {len(files)} files, {size:.1f} MB, version {build}. Library: {books}.")


if __name__ == "__main__":
    main()
