# Academic test files

## Find a test

The app reads [library](library/). Open [Book 21, Test 1](library/books/21/test-1/) for an example. Book folders run from `01` to `21`. Most contain `test-1` through `test-4`. [Book 12](library/books/12/) follows the printed numbering, `test-5` through `test-8`.

| Inside a test | Contents |
| --- | --- |
| `listening.js`, `reading.js`, `writing.js`, `speaking.js` | Each skill’s prompts, answers where applicable and media references |
| `listening.webm` | One continuous recording for all four parts |
| [figures](library/books/21/test-1/figures/) | Individual photos, maps, diagrams and charts, where available |
| [pages](library/books/21/test-1/pages/) | Scans named by skill, purpose and page number, such as `listening-transcript-p098.webp` |

The **Study material** page reads [samples](library/samples/): `writing.js` holds 54 Task 1 reports and 124 Task 2 essays, and `task-1/` holds one chart per report.

```text
data/
  library/      What the app reads. Generated: do not edit by hand.
    index.js    Books, tests and sample counts
    books/      One folder per book, one per test
    samples/    Writing samples for Study material
  sources/      What the library is built from. Edit these.
  progress/     Attempts saved by the local server (not in Git)
```

## Edit the sources

Find the book and test ID in [catalog.json](sources/catalog.json). The `skills` entries give page ranges. Use the filenames under `website` to locate [saved pages](sources/website/) by book. Add `.html` and follow the listed numbering even when it differs from the test number.

| To change | Edit |
| --- | --- |
| Questions, passages or photos | The mapped [HTML page](sources/website/21/academic-reading-1.html) and files referenced in its [images folder](sources/website/21/images/) |
| Scans or extracted text | [Book pages](sources/book-pages/), e.g. `21/98.webp` and `21.text.json`. Editing text leaves the displayed scan unchanged. |
| Answer keys | [Answer corrections](sources/answer-corrections.json) apply to all sources. [Book 03’s Listening keys](sources/answer-keys/03.json) cover the scanned Tests 2–4. |
| Speaking prompts | [speaking.json](sources/speaking.json), keyed by book and test |
| Writing | The mapped HTML or book pages, [typed prompts](sources/writing.json) for Books 06 and 10, and [Task 1 figures](sources/writing/README.md) |
| Writing samples | [samples.json](sources/writing-samples/samples.json) (prompts, answers, band comments, figure type) and its `task-1-NN.webp` charts |

Rebuilding replaces generated scripts and figures. Some library scans share a file with the source through a hard link. Make changes in [sources](sources/).

## Rebuild and check

Run from the project root.

```sh
python tools/build_library.py
python tools/library_status.py
```

Review the [build report](sources/build-report.txt). For text-only changes, `--skip-images` on the build command reuses saved crop boxes.

Audio imports require NumPy, FFmpeg and ffprobe. Place `Part 1.mp3` through `Part 4.mp3` in `data/sources/audio/IELTS NN/Test N/`. Preview with `python tools/organize_audio.py --dry-run`. Run it again without `--dry-run` to update recordings and [part timings](sources/audio.json), then rebuild.

## Backups

Back up the entire `data/` folder. The library builder cannot recreate `listening.webm` from timing data alone. Git excludes local server records in `progress/` and original audio and books in `sources/audio/` and `sources/books/`. Export browser-only attempts separately from the logbook.
