// ============ Lifecycle hooks (called by bootstrap.js) ============
// onStartup  : register the preference pane and the reader selection listener
// onShutdown : unregister and remove Zotero.<addonInstance>
// onMainWindowLoad/Unload: no main window UI, kept empty for later
import { config } from "../package.json";
import { log } from "./modules/env";
import { loadSettings } from "./modules/settings-store";
import { registerReaderHandlers } from "./modules/reader";

let unregisterReader: (() => void) | null = null;

async function onStartup(): Promise<void> {
  // Wait for Zotero initialisation, unlock and UI so no API is used too early
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  // Load settings once so defaults are written to prefs (visible in about:config)
  const settings = loadSettings();
  log(`Settings loaded: dictionaries [${settings.onlineDictSources.join(", ")}], Anki cards ${settings.ankiEnabled ? "enabled" : "disabled"}`);

  registerPrefsPane();
  unregisterReader = registerReaderHandlers();

  addon.data.initialized = true;
  log(`${config.addonName} loaded (plugin ID ${config.addonID})`);
}

/** Register the preference pane (stylesheet shared with the popup) */
function registerPrefsPane(): void {
  try {
    Zotero.PreferencePanes.register({
      pluginID: config.addonID,
      src: rootURI + "content/preferences.xhtml",
      label: "Pick2anki",
      image: `chrome://${config.addonRef}/content/icons/favicon.png`,
      stylesheets: [rootURI + "content/zopick2anki.css"],
    });
    log("Preference pane registered: Zotero Settings → Pick2anki");
  } catch (e) {
    log("Failed to register preference pane: " + (e instanceof Error ? e.message : String(e)));
  }
}

function onShutdown(): void {
  try {
    unregisterReader?.();
  } catch (e) {
    log("Failed to unregister reader listener: " + (e instanceof Error ? e.message : String(e)));
  }
  unregisterReader = null;
  addon.data.alive = false;
  try {
    // Remove the plugin instance from Zotero
    delete (Zotero as unknown as Record<string, unknown>)[config.addonInstance];
  } catch { /* ignore */ }
  log("Unloaded");
}

async function onMainWindowLoad(_win: unknown): Promise<void> {
  // No main window UI (the popup lives in the reader, the pane is managed by PreferencePanes)
}

async function onMainWindowUnload(_win: unknown): Promise<void> {
  // Nothing to clean up
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
};
