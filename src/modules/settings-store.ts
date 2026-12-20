// ============ Settings persistence (Zotero prefs ↔ Pick2ankiSettings) ============
// Each setting is one pref under extensions.zotero.zoteropick2anki.*,
// with the same key names as the Obsidian plugin's data.json. Arrays and objects
// (onlineDictSources / ankiFieldMap) are stored as JSON strings.
import { config } from "../../package.json";
import type { AnkiFieldSource, OnlineDictSource, Pick2ankiSettings } from "./settings";
import { ANKI_FIELD_SOURCES, DEFAULT_SETTINGS, ONLINE_DICT_SOURCES } from "./settings";
import { log } from "./env";

const PREFIX = config.prefsPrefix;

/** Keys stored as JSON (Zotero prefs support only bool / int / string / float) */
const JSON_KEYS: ReadonlyArray<keyof Pick2ankiSettings> = ["onlineDictSources", "ankiFieldMap"];

type ZoteroPrefs = {
  get(key: string, global?: boolean): unknown;
  set(key: string, value: unknown, global?: boolean): void;
  clear(key: string, global?: boolean): void;
};

function prefs(): ZoteroPrefs {
  const p = (globalThis as unknown as { Zotero?: { Prefs?: unknown } }).Zotero?.Prefs as ZoteroPrefs | undefined;
  if (!p) throw new Error("Zotero.Prefs is unavailable (this module only works inside Zotero)");
  return p;
}

/** Read one raw pref */
function readRaw(key: string): unknown {
  try {
    return prefs().get(`${PREFIX}.${key}`, true);
  } catch {
    return undefined;
  }
}

/** Write one raw pref (undefined clears it) */
function writeRaw(key: string, value: unknown): void {
  const full = `${PREFIX}.${key}`;
  if (value === undefined || value === null) {
    try { prefs().clear(full, true); } catch { /* already gone */ }
    return;
  }
  prefs().set(full, value, true);
}

function encode(key: keyof Pick2ankiSettings, value: unknown): string | number | boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (JSON_KEYS.includes(key)) return JSON.stringify(value);
  if (typeof value === "number") return Math.round(value); // Zotero int pref
  if (typeof value === "boolean") return value;
  return String(value);
}

function decode<K extends keyof Pick2ankiSettings>(key: K, raw: unknown): Pick2ankiSettings[K] | undefined {
  const def = DEFAULT_SETTINGS[key];
  if (raw === undefined || raw === null) return undefined;
  if (JSON_KEYS.includes(key)) {
    if (typeof raw !== "string" || !raw) return undefined;
    try { return JSON.parse(raw) as Pick2ankiSettings[K]; } catch { return undefined; }
  }
  if (typeof def === "number") {
    const n = typeof raw === "number" ? raw : Number(raw);
    return (Number.isFinite(n) ? n : undefined) as Pick2ankiSettings[K] | undefined;
  }
  if (typeof def === "boolean") {
    if (typeof raw === "boolean") return raw as Pick2ankiSettings[K];
    return (String(raw) === "true") as Pick2ankiSettings[K];
  }
  return String(raw) as Pick2ankiSettings[K];
}

// The settings object is deliberately not cached (see getSettings).

/** Normalise: drop unknown dictionary ids and field map keys, fill defaults.
 *  Used by load and save, so only valid values are stored, even after a bad import. */
function normalize(input: Pick2ankiSettings): Pick2ankiSettings {
  const out: Pick2ankiSettings = { ...DEFAULT_SETTINGS, ...input };
  // dictionaries: drop unknown ids; an empty list falls back to the default
  const srcs = (Array.isArray(out.onlineDictSources) ? out.onlineDictSources : [])
    .filter((s): s is OnlineDictSource => (ONLINE_DICT_SOURCES as string[]).includes(s));
  out.onlineDictSources = srcs.length > 0 ? srcs : [...DEFAULT_SETTINGS.onlineDictSources];
  // field map: keep known content keys only
  const map = (out.ankiFieldMap && typeof out.ankiFieldMap === "object") ? out.ankiFieldMap : {};
  const cleanMap: Partial<Record<AnkiFieldSource, string>> = {};
  for (const src of ANKI_FIELD_SOURCES) {
    const field = map[src];
    if (typeof field === "string" && field.trim()) cleanMap[src] = field.trim();
  }
  out.ankiFieldMap = cleanMap;
  if (!out.ankiConnectUrl) out.ankiConnectUrl = DEFAULT_SETTINGS.ankiConnectUrl;
  if (!out.ankiTags) out.ankiTags = DEFAULT_SETTINGS.ankiTags;
  if (!Number.isFinite(out.popupWidth) || out.popupWidth < 240) {
    out.popupWidth = DEFAULT_SETTINGS.popupWidth;
  } else {
    out.popupWidth = Math.min(720, Math.round(out.popupWidth));
  }
  if (!Number.isFinite(out.popupMaxHeight) || out.popupMaxHeight < 120) {
    out.popupMaxHeight = DEFAULT_SETTINGS.popupMaxHeight;
  }
  if (out.triggerMode !== "ctrl") out.triggerMode = "direct";
  if (out.ankiDup !== "add") out.ankiDup = "skip";
  if (out.ankiDupScope !== "model") out.ankiDupScope = "deck";
  return out;
}

/** Load all settings (defaults + normalisation) */
export function loadSettings(): Pick2ankiSettings {
  const raw: Pick2ankiSettings = { ...DEFAULT_SETTINGS };
  const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Pick2ankiSettings>;
  for (const key of keys) {
    const v = decode(key, readRaw(key as string));
    if (v !== undefined) (raw as unknown as Record<string, unknown>)[key as string] = v;
  }
  return normalize(raw);
}

/** Current settings, read from prefs on every call: the plugin and the preference pane
 *  must not see stale cached values. */
export function getSettings(): Pick2ankiSettings {
  return loadSettings();
}

/** Save all settings (normalised, then written key by key) */
export function saveSettings(patch?: Partial<Pick2ankiSettings>): Pick2ankiSettings {
  const next = normalize({ ...getSettings(), ...(patch || {}) });
  const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Pick2ankiSettings>;
  for (const key of keys) {
    writeRaw(key as string, encode(key, next[key]));
  }
  return next;
}

/** Update and persist one setting (normalised) */
export function setSetting<K extends keyof Pick2ankiSettings>(key: K, value: Pick2ankiSettings[K]): void {
  const next = normalize({ ...getSettings(), [key]: value });
  writeRaw(key as string, encode(key, next[key]));
}

/** Restore defaults by clearing all prefs (addon/prefs.js values apply) */
export function resetSettings(): Pick2ankiSettings {
  const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Pick2ankiSettings>;
  for (const key of keys) writeRaw(key as string, undefined);
  return loadSettings();
}

/** Export as JSON (backup / troubleshooting) */
export function exportSettingsJson(): string {
  return JSON.stringify(getSettings(), null, 2);
}

/**
 * Import settings from JSON: either an export from this plugin or the Obsidian plugin's
 * `.obsidian/plugins/pick-to-anki/data.json` (same key names).
 */
export function importSettingsJson(json: string): { ok: boolean; message: string; applied: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    return { ok: false, message: "Invalid JSON: " + (e instanceof Error ? e.message : String(e)), applied: 0 };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, message: "The JSON is not a settings object", applied: 0 };
  }
  const data = parsed as Record<string, unknown>;
  const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Pick2ankiSettings>;
  const patch: Record<string, unknown> = {};
  let applied = 0;
  for (const key of keys) {
    if (!(key in data)) continue;
    const decoded = decode(key, JSON_KEYS.includes(key) ? JSON.stringify(data[key]) : data[key]);
    if (decoded === undefined) continue;
    patch[key as string] = decoded;
    applied++;
  }
  if (applied === 0) return { ok: false, message: "No settings recognised (is this the data.json content?)", applied: 0 };
  const saved = saveSettings(patch as Partial<Pick2ankiSettings>);
  log(`Imported ${applied} settings: ${saved.onlineDictSources.join(",")}`);
  return { ok: true, message: `Imported ${applied} settings`, applied };
}
