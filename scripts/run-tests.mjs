// ============ Test runner ============
// 1) Bundle each test file into a Node ESM file with esbuild (reuses the plugin TS sources)
// 2) Run them with node (offline unit tests first) and print the results
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
for (const name of ["page-text.test", "prefs-ui.test", "wordwise.test", "annotation.test", "hooks.test", "batch.test", "integration"]) {
  const outfile = resolve(root, `test/dist/${name}.mjs`);
  await build({
    entryPoints: [resolve(root, `test/${name}.ts`)],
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
  const code = await new Promise((done) => {
    spawn(process.execPath, [outfile], { stdio: "inherit", cwd: root }).on("exit", done);
  });
  if (code !== 0) process.exitCode = code ?? 1;
}
