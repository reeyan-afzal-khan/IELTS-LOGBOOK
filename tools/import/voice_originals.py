"""Record the Originals locally with Supertonic 3. See data/README.md."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

import numpy as np
from supertonic import TTS

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "data" / "sources"
RATE = 44100
CAST = {
    "NARRATOR": "F5", "CLERK": "F2", "CALLER": "M5", "MANAGER": "M3",
    "MAYA": "F1", "BEN": "M2", "LECTURER": "F3", "VISITOR": "F1",
    "GUIDE": "M5", "DIRECTOR": "F3", "ROSA": "F2", "TOM": "M3", "PROFESSOR": "M2",
}
# Keep a speaker's voice consistent, with a mix of UK and US speakers per test.
PAIRS = [("M5", "F2"), ("F1", "M5"), ("F2", "M1"), ("M3", "F3"), ("F3", "M5"),
         ("M2", "F1"), ("F2", "M5"), ("M5", "F1"), ("F1", "M3"), ("M1", "F2")]


def cast(n):
    a, b = PAIRS[n % len(PAIRS)]
    c, d = PAIRS[(n * 3 + 5) % len(PAIRS)]
    return dict(CAST, CUSTOMER=a, STAFF=b, STUDENT=c, PARTNER=d,
                HOST=["F3", "M1", "M2", "F2", "M5"][n % 5],
                TUTOR=["M5", "F3", "M2", "F1", "M1", "M3"][n % 6])


@lru_cache(maxsize=10)
def style(voice):
    return model.get_voice_style(voice)


def render(voice, text, speed):
    wave, _ = model.synthesize(text, style(voice), total_steps=5, speed=speed,
                               lang="en", silence_duration=.21, max_chunk_length=270)
    wave = wave.reshape(-1)
    # Trim the model's variable padding, leaving breathing room around quiet consonants.
    sound = np.flatnonzero(np.abs(wave) > .006)
    if not sound.size or not np.isfinite(wave).all():
        raise ValueError(f"Silent or corrupt speech for {voice}: {text}")
    wave = wave[max(0, sound[0] - 3000):sound[-1] + 6000]
    if len(wave) < RATE * len(text.split()) / 6:
        raise ValueError(f"Unexpectedly short speech for {voice}: {text}")
    rms = np.sqrt(np.mean(wave ** 2))
    return wave * (.083 / rms)


def block_audio(args):
    text, voice, speed, pause = args
    # A stochastic render can drop words on a short prompt. Retry more slowly
    # before writing any partial clip or its timings to the library.
    for attempt in range(3):
        try:
            data = render(voice, text, speed - attempt * .055)
            break
        except ValueError:
            if attempt == 2:
                raise
    return data.astype("<f4").tobytes() + bytes(round(RATE * pause) * 4)


def script(section, part, voices):
    for i, block in enumerate(re.split(r"\n\s*\n", section.strip())):
        name = re.match(r"^([A-Z]+): ", block)
        if name:
            speaker = name[1]
            block = block[name.end():]
        if re.search(r"\s[ABQ]: ", block):
            raise ValueError("Put each speaker on a separate line before recording.")
        text = re.sub(r"\s*\[Q\d+\]", "", block).replace("’", "'")
        if speaker == "NARRATOR":
            yield i, (text, voices[speaker], .99, 75 if part == 4 else 45)
            yield None, ("Now listen carefully.", voices[speaker], .99, 1.3)
        else:
            rate = .94 if part == 1 else .96 if part == 3 else .93
            if voices[speaker] in ("M3", "F2"):
                rate -= .035
            pause = .38 if part in (1, 3) else .85
            yield i, (text, voices[speaker], rate, pause)
    if part < 4:
        number = ["one", "two", "three"][part - 1]
        yield None, (f"That is the end of part {number}. You now have thirty seconds to check your answers.", "F5", .99, 30)
    else:
        yield None, ("That is the end of the listening test. You now have time to check your answers.", "F5", .99, 1)


def record(test, pool):
    source = SOURCES / "transcripts" / "originals" / f"{test}.md"
    sections = re.split(r"^## Part [1-4]\s*$", source.read_text(encoding="utf-8"), flags=re.M)[1:]
    if len(sections) != 4:
        raise ValueError(f"Expected four parts in {source}")
    voices = cast(int(test.split("-")[-1]))
    cache = ROOT / "tmp" / "rendered" / test
    cache.mkdir(parents=True, exist_ok=True)
    filename = f"books/originals/{test}/listening.webm"
    parts = []
    with tempfile.TemporaryDirectory(dir=cache) as folder:
        work = Path(folder)
        with (work / "speech.pcm").open("wb") as audio:
            for number, section in enumerate(sections, 1):
                start = audio.tell() / (RATE * 4)
                offsets = []
                turns, chunks = zip(*script(section, number, voices))
                for turn, chunk in zip(turns, pool.map(block_audio, chunks)):
                    if turn is not None:
                        offsets.append(round(audio.tell() / (RATE * 4) - start, 3))
                    audio.write(chunk)
                length = audio.tell() / (RATE * 4) - start
                print(test, "part", number, round(length, 1), "seconds", time.strftime("%H:%M:%S"), flush=True)
                parts.append(dict(book="originals", test=test, part=number, file=filename,
                                  source=source.relative_to(ROOT).as_posix(), duration=round(length, 3),
                                  start=round(start, 3), turns=offsets))
        subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "speech.pcm",
                        "-af", "alimiter=limit=0.82:level=0:latency=1", "-ar", "48000", "-c:a", "libopus",
                        "-b:a", "32k", "-vbr", "on", "-application", "voip", "listening.webm"], cwd=work, check=True)
        shutil.copyfile(work / "listening.webm", cache / "listening.webm")
    (cache / "parts.json").write_text(json.dumps(parts), encoding="utf-8")
    target = ROOT / "data" / "library" / filename
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(cache / "listening.webm", target)
    return parts


def save(test, parts):
    path = SOURCES / "audio.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["parts"] = [p for p in data["parts"] if (p["book"], p["test"]) != ("originals", test)] + parts
    path.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")


def examiner(test, lines, pool):
    """One seekable file per paper, indexed by the words actually spoken."""
    voice = ["F5", "M5", "F1", "M2"][int(test.split("-")[1]) % 4]
    src = f"books/originals/{test}/examiner.m4a"
    target = ROOT / "data" / "library" / src
    target.parent.mkdir(parents=True, exist_ok=True)
    timing = SOURCES / "examiner" / f"{test}.json"
    timing.parent.mkdir(exist_ok=True)
    clips = {}
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        work = Path(temp)
        with (work / "speech.pcm").open("wb") as output:
            jobs = [(line, voice, .98, .60) for line in lines]
            for line, chunk in zip(lines, pool.map(block_audio, jobs)):
                start = output.tell() / (RATE * 4)
                output.write(chunk)
                clips[line] = [round(start, 3), round(output.tell() / (RATE * 4) - .57, 3)]
        subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "speech.pcm",
                        "-af", "alimiter=limit=0.82:level=0:latency=1", "-ar", "32000", "-c:a", "aac",
                        "-b:a", "48k", "-movflags", "+faststart", "examiner.m4a"], cwd=work, check=True)
        shutil.copyfile(work / "examiner.m4a", target)
    timing.write_text(json.dumps(dict(src=src, clips=clips), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(test, voice, len(clips), "examiner clips", flush=True)


def main():
    global model
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tests", nargs="*")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--threads", type=int, default=3)
    parser.add_argument("--skill", choices=["listening", "speaking", "both"], default="both")
    args = parser.parse_args()
    catalog = json.loads((SOURCES / "originals.json").read_text(encoding="utf-8"))
    available = [test["id"] for test in catalog["tests"]]
    tests = args.tests or available
    if not set(tests) <= set(available):
        parser.error("Expected one or more of " + ", ".join(available))
    model = TTS(model="supertonic-3", intra_op_num_threads=args.threads)
    if args.skill != "listening":
        scripts = json.loads(subprocess.check_output(["node", str(Path(__file__).with_name("examiner_lines.mjs"))]))
    with ThreadPoolExecutor(args.workers) as pool:
        for test in tests:
            if args.skill != "speaking":
                save(test, record(test, pool))
            if args.skill != "listening":
                examiner(test, scripts[test], pool)


if __name__ == "__main__":
    main()
