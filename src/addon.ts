// ============ Plugin instance (Zotero.<addonInstance>, used by the pane and console) ============
import { config } from "../package.json";
import hooks from "./hooks";
import { api } from "./modules/api";
import type { Pick2ankiApi } from "./modules/api";

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    env: "development" | "production";
    initialized: boolean;
  };
  /** Lifecycle hooks (bootstrap.js calls Zotero.<addonInstance>.hooks.*) */
  public hooks: typeof hooks;
  /** Public API: the preference pane's onload calls Zotero.<addonInstance>.api.* */
  public api: Pick2ankiApi;

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
    };
    this.hooks = hooks;
    this.api = api;
  }
}

export default Addon;
