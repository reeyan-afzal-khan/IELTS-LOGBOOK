# Adaptive practice and verification

The coach helps a learner choose a question type to revisit and a paper on which to practise it. The model runs locally. The browser uses new answers to update its recommendations. It does not upload progress, retrain the weights on individual users, or change answer keys or band thresholds.

## What was checked

| Check | Result | What it establishes |
| --- | --- | --- |
| Band profiles | 25 learners per half band from 5.0 to 9.0, 86 mocks each | 19,350 simulated sittings and 1,549,575 Listening and Reading responses through the app’s marker |
| Boundary controls | 774 additional cases, nine per paper | All four skill bands and the overall band matched the requested profile. These checks use the app’s own thresholds and are excluded from profile averages. |
| Edge playtest | 86 mocks, 344 saved skill submissions | The browser accepted all 6,887 keyed answers through the controls, checked blank and mixed scores, counted words in both Writing tasks and ran all three Speaking parts. |
| Offline retry | 1,468 batches over 602 sections at each of four widths | The app hid the answer and transcript until submission, accepted each key, saved each schedule once and preserved the original attempt. |
| Audio | 344 part starts and three synthetic Speaking clips | Edge played a short excerpt at each Listening part. The server saved and returned three decodable recordings with an audible signal. |
| Study material | 54 Task 1 and 124 Task 2 examples | The answer and comparison panels opened with sample input. The list showed no answers. |
| Score persistence | Writing and Speaking | A partial rating stayed unscored. Completing the criteria in separate saves produced the expected result after reload. |

The [practice report](practice-report.xlsx) is an Excel workbook with every simulated sitting, the suggested practice, the model’s errors and the playtest results.

The browser playtest uses the exam classes directly, advances sections and triggers time-expiry submission. It silences the examiner and simulates microphone denial. The separate recording check uses a Web Audio oscillator. Writing input is a word-count fixture. This checks app behaviour and key acceptance. It cannot verify every recording, prompt, illustration, transcription or answer against the source publication. The [existing library report](check-report.md) notes gaps in printed keys and machine transcripts.

## From a mistake to a fresh test

The learner can retry a missed Listening or Reading question with its original context before seeing the answer. Upcoming reviews follow the device’s calendar. A correct response schedules the next review in one day, then three, then seven. A fourth success completes it. A miss resets the streak and schedules tomorrow. These intervals are a design choice. The simulation makes no assumption about their effect on memory.

The queue uses the latest attempt per paper and skill in the current library, independent of the dashboard’s date filter. Linked marks stay together and must all be correct to advance. Only originally missed marks get schedules. The app stores review dates, streaks and counts on the attempt. A retry does not change the recorded band or supply a second observation to the coach. A new attempt on a different paper checks how well the learner handles the same question type elsewhere.

## Simulation and training

The reproducible simulator uses seed 20261220. The first nine synthetic learners provide detailed rubric examples. The extended run adds 24 more learners per band. Each learner has a persistent preference for different question types and a daily random shift. Expected raw scores are centred on the midpoint of each app conversion range across the library. The section order affects error probability. Mistakes include distractors, blanks and spelling changes. Writing and Speaking marks are simulated rubric inputs. No essays or recordings were graded by a model. See the [IELTS scoring guidance](https://ielts.org/take-a-test/your-results/ielts-scoring-in-detail) for the official skill criteria and the variability of raw-score thresholds.

Separate training and evaluation cohorts each complete ten distinct mocks per learner. They include changing skill levels and type-specific variation. The simulator assigns every fifth paper in library order, starting with the first, to evaluation. Neither the learners nor the papers overlap across cohorts. The same simulator produces both cohorts, so this only measures performance under its assumptions.

| Cohort | Synthetic learners | Distinct papers | Eligible question outcomes |
| --- | ---: | ---: | ---: |
| Training | 2,430 | 68 | 1,486,415 |
| Evaluation | 630 | 18 | 391,048 |
| Stable skill levels | 270 | 18 | 167,491 |
| Faster changes | 270 | 18 | 167,165 |

Regularised logistic regression estimates the chance of a mistake on a question of a given type. All features use prior results. They include skill error log odds, the smoothed type difference, the latest type difference, the log of one plus the type count and the recent skill difference over the last two papers. The skill prior adds one success and one error. The type estimates borrow eight observations at the preceding rate. The recent skill estimate borrows sixteen. The trainer groups equivalent observations as binomial counts. Neither the profile band nor the answer key is available as a model feature.

The Brier score measures mean squared probability error. Lower is better. The two stress tests use fresh learners on the same 18 held-out papers. They set underlying changes in skill and type performance to zero or double the usual amount. Day-to-day variation remains.

| Performance pattern | New model | Previous model | Smoothed type average |
| --- | ---: | ---: | ---: |
| Typical | 0.15137 | 0.15160 | 0.15181 |
| Stable | 0.15232 | 0.15231 | 0.15215 |
| Faster changes | 0.14942 | 0.15024 | 0.15155 |

The advantage is small. Smoothing won on stable learners. At profile 9.0 the raw skill average also beat the model in the typical cohort (0.01474 versus 0.01488).

Across 8,873 simulated decisions, at least two eligible question types appeared on the next paper. Learners missed 45.9% of items in the type ranked highest for risk, compared with 34.8% when averaging the available types equally. Each decision contributes equally. The comparison tests the ranking among types present on that paper. It does not measure learning gains, the effect of a retry or the quality of the paper selection itself.

## Repeat the checks

Use Node 22.7 or newer for the simulation and test scripts. The generated site needs no ML runtime or network service. Run from the project root with the full local library.

```sh
node --test tests/*.test.mjs
node tools/simulate.mjs --extended
python tools/bundle_web.py --check
```

The simulator fits the model deterministically, verifies the stored weights and writes the scenarios, validation metrics and practice examples to `tmp/simulation.json`. To intentionally update the weights, run `node tools/simulate.mjs --train` and then `python tools/bundle_web.py`. If a paper changes, rebuild the library first with `python tools/build_library.py`. The simulator verifies the indexed type counts against the paper data.

The `--extended` option also writes `tmp/replications.json` containing sitting records, per-learner aggregates and separate boundary checks. Omit it for a quick 774-sitting run with the same model evaluation.

The optional browser checks need Playwright with Chromium available to Node. For an installed Edge browser set `$env:IELTS_BROWSER = "msedge"` in PowerShell. All three scripts open fresh profiles and leave `data/progress/` alone.

- `node tests/playtests/mocks.mjs` starts its own loopback server with a new progress directory under `tmp/` and prints the location of `coverage.json`. It also saves a mix of correct and incorrect retries, verifies the original score and reloads to check the next batch.
- `node tests/playtests/retries.mjs` opens the local bundle offline at 320, 390, 768 and 1,440 pixels and writes `tmp/retry-coverage.json`. It tests both themes, opens available transcripts and checks the page width before and after submission. This produced 5,872 batches and 27,548 marked responses across four runs of the same questions.
- `node tests/playtests/schedule.mjs` moves the browser clock from 31 December through January. The question reappeared on 1, 4 and 11 January and stayed complete on day 30. The notebook also showed all 441 historical mistakes on request, including entries beyond the old limit of 400.

## Before a wider release

- **Check public repository contents.** The Pages build includes only the Originals. The public Git repository itself tracks the Cambridge library and Writing samples. Review redistribution permissions and keep any restricted files and their history out of the public source distribution.
- **Test learning with volunteers.** Randomly assign consenting learners to the coach or the smoothed baseline for the same study time. Compare accuracy changes on unseen, comparable papers by starting band. Track skipped practice and completion as well as gains. Hold back claims of improvement until those results support them.
- **Check real media and scoring.** Test full recordings and microphone permission, recording and playback on representative devices. Ask qualified assessors to review a sample of essays and speaking responses before considering any automated grading.
