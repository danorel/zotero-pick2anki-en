// Offline unit tests for sentence extraction (jsdom has no layout, so element boxes are stubbed).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { extractPageSentence } from "../src/modules/page-text";
import { findAllTerms } from "../src/modules/sentence";

interface Run { text: string; top?: number; height?: number; left?: number }

function box(el: Element, top: number, height: number, left: number, width: number): void {
  el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left, right: left + width, width }) as DOMRect;
}

function page(runs: Array<Run | string>) {
  const dom = new JSDOM(`<div data-page-number="1"><div class="textLayer"></div></div>`);
  const doc = dom.window.document;
  const layer = doc.querySelector(".textLayer") as Element;
  const spans = runs.map((r) => {
    const run = typeof r === "string" ? { text: r } : r;
    const span = doc.createElement("span");
    span.textContent = run.text;
    if (run.top !== undefined) box(span, run.top, run.height ?? 10, run.left ?? 0, 100);
    layer.appendChild(span);
    return span;
  });
  return { dom, doc, spans };
}

function select(doc: Document, span: Element, word: string): void {
  const node = span.firstChild as Text;
  const range = doc.createRange();
  range.setStart(node, node.data.indexOf(word));
  range.setEnd(node, node.data.indexOf(word) + word.length);
  doc.getSelection()?.removeAllRanges();
  doc.getSelection()?.addRange(range);
}

const REPEATED = ["Language models are popular.", "We study how a language is learned.", "The end."];
const run = (doc: Document, word: string, position: object = { pageIndex: 0 }, maxLen = 220) =>
  extractPageSentence(doc, word, position, maxLen)?.sentence;

describe("repeated word", () => {
  it("uses the live selection to pick the second occurrence", () => {
    const { doc, spans } = page(REPEATED);
    select(doc, spans[1], "language");
    assert.equal(run(doc, "language"), "We study how a language is learned.");
  });

  it("without a selection, uses the event rects", () => {
    const { dom, doc } = page([
      { text: REPEATED[0], top: 100 }, { text: REPEATED[1], top: 112 }, { text: REPEATED[2], top: 124 },
    ]);
    box(doc.querySelector("[data-page-number]") as Element, 0, 800, 0, 600);
    // PDF units have their origin bottom-left: y=683 is 117px from the top of an 800px page
    (dom.window as any).PDFViewerApplication = {
      pdfViewer: { _pages: [{ viewport: { transform: [1, 0, 0, -1, 0, 800] } }] },
    };
    assert.equal(run(doc, "language", { pageIndex: 0, rects: [[40, 678, 60, 688]] }), "We study how a language is learned.");
  });

  it("without a selection or layout, falls back to the first occurrence", () => {
    const { doc } = page(REPEATED);
    assert.equal(run(doc, "language", { pageIndex: 0, rects: [[1, 2, 3, 4]] }), "Language models are popular.");
  });

  it("ignores a selection of a different word", () => {
    const { doc, spans } = page(REPEATED);
    select(doc, spans[2], "end");
    assert.equal(run(doc, "language"), "Language models are popular.");
  });
});

describe("blocks without punctuation", () => {
  const titlePage = (): Array<Run> => [
    { text: "Few-Shot Language Learners", top: 40, height: 20 },
    { text: "Jane Doe and John Roe", top: 70 },
    { text: "Abstract", top: 100 },
    { text: "Recent work trains a large", top: 130 },
    { text: "language model on text.", top: 142 },
  ];

  it("does not prepend the title block to the abstract sentence", () => {
    const { doc, spans } = page(titlePage());
    select(doc, spans[4], "language");
    assert.equal(run(doc, "language"), "Recent work trains a large language model on text.");
  });

  it("stops at the block gap for a word in the title", () => {
    const { doc, spans } = page(titlePage());
    select(doc, spans[0], "Language");
    assert.equal(run(doc, "Language"), "Few-Shot Language Learners");
  });

  it("centres the crop on the selected hit when there is no gap to stop at", () => {
    const { doc, spans } = page([`cat ${"a ".repeat(200)}`, "the second cat sits here", "b ".repeat(200)]);
    select(doc, spans[1], "cat");
    const sentence = run(doc, "cat", { pageIndex: 0 }, 60) as string;
    assert.match(sentence, /second cat sits/);
    assert.ok(sentence.length <= 62, sentence);
  });
});

describe("split spans", () => {
  it("finds a word split across spans", () => {
    const { doc } = page(["The enzyme cata", "lyses the reaction.", "Done."]);
    assert.equal(run(doc, "catalyses"), "The enzyme cata lyses the reaction.");
  });

  it("handles a selection starting in the first half", () => {
    const { doc, spans } = page(["A catalyses B. The enzyme cata", "lyses the reaction."]);
    const range = doc.createRange();
    range.setStart(spans[0].firstChild as Text, spans[0].textContent!.lastIndexOf("cata"));
    range.setEnd(spans[1].firstChild as Text, "lyses".length);
    doc.getSelection()?.addRange(range);
    assert.equal(run(doc, "catalyses"), "The enzyme cata lyses the reaction.");
  });

  it("reads runs inside marked-content wrappers", () => {
    const { doc, spans } = page(["A word here.", "Another word there."]);
    const wrapper = doc.createElement("span");
    wrapper.className = "markedContent";
    spans[0].parentElement!.appendChild(wrapper);
    wrapper.append(...spans);
    select(doc, spans[1], "word");
    assert.equal(run(doc, "word"), "Another word there.");
  });
});

describe("findAllTerms", () => {
  it("prefers whole words over substrings", () => {
    assert.deepEqual(findAllTerms("category cat", "cat"), [{ index: 9, length: 3 }]);
  });

  it("keeps partial matches when there is no whole word", () => {
    assert.equal(findAllTerms("category", "cat").length, 1);
  });
});
