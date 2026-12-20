// ============ Dictionary lookup: adapter registry and helpers ============
// One source = one adapter file (cambridge-dict.ts / oxford-dict.ts) producing a DictResult.
// This file registers adapters, queries them concurrently in the user's order,
// and provides text extraction (bundle*) for Anki cards. Any scraper producing a DictResult
// with at least one definition can be added to the registry.
import type { DictAdapter, DictAudioUrl, DictDefinition, DictExample, DictLookupBundle, DictResult, DictSourceId } from "./dict-types";
import { cambridgeAdapter } from "./cambridge-dict";
import { oxfordAdapter } from "./oxford-dict";


export type { DictLookupBundle, DictResult, DictDefinition, DictExample, DictSourceId };
export type { DictAdapter, DictAudioUrl };

/** All adapters (registered at compile time; add new sources here and in settings) */
export const DICT_ADAPTERS: DictAdapter[] = [
  cambridgeAdapter,
  oxfordAdapter,
];

const ADAPTER_MAP: Record<string, DictAdapter> = Object.fromEntries(DICT_ADAPTERS.map((a) => [a.id, a]));

/** Whether to look the text up: English words or short phrases only */
export function canUseOnlineDict(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.length > 60) return false;
  if (t.split(/\s+/).length > 5) return false;
  if (!/^[A-Za-z][A-Za-z'’\- ]{0,59}$/.test(t)) return false;
  return true;
}

/** Query the enabled sources concurrently and wrap the results in a DictLookupBundle */
export async function lookupWordOnline(word: string, ids: DictSourceId[] = DICT_ADAPTERS.map((a) => a.id)): Promise<DictLookupBundle> {
  const word0 = word.trim();
  const wanted = (ids && ids.length > 0 ? ids : DICT_ADAPTERS.map((a) => a.id));
  const results = await Promise.all(wanted.map(async (id) => {
    const adapter = ADAPTER_MAP[id];
    if (!adapter) return { id, name: id, url: "", ok: false, error: "unknown dictionary" };
    try {
      const result = await adapter.lookup(word0);
      if (result && result.definitions.length > 0) {
        return { id: adapter.id, name: adapter.name, url: adapter.sourceUrlFor(word0), ok: true, result };
      }
      return { id: adapter.id, name: adapter.name, url: adapter.sourceUrlFor(word0), ok: false, error: "no usable definition" };
    } catch (e) {
      return { id: adapter.id, name: adapter.name, url: adapter.sourceUrlFor(word0), ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }));
  return { word: word0, sources: results };
}

// ---------- Display ----------
/** Whether there is anything to show or write */
export function dictHasContent(bundle: DictLookupBundle): boolean {
  return bundle.sources.some((s) => s.ok && !!s.result && s.result.definitions.length > 0);
}

// ---------- Text extraction for Anki fields (bundle may be null) ----------
export function bundlePhoneticText(bundle: DictLookupBundle | null): string {
  if (!bundle) return "";
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const s of bundle.sources) {
    if (!s.ok || !s.result?.phonetic) continue;
    const p = s.result.phonetic;
    if (seen.has(p)) continue;
    seen.add(p);
    parts.push(p);
  }
  return parts.slice(0, 3).join(" · ");
}

export interface BundleNoteRef { name: string; uri?: string }
export function bundleSourceText(bundle: DictLookupBundle | null, note?: BundleNoteRef): string {
  const lines: string[] = [];
  if (bundle) {
    for (const s of bundle.sources) {
      if (!s.ok) continue;
      lines.push(`${s.name}: ${s.url}`);
    }
  }
  if (note?.name) {
    lines.push(note.uri ? `Note link: ${note.uri}` : `Source note: ${note.name}`);
  }
  return lines.join("\n");
}

/** Audio candidates in priority order: plain URL, then uk, then us */
export function bundleAudioCandidates(bundle: DictLookupBundle | null, word: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (u?: string) => {
    if (u && !seen.has(u)) { seen.add(u); out.push(u); }
  };
  if (bundle) {
    for (const s of bundle.sources) {
      if (!s.ok || !s.result?.audioUrl) continue;
      const au = s.result.audioUrl;
      if (typeof au === "string") add(au);
      else { if (au.uk) add(au.uk); if (au.us) add(au.us); }
    }
  }
  return out;
}
