// Offline test of the preference pane dropdowns (XUL elements are plain elements in jsdom).
import "./zotero-stub";
import { it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { renderPrefsPane } from "../src/modules/prefs-ui";
import { getSettings } from "../src/modules/settings-store";

it("builds XUL menulists that show and save the setting", () => {
  const dom = new JSDOM("<div id='host'></div>");
  const doc = dom.window.document;
  Object.assign(doc, { createXULElement: (tag: string) => doc.createElement(tag) });
  renderPrefsPane(doc, doc.getElementById("host") as HTMLElement);

  const list = doc.querySelector("menulist") as Element & { value?: string };
  assert.equal(doc.querySelector("select"), null);
  assert.equal(list.getAttribute("value"), "direct");
  assert.deepEqual(Array.from(list.querySelectorAll("menuitem"), (i) => i.getAttribute("value")), ["direct", "ctrl"]);

  list.value = "ctrl";
  list.dispatchEvent(new dom.window.Event("command"));
  assert.equal(getSettings().triggerMode, "ctrl");
});
