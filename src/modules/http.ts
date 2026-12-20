// ============ HTTP adapter: Zotero.HTTP instead of Obsidian's requestUrl ============
// Used by dict-utils.fetchText and by anki.ts (JSON-RPC and audio download).
// Wraps Zotero.HTTP.request (privileged XHR, not subject to CORS):
//   1) sends a browser UA by default (dictionary sites vary pages by UA)
//   2) request(): never throws on HTTP status; returns { status, text, json, arrayBuffer }
//   3) network errors (DNS, refused, timeout) still throw; anki.ts relies on this
//   4) fetchText(): throws on non-200 or empty response
import type { HttpResponse, HttpRequestOptions } from "../types";
import { log } from "./env";

export type { HttpResponse, HttpRequestOptions };

/** Same as HTTP_UA in the original Pick2anki */
export const HTTP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
  + " (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";

interface XhrLike {
  status?: number;
  responseText?: string;
  response?: unknown;
}

/** Fail clearly when Zotero.HTTP is unavailable (outside Zotero) */
function zoteroHttp(): {
  request: (method: string, url: string, options?: Record<string, unknown>) => Promise<unknown>;
} {
  const http = (globalThis as unknown as { Zotero?: { HTTP?: unknown } }).Zotero?.HTTP as
    { request?: unknown } | undefined;
  if (!http || typeof http.request !== "function") {
    throw new Error("Zotero.HTTP is unavailable (this module only works inside Zotero)");
  }
  return http as { request: (m: string, u: string, o?: Record<string, unknown>) => Promise<unknown> };
}

/** Get the XHR back from an error thrown by Zotero.HTTP.
 *  Zotero.HTTP.UnexpectedStatusException exposes `xmlhttp` (lower-case h) and `status`;
 *  older docs mention `xmlHttpRequest`, so both are handled. */
function xhrFromError(e: unknown): XhrLike | null {
  const anyE = e as {
    xmlhttp?: XhrLike;
    xmlHttpRequest?: XhrLike;
    response?: unknown;
    responseText?: string;
    status?: number;
  } | null;
  if (anyE?.xmlhttp && typeof anyE.xmlhttp === "object") return anyE.xmlhttp;
  if (anyE?.xmlHttpRequest && typeof anyE.xmlHttpRequest === "object") return anyE.xmlHttpRequest;
  if (anyE && typeof anyE.status === "number" && (anyE.response !== undefined || anyE.responseText !== undefined)) {
    return anyE as XhrLike;
  }
  return null;
}

function toResponse(xhr: XhrLike | null, responseType: "text" | "arraybuffer"): HttpResponse {
  const status = typeof xhr?.status === "number" ? xhr.status : 0;
  let text = "";
  // a real XHR throws on reading responseText when responseType is "arraybuffer"
  if (responseType === "text") {
    if (typeof xhr?.responseText === "string") text = xhr.responseText;
    else if (typeof xhr?.response === "string") text = xhr.response;
  }
  let json: unknown = null;
  if (text) {
    try { json = JSON.parse(text); } catch { json = null; }
  }
  const raw = xhr?.response;
  const arrayBuffer = responseType === "arraybuffer" && Object.prototype.toString.call(raw) === "[object ArrayBuffer]"
    ? raw as ArrayBuffer
    : null;
  return { status, text, json, arrayBuffer };
}

/**
 * Generic request: HTTP status codes do not throw;
 * network failures do. `status` is always safe to read.
 */
export async function request(url: string, opts: HttpRequestOptions = {}): Promise<HttpResponse> {
  const method = (opts.method || "GET").toUpperCase();
  const responseType = opts.responseType || "text";
  const headers: Record<string, string> = { "User-Agent": HTTP_UA, ...(opts.headers || {}) };
  const options: Record<string, unknown> = {
    headers,
    body: opts.body,
    responseType,
    timeout: opts.timeout ?? 30000,
    followRedirects: true,
    // every status counts as success; the caller checks it
    successCodes: false,
    debug: false,
  };
  let xhr: XhrLike | null = null;
  try {
    xhr = await zoteroHttp().request(method, url, options) as XhrLike;
  } catch (e) {
    xhr = xhrFromError(e);
    if (!xhr) {
      // real network error: DNS, refused connection, timeout
      throw new Error(`${method} ${url} request failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    log(`${method} ${url} → HTTP ${xhr.status}`);
  }
  return toResponse(xhr, responseType);
}

/** Fetch text: throws on non-200 or empty response */
export async function fetchText(url: string, timeoutMs = 20000): Promise<string> {
  const resp = await request(url, { method: "GET", timeout: timeoutMs });
  if (resp.status !== 200) throw new Error(`HTTP ${resp.status}`);
  const txt = resp.text;
  if (!txt) throw new Error("Empty response");
  return txt;
}

/** Fetch binary data (null on failure, never throws) */
export async function fetchBinary(url: string, timeoutMs = 30000): Promise<ArrayBuffer | null> {
  try {
    const resp = await request(url, { method: "GET", responseType: "arraybuffer", timeout: timeoutMs });
    if (resp.status !== 200) return null;
    return resp.arrayBuffer;
  } catch {
    return null;
  }
}

/** POST for JSON-RPC / JSON APIs (caller checks status) */
export async function postJson(url: string, payload: unknown, timeoutMs = 30000): Promise<HttpResponse> {
  return request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    timeout: timeoutMs,
  });
}
