// ============ Runtime adaptation (plugin sandbox → main window objects) ============
// Zotero and Services exist in the privileged sandbox, but window, document, DOMParser,
// WebSocket, btoa, crypto and setTimeout are not guaranteed and are borrowed
// from the Zotero main window. Those differences are concentrated here;
// other modules use these helpers instead of the environment.

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Zotero main window, or null */
export function getMainWindow(): any {
  const z = (globalThis as any).Zotero;
  try {
    if (z?.getMainWindow) {
      const w = z.getMainWindow();
      if (w) return w;
    }
    if (z?.getMainWindows) {
      const ws = z.getMainWindows();
      if (ws?.length) return ws[0];
    }
    if (typeof Services !== "undefined") {
      const w = (Services as any).wm.getMostRecentWindow("navigator:browser");
      if (w) return w;
    }
  } catch (e) {
    Zotero.debug("[zopick2anki] Failed to get the main window: " + (e instanceof Error ? e.message : String(e)));
  }
  return null;
}

/** DOMParser, borrowed from the main window (only to parse dictionary pages) */
export function getDOMParser(): { new(): DOMParser } | null {
  if (typeof DOMParser !== "undefined") return DOMParser as unknown as { new(): DOMParser };
  const win = getMainWindow();
  if (win?.DOMParser) return win.DOMParser as { new(): DOMParser };
  return null;
}

/** WebSocket constructor for the Edge TTS fallback, borrowed from the main window */
export function getWebSocketCtor(): any {
  if (typeof WebSocket !== "undefined") return WebSocket;
  const win = getMainWindow();
  if (win?.WebSocket) return win.WebSocket;
  return null;
}

/** setTimeout / clearTimeout: prefer the main window's, to share the UI event loop */
export function setTimer(fn: () => void, ms: number): number {
  const win = getMainWindow();
  if (win?.setTimeout) return win.setTimeout(fn, ms) as number;
  if (typeof setTimeout !== "undefined") return setTimeout(fn, ms) as unknown as number;
  throw new Error("setTimeout is not supported in this environment");
}

export function clearTimer(id: number | null | undefined): void {
  if (id === null || id === undefined) return;
  const win = getMainWindow();
  if (win?.clearTimeout) { win.clearTimeout(id); return; }
  if (typeof clearTimeout !== "undefined") clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
}

/** crypto.getRandomValues, falling back to Math.random (connection ids only, not security) */
export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const win = getMainWindow();
  const c = (globalThis as any).crypto ?? win?.crypto;
  if (c?.getRandomValues) {
    try { c.getRandomValues(out); return out; } catch { /* fall back to Math.random */ }
  }
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

/** Lower-case random hex string */
export function randomHex(bytes: number): string {
  return Array.from(randomBytes(bytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Upper-case random hex string (Edge TTS muid / X-RequestId) */
export function randomHexUpper(bytes: number): string {
  return randomHex(bytes).toUpperCase();
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Uint8Array → base64 (btoa is not guaranteed) */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[b2 & 0x3f] : "=";
  }
  return out;
}

/** ArrayBuffer check (instanceof is unreliable across realms) */
export function isArrayBuffer(v: unknown): v is ArrayBuffer {
  return Object.prototype.toString.call(v) === "[object ArrayBuffer]";
}

/** Log to Zotero debug output, or console before Zotero is ready */
export function log(msg: string): void {
  const z = (globalThis as any).Zotero;
  if (z?.debug) z.debug("[zopick2anki] " + msg);
  else (globalThis as any).console?.log("[zopick2anki] " + msg);
}
