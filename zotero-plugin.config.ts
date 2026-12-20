import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

// Follows the zotero-plugin.config.ts of windingwind/zotero-plugin-template
// (zotero-plugin-scaffold): copy addon/ → replace __placeholders__ → merge the manifest →
// generate typings → bundle src/index.ts with esbuild → pack the .xpi (.scaffold/build/).
export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  // Fixed .xpi file name (the default would be the kebab-cased name)
  xpiName: "zotero-pick2anki-en",
  // Update manifest URL, checked by Zotero for new versions and compatibility ranges.
  // The manifest must have an update_url (Zotero rejects an empty one). Repository:
  // https://github.com/danorel/zotero-pick2anki-en
  updateURL: "https://github.com/danorel/zotero-pick2anki-en/releases/download/release/update.json",
  // Download URL template written to update_link in update.json.
  // The scaffold default prefixes the version with "v" (.../download/v{{version}}/...),
  // but tags here are plain numbers (e.g. 1.0.7), so the template omits it.
  xpiDownloadLink: "https://github.com/{{owner}}/{{repo}}/releases/download/{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    fluent: {
      // UI strings live in the TS sources (English), Fluent is not used. The scaffold still
      // generates i10n types, so keep them outside the tsconfig include to avoid tsc errors
      // when there are no FTL files.
      dts: ".scaffold/typings/i10n.d.ts",
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV || "production"}"`,
        },
        bundle: true,
        target: "firefox115",
        // bundle addon/content/zopick2anki.css as text (injected as <style> in the reader iframe)
        loader: {
          ".css": "text",
        },
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },
});
