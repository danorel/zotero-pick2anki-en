// ============ Zotero reader (PDF / EPUB) selection popup ============
// Counterpart of main.ts (select → popup) in the Obsidian plugin:
//   Obsidian: listens for mouseup and builds its own floating popup
//   Zotero  : listens for renderTextSelectionPopup and appends UI to the reader's popup
// Follows windingwind/zotero-pdf-translate (MIT): appending a panel to the same popup
// lets both coexist (it shows translations, this shows definitions + an Anki button).
import { config } from "../../package.json";
import { canUseOnlineDict, dictHasContent, lookupWordOnline } from "./online-dict";
import type { DictLookupBundle } from "./online-dict";
import { renderBundleInto } from "./dict-render";
import { getSettings } from "./settings-store";
import type { Pick2ankiSettings } from "./settings";
import { addWordCard } from "./anki";
import { onAnnotationContextMenu } from "./annotation-card";
import type { CardInput } from "./anki";
import { getReaderItemContext } from "./item-context";
import type { ItemContext } from "./item-context";
import { extractPageSentence } from "./page-text";
import type { SelectionPosition } from "./page-text";
import { sentenceContains } from "./sentence";
import { div, el, empty } from "./zdom";
import { log } from "./env";
import { READER_CSS_ID, readerCssText } from "./styles";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** renderTextSelectionPopup event (Zotero 7+; fields optional across versions) */
export interface ReaderSelectionEvent {
  reader?: any;
  doc?: Document;
  params?: { annotation?: { text?: string; pageIndex?: number } };
  append?: (node: HTMLElement) => void;
}

/** Runtime state of one popup */
interface PopupState {
  doc: Document;
  root: HTMLElement;
  dictEl: HTMLElement;
  msgEl: HTMLElement | null;
  word: string;
  /** the whole sentence from the page text, or the selected text */
  sentence: string;
  itemCtx: ItemContext | null;
  bundle: DictLookupBundle | null;
  ankiBtn: HTMLButtonElement | null;
  lookupBtn: HTMLButtonElement | null;
  adding: boolean;
  seq: number;
}

/** Register the reader listener (returns an unregister function) */
export function registerReaderHandlers(): () => void {
  const Z = (globalThis as any).Zotero;
  if (!Z?.Reader?.registerEventListener) {
    log("This Zotero version has no Reader.registerEventListener; the selection popup needs Zotero 7+");
    return () => { /* nothing to unregister */ };
  }
  // Passing the plugin ID lets Zotero unregister the listeners when the plugin is removed.
  // Do not call Zotero.Reader.unregisterEventListener: in Zotero 7/8/9 its filter is inverted
  // (it removes other plugins' listeners), fixed only in 10.0. Rely on the pluginID cleanup.
  const register = <E>(type: string, onEvent: (event: E) => void): void => {
    const handler = (event: E) => {
      try {
        onEvent(event);
      } catch (e) {
        log(`Reader handler ${type} failed: ` + (e instanceof Error ? e.message : String(e)));
      }
    };
    try {
      Z.Reader.registerEventListener(type, handler, config.addonID);
      log(`Reader listener registered: ${type} (plugin ID ${config.addonID})`);
    } catch (e) {
      Z.Reader.registerEventListener(type, handler);
      log(`Reader listener registered (old signature, no pluginID): ${type} ${e instanceof Error ? e.message : ""}`);
    }
  };
  register("renderTextSelectionPopup", onRenderSelectionPopup);
  register("createAnnotationContextMenu", onAnnotationContextMenu);
  return () => {
    // Zotero cleans up by pluginID (see above)
  };
}

// ---------- Event entry ----------
function onRenderSelectionPopup(event: ReaderSelectionEvent): void {
  const doc = event.doc;
  if (!doc) return;
  const settings = getSettings();
  const word = readSelectionText(event);
  // English words and short phrases only (not paragraphs, > 5 words or > 60 characters)
  if (!canUseOnlineDict(word)) return;

  injectStyles(doc);
  // Do not remove the host popup's width limit: with max-width "none" it sizes to
  // max-content, covers the whole page and also widens other plugins' panels
  // (they share the container). Only our own panel is constrained
  // (fixed width and height, internal scrolling).

  const state = createPopup(doc, word, event, settings);
  if (typeof event.append === "function") event.append(state.root);
  else {
    const host = doc.querySelector(".selection-popup") || doc.body;
    host?.appendChild(state.root);
  }

  if (settings.triggerMode === "ctrl") {
    // manual mode: wait for the Look up button before going online
    state.dictEl.textContent = "Selected \"" + word + "\". Click \"🔍 Look up\" to search online";
  } else {
    void runLookup(state, settings);
  }
}

/** Selected text: annotation.text from the event, else the iframe's getSelection */
function readSelectionText(event: ReaderSelectionEvent): string {
  const fromParams = event.params?.annotation?.text;
  if (typeof fromParams === "string" && fromParams.trim()) return fromParams.trim();
  const sel = event.doc?.getSelection?.();
  const txt = sel && !sel.isCollapsed ? String(sel.toString() || "") : "";
  return txt.trim();
}

// ---------- Popup DOM (header + definitions + buttons) ----------
function createPopup(doc: Document, word: string, event: ReaderSelectionEvent, settings: Pick2ankiSettings): PopupState {
  const root = div(doc, "zop2a-popup");
  const viewW = doc.defaultView?.innerWidth || 800;
  const viewH = doc.defaultView?.innerHeight || 800;
  // panel size: width comes from settings (default 400px) and the host popup limit is raised
  // it must be a fixed value: the host sizes to max-content, so a percentage would recurse
  const width = Math.max(240, Math.min(settings.popupWidth || 400, viewW - 40));
  root.style.width = `${width}px`;
  // height cap = min(setting, 45% of the reader) so the popup never covers most of the PDF
  const maxH = Math.max(140, Math.min(settings.popupMaxHeight || 260, Math.round(viewH * 0.45)));
  root.style.maxHeight = `${maxH}px`;
  // Zotero's reader.css sets .selection-popup{max-width:198px;padding:8px}, so without
  // raising it the width setting has no visible effect.
  // Use a bounded value (panel width + padding) rather than max-width:none:
  //   · predictable, long definitions cannot blow up the popup
  //   · !important so the order relative to other plugins does not matter
  try {
    const host = doc.querySelector(".selection-popup") as HTMLElement | null;
    if (host) {
      const cap = Math.min(width + 20, viewW - 16);
      host.style.setProperty("max-width", `${cap}px`, "important");
      log(`Raised the popup width limit: max-width=${cap}px (panel ${width}px)`);
    }
  } catch (e) {
    log("Could not raise the popup width limit (lookup unaffected): " + (e instanceof Error ? e.message : String(e)));
  }
  // header and buttons never shrink, only definitions scroll, so "➕ Anki" stays visible

  const hdr = div(doc, "p2a-section-hdr");
  hdr.appendChild(div(doc, "p2a-label", "📖 Dictionary"));
  hdr.appendChild(div(doc, "p2a-word", word));
  root.appendChild(hdr);

  const dictEl = div(doc, "p2a-text");
  dictEl.textContent = "Looking up…";
  root.appendChild(dictEl);

  const state: PopupState = {
    doc,
    root,
    dictEl,
    word,
    sentence: "",
    itemCtx: null,
    bundle: null,
    ankiBtn: null,
    lookupBtn: null,
    msgEl: null,
    adding: false,
    seq: 0,
  };

  // sentence + citation (no network needed), used when writing the card
  state.sentence = resolveSentence(doc, word, settings, readPosition(event));
  state.itemCtx = getReaderItemContext(event.reader);

  // button row
  const btnRow = div(doc, "p2a-btn-row");
  if (settings.triggerMode === "ctrl") {
    const lookBtn = el(doc, "button", { cls: "p2a-anki", text: "🔍 Look up" });
    lookBtn.onclick = () => { void runLookup(state, getSettings()); };
    state.lookupBtn = lookBtn;
    btnRow.appendChild(lookBtn);
  }
  if (settings.ankiEnabled) {
    const b = el(doc, "button", { cls: "p2a-anki", text: "➕ Anki" });
    b.onclick = () => { void addSelectionToAnki(state, getSettings()); };
    state.ankiBtn = b;
    btnRow.appendChild(b);
  }
  if (btnRow.childNodes.length > 0) root.appendChild(btnRow);

  // inline message row (no floating windows)
  const msgEl = div(doc, "p2a-msg");
  msgEl.style.display = "none";
  root.appendChild(msgEl);
  state.msgEl = msgEl;

  // keep pointer events inside, otherwise the reader treats them as a new selection
  for (const node of Array.from(root.querySelectorAll("button, .p2a-text"))) {
    keepEventsLocal(node as HTMLElement);
  }
  return state;
}

/** Stop events from leaving the panel (as zotero-pdf-translate does) */
function keepEventsLocal(node: HTMLElement): void {
  const stop = (e: Event) => e.stopPropagation();
  node.addEventListener("pointerup", stop);
  node.addEventListener("mousedown", stop);
  node.addEventListener("dragstart", stop);
}

/** Inline message (dropped silently if the popup is closed) */
function setMessage(state: PopupState, text: string, isError = false): void {
  const node = state.msgEl;
  if (!node || !state.root.isConnected) return;
  node.textContent = text;
  node.className = "p2a-msg" + (isError ? " p2a-msg-err" : "");
  node.style.display = text ? "" : "none";
}

/** Scroll back to the top after rendering.
 *  Results are rendered in one go, so the user should start at the first definition. */
function scrollToTop(dictEl: HTMLElement): void {
  try { dictEl.scrollTop = 0; } catch { /* ignore */ }
}

// ---------- Lookup ----------
async function runLookup(state: PopupState, settings: Pick2ankiSettings): Promise<void> {
  const seq = ++state.seq;
  state.dictEl.textContent = "Looking up…";
  setMessage(state, "");
  const sources = settings.onlineDictSources || [];
  if (sources.length === 0) {
    state.dictEl.textContent = "No dictionary enabled. Enable one in Settings → Pick2anki → Online dictionary lookup";
    return;
  }
  const bundle = await lookupWordOnline(state.word, sources);
  if (seq !== state.seq || !state.root.isConnected) return; // popup closed or a newer lookup started
  const has = dictHasContent(bundle);
  state.bundle = has ? bundle : null;
  empty(state.dictEl);
  renderBundleInto(state.doc, state.dictEl, bundle);
  scrollToTop(state.dictEl);
  // optional automatic card
  if (has && settings.ankiEnabled && settings.ankiAutoAdd) {
    await addSelectionToAnki(state, getSettings());
  }
}

// ---------- Card writing (only the button state and one inline line change) ----------
async function addSelectionToAnki(state: PopupState, settings: Pick2ankiSettings): Promise<void> {
  if (state.adding) return;
  const word = state.word.trim();
  if (!word) { setMessage(state, "Select a word or phrase first", true); return; }
  if (!canUseOnlineDict(word)) { setMessage(state, "Only English words or phrases can be added to Anki", true); return; }
  if (!settings.ankiEnabled) { setMessage(state, "Anki cards are disabled: Settings → Pick2anki → Anki cards", true); return; }
  if (!settings.ankiDeck || !settings.ankiNoteType) { setMessage(state, "Choose a target deck and note type in settings first", true); return; }
  if ((settings.onlineDictSources || []).length === 0) { setMessage(state, "No dictionary enabled: Settings → Pick2anki → Online dictionary lookup", true); return; }

  state.adding = true;
  setAnkiButton(state, "busy", "Preparing…");
  setMessage(state, "");
  try {
    let bundle = state.bundle;
    if (!bundle) {
      setAnkiButton(state, "busy", "Looking up…");
      const b = await lookupWordOnline(word, settings.onlineDictSources);
      bundle = dictHasContent(b) ? b : null;
      state.bundle = bundle;
    }
    if (!bundle) {
      setAnkiButton(state, "err");
      setMessage(state, `No definition found for "${word}", card not written (check the network or try another dictionary)`, true);
      return;
    }
    const input: CardInput = {
      word,
      contextSentence: state.sentence || word,
      note: state.itemCtx
        ? { name: state.itemCtx.title || word, uri: state.itemCtx.uri }
        : undefined,
      cite: settings.showCite ? (state.itemCtx?.cite || undefined) : undefined,
      bundle,
    };
    // show each stage on the button (audio is the slowest)
    const res = await addWordCard(settings, input, undefined, (stage) => {
      setAnkiButton(state, "busy", stage);
    });
    if (!res.ok) {
      setAnkiButton(state, "err");
      setMessage(state, "Failed to add to Anki: " + res.message, true);
    } else if (res.skipped) {
      setAnkiButton(state, "dup");
      setMessage(state, `"${word}" already exists, skipped`);
    } else if (res.added) {
      setAnkiButton(state, "ok");
      setMessage(state, res.warning ?? "", !!res.warning); // otherwise the ✔ is the feedback
    }
  } catch (e) {
    setAnkiButton(state, "err");
    setMessage(state, "Failed to add to Anki: " + (e instanceof Error ? e.message : String(e)), true);
  } finally {
    state.adding = false;
  }
}

/** Anki button state: busy=⏳ stage / ok=✔ / dup=↺ / err=➕ */
function setAnkiButton(state: PopupState, st: "busy" | "ok" | "dup" | "err", stage = ""): void {
  const btn = state.ankiBtn;
  if (!btn) return;
  btn.classList.remove("p2a-anki-ok", "p2a-anki-dup", "p2a-anki-err");
  if (st === "busy") {
    btn.textContent = "⏳ " + (stage || "Anki…");
    btn.classList.add("p2a-anki-err");
    btn.disabled = true;
    return;
  }
  btn.disabled = false;
  if (st === "ok") {
    btn.textContent = "✔ Anki";
    btn.classList.add("p2a-anki-ok");
  } else if (st === "dup") {
    btn.textContent = "↺ Exists";
    btn.classList.add("p2a-anki-dup");
  } else {
    btn.textContent = "➕ Anki";
    btn.classList.add("p2a-anki-err");
  }
}

// ---------- Sentence from the PDF text layer (falls back to the selection) ----------
/** reader type: 'pdf' | 'epub' | 'snapshot' */
function readReaderType(reader: any): string {
  try {
    return String(reader?.type || "");
  } catch {
    return "";
  }
}

/** annotation.position (0-based pageIndex + rects; EPUB uses a CFI and has neither) */
function readPosition(event: ReaderSelectionEvent): SelectionPosition | undefined {
  return (event.params?.annotation as { position?: SelectionPosition } | undefined)?.position;
}

/**
 * The sentence containing the word from the PDF text layer, else the selected text.
 * See page-text.ts for how the layer is located.
 */
function resolveSentence(
  doc: Document,
  word: string,
  settings: Pick2ankiSettings,
  position?: SelectionPosition,
): string {
  if (!settings.sentenceExpand) return word;
  try {
    const res = extractPageSentence(doc, word, position, 220);
    if (!res) {
      log(`Sentence expansion: nothing found (pageIndex=${position?.pageIndex ?? "none"}), using the selection`);
      return word;
    }
    if (!res.sentence) {
      log("Sentence expansion: " + res.detail + ", using the selection");
      return word;
    }
    // the sentence must contain the word (ignoring joining spaces) and be reasonably short
    const okContains = sentenceContains(res.sentence, word)
      || res.sentence.toLowerCase().replace(/\s+/g, "").includes(word.toLowerCase().replace(/\s+/g, ""));
    if (okContains && res.sentence.length <= 400) {
      log("Sentence expanded: " + res.detail + " → " + res.sentence.slice(0, 80));
      return res.sentence;
    }
    log("Expanded sentence rejected (word missing or too long), using the selection");
  } catch (e) {
    log("Sentence expansion failed, using the selection: " + (e instanceof Error ? e.message : String(e)));
  }
  return word;
}

// ---------- Style injection (the reader is a separate iframe) ----------
function injectStyles(doc: Document): void {
  try {
    if (doc.getElementById?.(READER_CSS_ID)) return;
    const style = el(doc, "style", { attr: { id: READER_CSS_ID } });
    style.textContent = readerCssText();
    (doc.head || doc.documentElement)?.appendChild(style);
  } catch (e) {
    log("Style injection failed: " + (e instanceof Error ? e.message : String(e)));
  }
}
