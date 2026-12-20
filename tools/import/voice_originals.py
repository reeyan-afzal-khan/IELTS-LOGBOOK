"""Recreate Logbook Originals with Kokoro ONNX v1.0 and FFmpeg. See data/README.md.

Run python tools/import/voice_originals.py [test-1 ...], then build_library.py.
Narrator paragraphs introduce the question preview pauses. One speaker per turn.
"""

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "data" / "sources"
RATE = 24000
VOICES = {
    "NARRATOR": ("bf_emma", 0.89),
    "CLERK": ("bf_isabella", 0.91), "CALLER": ("am_michael", 0.89),
    "MANAGER": ("bm_george", 0.93), "MAYA": ("af_heart", 0.89),
    "BEN": ("bm_fable", 0.87), "LECTURER": ("bf_alice", 0.88),
    "VISITOR": ("af_bella", 0.90), "GUIDE": ("bm_george", 0.95),
    "DIRECTOR": ("bf_isabella", 0.88), "ROSA": ("bf_emma", 0.93),
    "TOM": ("am_fenrir", 0.87), "PROFESSOR": ("bm_fable", 0.86),
}


def script(section, part):
    speaker = None
    for block in re.split(r"\n\s*\n", section.strip()):
        name = re.match(r"^([A-Z]+): ", block)
        if name:
            speaker = name[1]
            block = block[name.end():]
        text = re.sub(r"\s*\[Q\d+\]", "", block).replace("’", "'")
        if speaker == "NARRATOR":
            yield speaker, text, 60 if part == 4 else 40
            yield speaker, "Now listen carefully.", 1.5
        else:
            # Keep each synthesis request short and split only between sentences.
            chunk = ""
            for sentence in re.split(r"(?<=[.?!])\s+", text):
                if chunk and len(chunk) + len(sentence) > 265:
                    yield speaker, chunk, 0.38
                    chunk = ""
                chunk = (chunk + " " + sentence).strip()
            yield speaker, chunk, 0.75 if name else 1.25
    if part < 4:
        number = ["one", "two", "three"][part - 1]
        yield "NARRATOR", f"That is the end of part {number}. You now have thirty seconds to check your answers.", 30
    else:
        yield "NARRATOR", "That is the end of the listening test. You now have time to check your answers.", 1


def render(model, speaker, text):
    voice, speed = VOICES[speaker]
    lang = "en-gb" if voice.startswith("b") else "en-us"
    samples, rate = model.create(text, voice=voice, speed=speed * 0.90, lang=lang)
    if rate != RATE or not len(samples) or not np.isfinite(samples).all():
        raise ValueError(f"Invalid audio for {speaker}: {text}")
    # Bring quieter speakers up to the same level before mastering the entire test.
    rms = float(np.sqrt(np.mean(samples ** 2)))
    if rms < 0.001:
        raise ValueError(f"Silent audio for {speaker}: {text}")
    samples *= 0.1 / rms
    return samples.astype("<f4").tobytes()


def record(test, model):
    source = SOURCES / "transcripts" / "originals" / f"{test}.md"
    sections = re.split(r"^## Part [1-4]\s*$", source.read_text(encoding="utf-8"), flags=re.M)[1:]
    if len(sections) != 4:
        raise ValueError(f"Expected four parts in {source}")
    filename = f"books/originals/{test}/listening.webm"
    target = ROOT / "data" / "library" / filename
    target.parent.mkdir(parents=True, exist_ok=True)
    parts = []
    with tempfile.TemporaryDirectory(dir=target.parent) as folder:
        work = Path(folder)
        with (work / "speech.pcm").open("wb") as audio:
            for number, section in enumerate(sections, 1):
                start = audio.tell() / (RATE * 4)
                for speaker, text, pause in script(section, number):
                    audio.write(render(model, speaker, text))
                    audio.write(bytes(round(pause * RATE) * 4))
                length = audio.tell() / (RATE * 4) - start
                print(test, "part", number, round(length, 1), "seconds", flush=True)
                parts.append(dict(book="originals", test=test, part=number, file=filename,
                                  source=source.relative_to(ROOT).as_posix(), duration=round(length, 3),
                                  start=round(start, 3)))
        subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "speech.pcm",
                        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-c:a", "libopus", "-b:a", "48k",
                        "listening.webm"], cwd=work, check=True)
        # Keep a copy of the timings and recording if an open player locks the destination.
        cache = ROOT / "tmp" / "rendered" / test
        cache.mkdir(parents=True, exist_ok=True)
        (cache / "parts.json").write_text(json.dumps(parts), encoding="utf-8")
        shutil.copyfile(work / "listening.webm", cache / "listening.webm")
        shutil.copyfile(work / "listening.webm", target)
    return parts


def main():
    catalog = json.loads((SOURCES / "originals.json").read_text(encoding="utf-8"))
    available = [test["id"] for test in catalog["tests"]]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tests", nargs="*")
    parser.add_argument("--models", type=Path, default=ROOT / "tmp" / "kokoro")
    args = parser.parse_args()
    tests = args.tests or available
    if not set(tests) <= set(available):
        parser.error("Expected one or more of " + ", ".join(available))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 6
    session = ort.InferenceSession(str(args.models / "kokoro-v1.0.onnx"), options, providers=["CPUExecutionProvider"])
    model = Kokoro.from_session(session, str(args.models / "voices-v1.0.bin"))
    manifest = SOURCES / "audio.json"
    for test in tests:
        parts = record(test, model)
        data = json.loads(manifest.read_text(encoding="utf-8"))
        data["parts"] = [p for p in data["parts"] if (p["book"], p["test"]) != ("originals", test)] + parts
        manifest.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
