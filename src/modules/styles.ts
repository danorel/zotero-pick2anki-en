// ============ Popup stylesheet text ============
// The reader is a separate iframe, so the CSS is injected as a <style> element
// (esbuild's .css → text loader, see zotero-plugin.config.ts).
// The preference pane loads the same file as a stylesheet (registerPrefsPane in src/hooks.ts).
import cssText from "../../addon/content/zopick2anki.css";
import { log } from "./env";
import { el } from "./zdom";

export const READER_CSS_ID = "zopick2anki-reader-style";

export function readerCssText(): string {
  return String(cssText);
}

/** Add the stylesheet to a reader document, replacing one left by an older plugin version */
export function injectReaderStyles(doc: Document): void {
  try {
    let style = doc.getElementById(READER_CSS_ID);
    if (!style) {
      style = el(doc, "style", { attr: { id: READER_CSS_ID } });
      (doc.head || doc.documentElement)?.appendChild(style);
    }
    style.textContent = readerCssText();
  } catch (e) {
    log("Style injection failed: " + (e instanceof Error ? e.message : String(e)));
  }
}
