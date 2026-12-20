# IELTS Logbook

Practise IELTS Academic with 86 complete tests, including 84 from Cambridge IELTS 1–21 and two independent Logbook Originals. Take a timed mock or practise one skill. The library stays on your computer.

**[Open the app](web/index.html)** · [Find and edit test files](data/README.md) · [Writing figure sources](data/sources/writing/README.md)

## Start practising

Double-click `web/index.html` in File Explorer and open it in Chrome or Edge. The app works from disk with the included [library](data/library/). No installation is needed for this mode.

1. Set your target band and optional candidate details in **Settings**. Choose Light, Dark or Auto in the sidebar. Auto follows the system theme.
2. Choose a Cambridge book or **Practice tests → Originals** and select a test. **Start mock test** runs Listening, Reading and Writing in sequence, followed by a Speaking simulation. The individual skill cards open one module.
3. Use **Practice tests** to filter by book, test number, skill and status. Each book is a panel with its tests side by side, each listing its four skills and a full mock; open a test number for its transcript, answer keys, example Writing answers and previous attempts where available.
4. Use **Study material** to practise single Writing tasks: 54 Task 1 reports and 124 Task 2 essays. Write against the clock with a live word count, then compare with the sample answer, its highlighted linking language and a self-check list. Drafts save in this browser; **Save to logbook** records the session.
5. Return to unfinished work with **Resume**. Listening, Reading and Writing drafts use this browser. Mock drafts and single-skill drafts are separate. Finish Speaking in one sitting.

### Where progress is stored

| How you open the app | Library | Saved progress |
| --- | --- | --- |
| [From disk](web/index.html) | The adjacent `data/library` directory | This browser, for this file location |
| Local Node server | Project library served from `/library/` | [data/progress](data/progress/) by default |
| Static site such as GitHub Pages | Choose your local `data/library` folder when prompted | This browser, for that site |

Each mode has its own history. Stick with the same mode and browser to keep seeing your results. In browser modes, **Logbook → JSON** exports attempts and journal entries. The export excludes audio, drafts and settings. Browser storage also holds Speaking recordings in IndexedDB. Clearing site data can erase them.

To use the local server, run the following from the project root with Node.js 20 or newer and open [IELTS Logbook on port 5178](http://127.0.0.1:5178/).

```sh
node tools/serve.mjs
```

The server stores attempts as JSON in `data/progress/attempts/`, audio in `recordings/`, preferences in `settings.json` and removed entries in `trash/`. Back up the whole progress folder. Browser drafts and pending offline edits stay local to the browser. To use a separate practice directory, pass its path, for example `node tools/serve.mjs 5179 --progress D:/ielts-practice`.

## The test experience

- **Listening** includes a sound check, one continuous recording, four parts and two minutes for checking in a full mock. Individual practice can use extra checking time.
- **Reading** has a 60-minute clock, separately scrolling passages and questions, and a draggable divider. Select text and right-click for highlights and notes. The bottom bar shows answers and review flags.
- **Writing** gives you 60 minutes for both tasks, separate text areas and live word counts. Minimum lengths are 150 and 250 words. Task 2 carries twice the weight of Task 1 in self-assessment.
- **Speaking** uses a virtual examiner with optional captions and microphone recording. Part 2 gives you a minute to prepare and up to two minutes to speak. This simulates the interview for individual practice.
- **Options** includes contrast, text size and help. The submission screen shows outstanding and flagged answers. Standalone Reading and Writing also offer untimed practice.

The simulation draws on [IELTS Academic sample questions](https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test) and [IDP’s computer test guidance](https://ielts.idp.com/prepare/article-how-computer-delivered-ielts-works). It is independent of the exam providers. Timing, presentation and question counts can vary in older source material.

## Scores and review

Listening and Academic Reading are marked against the local keys. Capitals and punctuation don't matter. American spelling and the usual ways of writing numbers, times, dates and money count; a misspelling, a wrong plural or a broken word limit doesn't. The app scales older question counts to 40 for band estimates. Review each answer, replay Listening parts and tag mistakes. Writing and Speaking use your own marks against the criteria. Scores are practice estimates.

After you log an attempt, **Overview** shows recent scores, your next practice action and trends. Each skill estimate uses up to the last three scores in the selected period. The overall estimate needs all four skills. With fewer scores you see the average of the skills available.

**Analysis** breaks down question types, parts and mistakes. **Activity** shows time and practice frequency. Use **Start practice** to return to the test picker. **Logbook** also supports manual entries, a mistakes notebook and CSV export.

## Organising the library

[Book 21, Test 1](data/library/books/21/test-1/) is a complete example. Every test folder has the same layout: four script files, one recording and a `figures` folder. Transcripts, answer keys and example answers are text inside the scripts. [Book 12](data/library/books/12/) keeps the original Test 5–8 numbering.

```text
data/
  library/
    index.js
    books/21/
      test-1/
        listening.js        Paper, key, transcript and audio offsets
        listening.webm      Continuous recording
        reading.js          Passages, questions and key
        writing.js          Both tasks, with model and sample answers
        speaking.js         Prompts for all three parts
        figures/            Photos, maps, charts and diagrams
    samples/                Writing samples for Study material
  sources/                  Editable inputs and build report
    listening/              One question paper per test with its answers, e.g. 21/test-1.md
    reading/                One paper per test: passages, questions and answers
    transcripts/            One Listening transcript per test
    writing/                Both tasks per test, with example answers
  progress/                 Private local-server history
tools/                      Import, build, inspection and server scripts
tests/                      Automated checks
web/                        App, styles and artwork
```

**Back up all of `data/` before replacing any material.** The builder cannot recreate the recordings from the timing manifest alone. The [editing guide](data/README.md) explains where to change a transcript, passage, diagram, key, Writing answer or audio file. Rebuilding replaces generated scripts. Each script contains formatted JSON with a small wrapper for opening it from disk.

Every Listening and Reading paper is one text file with its answers at the end, such as [reading/21/test-1.md](data/sources/reading/21/test-1.md). To correct a question or an answer, edit that file and rebuild. The [paper guide](data/sources/papers.md) explains the format.

## Rebuild and verify

Use Python 3 with Pillow to build the library. Run these commands from the project root.

```sh
python -m pip install Pillow
python tools/papers.py
python tools/build_library.py
python tools/library_status.py
node --test tests/library.test.mjs tests/offline.test.mjs tests/questions.test.mjs
```

`tools/papers.py` checks the Listening and Reading papers; add a book number, such as `13`, to check one book. Read [build-report.txt](data/sources/build-report.txt) after a build and run `python tools/library_status.py --json audit.json` for per-test findings. The audit reports unavailable study extras separately from broken references. The question tests check that every stored answer can be given on screen and scores its mark.

Edit JavaScript in `web/js/`. Run `python tools/bundle_web.py` after changes and `python tools/bundle_web.py --check` to verify the generated bundle. The library build also refreshes this bundle. The local server runs the source modules, while disk and static copies use `web/js/app.bundle.js`.

### Static hosting

The [Pages workflow](.github/workflows/pages.yml) publishes only `web/`, rebuilds the bundle and versions the offline cache. Use **GitHub Actions** as the Pages deployment source. On a static site, select your own library folder. Choose another folder from Settings. The browser may ask for access on later visits. The workflow excludes practice content from the site. Repository visibility is separate, so keep private material out of public repositories.

## Content notes

- Every paper is text with its answer boxes in place. For maps and diagrams, the boxes are under the picture.
- The answer keys were checked in December 2026 against the printed keys, which this copy has for all but Book 4 Reading and Books 6 and 10. Where a printed question or key was plainly wrong, the paper follows the passage or recording. The [check report](data/sources/check-report.md) lists what changed.
- All 172 Listening and Reading papers have keys. Open **Why?** in an Originals Reading review or answer key for an explanation.
- Every mock includes a transcript. Books 4, 6 and 10 have machine transcripts made from the recordings. Select a timestamp to hear the corresponding passage. Check names, numbers and uncertain words against the audio. The recordings also supplied the missing passages in Book 20 Test 2 Part 3 and Test 3 Part 1.
- The Writing examples added to 15 Cambridge tests and both Originals are independent, ungraded practice answers. Each carries a notice that it is not from the original book.
- Select a drawing to enlarge it, then **Zoom in** for detail. **View source scan** or **View source figure** opens the retained image. Maps and process diagrams are schematic. Some unlabelled chart values are approximate. See the [figure notes](data/sources/writing/README.md).
- The Originals use locally generated synthetic Listening voices. Cambridge recordings are unchanged. At the Speaking sound check, select an available English voice and choose **Hear the examiner**. Voices labelled online may send the examiner's prompt to the browser's voice service.
- Books 1 and 2 use adapted three-part Speaking practice in place of their earlier role-play format.
