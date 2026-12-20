// ============ Adapter: Cambridge Dictionary (English definitions + examples, best-effort HTML) ============
import type { DictAdapter, DictDefinition, DictResult } from "./dict-types";
import { ONLINE_DICT_NAMES } from "./settings";
import { absUrl, clean, fetchText, posPretty, joinPhonetic, parseHtml, slugify } from "./dict-utils";

const entryUrl = (word: string) => `https://dictionary.cambridge.org/dictionary/english/${slugify(word)}`;

export const cambridgeAdapter: DictAdapter = {
  id: "cambridge",
  name: ONLINE_DICT_NAMES.cambridge,
  sourceUrlFor: entryUrl,
  async lookup(word) {
    try {
      const html = await fetchText(entryUrl(word));
      return parseToDict(word, html);
    } catch (e) {
      console.warn("[pick2anki] Cambridge lookup failed for:", word, e instanceof Error ? e.message : String(e));
      return null;
    }
  },
};

function parseToDict(word: string, html: string): DictResult | null {
  const doc = parseHtml(html);
  if (doc.querySelector("title")?.textContent?.includes("doesn't have a definition")) return null;

  // phonetics + audio (.pron.dpron and audio source inside the us / uk containers)
  let ukPron = "", usPron = "";
  const ukAudio: string[] = [];
  const usAudio: string[] = [];
  for (const el of Array.from(doc.querySelectorAll(".pron.dpron"))) {
    const holder = el.closest?.('[class~="uk"], [class~="us"]');
    if (!holder) continue;
    const ipa = el.querySelector(".ipa");
    const raw = clean(ipa?.textContent || "");
    if (!raw) continue;
    // the <audio> element is a sibling of .pron, so search the whole uk/us container
    const src = holder.querySelector('source[type="audio/mpeg"], [data-src-mp3]');
    const au = src ? absUrl(src.getAttribute("src") || src.getAttribute("data-src-mp3") || "", entryUrl(word)) : undefined;
    if (holder.classList.contains("uk")) {
      ukPron = ukPron || raw;
      if (au) ukAudio.push(au);
    } else if (holder.classList.contains("us")) {
      usPron = usPron || raw;
      if (au) usAudio.push(au);
    }
  }
  const phonetic = ukPron || usPron ? joinPhonetic(ukPron, usPron) : undefined;
  const audioUrl: DictResult["audioUrl"] = ukAudio[0] || usAudio[0]
    ? { uk: ukAudio[0], us: usAudio[0] }
    : undefined;

  // definitions: .def.ddef_d.db inside def-block
  const defs: DictDefinition[] = [];
  const seen = new Set<string>();
  for (const block of Array.from(doc.querySelectorAll(".def-block.ddef_block"))) {
    const defEl = block.querySelector(".def.ddef_d.db");
    const en = clean(defEl?.textContent || "");
    if (!en || seen.has(en.slice(0, 60))) continue;
    seen.add(en.slice(0, 60));
    const dsense = block.closest(".pr.dsense");
    // single-POS entries name it only in the entry header
    const posRaw = clean((dsense?.querySelector(".pos.dsense_pos")
      ?? block.closest(".entry-body__el, .pos-block")?.querySelector(".pos-header .pos"))?.textContent);
    const def: DictDefinition = { meaning: en };
    const pos = posPretty(posRaw);
    if (pos) def.pos = pos;
    // first example of this sense
    const ex = block.querySelector(".examp .eg, .examp");
    const exT = clean(ex?.textContent);
    if (exT) def.example = exT;
    defs.push(def);
  }
  if (defs.length === 0) return null;
  return {
    word,
    phonetic,
    audioUrl,
    definitions: defs,
    source: ONLINE_DICT_NAMES.cambridge,
    sourceUrl: entryUrl(word),
  };
}
