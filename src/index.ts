// ============ Entry point (loaded by bootstrap.js via loadSubScript) ============
// Only attaches the plugin instance to the global object;
// bootstrap.js then calls Zotero.<addonInstance>.hooks.* to register and clean up.
import Addon from "./addon";
import { config } from "../package.json";

const Z = Zotero as unknown as Record<string, unknown>;

if (!Z[config.addonInstance]) {
  _globalThis.addon = new Addon();
  Z[config.addonInstance] = _globalThis.addon;
}
