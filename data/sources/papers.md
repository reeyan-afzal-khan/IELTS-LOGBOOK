# Listening and Reading papers

Each test has one text file for each skill, such as [listening/13/test-1.md](listening/13/test-1.md) and [reading/13/test-1.md](reading/13/test-1.md). It holds the whole paper with the answers at the end. Pictures are beside it. Edit the file, then run these from the project root:

```
python tools/papers.py 13          (checks Book 13; without a number, every book)
python tools/build_library.py      (builds the library the app reads)
```

## Text

| Line | Meaning |
| --- | --- |
| `# Part 1`, `# Passage 1: Title` | A Listening part or a Reading passage. Leave the title out when the book prints none. |
| `## Questions 14-17` | A group of questions |
| `### Heading`, `-> centred text <-` | A heading, or a line in the centre |
| `• item`, then `– item` under it | A list |
| `\| A \| B \|` | A table row. Use `<br>` for a new line in a cell. |
| `![Map of the park](test-1-map.webp)` | A picture. Describe it in the brackets. |

Leave a blank line between paragraphs. `**word**` is bold.

## Questions

Two settings go under each `## Questions` line:

- `Type:` is one of the question types in [tools/papers.py](../../tools/papers.py), such as `Note completion` or `Matching headings`.
- `Choose:` lists the choices: `A-H`, `i-x`, `TWO of A-E` or the words in a printed box. Leave it out for typed answers and for TRUE / FALSE / NOT GIVEN.

The word limit comes from the instructions, so keep it bold: `**NO MORE THAN TWO WORDS**`.

Then mark each answer place:

| Mark | Meaning |
| --- | --- |
| `[Q7]` | A gap: the answer box goes here. Write it twice if the question has two gaps for one mark. |
| `[Q14 answer]` | The answer goes here, after a statement with no gap |
| `[Q11 A] a boat trip` | Option A of question 11 |
| `[Q21-22 A] lower prices` | Option A of a question that asks for two answers |

## Answers

```
# Answers

1. (the) library
2. 28 June / 28.6
3. 10 am + 4 pm
21-22 in any order:
21. B
22. E
```

| Sign | Meaning |
| --- | --- |
| ` / ` | Either answer is right |
| `(the)` | Optional. `(old/new)` means either word, or neither. |
| ` + ` | All the answers are needed for the mark |
| `21-22 in any order:` | The answers below it can be given in either order |

The app ignores capitals and punctuation. It also accepts American spelling and the usual ways of writing numbers, times, dates and money, so the list doesn't need them.

An optional `# Explanations` section after the answer key takes one numbered explanation per line, such as `1. Paragraph B gives the date of the first trial.` These appear under **Why?** in review and answer keys. See [Originals Test 1](reading/originals/test-1.md).
