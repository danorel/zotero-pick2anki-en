// HTML for the "Wordwise" note type. Only its class names are emitted; styling lives in the
// user's note type. Dictionary text comes from third-party pages, so every piece is escaped.
import { escHtml } from "./dict-html";
import type { DictLookupBundle } from "./dict-types";
import { toSelectUri } from "./item-context";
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

const MASK = "_____";

const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One word with its regular inflections: strips, stripped, making, tries */
function inflections(token: string): string {
  const forms = [`${escRe(token)}(?:s|es|ed|ing|d)?`];
  const stem = token.slice(0, -1);
  if (/[^aeiou][aeiou][bdglmnprt]$/i.test(token)) forms.push(`${escRe(token + token.slice(-1))}(?:ed|ing)`);
  if (/e$/i.test(token)) forms.push(`${escRe(stem)}ing`);
  if (/[^aeiou]y$/i.test(token)) forms.push(`${escRe(stem)}(?:ies|ied)`);
  return `(?:${forms.join("|")})`;
}

/** Hide every given term (word or phrase) and its inflections. A phrase that does not occur
 *  in one piece ("gave it up") has each of its words hidden instead. */
export function maskWord(text: string, terms: string[]): { text: string; masked: boolean } {
  let out = text;
  const hide = (pattern: string): boolean => {
    const before = out;
    out = out.replace(new RegExp(`\\b${pattern}\\b`, "gi"), MASK);
    return out !== before;
  };
  for (const term of terms) {
    const tokens = term.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    if (!hide(tokens.map(inflections).join("[\\s-]+")) && tokens.length > 1) {
      for (const t of tokens) hide(inflections(t));
    }
  }
  // words split across PDF spans, which have no word boundary to match
  for (const term of terms) {
    if (out !== text || !term.trim()) break;
    // findAllTerms also returns parts of longer words ("strip" in "stripe"): keep split ones only
    for (const h of findAllTerms(out, term).reverse()) {
      if (!/\s/.test(out.slice(h.index, h.index + h.length))) continue;
      out = out.slice(0, h.index) + MASK + out.slice(h.index + h.length);
    }
  }
  return { text: out, masked: out !== text };
}

/** The first dictionary result that has definitions */
function mainResult(bundle: DictLookupBundle | null) {
  return bundle?.sources.find((s) => s.ok && s.result && s.result.definitions.length > 0)?.result;
}

/** Front of the reverse card: one sense and the sentence, with the word hidden. "" without a
 *  definition, so that Anki generates no reverse card. */
export function wordwiseReverseFront(input: WordwiseInput, bundle: DictLookupBundle | null): string {
  const result = mainResult(bundle);
  const def = result?.definitions[0];
  if (!result || !def) return "";
  // the headword too: the selection may be an inflected form of it
  const terms = [input.word, result.word];
  const meaning = maskWord(def.meaning.replace(/(?:\s*:)+\s*$/, "").trim(), terms).text;
  if (!meaning) return "";
  // nothing hidden means an unrecognised form (ran, gave) may be showing: leave the sentence out
  const sentence = maskWord(sentenceOf(input), terms);
  const context = sentence.masked
    ? block("div", "lookup-context",
      block("div", "lookup-context-label", "Context") + block("div", "lookup-context-text", escHtml(sentence.text)))
    : "";
  const label = '<div class="reverse-label-wrapper"><div class="reverse-label wordwise-language-indicator">Reverse'
    + '<span class="wordwise-language-tooltip">Reverse Card</span></div></div><div class="reverse-spacer"></div>';
  return block("div", "wordwise-auto", block("div", "lookup-card", label + block("div", "lookup-card-inner",
    block("div", "lookup-meta", block("span", "lookup-part-of-speech", escHtml(posPretty(def.pos))))
    + block("div", "lookup-definition", escHtml(meaning))
    + context)));
}

/** The context sentence, or "" when only the word itself is known */
function sentenceOf(input: WordwiseInput): string {
  const s = (input.contextSentence || "").trim();
  return s.toLowerCase() === input.word.trim().toLowerCase() ? "" : s;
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
  const result = mainResult(bundle);
  const defs = (result?.definitions ?? []).slice(0, MAX_DEFINITIONS);
  const pos = (p?: string): string => block("span", "lookup-part-of-speech", escHtml(posPretty(p)));

  const headerPos = defs[0]?.pos;
  const audio = block("span", "audio-button-container", block("span", "audio-button-anki", escHtml(audioRef)));
  const phonetic = block("span", "lookup-pronunciation-text", escHtml(result?.phonetic || ""));
  const acronym = /[A-Z]/.test(word) && word === word.toUpperCase() && word.length > 1;
  const header = block("div", "lookup-header",
    block("span", acronym ? "lookup-word is-acronym" : "lookup-word", escHtml(word))
    + block("div", "lookup-pronunciation", phonetic + audio)
    + block("div", "lookup-meta", pos(headerPos)));

  const definitions = defs.map((d) => {
    // dictionaries end a definition with ":" when examples follow
    const meaning = escHtml(d.meaning.replace(/(?:\s*:)+\s*$/, "").trim());
    // the header already names the first part of speech
    const label = posPretty(d.pos) === posPretty(headerPos) ? "" : pos(d.pos);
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
