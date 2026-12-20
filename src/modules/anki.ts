// ============ Anki card writing (Anki desktop + AnkiConnect) ============
// JSON-RPC against http://127.0.0.1:8765:
// - reads decks, note types and fields for the preference pane and field mapping
// - builds card content (word, sentence, phonetics, definitions, examples, extra, source)
// - audio: dictionary mp3 first, optional Edge TTS fallback; stored with
//   storeMediaFile and referenced as [sound:xxx.mp3]
// Differences from the Obsidian original: requestUrl → http.ts (Zotero.HTTP),
// crypto.createHash("md5") → sha256.ts, btoa → env.bytesToBase64,
// plus the optional input.cite (item citation) for the context and source fields.
import type { AnkiFieldSource, Pick2ankiSettings } from "./settings";
import { ANKI_FIELD_SOURCES } from "./settings";
import type { DictLookupBundle } from "./online-dict";
import {
  bundleAudioCandidates, bundlePhoneticText, bundleSourceText, dictHasContent,
} from "./online-dict";
import { allDefsHtml, escHtml, examplesHtml, extrasHtml, singleDefHtml } from "./dict-html";
import { edgeSynth, EDGE_VOICES } from "./edge-tts";
import { request } from "./http";
import { bytesToBase64, log } from "./env";
import { sha256Hex } from "./sha256";
import { wordwiseBack, wordwiseFront, wordwiseKey, wordwiseReverseFront } from "./wordwise-html";

// ---------- JSON-RPC ----------
interface AnkiEnvelope<T> { result?: T; error?: string }

export async function ankiInvoke<T>(action: string, params: unknown, url: string): Promise<T> {
  let resp;
  try {
    resp = await request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, version: 6, params }),
      timeout: 30000,
    });
  } catch (e) {
    throw new Error("Cannot reach AnkiConnect: " + (e instanceof Error ? e.message : String(e))
      + ". Start Anki and install/enable the AnkiConnect add-on (Tools → Add-ons → AnkiConnect).");
  }
  if (!resp || resp.status === 0 || resp.status >= 400) {
    throw new Error(`AnkiConnect HTTP ${resp?.status ?? 0}: cannot access ${url}`);
  }
  let data: AnkiEnvelope<T>;
  try { data = resp.json as AnkiEnvelope<T>; }
  catch { throw new Error("AnkiConnect response is not valid JSON"); }
  if (!data || typeof data !== "object") throw new Error("AnkiConnect response is not valid JSON");
  if (typeof data.error === "string" && data.error) throw new Error("Anki error: " + data.error);
  return data?.result as T;
}

export async function ankiVersion(url: string): Promise<number> {
  return ankiInvoke<number>("version", {}, url);
}

export async function fetchAnkiDecks(s: Pick2ankiSettings): Promise<string[]> {
  const decks = await ankiInvoke<string[]>("deckNames", {}, s.ankiConnectUrl);
  return Array.isArray(decks) ? decks.sort((a, b) => a.localeCompare(b)) : [];
}

export async function fetchAnkiModels(s: Pick2ankiSettings): Promise<string[]> {
  const models = await ankiInvoke<string[]>("modelNames", {}, s.ankiConnectUrl);
  return Array.isArray(models) ? models.sort((a, b) => a.localeCompare(b)) : [];
}

export async function fetchAnkiModelFields(s: Pick2ankiSettings, model: string): Promise<string[]> {
  const fields = await ankiInvoke<string[]>("modelFieldNames", { modelName: model }, s.ankiConnectUrl);
  return Array.isArray(fields) ? fields : [];
}

// ---------- Field content ----------
/** Source reference: name = item title, uri = zotero:// item link */
export interface CardNoteRef { name: string; uri?: string; path?: string }

export interface CardInput {
  word: string;                          // word or phrase
  contextSentence?: string;              // selected text or the expanded sentence
  note?: CardNoteRef;                    // item title + zotero:// link
  cite?: string;                         // item citation (authors · year · journal)
  bundle?: DictLookupBundle | null;      // structured dictionary result
}

export interface AddCardResult {
  ok: boolean;
  added: boolean;
  skipped: boolean;
  message: string;
  /** the card was written, but something is missing from it */
  warning?: string;
}

/** Progress callback so the UI can show the current stage */
export type CardProgress = (stage: string) => void;

/** First example sentence (plain text), used when no sentence was found */
function firstPlainExample(bundle: DictLookupBundle | null): string {
  if (!bundle) return "";
  for (const s of bundle.sources) {
    if (!s.ok || !s.result) continue;
    for (const d of s.result.definitions) {
      if (d.example) return d.example;
    }
    const ex = s.result.examples?.[0];
    if (ex?.en) return ex.en;
  }
  return "";
}

/** Field content is safe HTML (text escaped, dictionary data rendered with inline styles) */
function buildFieldContent(
  src: AnkiFieldSource,
  input: CardInput,
  bundle: DictLookupBundle | null,
  audioRef: string,
): string {
  switch (src) {
    case "wordwise_front": return wordwiseFront(input);
    case "wordwise_back": return wordwiseBack(input, bundle, audioRef);
    case "wordwise_back_def_only": return wordwiseReverseFront(input, bundle);
    // the template shows BackDefOnly only when this is non-empty
    case "wordwise_reverse": return wordwiseReverseFront(input, bundle) ? "1" : "";
    case "word": return escHtml(input.word.trim());
    case "phonetic": return escHtml(bundlePhoneticText(bundle));
    case "def_single": return bundle ? singleDefHtml(bundle) : "";
    case "def_all": return bundle ? allDefsHtml(bundle) : "";
    case "examples": return bundle ? examplesHtml(bundle) : "";
    case "extra": return bundle ? extrasHtml(bundle) : "";
    case "source": {
      // dictionary links + Zotero item link + citation
      const lines: string[] = [];
      const dictPart = bundleSourceText(bundle, undefined).trim();
      if (dictPart) lines.push(dictPart);
      if (input.note?.uri) lines.push(`Source: ${input.note.uri}`);
      else if (input.note?.name) lines.push(`Source item: ${input.note.name}`);
      if (input.cite) lines.push(input.cite);
      return escHtml(lines.join("\n")).replace(/\n/g, "<br>");
    }
    case "context": {
      const lines: string[] = [];
      if (input.contextSentence) lines.push(input.contextSentence);
      if (input.cite) lines.push(`From: ${input.cite}`);
      else if (input.note?.name) lines.push(`From: "${input.note.name}"`);
      if (!lines.length) {
        const ex = firstPlainExample(bundle);
        if (ex) lines.push(`(no sentence found; dictionary example) ${ex}`);
      }
      return escHtml(lines.join("\n")).replace(/\n/g, "<br>");
    }
    default: return "";
  }
}

/** Resolve the source → field mapping; fields absent from the note type go to `missing` */
function effectiveMapping(settings: Pick2ankiSettings, modelFields: string[]): { pairs: Array<[string, AnkiFieldSource]>; missing: string[] } {
  const set = new Set(modelFields);
  const pairs: Array<[string, AnkiFieldSource]> = [];
  const missing: string[] = [];
  const map = settings.ankiFieldMap || {};
  for (const src of ANKI_FIELD_SOURCES) {
    const field = (map[src] || "").trim();
    if (!field) continue;
    if (set.has(field)) pairs.push([field, src]);
    else missing.push(field);
  }
  return { pairs, missing };
}

// ---------- Audio ----------
/** First 8 hex chars of SHA-256 (the sandbox has no Node crypto) */
function shortHash(s: string): string {
  return sha256Hex(s).slice(0, 8);
}

function sanitizeName(w: string): string {
  return w.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "word";
}

/** Download a pronunciation mp3; throws with the reason.
 *  8s timeout: audio is optional and must not delay the card. */
async function downloadMp3(url: string): Promise<ArrayBuffer> {
  const resp = await request(url, { method: "GET", responseType: "arraybuffer", timeout: 8000 });
  if (resp.status !== 200) throw new Error(`HTTP ${resp.status}`);
  const buf = resp.arrayBuffer;
  if (!buf || buf.byteLength < 1024) throw new Error("empty response");
  // reject HTML error pages (mp3 starts with ID3 or 0xFF)
  const head = new Uint8Array(buf.slice(0, 4));
  const isMp3 = (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) // ID3
    || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);                     // 0xFFEx frame header
  if (!isMp3) throw new Error("not an mp3 file");
  return buf;
}

async function synthTtsBytes(text: string): Promise<ArrayBuffer | null> {
  try {
    // edgeSynth returns bytes directly
    const bytes = await edgeSynth(text, EDGE_VOICES.en.female, 1, 1, 8000);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } catch { return null; }
}

/** The sandbox may lack btoa, so use env.bytesToBase64 */
function bufToBase64(buf: ArrayBuffer): string {
  return bytesToBase64(new Uint8Array(buf));
}

/** Fetch the pronunciation and store it in Anki; throws with the reason if that fails */
async function storeAudio(s: Pick2ankiSettings, input: CardInput): Promise<string> {
  const word = input.word.trim();
  const candidates = bundleAudioCandidates(input.bundle ?? null, word);
  let bytes: ArrayBuffer | null = null;
  let usedUrl = "";
  let reason = candidates.length === 0 ? "the dictionaries gave no audio link" : "";
  // at most 2 candidates, 8s each
  for (const u of candidates.slice(0, 2)) {
    try {
      bytes = await downloadMp3(u);
      usedUrl = u;
      break;
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
      log(`Audio download failed: ${u}: ${reason}`);
    }
  }
  if (!bytes && s.edgeTtsFallback) {
    // optional Edge TTS fallback (the browser WebSocket cannot set Cookie/Origin headers,
    // so it is slow and unreliable; off by default)
    bytes = await synthTtsBytes(word);
    usedUrl = "edge-tts";
  }
  if (!bytes) throw new Error(reason || "no audio");
  const fileName = `p2a-${sanitizeName(word).slice(0, 24)}-${shortHash(word + "|" + usedUrl)}.mp3`;
  await ankiInvoke("storeMediaFile", { filename: fileName, data: bufToBase64(bytes) }, s.ankiConnectUrl);
  return `[sound:${fileName}]`;
}

// ---------- Main entry: write one card ----------
export async function addWordCard(
  s: Pick2ankiSettings,
  input: CardInput,
  modelFields?: string[],
  onProgress?: CardProgress,
): Promise<AddCardResult> {
  const fail = (msg: string): AddCardResult => ({ ok: false, added: false, skipped: false, message: msg });
  if (!s.ankiEnabled) return fail("Anki cards are disabled (Settings → Anki cards)");
  if (!s.ankiDeck) return fail("No target deck selected");
  if (!s.ankiNoteType) return fail("No target note type selected");

  let fieldsList = modelFields;
  if (!fieldsList) {
    try { fieldsList = await fetchAnkiModelFields(s, s.ankiNoteType); }
    catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
  }
  const { pairs, missing } = effectiveMapping(s, fieldsList);
  if (pairs.length === 0) {
    return fail(missing.length > 0
      ? `Mapped fields not found in note type "${s.ankiNoteType}": ${missing.join(", ")}. Check the field names in settings`
      : "No content → field mapping configured (Settings → Anki cards)");
  }
  const missingWarn = missing.length > 0 ? ` (ignored fields not in the note type: ${missing.join(", ")})` : "";

  const bundle = input.bundle && dictHasContent(input.bundle) ? input.bundle : null;
  // audio comes first: the Wordwise back embeds the [sound:] reference in its HTML
  let audioRef = "";
  let audioWarn = "";
  if (pairs.some(([, src]) => src === "audio" || src === "wordwise_back")) {
    onProgress?.("Audio…");
    try {
      audioRef = await storeAudio(s, input);
    } catch (e) {
      audioWarn = ` (audio unavailable: ${e instanceof Error ? e.message : String(e)})`;
      log("Card written without audio" + audioWarn);
    }
  }

  // Several sources may map to one field: contents are joined in source order, audio last
  const fieldParts = new Map<string, string[]>();
  const add = (field: string, content: string): void => {
    if (content) fieldParts.set(field, [...(fieldParts.get(field) ?? []), content]);
  };
  const audioFields = new Set<string>();
  for (const [field, src] of pairs) {
    if (src === "audio") audioFields.add(field);
    else if (s.wordwiseReverse || (src !== "wordwise_back_def_only" && src !== "wordwise_reverse")) {
      add(field, buildFieldContent(src, input, bundle, audioRef));
    }
  }
  for (const field of audioFields) add(field, audioRef);
  const contents: Record<string, string> = {};
  // light spacing between merged contents (fields are HTML)
  const JOIN = '<div style="height:6px"></div>';
  for (const [field, parts] of fieldParts) contents[field] = parts.join(JOIN);
  // Anki rejects a note with an empty first field; Wordwise's is "Key", which has no content source
  const usesWordwise = pairs.some(([, src]) => src.startsWith("wordwise_"));
  if (usesWordwise && fieldsList[0] === "Key" && !contents.Key) contents.Key = wordwiseKey(input.word);

  // duplicates
  const tags = (s.ankiTags || "").split(/[,;\s]+/).filter(Boolean);
  const dupScopeOptions = s.ankiDupScope === "deck"
    ? { deckName: s.ankiDeck, checkChildren: false }
    : undefined;
  const options = { allowDuplicate: s.ankiDup === "add", duplicateScope: s.ankiDupScope, duplicateScopeOptions: dupScopeOptions };
  const note = { deckName: s.ankiDeck, modelName: s.ankiNoteType, fields: contents, options, tags };

  try {
    onProgress?.("Writing…");
    if (s.ankiDup === "skip") {
      const can = await ankiInvoke<boolean[]>("canAddNotes", { notes: [note] }, s.ankiConnectUrl);
      if (Array.isArray(can) && can[0] === false) {
        return { ok: true, added: false, skipped: true, message: `"${input.word}" already exists in deck "${s.ankiDeck}", skipped${missingWarn}` };
      }
    }
    await ankiInvoke("addNote", { note }, s.ankiConnectUrl);
    return { ok: true, added: true, skipped: false, message: `Added to Anki: ${input.word} → ${s.ankiDeck}${audioWarn}${missingWarn}`,
      warning: (audioWarn + missingWarn).trim() || undefined };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // addNote may still report a duplicate (race or differing checks): treat as skipped
    if (/duplicate/i.test(msg)) {
      return { ok: true, added: false, skipped: true, message: `"${input.word}" already exists (Anki rejected the duplicate), skipped${missingWarn}` };
    }
    return fail(msg);
  }
}
