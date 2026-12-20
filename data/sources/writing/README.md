# Academic Writing files

Each test has one text file, such as [21/test-1.md](21/test-1.md), with its Task 1 figure beside it. Edit the file, then run `python tools/build_library.py` from the project root.

| Line | Meaning |
| --- | --- |
| `# Task 1`, `# Task 2` | The question, as printed |
| `![Task 1 figure](test-1-task-1.webp)` | Where the figure goes. It can name an image or an HTML table or drawing. |
| `> The Task 1 figure has been redrawn for practice.` | A note about the task |
| `# Model answer: Task 1` | An examiner's answer |
| `# Practice answer: Task 1` | A model written for the logbook. The app labels it as independent and ungraded. |
| `# Sample answer: Task 2, Band 6` | A candidate's answer and its band |
| `## Examiner's comment` | The comment on the answer above it |

Leave a blank line between paragraphs. `~~word~~` is crossed out and `**word**` is bold. Candidates' mistakes are kept as printed.

## Redrawn figures

The builder draws charts and tables from [figures.json](figures.json) using [figures.py](../../../tools/figures.py). The key combines a two-digit book number and a test number, so `011` is Book 1 Test 1. Hand-drawn maps and processes use an SVG beside the scan with the same base name. The app keeps the scan for comparison. When replacing a scan, update the matching chart specification or SVG too.

Unlabelled values on curves and bars are estimates from the source. In Book 2 Test 1 the model answer supplies the unclear 1972 central heating figure of 37%. In Book 20 Test 1 the 2000 total is cut off in the scan. The redraw shows 8,009,185, the sum of the district populations in the accompanying tables.

Books 6 and 10 have typed prompts. Seven of their Task 1 figures are local practice reconstructions. The tables and drawings use the data and relationships in the references below. Their layout and artwork differ from the printed pages.

| Book | Test | Local figure | Reference |
| --- | --- | --- | --- |
| 6 | 1 | [Water use](06/test-1-task-1.webp) | The same chart as Report 2 in the [Writing samples](../writing-samples/task-1-02.webp). |
| 6 | 2 | [Travel in England](06/test-2-task-1.html) | [Travel table, page 11](https://vos.cpm.moscow/upload/files/Arhive_tasks/2009-2010/region_tasks/new-cut/engl/tasks-engl-9-11-reg-2009-10.pdf#page=11) |
| 6 | 3 | [Silkworms and silk cloth](06/test-3-task-1.html) | [Process and timings](https://ieltswave.com/writing-task-1-3/) |
| 6 | 4 | [US marriage and divorce](06/test-4-task-1.html) | [Original charts, page 5](https://www.samiielts.com/images/data/Book-6-AC-Writing.pdf#page=5). The unlabelled bar heights are **approximate**. |
| 10 | 1 | [Household energy and emissions](10/test-1-task-1.html) | [Energy percentages](https://ieltswrites.com/questions/cambridge-10-test-1-writing-task-1) |
| 10 | 2 | [Fairtrade sales](10/test-2-task-1.html) | [Coffee and bananas, page 54](https://fliphtml5.com/tonmoy_mollick/hhlx/CAMBRIDGE_10/54/) |
| 10 | 3 | [Graduate destinations](10/test-3-task-1.html) | [Graduate and postgraduate figures](https://simplyielts.com/uk-graduate-destinations-cambridge-ielts-10-writing-task-1/) |
| 10 | 4 | [Salmon life cycle](10/test-4-task-1.html) | [Habitats and stages](https://newplanet.au/2023/07/27/cambridge-ielts-10-academic-writing-test-4-task-1-page-101/) and [fish lengths](https://simplyielts.com/life-cycle-of-the-salmon-cambridge-ielts-10-writing-task-1/) |

## Replace a figure

Put a PNG, JPEG or WebP file beside the test's text file and change the name in its `![Task 1 figure](…)` line. If the new figure is the book's own, delete the line that says it was redrawn.

Run `python tools/build_library.py` and `python tools/library_status.py` from the project root. Open Task 1 and check that axes, units and category labels are legible at normal display size.
