# App guide

How to practise with IELTS Logbook, where it keeps your progress and how it scores. [Open the app](https://reeyan-afzal-khan.github.io/IELTS-LOGBOOK/), or run it from this folder as described below.

## Start practising

1. Set your target band in **Settings**, where you see the marks each band takes. You can also enter your candidate details and choose the text size and colours for your tests, with a preview beside them. Choose Light, Dark or Auto for the app. Auto follows your device's theme.
2. On the **Dashboard**, tap a book on the shelf, then choose a test. A lit dot on a book marks a test you have started. Below the shelf you see what is in each paper, and from your first result on, your progress. The dashboard remembers your selection in this browser and offers unfinished work first. You can practise one skill or start a full mock covering Listening, Reading, Writing and Speaking.
3. In **Practice tests**, pick a book from the shelf. Its tests open below, with the question types in each Listening and Reading paper. Tap a paper to start it, or **Full mock** for all four. Once you finish a paper, its circle shows your best band, or a tick for Writing and Speaking you haven't marked yet. **All books** lists every test at once. Choose a test name for its transcript, answer keys, example Writing answers and earlier attempts. On smaller screens, use **Home**, **Practice** and **Study** in the bottom navigation.
4. Use **Study material** for single Writing tasks: 54 Task 1 reports and 124 Task 2 essays. Search by type or topic, such as *pie* or *education*, or take a **Random task**. Write against the clock with a live word count, then compare with the sample answer, its highlighted linking language and a self-check list. Drafts save in the browser, and **Save to logbook** records the session.
5. Return to unfinished work with **Resume**. Mock drafts and single-skill drafts are separate. Finish Speaking in one sitting.

## Where it runs and where progress is kept

| Opened from | Tests | Progress |
| --- | --- | --- |
| The site | All 136 tests and 178 Writing samples | This browser, for the site |
| `web/index.html` on disk | `data/library` beside it | This browser, for this file location |
| Another web server on your computer | `data/library` beside it | This browser, for that address |
| The local server | `data/library`, served from `/library/` | Files in `data/progress/` |

Each has its own history, so keep to one, in the same browser. **Logbook → JSON** exports attempts and journal entries, without audio, drafts or settings. Browser storage also holds your Speaking recordings. Clearing site data can erase them all.

### On the site

On a phone, tablet or computer, open **Practice tests** to choose a book or **Study material** to browse Writing samples. The site loads the library directly. You can bookmark the link to a particular test or sample and open it on another device. Progress and drafts stay in the original browser.

Choose **Logbook Originals** for 52 independent practice tests. Search by topic or chart type, select a number or use **Pick an untried test** on the dashboard. Tap a test name to review answers and replay individual turns in the Listening transcript.

On your first visit the browser saves the app, then the text and drawings of every test and Writing sample in the background: about 3.5 MB, once on each device. After that they open without waiting for the connection, offline too. Saving pauses while a test is open. With a data saver on, or where the browser reports mobile data or a very slow connection, only what you open is saved. Stay online for Listening and examiner recordings.

After an update the browser downloads only what changed. Reload the page when it says the app has been updated. Keep your site data to preserve your progress.

### From disk

Double-click `web/index.html` in File Explorer and open it in Chrome or Edge. It uses the library beside it. There is nothing to install.

The page also finds the library when another web server on your computer, such as VS Code's Live Server, serves the whole project folder. Python's `http.server` can't jump ahead in a recording: a Listening test plays through, but Parts 2 to 4 won't replay on their own.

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
- **Speaking** uses a virtual examiner, with optional captions and microphone recording. Part 2 gives you a minute to prepare and up to two minutes to speak. The Originals use a recorded AI examiner by default. Select **Hear the examiner** to check the sound. If a clip cannot play, the app can use device speech or captions. Voices labelled online may send the examiner's questions to the browser's voice service.
- **Options** has contrast, text size and help. The submission screen shows unanswered and flagged questions. Reading and Writing on their own also offer untimed practice.

Timing, layout and question counts can vary in older source material. See the [notes on the tests](../data/README.md#notes-on-the-tests).

## Scores and review

Listening and Reading are marked against the answer keys. Capitals and punctuation don't matter. American spelling and the usual ways of writing numbers, times, dates and money count. A misspelling, a wrong plural or a broken word limit doesn't. Older tests with more or fewer than 40 questions are scaled to 40 for the band estimate. Writing and Speaking use your own marks against the band criteria. All scores are practice estimates.

In a review, check each answer, replay the Listening parts and tag why you lost a mark. The summary of a full mock puts its four papers side by side, with your overall band and your accuracy by question type.

### Retry missed questions

Choose **Retry mistakes** on the dashboard, in the mistakes notebook or on a Listening or Reading review. Answer up to five highlighted questions from one passage or recording before checking the key. Use the numbered buttons to jump to the active fields. For a linked set of answers, get the whole set right to move on.

The first correct retry schedules another for tomorrow. Two more correct reviews schedule the question three days and then seven days ahead. A fourth correct review completes it. A miss restarts the sequence tomorrow. Dates use your local calendar. The dashboard shows scheduled work even when no questions are due today.

The schedule follows your latest test for each paper and skill in the current library, across all dates. A fresh attempt on that paper replaces its earlier review list. Retries leave the original answers, band and recommendation history intact. Use a different paper to check whether you can apply what you learned.

The **Dashboard** then shows recent scores, your next practice step and trends:

- Each skill estimate uses up to the last three scores in the chosen period. The overall estimate needs all four skills; with fewer, you see the average of the ones you have.
- **Analysis** breaks down question types, parts and mistakes. **Activity** shows time and frequency.
- **Logbook** also takes manual entries, keeps a mistakes notebook and exports CSV. Choose a skill beside its time to see only its sessions, or a question type or reason in the notebook to see only those mistakes.

### Use your next result

1. Open **Dashboard → Analysis → Where marks slip** and choose Listening or Reading. If there is enough history, use **Review missed answers** to open the last paper with that question type. The table starts with just the relevant mistakes. Choose **All** to see the rest.
2. On **Overview**, pick up unfinished work in the panel with the bookshelf. The recommendation below it looks at the skills under your target. For Listening and Reading, it can point to a full paper containing the suggested question type. It prefers a fresh paper when one is available. An older library without question counts by type still works, but the suggested paper may lack that type.
3. After you submit a fresh paper, the review compares the earlier focus with your latest result when both contain that question type. Different papers can vary in difficulty. Use the comparison to decide what to review next.

The experimental model ranks question types based on simulated training data and your local results. It checks up to eight different recent papers in the chosen period, using your latest attempt per paper. A type needs five marked questions and at least one mistake on the latest paper containing that type. Open **Why this suggestion?** for the evidence. The model never sets a band.

For Writing, complete four criteria on each of the two tasks. For Speaking, mark all four criteria. A partially marked attempt stays in your logbook without a skill band. Earlier partial self-assessments may therefore need completing. Writing combines the two task averages before rounding. The recommended exercise for these skills uses the lowest criterion average from up to three complete self-assessments.
