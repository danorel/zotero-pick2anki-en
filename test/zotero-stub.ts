// ============ Zotero stub for tests (real lookup and card writing under Node) ============
// Checks adapters → aggregation → field building → card writing with real network requests
// and a real AnkiConnect, without starting Zotero (the UI is verified by hand).
// Only implements the Zotero API the plugin uses: HTTP.request / Prefs / getMainWindow.
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");

/** Exposed to tests to act as the reader iframe document */
export const jsdom = dom;

const prefsStore = new Map<string, unknown>();

export interface StubRequest {
  method: string;
  url: string;
  status: number;
}

export const stubLog: { requests: StubRequest[] } = { requests: [] };

type XhrLike = { status: number; responseText: string; response: unknown };

/** Equivalent of Zotero.HTTP.request:
 *  - responseType text / arraybuffer
 *  - successCodes === false → resolve for any status (what the plugin uses)
 *  - otherwise throw on non-2xx with the xhr on error.xmlHttpRequest (Zotero behaviour) */
async function request(method: string, url: string, options: Record<string, any> = {}): Promise<XhrLike> {
  const responseType = options.responseType || "text";
  const res = await fetch(url, {
    method,
    headers: options.headers,
    body: options.body,
    redirect: "follow",
  });
  const xhr: XhrLike = { status: res.status, responseText: "", response: null };
  if (responseType === "arraybuffer") {
    xhr.response = await res.arrayBuffer();
  } else {
    xhr.responseText = await res.text();
    xhr.response = xhr.responseText;
  }
  stubLog.requests.push({ method, url, status: res.status });
  const ok = res.status >= 200 && res.status < 300;
  if (options.successCodes === false || ok) return xhr;
  const err = new Error(`HTTP ${res.status} for ${url}`) as Error & { xmlHttpRequest?: XhrLike };
  err.xmlHttpRequest = xhr;
  throw err;
}

const ZoteroStub = {
  HTTP: {
    request,
    defaultHeaders: {},
  },
  Prefs: {
    get: (key: string) => prefsStore.get(key),
    set: (key: string, value: unknown) => { prefsStore.set(key, value); },
    clear: (key: string) => { prefsStore.delete(key); },
  },
  debug: (...args: unknown[]) => { console.log("[Zotero.debug]", ...args); },
  getMainWindow: () => ({
    DOMParser: dom.window.DOMParser,
    WebSocket: (globalThis as any).WebSocket,
    crypto: (globalThis as any).crypto,
    setTimeout,
    clearTimeout,
  }),
  Utilities: {
    randomString: (len: number, chars = "0123456789abcdef") => {
      let out = "";
      for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
      return out;
    },
  },
  Items: { get: () => null },
  URI: {},
  isMac: false,
};

(globalThis as any).Zotero = ZoteroStub;
// globals injected by the bootstrap sandbox
(globalThis as any).rootURI = "file:///test/";
(globalThis as any).addon = { data: { config: { addonID: "zoteropick2anki-en@danorel.github.io", addonRef: "zoteropick2anki" } } };

export function prefsSnapshot(): Record<string, unknown> {
  return Object.fromEntries(prefsStore.entries());
}
