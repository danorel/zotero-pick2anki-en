// HTML for the "Wordwise" note type. Only its class names are emitted; styling lives in the
// user's note type. Dictionary text comes from third-party pages, so every piece is escaped.
import { escHtml } from "./dict-html";
import type { DictLookupBundle } from "./dict-types";
import { posPretty } from "./dict-utils";
import { findAllTerms } from "./sentence";

const MAX_DEFINITIONS = 3;
const MAX_EXAMPLES = 3;

export interface WordwiseInput {
  word: string;
  contextSentence?: string;
  note?: { name: string; uri?: string };
  cite?: string;
}

/** `class="…"` element around already-safe HTML; empty content gives no element */
function block(tag: string, cls: string, html: string): string {
  return html ? `<${tag} class="${cls}">${html}</${tag}>` : "";
}

/** Escape text and wrap the selected word (and its inflections) in <mark> */
export function markWord(text: string, word: string): string {
  const w = word.trim();
  if (!w) return escHtml(text);
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let hits = Array.from(text.matchAll(new RegExp(`\\b${esc}(?:s|es|ed|ing|d)?\\b`, "gi")),
    (m) => ({ index: m.index, length: m[0].length }));
  // no whole-word hit: a word split across PDF spans, or part of a longer word
  if (hits.length === 0) hits = findAllTerms(text, w);
  let out = "";
  let last = 0;
  for (const h of hits) {
    out += escHtml(text.slice(last, h.index)) + "<mark>" + escHtml(text.slice(h.index, h.index + h.length)) + "</mark>";
    last = h.index + h.length;
  }
  return out + escHtml(text.slice(last));
}

/** The context sentence, or "" when only the word itself is known */
function sentenceOf(input: WordwiseInput): string {
  const s = (input.contextSentence || "").trim();
  return s.toLowerCase() === input.word.trim().toLowerCase() ? "" : s;
}

/** zotero://select link for an item URI (Zotero.URI gives http://zotero.org/…); "" if unknown */
export function toSelectUri(uri: string): string {
  if (uri.startsWith("zotero://")) return uri;
  const m = /^https?:\/\/zotero\.org\/(?:users\/(?:local\/)?[^/]+|(groups\/\d+))\/items\/([A-Z0-9]+)$/i.exec(uri);
  return m ? `zotero://select/${m[1] || "library"}/items/${m[2]}` : "";
}

export function wordwiseFront(input: WordwiseInput): string {
  const word = input.word.trim();
  const sentence = sentenceOf(input);
  const body = sentence
    ? block("div", "context-container", block("div", "context-text", markWord(sentence, word)))
    : block("div", "word-only", block("div", "target-word", escHtml(word)));
  return block("div", "wordwise-auto", block("div", "card-front", body));
}

export function wordwiseBack(input: WordwiseInput, bundle: DictLookupBundle | null, audioRef = ""): string {
  const word = input.word.trim();
  const result = bundle?.sources.find((s) => s.ok && s.result && s.result.definitions.length > 0)?.result;
  const defs = (result?.definitions ?? []).slice(0, MAX_DEFINITIONS);
  const pos = (p?: string): string => block("span", "lookup-part-of-speech", escHtml(posPretty(p)));

  const audio = block("span", "audio-button-container", block("span", "audio-button-anki", escHtml(audioRef)));
  const phonetic = block("span", "lookup-pronunciation-text", escHtml(result?.phonetic || ""));
  const acronym = /[A-Z]/.test(word) && word === word.toUpperCase() && word.length > 1;
  const header = block("div", "lookup-header",
    block("span", acronym ? "lookup-word is-acronym" : "lookup-word", escHtml(word))
    + block("div", "lookup-pronunciation", phonetic + audio)
    + block("div", "lookup-meta", pos(defs[0]?.pos)));

  const definitions = defs.map((d) => {
    const meaning = escHtml(d.meaning.trim());
    const label = pos(d.pos);
    return block("div", "lookup-definition", meaning && label ? `${label} ${meaning}` : meaning);
  }).join("");

  const sentence = sentenceOf(input);
  const cite = escHtml(input.cite || input.note?.name || "");
  const link = toSelectUri(input.note?.uri || "");
  const note = block("div", "lookup-note", cite && link ? `<a href="${escHtml(link)}">${cite}</a>` : cite);
  const contextBody = block("div", "lookup-context-text", sentence ? markWord(sentence, word) : "") + note;
  const context = block("div", "lookup-context",
    contextBody ? block("div", "lookup-context-label", "Context") + contextBody : "");

  const examples = [...(result?.definitions ?? []).map((d) => d.example), ...(result?.examples ?? []).map((e) => e.en)]
    .map((e) => (e || "").trim())
    .filter(Boolean);
  const items = [...new Set(examples)].slice(0, MAX_EXAMPLES).map((e) => `<li>${markWord(e, word)}</li>`).join("");
  const list = block("ul", "lookup-examples-list", items);
  const exampleBlock = block("div", "lookup-examples",
    list ? block("div", "lookup-examples-label", "Examples") + list : "");

  return block("div", "wordwise-auto", block("div", "lookup-card",
    block("div", "lookup-card-inner", header + definitions + context + exampleBlock)));
}

/** First-field value in the form Wordwise itself uses, e.g. "strip_en_english" */
export function wordwiseKey(word: string): string {
  return escHtml(`${word.trim().toLowerCase()}_en_english`);
}
