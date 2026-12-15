// A test's reference pages from the book: transcripts, answer keys and Writing model answers.
import { h, icon } from "../util.js";
import { loadIndex, loadTest } from "../api.js";
import { pageStack } from "../exam/pages.js";

const KINDS = {
  "listening-transcript": ["Listening transcript", test => test.listening?.transcript?.pages],
  "listening-answers": ["Listening answer key", test => test.listening?.answerPages],
  "reading-answers": ["Reading answer key", test => test.reading?.answerPages],
  "writing-samples": ["Writing model answers", test => test.writing?.samplePages],
};

export async function renderPages(bookId, testId, kind) {
  const [index, test] = await Promise.all([loadIndex(), loadTest(bookId, testId)]);
  const book = index.books.find(item => item.id === bookId);
  const [title, pick] = KINDS[kind] ?? ["Pages", () => []];
  const pages = pick(test) ?? [];
  return h("div", {},
    h("nav", { class: "crumbs" }, h("a", { href: `#/test/${bookId}/${testId}` }, icon("arrow-left"), `${book?.title ?? ""} ${test.title}`)),
    h("div", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: `${book?.title ?? ""} · ${test.title}` }), h("h1", { text: title }))),
    pages.length ? h("div", { class: "card" }, pageStack(pages, { label: title })) : h("div", { class: "card" }, h("p", { class: "empty-note", text: "This copy doesn't include these pages." })));
}
