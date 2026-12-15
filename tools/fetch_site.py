"""Save the Cambridge IELTS test pages from practicepteonline.com for offline practice.

For every book on https://practicepteonline.com/official-ielts-tests/ this saves the
Listening, Academic Reading and Academic Writing test pages (the article
body only: questions, passages and the answer key) and the images they show:

    data/sources/website/<book>/<skill>-<n>.html
    data/sources/website/<book>/images/<file>
    data/sources/website/index.json        what was saved, from which address

The recordings on the site aren't downloaded; the Listening audio comes from
data/sources/audio (tools/organize_audio.py). Pages already saved are skipped, so the
command can be stopped and run again. It waits a second between requests.

Usage: python tools/fetch_site.py [--books 1-21] [--refresh] [--delay 1.0]
"""

import argparse
import json
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlparse, unquote
from urllib.request import Request, urlopen

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data" / "sources" / "website"
BASE = "https://practicepteonline.com/"
INDEX = urljoin(BASE, "official-ielts-tests/")
EXTRA_PAGES = [
    # The website's "Listening Test 11.4" is another book's test; Cambridge 11 Test 3 is generic test 21.
    ("11", "listening", 21, "ielts-listening-test-21/"),
]
AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


class Fetcher:
    def __init__(self, delay):
        self.delay = delay
        self.last = 0.0

    def get(self, url, binary=False):
        for attempt in range(4):
            wait = self.last + self.delay - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            try:
                with urlopen(Request(url, headers={"User-Agent": AGENT}), timeout=60) as response:
                    data = response.read()
                return data if binary else data.decode("utf-8", "replace")
            except HTTPError as error:
                if error.code in (404, 410):
                    raise
                problem = error
            except (URLError, TimeoutError, ConnectionError) as error:
                problem = error
            time.sleep(5 * (attempt + 1))
        raise RuntimeError(f"{url}: {problem}")


def classify(label):
    """'Listening Test 17.3' -> ('listening', 3); 'ACADEMIC WRITING TASK 2' -> ('writing', 2)."""
    text = re.sub(r"\s+", " ", label).strip().lower()
    numbers = re.findall(r"\d+", text)
    number = int(numbers[-1]) if numbers else 1
    if "general" in text:
        return None, None
    if "listening" in text:
        return "listening", number
    if "writing" in text:
        return "writing", number
    if "reading" in text:
        return "academic-reading", number
    return None, None


def article(html):
    soup = BeautifulSoup(html, "html.parser")
    body = soup.select_one("div.entry-content")
    if body is None:
        raise ValueError("no article body")
    for node in body.select("script, style, ins, noscript, .addtoany_share_save_container, .sharedaddy"):
        node.decompose()
    title = soup.select_one("h1.entry-title") or soup.title
    return (title.get_text(" ", strip=True) if title else ""), body


def image_sources(body):
    found = []
    for img in body.select("img"):
        candidates = [img.get("src"), img.get("data-src"), img.get("data-lazy-src")]
        srcset = img.get("srcset") or img.get("data-srcset") or ""
        # Prefer the largest size the site offers.
        sized = [(int(w), u) for u, w in re.findall(r"(\S+)\s+(\d+)w", srcset)]
        if sized:
            candidates.insert(0, max(sized)[1])
        source = next((c for c in candidates if c and not c.startswith("data:")), None)
        if source:
            found.append((img, urljoin(BASE, source)))
    return found


def save_page(fetcher, book, skill, number, url, refresh):
    book_id = f"{book:02d}" if isinstance(book, int) else book
    folder = OUTPUT / book_id
    target = folder / f"{skill}-{number}.html"
    entry = {"book": book_id, "skill": skill, "number": number, "url": url,
             "file": target.relative_to(OUTPUT).as_posix()}
    if target.is_file() and not refresh:
        return entry, False
    title, body = article(fetcher.get(url))
    images = []
    for img, source in image_sources(body):
        name = unquote(Path(urlparse(source).path).name) or "image"
        name = re.sub(r"[^\w.\-]+", "_", name)
        local = folder / "images" / name
        if not local.is_file() or refresh:
            try:
                local.parent.mkdir(parents=True, exist_ok=True)
                local.write_bytes(fetcher.get(source, binary=True))
            except (HTTPError, RuntimeError) as error:
                print(f"  image failed: {source} ({error})", file=sys.stderr)
                continue
        img.attrs = {"src": f"images/{name}", "alt": img.get("alt", "")}
        images.append(name)
    audio = [urljoin(BASE, node["src"]) for node in body.select("audio source[src], audio[src]")]
    folder.mkdir(parents=True, exist_ok=True)
    header = f"<!-- {url} -->\n<h1>{title}</h1>\n"
    target.write_text(header + str(body) + "\n", encoding="utf-8")
    entry.update({"title": title, "images": images, "audio": audio})
    return entry, True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--books", default="1-21", help="Book numbers, e.g. 1-21 or 6,14,15.")
    parser.add_argument("--refresh", action="store_true", help="Download pages that are already saved.")
    parser.add_argument("--delay", type=float, default=1.0, help="Seconds between requests.")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    wanted = set()
    for piece in args.books.split(","):
        low, _, high = piece.partition("-")
        wanted.update(range(int(low), int(high or low) + 1))

    fetcher = Fetcher(args.delay)
    index_file = OUTPUT / "index.json"
    saved = json.loads(index_file.read_text(encoding="utf-8")) if index_file.is_file() else {"pages": []}
    pages = {(p["book"], p["skill"], p["number"]): p for p in saved["pages"]
             if p["book"].isdigit() and p["skill"] in ("listening", "academic-reading", "writing")}

    _, listing = article(fetcher.get(INDEX))
    books = {}
    for link in listing.select("a[href]"):
        match = re.search(r"Book\s*(\d+)", link.get_text(" ", strip=True))
        if match:
            books[int(match[1])] = urljoin(BASE, link["href"])

    for book in sorted(b for b in books if b in wanted):
        _, contents = article(fetcher.get(books[book]))
        links = []
        for link in contents.select("a[href]"):
            url = urljoin(BASE, link["href"])
            skill, number = classify(link.get_text(" ", strip=True))
            if skill and urlparse(url).netloc == urlparse(BASE).netloc:
                links.append((skill, number, url))
        print(f"Book {book}: {len(links)} test pages")
        for skill, number, url in links:
            try:
                entry, fresh = save_page(fetcher, book, skill, number, url, args.refresh)
            except (HTTPError, RuntimeError, ValueError) as error:
                print(f"  {skill} {number}: failed ({error})", file=sys.stderr)
                continue
            pages[entry["book"], skill, number] = {**pages.get((entry["book"], skill, number), {}), **entry}
            if fresh:
                print(f"  {skill} {number}: saved ({len(entry.get('images', []))} images)", flush=True)
        write_index(index_file, pages)
    for book, skill, number, path in EXTRA_PAGES:
        if int(book) not in wanted:
            continue
        try:
            entry, fresh = save_page(fetcher, book, skill, number, urljoin(BASE, path), args.refresh)
        except (HTTPError, RuntimeError, ValueError) as error:
            print(f"  {book} {skill} {number}: failed ({error})", file=sys.stderr)
            continue
        pages[book, skill, number] = {**pages.get((book, skill, number), {}), **entry}
        if fresh:
            print(f"Book {book}: {skill} {number} saved", flush=True)
    write_index(index_file, pages)
    print(f"{len(pages)} pages in {OUTPUT.relative_to(ROOT)}")


def write_index(index_file, pages):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    index_file.write_text(json.dumps({"source": INDEX, "pages": sorted(pages.values(), key=lambda p: (p["book"], p["skill"], p["number"]))},
                                     indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
