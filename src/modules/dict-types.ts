// ============ Common shape for dictionary adapters ============
// One source = one adapter: it fetches and converts that source's data into the shape below.
// Rendering, card writing, ordering and settings depend only on these types.
// Any scraper that returns at least one definition (otherwise null) can be plugged in.
import type { OnlineDictSource } from "./settings";

/** Dictionary source id (same as the selectable sources in settings) */
export type DictSourceId = OnlineDictSource;

/** One definition */
export interface DictDefinition {
  pos?: string;         // part of speech, e.g. "verb" / "n."
  meaning: string;      // definition, plain text (required)
  example?: string;     // first example sentence of this sense
}

/** Additional example sentence */
export interface DictExample { en: string }

/** Audio link: a single URL or separate UK/US */
export type DictAudioUrl = string | { uk?: string; us?: string };

/** Result for one headword */
export interface DictResult {
  word: string;                     // the looked-up word, case and phrase preserved
  phonetic?: string;                // may be "UK /…/ US /…/"
  audioUrl?: DictAudioUrl;          // direct mp3 link
  definitions: DictDefinition[];    // at least one, otherwise the adapter returns null
  examples?: DictExample[];         // additional examples
  source: string;                   // source name
  sourceUrl?: string;               // entry page URL
  extras?: string[];                // extra information (forms, collocations)
  raw?: unknown;                    // raw response, for debugging
}

/** Dictionary adapter (one per source) */
export interface DictAdapter {
  id: DictSourceId;
  name: string;                                  // name shown in settings and results
  lookup(word: string): Promise<DictResult | null>; // null if there is no definition
  sourceUrlFor(word: string): string;            // entry page URL
}

/** Output of one source for a lookup */
export interface DictLookupSource {
  id: DictSourceId;
  name: string;
  url: string;
  ok: boolean;
  result?: DictResult | null;
  error?: string;
}

/** Aggregated lookup result (keeps source order) */
export interface DictLookupBundle {
  word: string;
  sources: DictLookupSource[];
}
