// The preference pane is registered once per plugin lifecycle.
import "./zotero-stub";
import { it } from "node:test";
import assert from "node:assert/strict";
import hooks from "../src/hooks";

it("registers one pane across repeated startups and window loads, and removes it", async () => {
  const Z = (globalThis as any).Zotero;
  let panes: Array<{ id: string; label: string }> = [];
  Z.initializationPromise = Z.unlockPromise = Z.uiReadyPromise = Promise.resolve();
  Z.PreferencePanes = {
    register: async (o: { id: string; label: string }) => {
      if (panes.some((p) => p.id === o.id)) throw new Error("already registered");
      panes.push(o);
      return o.id;
    },
    unregister: (id: string) => { panes = panes.filter((p) => p.id !== id); },
  };

  await Promise.all([hooks.onStartup(), hooks.onStartup()]);
  await hooks.onMainWindowLoad(null);
  assert.deepEqual(panes.map((p) => [p.id, p.label]),
    [["zoteropick2anki-en@danorel.github.io-prefpane", "Pick2anki EN"]]);

  hooks.onShutdown();
  assert.equal(panes.length, 0);
  await hooks.onStartup();
  assert.equal(panes.length, 1);
});
