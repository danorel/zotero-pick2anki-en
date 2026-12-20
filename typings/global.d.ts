// ============ Global declarations (bootstrap.js sandbox variables + non-TS modules) ============

declare const _globalThis: {
  [key: string]: any;
  Zotero: typeof Zotero;
  addon: import("../src/addon").default;
};

/** ctx.rootURI from bootstrap.js (the plugin root) */
declare const rootURI: string;

declare const addon: import("../src/addon").default;

/** build environment injected by esbuild define */
declare const __env__: "production" | "development";

/** CSS text loaded by esbuild's text loader (see zotero-plugin.config.ts) */
declare module "*.css" {
  const content: string;
  export default content;
}
