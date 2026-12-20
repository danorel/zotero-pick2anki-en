// ============ Preference pane UI ============
// Mirrors the settings tab of the Obsidian Pick2anki plugin (groups, names, descriptions,
// toggles, drag ordering), with hand-written HTML controls.
//
// Runs in the Zotero preferences window (chrome document); addon/content/preferences.xhtml
// calls Zotero.<addonInstance>.api.renderPrefs(document, this) on load.
//
// Design rules:
//   1) no Zotero ProgressWindow: it is attached to the main window and steals focus,
//      hiding the preferences window. All messages are inline.
//   2) after async work only the affected section is rebuilt, keeping the pane's DOM stable
//   3) every async callback is wrapped in try/catch and reports to the status line
import type { AnkiFieldSource, OnlineDictSource, Pick2ankiSettings } from "./settings";
import {
  ANKI_FIELD_SOURCES, ANKI_SOURCE_LABELS, ANKI_SOURCE_PLACEHOLDERS,
  ONLINE_DICT_NAMES, ONLINE_DICT_SOURCES,
} from "./settings";
import {
  exportSettingsJson, getSettings, importSettingsJson, resetSettings, setSetting,
} from "./settings-store";
import { dictHasContent, lookupWordOnline } from "./online-dict";
import {
  addWordCard, ankiVersion, fetchAnkiDecks, fetchAnkiModelFields, fetchAnkiModels,
} from "./anki";
import { div, el, empty, span } from "./zdom";
import { log } from "./env";

/** Word used by the end-to-end self-test.
 *  "hippopotomonstrosesquippedaliophobia" (34 letters) exercises the whole pipeline and also
 *  long-word wrapping and audio file name truncation.
 *  Dictionaries may have no definition for it, in which case the self-test
 *  continues with FALLBACK_TEST_WORD. */
const SELF_TEST_WORD = "hippopotomonstrosesquippedaliophobia";
/** Common word used when the long word is not found */
const FALLBACK_TEST_WORD = "hello";

/** Descriptions of the content sources shown in the pane */
const ANKI_SOURCE_DESC: Record<AnkiFieldSource, string> = {
  word: "Content: the looked-up word or phrase",
  context: "The PDF/EPUB sentence containing the word (the selection itself, or the whole sentence with sentence expansion on) + item citation",
  phonetic: "UK/US IPA transcription",
  def_single: "First definition with its own example",
  def_all: "All definitions from the enabled dictionaries, each with its example",
  examples: "Examples already appear under definitions; map this only if you want them in a separate field",
  extra: "Word forms / collocations",
  audio: "Pronunciation stored in the Anki media collection (dictionary audio first; Edge TTS off by default)",
  source: "Dictionary page links + the item's zotero:// link + citation (authors/year)",
  wordwise_front: "Styled front for the Wordwise note type: the sentence with the word highlighted",
  wordwise_back: "Styled back for the Wordwise note type: pronunciation with audio, definitions, context, examples",
  wordwise_back_def_only: "Front of the Wordwise reverse card: one definition and the sentence with the word masked",
  wordwise_reverse: "Set to 1 so that Anki generates the reverse card",
};

/** Pane runtime state (cached Anki metadata) */
interface PaneState {
  decks: string[];
  models: string[];
  fields: string[];
  fieldsModel: string;
  error: string;
  metaUrl: string;
  busy: boolean;
}

const state: PaneState = {
  decks: [], models: [], fields: [], fieldsModel: "", error: "", metaUrl: "", busy: false,
};

// pane DOM references (section containers persist, only their content is rebuilt)
let paneDoc: Document | null = null;
let topStatus: HTMLElement | null = null;
let dictHost: HTMLElement | null = null;
let ankiHost: HTMLElement | null = null;
let triggerHost: HTMLElement | null = null;
let migrationHost: HTMLElement | null = null;

/** Render the pane (idempotent: skeleton once, then only section contents) */
export function renderPrefsPane(doc: Document, host: HTMLElement): void {
  paneDoc = doc;
  host.classList.add("zopick2anki-prefs");

  if (!host.querySelector(".zp-skeleton")) {
    empty(host);
    host.appendChild(heading(doc, "Pick2anki - Settings"));
    topStatus = div(doc, "zp-status zp-top");
    host.appendChild(topStatus);
    const sk = div(doc, "zp-skeleton");
    host.appendChild(sk);
    dictHost = div(doc, "zp-section");
    ankiHost = div(doc, "zp-section");
    triggerHost = div(doc, "zp-section");
    migrationHost = div(doc, "zp-section");
    sk.appendChild(dictHost);
    sk.appendChild(ankiHost);
    sk.appendChild(triggerHost);
    sk.appendChild(migrationHost);
  }
  rerenderAll();
}

function rerenderAll(): void {
  rerenderDict();
  rerenderAnki();
  rerenderTrigger();
  rerenderMigration();
}

/** Rebuild only the dictionary section */
function rerenderDict(): void {
  if (!paneDoc || !dictHost) return;
  empty(dictHost);
  try { renderDictSection(paneDoc, dictHost, getSettings()); }
  catch (e) { setStatus("Failed to render the dictionary section: " + errText(e), false); }
}

/** Rebuild only the Anki section */
function rerenderAnki(): void {
  if (!paneDoc || !ankiHost) return;
  empty(ankiHost);
  try { renderAnkiSection(paneDoc, ankiHost, getSettings()); }
  catch (e) { setStatus("Failed to render the Anki section: " + errText(e), false); }
}

function rerenderTrigger(): void {
  if (!paneDoc || !triggerHost) return;
  empty(triggerHost);
  renderTriggerSection(paneDoc, triggerHost, getSettings());
}

function rerenderMigration(): void {
  if (!paneDoc || !migrationHost) return;
  empty(migrationHost);
  renderMigrationSection(paneDoc, migrationHost, getSettings());
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Status line at the top of the pane */
function setStatus(text: string, ok?: boolean): void {
  log("[preferences] " + text);
  if (!topStatus) return;
  topStatus.textContent = text;
  topStatus.className = "zp-status zp-top" + (ok === undefined ? "" : ok ? " zp-ok" : " zp-err");
}

// ---------- Controls ----------
function heading(doc: Document, text: string): HTMLElement {
  return el(doc, "h2", { text });
}

function row(doc: Document, name: string, desc?: string): HTMLElement {
  const wrap = div(doc, "zp-row");
  wrap.appendChild(el(doc, "label", { cls: "zp-name", text: name }));
  const body = div(doc, "zp-body");
  wrap.appendChild(body);
  if (desc) body.appendChild(div(doc, "zp-desc", desc));
  return wrap;
}

function addRow(host: HTMLElement, name: string, desc?: string): HTMLElement {
  const doc = paneDoc ?? host.ownerDocument;
  if (!doc) throw new Error("Preference pane has no document");
  const r = row(doc, name, desc);
  host.appendChild(r);
  return r.querySelector(".zp-body") as HTMLElement;
}

function checkbox(doc: Document, checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const input = el(doc, "input", { attr: { type: "checkbox" } });
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  return input;
}

/** Dropdown. A XUL <menulist>, as Zotero's own panes use: the popup of an HTML <select>
 *  does not reliably open in the XUL preferences window. */
function select(doc: Document, options: Array<[string, string]>, value: string, onChange: (v: string) => void): Element {
  const xul = doc as Document & { createXULElement(tag: string): Element };
  const list = xul.createXULElement("menulist");
  const popup = xul.createXULElement("menupopup");
  for (const [v, label] of options) {
    const item = xul.createXULElement("menuitem");
    item.setAttribute("value", v);
    item.setAttribute("label", label);
    popup.appendChild(item);
  }
  list.appendChild(popup);
  // the attribute (not the property) is what menulist reads when it is connected
  list.setAttribute("value", value);
  list.addEventListener("command", () => onChange((list as Element & { value: string }).value));
  return list;
}

function button(doc: Document, text: string, onClick: () => void, primary = false): HTMLButtonElement {
  const b = el(doc, "button", { cls: primary ? "zp-primary" : undefined, text });
  b.addEventListener("click", () => {
    // catch errors from every button handler and report them in the status line
    try { onClick(); } catch (e) { setStatus("Action failed: " + errText(e), false); }
  });
  return b;
}

/** Async button: disabled while running, errors go to the status line */
function asyncButton(
  doc: Document,
  text: string,
  run: () => Promise<void>,
  primary = false,
): HTMLButtonElement {
  const b = el(doc, "button", { cls: primary ? "zp-primary" : undefined, text });
  b.addEventListener("click", () => {
    if (b.disabled) return;
    b.disabled = true;
    const original = b.textContent;
    b.textContent = "Working…";
    void (async () => {
      try {
        await run();
      } catch (e) {
        setStatus("Action failed: " + errText(e), false);
      } finally {
        b.disabled = false;
        b.textContent = original;
      }
    })();
  });
  return b;
}

function textInput(doc: Document, value: string, placeholder: string, onChange: (v: string) => void): HTMLInputElement {
  const input = el(doc, "input", { attr: { type: "text", placeholder } });
  input.value = value;
  input.addEventListener("change", () => onChange(input.value));
  return input;
}

// ---------- 1. Online dictionaries ----------
function renderDictSection(doc: Document, host: HTMLElement, s: Pick2ankiSettings): void {
  host.appendChild(heading(doc, "📖 Online dictionary lookup"));
  addRow(host, "About", "Select an English word or phrase in Zotero's PDF / EPUB reader and definitions appear in the selection popup. "
    + "A source that fails is skipped; the popup shows the first two sources that return a result.");

  const body = addRow(host, "Order and enable", "Drag rows to reorder (higher wins for single/all definitions and audio); use the checkbox to disable a source");
  const list = div(doc, "p2a-src-list");
  const active: OnlineDictSource[] = [...(s.onlineDictSources || [])];
  const disabled = ONLINE_DICT_SOURCES.filter((x) => !active.includes(x));
  let dragId: string | null = null;

  for (const src of active) {
    const r = div(doc, "p2a-src-row");
    r.draggable = true;
    r.dataset.src = src;
    r.appendChild(span(doc, "p2a-src-grip", "⠿"));
    r.appendChild(span(doc, "p2a-src-name", ONLINE_DICT_NAMES[src]));
    r.appendChild(checkbox(doc, true, () => {
      setSetting("onlineDictSources", (getSettings().onlineDictSources || []).filter((x) => x !== src));
      rerenderDict();
    }));

    r.addEventListener("dragstart", (e) => {
      dragId = src;
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", src); }
      r.classList.add("p2a-src-dragging");
    });
    r.addEventListener("dragend", () => {
      dragId = null;
      r.classList.remove("p2a-src-dragging");
      for (const other of Array.from(list.querySelectorAll(".p2a-src-row"))) other.classList.remove("p2a-src-drag-over");
    });
    r.addEventListener("dragover", (e) => {
      if (!dragId || dragId === (r.dataset.src || "")) return;
      e.preventDefault();
      r.classList.add("p2a-src-drag-over");
    });
    r.addEventListener("dragleave", () => r.classList.remove("p2a-src-drag-over"));
    r.addEventListener("drop", (e) => {
      e.preventDefault();
      r.classList.remove("p2a-src-drag-over");
      const from = dragId;
      const to = r.dataset.src || "";
      if (!from || from === to) return;
      const list2 = [...(getSettings().onlineDictSources || [])];
      const fi = list2.indexOf(from as OnlineDictSource);
      const ti = list2.indexOf(to as OnlineDictSource);
      if (fi >= 0 && ti >= 0 && fi !== ti) {
        list2.splice(ti, 0, list2.splice(fi, 1)[0]);
        setSetting("onlineDictSources", list2);
        rerenderDict();
      }
    });
    list.appendChild(r);
  }
  body.appendChild(list);

  if (disabled.length > 0) {
    addRow(host, "Disabled dictionaries", "Re-enabled sources are appended to the end");
    for (const src of disabled) {
      const b2 = addRow(host, ONLINE_DICT_NAMES[src]);
      b2.appendChild(checkbox(doc, false, (v) => {
        if (!v) return;
        setSetting("onlineDictSources", [...(getSettings().onlineDictSources || []), src]);
        rerenderDict();
      }));
    }
  }

  const testBody = addRow(host, "Connectivity test", "Looks up \"hello\" in each dictionary to check the network; results appear below");
  const testOut = div(doc, "zp-status");
  testBody.appendChild(asyncButton(doc, "Look up hello", async () => {
    setStatus("Querying dictionaries…");
    const bundle = await lookupWordOnline("hello", getSettings().onlineDictSources);
    const lines = bundle.sources.map((x) => `${x.name}: ${x.ok ? "✅" : "❌ " + (x.error || "no result")}`);
    testOut.textContent = lines.join("\n");
    testOut.className = "zp-status " + (dictHasContent(bundle) ? "zp-ok" : "zp-err");
    setStatus(dictHasContent(bundle) ? "Dictionary test finished" : "All dictionaries failed, check your network", dictHasContent(bundle));
  }));
  testBody.appendChild(testOut);
}

// ---------- 2. Anki cards ----------
function renderAnkiSection(doc: Document, host: HTMLElement, s: Pick2ankiSettings): void {
  host.appendChild(heading(doc, "🗂 Anki cards"));

  const enableBody = addRow(host, "Enable Anki cards", "Requires Anki desktop with the AnkiConnect add-on (Anki → Tools → Add-ons, port 8765). "
    + "Adds a ➕ Anki button to the selection popup");
  enableBody.appendChild(checkbox(doc, s.ankiEnabled, (v) => {
    setSetting("ankiEnabled", v);
    rerenderAnki();
  }));

  if (!s.ankiEnabled) return;

  const urlBody = addRow(host, "AnkiConnect address", "Usually no need to change");
  urlBody.appendChild(textInput(doc, s.ankiConnectUrl, "http://127.0.0.1:8765", (v) => {
    setSetting("ankiConnectUrl", v.trim() || "http://127.0.0.1:8765");
    state.metaUrl = "";
  }));

  const connBody = addRow(host, "Decks / note types", state.decks.length > 0
    ? `Connected: ${state.decks.length} decks, ${state.models.length} note types`
    : "Click the button to test the connection and load decks and note types");
  connBody.appendChild(asyncButton(doc, "Connect and load", async () => {
    setStatus("Connecting to Anki…");
    await refreshAnkiMeta(true);
    if (state.error) {
      setStatus("Connection failed: " + state.error, false);
    } else {
      const cur = getSettings();
      if (!cur.ankiDeck && state.decks.length > 0) setSetting("ankiDeck", state.decks[0]);
      if (!cur.ankiNoteType && state.models.length > 0) {
        setSetting("ankiNoteType", state.models[0]);
        await loadTemplateFields(state.models[0]);
      }
      setStatus(`✅ Connected to Anki: ${state.decks.length} decks, ${state.models.length} note types`, true);
    }
    rerenderAnki(); // rebuild only the Anki section
  }, true));
  if (state.error) addRow(host, "Connection status", "⚠️ " + state.error);

  // target deck
  if (state.decks.length > 0) {
    const chosen = s.ankiDeck && state.decks.includes(s.ankiDeck) ? s.ankiDeck : state.decks[0];
    const b = addRow(host, "Target deck", "Deck to write to; subdecks use :: (e.g. English::Vocabulary). Create missing decks in Anki first");
    b.appendChild(select(doc, state.decks.map((d) => [d, d] as [string, string]), chosen, (v) => {
      setSetting("ankiDeck", v);
    }));
  } else {
    addRow(host, "Target deck", "Click \"Connect and load\" above first");
  }

  // target note type
  let chosenModel = "";
  if (state.models.length > 0) {
    chosenModel = s.ankiNoteType && state.models.includes(s.ankiNoteType) ? s.ankiNoteType : state.models[0];
    const b = addRow(host, "Note type", "Anki note type; its fields are loaded for the dropdowns below");
    b.appendChild(select(doc, state.models.map((m) => [m, m] as [string, string]), chosenModel, (v) => {
      void (async () => {
        try {
          setSetting("ankiNoteType", v);
          setStatus("Loading note type fields…");
          await loadTemplateFields(v);
          if (state.error) setStatus("Failed to load fields: " + state.error, false);
          else setStatus(`Note type "${v}" has ${state.fields.length} fields`, true);
        } catch (e) {
          setStatus("Failed to switch note type: " + errText(e), false);
        } finally {
          rerenderAnki();
        }
      })();
    }));
    const fb = addRow(host, "Note type fields", "Loaded automatically; this button reloads them. Pick one field for each content below; empty = not written");
    fb.appendChild(asyncButton(doc, "Load / reload fields", async () => {
      const m = getSettings().ankiNoteType || chosenModel;
      if (!m) { setStatus("Select a note type first", false); return; }
      setStatus("Loading note type fields…");
      await loadTemplateFields(m);
      if (state.error) setStatus("Failed to load fields: " + state.error, false);
      else setStatus(`Note type "${m}" has ${state.fields.length} fields: ${state.fields.join(", ")}`, true);
      rerenderAnki();
    }));
  } else {
    addRow(host, "Note type", "Click \"Connect and load\" above first");
  }

  // load the current note type's fields once, when the cache does not match
  const model = s.ankiNoteType && state.models.includes(s.ankiNoteType) ? s.ankiNoteType : (state.models[0] || "");
  if (model && state.fieldsModel !== model && !state.busy) {
    state.busy = true;
    void loadTemplateFields(model)
      .then(() => { state.busy = false; rerenderAnki(); })
      .catch((e) => { state.busy = false; setStatus("Failed to load fields: " + errText(e), false); });
  }

  // field mapping
  host.appendChild(heading(doc, "Field mapping"));
  const fieldsLoaded = model !== "" && state.fieldsModel === model;
  addRow(host, "How it works", fieldsLoaded
    ? `Fields of "${state.fieldsModel}" are loaded; pick one for each content. Contents sharing a field are joined (usually not recommended)`
    : "Select a note type and load its fields, then pick a field for each content");

  if (state.fields.length > 0) {
    const grid = div(doc, "zp-field-map");
    for (const src of ANKI_FIELD_SOURCES) {
      // stacked: content name → field dropdown → description
      const fieldRow = div(doc, "zp-field-row");
      fieldRow.appendChild(div(doc, "zp-fm-label", ANKI_SOURCE_LABELS[src]));
      const cur = (s.ankiFieldMap?.[src] || "").trim();
      const options: Array<[string, string]> = [["", "(none)"], ...state.fields.map((f) => [f, f] as [string, string])];
      if (cur && !state.fields.includes(cur)) options.push([cur, cur + " (not in this note type)"]);
      fieldRow.appendChild(select(doc, options, cur, (v) => {
        const map = { ...(getSettings().ankiFieldMap || {}) };
        map[src] = v.trim();
        setSetting("ankiFieldMap", map);
        setStatus(`${ANKI_SOURCE_LABELS[src]} → ${v || "(not written)"}`, true);
      }));
      fieldRow.appendChild(div(doc, "zp-fm-desc", ANKI_SOURCE_DESC[src] + " (example: " + ANKI_SOURCE_PLACEHOLDERS[src] + ")"));
      grid.appendChild(fieldRow);
    }
    host.appendChild(grid);
  } else {
    addRow(host, "Note type fields", "No fields yet (click \"Load / reload fields\" above)");
  }

  // card behaviour
  const autoBody = addRow(host, "Add card after lookup", "Write the card as soon as a lookup finishes (duplicates follow the rule below); otherwise use the ➕ Anki button");
  autoBody.appendChild(checkbox(doc, s.ankiAutoAdd, (v) => setSetting("ankiAutoAdd", v)));

  const reverseBody = addRow(host, "Create reverse card", "Wordwise note type: also a definition → word card (needs both reverse fields mapped above)");
  reverseBody.appendChild(checkbox(doc, s.wordwiseReverse, (v) => setSetting("wordwiseReverse", v)));

  const dupBody = addRow(host, "Duplicate cards");
  dupBody.appendChild(select(doc, [["skip", "Skip"], ["add", "Add anyway"]], s.ankiDup, (v) => {
    setSetting("ankiDup", v as "skip" | "add");
  }));

  const scopeBody = addRow(host, "Duplicate check scope");
  scopeBody.appendChild(select(doc, [["deck", "Current deck only"], ["model", "Whole note type (all decks)"]], s.ankiDupScope, (v) => {
    setSetting("ankiDupScope", v as "deck" | "model");
  }));

  const tagBody = addRow(host, "Card tags", "Comma separated, e.g. pick2anki, vocabulary");
  tagBody.appendChild(textInput(doc, s.ankiTags, "e.g. vocabulary, review", (v) => setSetting("ankiTags", v)));

  const edgeBody = addRow(host, "Edge TTS audio fallback",
    "Synthesise audio with Microsoft Edge TTS when the dictionaries provide none. "
    + "Zotero's browser WebSocket cannot set Cookie/Origin headers, so it is slow and unreliable (off by default)");
  edgeBody.appendChild(checkbox(doc, s.edgeTtsFallback, (v) => setSetting("edgeTtsFallback", v)));

  // end-to-end self-test: real lookup and real card (results shown in the pane only)
  const selfBody = addRow(host, "End-to-end test",
    `Runs the whole pipeline with ${SELF_TEST_WORD} (34 letters); `
    + `if no dictionary defines it, continues with ${FALLBACK_TEST_WORD}`
    + ": lookup → AnkiConnect card (written to the deck and note type above, following the duplicate rule). "
    + "The long word also checks popup wrapping and audio file name truncation");
  const selfOut = div(doc, "zp-status");
  selfBody.appendChild(asyncButton(doc, "Write test card", async () => {
    const settings = getSettings();
    setStatus(`Looking up: ${SELF_TEST_WORD}…`);
    let word = SELF_TEST_WORD;
    let bundle = await lookupWordOnline(word, settings.onlineDictSources);
    let note = "";
    if (!dictHasContent(bundle)) {
      // expected for this joke word: continue with a common word so the test can finish anywhere
      note = ` (${SELF_TEST_WORD} not found, used ${FALLBACK_TEST_WORD} instead)`;
      infoDictFailure(bundle); // show each source's reason: word missing vs. network down
      word = FALLBACK_TEST_WORD;
      setStatus(`Looking up: ${word}…`);
      bundle = await lookupWordOnline(word, settings.onlineDictSources);
    }
    if (!dictHasContent(bundle)) {
      selfOut.textContent = `No definition for ${word}; check the network or the enabled dictionaries`;
      selfOut.className = "zp-status zp-err";
      setStatus("End-to-end test aborted: no dictionary result", false);
      return;
    }
    const res = await addWordCard(settings, {
      word,
      contextSentence: `Pick2anki end-to-end test: ${word}`,
      cite: "From the zotero-pick2anki-en settings self-test",
      bundle,
    }, undefined, (stage) => setStatus("End-to-end test: " + stage));
    selfOut.textContent = (res.ok ? "✅ " : "❌ ") + res.message + note;
    selfOut.className = "zp-status " + (res.ok ? "zp-ok" : "zp-err");
    setStatus(res.ok ? `✅ End-to-end test passed: added to Anki (${word})` : "End-to-end test failed", res.ok);
  }));
  selfBody.appendChild(selfOut);
}

/** Show why each source failed (word missing vs. network down) */
function infoDictFailure(bundle: { sources: Array<{ name: string; ok: boolean; error?: string }> }): void {
  const lines = bundle.sources.map((s) => `${s.name}: ${s.ok ? "✅" : "❌ " + (s.error || "no result")}`);
  setStatus(lines.join("; "), false);
}

/** Load deck and note type lists */
async function refreshAnkiMeta(force = false): Promise<void> {
  const s = getSettings();
  if (!s.ankiConnectUrl) return;
  if (!force && state.metaUrl === s.ankiConnectUrl && (state.decks.length > 0 || state.models.length > 0)) return;
  state.metaUrl = s.ankiConnectUrl;
  state.error = "";
  try {
    await ankiVersion(s.ankiConnectUrl);
    const [decks, models] = await Promise.all([fetchAnkiDecks(s), fetchAnkiModels(s)]);
    state.decks = decks;
    state.models = models;
  } catch (e) {
    state.error = errText(e);
    state.decks = [];
    state.models = [];
    log("Failed to read Anki metadata: " + state.error);
  }
}

/** Load the field list of a note type */
async function loadTemplateFields(model: string): Promise<void> {
  state.fieldsModel = model;
  state.fields = [];
  state.error = "";
  if (!model || !getSettings().ankiConnectUrl) return;
  try {
    state.fields = await fetchAnkiModelFields(getSettings(), model);
  } catch (e) {
    state.error = errText(e);
    state.fields = [];
  }
}

// ---------- 3. Trigger and display ----------
function renderTriggerSection(doc: Document, host: HTMLElement, s: Pick2ankiSettings): void {
  host.appendChild(heading(doc, "⚡ Trigger and display"));
  const modeBody = addRow(host, "Trigger mode", "On selection = look up as soon as the popup appears; Manual = show a \"🔍 Look up\" button and go online only when clicked ("
    + "Zotero's popup carries no modifier key state, so this stands in for Ctrl+select)");
  modeBody.appendChild(select(doc, [["direct", "On selection"], ["ctrl", "Manual (click Look up)"]], s.triggerMode, (v) => {
    setSetting("triggerMode", v as "direct" | "ctrl");
  }));

  const wBody = addRow(host, "Popup width (px)", "Fixed width of the dictionary panel (default 400, range 240–720, never wider than the reader). "
    + "Zotero limits its popup to max-width:198px; the plugin raises that to panel width + 20px, "
    + "so this value takes effect (from the next selection)");
  wBody.appendChild(textInput(doc, String(s.popupWidth), "400", (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 240 && n <= 720) {
      setSetting("popupWidth", Math.round(n));
      setStatus(`Popup width set to ${Math.round(n)}px (applies to the next selection)`, true);
    } else {
      setStatus("Width must be a number between 240 and 720", false);
    }
  }));

  const hBody = addRow(host, "Popup max height (px)", "Upper limit of the panel height (default 260). It is also capped at 45% of the reader height "
    + "so it never covers most of the PDF; header and buttons stay visible and only definitions scroll");
  hBody.appendChild(textInput(doc, String(s.popupMaxHeight), "260", (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 120) {
      setSetting("popupMaxHeight", Math.round(n));
      setStatus(`Popup max height set to ${Math.round(n)}px (applies to the next selection)`, true);
    } else {
      setStatus("Height must be a number of at least 120", false);
    }
  }));

  const expandBody = addRow(host, "Expand to sentence", "Take the whole sentence containing the word from the current page's text layer; "
    + "falls back to the selected text when none can be determined");
  expandBody.appendChild(checkbox(doc, s.sentenceExpand, (v) => setSetting("sentenceExpand", v)));

  const citeBody = addRow(host, "Attach citation", "Adds title · authors · (year) and the zotero:// item link to the context and source fields");
  citeBody.appendChild(checkbox(doc, s.showCite, (v) => setSetting("showCite", v)));
}

// ---------- 4. Import / backup ----------
function renderMigrationSection(doc: Document, host: HTMLElement, _s: Pick2ankiSettings): void {
  host.appendChild(heading(doc, "🔁 Import / backup"));
  addRow(host, "About", "Setting keys match the Obsidian Pick2anki plugin, so you can paste the contents of "
    + "`.obsidian/plugins/pick-to-anki/data.json` below and click Import (unknown keys are ignored).");

  const outBody = addRow(host, "Export settings", "JSON text to copy and keep");
  const ta = el(doc, "textarea", { attr: { readonly: "readonly" } });
  ta.value = exportSettingsJson();
  outBody.appendChild(ta);

  const inBody = addRow(host, "Import settings", "Paste data.json or JSON exported here, then click Import (overwrites matching settings)");
  const input = el(doc, "textarea", { attr: { placeholder: "{ \"onlineDictSources\": [\"youdao\"], ... }" } });
  inBody.appendChild(input);
  const status = div(doc, "zp-status");
  const btns = div(doc, "zp-btn-bar");
  btns.appendChild(button(doc, "Import", () => {
    const res = importSettingsJson(input.value);
    status.textContent = (res.ok ? "✅ " : "❌ ") + res.message;
    status.className = "zp-status " + (res.ok ? "zp-ok" : "zp-err");
    setStatus(res.message, res.ok);
    if (res.ok) rerenderAll();
  }, true));
  btns.appendChild(button(doc, "Restore defaults", () => {
    if (!confirmDialog(doc, "Restore all Pick2anki settings to their defaults?")) return;
    const defaults = resetSettings();
    status.textContent = `✅ Defaults restored (dictionaries: ${defaults.onlineDictSources.join(", ")}; Anki cards off)`;
    status.className = "zp-status zp-ok";
    setStatus("Defaults restored", true);
    rerenderAll();
  }));
  inBody.appendChild(btns);
  inBody.appendChild(status);
}

/** Confirmation (window.confirm; proceeds if unavailable) */
function confirmDialog(doc: Document, message: string): boolean {
  try {
    const win = doc.defaultView as unknown as { confirm?: (m: string) => boolean } | null;
    if (win?.confirm) return win.confirm(message);
  } catch { /* ignore */ }
  return true;
}
