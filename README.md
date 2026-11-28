# IELTS Logbook

Sit Cambridge IELTS 1–21 mock tests in an interface modelled on computer-delivered IELTS, get Listening and Reading marked automatically, mark your own Writing and Speaking against the official criteria, and follow your progress on a dashboard.

## Start it

Either way, everything runs on this computer and nothing is uploaded.

- **Open `web/index.html`** (double-click it in File Explorer). It runs straight from disk in Chrome or Edge, with no server, and keeps your progress in that browser. Back it up from the Logbook (**JSON**).
- **Or double-click `Start IELTS Logbook.cmd`.** It starts a small local server (Node.js 20 or later) and opens [http://127.0.0.1:5178/](http://127.0.0.1:5178/), and keeps your progress as files in `data/progress`. From a terminal: `node tools/serve.mjs` (add a port number to use another port).

The two keep separate progress, so pick one. Editors' HTML previews, such as the one in the Claude app, show a static copy of `index.html` without its files; the page then says how to open it properly.

Opened from disk, the page loads `web/js/app.bundle.js`, a single-file copy of the code in `web/js`, because browsers don't run ES modules from `file://` addresses. After changing anything in `web/js`, run `python tools/bundle_web.py` (`tools/build_library.py` runs it too).

## What's in the app

- **Practice tests**: every book and test, filterable by skill, Academic or General Training, and whether you've sat it. Each test page offers the four modules and a **full mock test** that runs Listening, Reading, Writing and Speaking back to back.
- **The exam screen**: header with candidate details and a countdown, the part banner, the question paper beside answer boxes that carry the question number, and the bottom navigator (answered questions underlined, **Review** flags circled). It also has a draggable split for Reading, a highlighter, Hide, Help, and the test's text-size and colour options (black on white, white on black, yellow on black).
  - *Listening*: the question paper and your answer boxes side by side, so you never scroll between them while the recording plays; jumping to a question in the navigator brings its page into view. The recording plays once without pausing, part after part, followed by 2 minutes of checking time (10 minutes for the paper format, in Settings). **Practice mode** adds play, pause, rewind and part restart, and the timer counts up.
  - *Reading*: 60 minutes, passage on the left, questions on the right.
  - *Writing*: Task 1 and Task 2 with a live word count, then self-marking on Task Achievement/Response, Coherence and Cohesion, Lexical Resource, and Grammatical Range and Accuracy. Task 2 counts double, and the book's model answers are shown for comparison.
  - *Speaking*: Part 1, Part 2 (1 minute to prepare with notes beside the cue card, then a 2-minute talk) and Part 3, each recorded so you can listen back and mark yourself. The questions are shown on the printed page.
  - Answers save as you go. Close the window or press **Exit** and you can resume later.
- **Review**: band, raw score, accuracy by part and question type, and every answer against the key. Tag each mistake with a cause (misheard, spelling, distractor, paraphrase…), play each Listening part again beside the transcript, and note what to practise next.
- **Logbook**: every attempt and any practice you log by hand, grouped by month, plus a **mistakes notebook** you can filter by skill, question type and cause. Export it all as CSV or JSON.
- **Dashboard**: estimated overall band against your target, band trends per skill, accuracy by question type and part, why answers go wrong, Writing and Speaking criteria averages, an activity calendar, streaks, and suggestions for what to practise next.

Bands for Listening and Reading use the raw-score tables published with the Cambridge tests (General Training Reading has its own table). Tests with a different number of questions are scaled to 40.

## Folders

```text
Cambridge IELTS/    your copies of the books and recordings
  Books/            one PDF per book, read by the import
  Audio/            Listening recordings, one folder per book
data/
  cambridge/        catalog, answer keys and import caches
  library/          the practice library the app reads (generated)
  progress/         your attempts, recordings and settings
docs/catalogue/     the library catalogue: what's in the library and what's missing
tools/              import, build, audit and server scripts
web/                the app
.typst-setup/       the Typst compiler that builds the catalogue
```

Everything you supply goes in `Cambridge IELTS/`, and the tools build `data/library/` from it. [Cambridge IELTS/README.md](Cambridge%20IELTS/README.md) lists what's in each folder.

### What's in Git

Git holds the app, the tools, the catalog of page ranges and the documentation. Your copies of the books, the answer keys and the generated library are Cambridge's copyrighted content (page scans, passage text, transcripts, answers and recordings), so `.gitignore` keeps them on your computer, along with your progress. Back up `Cambridge IELTS/` and `data/` privately, for example to a cloud drive.

## Your data

Run from `web/index.html`, your attempts, settings and deleted entries are kept in the browser's storage and Speaking recordings in its database, for that browser only. Export the Logbook as JSON to back them up; clearing the browser's site data deletes them.

Run with the server, they're plain files:

| Where | What |
| --- | --- |
| `data/progress/attempts/*.json` | One file per attempt or logged session: answers, correctness, question types, timing, bands, reflections. |
| `data/progress/recordings/` | Speaking recordings. |
| `data/progress/settings.json` | Name, candidate number, target band, display options. |
| `data/progress/trash/` | Deleted entries. Move a file back to `attempts/` to restore it. |

Back up `data/progress` to keep your history. It's excluded from Git.

## The practice library

The app reads plain files in `data/library/`, generated from your PDFs and recordings:

| Path | Contents |
| --- | --- |
| `index.json` | Every book and test, with question counts, how many questions are keyed, and whether audio is complete. |
| `tests/<book>/<test>.json` | One test: Listening parts and Reading passages (pages, question groups, type, answer control, options, accepted answers), Writing tasks and Speaking prompts, transcripts and model-answer pages. |
| `pages/<book>/<page>.webp` | Page images; each test file records a crop box for every page it uses. |
| `audio/<book>/<test>/part-<n>.webm` | One recording per part: mono Opus at 32 kbps, loudness-normalised to −16 LUFS and tagged. `audio/manifest.json` lists each part's source file, cut points and duration. |
| `index.js`, `tests/<book>/<test>.js` | The same data as `index.json` and the test files, as scripts: what the app reads when it's opened from disk. |
| `report.txt` | Gaps worth knowing about, such as sections without a full answer key. |

### Rebuilding it

Each step only redoes what changed.

1. **Import the books**: `python tools/import-cambridge.py` renders and reads the PDFs in `Cambridge IELTS/Books/` into `data/cambridge/library.sqlite`, using `data/cambridge/catalog/*.json` for page ranges. It needs Pillow, pypdf, Poppler's `pdftoppm` and `pdfinfo`, and Windows OCR for scans.
2. **Extract the answer keys**: `python tools/answer_keys.py` reads text-based keys with pdfplumber. Scanned keys are rendered at 300 DPI and read row by row with Windows OCR, and unread single letters are matched by shape. Output goes to `data/cambridge/answer-keys/<book>.json`.
3. **Organise the audio**: `python tools/organize_audio.py` recognises the naming schemes in `Cambridge IELTS/Audio/IELTS NN/` (Test 1 Part 2, Test1-s2, CD tracks, 1.2, test folders…), splits one-take recordings at the section changes, fixes phase-inverted stereo, normalises loudness and writes Opus files to `data/library/audio/`. It needs FFmpeg (with libopus) and numpy.
4. **Build the library**: `python tools/build_library.py` (add `--skip-images` when only keys changed).

### Fixing an answer key

Hand-checked keys take priority over extracted ones:

- `data/cambridge/answer-keys/transcribed.txt` holds whole keys typed from the page images, one section per `== <book> <test> <skill>` heading. Write `<n> answer`, `<a>-<b> either X Y` for any-order letters, and `<n> all a + b` for one mark needing several parts. Separate alternatives with ` / ` and put optional words in brackets, as in `(the) city centre / city center`.
- `data/cambridge/answer-keys/corrections.json` holds smaller fixes and the keys for Books 10 and 20, whose copies use non-standard layouts.

Then run `python tools/build_library.py --skip-images`.

### Adding recordings

Drop a book's MP3s into `Cambridge IELTS/Audio/IELTS <number>/` in any of the usual layouts, then run steps 3 and 4. Books 14, 15, 20 and 21 have no recordings yet. Their Listening tests open with a notice and can still be practised with the timer.

## The library catalogue

[docs/catalogue/catalogue.pdf](docs/catalogue/catalogue.pdf) lists every book, test and module in the library with what each has (questions, answer key, recordings, transcript, model answers), what's missing and where, and the naming conventions for adding material. It holds metadata only, no text from the books.

Refresh it after adding material:

```sh
python tools/library_status.py --pdf
```

`tools/library_status.py` audits `data/library` and writes `docs/catalogue/library-status.json`; Typst then builds the PDF from `docs/catalogue/catalogue.typ`. Install the compiler once with `.typst-setup/windows/step01-install.bat` (see [.typst-setup/README.md](.typst-setup/README.md)). Without `--pdf` it only refreshes the JSON.

## Known gaps in the source copies

The catalogue's **What to gather** page is the full, current list. The main gaps:

- Cambridge IELTS 14, 15, 20 and 21 have no Listening recordings.
- Cambridge IELTS 4 has no Reading answer key, so those four Reading tests aren't marked.
- Cambridge IELTS 1 prints its Reading answers inside explanations, and some couldn't be recovered. Those questions show "No key" and the band is scaled from the rest.
- Cambridge IELTS 2 Test 2 Listening stops after Section 3 (30 questions). The Part 4 recording is already organised; only the question pages are missing.
- Cambridge IELTS 4 and 10 have no Listening transcripts. Book 1 (Tests 1, 2 and 4), Book 4 and Book 10 have no Writing model answers, and Book 4 lacks its General Training tests.
- Cambridge IELTS 6 isn't in the library yet. Its recordings are organised, but the book has no catalog entry and only an unofficial answer sheet. `tools/import-cambridge.py` stops with "PDFs missing from the catalog" if `IELTS 06.pdf` is in `Cambridge IELTS/Books/` before it's catalogued.
