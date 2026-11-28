PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

CREATE TABLE books (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_filename TEXT NOT NULL UNIQUE,
    page_count INTEGER NOT NULL CHECK (page_count > 0),
    note TEXT,
    ordinal INTEGER NOT NULL UNIQUE CHECK (ordinal >= 0)
) STRICT;

CREATE TABLE tests (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    track TEXT NOT NULL CHECK (track IN ('academic', 'general', 'shared')),
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    PRIMARY KEY (book_id, id),
    UNIQUE (book_id, ordinal)
) STRICT;

CREATE TABLE sections (
    id INTEGER PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    test_id TEXT,
    skill TEXT CHECK (skill IN ('listening', 'reading', 'writing', 'speaking')),
    kind TEXT NOT NULL CHECK (kind IN ('pages', 'answers', 'transcript', 'examples', 'resource')),
    title TEXT NOT NULL,
    resource_kind TEXT,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    question_count INTEGER CHECK (question_count > 0),
    note TEXT,
    FOREIGN KEY (book_id, test_id) REFERENCES tests(book_id, id) ON DELETE CASCADE,
    CHECK ((kind = 'resource' AND test_id IS NULL AND skill IS NULL AND resource_kind IS NOT NULL) OR
           (kind <> 'resource' AND test_id IS NOT NULL AND skill IS NOT NULL AND resource_kind IS NULL)),
    CHECK (kind = 'pages' OR question_count IS NULL)
) STRICT;
CREATE UNIQUE INDEX section_per_test_skill ON sections(book_id, test_id, skill, kind) WHERE test_id IS NOT NULL;
CREATE UNIQUE INDEX resource_order ON sections(book_id, ordinal) WHERE kind = 'resource';

CREATE TABLE pages (
    id INTEGER PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number > 0),
    variant TEXT NOT NULL CHECK (variant IN ('full', 'prompt')),
    body TEXT,
    text_source TEXT NOT NULL CHECK (text_source IN ('embedded', 'ocr', 'visual')),
    image BLOB NOT NULL,
    CHECK ((text_source = 'visual') = (body IS NULL)),
    UNIQUE (book_id, page_number, variant)
) STRICT;

CREATE TABLE section_pages (
    section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    page_id INTEGER NOT NULL REFERENCES pages(id),
    PRIMARY KEY (section_id, position),
    UNIQUE (section_id, page_id)
) STRICT;
CREATE INDEX sections_by_page ON section_pages(page_id);
