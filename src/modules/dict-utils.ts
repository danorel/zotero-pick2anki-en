// ============ Shared helpers for dictionary adapters ============
// The Obsidian original implemented fetchText with requestUrl here. Zotero has no requestUrl,
// so networking lives in http.ts (Zotero.HTTP) and is re-exported,
// keeping the adapters' imports unchanged.
import { getDOMParser } from "./env";

export { fetchText, HTTP_UA } from "./http";

export function clean(s: unknown): string {
  return typeof s === "string" ? s.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";
}

/** Format a /.../ or bare transcription as "/xx/" */
export function phonText(s: unknown): string {
  const t = clean(s);
  if (!t) return "";
  if (t.startsWith("/") && t.endsWith("/")) return t;
  return `/${t}/`;
}

export function absUrl(u: string, base: string): string {
  if (!u) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (/^https?:\/\//i.test(u)) return u;
  try { return new URL(u, base).href; } catch { return u; }
}

/** Parse dictionary HTML (the sandbox has no DOMParser; borrow it from the main window) */
export function parseHtml(html: string): Document {
  const DP = getDOMParser();
  if (!DP) throw new Error("DOMParser is unavailable, cannot parse the dictionary page");
  return new DP().parseFromString(html, "text/html");
}

export function slugify(word: string): string {
  return word.trim().toLowerCase().replace(/\s+/g, "-");
}

// Part-of-speech codes and grammar labels -> short English labels used in the popup and on cards.
const POS_LABELS: Record<string, string> = {
  noun: "noun", verb: "verb", adjective: "adj.", adverb: "adv.", pronoun: "pron.",
  preposition: "prep.", conjunction: "conj.", interjection: "int.", exclamation: "int.",
  determiner: "det.", numeral: "num.", article: "art.", auxiliary: "aux.", modal: "modal",
  n: "n.", v: "v.", vt: "vt.", vi: "vi.", adj: "adj.", adv: "adv.", pron: "pron.",
  prep: "prep.", conj: "conj.", int: "int.", interj: "int.", num: "num.", art: "art.",
  aux: "aux.", abbr: "abbr.", phrase: "phrase", idiom: "idiom", prefix: "prefix", suffix: "suffix",
  cn: "noun[C]", un: "noun[U]", unc: "noun[U]", uncount: "noun[U]", ncount: "noun[C]",
  nuncount: "noun[U]", nvar: "noun[C/U]", np: "noun[pl]", npl: "noun[pl]",
  nsng: "noun[sg]", nsing: "noun[sg]", sing: "sing.", pl: "pl.", attrib: "attr.", predic: "pred.",
};

/** Normalise a raw part-of-speech marker; unknown values are returned unchanged. */
export function posPretty(pos: string | undefined): string {
  const src = clean(pos);
  if (!src) return "";
  const key = src.toLowerCase().replace(/[\s.()-]+/g, "");
  return POS_LABELS[key] ?? src;
}

/** Join UK/US transcriptions: UK /…/ US /…/ */
export function joinPhonetic(uk?: string, us?: string, extra?: string): string | undefined {
  const parts: string[] = [];
  const ukT = uk ? phonText(uk) : "";
  const usT = us ? phonText(us) : "";
  if (ukT || usT) {
    if (ukT && usT && ukT !== usT) parts.push(`UK ${ukT}`, `US ${usT}`);
    else parts.push(ukT || usT);
  }
  if (extra && !parts.some((p) => p === phonText(extra))) parts.unshift(phonText(extra));
  return parts.length ? parts.join(" · ") : undefined;
}
