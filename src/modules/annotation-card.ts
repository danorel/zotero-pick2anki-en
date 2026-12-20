// ============ "Add to Anki" for existing highlight/underline annotations ============
// Offered in the reader's annotation context menu (right click, or the "…" button).
// There is no selection popup here, so progress is shown in a toast inside the reader.
import { addWordCard } from "./anki";
import { log } from "./env";
import { getItemContext } from "./item-context";
import { canUseOnlineDict, dictHasContent, lookupWordOnline } from "./online-dict";
import { extractPageSentence, findTextLayer } from "./page-text";
import type { SelectionPosition } from "./page-text";
import { sentenceContains } from "./sentence";
import { getSettings } from "./settings-store";
import { injectReaderStyles } from "./styles";
import { div } from "./zdom";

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

export interface AnnotationResult { ok: boolean; message: string; skipped?: boolean }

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
  if (!settings.ankiEnabled) return fail("Anki cards are disabled: Settings → Pick2anki EN → Anki cards");
  if ((settings.onlineDictSources || []).length === 0) return fail("No dictionary enabled in Settings → Pick2anki EN");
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
    // a duplicate is in Anki already: tag it too, so that it is not tried again
    const done: AnnotationResult = { ok: true, message: res.message, skipped: res.skipped };
    try {
      item.addTag(ANKI_TAG);
      await item.saveTx();
    } catch (e) {
      log("Could not tag the annotation: " + (e instanceof Error ? e.message : String(e)));
      return { ...done, message: `${res.message} (could not add the "${ANKI_TAG}" tag)` };
    }
    return done;
  } catch (e) {
    return fail("Failed to add to Anki: " + (e instanceof Error ? e.message : String(e)));
  } finally {
    inFlight.delete(item.key);
  }
}

interface Toast { update(text: string, state?: "ok" | "err"): void }

const TOAST_MS = { ok: 4000, err: 8000 };

/** A toast in the reader document; logs only if there is none. The reader may be closed
 *  at any moment, so every DOM access is guarded. */
function createToast(reader: any): Toast {
  let node: HTMLElement | null = null;
  const guard = (what: string, fn: () => void): void => {
    try { fn(); } catch (e) { log(`Toast ${what} failed: ` + (e instanceof Error ? e.message : String(e))); }
  };
  guard("creation", () => {
    const doc = reader?._iframeWindow?.document as Document | undefined;
    const root = doc?.body || doc?.documentElement;
    if (!doc || !root) { log("Toast: no reader document"); return; }
    injectReaderStyles(doc);
    let stack = doc.querySelector(".zop2a-toasts");
    if (!stack) stack = root.appendChild(div(doc, "zop2a-toasts"));
    node = stack.appendChild(div(doc, "zop2a-toast"));
  });
  return {
    update(text, state) {
      log("Add to Anki: " + text);
      guard("update", () => {
        if (!node) return;
        node.textContent = text;
        if (!state) return;
        node.classList.add(`zop2a-toast-${state}`);
        const toast = node;
        (globalThis as any).Zotero.getMainWindow().setTimeout(
          () => guard("removal", () => toast.remove()), TOAST_MS[state]);
      });
    },
  };
}

/** Run one annotation with a toast showing its progress */
export async function addWithProgress(reader: any, item: any): Promise<void> {
  log(`Add to Anki: annotation ${item.key}, creating the toast`);
  const toast = createToast(reader);
  toast.update("Add to Anki…");
  const res = await addAnnotationCard(reader, item, (stage) => toast.update(stage));
  toast.update(res.message, res.ok ? "ok" : "err");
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
      log(`Add to Anki: menu command, ${items.length} annotation(s)`);
      void (async () => {
        for (const item of items) await addWithProgress(event.reader, item);
      })().catch((e) => log("Add to Anki failed: " + (e instanceof Error ? e.message : String(e))));
    },
  });
}
