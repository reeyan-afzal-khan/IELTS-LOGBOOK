# Cambridge IELTS sources

Your own copies of the books and recordings. They're Cambridge's copyrighted content, so Git ignores everything here except this file. Keep your own private backup.

| Folder | Contents |
| --- | --- |
| `Books/` | One PDF per book, `IELTS 01.pdf` to `IELTS 21.pdf`, plus `Writing samples/`. `tools/import-cambridge.py` and `tools/answer_keys.py` read every PDF here, so each one needs an entry in `data/cambridge/catalog/`. Only needed when you re-import a book. |
| `Audio/IELTS NN/` | Listening recordings for each book. `tools/organize_audio.py` reads them and never changes them. |

The recordings in `Audio/` are the organised masters: one 80 kbps mono MP3 per part, already split and loudness-normalised, in `Test N/Part N.mp3`. The library uses smaller Opus copies made from them.

## Adding recordings

Put each book's recordings in a folder named `IELTS <number>`, such as `Audio/IELTS 14`, in whatever layout they came in. Then run:

```sh
python tools/organize_audio.py
python tools/build_library.py --skip-images
```

The organiser recognises names such as `Test 1 Part 2`, `Test1-s2`, `IELTS18_test1_audio2`, `1.2`, test folders with numbered tracks, and CD1/CD2 track lists. Four long files are treated as one take per test and split at the section changes. Short clips under a minute are skipped.

It writes one file per part to `data/library/audio/<book>/<test>/part-<n>.webm` and lists what came from where in `data/library/audio/manifest.json`.
