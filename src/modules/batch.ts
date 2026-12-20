// ============ "Add pending highlights to Anki" (library and Tools menus) ============
// For highlights made elsewhere, e.g. synced from an iPad. No reader is open, so a short
// PDF highlight gets a word-only card front. The result is one summary alert at the end.
import { config } from "../../package.json";
import { addAnnotationCard, ANKI_TAG, decideCard } from "./annotation-card";
import { fetchAnkiModelFields } from "./anki";
import { log } from "./env";
import { getSettings } from "./settings-store";

/* eslint-disable @typescript-eslint/no-explicit-any */

const LABEL = "Add pending highlights to Anki";
/** between two cards, to go easy on the dictionary sites */
const DELAY_MS = 800;
const MAX_REASONS = 3;
const TYPES = ["application/pdf", "application/epub+zip"];

const Z = (): any => (globalThis as any).Zotero;
const message = (e: unknown): string => e instanceof Error ? e.message : String(e);

const isBook = (item: any): boolean => !!item?.isFileAttachment?.() && TYPES.includes(item.attachmentContentType);

/** PDF/EPUB attachments and directly selected annotations behind the given items */
export async function collectAnnotations(items: any[]): Promise<Array<{ attachment: any; annotation: any }>> {
  const books = new Map<number, any>();
  const picked: any[] = [];
  const regular = items.filter((it) => it?.isRegularItem?.());
  if (regular.length) await Z().Items.loadDataTypes?.(regular, ["childItems"]);
  for (const item of items) {
    if (item?.isAnnotation?.()) picked.push(item);
    else if (isBook(item)) books.set(item.id, item);
    else if (item?.isRegularItem?.()) {
      for (const child of Z().Items.get(item.getAttachments())) if (isBook(child)) books.set(child.id, child);
    }
  }
  const found = new Map<string, { attachment: any; annotation: any }>();
  const add = (attachment: any, annotation: any): void => {
    found.set(`${annotation.libraryID}/${annotation.key}`, { attachment, annotation });
  };
  if (books.size) await Z().Items.loadDataTypes?.([...books.values()], ["childItems"]);
  for (const attachment of books.values()) {
    const annotations = attachment.getAnnotations();
    await Z().Items.loadDataTypes?.(annotations);
    for (const a of annotations) add(attachment, a);
  }
  for (const a of picked) {
    const attachment = Z().Items.get(a.parentItemID);
    if (isBook(attachment)) add(attachment, a);
  }
  return [...found.values()];
}

/** Why an annotation cannot become a card; "" if it can */
export function unusableReason(annotation: any): string {
  if (!["highlight", "underline"].includes(annotation.annotationType)) return "not a highlight or underline";
  const text = String(annotation.annotationText || "").trim();
  if (!text) return "no text";
  const comment = String(annotation.annotationComment || "");
  if (decideCard(text, comment)) return "";
  if (text.split(/\s+/).length <= 3) return "not an English word or phrase";
  return comment.replace(/<[^>]*>/g, "").trim()
    ? "comment does not start with an English word"
    : "more than 3 words and no comment";
}

export interface BatchSummary {
  added: number;
  duplicates: number;
  failed: string[];
  tagged: number;
  unusable: Map<string, number>;
}

type AddCard = typeof addAnnotationCard;

/** Add every pending annotation, strictly one after another */
export async function runBatch(
  entries: Array<{ attachment: any; annotation: any }>,
  add: AddCard = addAnnotationCard,
  pause: () => Promise<unknown> = () => Z().Promise.delay(DELAY_MS),
): Promise<BatchSummary> {
  const summary: BatchSummary = { added: 0, duplicates: 0, failed: [], tagged: 0, unusable: new Map() };
  const pending: typeof entries = [];
  for (const entry of entries) {
    if (entry.annotation.hasTag(ANKI_TAG)) { summary.tagged++; continue; }
    const reason = unusableReason(entry.annotation);
    if (reason) {
      summary.unusable.set(reason, (summary.unusable.get(reason) ?? 0) + 1);
      log(`Batch: ${entry.annotation.key} not usable (${reason})`);
    } else pending.push(entry);
  }
  for (const [i, { attachment, annotation }] of pending.entries()) {
    if (i > 0) await pause();
    log(`Batch ${i + 1}/${pending.length}: ${annotation.key}`);
    let res;
    try {
      res = await add({ itemID: attachment.id }, annotation);
    } catch (e) {
      res = { ok: false, message: message(e) };
    }
    log(`Batch ${i + 1}/${pending.length}: ${res.message}`);
    if (!res.ok) summary.failed.push(res.message);
    else if (res.skipped) summary.duplicates++;
    else summary.added++;
  }
  return summary;
}

export function formatSummary(s: BatchSummary): string {
  const lines = [
    `Added: ${s.added}`,
    `Skipped as duplicate: ${s.duplicates}`,
    `Failed: ${s.failed.length}`,
    ...[...new Set(s.failed)].slice(0, MAX_REASONS).map((r) => `  • ${r}`),
  ];
  if (s.tagged) lines.push(`Already tagged "${ANKI_TAG}": ${s.tagged}`);
  const unusable = [...s.unusable.values()].reduce((a, b) => a + b, 0);
  if (unusable) {
    lines.push(`Not usable: ${unusable}`, ...[...s.unusable].map(([reason, n]) => `  • ${reason}: ${n}`));
  }
  return lines.join("\n");
}

/** The selection, or everything in the selected collection when no item is selected */
async function selectedItems(context: any, win: any): Promise<any[]> {
  if (context.items?.length) return Array.from(context.items);
  const rows = win.ZoteroPane.getCollectionTreeRows();
  const lists = await Promise.all(Array.from(rows, (row: any) => row.getItems()));
  return lists.flatMap((l: any) => Array.from(l));
}

let running = false;

async function onCommand(context: any): Promise<void> {
  const win = context.menuElem?.ownerGlobal ?? Z().getMainWindow();
  const alert = (text: string): void => Z().alert(win, "Pick2anki", text);
  if (running) { alert("Highlights are already being added"); return; }
  running = true;
  try {
    const settings = getSettings();
    if (!settings.ankiEnabled || !settings.ankiDeck || !settings.ankiNoteType) {
      alert("Enable Anki cards and choose a deck and note type in Settings → Pick2anki EN");
      return;
    }
    // fail once here rather than once per highlight
    await fetchAnkiModelFields(settings, settings.ankiNoteType);
    const entries = await collectAnnotations(await selectedItems(context, win));
    log(`Batch: ${entries.length} annotation(s) found`);
    const summary = formatSummary(await runBatch(entries));
    log("Batch done\n" + summary);
    alert(summary);
  } catch (e) {
    log("Batch failed: " + message(e));
    alert("Could not add highlights: " + message(e));
  } finally {
    running = false;
  }
}

/** Register both menu entries (returns an unregister function) */
export function registerBatchMenus(): () => void {
  const keys: string[] = [];
  const manager = Z().MenuManager;
  for (const [menuID, target] of [["item", "main/library/item"], ["tools", "main/menubar/tools"]]) {
    try {
      const key = manager.registerMenu({
        menuID: `${config.addonRef}-batch-${menuID}`,
        pluginID: config.addonID,
        target,
        menus: [{
          menuType: "menuitem",
          // menus take only localisation ids; a plain label is set when shown
          onShowing: (_event: unknown, context: any) => context.menuElem?.setAttribute("label", LABEL),
          onCommand: (_event: unknown, context: any) => { void onCommand(context); },
        }],
      });
      if (key) keys.push(key);
      log(`Menu ${target}: ${key ? "registered" : "rejected"}`);
    } catch (e) {
      log(`Menu ${target} could not be registered: ${message(e)}`);
    }
  }
  return () => {
    for (const key of keys.splice(0)) {
      try { manager.unregisterMenu(key); } catch (e) { log("Menu not unregistered: " + message(e)); }
    }
  };
}
