// ============ DOM helpers ============
// Obsidian has DOM extensions (createDiv / createEl / addClass); Zotero does not, and rendering
// into the reader iframe needs the target document explicitly, so these equivalents exist.
// Naming follows the original code (createDiv(cls, text) style).

export interface ElOptions {
  cls?: string;
  text?: string;
  html?: string;
  attr?: Record<string, string>;
  style?: Record<string, string>;
}

const XHTML_NS = "http://www.w3.org/1999/xhtml";

/**
 * Create an HTML element.
 * The preferences window is XUL by default, where createElement("div") gives a XUL element
 * with broken layout, so non text/html documents use the XHTML namespace.
 * (Same as writing <html:div> in a template.)
 * The reader iframe is text/html and uses createElement.
 */
export function createElement(doc: Document, tag: string): HTMLElement {
  if (doc.contentType === "text/html") return doc.createElement(tag) as HTMLElement;
  return doc.createElementNS(XHTML_NS, tag) as HTMLElement;
}

/** Create an element (lower-case tag name) */
export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  opts?: ElOptions,
): HTMLElementTagNameMap[K] {
  const node = createElement(doc, tag);
  applyOptions(node, opts);
  return node as HTMLElementTagNameMap[K];
}

function applyOptions(node: HTMLElement, opts?: ElOptions): void {
  if (!opts) return;
  if (opts.cls) node.className = opts.cls;
  if (opts.text !== undefined) node.textContent = opts.text;
  if (opts.html !== undefined) node.innerHTML = opts.html;
  if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) node.setAttribute(k, v);
  if (opts.style) for (const [k, v] of Object.entries(opts.style)) node.style.setProperty(k, v);
}

/** Equivalent of Obsidian's container.createDiv(cls, text) */
export function div(doc: Document, cls?: string, text?: string): HTMLDivElement {
  return el(doc, "div", { cls, text });
}

/** Equivalent of Obsidian's container.createSpan({ cls, text }) */
export function span(doc: Document, cls?: string, text?: string): HTMLSpanElement {
  return el(doc, "span", { cls, text });
}

export function addClass(node: Element | null | undefined, cls: string): void {
  node?.classList.add(cls);
}

export function removeClass(node: Element | null | undefined, cls: string): void {
  node?.classList.remove(cls);
}

/** Remove all children */
export function empty(node: Element | null | undefined): void {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Add a listener and return a function that removes it */
export function on<K extends keyof HTMLElementEventMap>(
  target: EventTarget,
  type: K | string,
  handler: (ev: Event) => void,
  options?: boolean | AddEventListenerOptions,
): () => void {
  target.addEventListener(type as string, handler, options);
  return () => target.removeEventListener(type as string, handler, options);
}
