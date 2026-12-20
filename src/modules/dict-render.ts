// ============ Popup definition renderer ============
// Builds DOM nodes only (no HTML string parsing): POS badge, definition,
// light blue example list with the word in bold. Classes are in addon/content/zopick2anki.css.
//
// Same structure and class names as the original Pick2anki, with two changes:
//   1) every function takes the target document explicitly (the reader iframe),
//      never the global document
//   2) Obsidian's createDiv/createSpan/createEl are replaced by zdom.ts
import type { DictDefinition, DictLookupBundle, DictResult } from "./dict-types";
import { posPretty } from "./dict-utils";
import { div, el, span } from "./zdom";

/** Append text to parent, bolding the word and its common inflections (case-insensitive) */
function fillHighlighted(doc: Document, parent: HTMLElement, text: string, word: string): void {
  if (!word) {
    parent.appendChild(doc.createTextNode(text));
    return;
  }
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b(${esc})(?:s|es|ed|ing|d)?\\b`, "gi");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
    parent.appendChild(el(doc, "b", { text: m[0] }));
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
}

function addSentenceList(doc: Document, wrap: HTMLElement, sentences: Array<{ en?: string }>, word: string): void {
  const ul = el(doc, "ul", { cls: "p2a-sents" });
  for (const s of sentences) {
    const li = el(doc, "li", { cls: "p2a-sent" });
    if (s.en) {
      const en = span(doc, "p2a-eng-sent");
      fillHighlighted(doc, en, s.en, word);
      li.appendChild(en);
    }
    ul.appendChild(li);
  }
  wrap.appendChild(ul);
}

function renderDefinition(doc: Document, container: HTMLElement, def: DictDefinition, word: string): void {
  const row = div(doc, "p2a-def");
  if (def.pos) row.appendChild(span(doc, "p2a-pos", posPretty(def.pos).toLowerCase()));
  const tran = span(doc, "p2a-tran");
  if (def.meaning) {
    const eng = span(doc, "p2a-eng-tran");
    fillHighlighted(doc, eng, def.meaning, word);
    tran.appendChild(eng);
  }
  row.appendChild(tran);
  // example directly under its definition
  if (def.example) addSentenceList(doc, row, [{ en: def.example }], word);
  container.appendChild(row);
}

/** Render a lookup into the popup (only the first maxSources usable sources) */
export function renderBundleInto(doc: Document, container: HTMLElement, bundle: DictLookupBundle, maxSources = 2): void {
  const okSources = bundle.sources.filter((s) => s.ok && !!s.result);
  const shown = okSources.slice(0, Math.max(1, maxSources));
  if (shown.length === 0) {
    container.appendChild(span(doc, undefined, "No dictionary results"));
    return;
  }
  for (const src of shown) {
    const r = src.result as DictResult;
    const section = div(doc, "p2a-dict-src");

    const head = div(doc, "p2a-dict-head");
    head.appendChild(span(doc, "p2a-src-badge", src.name));
    if (src.url) head.appendChild(span(doc, "p2a-src-url", src.url));
    section.appendChild(head);
    if (r.phonetic) section.appendChild(div(doc, "p2a-phon", `Pronunciation ${r.phonetic}`));

    // definitions (examples follow their definition)
    for (const def of r.definitions) renderDefinition(doc, section, def, r.word);

    // examples not covered by a definition
    const used = new Set<string>();
    r.definitions.forEach((d) => { if (d.example) used.add(d.example.trim().toLowerCase()); });
    const rest = (r.examples || []).filter((ex) => !ex.en || !used.has(ex.en.trim().toLowerCase()));
    if (rest.length) {
      const label = div(doc, "p2a-more", "More examples");
      section.appendChild(label);
      addSentenceList(doc, section, rest, r.word);
    }
    // extra information (forms, collocations)
    for (const extra of (r.extras || []).slice(0, 3)) section.appendChild(div(doc, "p2a-extra", extra));
    container.appendChild(section);
  }
  const hidden = okSources.length - shown.length;
  if (hidden > 0) {
    const names = okSources.slice(shown.length).map((s) => s.name);
    container.appendChild(div(doc, "p2a-more", `…(also found in ${names.join(", ")}, not expanded)`));
  }
}
