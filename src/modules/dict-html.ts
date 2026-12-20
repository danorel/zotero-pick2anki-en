// ============ HTML for Anki fields (inline styles, same look as the popup) ============
// Fields are HTML; inline styles avoid depending on the user's note template CSS.
// Each definition carries its own examples, as in the popup,
// so the definition fields already include examples.
import type { DictDefinition, DictLookupBundle, DictResult } from "./dict-types";
import { posPretty } from "./dict-utils";

export function escHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escWordRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Escape text and bold the looked-up word, including common inflections */
export function hlHtml(word: string, text: string): string {
  const safe = escHtml(text);
  if (!word) return safe;
  const re = new RegExp(`\\b(${escWordRe(word)})(?:s|es|ed|ing|d)?\\b`, "gi");
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out += escHtml(text.slice(last, m.index)) + "<b>" + escHtml(m[0]) + "</b>";
    last = m.index + m[0].length;
  }
  out += escHtml(text.slice(last));
  return out;
}

const POS_BADGE = "display:inline-block;margin-right:5px;padding:0 5px;font-size:.9em;"
  + "text-transform:lowercase;color:#fff;background-color:#0d47a1;border-radius:3px;";
const DEF_ROW = "margin:3px 0;line-height:1.5;";
const SRC_TITLE = "font-weight:600;color:#0d47a1;margin:4px 0 2px;";
const NUMS = "color:#0d47a1;margin-right:4px;";
const SENTS_UL = "margin:3px 0 6px;padding:4px 9px;list-style:square inside;"
  + "background:rgba(13,71,161,0.1);border-radius:5px;font-size:.93em;";

/** One definition (POS badge + text) without the row container */
function defBody(def: DictDefinition, word: string): string {
  const meaning = def.meaning || "";
  const content = meaning ? `<span>${hlHtml(word, meaning)}</span>` : "";
  const badge = def.pos
    ? `<span style="${POS_BADGE}">${escHtml(posPretty(def.pos).toLowerCase())}</span>`
    : "";
  return badge + content;
}

/** Examples as a light blue list with the word in bold; "" if there are none */
function sentencesHtml(examples: Array<{ en?: string }>, word: string): string {
  const items: string[] = [];
  for (const p of examples) {
    const en = (p.en || "").trim();
    if (!en) continue;
    items.push(`<li style="margin:2px 0;padding:0;"><span style="margin-right:4px;">${hlHtml(word, en)}</span></li>`);
  }
  return items.length ? `<ul style="${SENTS_UL}">${items.join("")}</ul>` : "";
}

/** One definition with its own example */
function definitionWithSentences(def: DictDefinition, word: string): string {
  const rows = [`<div style="${DEF_ROW}">${defBody(def, word)}</div>`];
  const sent = sentencesHtml([{ en: def.example }], word);
  if (sent) rows.push(sent);
  return rows.join("");
}

/** Examples not attached to any definition, shown as a supplement */
function extraExamplesHtml(r: DictResult, word: string): string {
  const used = new Set<string>();
  r.definitions.forEach((d) => { if (d.example) used.add(d.example.trim().toLowerCase()); });
  const rest = (r.examples || []).filter((ex) => !ex.en || !used.has(ex.en.trim().toLowerCase()));
  if (rest.length === 0) return "";
  const list = sentencesHtml(rest, word);
  return `<div style="font-size:.85em;color:#888;margin:2px 0;">More examples</div>${list}`;
}

/** Single definition (first of the first usable source) with its example */
export function singleDefHtml(bundle: DictLookupBundle): string {
  for (const s of bundle.sources) {
    if (!s.ok || !s.result || s.result.definitions.length === 0) continue;
    return definitionWithSentences(s.result.definitions[0], s.result.word);
  }
  return "";
}

/** All definitions from all usable sources, each with its example */
export function allDefsHtml(bundle: DictLookupBundle): string {
  const out: string[] = [];
  const okSources = bundle.sources.filter((s) => s.ok && !!s.result && s.result.definitions.length > 0);
  for (const src of okSources) {
    const r = src.result as DictResult;
    if (okSources.length > 1) out.push(`<div style="${SRC_TITLE}">${escHtml(src.name)}</div>`);
    const many = r.definitions.length > 1;
    r.definitions.forEach((d, i) => {
      const num = many ? `<span style="${NUMS}">${i + 1}.</span>` : "";
      const row = `<div style="${DEF_ROW}">${num}${defBody(d, r.word)}</div>`;
      out.push(row);
      const sent = sentencesHtml([{ en: d.example }], r.word);
      if (sent) out.push(sent);
    });
    const extra = extraExamplesHtml(r, r.word);
    if (extra) out.push(extra);
  }
  return out.join("");
}

/** Separate examples field: definition examples plus extra ones, deduplicated */
export function examplesHtml(bundle: DictLookupBundle, limit = 10): string {
  const items: string[] = [];
  const seen = new Set<string>();
  const push = (en: string | undefined, word: string): void => {
    const en0 = (en || "").trim();
    const key = en0.toLowerCase();
    if (!en0 || seen.has(key)) return;
    seen.add(key);
    items.push(`<li style="margin:2px 0;padding:0;"><span style="margin-right:4px;">${hlHtml(word, en0)}</span></li>`);
  };
  for (const s of bundle.sources) {
    if (!s.ok || !s.result) continue;
    const r = s.result;
    for (const d of r.definitions) {
      if (d.example) push(d.example, r.word);
      if (items.length >= limit) break;
    }
    for (const ex of r.examples || []) {
      push(ex.en, r.word);
      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
  }
  if (items.length === 0) return "";
  return `<ul style="${SENTS_UL}">${items.join("")}</ul>`;
}

/** Extra information (forms, collocations) */
export function extrasHtml(bundle: DictLookupBundle, limit = 6): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const s of bundle.sources) {
    if (!s.ok || !s.result?.extras) continue;
    for (const e of s.result.extras) {
      if (!e || seen.has(e.slice(0, 30))) continue;
      seen.add(e.slice(0, 30));
      lines.push(`<div style="color:#666;font-size:.92em;margin:1px 0;">${escHtml(e)}</div>`);
      if (lines.length >= limit) return lines.join("");
    }
  }
  return lines.join("");
}
