# Library guide

Where each test lives, how to change it and how to rebuild. For using the app, see the [app guide](../web/README.md).

## Find a test

The app reads [library](library/). Open [Book 21, Test 1](library/books/21/test-1/) for an example. Book folders run from `01` to `21`. Most contain `test-1` through `test-4`. [Book 12](library/books/12/) follows the printed numbering, `test-5` through `test-8`.

| Inside a test | Contents |
| --- | --- |
| `listening.js` | Questions, answer key and transcript |
| `reading.js` | Passages, questions and answer key |
| `writing.js` | Both tasks, with model and sample answers and examiner comments |
| `speaking.js` | Prompts for all three parts |
| `listening.webm` | One continuous recording for all four parts |
| `examiner.m4a` | Recorded examiner prompts for a Logbook Original |
| [figures](library/books/21/test-1/figures/) | Photos, maps, diagrams and charts |

The 52 independent mocks live in [originals](library/books/originals/). Edit their titles and IDs in [originals.json](sources/originals.json). Each skill uses the same source format as the numbered books. The [Pages build](../tools/build_site.py) publishes both collections and the Writing samples from the generated library.

The **Study material** page reads [samples](library/samples/). Its `writing.js` holds 54 Task 1 reports and 124 Task 2 essays. The `task-1/` folder holds a scalable drawing and a reference image per report.

```text
data/
  library/      What the app reads. Generated: do not edit by hand.
    index.js    Books, tests and sample counts
    books/      One folder per book, one per test
    samples/    Writing samples for Study material
  sources/      What the library is built from. Edit these.
  progress/     Attempts saved by the local server (not in Git)
```

## Notes on the tests

- Every paper is text with its answer boxes in place. For maps and diagrams, the boxes are under the picture.
- All 272 Listening and Reading papers have keys. The Cambridge papers were checked against the available printed keys in December 2026. See the [check report](../docs/check-report.md) for exceptions and corrections. The Originals include Reading explanations. Tests 3–52 also point to evidence in the Listening script.
- Every test has a transcript. Those of Books 4, 6 and 10 were made by machine from the recordings: select a timestamp to listen, and check names, numbers and uncertain words against the audio. The recordings also supplied the missing passages in Book 20 Test 2 Part 3 and Test 3 Part 1.
- The practice answers added to 15 Cambridge tests and all 52 Originals are independent and ungraded.
- Select a drawing to enlarge it, then **Zoom in** for detail. **View source scan** or **View source figure** opens the retained image. Maps and process diagrams are schematic, and some unlabelled chart values are approximate: see the [figure notes](sources/writing/README.md).
- The Originals use prerecorded AI voices for Listening and Speaking. The Cambridge recordings are unchanged.
- Books 1 and 2 have adapted three-part Speaking tests in place of their earlier role-play format.

## Edit the sources

Each kind of source has a folder per book and a text file per test.

| To change | Edit |
| --- | --- |
| Listening questions and answers | [listening](sources/listening/), e.g. [21/test-1.md](sources/listening/21/test-1.md), with its maps and diagrams beside it. The [paper guide](sources/papers.md) explains the format. |
| Reading passages, questions and answers | [reading](sources/reading/), e.g. [21/test-1.md](sources/reading/21/test-1.md), in the same format |
| Transcripts | [transcripts](sources/transcripts/), one file per test, e.g. [21/test-1.md](sources/transcripts/21/test-1.md) |
| Writing tasks, model and sample answers | [writing](sources/writing/), one file per test, e.g. [21/test-1.md](sources/writing/21/test-1.md). The [writing guide](sources/writing/README.md) explains the headings. |
| Speaking prompts | [speaking.json](sources/speaking.json), keyed by book and test |
| Writing samples (Study material page) | [samples.json](sources/writing-samples/samples.json) (prompts, answers, band comments, figure type) and its `task-1-NN.webp` charts |

The original [book pages](sources/book-pages/) stay in the sources to check a word against. The app never shows them.

Rebuilding replaces generated scripts and figures. Some library figures share a file with the source through a hard link. Make changes in [sources](sources/).

### Drawings

Keep each Listening or Reading scan and put its replacement SVG beside it with the same base name. The builder embeds the drawing and keeps the scan for comparison. For Writing, see the [figure guide](sources/writing/README.md). The [study figures](sources/writing-samples/figures.json) use a two-digit report ID and either a list of chart specifications or a matching mock chart ID. Standalone diagrams use a matching `.svg` file.

### Transcript files

```text
## Part 1

RECEPTIONIST: Actually it's by minibus. [Q1] We like to keep those tours small.

CUSTOMER: Oh, right.
```

Each part starts with `## Part 1` to `## Part 4`. Leave a blank line between paragraphs. A speaker's name in capitals and a colon starts a new turn; a paragraph without one continues the same speaker. `[Q1]` follows the words that answer question 1.

Files starting with `# Machine transcript` use timed paragraphs such as `[0:14.7] Welcome to the course.` The time is relative to the start of each part. The player adds the part offset to seek in the full recording. Books 4, 6 and 10 were transcribed locally with [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and the [large-v3-turbo model](https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo). Check uncertain text against the recording.

## Rebuild and check

Run from the project root.

```sh
python tools/papers.py
python tools/build_library.py
python tools/library_status.py
node --test tests/*.test.mjs
python tools/bundle_web.py --check
```

The first command checks the Listening and Reading papers; add a book number, such as `13`, to check one book. The second builds the library and the app bundle, and lists any gaps in `tmp/build-report.txt`. The third lists unavailable study extras separately from broken references; `--json audit.json` saves its findings per test. The tests check, among other things, that every stored answer can be given on screen and scores its mark.

The builder needs Python 3 with Pillow (`python -m pip install Pillow`).

Audio imports require NumPy, FFmpeg and ffprobe. Place `Part 1.mp3` through `Part 4.mp3` in `data/sources/audio/IELTS NN/Test N/`. Preview with `python tools/import/organize_audio.py --dry-run`. Run it again without `--dry-run` to update recordings and [part timings](sources/audio.json), then rebuild.

### Regenerate the Originals audio

Playback and routine builds use the supplied files. To record a changed script, install FFmpeg and Node.js, then run `python -m pip install supertonic==1.3.1` in a separate Python environment. The first run downloads [Supertonic 3](https://huggingface.co/Supertone/supertonic-3). Generation runs locally.

Close open players. Run `python tools/import/voice_originals.py --skill listening test-3` to replace one recording and its part and turn timings in `sources/audio.json`. Use `--skill speaking` to regenerate the interview audio and clip offsets in `sources/examiner/`. The exporter reads the actual examiner lines from the app. Regenerate affected recordings when those lines change. With no arguments the command records both skills for the entire collection, which can take hours. Rebuild and run the checks above afterwards.

## Backups

Back up the entire `data/` folder. The library builder cannot recreate `listening.webm` from timing data alone. Git excludes local server records in `progress/` and original audio and books in `sources/audio/` and `sources/books/`. Export browser-only attempts separately from the logbook.
