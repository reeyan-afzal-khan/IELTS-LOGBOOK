"""Organise the Cambridge IELTS Listening recordings into one clean file per part.

Recordings arrive with inconsistent names and shapes: one file per part, CD track
numbers, or one long take per test. This tool maps every recording to a book, test and
part, and writes mono Opus at 32 kbps (speech stays clear at about 40% of the size of an
80 kbps MP3), with phase-inverted stereo repaired and loudness normalised:

    data/library/audio/<book>/<test>/part-<n>.webm
    data/library/audio/manifest.json

Your recordings live in data/sources/audio/IELTS NN/. Before encoding, each book folder is
tidied to the same layout as the rest, Test N/Part N.mp3: one-take recordings are cut at
the section changes (a lossless copy, no re-encoding) and the long file is removed once
its four parts check out. Pass --keep-takes to keep the long files as well.

Once a book is organised its folder can go: books without one keep their parts in the
library and manifest as they are.

Usage: python tools/organize_audio.py [--workers 8] [--force] [--dry-run] [--keep-takes]
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import itertools
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "sources" / "audio"
CATALOG = ROOT / "data" / "catalog.json"
OUTPUT = ROOT / "data" / "library" / "audio"
MANIFEST = OUTPUT / "manifest.json"
ENCODING = {"codec": "libopus", "bitrate": "32k", "rate": 48000, "loudness": -16, "container": "webm", "version": 3}
ANALYSIS_RATE = 8000
FRAME = 0.1


def run(command, binary=False):
    result = subprocess.run(command, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"{command[0]} failed: {result.stderr.decode(errors='replace').strip()[-400:]}")
    return result.stdout if binary else result.stdout.decode(errors="replace")


def probe_duration(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)])
    return round(float(out.strip()), 3)


def natural_key(text):
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", text)]


def catalog_tests():
    """Return {book_id: [test ids with listening, in book order]} from the import catalog."""
    books = {}
    for book in json.loads(CATALOG.read_text(encoding="utf-8"))["books"]:
        books[book["id"]] = [test["id"] for test in book["tests"] if "listening" in test.get("skills", {})
                             or "listening" in test.get("website", {})]
    return books


def audio_folders():
    """({folder name: book id}, {books whose folder is set}) from each book's 'audioFolder' in the catalog."""
    mapping, explicit = {}, set()
    for book in json.loads(CATALOG.read_text(encoding="utf-8"))["books"]:
        if "audioFolder" in book:
            explicit.add(book["id"])
            if book["audioFolder"]:
                mapping[book["audioFolder"].lower()] = book["id"]
    return mapping, explicit


def book_id_for(folder, folders=({}, set())):
    """The book a recordings folder belongs to: its catalog 'audioFolder', else 'IELTS 07' -> book 07."""
    mapping, explicit = folders
    if folder.name.lower() in mapping:
        return mapping[folder.name.lower()]
    match = re.fullmatch(r"IELTS\s*0*(\d+)", folder.name, re.IGNORECASE)
    book = f"{int(match[1]):02d}" if match else None
    return None if book in explicit else book


def recordings(folder):
    files = []
    for path in sorted(folder.rglob("*"), key=lambda item: natural_key(str(item.relative_to(folder)))):
        if path.is_file() and path.suffix.lower() == ".mp3":
            files.append(path)
    return files


# --- Mapping raw files to (test number, part number) -------------------------------------

PART_IN_NAME = re.compile(r"(?:part|section|audio|-s)\s*[_,.-]?\s*(\d)(?:-\d)?$", re.IGNORECASE)
TEST_IN_NAME = re.compile(r"test\s*[_,.-]?\s*(\d)(?!\d)", re.IGNORECASE)
TEST_FOLDER = re.compile(r"^(?:audio\s*)?test\s*(\d+)(?:\.mp3)?$", re.IGNORECASE)
DOTTED = re.compile(r"^(\d)\.(\d)$")
CD_FOLDER = re.compile(r"^cd\s*(\d+)$", re.IGNORECASE)
TRACK = re.compile(r"track\s*[_ ]?(\d+)", re.IGNORECASE)
# One recording holding a whole test: "Part 1-4", "Sections 1-4", "Full test".
TAKE_NAME = re.compile(r"(?:parts?|sections?)\s*1\s*[-\u2013]\s*4$|full\s*test", re.IGNORECASE)


def classify(book_id, files, durations):
    """Map each recording to a test number and part number.

    Returns (mapping, layout) where mapping is {(test, part): [path, ...]} and layout
    describes how the files were recognised. One-take recordings map to part 0.
    """
    usable = [path for path in files if durations[path] >= 60]  # skip short adverts and jingles
    mapping = {}

    def add(test, part, path):
        mapping.setdefault((test, part), []).append(path)

    # 1. Test and part both named (Test 1 Part 2, Test1-s2, IELTS18_test1_audio2, 1.2 ...).
    named = {}
    for path in usable:
        stem = path.stem.strip()
        if TAKE_NAME.search(stem):
            continue
        dotted = DOTTED.match(stem)
        test_match = TEST_IN_NAME.search(stem)
        part_match = PART_IN_NAME.search(stem)
        folder_match = TEST_FOLDER.match(path.parent.name)
        if dotted:
            named[path] = (int(dotted[1]), int(dotted[2]))
        elif folder_match and part_match:
            named[path] = (int(folder_match[1]), int(part_match[1]))
        elif test_match and part_match and test_match.start() < part_match.start():
            named[path] = (int(test_match[1]), int(part_match[1]))
    if len(named) == len(usable) and len(set(named.values())) == len(usable) and all(1 <= p <= 4 for _, p in named.values()):
        for path, (test, part) in named.items():
            add(test, part, path)
        return mapping, "named parts"

    # 2. Test folders holding four tracks each (test1/track_01 ... track_04).
    by_folder = {}
    for path in usable:
        folder_match = TEST_FOLDER.match(path.parent.name)
        if not folder_match:
            break
        by_folder.setdefault(int(folder_match[1]), []).append(path)
    else:
        if by_folder and all(len(items) == 4 for items in by_folder.values()):
            for test, items in by_folder.items():
                for part, path in enumerate(sorted(items, key=lambda item: natural_key(item.name)), 1):
                    add(test, part, path)
            return mapping, "test folders"

    # 3. CD tracks in book order (CD1 tracks 1-8, CD2 tracks 1-8 -> four tests of four parts).
    def cd_key(path):
        cd = next((int(m[1]) for parent in path.parents if (m := CD_FOLDER.match(parent.name))), 1)
        track = TRACK.search(path.stem)
        return cd, int(track[1]) if track else 0, natural_key(path.name)
    if len(usable) == 16 and all(TRACK.search(path.stem) for path in usable):
        for index, path in enumerate(sorted(usable, key=cd_key)):
            add(index // 4 + 1, index % 4 + 1, path)
        return mapping, "CD tracks"

    # 4. One long recording per test (22-28 minutes each).
    if len(usable) == 4 and all(durations[path] > 900 for path in usable):
        for test, path in enumerate(sorted(usable, key=lambda item: natural_key(item.name)), 1):
            add(test, 0, path)
        return mapping, "one take per test"

    raise ValueError(f"Book {book_id}: could not work out the test and part of {len(usable)} recordings.")


# --- Signal analysis ----------------------------------------------------------------------

def channel_correlation(path):
    """Correlation between left and right channels over two minutes; -1 means phase-inverted."""
    raw = run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "45", "-t", "120", "-i", str(path),
               "-ac", "2", "-ar", str(ANALYSIS_RATE), "-f", "s16le", "-"], binary=True)
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32).reshape(-1, 2)
    if len(samples) < ANALYSIS_RATE or samples[:, 0].std() == 0 or samples[:, 1].std() == 0:
        return 1.0
    return float(np.corrcoef(samples[:, 0], samples[:, 1])[0, 1])


def mono_filter(correlation, channels):
    if channels < 2:
        return "anull"
    # Phase-inverted stereo cancels itself when mixed to mono; flip one channel first.
    return "pan=mono|c0=0.5*c0-0.5*c1" if correlation < -0.3 else "pan=mono|c0=0.5*c0+0.5*c1"


def channel_count(path):
    out = run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels",
               "-of", "default=nw=1:nk=1", str(path)])
    return int(out.strip() or 1)


def silences(path, pan):
    """Return quiet stretches (start, end) in seconds using an adaptive noise floor."""
    raw = run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path), "-af", pan,
               "-ar", str(ANALYSIS_RATE), "-f", "s16le", "-"], binary=True)
    signal = np.frombuffer(raw, dtype=np.int16).astype(np.float32)
    size = int(ANALYSIS_RATE * FRAME)
    frames = signal[: len(signal) // size * size].reshape(-1, size)
    level = 20 * np.log10(np.sqrt((frames ** 2).mean(axis=1) + 1e-9) / 32768 + 1e-12)
    floor, speech = np.percentile(level, 8), np.percentile(level, 70)
    quiet = level < floor + (speech - floor) * 0.30
    runs, start = [], None
    for index, value in enumerate(quiet):
        if value and start is None:
            start = index
        elif not value and start is not None:
            runs.append([start * FRAME, index * FRAME])
            start = None
    if start is not None:
        runs.append([start * FRAME, len(quiet) * FRAME])
    merged = []
    for run_start, run_end in runs:
        if merged and run_start - merged[-1][1] < 0.35:
            merged[-1][1] = run_end
        else:
            merged.append([run_start, run_end])
    return [(a, b) for a, b in merged if b - a >= 2.5]


def section_changes(quiet, duration, sections=4):
    """Find where one section ends and the next begins in a one-take recording.

    Every section ends with about 30 seconds to check answers. Then comes "Now turn to
    Section N" and either a short pause (older books) or straight away the next section's
    introduction and its preview pause (newer recordings). The cut goes just before the
    announcement. Of the candidate cuts, the set giving the most even sections wins.
    """
    candidates = {}

    def add(score, cut):
        if 150 < cut < duration - 150:
            candidates[cut] = min(score, candidates.get(cut, 99))

    for index, (start, end) in enumerate(quiet):
        if end - start < 15:
            continue
        following = quiet[index + 1] if index + 1 < len(quiet) else None
        if following and 0.4 <= following[0] - end <= 3.4 and 3.0 <= following[1] - following[0] <= 9.5:
            add(abs(following[0] - end - 1.6) + 0.3 * abs((following[1] - following[0]) - 5.5)
                + 0.05 * abs((end - start) - 29), round(end - 0.8, 2))
        preview = next(((a, b) for a, b in quiet[index + 1:] if b - a >= 15), None)
        if preview and 6 <= preview[0] - end <= 32 and end - start >= 18:
            add(1.0 + 0.08 * abs(preview[0] - end - 17) + 0.04 * abs((end - start) - 30), round(end - 0.8, 2))

    best = None
    for combo in itertools.combinations(sorted(candidates), sections - 1):
        bounds = [0.0, *combo, duration]
        lengths = [b - a for a, b in zip(bounds, bounds[1:])]
        if min(lengths) < 240:
            continue
        mean = duration / sections
        cost = sum(candidates[cut] for cut in combo) + sum(abs(length - mean) for length in lengths) / mean
        if best is None or cost < best[0]:
            best = (cost, list(combo))
    if best is None:
        raise ValueError(f"found {len(candidates)} possible section changes, none giving {sections} sections")
    return best[1]


def tidy_book(folder, keep_takes=False):
    """Give a book folder the usual layout, Test N/Part N.mp3. Returns a list of what changed."""
    changes = []
    for path in sorted(folder.iterdir()):
        match = TEST_FOLDER.match(path.name)
        if path.is_dir() and match and path.name != f"Test {int(match[1])}":
            target = folder / f"Test {int(match[1])}"
            if target.exists() and target.name.lower() != path.name.lower():
                continue
            # Windows ignores case, so rename through a temporary name.
            temporary = folder / f".rename-{path.name}"
            path.rename(temporary)
            temporary.rename(target)
            changes.append(f"{path.name}/ -> {target.name}/")
    for path in recordings(folder):
        match = TEST_FOLDER.match(path.parent.name)
        if not (match and TAKE_NAME.search(path.stem)):
            continue
        if any((path.parent / f"Part {part}.mp3").exists() for part in range(1, 5)):
            continue  # already cut (kept with --keep-takes)
        duration = probe_duration(path)
        pan = mono_filter(channel_correlation(path), channel_count(path))
        try:
            cuts = section_changes(silences(path, pan), duration)
        except ValueError as error:
            raise ValueError(f"{path.relative_to(ROOT)}: {error}") from error
        bounds = [0.0, *cuts, duration]
        pieces = []
        for part in range(1, 5):
            target = path.parent / f"Part {part}.mp3"
            command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{bounds[part - 1]:.3f}"]
            if part < 4:
                command += ["-to", f"{bounds[part]:.3f}"]
            run(command + ["-i", str(path), "-map", "0:a:0", "-c", "copy", str(target)])
            pieces.append(target)
        total = sum(probe_duration(piece) for piece in pieces)
        if abs(total - duration) > 2:
            for piece in pieces:
                piece.unlink()
            raise ValueError(f"{path.relative_to(ROOT)}: the parts last {total:.1f}s, the recording {duration:.1f}s")
        cut_list = ", ".join(f"{cut:.1f}" for cut in cuts)
        if not keep_takes:
            path.unlink()
        changes.append(f"{path.relative_to(folder).as_posix()} -> Part 1-4.mp3 (cut at {cut_list} s)")
    return changes


# --- Encoding ------------------------------------------------------------------------------

def encode(job):
    source, target, start, end, pan, tags = (job[key] for key in ("source", "target", "start", "end", "pan", "tags"))
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.stem + ".partial" + target.suffix)
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    if start is not None:
        command += ["-ss", f"{start:.3f}"]
    if end is not None:
        command += ["-to", f"{end:.3f}"]
    command += ["-i", str(source), "-map_metadata", "-1", "-map", "0:a:0",
                "-af", f"{pan},loudnorm=I={ENCODING['loudness']}:TP=-1.5:LRA=11,aresample={ENCODING['rate']}",
                "-ac", "1", "-c:a", ENCODING["codec"], "-b:a", ENCODING["bitrate"],
                # Seek index at the start of the file, so the player can jump around without reading it all.
                "-cues_to_front", "1"]
    for key, value in tags.items():
        command += ["-metadata", f"{key}={value}"]
    command.append(str(temporary))
    run(command)
    temporary.replace(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--force", action="store_true", help="Re-encode parts that are already up to date.")
    parser.add_argument("--dry-run", action="store_true", help="Show the mapping without tidying or encoding.")
    parser.add_argument("--keep-takes", action="store_true", help="Keep one-take recordings after cutting them into parts.")
    args = parser.parse_args()
    for program in ("ffmpeg", "ffprobe"):
        if not shutil.which(program):
            raise SystemExit(f"{program} is required. Install FFmpeg and add it to PATH.")

    tests_by_book = catalog_tests()
    previous, previous_books = {}, {}
    if MANIFEST.is_file():
        last = json.loads(MANIFEST.read_text(encoding="utf-8"))
        previous = {(part["book"], part["test"], part["part"]): part for part in last.get("parts", [])}
        previous_books = last.get("books", {})

    correlations = {}

    def correlation_for(path):
        if path not in correlations:
            correlations[path] = channel_correlation(path)
        return correlations[path]

    parts, jobs, books = [], [], {}
    folders = sorted(path for path in RAW.iterdir() if path.is_dir()) if RAW.is_dir() else []
    folder_books = audio_folders()
    for folder in folders:
        book_id = book_id_for(folder, folder_books)
        if not book_id:
            print(f"Skipping {folder.name}: folder name should look like 'IELTS 07'.")
            continue
        if not args.dry_run:
            for change in tidy_book(folder, args.keep_takes):
                print(f"Book {book_id}: {change}")
        files = [path for path in recordings(folder)
                 if not (TAKE_NAME.search(path.stem) and any(path.parent.glob("Part [1-4].mp3")))]
        durations = {path: probe_duration(path) for path in files}
        mapping, layout = classify(book_id, files, durations)
        test_ids = tests_by_book.get(book_id)
        if not test_ids:
            print(f"Book {book_id}: not in the catalog yet. Recordings will use test-<n> IDs.")
        numbers = sorted({test for test, _ in mapping})
        books[book_id] = {"layout": layout, "source": folder.relative_to(ROOT).as_posix()}
        for test_number in numbers:
            # Book folders such as test5..test8 already use the book's own numbering.
            if test_ids and f"test-{test_number}" in test_ids:
                test_id = f"test-{test_number}"
            elif test_ids and test_number <= len(test_ids):
                test_id = test_ids[test_number - 1]
            else:
                test_id = f"test-{test_number}"
            title = f"Cambridge IELTS {int(book_id)}" if book_id.isdigit() else f"IELTS practice set {book_id}"
            if (test_number, 0) in mapping:
                source = mapping[test_number, 0][0]
                pan = mono_filter(correlation_for(source), channel_count(source))
                try:
                    cuts = section_changes(silences(source, pan), durations[source])
                except ValueError as error:
                    raise ValueError(f"Book {book_id} test {test_number} ({source.name}): {error}") from error
                bounds = [0.0, *cuts, durations[source]]
                pieces = [(index + 1, source, bounds[index], bounds[index + 1]) for index in range(4)]
            else:
                pieces = []
                for part in range(1, 5):
                    paths = mapping.get((test_number, part))
                    if not paths:
                        raise ValueError(f"Book {book_id} test {test_number} has no recording for part {part}.")
                    pieces.append((part, paths[0], None, None))
            for part, source, start, end in pieces:
                target = OUTPUT / book_id / test_id / f"part-{part}.{ENCODING['container']}"
                info = source.stat()
                signature = {"size": info.st_size, "modified": info.st_mtime_ns, "start": start, "end": end, **ENCODING}
                entry = {
                    "book": book_id, "test": test_id, "part": part,
                    "file": target.relative_to(OUTPUT).as_posix(),
                    "source": source.relative_to(ROOT).as_posix(),
                    "sourceStart": start, "sourceEnd": end,
                    "signature": signature,
                }
                old = previous.get((book_id, test_id, part))
                if not args.force and old and old.get("signature") == signature and target.is_file():
                    entry.update({key: old[key] for key in ("duration", "phaseFixed") if key in old})
                    parts.append(entry)
                    continue
                correlation = correlation_for(source)
                pan = mono_filter(correlation, channel_count(source))
                entry["phaseFixed"] = correlation < -0.3
                tags = {"title": f"{title} - {test_id.replace('-', ' ').title()} - Part {part}",
                        "album": title, "artist": "Cambridge IELTS Listening", "track": f"{part}/4"}
                jobs.append({"source": source, "target": target, "start": start, "end": end, "pan": pan,
                             "tags": tags, "entry": entry})
                parts.append(entry)
        print(f"Book {book_id}: {layout}, {len(numbers)} tests")

    # A book with no raw folder keeps the parts already in the library: raw recordings can be
    # removed once organised, and adding one book's recordings must not drop every other book.
    kept = {}
    for old in previous.values():
        if old["book"] not in books and (OUTPUT / old["file"]).is_file():
            parts.append(old)
            kept[old["book"]] = kept.get(old["book"], 0) + 1
    for book_id, count in sorted(kept.items()):
        books[book_id] = {**previous_books.get(book_id, {}), "kept": True}
        print(f"Book {book_id}: no raw recordings, so its {count} organised parts are kept as they are")

    if args.dry_run:
        for job in jobs:
            span = "" if job["start"] is None else f" [{job['start']:.1f}-{job['end']:.1f}s]"
            print(f"  {job['entry']['source']}{span} -> {job['entry']['file']}")
        print(f"{len(jobs)} parts would be encoded.")
        return

    if jobs:
        print(f"Encoding {len(jobs)} parts with {args.workers} workers...")
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            pending = {pool.submit(encode, job): job for job in jobs}
            for done, future in enumerate(as_completed(pending), 1):
                job = pending[future]
                future.result()
                job["entry"]["duration"] = probe_duration(job["target"])
                print(f"  [{done}/{len(jobs)}] {job['entry']['file']} ({job['entry']['duration']:.0f}s)", flush=True)

    parts.sort(key=lambda part: (part["book"], natural_key(part["test"]), part["part"]))
    manifest = {"encoding": ENCODING, "books": books, "parts": parts}
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    temporary = MANIFEST.with_suffix(".tmp")
    temporary.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    temporary.replace(MANIFEST)
    total = sum(part.get("duration", 0) for part in parts)
    print(f"Audio library ready: {len(parts)} parts, {total / 3600:.1f} hours, manifest at {MANIFEST.relative_to(ROOT)}.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Audio organisation failed: {error}", file=sys.stderr)
        raise SystemExit(1)
