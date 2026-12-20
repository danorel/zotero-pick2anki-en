// Offline tests of the Wordwise card HTML, with a fake AnkiConnect.
import "./zotero-stub";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { addWordCard } from "../src/modules/anki";
import { fetchBinary } from "../src/modules/http";
import { getItemContext, toSelectUri } from "../src/modules/item-context";
import { markWord, maskWord, wordwiseBack, wordwiseFront, wordwiseReverseFront } from "../src/modules/wordwise-html";
import { ANKI_FIELD_SOURCES, DEFAULT_SETTINGS } from "../src/modules/settings";
import type { DictLookupBundle } from "../src/modules/dict-types";

const bundle = (meaning: string, extra: object = {}): DictLookupBundle => ({
  word: "strip",
  sources: [
    { id: "cambridge", name: "Cambridge", url: "u", ok: false, error: "no result" },
    { id: "oxford", name: "Oxford", url: "u", ok: true, result: {
      word: "strip", source: "Oxford", definitions: [{ meaning, pos: "verb" }], ...extra,
    } },
  ],
});
const dom = (html: string) => new JSDOM(html).window.document;

describe("markup", () => {
  it("keeps scraped markup inert", () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const doc = dom(wordwiseBack(
      { word: "strip", contextSentence: `We strip ${evil}`, cite: evil, note: { name: evil, uri: "javascript:alert(1)" } },
      bundle(evil, { phonetic: evil, examples: [{ en: evil }] }),
      "[sound:a.mp3]",
    ));
    assert.equal(doc.querySelectorAll("script, img, a, [onerror]").length, 0);
    assert.match(doc.querySelector(".lookup-definition")!.textContent!, /<script>/);
  });

  it("highlights the word and its inflections after escaping", () => {
    assert.equal(markWord("Strip <b> & stripping, stripped", "strip"),
      "<mark>Strip</mark> &lt;b&gt; &amp; stripping, stripped");
    assert.equal(markWord("It strips text", "strip"), "It <mark>strips</mark> text");
    assert.equal(markWord("cata lyses it", "catalyses"), "<mark>cata lyses</mark> it");
  });

  it("shows the sentence on the front, or only the word", () => {
    assert.equal(dom(wordwiseFront({ word: "strip", contextSentence: "We strip text." }))
      .querySelector(".wordwise-auto .card-front .context-text mark")!.textContent, "strip");
    const bare = dom(wordwiseFront({ word: "strip", contextSentence: "strip" }));
    assert.equal(bare.querySelector(".word-only .target-word")!.textContent, "strip");
    assert.equal(bare.querySelector(".context-container"), null);
  });

  it("omits empty blocks", () => {
    const doc = dom(wordwiseBack({ word: "strip", contextSentence: "strip" }, bundle("to remove")));
    assert.equal(doc.querySelector(".lookup-context, .lookup-examples, .lookup-pronunciation, .audio-button-container"), null);
    const empty = Array.from(doc.body.querySelectorAll("*")).filter((e) => !e.textContent!.trim());
    assert.deepEqual(empty, []);
  });

  it("marks acronyms and links the Zotero item", () => {
    const doc = dom(wordwiseBack(
      { word: "LLM", cite: "Title · Doe", note: { name: "Title", uri: "http://zotero.org/users/local/ab/items/K1" } }, null));
    assert.ok(doc.querySelector(".lookup-word.is-acronym"));
    assert.equal(doc.querySelector(".lookup-note a")!.getAttribute("href"), "zotero://select/library/items/K1");
    assert.equal(toSelectUri("http://zotero.org/groups/7/items/K2"), "zotero://select/groups/7/items/K2");
    assert.equal(toSelectUri("https://example.com/items/K2"), "");
  });
});

describe("definitions", () => {
  const two = (a: string, b: string): DictLookupBundle => ({
    word: "strip",
    sources: [{ id: "oxford", name: "Oxford", url: "u", ok: true, result: {
      word: "strip", source: "Oxford",
      definitions: [{ meaning: "to remove :", pos: a }, { meaning: "a long narrow piece:  ", pos: b }],
    } }],
  });
  const labels = (doc: Document) => Array.from(doc.querySelectorAll(".lookup-part-of-speech"), (e) => e.textContent);

  it("names a shared part of speech once", () => {
    const doc = dom(wordwiseBack({ word: "strip" }, two("verb", "verb")));
    assert.deepEqual(labels(doc), ["verb"]);
    assert.ok(doc.querySelector(".lookup-meta .lookup-part-of-speech"));
  });

  it("names a different part of speech on its definition", () => {
    const doc = dom(wordwiseBack({ word: "strip" }, two("verb", "noun")));
    assert.deepEqual(labels(doc), ["verb", "noun"]);
    assert.equal(doc.querySelectorAll(".lookup-definition")[1].querySelector(".lookup-part-of-speech")!.textContent, "noun");
  });

  it("drops the trailing colon", () => {
    const doc = dom(wordwiseBack({ word: "strip" }, two("verb", "verb")));
    assert.deepEqual(Array.from(doc.querySelectorAll(".lookup-definition"), (e) => e.textContent),
      ["to remove", "a long narrow piece"]);
  });
});

describe("binary download", () => {
  it("does not touch responseText, which a real XHR forbids for arraybuffers", async () => {
    (globalThis as any).Zotero.HTTP.request = async () => ({
      status: 200,
      response: new ArrayBuffer(2048),
      get responseText(): string { throw new Error("InvalidStateError"); },
    });
    assert.equal((await fetchBinary("https://audio.test/a.mp3"))?.byteLength, 2048);
  });
});

describe("item link", () => {
  it("is a zotero://select link, or absent when the URI is unknown", () => {
    const Z = (globalThis as any).Zotero;
    Z.Items.get = () => ({ getField: () => "Title", getCreators: () => [] });
    Z.URI.getItemURI = () => "http://zotero.org/users/123/items/ABCD1234";
    assert.equal(getItemContext(1)?.uri, "zotero://select/library/items/ABCD1234");
    Z.URI.getItemURI = () => "https://example.com/x";
    assert.equal(getItemContext(1)?.uri, undefined);
  });
});

describe("addWordCard", () => {
  async function write(map: Record<string, string>, audio: boolean, extra: object = {}) {
    let fields: Record<string, string> = {};
    const http = (globalThis as any).Zotero.HTTP;
    http.request = async (_m: string, url: string, o: { body?: string }) => {
      if (url.includes("audio.test")) {
        const mp3 = new Uint8Array(2048);
        mp3.set([0x49, 0x44, 0x33]);
        return { status: audio ? 200 : 404, response: mp3.buffer };
      }
      const { action, params } = JSON.parse(o.body as string);
      if (action === "addNote") fields = params.note.fields;
      const result = action === "modelFieldNames" ? ["Key", "Word", "Context", "FrontContext", "Back", "Audio", "BackDefOnly", "Reverse"] : 1;
      return { status: 200, responseText: JSON.stringify({ result, error: null }) };
    };
    const res = await addWordCard(
      { ...DEFAULT_SETTINGS, ankiEnabled: true, ankiDeck: "d", ankiNoteType: "Wordwise", ankiDup: "add", ankiFieldMap: map, ...extra },
      { word: "Strip", contextSentence: "We strip text.", bundle: bundle("to remove", { audioUrl: "https://audio.test/a.mp3" }) },
    );
    return { res, fields };
  }

  it("embeds the audio in the back and fills the Key field", async () => {
    const { res, fields } = await write({ word: "Word", wordwise_front: "FrontContext", wordwise_back: "Back" }, true);
    assert.ok(res.added, res.message);
    assert.equal(fields.Key, "strip_en_english");
    assert.match(dom(fields.Back).querySelector(".audio-button-anki")!.textContent!, /^\[sound:p2a-strip-\w+\.mp3\]$/);
  });

  it("writes the card without audio when the download fails", async () => {
    const { res, fields } = await write({ wordwise_back: "Back" }, false);
    assert.ok(res.added, res.message);
    assert.equal(dom(fields.Back).querySelector(".audio-button-container"), null);
    assert.match(res.warning ?? "", /audio unavailable: HTTP 404/);
  });

  it("keeps the plain audio field behaviour and ignores unmapped fields", async () => {
    const { fields } = await write({ word: "Word", audio: "Audio" }, true);
    assert.match(fields.Audio, /^\[sound:.+\.mp3\]$/);
    assert.deepEqual(Object.keys(fields).sort(), ["Audio", "Word"]);
  });

  const reverse = { wordwise_back: "Back", wordwise_back_def_only: "BackDefOnly", wordwise_reverse: "Reverse" };

  it("fills the reverse card fields", async () => {
    const { fields } = await write(reverse, true);
    assert.equal(fields.Reverse, "1");
    assert.equal(dom(fields.BackDefOnly).querySelector(".lookup-context-text")!.textContent, "We _____ text.");
  });

  it("leaves the reverse fields empty when the setting is off", async () => {
    const { res, fields } = await write(reverse, true, { wordwiseReverse: false });
    assert.ok(res.added, res.message);
    assert.equal(fields.BackDefOnly, undefined);
    assert.equal(fields.Reverse, undefined);
  });

  it("offers both new sources", () => {
    assert.ok(ANKI_FIELD_SOURCES.includes("wordwise_front") && ANKI_FIELD_SOURCES.includes("wordwise_back"));
  });
});

describe("masking", () => {
  const mask = (text: string, term: string) => maskWord(text, [term]).text;

  it("hides regular inflections in any case", () => {
    assert.equal(mask("Strip it. He strips, stripped and was STRIPPING.", "strip"),
      "_____ it. He _____, _____ and was _____.");
    assert.equal(mask("making tries tried", "make"), "_____ tries tried");
    assert.equal(mask("He tries; she tried to try.", "try"), "He _____; she _____ to _____.");
    assert.equal(mask("A stripe on the airstrip.", "strip"), "A stripe on the airstrip.");
  });

  it("hides phrases, together or apart", () => {
    assert.equal(mask("It takes into account and took into account.", "take into account"),
      "It _____ and took into account.");
    assert.equal(mask("They stripped off the paint.", "strip off"), "They _____ the paint.");
    assert.equal(mask("Strip the paint off.", "strip off"), "_____ the paint _____.");
  });

  it("hides a word split across PDF spans", () => {
    assert.equal(mask("It cata lyses this.", "catalyses"), "It _____ this.");
  });

  it("keeps the word out of the reverse front", () => {
    const b = bundle("to implicitly suggest something: ", {
      word: "implicitly", examples: [{ en: "She implicitly agreed." }],
    });
    const html = wordwiseReverseFront({
      word: "implicitly",
      contextSentence: "The user Implicitly approved it, implicitly.",
      cite: "Implicitly yours", note: { name: "Implicitly yours" },
    }, b);
    assert.doesNotMatch(html, /implicit/i);
    const doc = dom(html);
    assert.equal(doc.querySelector(".lookup-definition")!.textContent, "to _____ suggest something");
    assert.equal(doc.querySelector(".lookup-part-of-speech")!.textContent, "verb");
    assert.equal(doc.querySelectorAll(".lookup-definition").length, 1);
    assert.equal(doc.querySelector(".lookup-pronunciation, .audio-button-container, .lookup-examples"), null);
  });

  it("drops a sentence in which nothing could be hidden", () => {
    const doc = dom(wordwiseReverseFront({ word: "run", contextSentence: "He ran home." }, bundle("to move fast")));
    assert.equal(doc.querySelector(".lookup-context"), null);
  });

  it("escapes, and is empty without a definition", () => {
    const evil = "<img src=x onerror=alert(1)>";
    const html = wordwiseReverseFront({ word: "strip", contextSentence: `strip ${evil}` }, bundle(evil));
    assert.equal(dom(html).querySelector("img"), null);
    assert.equal(wordwiseReverseFront({ word: "strip" }, null), "");
  });
});
