// ============ Sentence extraction from the PDF text layer ============
// The Zotero PDF reader has two documents:
//   · the selection popup lives in the reader document (event.doc)
//   · the text layer lives in the pdf.js view (an inner iframe of the reader)
// so querying only event.doc finds neither .textLayer nor the selection.
//
// As Zotero's reader.js does:
//   win.document.querySelector(`[data-page-number="${pageIndex + 1}"] .textLayer`)
// i.e. annotation.position.pageIndex (0-based) picks the page's text layer.
// Without one, fall back to the selection's nearest ancestor (EPUB / snapshot).
import { findTerm, sentenceAround } from "./sentence";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A located text layer */
export interface TextLayerHit {
  doc: Document;
  layer: Element;
  /** How it was located, for logs */
  how: string;
}

/** How deep to descend into iframes (the PDF text layer is at depth 1) */
const MAX_IFRAME_DEPTH = 3;

/** Collect a document and the documents of all nested iframes */
function collectDocuments(root: Document, depth = 0, out: Document[] = []): Document[] {
  out.push(root);
  if (depth >= MAX_IFRAME_DEPTH) return out;
  let iframes: Element[] = [];
  try {
    iframes = Array.from(root.querySelectorAll("iframe"));
  } catch { iframes = []; }
  for (const frame of iframes) {
    try {
      const inner = (frame as HTMLIFrameElement).contentDocument;
      if (inner && !out.includes(inner)) collectDocuments(inner, depth + 1, out);
    } catch {
      // cross-origin iframes have no contentDocument
    }
  }
  return out;
}

/**
 * Locate the text layer.
 * @param doc        reader document from the selection event
 * @param pageIndex  0-based page (annotation.position.pageIndex); without it use the first layer
 */
export function findTextLayer(doc: Document, pageIndex?: number): TextLayerHit | null {
  const docs = collectDocuments(doc);
  // 1) by page number, as Zotero does
  if (typeof pageIndex === "number" && pageIndex >= 0) {
    for (const d of docs) {
      try {
        const layer = d.querySelector(`[data-page-number="${pageIndex + 1}"] .textLayer`);
        if (layer) {
          return { doc: d, layer, how: `[data-page-number="${pageIndex + 1}"] .textLayer (${d === doc ? "reader document" : "inner iframe"})` };
        }
      } catch { /* ignore */ }
    }
  }
  // 2) first text layer in the document
  for (const d of docs) {
    try {
      const layer = d.querySelector(".textLayer");
      if (layer) return { doc: d, layer, how: `.textLayer (${d === doc ? "reader document" : "inner iframe"})` };
    } catch { /* ignore */ }
  }
  return null;
}

/** Text of a layer, joined two ways (with spaces / as is) */
export interface LayerText {
  /** chunks joined with spaces (best for sentence splitting) */
  spaced: string;
  /** joined as is (restores words pdf.js split across spans) */
  raw: string;
  chunks: number;
  how: string;
}

/** Read the text of a layer */
export function readLayerText(hit: TextLayerHit): LayerText {
  const { layer, how } = hit;
  let chunks: string[] = [];
  try {
    // a pdf.js text layer is a list of direct children (span / div), one text run each
    chunks = Array.from(layer.children)
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean);
  } catch { chunks = []; }
  if (chunks.length === 0) {
    // unknown structure: use the whole textContent
    const whole = (layer.textContent || "").trim();
    if (whole) chunks = [whole];
  }
  return {
    spaced: chunks.join(" "),
    raw: chunks.join(""),
    chunks: chunks.length,
    how,
  };
}

/** Without a text layer, use the selection's nearest ancestor (EPUB / snapshot) */
function readFromSelection(doc: Document): { text: string; how: string } | null {
  try {
    for (const d of collectDocuments(doc)) {
      const sel = d.getSelection?.();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) continue;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const startEl: Element | null = node?.nodeType === 1 ? node as Element : (node?.parentElement ?? null);
      const container = startEl?.closest?.(".textLayer, .epub-view, .epub-container, .page") || startEl?.parentElement;
      if (!container) continue;
      const text = (container.textContent || "").trim();
      if (text) return { text, how: "selection ancestor (no .textLayer)" };
    }
  } catch { /* ignore */ }
  return null;
}

export interface PageSentenceResult {
  /** extracted sentence, trimmed to a reasonable length */
  sentence: string;
  /** method and layer used, for logs */
  detail: string;
}

/**
 * Extract the sentence containing target from the page text.
 * @param doc        reader document from the selection event
 * @param target     selected word
 * @param pageIndex  0-based page (optional)
 * @param maxLen     maximum length, cropped around the hit (default 220)
 */
export function extractPageSentence(
  doc: Document,
  target: string,
  pageIndex?: number,
  maxLen = 220,
): PageSentenceResult | null {
  const hit = findTextLayer(doc, pageIndex);
  if (hit) {
    const layer = readLayerText(hit);
    // try the space-joined text first: most readable, and the usual case
    for (const [text, label] of [[layer.spaced, "spaced"], [layer.raw, "raw"]] as Array<[string, string]>) {
      if (!text) continue;
      const pos = findTerm(text, target);
      if (pos) {
        const sentence = sentenceAround(text, pos.index, pos.length, maxLen);
        if (sentence) {
          return {
            sentence,
            detail: `${hit.how} / ${label} / ${layer.chunks} chunks / found`,
          };
        }
      }
    }
    return {
      sentence: "",
      detail: `${hit.how} / ${layer.chunks} chunks / "${target}" not found in the text layer`,
    };
  }
  const fallback = readFromSelection(doc);
  if (fallback) {
    const pos = findTerm(fallback.text, target);
    if (pos) {
      const sentence = sentenceAround(fallback.text, pos.index, pos.length, maxLen);
      if (sentence) return { sentence, detail: `${fallback.how} / found` };
    }
    return { sentence: "", detail: `${fallback.how} / "${target}" not found` };
  }
  return { sentence: "", detail: "no .textLayer and no usable selection (e.g. EPUB)" };
}
