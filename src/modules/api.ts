// ============ Public plugin API (called from the preference pane) ============
// The pane (addon/content/preferences.xhtml) is inserted as a fragment and calls back through
// Zotero.<addonInstance>.api.*, since pane scripts and the plugin sandbox cannot see each other
// (same approach as zotero-pdf-translate).
import { renderPrefsPane } from "./prefs-ui";
import { getSettings } from "./settings-store";
import type { Pick2ankiSettings } from "./settings";
import { canUseOnlineDict, dictHasContent, lookupWordOnline } from "./online-dict";
import { log } from "./env";

/** Pane roots already rendered (onload can fire more than once) */
const rendered = new WeakSet<Element>();

export interface Pick2ankiApi {
  /** Render the preference pane */
  renderPrefs(doc: Document, root?: Element | null): void;
  /** Current settings */
  getSettings(): Pick2ankiSettings;
  /** Lookup self-test: one status line per source */
  testLookup(word: string): Promise<string[]>;
  /** Whether the text is an English word or phrase */
  canLookup(text: string): boolean;
}

function findHost(doc: Document, root?: Element | null): HTMLElement | null {
  const byId = doc.getElementById("zopick2anki-prefs-host");
  if (byId) return byId as HTMLElement;
  const scope = root || doc;
  return (scope.querySelector?.("#zopick2anki-prefs-host") as HTMLElement | null) ?? null;
}

export const api: Pick2ankiApi = {
  renderPrefs(doc: Document, root?: Element | null): void {
    try {
      const host = findHost(doc, root);
      if (!host) {
        // the fragment may not be inserted yet: retry (about 2s at most)
        retryRender(doc, root, 0);
        return;
      }
      if (rendered.has(host)) return;
      rendered.add(host);
      renderPrefsPane(doc, host);
    } catch (e) {
      log("Failed to render preference pane: " + (e instanceof Error ? e.message : String(e)));
    }
  },

  getSettings(): Pick2ankiSettings {
    return getSettings();
  },

  canLookup(text: string): boolean {
    return canUseOnlineDict(text);
  },

  async testLookup(word: string): Promise<string[]> {
    const bundle = await lookupWordOnline(word, getSettings().onlineDictSources);
    const lines = bundle.sources.map((s) => `${s.name}: ${s.ok ? "✅" : "❌ " + (s.error || "no result")}`);
    if (!dictHasContent(bundle)) lines.push("(no dictionary returned a result)");
    return lines;
  },
};

function retryRender(doc: Document, root: Element | null | undefined, attempt: number): void {
  if (attempt > 20) {
    log("Preference pane container #zopick2anki-prefs-host not found, giving up");
    return;
  }
  const win = doc.defaultView as unknown as { setTimeout?: (fn: () => void, ms: number) => number } | null;
  const again = () => api.renderPrefs(doc, root);
  if (win?.setTimeout) win.setTimeout(again, 100);
  else setTimeout(again, 100);
}
