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
import { findAllTerms, sentenceAround } from "./sentence";

/** annotation.position of the selection event: rects are [x1, y1, x2, y2] in PDF units */
export interface SelectionPosition {
  pageIndex?: number;
  rects?: number[][];
}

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

/** Text of a layer */
export interface LayerText {
  /** chunks joined with one separator: " ", or "\n" where the layout starts a new block */
  spaced: string;
  /** text runs in reading order, with their start offset in `spaced` */
  parts: Array<{ el: Element; start: number; text: string }>;
  chunks: number;
  how: string;
}

/** pdf.js text runs: direct children, looking inside marked-content wrappers */
function textRuns(node: Element): Element[] {
  return Array.from(node.children).flatMap((c) => (c.classList.contains("markedContent") ? textRuns(c) : [c]));
}

/** Whether the layout shows a new block (paragraph gap or font size change) between two runs */
function startsNewBlock(prev: Element, next: Element): boolean {
  const a = prev.getBoundingClientRect();
  const b = next.getBoundingClientRect();
  if (!(a.height > 0 && b.height > 0)) return false;
  const height = Math.min(a.height, b.height);
  // runs on the same line (superscripts, italics) never split
  if (Math.abs(b.top - a.top) < height * 0.5) return false;
  if (Math.max(a.height, b.height) / height > 1.2) return true;
  return b.top - a.bottom > height * 0.8;
}

/** Read the text of a layer */
export function readLayerText(hit: TextLayerHit): LayerText {
  const { layer, how } = hit;
  let runs = textRuns(layer).filter((el) => (el.textContent || "").trim());
  // unknown structure: use the whole textContent
  if (runs.length === 0 && (layer.textContent || "").trim()) runs = [layer];
  let spaced = "";
  const parts: LayerText["parts"] = [];
  runs.forEach((el, i) => {
    if (i > 0) spaced += startsNewBlock(runs[i - 1], el) ? "\n" : " ";
    const text = (el.textContent || "").trim();
    parts.push({ el, start: spaced.length, text });
    spaced += text;
  });
  return { spaced, parts, chunks: parts.length, how };
}

/** Characters between the start of `root` and a range boundary inside it */
function offsetWithin(root: Node, node: Node, offset: number): number {
  const range = (root.ownerDocument as Document).createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

const squash = (s: string): string => s.replace(/\s+/g, "").toLowerCase();

/** The live native selection inside `container`, if it is the looked-up word */
function liveRange(doc: Document, container: Element, target: string): Range | null {
  try {
    const sel = doc.getSelection?.();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer)) return null;
    return squash(range.toString()) === squash(target) ? range : null;
  } catch {
    return null;
  }
}

/** Offset of the live selection in the layer text (null if there is none) */
function selectionOffset(hit: TextLayerHit, layer: LayerText, target: string): number | null {
  const range = liveRange(hit.doc, hit.layer, target);
  if (!range) return null;
  const { startContainer, startOffset } = range;
  const part = layer.parts.find((p) => p.el.contains(startContainer));
  if (!part) return null;
  const raw = part.el.textContent || "";
  const leading = raw.length - raw.trimStart().length;
  return part.start + Math.max(0, offsetWithin(part.el, startContainer, startOffset) - leading);
}

/**
 * Centre of the first selection rect in client coordinates of the text layer's document.
 * Uses the pdf.js page viewport to convert PDF units; null if it is not reachable.
 */
function selectionPoint(hit: TextLayerHit, position?: SelectionPosition): { x: number; y: number } | null {
  const rect = position?.rects?.[0];
  if (!rect || typeof position?.pageIndex !== "number") return null;
  try {
    const win = hit.doc.defaultView as any;
    // wrappedJSObject: page globals are hidden from privileged code by Xray wrappers
    const app = (win?.wrappedJSObject ?? win)?.PDFViewerApplication;
    const t = app?.pdfViewer?._pages?.[position.pageIndex]?.viewport?.transform;
    const page = hit.layer.closest("[data-page-number]") as HTMLElement | null;
    if (!t || !page) return null;
    const px = (rect[0] + rect[2]) / 2;
    const py = (rect[1] + rect[3]) / 2;
    const box = page.getBoundingClientRect();
    return {
      x: box.left + page.clientLeft + t[0] * px + t[2] * py + t[4],
      y: box.top + page.clientTop + t[1] * px + t[3] * py + t[5],
    };
  } catch {
    return null;
  }
}

/** Distance from a point to the on-screen box of one occurrence */
function distanceTo(layer: LayerText, index: number, length: number, point: { x: number; y: number }): number {
  const part = [...layer.parts].reverse().find((p) => p.start <= index);
  if (!part) return Infinity;
  let box = part.el.getBoundingClientRect();
  // narrow to the word itself, so two hits inside one run can be told apart
  const node = part.el.firstChild;
  if (node && node.nodeType === 3) {
    const raw = node.textContent || "";
    const from = index - part.start + raw.length - raw.trimStart().length;
    const range = (part.el.ownerDocument as Document).createRange();
    range.setStart(node, Math.min(from, raw.length));
    range.setEnd(node, Math.min(from + length, raw.length));
    const narrow = range.getBoundingClientRect?.();
    if (narrow && narrow.height > 0) box = narrow;
  }
  if (!(box.height > 0)) return Infinity;
  const dx = Math.max(box.left - point.x, 0, point.x - box.right);
  const dy = Math.max(box.top - point.y, 0, point.y - box.bottom);
  return Math.hypot(dx, dy);
}

/** Pick the occurrence the user selected: live selection, then event position, then the first */
function selectedOccurrence(
  hit: TextLayerHit,
  layer: LayerText,
  target: string,
  position?: SelectionPosition,
): { index: number; length: number; by: string } | null {
  const all = findAllTerms(layer.spaced, target);
  if (all.length === 0) return null;
  const nearest = (score: (h: { index: number; length: number }) => number) =>
    all.reduce((best, h) => (score(h) < score(best) ? h : best));
  const offset = selectionOffset(hit, layer, target);
  if (offset !== null) return { ...nearest((h) => Math.abs(h.index - offset)), by: "selection" };
  const point = selectionPoint(hit, position);
  if (point) {
    const score = (h: { index: number; length: number }) => distanceTo(layer, h.index, h.length, point);
    const best = nearest(score);
    if (Number.isFinite(score(best))) return { ...best, by: "position" };
  }
  return { ...all[0], by: "first occurrence" };
}

/** Without a text layer, use the selection's nearest ancestor (EPUB / snapshot) */
function readFromSelection(doc: Document): { text: string; offset: number; how: string } | null {
  try {
    for (const d of collectDocuments(doc)) {
      const sel = d.getSelection?.();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) continue;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const startEl: Element | null = node?.nodeType === 1 ? node as Element : (node?.parentElement ?? null);
      const container = startEl?.closest?.(".textLayer, .epub-view, .epub-container, .page") || startEl?.parentElement;
      if (!container) continue;
      const text = container.textContent || "";
      if (text.trim()) {
        return { text, offset: offsetWithin(container, node, range.startOffset), how: "selection ancestor (no .textLayer)" };
      }
    }
  } catch { /* ignore */ }
  return null;
}

export interface PageSentenceResult {
  /** extracted sentence, trimmed to a reasonable length */
  sentence: string;
  /** method and layer used, for logs */
  detail: string;
  /** how the occurrence was chosen (text layer only) */
  by?: string;
}

/**
 * Extract the sentence containing target from the page text.
 * @param doc        reader document from the selection event
 * @param target     selected word
 * @param position   annotation.position of the selection (optional)
 * @param maxLen     maximum length, cropped around the hit (default 220)
 */
export function extractPageSentence(
  doc: Document,
  target: string,
  position?: SelectionPosition,
  maxLen = 220,
): PageSentenceResult | null {
  const hit = findTextLayer(doc, position?.pageIndex);
  if (hit) {
    const layer = readLayerText(hit);
    const found = selectedOccurrence(hit, layer, target, position);
    const sentence = found ? sentenceAround(layer.spaced, found.index, found.length, maxLen) : "";
    return {
      sentence,
      by: found?.by,
      detail: found
        ? `${hit.how} / ${layer.chunks} chunks / matched by ${found.by}`
        : `${hit.how} / ${layer.chunks} chunks / "${target}" not found in the text layer`,
    };
  }
  const fallback = readFromSelection(doc);
  if (fallback) {
    const all = findAllTerms(fallback.text, target);
    if (all.length === 0) return { sentence: "", detail: `${fallback.how} / "${target}" not found` };
    const best = all.reduce((a, b) => (Math.abs(b.index - fallback.offset) < Math.abs(a.index - fallback.offset) ? b : a));
    return {
      sentence: sentenceAround(fallback.text, best.index, best.length, maxLen),
      detail: `${fallback.how} / found`,
    };
  }
  return { sentence: "", detail: "no .textLayer and no usable selection (e.g. EPUB)" };
}
