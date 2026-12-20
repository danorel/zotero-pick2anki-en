// ============ Sentence extraction ============
// Ported from extractSentenceAround in the Obsidian plugin. Used to cut the sentence
// containing the selected word out of the PDF text for the Anki context field.
//
// Sentences end at line breaks, or at . ! ? followed by whitespace and a capital or quote.
// sentenceAround picks the sentence at a given hit position, and findTerm tolerates whitespace
// because pdf.js may split a word across spans ("cata lyses").

/** Sentence end: punctuation + whitespace + capital, digit, quote or bracket (abbreviations are not special-cased) */
const EN_BOUNDARY = /[.!?]\s+(?=["“'([]?[A-Z0-9])/g;

function escRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Split into sentences, keeping each sentence's start and end offsets */
export function splitSentenceRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  if (!text) return ranges;
  const cutPoints: number[] = [0];
  // Line breaks always end a sentence
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n" || text[i] === "\r") cutPoints.push(i + 1);
  }
  // cut at punctuation + whitespace + capital/quote
  EN_BOUNDARY.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EN_BOUNDARY.exec(text)) !== null) {
    cutPoints.push(m.index + 1);
    if (EN_BOUNDARY.lastIndex === m.index) EN_BOUNDARY.lastIndex++; // guard against zero-length matches
  }
  cutPoints.sort((a, b) => a - b);
  cutPoints.push(text.length);
  for (let i = 0; i < cutPoints.length - 1; i++) {
    let start = cutPoints[i];
    let end = cutPoints[i + 1];
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) ranges.push({ start, end });
  }
  return ranges;
}

/**
 * Locate a term in text.
 * Exact case-insensitive search first, then allow whitespace between characters
 * (happens when pdf.js splits a word across spans).
 */
export function findTerm(text: string, term: string): { index: number; length: number } | null {
  const t = term.trim();
  if (!text || !t) return null;
  const exact = text.toLowerCase().indexOf(t.toLowerCase());
  if (exact !== -1) return { index: exact, length: t.length };
  try {
    const pattern = t.split("").map(escRe).join("\\s*");
    const m = new RegExp(pattern, "i").exec(text);
    if (m) return { index: m.index, length: m[0].length };
  } catch { /* invalid pattern: treat as not found */ }
  return null;
}

/**
 * Every occurrence of a term, tolerating whitespace inside it (split spans).
 * Whole-word matches win; partial-word matches are returned only if there is no whole one.
 */
export function findAllTerms(text: string, term: string): Array<{ index: number; length: number }> {
  const t = term.replace(/\s+/g, "");
  if (!text || !t) return [];
  const re = new RegExp(t.split("").map(escRe).join("\\s*"), "gi");
  const all = Array.from(text.matchAll(re), (m) => ({ index: m.index, length: m[0].length }));
  const isLetter = (ch: string | undefined): boolean => !!ch && /\p{L}/u.test(ch);
  const whole = all.filter((h) => !isLetter(text[h.index - 1]) && !isLetter(text[h.index + h.length]));
  return whole.length > 0 ? whole : all;
}

/** The sentence containing [index, index+length), cropped around the hit with ellipses if long */
export function sentenceAround(text: string, index: number, length: number, maxLen = 220): string {
  if (!text) return "";
  const ranges = splitSentenceRanges(text);
  let hit = ranges.find((r) => index >= r.start && index + length <= r.end);
  if (!hit) hit = ranges.find((r) => index < r.end && index + length > r.start);
  let out = hit ? text.slice(hit.start, hit.end) : text.slice(index, index + Math.max(length, 120));
  out = out.replace(/\s+/g, " ").trim();
  if (out.length > maxLen) {
    // position of this hit (not the first occurrence of the word) inside the normalised sentence
    const rel = hit ? text.slice(hit.start, index).replace(/\s+/g, " ").length : 0;
    const start = Math.max(0, rel - Math.floor(Math.max(0, maxLen - length) / 2));
    out = (start > 0 ? "…" : "") + out.slice(start, start + maxLen) + (start + maxLen < out.length ? "…" : "");
  }
  return out;
}

/**
 * Extract the sentence containing term (used by tests and fallback paths).
 * @param doc  text to search (PDF page or EPUB chapter)
 * @param term selected word
 */
export function extractSentence(doc: string, term: string): string {
  if (!doc || !term) return "";
  const pos = findTerm(doc, term);
  if (!pos) return "";
  return sentenceAround(doc, pos.index, pos.length);
}

/** Whether the sentence contains the word (case-insensitive) */
export function sentenceContains(sentence: string, term: string): boolean {
  if (!sentence || !term) return false;
  return sentence.toLowerCase().includes(term.toLowerCase());
}
