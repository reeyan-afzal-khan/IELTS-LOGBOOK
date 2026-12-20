# App guide

How to practise with IELTS Logbook, where it keeps your progress and how it scores. [Open the app](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/), or run it from this folder as described below.

## Start practising

1. Set your target band and, if you like, your candidate details in **Settings**. The sidebar switches between Light, Dark and Auto, which follows the system theme.
2. Choose a test on the **Dashboard** or in **Practice tests**, where you can filter by skill, test, status and book. A full mock runs Listening, Reading and Writing in sequence and ends with a Speaking simulation. You can also take one skill on its own.
3. Open a test's **Details** for its transcript, answer keys, example Writing answers and your earlier attempts.
4. Use **Study material** for single Writing tasks: 54 Task 1 reports and 124 Task 2 essays. Write against the clock with a live word count, then compare with the sample answer, its highlighted linking language and a self-check list. Drafts save in the browser, and **Save to logbook** records the session.
5. Return to unfinished work with **Resume**. Mock drafts and single-skill drafts are separate. Finish Speaking in one sitting.

## Where it runs and where progress is kept

| Opened from | Tests | Progress |
| --- | --- | --- |
| The site | The Logbook Originals, or your own library folder | This browser, for the site |
| `web/index.html` on disk | `data/library` beside it | This browser, for this file location |
| The local server | `data/library`, served from `/library/` | Files in `data/progress/` |

Each has its own history, so keep to one, in the same browser. **Logbook → JSON** exports attempts and journal entries, without audio, drafts or settings. Browser storage also holds your Speaking recordings. Clearing site data can erase them all.

### On the site

The site opens with the Logbook Originals. To add the Cambridge tests and the Writing samples, select **Open your library folder** in **Practice tests** or **Settings**, then choose `data/library` or the `IELTS-LOGBOOK` folder that contains it. The browser reads the files on your computer and uploads nothing.

Edge and Chrome remember the folder. When they next ask to let the site view it, choose **Allow on every visit** and it opens by itself from then on. Other browsers ask for the folder on each visit.

After the first visit the site also opens without a connection, apart from the recordings of the Originals.

### From disk

Double-click `web/index.html` in File Explorer and open it in Chrome or Edge. It uses the library beside it. There is nothing to install.

### With the local server

With Node.js 20 or later, run this from the project root and open [port 5178](http://127.0.0.1:5178/):

```bash
node tools/serve.mjs
```

It saves attempts as JSON in `data/progress/attempts/`, audio in `recordings/`, preferences in `settings.json` and removed entries in `trash/`. Back up the whole folder. Drafts and edits made while the server is unavailable stay in the browser until they can be saved. To keep progress somewhere else, pass a folder: `node tools/serve.mjs 5179 --progress D:/ielts-practice`.

## The tests

- **Listening** has a sound check, one continuous recording that plays once, four parts and two minutes to check your answers. On its own it can give you more checking time (**Settings**).
- **Reading** has a 60-minute clock, separately scrolling passages and questions, and a draggable divider. Select text and right-click to highlight it or add a note. The bottom bar shows answered and flagged questions.
- **Writing** gives you 60 minutes for both tasks, with separate text areas and live word counts. The minimum lengths are 150 and 250 words. Task 2 carries twice the weight of Task 1 in self-assessment.
- **Speaking** uses a virtual examiner, with optional captions and microphone recording. Part 2 gives you a minute to prepare and up to two minutes to speak. At the sound check, choose an English voice and select **Hear the examiner**. Voices labelled online may send the examiner's questions to the browser's voice service.
- **Options** has contrast, text size and help. The submission screen shows unanswered and flagged questions. Reading and Writing on their own also offer untimed practice.

Timing, layout and question counts can vary in older source material. See the [notes on the tests](../data/README.md#notes-on-the-tests).

## Scores and review

Listening and Reading are marked against the answer keys. Capitals and punctuation don't matter. American spelling and the usual ways of writing numbers, times, dates and money count. A misspelling, a wrong plural or a broken word limit doesn't. Older tests with more or fewer than 40 questions are scaled to 40 for the band estimate. Writing and Speaking use your own marks against the band criteria. All scores are practice estimates.

In a review, check each answer, replay the Listening parts and tag why you lost a mark.

The **Dashboard** then shows recent scores, your next practice step and trends:

- Each skill estimate uses up to the last three scores in the chosen period. The overall estimate needs all four skills; with fewer, you see the average of the ones you have.
- **Analysis** breaks down question types, parts and mistakes. **Activity** shows time and frequency.
- **Logbook** also takes manual entries, keeps a mistakes notebook and exports CSV.
