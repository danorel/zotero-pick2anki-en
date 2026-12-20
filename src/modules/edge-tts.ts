// ============ Edge TTS (Microsoft read-aloud endpoint) ============
// Protocol follows edge-tts 7.2.7:
// - Sec-MS-GEC auth (Windows ticks rounded to 300s + SHA256)
// - headers: Edge UA + chrome-extension Origin + MUID cookie (403 if any is missing)
// - X-Timestamp is a JS-style date; the SSML message timestamp ends with Z (server quirk)
//
// Auth and SSML match the original Pick2anki; only the runtime-specific parts differ:
//   1) Node ws → browser WebSocket (onopen; binary frames via binaryType="arraybuffer")
//   2) Node crypto → sha256.ts + env.randomHex
//   3) returns Uint8Array instead of Blob (no Blob guaranteed in the sandbox)
//   4) window.setTimeout → env.setTimer (no global window)
import { clearTimer, getWebSocketCtor, randomHex, randomHexUpper, setTimer } from "./env";
import { sha256Hex } from "./sha256";

const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const WIN_EPOCH = 11644473600; // Unix → Windows file time epoch offset (seconds)
const WSS_URL = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
const OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

/** English Edge neural voices (female / male) */
export const EDGE_VOICES = {
  en: { female: "en-US-AriaNeural", male: "en-US-GuyNeural" },
};

/** Sec-MS-GEC: SHA256((unix+WIN_EPOCH rounded to 300s)×10^7 + token), upper-case hex */
function secMsGec(): string {
  let ticks = Date.now() / 1000 + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return sha256Hex(`${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`).toUpperCase();
}

/** UTC time in JS Date#toString style */
function jsDateUtc(): string {
  const d = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${p(d.getUTCDate())} ${d.getUTCFullYear()}`
    + ` ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function pct(v: number): string {
  const p = Math.round((v - 1) * 100);
  return `${p >= 0 ? "+" : ""}${p}%`;
}

function buildUrl(): string {
  // random connection id
  return `${WSS_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`
    + `&ConnectionId=${randomHex(16)}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=1-${CHROMIUM_FULL_VERSION}`;
}

/**
 * The browser WebSocket cannot set headers, but Edge TTS needs the muid cookie, so it is
 * written through the cookie service into the speech.platform.bing.com jar and sent
 * with the handshake.
 * Origin / User-Agent cannot be spoofed; if the server rejects the connection because of
 * that, this fallback fails and the card is written without audio.
 */
function ensureMuidCookie(): void {
  try {
    const Services = (globalThis as any).Services;
    const Ci = (globalThis as any).Ci || Components?.interfaces;
    if (!Services?.cookies?.add) return;
    const host = "speech.platform.bing.com";
    const value = randomHexUpper(16);
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    try {
      // Firefox 115+ signature: add(host, path, name, value, isSecure, isHttpOnly, isSession, expiry, originAttributes, sameSite, scheme)
      Services.cookies.add(host, "/", "muid", value, true, false, false, expiry, {}, Ci.nsICookie.SAMESITE_NONE, Ci.nsICookie.SCHEME_HTTPS);
    } catch {
      Services.cookies.add(host, "/", "muid", value, true, false, false, expiry, {});
    }
  } catch {
    // cookie failure is not fatal: try to connect and let the server decide
  }
}

/** Headers that can be set (UA/Origin/Cookie are handled by the browser) */
function buildHeaders(): Record<string, string> {
  return {
    "Accept-Language": "en-US,en;q=0.9",
    "Pragma": "no-cache",
    "Cache-Control": "no-cache",
  };
}

function configMsg(): string {
  return `X-Timestamp:${jsDateUtc()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n`
    + `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},`
    + `"outputFormat":"${OUTPUT_FORMAT}"}}}}\r\n`;
}

function ssmlMsg(text: string, voice: string, rate: number, pitch: number): string {
  const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>`
    + `<voice name='${voice}'><prosody pitch='${pct(pitch)}' rate='${pct(rate)}' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
  // the SSML timestamp needs a trailing Z (server quirk; not for the config message)
  return `X-RequestId:${randomHexUpper(16)}\r\nContent-Type:application/ssml+xml\r\n`
    + `X-Timestamp:${jsDateUtc()}Z\r\nPath:ssml\r\n\r\n${ssml}`;
}

/** ASCII decode (protocol headers are ASCII, so TextDecoder is not needed) */
function asciiDecode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/** Binary frame → Uint8Array (ArrayBuffer, TypedArray or Blob) */
async function toBytes(data: unknown): Promise<Uint8Array | null> {
  if (Object.prototype.toString.call(data) === "[object ArrayBuffer]") return new Uint8Array(data as ArrayBuffer);
  if (ArrayBuffer.isView(data)) {
    const view = data as Uint8Array;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  const anyData = data as { arrayBuffer?: () => Promise<ArrayBuffer> };
  if (typeof anyData?.arrayBuffer === "function") return new Uint8Array(await anyData.arrayBuffer());
  return null;
}

/**
 * Synthesise the text with Edge TTS and return mp3 bytes; throws on failure
 * (returns Uint8Array, see the header note)
 */
export function edgeSynth(text: string, voice: string, rate: number, pitch: number, timeoutMs = 20000): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const WS = getWebSocketCtor();
    if (!WS) { reject(new Error("WebSocket is not supported, Edge TTS is unavailable")); return; }

    const chunks: Uint8Array[] = [];
    let settled = false;
    let queue: Promise<void> = Promise.resolve(); // keeps binary frames in order
    const ws = new WS(buildUrl());
    const timer = setTimer(() => {
      if (!settled) { settled = true; try { ws.close(); } catch { /* Expected */ } reject(new Error("Edge TTS timed out")); }
    }, timeoutMs);

    const finish = (ok: boolean, err?: string) => {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      try { ws.close(); } catch { /* Expected */ }
      if (ok && chunks.length > 0) {
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const out = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { out.set(c, off); off += c.length; }
        resolve(out);
      } else {
        reject(new Error(err || "Edge TTS returned no audio"));
      }
    };

    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      try {
        ws.send(configMsg());
        ws.send(ssmlMsg(text, voice, rate, pitch));
      } catch (e) {
        finish(false, `Edge TTS send failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    ws.onmessage = (ev: { data?: unknown }) => {
      const data = ev?.data;
      if (typeof data === "string") {
        if (data.includes("Path:turn.end")) finish(true);
        return;
      }
      // binary frame: parse the header, then take the audio payload (queued to keep order)
      queue = queue.then(async () => {
        const bytes = await toBytes(data);
        if (!bytes || bytes.length < 2) return;
        const headerLen = (bytes[0] << 8) | bytes[1];
        const header = asciiDecode(bytes.subarray(2, 2 + headerLen));
        if (/Path:audio\r\n/.test(header) && !/Path:audio\.metadata/.test(header)) {
          const payload = bytes.subarray(2 + headerLen);
          if (payload.length > 0) chunks.push(payload.slice());
        }
      }).catch(() => { /* ignore a bad frame */ });
    };
    ws.onerror = (e: unknown) => {
      const msg = (e as { message?: string })?.message || "unknown error";
      finish(false, `Edge TTS connection failed: ${msg}`);
    };
    ws.onclose = (ev: { code?: number }) => { if (chunks.length === 0) finish(false, `Edge TTS connection closed (${ev?.code ?? 0})`); };
  });
}
