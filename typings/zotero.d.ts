// ============ Minimal Zotero type declarations ============
// Why not zotero-types:
//   1) it pulls two git dependencies (zotero/epub.js, zotero-plugin-dev/zotero-pdfjs-types),
//      so `npm install` needs git clone, which often fails in restricted environments;
//   2) its Gecko DOM types override lib.dom.d.ts (querySelectorAll elements become unknown),
//      which breaks type checking of the page parsing code ported from Pick2anki.
// Only the APIs this plugin uses are declared.

/** Options of Zotero.HTTP.request (only those used here) */
interface ZoteroHTTPOptions {
  body?: string;
  headers?: Record<string, string>;
  responseType?: "text" | "json" | "arraybuffer" | "document";
  timeout?: number;
  followRedirects?: boolean;
  /** false = every status counts as success */
  successCodes?: number[] | false;
  compression?: boolean;
  debug?: boolean;
}

interface ZoteroXHR {
  status: number;
  responseText: string;
  response: unknown;
  getResponseHeader(name: string): string | null;
}

interface ZoteroPrefs {
  get(pref: string, global?: boolean): boolean | string | number | undefined;
  set(pref: string, value: boolean | string | number, global?: boolean): void;
  clear(pref: string, global?: boolean): void;
  registerObserver(pref: string, handler: (value: unknown) => void, global?: boolean): symbol;
  unregisterObserver(observerID: symbol): void;
}

/** Zotero.Reader popup events (renderTextSelectionPopup etc.) */
interface ZoteroReaderEvent {
  reader: unknown;
  doc: Document;
  params: { annotation: { text: string; [key: string]: unknown } };
  append: (...nodes: Array<Node | string>) => void;
  type: string;
}

interface ZoteroReader {
  registerEventListener(
    type: string,
    handler: (event: ZoteroReaderEvent) => void | Promise<void>,
    pluginID?: string,
  ): void;
  unregisterEventListener(type: string, handler: (event: ZoteroReaderEvent) => void | Promise<void>): void;
}

interface ZoteroPreferencePaneOption {
  pluginID: string;
  /** URI of the pane XHTML fragment (may be relative to the plugin root) */
  src: string;
  label?: string;
  image?: string;
  id?: string;
  parent?: string;
  helpURL?: string;
  scripts?: string[];
  stylesheets?: string[];
  defaultXUL?: boolean;
}

interface ZoteroPreferencePanes {
  register(options: ZoteroPreferencePaneOption): Promise<string>;
  unregister(id: string): void;
}

interface ZoteroProgressWindow {
  changeHeadline(text?: string, icon?: string): void;
  addDescription(text: string): void;
  createLine(line: { text: string; type?: string; progress?: number; icon?: string }): ZoteroProgressWindow;
  changeLine(line: { text?: string; type?: string; progress?: number }): void;
  show(): void;
  startCloseTimer(ms?: number): void;
  close(): void;
}

interface ZoteroAPI {
  initializationPromise: Promise<void>;
  unlockPromise: Promise<void>;
  uiReadyPromise: Promise<void>;
  isMac: boolean;
  debug(message: string, level?: number): void;
  getMainWindow(): Window;
  getMainWindows(): Window[];
  HTTP: {
    request(method: string, url: string, options?: ZoteroHTTPOptions): Promise<ZoteroXHR>;
    defaultHeaders: Record<string, string>;
  };
  Prefs: ZoteroPrefs;
  Reader: ZoteroReader;
  PreferencePanes: ZoteroPreferencePanes;
  Items: { get(id: number): any };
  URI: { getItemURI(item: any): string; getURIItem(uri: string): any };
  Utilities: { randomString(length: number, chars?: string): string };
  ProgressWindow: new (options?: { closeOnClick?: boolean; closeTime?: number }) => ZoteroProgressWindow;
}

declare const Zotero: ZoteroAPI;

/** XPCOM globals available in the plugin sandbox */
declare const Services: any;
declare const Components: any;
declare const Cu: any;
declare const Cc: any;
declare const Ci: any;
declare const ChromeUtils: any;
