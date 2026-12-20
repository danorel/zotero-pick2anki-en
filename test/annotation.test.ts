// Offline tests of "Add to Anki" on annotations: word-vs-sentence decision, tagging.
import { jsdom } from "./zotero-stub";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addAnnotationCard, addWithProgress, decideCard, onAnnotationContextMenu } from "../src/modules/annotation-card";

import { saveSettings } from "../src/modules/settings-store";
import { DEFAULT_SETTINGS } from "../src/modules/settings";

const Z = (globalThis as any).Zotero;

function annotation(text: string, tags: string[] = [], extra: object = {}) {
  const set = new Set(tags);
  return {
    key: text, annotationType: "highlight", annotationText: text, annotationComment: "",
    saved: 0,
    hasTag: (t: string) => set.has(t),
    addTag: (t: string) => set.add(t),
    async saveTx() { this.saved++; },
    ...extra,
  };
}

describe("word or sentence", () => {
  it("takes a short highlight as the word, without surrounding punctuation", () => {
    assert.deepEqual(decideCard("“strip,”", "ignored"), { word: "strip" });
    assert.deepEqual(decideCard("take  into\naccount", ""), { word: "take into account" });
  });

  it("takes the first comment token for a longer highlight", () => {
    assert.deepEqual(decideCard("We strip all the text.", "<b>strip:</b> remove"),
      { word: "strip", sentence: "We strip all the text." });
  });

  it("refuses when there is no usable word", () => {
    assert.equal(decideCard("We strip all the text.", ""), null);
    assert.equal(decideCard("We strip all the text.", "важливо"), null);
    assert.equal(decideCard("2024", ""), null);
    assert.equal(decideCard("  ", "strip"), null);
  });
});

describe("annotation card", () => {
  it("skips a tagged annotation without any request", async () => {
    let requests = 0;
    Z.HTTP.request = async () => { requests++; throw new Error("unexpected"); };
    const item = annotation("strip", ["anki"]);
    const res = await addAnnotationCard({}, item);
    assert.equal(res.ok, false);
    assert.match(res.message, /already tagged/);
    assert.equal(requests, 0);
    assert.equal(item.saved, 0);
  });

  it("offers the menu entry only for highlights and underlines with text", () => {
    const items: Record<string, object> = {
      a: annotation("strip"),
      b: annotation("", [], { annotationType: "note" }),
    };
    Z.Items.get = () => ({ libraryID: 1 });
    Z.Items.getByLibraryAndKey = (_l: number, key: string) => items[key];
    const labels = (ids: string[]) => {
      const out: string[] = [];
      onAnnotationContextMenu({ reader: { itemID: 1 }, params: { ids }, append: (e: any) => out.push(e.label) });
      return out;
    };
    assert.deepEqual(labels(["a", "b"]), ["Add to Anki"]);
    assert.deepEqual(labels(["b", "missing"]), []);
  });
});

describe("writing", () => {
  const page = `<li class="sense"><div class="def">to remove everything that is covering something, so that nothing at all is left on the surface of it; to take away a layer, a coat or a label from an object, usually by pulling or scraping it off</div></li>`;
  async function run(addError: string | null) {
    Z.Items.get = () => null;
    const item = annotation("We strip all the text.", [], { annotationComment: "strip" });
    let note: any;
    Z.HTTP.request = async (_m: string, url: string, o: { body?: string }) => {
      if (!url.includes("8765")) {
        return { status: 200, responseText: `<html><body><h1 class="headword">strip</h1><ol class="sense_single">${page}</ol></body></html>` };
      }
      const { action, params } = JSON.parse(o.body as string);
      if (action === "addNote") note = params.note;
      const result = action === "modelFieldNames" ? ["Key", "FrontContext", "Back"] : action === "canAddNotes" ? [true] : 1;
      return { status: 200, responseText: JSON.stringify({ result, error: action === "addNote" ? addError : null }) };
    };
    saveSettings({ ...DEFAULT_SETTINGS, ankiEnabled: true, ankiDeck: "d", ankiNoteType: "Wordwise",
      onlineDictSources: ["oxford"], ankiFieldMap: { wordwise_front: "FrontContext", wordwise_back: "Back" } });
    const res = await addAnnotationCard({ type: "epub" }, item);
    return { res, item, note };
  }

  it("marks the word in the highlighted sentence and tags the annotation", async () => {
    const { res, item, note } = await run(null);
    assert.ok(res.ok, res.message);
    assert.match(note.fields.FrontContext, /We <mark>strip<\/mark> all the text\./);
    assert.ok(item.hasTag("anki"));
    assert.equal(item.saved, 1);
  });

  it("tags a duplicate so that it is not tried again", async () => {
    const { res, item } = await run("cannot create note because it is a duplicate");
    assert.ok(res.ok && res.skipped, res.message);
    assert.ok(item.hasTag("anki"));
  });

  it("does not tag when Anki refuses the note", async () => {
    const { res, item } = await run("deck was not found");
    assert.equal(res.ok, false);
    assert.equal(item.hasTag("anki"), false);
  });
});

describe("toast", () => {
  const doc = jsdom.window.document;

  it("shows the final message in the reader and removes it later", async () => {
    const timers: Array<{ fn: () => void; ms: number }> = [];
    Z.getMainWindow = () => ({ setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }) });
    await addWithProgress({ _iframeWindow: { document: doc } }, annotation("strip", ["anki"]));
    const toast = doc.querySelector(".zop2a-toasts > .zop2a-toast")!;
    assert.match(toast.textContent!, /already tagged/);
    assert.ok(toast.classList.contains("zop2a-toast-err"));
    assert.deepEqual(timers.map((t) => t.ms), [8000]);
    timers[0].fn();
    assert.equal(doc.querySelector(".zop2a-toast"), null);
    assert.ok(doc.querySelector("style")!.textContent!.includes(".zop2a-toast"));
  });

  it("only logs without a reader document", async () => {
    await addWithProgress({}, annotation("strip", ["anki"]));
  });
});
