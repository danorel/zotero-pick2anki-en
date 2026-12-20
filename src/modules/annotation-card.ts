// ============ "Add to Anki" for existing highlight/underline annotations ============
// Offered in the reader's annotation context menu (right click, or the "…" button).
// There is no selection popup here, so progress is shown in a Zotero progress window.
import { addWordCard } from "./anki";
import { log } from "./env";
import { getItemContext } from "./item-context";
import { canUseOnlineDict, dictHasContent, lookupWordOnline } from "./online-dict";
import { extractPageSentence, findTextLayer } from "./page-text";
import type { SelectionPosition } from "./page-text";
import { sentenceContains } from "./sentence";
import { getSettings } from "./settings-store";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ANKI_TAG = "anki";
const MAX_PHRASE_WORDS = 3;

export interface CardChoice {
  word: string;
  /** known from the annotation itself; otherwise it is searched on the page */
  sentence?: string;
}

const trimPunctuation = (s: string): string => s.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "");

/** A short highlight is the word itself; in a longer one the comment names the word */
export function decideCard(text: string, comment: string): CardChoice | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.split(" ").length <= MAX_PHRASE_WORDS) {
    const word = trimPunctuation(t);
    return canUseOnlineDict(word) ? { word } : null;
  }
  // comments may carry <b>/<i> markup
  const first = comment.replace(/<[^>]*>/g, "").trim().split(/\s+/)[0] ?? "";
  const word = trimPunctuation(first);
  return canUseOnlineDict(word) ? { word, sentence: t } : null;
}

/** Sentence around a PDF highlight; "" unless the highlight can be located on its page */
function pageSentence(reader: any, word: string, item: any): string {
  try {
    if (reader?.type !== "pdf") return "";
    const position = JSON.parse(item.annotationPosition) as SelectionPosition;
    const doc = reader._iframeWindow?.document as Document | undefined;
    if (!doc || typeof position.pageIndex !== "number") return "";
    // a page that is not rendered has no text layer, and another page's must not be used
    const hit = findTextLayer(doc, position.pageIndex);
    if (!hit?.layer.closest(`[data-page-number="${position.pageIndex + 1}"]`)) return "";
    const res = extractPageSentence(doc, word, position, 220);
    if (res?.by !== "position") return "";
    return res.sentence.length <= 400 && sentenceContains(res.sentence, word) ? res.sentence : "";
  } catch (e) {
    log("Annotation sentence not found: " + (e instanceof Error ? e.message : String(e)));
    return "";
  }
}

export interface AnnotationResult { ok: boolean; message: string }

const inFlight = new Set<string>();

/** Write one card for an annotation item and tag it "anki" */
export async function addAnnotationCard(
  reader: any,
  item: any,
  onProgress: (stage: string) => void = () => { /* silent */ },
): Promise<AnnotationResult> {
  const fail = (message: string): AnnotationResult => ({ ok: false, message });
  if (item.hasTag(ANKI_TAG)) return fail(`Skipped: already tagged "${ANKI_TAG}"`);
  const choice = decideCard(item.annotationText || "", item.annotationComment || "");
  if (!choice) {
    return fail("Highlight a word or short phrase (up to 3 words), or put the word first in the comment");
  }
  const settings = getSettings();
  if (!settings.ankiEnabled) return fail("Anki cards are disabled: Settings → Pick2anki → Anki cards");
  if ((settings.onlineDictSources || []).length === 0) return fail("No dictionary enabled in Settings → Pick2anki");
  if (inFlight.has(item.key)) return fail("Already being added");

  inFlight.add(item.key);
  try {
    const { word } = choice;
    onProgress(`Looking up "${word}"…`);
    const bundle = await lookupWordOnline(word, settings.onlineDictSources);
    if (!dictHasContent(bundle)) return fail(`No definition found for "${word}", card not written`);
    const ctx = getItemContext(reader?.itemID);
    const sentence = choice.sentence
      ?? (settings.sentenceExpand ? pageSentence(reader, word, item) : "");
    const res = await addWordCard(settings, {
      word,
      contextSentence: sentence || word, // equal to the word = word-only front
      note: ctx ? { name: ctx.title || word, uri: ctx.uri } : undefined,
      cite: settings.showCite ? (ctx?.cite || undefined) : undefined,
      bundle,
    }, undefined, (stage) => onProgress(`${word}: ${stage}`));
    if (!res.ok) return fail("Failed to add to Anki: " + res.message);
    if (res.skipped) return { ok: true, message: res.message };
    try {
      item.addTag(ANKI_TAG);
      await item.saveTx();
    } catch (e) {
      log("Could not tag the annotation: " + (e instanceof Error ? e.message : String(e)));
      return { ok: true, message: `${res.message} (could not add the "${ANKI_TAG}" tag)` };
    }
    return { ok: true, message: res.message };
  } catch (e) {
    return fail("Failed to add to Anki: " + (e instanceof Error ? e.message : String(e)));
  } finally {
    inFlight.delete(item.key);
  }
}

/** Run one annotation with a progress window line */
async function addWithProgress(reader: any, item: any): Promise<void> {
  const Z = (globalThis as any).Zotero;
  const win = new Z.ProgressWindow({ closeOnClick: true });
  win.changeHeadline("Pick2anki");
  const line = new win.ItemProgress("annotation", "Add to Anki…");
  win.show();
  const res = await addAnnotationCard(reader, item, (stage) => line.setText(stage));
  line.setText(res.message);
  if (res.ok) line.setProgress(100);
  else line.setError();
  win.startCloseTimer(res.ok ? 4000 : 8000);
}

/** createAnnotationContextMenu handler: entries must be appended synchronously */
export function onAnnotationContextMenu(event: any): void {
  const Z = (globalThis as any).Zotero;
  const libraryID = Z.Items.get(event.reader?.itemID)?.libraryID;
  if (!libraryID) return;
  const items = Array.from(event.params?.ids ?? [] as string[])
    .map((key) => Z.Items.getByLibraryAndKey(libraryID, key))
    .filter((it: any) => it && ["highlight", "underline"].includes(it.annotationType) && it.annotationText);
  if (items.length === 0) return;
  event.append({
    label: "Add to Anki",
    onCommand: () => {
      void (async () => {
        for (const item of items) await addWithProgress(event.reader, item);
      })().catch((e) => log("Add to Anki failed: " + (e instanceof Error ? e.message : String(e))));
    },
  });
}
