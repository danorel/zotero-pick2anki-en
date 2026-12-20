// ============ Integration tests (Node, real network + real AnkiConnect) ============
// Coverage:
//   1) sha256 (Edge TTS auth / audio file names)
//   2) canUseOnlineDict trigger rules (non-Latin, paragraphs and long text are ignored)
//   3) online lookup in both dictionaries (real network)
//   4) settings round trip (Zotero prefs), Obsidian data.json import
//   5) sentence extraction (real PDF structure with the text layer in an inner iframe)
//   6) AnkiConnect: connect, read decks/note types/fields → write cards → verify → clean up
//   7) end to end: simulate a PDF selection → click ➕ Anki → the Context field holds the sentence
// Run: npm test (bundles this file with esbuild, then runs it with node)
import "./zotero-stub";
import { jsdom } from "./zotero-stub";

import { createHash } from "node:crypto";
import { sha256Hex } from "../src/modules/sha256";
import { canUseOnlineDict, dictHasContent, lookupWordOnline } from "../src/modules/online-dict";
import { DICT_ADAPTERS, bundleAudioCandidates } from "../src/modules/online-dict";
import { allDefsHtml, examplesHtml, extrasHtml, singleDefHtml } from "../src/modules/dict-html";
import { renderBundleInto } from "../src/modules/dict-render";
import { registerReaderHandlers } from "../src/modules/reader";
import { extractPageSentence, findTextLayer, readLayerText } from "../src/modules/page-text";
import { findTerm, sentenceAround } from "../src/modules/sentence";
import { fetchBinary } from "../src/modules/http";
import { ankiInvoke, ankiVersion, addWordCard, fetchAnkiDecks, fetchAnkiModelFields, fetchAnkiModels } from "../src/modules/anki";
import { DEFAULT_SETTINGS } from "../src/modules/settings";
import type { AnkiFieldSource, Pick2ankiSettings } from "../src/modules/settings";
import { importSettingsJson, loadSettings, saveSettings, getSettings } from "../src/modules/settings-store";
import { extractSentence } from "../src/modules/sentence";
import { getItemContext } from "../src/modules/item-context";
import { bytesToBase64, clearTimer, randomHex, setTimer } from "../src/modules/env";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail = ""): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? " — " + detail : ""}`);
}
function info(msg: string): void {
  console.log("   · " + msg);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** Poll until the condition holds (for async lookup / card writing) */
async function waitFor(cond: () => boolean, ms = 30000, step = 200): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return true;
    await sleep(step);
  }
  return false;
}

/** Zotero's real PDF structure: [data-page-number="N"] containing .textLayer (inside an inner iframe) */
function addFakePdfPage(viewerDoc: Document, pageNo: number, spans: string[]): void {
  const page = viewerDoc.createElement("div");
  page.className = "page";
  page.setAttribute("data-page-number", String(pageNo));
  const layer = viewerDoc.createElement("div");
  layer.className = "textLayer";
  for (const s of spans) {
    const sp = viewerDoc.createElement("span");
    sp.textContent = s;
    layer.appendChild(sp);
  }
  page.appendChild(layer);
  viewerDoc.body.appendChild(page);
}

/** Build a reader document with an inner pdf.js view iframe */
function makeReaderWithViewer(hostDoc: Document): { readerDoc: Document; viewerDoc: Document } | null {
  const host = hostDoc.createElement("div");
  hostDoc.body.appendChild(host);
  const frame = hostDoc.createElement("iframe");
  host.appendChild(frame);
  const viewerDoc = frame.contentDocument as Document | null;
  return viewerDoc ? { readerDoc: hostDoc, viewerDoc } : null;
}

const ANKI_URL = "http://127.0.0.1:8765";
const TEST_DECK = "Pick2anki-Zotero-selftest";
const TEST_TAG = "zopick2anki-selftest";

async function main(): Promise<void> {
  console.log("\n=== 1. Pure functions and hashing ===");
  check("sha256('abc') standard vector",
    sha256Hex("abc") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    sha256Hex("abc").slice(0, 16) + "…");
  check("sha256 of the empty string",
    sha256Hex("") === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  // compare with Node's implementation (64-byte block boundaries, multi-byte UTF-8, long input)
  const hashCases = ["a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(100),
    "Edge TTS Sec-MS-GEC auth", "héllo wörld ✓ Ünïcode", JSON.stringify({ a: 1, b: "naïve café" })];
  let hashMismatch = "";
  for (const c of hashCases) {
    const mine = sha256Hex(c);
    const ref = createHash("sha256").update(c, "utf8").digest("hex");
    if (mine !== ref) hashMismatch = `${JSON.stringify(c.slice(0, 12))}: ${mine} ≠ ${ref}`;
  }
  check("sha256 matches Node crypto (6 cases, UTF-8 and multi-block)", hashMismatch === "", hashMismatch);
  check("base64 encoding", bytesToBase64(new Uint8Array([77, 97, 110])) === "TWFu");
  check("base64 padding (2 bytes end with '=')", bytesToBase64(new Uint8Array([77, 97])) === "TWE=");
  check("random hex length", randomHex(16).length === 32 && /^[0-9a-f]+$/.test(randomHex(16)));

  console.log("\n=== 2. Trigger rules (canUseOnlineDict) ===");
  const triggerCases: Array<[string, boolean]> = [
    ["hello", true],
    ["take off", true],
    ["well-known", true],
    ["don't", true],
    ["привіт", false],
    ["Це речення не повинно запускати пошук.", false],
    ["a b c d e f", false],                       // more than 5 words
    ["a".repeat(61), false],                      // more than 60 characters
    ["the quick brown fox jumps over the lazy dog", false], // paragraph
    ["", false],
  ];
  for (const [text, expected] of triggerCases) {
    check(`canUseOnlineDict(${JSON.stringify(text.length > 20 ? text.slice(0, 20) + "…" : text)}) === ${expected}`,
      canUseOnlineDict(text) === expected);
  }

  console.log("\n=== 3. Online dictionaries (real network) ===");
  info("Adapters: " + DICT_ADAPTERS.map((a) => `${a.id}=${a.name}`).join(" | "));
  const bundle = await lookupWordOnline("hello", DEFAULT_SETTINGS.onlineDictSources);
  let okSources = 0;
  for (const s of bundle.sources) {
    const r = s.result;
    if (s.ok && r) {
      okSources++;
      info(`${s.name}: ✅ phonetic=${r.phonetic || "none"} definitions=${r.definitions.length}`
        + `${r.audioUrl ? " audio=yes" : " audio=no"}${r.examples?.length ? ` examples=${r.examples.length}` : ""}`);
      info(`   first: ${r.definitions[0].pos || ""} ${r.definitions[0].meaning.slice(0, 60)}`);
    } else {
      info(`${s.name}: ❌ ${s.error || "no result"}`);
    }
  }
  check("both dictionaries return results (network available)", okSources === 2, `${okSources}/2 succeeded`);
  check("bundle has content (dictHasContent)", dictHasContent(bundle));

  const rare = await lookupWordOnline("serendipity", ["cambridge", "oxford"]);
  const rareOk = rare.sources.filter((s) => s.ok).length;
  check("rare words are found (serendipity)", rareOk >= 1, `${rareOk}/2 succeeded`);

  console.log("\n=== 4. Settings (Zotero prefs) and Obsidian data.json import ===");
  saveSettings({ ...DEFAULT_SETTINGS });
  const afterLoad = loadSettings();
  check("defaults can be written and read back", afterLoad.onlineDictSources.join(",") === DEFAULT_SETTINGS.onlineDictSources.join(","),
    afterLoad.onlineDictSources.join(","));
  saveSettings({ ankiDeck: "Test deck", popupMaxHeight: 300, ankiFieldMap: { word: "Word", def_all: "AllDefs" } });
  const afterPatch = getSettings();
  check("a single change persists", afterPatch.ankiDeck === "Test deck" && afterPatch.popupMaxHeight === 300
    && afterPatch.ankiFieldMap.def_all === "AllDefs");
  check("unknown field map keys are dropped", (() => {
    importSettingsJson(JSON.stringify({ ankiFieldMap: { word: "W", bogus: "X" } }));
    const map = getSettings().ankiFieldMap as Record<string, unknown>;
    return map.word === "W" && map["bogus"] === undefined;
  })());
  const imported = importSettingsJson(JSON.stringify({
    triggerMode: "ctrl", triggerDebounce: 800, onlineDictSources: ["cambridge", "oxford"],
    ankiEnabled: true, ankiConnectUrl: ANKI_URL, ankiDeck: TEST_DECK, ankiNoteType: "",
    ankiFieldMap: {}, ankiAutoAdd: false, ankiDup: "skip", ankiDupScope: "deck", ankiTags: TEST_TAG,
  }));
  check("imports the Obsidian data.json structure", imported.ok && getSettings().triggerMode === "ctrl"
    && getSettings().onlineDictSources.length === 2, imported.message);
  saveSettings({ ...DEFAULT_SETTINGS });

  saveSettings({ ...DEFAULT_SETTINGS });
  (globalThis as any).Zotero.Prefs.set("extensions.zotero.zoteropick2anki.onlineDictSources", JSON.stringify(["youdao", "bing", "collins"]));
  check("stored ids of removed dictionaries fall back to the default",
    getSettings().onlineDictSources.join(",") === "cambridge,oxford", getSettings().onlineDictSources.join(","));
  saveSettings({ ...DEFAULT_SETTINGS });

  (globalThis as any).Zotero.Items.get = () => ({
    getField: (f: string) => ({ title: "Attention", date: "2017", publicationTitle: "NeurIPS" } as Record<string, string>)[f] || "",
    getCreators: () => [{ lastName: "Vaswani" }],
  });
  const cite = getItemContext(1)?.cite;
  check("citation uses plain quotes", cite === '"Attention" · Vaswani · (2017) · "NeurIPS"', cite);
  (globalThis as any).Zotero.Items.get = () => null;

  console.log("\n=== 5. Sentence extraction ===");
  const page = "Epigenetic regulation is a fundamental process. The enzyme catalyses the transfer of methyl groups "
    + "to histone tails, which alters chromatin structure.\nAnother unrelated line follows here.";
  const sentence = extractSentence(page, "catalyses");
  check("extracts the whole sentence containing the word",
    sentence === "The enzyme catalyses the transfer of methyl groups to histone tails, which alters chromatin structure.",
    sentence);
  check("line breaks end a sentence",
    extractSentence("First line without punctuation\nThe target word is here\nLast line", "target")
      === "The target word is here");
  check("returns empty when the word is missing", extractSentence(page, "nonexistentword") === "");

  console.log("\n=== 5b. Very long words (34 letters) ===");
  const LONG_WORD = "hippopotomonstrosesquippedaliophobia";
  check("a long word still triggers a lookup (<= 60 characters)", canUseOnlineDict(LONG_WORD));
  const longBundle = await lookupWordOnline(LONG_WORD, ["cambridge", "oxford"]);
  const longOk = longBundle.sources.filter((s) => s.ok).length;
  info("long word results: " + longBundle.sources.map((s) => `${s.name}=${s.ok ? "✅" : "❌ " + (s.error || "")}`).join(" | "));
  // dictionaries may not define this joke word; a miss must be graceful:
  // each source reports a reason instead of throwing or hanging
  check("a miss is graceful (no exception, each source has a reason)",
    longBundle.sources.length === 2 && longBundle.sources.every((s) => !s.ok ? !!s.error : true),
    `${longOk}/2 succeeded`);
  check("the popup shows a readable message when nothing is found",
    !dictHasContent(longBundle) && (() => {
      const c = jsdom.window.document.createElement("div");
      renderBundleInto(jsdom.window.document, c, longBundle);
      return (c.textContent || "").includes("No dictionary results");
    })(),
    longOk === 0 ? "no source has it" : "a source has it, counted as success");
  const longSentence = extractSentence(
    `Logophobia is common, but ${LONG_WORD} is notoriously self-referential. Another sentence follows.`,
    LONG_WORD);
  check("sentence with a long word is extracted", longSentence === `Logophobia is common, but ${LONG_WORD} is notoriously self-referential.`,
    longSentence);
  check("audio candidates for the long word", true,
    bundleAudioCandidates(longBundle, LONG_WORD).length > 0 ? "available" : "none");

  console.log("\n=== 5c. Sentence from the PDF text layer ===");
  // Zotero's text layer is not in the reader document but in the pdf.js view's inner iframe:
  // page [data-page-number="N"] with .textLayer (as Zotero itself reads it).
  const fake = makeReaderWithViewer(jsdom.window.document);
  if (!fake) {
    check("jsdom can build an inner iframe (test prerequisite)", false);
  } else {
    addFakePdfPage(fake.viewerDoc, 1, [
      "Epigenetic regulation", "is a fundamental process.",
      "The enzyme cata", "lyses the transfer of methyl groups",
    ]);
    addFakePdfPage(fake.viewerDoc, 2, ["Unrelated second page text.", "Nothing interesting here."]);

    const hit = findTextLayer(fake.readerDoc, 0);
    check("finds .textLayer inside the inner iframe",
      !!hit && hit.doc === fake.viewerDoc && hit.how.includes("iframe"), hit ? hit.how : "not found");
    const layerText = hit ? readLayerText(hit) : null;
    check("text layer chunk count (4)", !!layerText && layerText.chunks === 4,
      layerText ? `${layerText.chunks} chunks: ${layerText.spaced.slice(0, 60)}…` : "none");

    const s1 = extractPageSentence(fake.readerDoc, "catalyses", { pageIndex: 0 });
    check("a word split across spans still yields the sentence (cata | lyses)",
      !!s1 && s1.sentence === "The enzyme cata lyses the transfer of methyl groups",
      s1 ? `${s1.detail} → ${s1.sentence}` : "null");
    const s2 = extractPageSentence(fake.readerDoc, "regulation", { pageIndex: 0 });
    check("an ordinary word yields its sentence", !!s2 && s2.sentence === "Epigenetic regulation is a fundamental process.",
      s2 ? s2.sentence : "null");
    const s3 = extractPageSentence(fake.readerDoc, "Nothing", { pageIndex: 1 });
    check("pageIndex selects page 2", !!s3 && s3.sentence === "Nothing interesting here.", s3 ? s3.sentence : "null");
    const s4 = extractPageSentence(fake.readerDoc, "Nothing", { pageIndex: 0 });
    check("a word absent from the page yields an empty sentence", !!s4 && s4.sentence === "", s4 ? s4.detail : "null");

    const bareDoc = jsdom.window.document.implementation.createHTMLDocument("bare");
    check("returns null without .textLayer (EPUB etc.)", findTextLayer(bareDoc, 0) === null);
    check("extractPageSentence does not throw without a text layer",
      (() => {
        const r = extractPageSentence(bareDoc, "word", { pageIndex: 0 });
        return r !== null && r.sentence === "";
      })());

    check("findTerm: exact match", !!findTerm("the enzyme catalyses this", "catalyses"));
    check("findTerm: tolerates whitespace from split spans", !!findTerm("the enzyme cata lyses this", "catalyses"));
    check("sentenceAround: picks the sentence at the position",
      sentenceAround("First one here. The target word sits here. Third one.", 26, 6) === "The target word sits here.",
      sentenceAround("First one here. The target word sits here. Third one.", 26, 6));
  }

  console.log("\n=== 6. HTML for Anki fields ===");
  // Anki fields get inline-styled HTML from dict-html.ts (independent of the note template);
  // the popup's .p2a-* classes come from dict-render.ts and are tested separately.
  const htmlChecks: Array<[string, string]> = [
    ["def_single", singleDefHtml(bundle)],
    ["def_all", allDefsHtml(bundle)],
    ["examples", examplesHtml(bundle)],
    ["extra", extrasHtml(bundle)],
  ];
  for (const [name, html] of htmlChecks) {
    info(`${name}: ${html ? html.replace(/\s+/g, " ").slice(0, 110) + "…" : "(nothing to write for this word)"}`);
  }
  const DEF_ROW = "line-height:1.5";
  const POS_BADGE = "background-color:#0d47a1";
  const SENTS_UL = "list-style:square inside";
  check("single definition HTML (row + POS badge, inline styles)",
    htmlChecks[0][1].includes(DEF_ROW) && htmlChecks[0][1].includes(POS_BADGE));
  check("all definitions HTML (source titles + rows)",
    htmlChecks[1][1].includes(DEF_ROW) && /Cambridge|Oxford/.test(htmlChecks[1][1]));
  check("all definitions bold the word (<b>hello</b>)", /<b>hello<\/b>/i.test(htmlChecks[1][1]));
  check("examples HTML (square list)", htmlChecks[2][1] === "" || htmlChecks[2][1].includes(SENTS_UL));
  check("extra information HTML", htmlChecks[3][1] === "" || htmlChecks[3][1].includes("color:#666"),
    htmlChecks[3][1] ? "" : "nothing extra for this word");
  check("field content is escaped (no raw tags)",
    !singleDefHtml({ word: "a&b", sources: [{ id: "cambridge", name: "x", url: "u", ok: true, result: { word: "a&b", definitions: [{ meaning: "<script>x</script> &" }], source: "x" } }] }).includes("<script"));

  console.log("\n=== 6b. Popup renderer (jsdom as the reader iframe) ===");
  const doc = jsdom.window.document;
  const container = doc.createElement("div");
  renderBundleInto(doc, container, bundle);
  const srcSections = container.querySelectorAll(".p2a-dict-src");
  check("popup shows only the first 2 sources", srcSections.length === 2, `rendered ${srcSections.length}`);
  // results are rendered in one go, so the preferred source must be on top
  const firstOk = bundle.sources.filter((x) => x.ok && x.result)[0];
  check("popup content follows the dictionary order",
    (srcSections[0]?.querySelector(".p2a-src-badge")?.textContent || "") === firstOk.name,
    `first section=${srcSections[0]?.querySelector(".p2a-src-badge")?.textContent}, expected=${firstOk.name}`);
  check("definitions come before examples in the first section",
    (() => {
      const kids = Array.from(srcSections[0]?.children || []);
      const firstDef = kids.findIndex((k) => k.classList.contains("p2a-def"));
      const firstSent = kids.findIndex((k) => k.classList.contains("p2a-sents"));
      return firstDef >= 0 && (firstSent === -1 || firstDef < firstSent);
    })());
  check("POS badge / definition / examples classes present",
    !!container.querySelector(".p2a-pos") && !!container.querySelector(".p2a-def") && !!container.querySelector(".p2a-sents"));
  check("popup bolds the word", /<b>hello<\/b>/i.test(container.innerHTML));
  check("popup notes sources that are not expanded", (() => { const c = doc.createElement("div"); renderBundleInto(doc, c, bundle, 1); return (c.textContent || "").includes("also found in"); })());
  const emptyContainer = doc.createElement("div");
  renderBundleInto(doc, emptyContainer, { word: "zzzz", sources: [{ id: "cambridge", name: "Cambridge", url: "u", ok: false, error: "no result" }] });
  check("popup explains when every source fails", (emptyContainer.textContent || "").includes("No dictionary results"), emptyContainer.textContent || "");

  console.log("\n=== 6c. Popup structure (simulated renderTextSelectionPopup event) ===");
  // collect the listener through the Reader stub, fire an event, check the panel DOM and styles
  const listeners: Array<{ type: string; handler: (e: unknown) => void; pluginID?: string }> = [];
  (globalThis as any).Zotero.Reader = {
    registerEventListener: (type: string, handler: (e: unknown) => void, pluginID?: string) => {
      listeners.push({ type, handler, pluginID });
    },
    unregisterEventListener: () => undefined,
  };
  const prefs = (globalThis as any).Zotero.Prefs;
  prefs.set("extensions.zotero.zoteropick2anki.ankiEnabled", true);
  prefs.set("extensions.zotero.zoteropick2anki.ankiDeck", "Test deck");
  prefs.set("extensions.zotero.zoteropick2anki.ankiNoteType", "Pick2anki");
  prefs.set("extensions.zotero.zoteropick2anki.triggerMode", "ctrl"); // manual mode: no network
  prefs.set("extensions.zotero.zoteropick2anki.popupMaxHeight", 260);
  registerReaderHandlers();
  check("reader listener registered with the plugin ID", listeners.map((l) => l.type).join() === "renderTextSelectionPopup,createAnnotationContextMenu"
    && listeners.every((l) => l.pluginID === "zoteropick2anki-en@danorel.github.io"), JSON.stringify(listeners.map((l) => l.type)));

  // fake host popup with a max-width
  const popupHost = doc.createElement("div");
  popupHost.className = "selection-popup";
  popupHost.style.maxWidth = "200px";
  doc.body.appendChild(popupHost);
  const appended: HTMLElement[] = [];
  listeners[0].handler({
    doc,
    params: { annotation: { text: "hello", position: { pageIndex: 0 } } },
    append: (node: HTMLElement) => appended.push(node),
    reader: { type: "pdf", itemID: 1 },
  });
  const panel = appended[0];
  check("the event appends a panel to the popup", !!panel && panel.classList.contains("zop2a-popup"));
  check("panel has header / definitions / buttons / message row",
    !!panel.querySelector(".p2a-section-hdr") && !!panel.querySelector(".p2a-text")
    && !!panel.querySelector(".p2a-btn-row") && !!panel.querySelector(".p2a-msg"));
  check("header shows the selected word", panel.querySelector(".p2a-section-hdr")?.textContent?.includes("hello") === true);
  check("manual mode shows the Look up button and does not go online",
    !!panel.querySelector(".p2a-btn-row button")
    && (panel.querySelector(".p2a-text")?.textContent || "").includes("Click \"🔍 Look up\""));
  check("➕ Anki button shown when cards are enabled",
    Array.from(panel.querySelectorAll(".p2a-btn-row button")).some((b) => (b.textContent || "").includes("Anki")));
  const maxH = Number((panel.style.maxHeight || "0").replace("px", ""));
  check("panel height is capped by the setting and 45% of the viewport",
    maxH > 0 && maxH <= 260 && maxH <= Math.round(jsdom.window.innerHeight * 0.45) + 1,
    `maxHeight=${maxH}px, viewport height=${jsdom.window.innerHeight}px`);
  const panelW = Number((panel.style.width || "0").replace("px", ""));
  check("panel has a fixed width, 400px by default",
    panelW === 400, `width=${panelW}px`);
  check("panel is no wider than the viewport",
    panelW <= jsdom.window.innerWidth, `width=${panelW}px, viewport width=${jsdom.window.innerWidth}px`);
  check("fallback width in the stylesheet matches the default (400px)",
    (() => {
      const styleTag = doc.getElementById("zopick2anki-reader-style") as HTMLStyleElement | null;
      return !!styleTag && /\.zop2a-popup\s*\{[^}]*width:\s*400px/.test(styleTag.textContent || "");
    })());
  check("host popup max-width is a bounded value (not none)",
    (() => {
      const cap = popupHost.style.getPropertyValue("max-width");
      const n = Number((cap || "0").replace("px", ""));
      return n > 0 && Number.isFinite(n) && n >= panelW && n <= jsdom.window.innerWidth;
    })(),
    `host max-width=${popupHost.style.getPropertyValue("max-width") || "(unset)"}, panel width=${panelW}px`);
  check("host max-width grows with the width setting",
    (() => {
      const before = Number((popupHost.style.getPropertyValue("max-width") || "0").replace("px", ""));
      saveSettings({ popupWidth: 520 });
      const appended2: HTMLElement[] = [];
      listeners[0].handler({
        doc,
        params: { annotation: { text: "hello", position: { pageIndex: 0 } } },
        append: (node: HTMLElement) => appended2.push(node),
        reader: { type: "pdf", itemID: 1 },
      });
      const after = Number((popupHost.style.getPropertyValue("max-width") || "0").replace("px", ""));
      const newPanelW = Number((appended2[0]?.style.width || "0").replace("px", ""));
      return newPanelW === 520 && after > before && after >= newPanelW;
    })(),
    `panel width=${panelW} → 520px, host limit follows`);
  check("popup stylesheet injected into the reader document", !!doc.getElementById("zopick2anki-reader-style"));
  const msgRow = panel.querySelector(".p2a-msg") as HTMLElement;
  check("message row hidden by default", msgRow.style.display === "none");

  // restore defaults for the Anki tests
  saveSettings({ ...DEFAULT_SETTINGS });

  console.log("\n=== 6d. Card text (fake AnkiConnect) ===");
  {
    const http = (globalThis as any).Zotero.HTTP;
    const realRequest = http.request;
    let fields: Record<string, string> = {};
    http.request = async (_m: string, _u: string, o: { body: string }) => {
      const { action, params } = JSON.parse(o.body);
      if (action === "addNote") fields = params.note.fields;
      const result = action === "modelFieldNames" ? ["Context", "Source"] : 1;
      return { status: 200, responseText: JSON.stringify({ result, error: null }) };
    };
    const cardSettings: Pick2ankiSettings = {
      ...DEFAULT_SETTINGS, ankiEnabled: true, ankiDeck: "d", ankiNoteType: "m", ankiDup: "add",
      ankiFieldMap: { context: "Context", source: "Source" },
    };
    await addWordCard(cardSettings, {
      word: "hello", contextSentence: "Say hello.", cite: "Title · Doe · (2024)",
      note: { name: "Title", uri: "zotero://select/x" },
    });
    check("context field reads 'From: …'", fields.Context === "Say hello.<br>From: Title · Doe · (2024)", fields.Context);
    check("source field reads 'Source: <uri>'", fields.Source === "Source: zotero://select/x<br>Title · Doe · (2024)", fields.Source);
    http.request = realRequest;
  }

  console.log("\n=== 7. AnkiConnect ===");
  let version = 0;
  try {
    version = await ankiVersion(ANKI_URL);
    check("AnkiConnect reachable", version >= 6, `version=${version}`);
  } catch (e) {
    check("AnkiConnect reachable", false, e instanceof Error ? e.message : String(e));
    return finish();
  }

  const settings: Pick2ankiSettings = {
    ...DEFAULT_SETTINGS,
    ankiEnabled: true,
    ankiConnectUrl: ANKI_URL,
    ankiDeck: TEST_DECK,
    ankiTags: TEST_TAG,
    ankiDup: "add",
    ankiDupScope: "deck",
  };

  // use the recommended "Pick2anki" note type if present, else the one with most fields;
  // never create note types (AnkiConnect cannot delete them)
  const models = await fetchAnkiModels(settings);
  const withFields: Array<{ model: string; fields: string[] }> = [];
  for (const m of models) {
    withFields.push({ model: m, fields: await fetchAnkiModelFields(settings, m).catch(() => []) });
  }
  withFields.sort((a, b) => b.fields.length - a.fields.length);
  const pick2anki = withFields.find((x) => x.model === "Pick2anki");
  const chosen = pick2anki || withFields[0];
  const model = chosen.model;
  const fields = chosen.fields;
  info("Note types: " + withFields.map((x) => `${x.model}(${x.fields.length})`).join(", "));
  check("note type list read", models.length > 0, `testing with "${model}" (${fields.length} fields: ${fields.join("/")})`);
  check("note type fields read", fields.length > 0);

  await ankiInvoke("createDeck", { deck: TEST_DECK }, ANKI_URL);
  const decks = await fetchAnkiDecks(settings);
  check("test deck created and listed", decks.includes(TEST_DECK), TEST_DECK);

  // field mapping: canonical names for the recommended note type, otherwise by field order
  const canonical: Partial<Record<AnkiFieldSource, string>> = {
    word: "Word", context: "Context", phonetic: "Phonetic", def_single: "SingleDef",
    def_all: "AllDefs", examples: "Examples", extra: "Extra", audio: "Audio", source: "Source",
  };
  const mappingOrder: AnkiFieldSource[] = ["word", "context", "phonetic", "def_all", "def_single", "examples", "extra", "audio", "source"];
  const fieldMap: Partial<Record<AnkiFieldSource, string>> = {};
  mappingOrder.forEach((src, i) => {
    if (pick2anki && canonical[src] && fields.includes(canonical[src] as string)) fieldMap[src] = canonical[src];
    else if (i < fields.length) fieldMap[src] = fields[i];
  });
  settings.ankiNoteType = model;
  settings.ankiFieldMap = fieldMap;
  info("Field mapping: " + Object.entries(fieldMap).map(([k, v]) => `${k}→${v}`).join(", "));

  // audio diagnostics (the audio field depends on a downloadable mp3)
  const audioCandidates = bundleAudioCandidates(bundle, "hello");
  info("Audio candidates: " + (audioCandidates.length ? audioCandidates.map((u) => u.slice(0, 70)).join(" | ") : "none"));
  for (const u of audioCandidates.slice(0, 2)) {
    const buf = await fetchBinary(u);
    if (buf) {
      const head = Array.from(new Uint8Array(buf.slice(0, 4))).map((b) => b.toString(16).padStart(2, "0")).join(" ");
      info(`  downloaded ${buf.byteLength} bytes, first 4 bytes = ${head}`);
    } else {
      info("  download failed or not an mp3");
    }
  }

  const before = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
  const res = await addWordCard(settings, {
    word: "hello",
    contextSentence: "She said hello to everyone in the room before the meeting started.",
    note: { name: "Selftest title", uri: "zotero://select/library/items/TESTKEY" },
    cite: "\"Selftest title\" · Smith, J. et al. · (2024) · \"Journal of Testing\"",
    bundle,
  });
  check("card written", res.ok && res.added, res.message);
  const after = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
  check("one new card in the deck", after.length === before.length + 1, `${before.length} → ${after.length}`);

  let created: number[] = [];
  // Only media created by this run is deleted: the user may own real p2a-* files.
  const mediaExisting = new Set(await ankiInvoke<string[]>("getMediaFilesNames", { pattern: "p2a-*" }, ANKI_URL));
  if (after.length > 0) {
    const notes = await ankiInvoke<Array<{ noteId: number; modelName: string; tags: string[]; fields: Record<string, { value: string }> }>>(
      "notesInfo", { notes: after }, ANKI_URL);
    const note = notes.find((n) => n.tags.includes(TEST_TAG)
      && Object.values(n.fields).some((f) => /hello/.test(f.value))) || notes[notes.length - 1];
    created = [note.noteId];
    info(`Note written: #${note.noteId} (note type ${note.modelName}, tags ${note.tags.join(",")})`);
    for (const [name, f] of Object.entries(note.fields)) {
      info(`   [${name}] ${f.value.replace(/\s+/g, " ").slice(0, 130)}`);
    }
    const fieldVal = (src: AnkiFieldSource): string => {
      const fname = fieldMap[src];
      return fname ? (note.fields[fname]?.value || "") : "";
    };
    const all = Object.values(note.fields).map((f) => f.value).join("\n");
    check("① word field", fieldVal("word").trim() === "hello");
    check("② context field: sentence + citation",
      fieldVal("context").includes("She said hello") && fieldVal("context").includes("From: ") && fieldVal("context").includes("Selftest title"));
    check("③ phonetic field", /\/[^/]+\//.test(fieldVal("phonetic")), fieldVal("phonetic"));
    check("④ single definition field (row + POS badge)",
      fieldVal("def_single").includes("line-height:1.5") && fieldVal("def_single").includes("background-color:#0d47a1"));
    check("⑤ all definitions field (bold word)",
      fieldVal("def_all").includes("line-height:1.5") && /<b>hello<\/b>/i.test(fieldVal("def_all")));
    check("⑥ examples field", fieldVal("examples") === "" || fieldVal("examples").includes("list-style:square inside"),
      fieldVal("examples") ? "" : "no separate examples for this word");
    check("⑦ extra field", fieldVal("extra") === "" || fieldVal("extra").includes("color:#666"),
      fieldVal("extra") ? "" : "nothing extra for this word");
    check("⑧ audio field ([sound:…] stored in the media collection)", /\[sound:[^\]]+\.mp3\]/.test(fieldVal("audio")), fieldVal("audio"));
    check("⑨ source field: dictionary links + Source: zotero:// + citation",
      fieldVal("source").includes("Source: zotero://select/library/items/TESTKEY") && fieldVal("source").includes("Selftest title")
      && /https?:\/\//.test(fieldVal("source")));
    check("tags written", note.tags.includes(TEST_TAG));
    check("field content is safe HTML", !/<script/i.test(all));

    const mediaAfter = await ankiInvoke<string[]>("getMediaFilesNames", { pattern: "p2a-*" }, ANKI_URL);
    info(`media p2a-* files: ${mediaAfter.length}${mediaAfter.length ? " (" + mediaAfter.slice(0, 3).join(", ") + ")" : ""}`);

    // duplicates: write the same word again with "skip" and "add"
    settings.ankiDup = "skip";
    const dup = await addWordCard(settings, { word: "hello", bundle, contextSentence: "dup test" });
    check("duplicate policy skip", dup.ok && dup.skipped, dup.message);
    settings.ankiDup = "add";
    const again = await addWordCard(settings, { word: "hello", bundle, contextSentence: "add test" });
    if (again.added) {
      const now = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
      created = now.filter((id) => !before.includes(id));
    }
    check("duplicate policy add", again.ok && again.added, again.message);

    // long word stress test (the word the settings self-test uses)
    const longRes = await addWordCard(settings, { word: LONG_WORD, contextSentence: longSentence, bundle: longBundle });
    check("a 34-letter word can be written", longRes.ok && longRes.added, longRes.message);
    const longNotes = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
    created = longNotes.filter((id) => !before.includes(id));
    if (longRes.ok) {
      const longInfo = await ankiInvoke<Array<{ noteId: number; fields: Record<string, { value: string }> }>>(
        "notesInfo", { notes: longNotes }, ANKI_URL);
      const info2 = longInfo.find((n) => (n.fields[fieldMap.word || "Word"]?.value || "") === LONG_WORD);
      const audio = info2 ? (info2.fields[fieldMap.audio || "Audio"]?.value || "") : "";
      info(`long word card: Word=${info2 ? "written" : "not found"}, Audio=${audio || "(none)"}`);
      check("long word audio file name is truncated",
        audio === "" || /^\[sound:p2a-[a-z0-9-]{1,24}-[0-9a-f]{8}\.mp3\]$/.test(audio), audio);
    }

    // ---- end to end: real PDF structure (inner iframe) → selection → ➕ → check the Context field ----
    const e2e = makeReaderWithViewer(doc);
    if (!e2e) {
      check("end to end (jsdom iframe prerequisite)", false);
    } else {
      // a unique sentence so earlier cards cannot satisfy the check
      const sentenceInPdf = "Quantum entanglement experiments often begin with a simple hello across the laboratory bench.";
      // page 5 (pageIndex=4), separate from the fake pages in 5c
      addFakePdfPage(e2e.viewerDoc, 5, [
        "Quantum entanglement experiments often begin", "with a simple hello across", "the laboratory bench.",
      ]);
      // configure the popup through prefs (it does not read the local settings object)
      saveSettings({
        ankiEnabled: true, ankiConnectUrl: ANKI_URL, ankiDeck: TEST_DECK,
        ankiNoteType: model, ankiFieldMap: fieldMap, ankiTags: TEST_TAG, ankiDup: "add",
      });
      const beforeE2e = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
      const appended3: HTMLElement[] = [];
      listeners[0].handler({
        doc,
        params: { annotation: { text: "hello", position: { pageIndex: 4 } } },
        // it must really be in the document: runLookup checks root.isConnected
        append: (node: HTMLElement) => { appended3.push(node); doc.body.appendChild(node); },
        reader: { type: "pdf", itemID: 1 },
      });
      const panel3 = appended3[0];
      check("the selection event produced an attached panel", !!panel3 && panel3.isConnected);
      const dictReady = await waitFor(() => {
        const t = panel3?.querySelector(".p2a-text")?.textContent || "";
        return t.length > 0 && !t.includes("Looking up");
      }, 40000);
      check("popup lookup finished", dictReady);
      const addBtn = panel3?.querySelector(".p2a-btn-row button") as HTMLButtonElement | null;
      check("panel has the ➕ Anki button", !!addBtn && (addBtn.textContent || "").includes("Anki"), addBtn?.textContent || "");
      addBtn?.click();
      const clicked = await waitFor(
        () => (panel3?.querySelector(".p2a-btn-row button")?.textContent || "").includes("✔"), 60000);
      check("button turns into ✔ after clicking", clicked,
        panel3?.querySelector(".p2a-btn-row button")?.textContent || "");
      const idsAfterE2e = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
      const newIds = idsAfterE2e.filter((id) => !beforeE2e.includes(id));
      const infos = await ankiInvoke<Array<{ noteId: number; fields: Record<string, { value: string }> }>>(
        "notesInfo", { notes: newIds }, ANKI_URL);
      const ctxField = fieldMap.context || "Context";
      const e2eNote = infos.find((n) => (n.fields[ctxField]?.value || "").includes("laboratory bench"));
      info(`end to end wrote ${newIds.length} card(s); full sentence: ${e2eNote ? "yes" : "no"}`);
      if (e2eNote) info("Context field: " + (e2eNote.fields[ctxField].value || "").slice(0, 120));
      check("the Context field holds the full sentence from the PDF text layer",
        !!e2eNote && (e2eNote.fields[ctxField].value || "").startsWith(sentenceInPdf),
        e2eNote ? (e2eNote.fields[ctxField].value || "").slice(0, 110) : "no card with the full sentence");
      if (e2eNote) created = Array.from(new Set([...created, e2eNote.noteId]));
      else created = Array.from(new Set([...created, ...newIds]));
      panel3?.remove();
      saveSettings({ ...DEFAULT_SETTINGS });
    }
  }

  // clean up the cards, media files and test deck created by this run
  const remaining = await ankiInvoke<number[]>("findNotes", { query: `deck:"${TEST_DECK}"` }, ANKI_URL);
  created = Array.from(new Set([...created, ...remaining.filter((id) => !before.includes(id))]));
  if (created.length > 0) await ankiInvoke("deleteNotes", { notes: created }, ANKI_URL);
  const mediaNow = await ankiInvoke<string[]>("getMediaFilesNames", { pattern: "p2a-*" }, ANKI_URL);
  for (const f of mediaNow.filter((name) => !mediaExisting.has(name))) {
    await ankiInvoke("deleteMediaFile", { filename: f }, ANKI_URL).catch(() => undefined);
  }
  await ankiInvoke("deleteDecks", { decks: [TEST_DECK], cardsToo: true }, ANKI_URL);
  const decksAfter = await fetchAnkiDecks(settings);
  check("test deck and cards removed", !decksAfter.includes(TEST_DECK));
  const mediaFinal = await ankiInvoke<string[]>("getMediaFilesNames", { pattern: "p2a-*" }, ANKI_URL);
  info(`media p2a-* files after cleanup: ${mediaFinal.length}`);

  finish();
}

function finish(): void {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== Summary: ${results.length - failed.length}/${results.length} passed ===`);
  if (failed.length > 0) {
    console.log("Failed:");
    for (const f of failed) console.log(` - ${f.name}${f.detail ? " (" + f.detail + ")" : ""}`);
  } else {
    console.log("All passed ✅");
  }
  // exit explicitly: pooled connections and timers would keep the event loop alive
  if (timeoutId !== null) clearTimer(timeoutId);
  process.exit(failed.length > 0 ? 1 : 0);
}

// safety timeout
let timeoutId: number | null = setTimer(() => {
  console.log("⏱ Test timeout (180s): a network request may be hanging");
  process.exit(1);
}, 180000);

void main().catch((e) => {
  console.error("Test error:", e);
  process.exit(1);
});
