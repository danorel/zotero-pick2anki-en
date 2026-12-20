// Offline tests of "Add pending highlights to Anki": collection, filtering, summary.
import "./zotero-stub";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collectAnnotations, formatSummary, registerBatchMenus, runBatch, unusableReason } from "../src/modules/batch";

const Z = (globalThis as any).Zotero;

function ann(key: string, text: string, extra: object = {}, tags: string[] = []) {
  return {
    key, libraryID: 1, annotationType: "highlight", annotationText: text, annotationComment: "",
    hasTag: (t: string) => tags.includes(t), isAnnotation: () => true, ...extra,
  };
}

const attachment = (id: number, type: string, annotations: object[]) => ({
  id, attachmentContentType: type, isFileAttachment: () => true, getAnnotations: () => annotations,
});

describe("collecting", () => {
  it("takes PDF and EPUB attachments of a selected item, once", async () => {
    const pdf = attachment(2, "application/pdf", [ann("a", "strip")]);
    const epub = attachment(3, "application/epub+zip", [ann("b", "take off")]);
    const web = attachment(4, "text/html", [ann("c", "word")]);
    const all: Record<number, object> = { 2: pdf, 3: epub, 4: web };
    Z.Items.get = (ids: number[]) => ids.map((i) => all[i]);
    const parent = { id: 1, isRegularItem: () => true, getAttachments: () => [2, 3, 4] };
    const found = await collectAnnotations([parent, pdf, { isNote: () => true }]);
    assert.deepEqual(found.map((f) => [f.attachment.id, f.annotation.key]), [[2, "a"], [3, "b"]]);
  });
});

describe("filtering", () => {
  it("names the reason an annotation is unusable", () => {
    assert.equal(unusableReason(ann("a", "strip")), "");
    assert.equal(unusableReason(ann("a", "strip", { annotationType: "note" })), "not a highlight or underline");
    assert.equal(unusableReason(ann("a", "  ")), "no text");
    assert.equal(unusableReason(ann("a", "2024")), "not an English word or phrase");
    assert.equal(unusableReason(ann("a", "we strip all the text")), "more than 3 words and no comment");
    assert.equal(unusableReason(ann("a", "we strip all the text", { annotationComment: "слово" })),
      "comment does not start with an English word");
  });

  it("sends only pending annotations, one at a time, and counts the outcomes", async () => {
    const entries = [
      ann("new", "strip"), ann("done", "strip", {}, ["anki"]), ann("dup", "peel"),
      ann("bad", "melt"), ann("long", "we strip all the text"),
    ].map((annotation) => ({ attachment: { id: 2 }, annotation }));
    const events: string[] = [];
    const summary = await runBatch(entries, async (reader: any, item: any) => {
      events.push(`${item.key}@${reader.itemID}`);
      if (item.key === "bad") return { ok: false, message: "No definition found" };
      return { ok: true, message: "ok", skipped: item.key === "dup" };
    }, async () => { events.push("pause"); });
    assert.deepEqual(events, ["new@2", "pause", "dup@2", "pause", "bad@2"]);
    assert.equal(formatSummary(summary), [
      "Added: 1", "Skipped as duplicate: 1", "Failed: 1", "  • No definition found",
      'Already tagged "anki": 1', "Not usable: 1", "  • more than 3 words and no comment: 1",
    ].join("\n"));
  });
});

describe("menus", () => {
  it("registers both and removes them again", () => {
    const registered: any[] = [];
    const removed: string[] = [];
    Z.MenuManager = {
      registerMenu: (o: any) => { registered.push(o); return o.menuID; },
      unregisterMenu: (k: string) => { removed.push(k); },
    };
    registerBatchMenus()();
    assert.deepEqual(registered.map((o) => o.target), ["main/library/item", "main/menubar/tools"]);
    assert.equal(removed.length, 2);
    let label = "";
    registered[0].menus[0].onShowing(null, { menuElem: { setAttribute: (_n: string, v: string) => { label = v; } } });
    assert.equal(label, "Add pending highlights to Anki");
  });

  it("survives a Zotero without MenuManager", () => {
    delete Z.MenuManager;
    registerBatchMenus()();
  });
});
