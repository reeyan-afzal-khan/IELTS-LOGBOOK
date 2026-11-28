# Cambridge IELTS import workspace

Everything here feeds `tools/build_library.py`, which writes the practice library the app reads (`data/library/`). The books and recordings themselves live in `Cambridge IELTS/` at the project root.

| Path | Contents |
| --- | --- |
| `catalog/*.json` | Which PDF pages hold each test, answer key, transcript and model answers. Each `file` is a path inside `Cambridge IELTS/Books/`. |
| `library.sqlite` | Page images and page text imported by `tools/import-cambridge.py`. |
| `answer-keys/<book>.json` | Keys extracted by `tools/answer_keys.py` (generated). |
| `answer-keys/transcribed.txt` | Keys checked by eye against the page images. They override extracted keys. |
| `answer-keys/corrections.json` | Smaller hand fixes, applied last. |
| `.build/` | Caches for rendering and OCR. Safe to delete; it's rebuilt when needed. |

Only `catalog/`, `schema.sql` and this file are in Git. The answer keys, `library.sqlite` and `.build/` hold content copied from the books, so they stay on this computer. Back up `answer-keys/transcribed.txt` and `answer-keys/corrections.json` privately: they're hand-checked and can't be regenerated.

The project README explains how to rebuild each step.
