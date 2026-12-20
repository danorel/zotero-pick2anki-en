// ============ Item citation used in the Anki context and source fields ============
// The Obsidian original used the note name and an obsidian:// link; the Zotero equivalent
// is the item title, a zotero:// link and citation data (authors, year).
// Accessed defensively: fields differ between Zotero versions and item types.
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ItemContext {
  itemID?: number;   // top-level item ID
  title: string;     // item title
  cite: string;      // citation: "Title" · Authors · (Year) · "Journal"
  uri?: string;      // zotero://select/library/items/…
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    const v = fn();
    return v === undefined || v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

/** Up to 3 author names on one line, then "et al." */
function authorsLine(top: any): string {
  const creators: any[] = safe(() => top.getCreators?.() ?? [], []);
  const names = creators
    .map((c) => c?.lastName || c?.name || c?.firstName || "")
    .map((s: string) => String(s).trim())
    .filter(Boolean);
  if (names.length === 0) return "";
  if (names.length <= 3) return names.join(", ");
  return names.slice(0, 3).join(", ") + " et al.";
}

/** Extract a 4-digit year from the date field */
function yearOf(dateStr: string): string {
  const m = /(1[5-9]\d{2}|20\d{2}|21\d{2})/.exec(dateStr || "");
  return m ? m[1] : "";
}

/** zotero://select link for an item URI (Zotero.URI gives http://zotero.org/…); "" if unknown */
export function toSelectUri(uri: string): string {
  if (uri.startsWith("zotero://")) return uri;
  const m = /^https?:\/\/zotero\.org\/(?:users\/(?:local\/)?[^/]+|(groups\/\d+))\/items\/([A-Z0-9]+)$/i.exec(uri);
  return m ? `zotero://select/${m[1] || "library"}/items/${m[2]}` : "";
}

/** Build the context from an item ID (attachment or top-level item) */
export function getItemContext(itemID: number | undefined): ItemContext | null {
  if (!itemID) return null;
  const Z = (globalThis as any).Zotero;
  if (!Z?.Items?.get) return null;
  const item = safe(() => Z.Items.get(itemID), null);
  if (!item) return null;
  // the reader gives the attachment; use the top-level item for metadata,
  // falling back level by level for unusual item types
  const top = safe(() => item.topLevelItem ?? item.parentItem ?? item, item);

  const title = safe(() => String(top.getField?.("title") || ""), "").trim()
    || safe(() => String(top.getDisplayTitle?.() || ""), "").trim();
  const year = yearOf(safe(() => String(top.getField?.("date") || ""), ""));
  const authors = authorsLine(top);
  const journal = safe(() => String(top.getField?.("publicationTitle")
    || top.getField?.("bookTitle")
    || top.getField?.("proceedingsTitle")
    || top.getField?.("publisher")
    || ""), "").trim();

  const citeParts: string[] = [];
  if (title) citeParts.push(`"${title}"`);
  if (authors) citeParts.push(authors);
  if (year) citeParts.push(`(${year})`);
  if (journal) citeParts.push(quote(journal));
  const uri = toSelectUri(safe(() => (Z.URI?.getItemURI ? String(Z.URI.getItemURI(top)) : ""), ""));

  return {
    itemID: safe(() => Number(top.id), undefined as unknown as number),
    title,
    cite: citeParts.join(" · "),
    uri: uri || undefined,
  };
}

/** Quote a journal or publisher name; empty input gives "" */
function quote(s: string): string {
  return s ? `"${s}"` : "";
}

/** Item context from the reader (attachment → top-level item) */
export function getReaderItemContext(reader: any): ItemContext | null {
  const itemID = safe(() => Number(reader?.itemID), 0);
  return getItemContext(itemID);
}
