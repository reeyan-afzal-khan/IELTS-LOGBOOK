# IELTS Logbook

Sit Cambridge IELTS 1–21 mock tests in an interface modelled on computer-delivered IELTS, get Listening and Reading marked automatically, mark your own Writing and Speaking against the official criteria, and follow your progress on a dashboard.

## Start it

Every way runs the tests from your own copy of the library; nothing is uploaded.

- **The GitHub Pages site.** Open the site, click **Choose your library folder** and pick `data/library` (or the whole `IELTS-LOGBOOK` folder). Edge and Chrome remember the folder: when they next ask to let the site view it, choose **Allow on every visit** and it opens by itself from then on. Firefox and Safari ask each visit. Progress is kept in that browser. See [GitHub Pages](#github-pages).
- **Open `web/index.html`** (double-click it in File Explorer). It runs straight from disk in Chrome or Edge, with no server, and keeps your progress in that browser. Back it up from the Logbook (**JSON**).
- **Or run the local server**: `node tools/serve.mjs` (Node.js 20 or later; add a port number to use another port), then open [http://127.0.0.1:5178/](http://127.0.0.1:5178/). It keeps your progress as files in `data/progress`; `--progress <folder>` keeps it somewhere else, for example to try the app with sample data.

The sidebar's **Auto / Light / Dark** switch picks the colour theme (Auto follows your system). The exam screen always looks like the computer-delivered test, whatever the theme.

Each keeps its own progress, so pick one. Editors' HTML previews, such as the one in the Claude app, show a static copy of `index.html` without its files; the page then says how to open it properly.

Opened from disk or on the GitHub Pages site, the page loads `web/js/app.bundle.js`, a single-file copy of the code in `web/js`: browsers don't run ES modules from `file://` addresses, and one file loads faster than a chain of modules. After changing anything in `web/js`, run `python tools/bundle_web.py` (`tools/build_library.py` runs it too, and the Pages workflow builds its own).

## What's in the app

- **Practice tests**: every book and test, filterable by skill, Academic or General Training, and whether you've sat it. Each test page offers the four modules and a **full mock test** that runs Listening, Reading, Writing and Speaking back to back.
- **The exam screen**: header with candidate details and a countdown, the part banner, the question paper with the answer boxes in it, and the bottom navigator (answered questions underlined, **Review** flags circled). It also has a draggable split for Reading, a highlighter, Hide, Help, and the test's text-size and colour options (black on white, white on black, yellow on black).
  - Question papers are text, as in the computer-delivered test: each gap in a form, table, note or summary is an answer box carrying its number, each printed option has its radio button (check boxes for "Choose TWO", which stop at two), and True/False/Not Given, matching and heading questions have their choices right under each statement. Maps and diagrams are shown as pictures. The handful of tests the website doesn't have are shown as the book's pages with answer boxes beside them.
  - *Listening*: one question paper per part; jumping to a question in the navigator scrolls to it. The recording plays once without pausing, part after part, followed by 2 minutes of checking time (10 minutes for the paper format, in Settings). **Practice mode** adds play, pause, rewind and part restart, and the timer counts up.
  - *Reading*: 60 minutes, passage on the left, questions on the right. Highlight: switch it on and select words; click a highlight to remove it.
  - *Writing*: Task 1 and Task 2 with a live word count, then self-marking on Task Achievement/Response, Coherence and Cohesion, Lexical Resource, and Grammatical Range and Accuracy. Task 2 counts double, and the book's model answers are shown for comparison.
  - *Speaking*: Part 1, Part 2 (1 minute to prepare with notes beside the cue card, then a 2-minute talk) and Part 3, each recorded so you can listen back and mark yourself. The questions are shown on the printed page.
  - Answers save as you go. Close the window or press **Exit** and you can resume later.
- **Review**: band, raw score, accuracy by part and question type, and every answer against the key. Your answers are shown on the question paper, marked right or wrong with the key beside each mistake. Tag each mistake with a cause (misheard, spelling, distractor, paraphrase…), play each Listening part again beside the transcript, and note what to practise next.
- **Logbook**: every attempt and any practice you log by hand, grouped by month, plus a **mistakes notebook** you can filter by skill, question type and cause. Export it all as CSV or JSON.
- **Dashboard**: one time-range filter (all time, 90 or 30 days) scopes everything on it. Your estimated overall band against your target, a tile per skill with its trend, band over time, where marks slip (accuracy by question type, weakest first), what's rising and falling between your earlier and recent tests, accuracy by part, practice mix and minutes per week, an activity calendar, why answers go wrong, Writing and Speaking criteria, how much of each book you've covered, written key findings and what to practise next. Every chart has hover details and a table view.

Bands for Listening and Reading use the raw-score tables published with the Cambridge tests (General Training Reading has its own table). Tests with a different number of questions are scaled to 40.

## Folders

```text
data/
  catalog.json       every book and test, its page ranges and website pages (in Git)
  sources/           what the library is built from (not in Git)
    audio/           new Listening recordings to organise: IELTS NN/Test N/Part N.mp3
                     (empty once organised: the library keeps the recordings)
    website/         test pages saved from the website: questions, passages and answer keys
    book-pages/      page renders of the books and their text: Writing, Speaking, transcripts,
                     model answers, and the tests the website doesn't have
    answer-keys/     answer keys typed from the books' key pages, for the tests the website lacks
    answer-corrections.json  your fixes to any answer key
  library/           the practice library the app reads (generated, not in Git)
  progress/          your attempts, recordings and settings (not in Git)
docs/catalogue/      the library catalogue: what's in the library and what's missing
tools/               fetch, build, audit and server scripts
web/                 the app
.typst-setup/        the Typst compiler that builds the catalogue
```

Everything the library is built from goes in `data/sources/`, and the tools build `data/library/` from it.

### What's in Git

Git holds the app, the tools, the catalog (page numbers, test names and file names, no text from the books) and the documentation. `data/sources/` and `data/library/` are Cambridge's copyrighted content (passages, questions, answers, page images and recordings), so `.gitignore` keeps them on your computer, along with your progress and `tools/fetch_site.py`, the downloader for the website pages. Back up `data/sources/`, `data/library/audio/` (the only copy of the recordings) and `data/progress/` privately, for example to a cloud drive.

## GitHub Pages

The site publishes `web/` only: the app, with no tests, pages, recordings or answers in it. It reads the library from your folder in the browser, so none of it is uploaded or published by the site.

- **Publishing** is automatic: [.github/workflows/pages.yml](.github/workflows/pages.yml) runs on every push to `main` that changes `web/`. It fetches only `web/` and `tools/`, builds the bundle, and refuses to publish if a page image, recording, PDF or database ever turns up in `web/`. It must be the only workflow that deploys the site: a second one, such as GitHub's Jekyll starter, replaces the app with this README.
- **One-time setup** on GitHub: the repository's **Settings → Pages → Build and deployment → Source: GitHub Actions**. The site is then at `https://<your user name>.github.io/IELTS-LOGBOOK/`.
- **Fast start:** the page loads three files (two style sheets and the bundle) side by side, and `web/sw.js` keeps them in the browser, so later visits open at once, offline too. A new version downloads in the background and is used from the next visit. The library folder opens immediately, because files are looked up only when a test needs them. The browser also keeps a copy of the library's index, so the dashboard, practice list and logbook appear before the folder is open; opening a test asks for it.
- **How the app tells where it is:** served by `tools/serve.mjs`, the page carries a `Server-Timing: ielts-logbook` header, and the app uses the server's library and saves progress as files. Opened from disk it reads the library's `.js` copies. Anywhere else, such as GitHub Pages, it asks for the library folder.
- **Switching folders:** Settings → **Choose another folder**.

## Your data

On the GitHub Pages site or from `web/index.html`, your attempts, settings and deleted entries are kept in the browser's storage and Speaking recordings in its database, for that browser and that site only. Export the Logbook as JSON to back them up; clearing the browser's site data deletes them.

Run with the server, they're plain files:

| Where | What |
| --- | --- |
| `data/progress/attempts/*.json` | One file per attempt or logged session: answers, correctness, question types, timing, bands, reflections. |
| `data/progress/recordings/` | Speaking recordings. |
| `data/progress/settings.json` | Name, candidate number, target band, display options. |
| `data/progress/trash/` | Deleted entries. Move a file back to `attempts/` to restore it. |

Back up `data/progress` to keep your history. It's excluded from Git.

## The practice library

The app reads plain files in `data/library/`:

| Path | Contents |
| --- | --- |
| `index.js` | Every book and test, with question counts, how many questions are keyed, and whether audio is complete. |
| `tests/<book>/<test>.js` | One test. Listening parts and Reading passages come from the website pages as clean HTML with the answer places marked (`html`, or `textHtml` and `questionsHtml`), plus their question groups: type, answer control, options and accepted answers. Writing tasks, Speaking prompts, transcripts and model answers are book pages. |
| `images/<book>/<name>.webp` | Pictures from the website pages: maps, plans, diagrams and charts. |
| `pages/<book>/<page>.webp` | The book pages the tests show, as hard links to `data/sources/book-pages`, so they take no extra space. Each test file records a crop box for every page it uses. |
| `audio/<book>/<test>/part-<n>.webm` | One recording per part: mono Opus at 32 kbps, loudness-normalised to −16 LUFS and tagged. `audio/manifest.json` lists each part's source file, cut points and duration. |

Each data file is JSON wrapped in one line of script, `(window.IELTS_LIBRARY ...)<slot> = {...};`, so a single file serves every way of opening the app: run as a script from disk, and read as JSON when served or picked as a folder.
| `report.txt` | Gaps worth knowing about, such as sections without a full answer key. |

### Rebuilding it

Each step only redoes what changed.

1. **Save the website pages** (once): `python tools/fetch_site.py` saves the Listening, Reading and Writing test pages of Cambridge IELTS 1–21, with their answer keys and pictures, to `data/sources/website/`. Pages already saved are skipped. It needs `beautifulsoup4`.
2. **Organise the audio**: `python tools/organize_audio.py` tidies each book folder in `data/sources/audio/` to `Test N/Part N.mp3` (one-take recordings are cut at the section changes without re-encoding), then writes mono Opus files to `data/library/audio/`, fixing phase-inverted stereo and normalising loudness. It needs FFmpeg (with libopus) and numpy.
3. **Build the library**: `python tools/build_library.py` reads the website pages with `tools/website.py`, the book pages and the audio manifest. Add `--skip-images` to reuse the page crop boxes.

`data/catalog.json` says where each test's material is. A book's `website` entries name its saved pages; they're matched to the book's own test numbers by their text and recordings. The website lists Book 11's tests in a different order and links another book's test as its "11.4" (Cambridge 11 Test 3 is its generic Listening Test 21), and the unofficial set's tests appear there as generic numbered tests: `tools/fetch_site.py` saves those extra pages too. `pageSource` and `audioFolder` let a book use another book's page renders or recordings.

With the book PDFs back in `data/sources/books/`, `python tools/import-cambridge.py` renders and reads them into `data/sources/book-pages/`, and `python tools/answer_keys.py` reads their answer keys into `data/sources/answer-keys/` (Pillow, pypdf, pdfplumber, Poppler and Windows OCR). Neither is needed for the library as it is.

### Fixing an answer key

Add the fix to `data/sources/answer-corrections.json` under its book, test and skill, for example `{"17": {"test-1": {"reading": {"5": "newspapers"}}}}`. Separate alternatives with ` / ` and put optional words in brackets, as in `(the) city centre / city center`; an empty string removes a key. Then run `python tools/build_library.py --skip-images`.

### Adding recordings

Drop a book's MP3s into `data/sources/audio/IELTS <number>/` in any of the usual layouts (Test 1 Part 2, Test1-s2, CD tracks, 1.2, one take per test), then run steps 2 and 3.

Once a book is organised its MP3s can be deleted: a book with no folder in `data/sources/audio/` keeps its parts in the library as they are. The Opus files in `data/library/audio/` are then the only copy of the recordings, so keep them in your backup.

## The library catalogue

[docs/catalogue/catalogue.pdf](docs/catalogue/catalogue.pdf) lists every book, test and module in the library with what each has (questions, answer key, recordings, transcript, model answers), what's missing and where, and the naming conventions for adding material. It holds metadata only, no text from the books.

Refresh it after adding material:

```sh
python tools/library_status.py --pdf
```

`tools/library_status.py` audits `data/library` and writes `docs/catalogue/library-status.json`; Typst then builds the PDF from `docs/catalogue/catalogue.typ`. Install the compiler once with `.typst-setup/windows/step01-install.bat` (see [.typst-setup/README.md](.typst-setup/README.md)). Without `--pdf` it only refreshes the JSON.

## Known gaps

The catalogue's **What to gather** page is the full, current list. Every Listening and Reading section now has a complete answer key. The main gaps:

- **Cambridge IELTS 10** is the real book, from the website, with its recordings; the website has no Writing or Speaking for it. The PDF and recordings you had as Book 10 are a different, unofficial set of tests, kept as **Unofficial practice set**: three of its tests come from matching website pages, and the rest show the pages with keys typed from its key pages.
- **Cambridge IELTS 3** Listening Tests 2–4 and **Cambridge IELTS 2** General Training Test A aren't on the website, so they're shown as book pages, with keys typed from the books' key pages.
- **Cambridge IELTS 6** has Listening and Reading from the website, but no Writing, Speaking, transcripts or model answers.
- General Training Reading for Books 11–21 comes from the website; their General Training Writing tasks aren't in the library.
