// IELTS Logbook · Library catalogue
// Built from library-status.json, which tools/library_status.py writes from the practice library.
// Rebuild both with:  python tools/library_status.py --pdf

#let data = json("library-status.json")
#let summary = data.summary

// The app's palette (web/css/app.css).
#let c-indigo = rgb("#23085a")
#let c-indigo-2 = rgb("#3a1d84")
#let c-indigo-soft = rgb("#ece8f6")
#let c-red = rgb("#e4002b")
#let c-ink = rgb("#1d1b26")
#let c-ink-2 = rgb("#474556")
#let c-muted = rgb("#6f6d7c")
#let c-rule = rgb("#e2e1e8")
#let c-page = rgb("#f6f6f9")
#let c-good = rgb("#0a7d32")
#let c-good-soft = rgb("#e5f4ea")
#let c-warn = rgb("#8a5a00")
#let c-warn-soft = rgb("#fff4d6")
#let skill-colour = (
  listening: rgb("#2a78d6"),
  reading: rgb("#eb6834"),
  writing: rgb("#1baf7a"),
  speaking: rgb("#eda100"),
)
#let modules = ("listening", "reading", "writing", "speaking")
#let module-name = (listening: "Listening", reading: "Reading", writing: "Writing", speaking: "Speaking")
#let track-name = (academic: "Academic", general: "General Training", shared: "Shared")
#let day = data.generated.slice(0, 10)

#set document(title: "IELTS Logbook · Library catalogue", author: "IELTS Logbook")
#set text(font: ("Segoe UI", "Arial"), size: 9.2pt, fill: c-ink, lang: "en", region: "gb")
#set par(leading: 0.6em, spacing: 0.9em)
#set page(
  paper: "a4",
  margin: (x: 16mm, top: 21mm, bottom: 18mm),
  header: context {
    if counter(page).get().first() > 1 {
      set text(size: 7.8pt, fill: c-muted)
      grid(columns: (1fr, auto), [*IELTS Logbook* · Library catalogue], [Generated #day])
      v(-4pt)
      line(length: 100%, stroke: 0.5pt + c-rule)
    }
  },
  footer: context {
    set text(size: 7.8pt, fill: c-muted)
    grid(columns: (1fr, auto),
      [Metadata only: no text from the books. Rebuild with `python tools/library_status.py --pdf`.],
      [#counter(page).display() / #counter(page).final().first()])
  },
)
#show raw: set text(font: "DejaVu Sans Mono", size: 8pt)
#show raw.where(block: true): it => block(fill: c-page, stroke: 0.5pt + c-rule, radius: 4pt, inset: 9pt, width: 100%, it)
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  block(above: 0pt, below: 10pt, {
    text(size: 17pt, weight: "bold", fill: c-indigo, it.body)
    v(-6pt)
    line(length: 28mm, stroke: 2pt + c-red)
  })
}
#show heading.where(level: 2): it => block(above: 14pt, below: 7pt,
  text(size: 11.5pt, weight: "bold", fill: c-indigo, it.body))

// --- Small parts -------------------------------------------------------------------------------

#let chip(label, fg, bg) = box(fill: bg, inset: (x: 4pt, y: 1.6pt), radius: 3pt, baseline: 1.6pt,
  text(size: 7pt, weight: "bold", fill: fg, label))
#let state-chip(state) = if state == "ready" { chip("Ready", c-good, c-good-soft) } else if state == "note" {
  chip("Note", c-indigo-2, c-indigo-soft) } else { chip("Gaps", c-warn, c-warn-soft) }
#let skill-dot(module) = box(circle(radius: 2.6pt, fill: skill-colour.at(module)), baseline: -0.5pt)
#let small(body) = text(size: 7.6pt, fill: c-ink-2, body)

#let tile(label, value, note) = block(fill: c-page, stroke: 0.5pt + c-rule, radius: 5pt, inset: 9pt, width: 100%, {
  text(size: 7.5pt, weight: "bold", fill: c-muted, upper(label))
  v(2pt)
  text(size: 17pt, weight: "bold", fill: c-indigo, value)
  v(1pt)
  small(note)
})

#let table-style = (
  stroke: (x, y) => (bottom: 0.5pt + c-rule),
  inset: (x: 5pt, y: 4.5pt),
  align: (x, y) => left + horizon,
)
#let head(body) = text(size: 7.4pt, weight: "bold", fill: c-muted, upper(body))

// How a module of one book is doing: (ready, total) across its tests.
#let module-tally(book, module) = {
  let rows = book.tests.filter(test => module in test.modules)
  (ready: rows.filter(test => test.modules.at(module).state != "gaps").len(), total: rows.len())
}
#let tally-cell(book, module) = {
  let t = module-tally(book, module)
  if t.total == 0 { return text(fill: c-muted, "–") }
  let state = if t.ready == t.total { "ready" } else { "gaps" }
  [#state-chip(state) #h(2pt) #t.ready/#t.total]
}

// One line about a module of one test: its counts, then anything worth knowing.
#let module-detail(module, m) = {
  let facts = if module == "listening" {
    (str(m.questions) + " Qs", "key " + str(m.keyed) + "/" + str(m.questions), "audio " + str(m.recorded) + "/" + str(m.parts),
     if m.transcript { "transcript" } else { none })
  } else if module == "reading" {
    (str(m.questions) + " Qs", str(m.passages) + " passages", "key " + str(m.keyed) + "/" + str(m.questions))
  } else if module == "writing" {
    (str(m.tasks) + " tasks", if m.models > 0 { "model answers" } else { none })
  } else {
    (if m.parts > 0 { str(m.parts) + " parts" } else { "printed page" },)
  }
  [#state-chip(m.state) #h(2pt) #small(facts.filter(fact => fact != none).join(" · "))]
  if m.issues.len() > 0 {
    linebreak()
    text(size: 7.2pt, fill: if m.state == "gaps" { c-warn } else { c-muted }, m.issues.join("; "))
  }
}

// --- Cover ---------------------------------------------------------------------------------------

#block(width: 100%, fill: c-indigo, radius: 6pt, inset: (x: 16pt, y: 16pt), {
  set text(fill: white)
  text(size: 8pt, weight: "bold", tracking: 0.08em, fill: rgb("#cfc6ea"), "IELTS LOGBOOK")
  v(3pt)
  text(size: 24pt, weight: "bold", "Library catalogue")
  v(2pt)
  text(size: 10pt, fill: rgb("#e4dff5"),
    [Every Cambridge IELTS book, test and module in your practice library, what each one has, and what is still missing.])
  v(6pt)
  text(size: 8pt, fill: rgb("#cfc6ea"), [Generated #day from the library built #data.library.slice(0, 10).])
})
#v(10pt)

#grid(columns: (1fr,) * 3, gutter: 8pt,
  tile("Books", str(summary.books), "Cambridge IELTS 1–21 and one practice set"),
  tile("Tests", str(summary.tests), str(summary.academic) + " Academic · " + str(summary.general) + " General Training"),
  tile("Modules without gaps", str(summary.ready) + "/" + str(summary.modules), "Listening, Reading, Writing, Speaking"),
  tile("Listening audio", str(summary.recordedTests) + "/" + str(summary.listeningTests),
    "tests fully recorded · " + str(summary.listeningHours) + " hours"),
  tile("Page images", str(summary.pages), if summary.missingFiles == 0 { "all present" } else { str(summary.missingFiles) + " missing" }),
  tile("To gather", str(data.gather.filter(item => not item.optional).len()),
    "items, plus " + str(data.gather.filter(item => item.optional).len()) + " optional"),
)

#v(8pt)
== How to read it
#grid(columns: (auto, 1fr), column-gutter: 8pt, row-gutter: 6pt,
  state-chip("ready"), [Everything a full test has: 40 questions with a complete key; for Listening all four parts recorded and a transcript; for Writing, model answers.],
  state-chip("note"), [Complete, but printed differently from today's test, for example 41 questions or role-play Speaking cards in the early books.],
  state-chip("gaps"), [Something is missing from your copy. The *What to gather* list says exactly what.],
)

== Contents
#outline(title: none, depth: 1)

// --- What to gather -------------------------------------------------------------------------------

= What to gather

Find these in a better copy of each book and add them as described in *Adding material* at the end. Items are grouped by what to look for.

#let gather-table(items) = table(
  columns: (27%, 11%, 62%),
  ..table-style,
  table.header(head[What to find], head[Book], head[Where it's missing]),
  ..items.map(item => (
    text(weight: "bold", item.label),
    if item.book == "all" { [All] } else if item.book.match(regex("^\d+$")) != none { [Book #str(int(item.book))] } else { [Practice set #item.book] },
    {
      if item.detail != "" { small(item.detail) }
      if item.lines.len() > 0 {
        if item.detail != "" { linebreak() }
        small(item.lines.join(linebreak()))
      }
    },
  )).flatten(),
)

#gather-table(data.gather.filter(item => not item.optional))

== Optional
#gather-table(data.gather.filter(item => item.optional))

// --- Overview --------------------------------------------------------------------------------------

= Books at a glance

Each cell counts the tests whose module has no gaps. General Training tests share the Listening and Speaking tests of their book.

#table(
  columns: (24%, 12%, 16%, 16%, 16%, 16%),
  ..table-style,
  table.header(head[Book], head[Tests], ..modules.map(m => [#skill-dot(m) #head(module-name.at(m))])),
  ..data.books.map(book => {
    let academic = book.tests.filter(t => t.track == "academic").len()
    let general = book.tests.filter(t => t.track == "general").len()
    (
      text(weight: "bold", book.title),
      str(academic) + " A" + if general > 0 { " + " + str(general) + " GT" } else { "" },
      ..modules.map(m => tally-cell(book, m)),
    )
  }).flatten(),
)
#small[A = Academic tests, GT = General Training tests.]

// --- Book by book ---------------------------------------------------------------------------------

= Book by book

#for book in data.books {
  block(breakable: false, below: 12pt, {
    grid(columns: (1fr, auto), align: (left + bottom, right + bottom),
      text(size: 12pt, weight: "bold", fill: c-indigo, book.title),
      small(if book.tests.len() == 1 { "1 test" } else { str(book.tests.len()) + " tests" }))
    if book.note != "" { block(above: 5pt, below: 2pt, text(size: 7.8pt, style: "italic", fill: c-ink-2, book.note)) }
    table(
      columns: (16%, 21%, 21%, 21%, 21%),
      ..table-style,
      table.header(head[Test], ..modules.map(m => [#skill-dot(m) #head(module-name.at(m))])),
      ..book.tests.map(test => (
        {
          text(weight: "bold", test.title)
          if test.track == "general" { linebreak(); small("General Training") }
        },
        ..modules.map(m => if m in test.modules { module-detail(m, test.modules.at(m)) } else { text(fill: c-muted, "–") }),
      )).flatten(),
    )
  })
}

// --- Conventions ----------------------------------------------------------------------------------

= Conventions

These names and places keep every book, test and recording findable by the tools. Use them for anything you add.

== Folders

```text
data/
  catalog.json                  every book and test, its page ranges and website pages (in Git)
  sources/                      what the library is built from (private)
    audio/IELTS NN/             new recordings for book NN, as Test N/Part N.mp3 (empty once organised)
    website/NN/                 test pages saved from the website (questions and keys)
    book-pages/NN/              page renders of the books, with their text in NN.text.json
    answer-keys/NN.json         keys typed from the key pages, for tests the website lacks
    answer-corrections.json     your fixes to any answer key
    books/IELTS NN.pdf          book PDFs, only to import a book again (optional)
  library/                      what the app reads (generated, private)
  progress/                     your attempts and recordings (private)
docs/catalogue/                 this catalogue and its data (in Git)
```

== Names

#table(
  columns: (24%, 34%, 42%),
  ..table-style,
  table.header(head[Thing], head[Name], head[Example]),
  [Book], [Two-digit number], [`03`, `16`],
  [Academic test], [`test-N`, as numbered in the book], [`test-1` … `test-4`; Book 12 uses `test-5` … `test-8`],
  [General Training test], [`general-a`, `general-b`; `general-1` … `general-4`], [Books 2–10; Book 1 has one, `general`; Books 11–21 from the website],
  [Website page], [`<skill>-N.html`], [`data/sources/website/14/academic-reading-2.html`],
  [Book PDF], [`IELTS NN.pdf`], [`data/sources/books/IELTS 06.pdf`],
  [Recording, one file per part], [`Test N/Part N.mp3`], [`data/sources/audio/IELTS 14/Test 2/Part 3.mp3`],
  [Recording, other layouts], [CD tracks, `Test1-s2`, `1.2`, one take per test], [cut into `Test N/Part N.mp3` by `tools/organize_audio.py`],
  [Library audio], [mono Opus, 32 kbps, WebM], [`data/library/audio/14/test-2/part-3.webm`],
  [Page images], [WebP, 1800 px tall, cropped to the content], [`data/library/pages/14/52.webp`],
)

== Adding material

+ *A recording.* Put the files in `data/sources/audio/IELTS NN/` in any layout, then run `python tools/organize_audio.py` and `python tools/build_library.py --skip-images`. One-take recordings are cut into parts at the section changes.
+ *A missing key or a correction.* Add it to `data/sources/answer-corrections.json` under its book, test and skill, then run `python tools/build_library.py --skip-images`.
+ *A new book or a better copy.* Put the PDF in `data/sources/books/` as `IELTS NN.pdf`, add or update its entry in `data/catalog.json` (page ranges and page count), then run `python tools/import-cambridge.py`, `python tools/answer_keys.py NN` and `python tools/build_library.py`.
+ *Check the result.* Run `python tools/library_status.py --pdf` to refresh this catalogue.

== What goes in Git

The repository holds the app, the tools, the catalog of page ranges and this catalogue: metadata and code only. The books, recordings, answer keys and the generated library are Cambridge's copyrighted content and stay on your computer, so the public repository and any GitHub Pages site never contain them. Keep a private backup of `data/sources/`, `data/library/audio/` (the only copy of the recordings) and `data/progress/`.
