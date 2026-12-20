// ============ Popup stylesheet text ============
// The reader is a separate iframe, so the CSS is injected as a <style> element
// (esbuild's .css → text loader, see zotero-plugin.config.ts).
// The preference pane loads the same file as a stylesheet (registerPrefsPane in src/hooks.ts).
import cssText from "../../addon/content/zopick2anki.css";

export const READER_CSS_ID = "zopick2anki-reader-style";

export function readerCssText(): string {
  return String(cssText);
}
