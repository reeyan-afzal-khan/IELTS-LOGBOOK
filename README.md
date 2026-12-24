# IELTS Logbook

<img src="web/assets/logo.png" alt="IELTS Logbook" width="150" align="left" hspace="20" />

Timed IELTS Academic mock tests on screens modelled on the computer-delivered exam. Listening and Reading are marked automatically, and every result goes into a logbook that shows what to practise next.

**[Open the app →](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/)**

The dashboard suggests a practice paper from your recent results. **Retry mistakes** lets you answer missed questions before seeing the key, then revisit them on later days. [How the recommendations work and how to test them](docs/practice.md)

[App guide](web/README.md) · [Library guide](data/README.md) · [Paper format](data/sources/papers.md) · [Writing figures](data/sources/writing/README.md) · [Check report](docs/check-report.md)

<br clear="left" />

## Overview

| Part | What it is |
| --- | --- |
| App | A static web app in plain JavaScript: full mocks or single skills, reviews with transcripts, band trends and a mistakes notebook. No account needed, and your progress stays on your device. |
| Library | 136 Academic tests with recordings, answer keys and transcripts. These include 84 from Cambridge IELTS 1–21 and 52 independent Logbook Originals. |
| Writing samples | 54 Task 1 reports and 124 Task 2 essays. Write your own answer against the clock, then compare it with the sample. |

Open [Practice tests](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/#/practice) for all 136 tests or [Study material](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/#/study) for the 178 Writing samples. Phones, tablets and computers use the same online library. You don't need to download the repository or choose a folder.

In [Logbook Originals](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/#/practice?book=originals), search for a topic or try a new test from the dashboard. Tests 3–52 add 50 full mocks. Each includes four Listening parts, three Reading passages, two Writing tasks with example answers and a three-part Speaking interview. During review, tap a timestamp in the transcript to hear that line again.

## The test experience

- **Listening**: a sound check, then one continuous recording that plays once, as on test day, and two minutes to check your answers.
- **Reading**: 60 minutes, with the passage and questions side by side, highlights, notes and review flags.
- **Writing**: both tasks in 60 minutes with live word counts, then self-marking against the band criteria.
- **Speaking**: a virtual examiner runs all three parts, with preparation time for Part 2, and you can record your answers.
- **Review**: every answer beside the key, the recording with its transcript, a band estimate, and tags for why you lost a mark.

The [app guide](web/README.md) covers each of these, the dashboard and how scores are worked out.

## Repository layout

| Folder | Contents |
| --- | --- |
| `web/` | The app |
| `data/library/` | What the app reads, one folder per test. Generated: edit the sources instead |
| `data/sources/` | Question papers, answer keys, transcripts, Writing tasks and figures as editable files |
| `data/progress/` | Attempts saved by the local server (not in Git) |
| `docs/` | How the practice suggestions work and were tested, and the answer-key check |
| `tools/` | The local server, the library builder and its checks, the site builder and the practice simulator |
| `tools/import/` | Scripts that bring in book pages and recordings, rarely needed |
| `tests/` | Automated checks of the library, marking and saving |
| `tests/playtests/` | Browser playtests of every mock, the retries and the review dates |
| `.github/` | Publishes the site with GitHub Pages after each push to `main` |

## Getting started

You can also use the library offline by opening `web/index.html` from a local copy of the repository in Chrome or Edge. To keep your progress as files instead of in the browser, run the local server with [Node.js](https://nodejs.org) 20 or later:

```bash
node tools/serve.mjs                  # http://127.0.0.1:5178/, progress in data/progress/
```

| Opened from | Tests | Progress |
| --- | --- | --- |
| [The site](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/) | The whole library | This browser |
| `web/index.html` on disk, or through another web server on your computer | The whole library | This browser |
| The local server | The whole library | Files in `data/progress/` |

The library is shared across devices. Your history stays in the browser or local server where you practised. **Logbook → JSON** exports your attempts.

## Editing a test

Every paper is a text file with its answers at the end, such as [reading/21/test-1.md](data/sources/reading/21/test-1.md). Change a question, an answer or a transcript there, then check it and rebuild the library (Python 3 with Pillow):

```bash
python tools/papers.py 21             # check the papers of Book 21
python tools/build_library.py         # rebuild data/library
python tools/library_status.py        # list what each test has and lacks
node --test tests/*.test.mjs
```

The [library guide](data/README.md) says where each kind of content lives. After changing `web/js/`, run `python tools/bundle_web.py`: the site and the copy on disk load that one-file bundle.

## Publishing the site

Each push to `main` runs the [Pages workflow](.github/workflows/pages.yml). It builds the app with the indexed papers, Writing samples and their figures and audio, then checks the built library before deployment. Source folders and personal progress stay out of the Pages build. To keep the site quick, the build joins the style sheets and packs the library's text into a few small downloads, which the browser saves in the background. Run `python tools/build_site.py` to preview the same build in `tmp/site`. Set `IELTS_SITE=tmp/site` when running `node --test tests/library.test.mjs` to check that output.

In the repository's **Settings → Pages**, the source must be **GitHub Actions**. Making the repository private switches the site off on GitHub's free plan; choose the source again after making it public.

## Acknowledgements

- [IELTS sample questions](https://ielts.org/take-a-test/preparation-resources/sample-test-questions/academic-test) and [IDP's guide to the computer test](https://ielts.idp.com/prepare/article-how-computer-delivered-ielts-works), for how the exam screens work
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper), for the transcripts of Books 4, 6 and 10
- [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) for the recorded voices and [Qwen3](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) for help drafting practice material

## Legal notice

**No affiliation.** IELTS Logbook is an independent, non-commercial study tool. It is not produced, endorsed or approved by the IELTS partners: the British Council, IDP IELTS and Cambridge University Press & Assessment. IELTS is their registered trade mark.

**Ownership.** The Cambridge IELTS papers, recordings and figures belong to Cambridge University Press & Assessment, and the Writing samples to their authors and publishers. Nothing in this repository grants any right to them. The app and the Logbook Originals are this project's own work.

**What the site serves.** The public site includes the practice library, with the Cambridge tests, Logbook Originals and Writing samples. The Originals are independent, AI-assisted exercises with simulated situations, recorded synthetic voices and illustrative data. They may contain errors. Scores are estimates and the example answers are ungraded.

**Privacy.** The site sets no cookies and makes no third-party requests. Answers, recordings and settings stay in your browser. Voices labelled online may send the examiner's questions to your browser's voice service.

**No warranty.** Scores are practice estimates, not official results. Keys, transcripts and redrawn figures may contain errors; the [check report](docs/check-report.md) lists what has been verified. Everything is provided "as is", without warranty of any kind.

**Requests and removal.** Rights holders can [open an issue](https://github.com/reeyan-afzal-khan/IELTS-LOGBOOK/issues) to request a correction or removal.
