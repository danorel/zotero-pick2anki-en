// ============ Test runner ============
// 1) Bundle test/integration.ts into a Node ESM file with esbuild (reuses the plugin TS sources)
// 2) Run it with node and print the results
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "test/dist/integration.mjs");

await build({
  entryPoints: [resolve(root, "test/integration.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile,
  // jsdom stays external and is resolved by Node from node_modules
  external: ["jsdom"],
  // The plugin imports CSS as text (reader style injection), so use the same loader
  loader: { ".css": "text" },
  logLevel: "warning",
});

const child = spawn(process.execPath, [outfile], { stdio: "inherit", cwd: root });
child.on("exit", (code) => process.exit(code ?? 1));
