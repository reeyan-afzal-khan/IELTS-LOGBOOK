"""Prepare one continuous Listening recording per test.

Read MP3 masters from data/sources/audio/IELTS NN/ without changing them. Supply
Test N/Part 1.mp3 through Part 4.mp3, CD tracks in book order, or a single Test N.mp3.
Complete tests become data/library/books/NN/test-N/listening.webm. The four start
times and durations go in data/sources/audio.json. Absent and incomplete tests keep
their previous recordings and entries. Rebuild the library to use updated timings.

Usage: python tools/import/organize_audio.py [--workers 4] [--force] [--dry-run]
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
from tempfile import TemporaryDirectory

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "sources" / "audio"
CATALOG = ROOT / "data" / "sources" / "catalog.json"
OUTPUT = ROOT / "data" / "library"
MANIFEST = ROOT / "data" / "sources" / "audio.json"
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
        books[book["id"]] = [test["id"] for test in book["tests"] if test.get("track") == "academic"
                             and ("listening" in test.get("skills", {}) or "listening" in test.get("website", {}))]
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

    # 1. Named parts or whole tests. A single book may contain both layouts.
    named = {}
    for path in usable:
        stem = path.stem.strip()
        dotted = DOTTED.match(stem)
        test_match = TEST_IN_NAME.search(stem)
        part_match = PART_IN_NAME.search(stem)
        folder_match = TEST_FOLDER.match(path.parent.name)
        if (TAKE_NAME.search(stem) or durations[path] > 900) and (folder_match or test_match):
            named[path] = (int((folder_match or test_match)[1]), 0)
        elif dotted:
            named[path] = (int(dotted[1]), int(dotted[2]))
        elif folder_match and part_match:
            named[path] = (int(folder_match[1]), int(part_match[1]))
        elif test_match and part_match and test_match.start() < part_match.start():
            named[path] = (int(test_match[1]), int(part_match[1]))
    if len(named) == len(usable) and all(0 <= p <= 4 for _, p in named.values()):
        if len(set(named.values())) != len(named):
            raise ValueError(f"Book {book_id}: multiple recordings for the same test and part.")
        for path, (test, part) in named.items():
            add(test, part, path)
        return mapping, "named recordings" if any(p == 0 for _, p in mapping) else "named parts"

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


# --- Continuous test recordings ------------------------------------------------------------

def signature(path, start, end):
    info = path.stat()
    return {"size": info.st_size, "modified": info.st_mtime_ns, "start": start, "end": end, **ENCODING}


def up_to_date(sources, relative, previous):
    target = OUTPUT / relative
    if not target.is_file() or not target.stat().st_size or len(previous) != 4:
        return False
    elapsed = 0.0
    for number, part in enumerate(previous, 1):
        source = sources[0] if len(sources) == 1 else sources[number - 1]
        if (part["part"] != number or part["file"] != relative
                or part.get("source") != source.relative_to(ROOT).as_posix()
                or part.get("signature") != signature(source, part.get("sourceStart"), part.get("sourceEnd"))
                or part.get("start") != elapsed or part.get("duration", 0) <= 0):
            return False
        elapsed = round(elapsed + part["duration"], 3)
    return True


def encode(book, test, sources, relative, staging):
    """Measure decoded parts before joining them so MP3 padding never shifts later cues."""
    target = staging / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    title = f"Cambridge IELTS {int(book)}" if book.isdigit() else f"IELTS practice set {book}"
    ffmpeg = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error"]
    command = ffmpeg.copy()
    offsets, phase_fixed = [0.0], []
    # One continuous Opus encode avoids a gap or an extra encoder delay at each join.
    with TemporaryDirectory(dir=target.parent) as scratch:
        for i, source in enumerate(sources):
            channels = channel_count(source)
            correlation = channel_correlation(source) if channels > 1 else 1.0
            phase_fixed.append(correlation < -0.3)
            pan = mono_filter(correlation, channels)
            filters = f"{pan},loudnorm=I={ENCODING['loudness']}:TP=-1.5:LRA=11,aresample={ENCODING['rate']}"
            if len(sources) == 1:
                duration = probe_duration(source)
                offsets.extend(section_changes(silences(source, pan), duration))
                command += ["-i", str(source), "-map", "0:a:0", "-af", filters]
            else:
                wav = Path(scratch) / f"{i}.wav"
                run(ffmpeg + ["-i", str(source), "-map", "0:a:0", "-af", filters, "-ac", "1", str(wav)])
                command += ["-i", str(wav)]
                offsets.append(round(offsets[-1] + probe_duration(wav), 3))
        if len(sources) == 4:
            duration = offsets.pop()
            command += ["-filter_complex", "concat=n=4:v=0:a=1[out]", "-map", "[out]"]
        run(command + ["-map_metadata", "-1", "-ac", "1", "-c:a", ENCODING["codec"], "-b:a", ENCODING["bitrate"],
                       "-cues_to_front", "1", "-metadata", f"title={title} - {test.replace('-', ' ').title()}",
                       "-metadata", f"album={title}", "-metadata", "artist=Cambridge IELTS Listening", str(target)])

    actual = probe_duration(target)
    if abs(actual - duration) > 1:
        raise ValueError(f"{relative}: expected {duration:.3f}s, encoded {actual:.3f}s")
    offsets.append(actual)
    entries = []
    for i, (begin, end) in enumerate(zip(offsets, offsets[1:])):
        if end <= begin:
            raise ValueError(f"{relative}: invalid part {i + 1} at {begin:.3f}s")
        source = sources[0] if len(sources) == 1 else sources[i]
        start, stop = (begin, end) if len(sources) == 1 else (None, None)
        entries.append({
            "book": book, "test": test, "part": i + 1, "file": relative,
            "source": source.relative_to(ROOT).as_posix(), "sourceStart": start, "sourceEnd": stop,
            "signature": signature(source, start, stop), "phaseFixed": phase_fixed[0 if len(sources) == 1 else i],
            "start": begin, "duration": round(end - begin, 3),
        })
    return entries


def plan(previous, books, force):
    tests_by_book = catalog_tests()
    folder_books = audio_folders()
    jobs, seen = [], set()
    folders = sorted(path for path in RAW.iterdir() if path.is_dir()) if RAW.is_dir() else []
    for folder in folders:
        book = book_id_for(folder, folder_books)
        files = recordings(folder)
        if not book or not files:
            continue
        if not shutil.which("ffprobe"):
            raise RuntimeError("Install FFmpeg and add ffprobe to PATH.")
        durations = {path: probe_duration(path) for path in files}
        mapping, layout = classify(book, files, durations)
        test_ids = tests_by_book.get(book, [])
        for number in sorted({n for n, _ in mapping}):
            # Book 12 is numbered 5–8. Accept both the printed and ordinal numbers.
            test = f"test-{number}"
            if test not in test_ids and 1 <= number <= len(test_ids):
                test = test_ids[number - 1]
            if not re.fullmatch(r"[a-zA-Z0-9_-]+", book) or not re.fullmatch(r"test-\d+", test):
                raise ValueError(f"Invalid book or test ID: {book}/{test}")
            if (book, test) in seen:
                raise ValueError(f"Multiple sets of recordings map to {book}/{test}.")
            seen.add((book, test))
            if all((number, part) in mapping for part in range(1, 5)):
                sources = [mapping[number, part][0] for part in range(1, 5)]
            elif (number, 0) in mapping:
                sources = mapping[number, 0]
            else:
                print(f"Skipping {book}/{test}: incomplete source parts. Existing audio is unchanged.", file=sys.stderr)
                continue
            relative = f"books/{book}/{test}/listening.webm"
            if not force and up_to_date(sources, relative, previous.get((book, test), [])):
                continue
            jobs.append((book, test, sources, relative))
            books[book] = {"layout": layout, "source": folder.relative_to(ROOT).as_posix()}
    return jobs


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--force", action="store_true", help="Re-encode complete tests even if up to date.")
    parser.add_argument("--dry-run", action="store_true", help="Show the mapping without writing files.")
    parser.add_argument("--keep-takes", action="store_true", help=argparse.SUPPRESS)  # Always honoured.
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.is_file() else {}
    previous = {}
    for part in manifest.get("parts", []):
        previous.setdefault((part["book"], part["test"]), []).append(part)
    books = manifest.get("books", {}).copy()
    jobs = plan(previous, books, args.force)
    if args.dry_run:
        for _, _, sources, relative in jobs:
            print(f"  {', '.join(p.relative_to(ROOT).as_posix() for p in sources)} -> {relative}")
        print(f"{len(jobs)} tests would be encoded.")
        return
    if not jobs:
        print("No recordings to update.")
        return
    if not shutil.which("ffmpeg"):
        raise RuntimeError("Install FFmpeg and add ffmpeg to PATH.")

    # Do not replace any current recordings if another test fails analysis or encoding.
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=OUTPUT, prefix=".audio-") as directory:
        staging = Path(directory)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            pending = {pool.submit(encode, *job, staging): job for job in jobs}
            for done, future in enumerate(as_completed(pending), 1):
                book, test, _, relative = pending[future]
                previous[book, test] = future.result()
                print(f"  [{done}/{len(jobs)}] {relative}", flush=True)

        # Merge by test, not by book. A partial import must retain its siblings.
        parts = [part for entries in previous.values() for part in entries]
        parts.sort(key=lambda part: (part["book"], natural_key(part["test"]), part["part"]))
        manifest.update(encoding=ENCODING, books=books, parts=parts)
        temporary = staging / "audio.json"
        temporary.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
        MANIFEST.parent.mkdir(parents=True, exist_ok=True)
        for _, _, _, relative in jobs:
            target = OUTPUT / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            (staging / relative).replace(target)
        temporary.replace(MANIFEST)
    print(f"Updated {len(jobs)} tests. Run python tools/build_library.py to refresh the library.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Audio organisation failed: {error}", file=sys.stderr)
        raise SystemExit(1)
