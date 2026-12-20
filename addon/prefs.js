/* eslint-disable no-undef */
// Default preferences (Zotero reads this file on install and startup).
// Key names match the settings of the Obsidian Pick2anki plugin. zotero-plugin-scaffold
// adds the package prefix, giving extensions.zotero.zoteropick2anki.<key>.
// Arrays and objects are stored as JSON strings (prefs support only bool / int / string).
pref("triggerMode", "direct");          // direct | ctrl
pref("triggerDebounce", 500);           // reserved: matches the Obsidian schema
pref("onlineDictSources", "[\"cambridge\",\"oxford\"]");
pref("ankiEnabled", false);
pref("ankiConnectUrl", "http://127.0.0.1:8765");
pref("ankiDeck", "");
pref("ankiNoteType", "");
pref("ankiFieldMap", "{}");
pref("ankiAutoAdd", false);
pref("ankiDup", "skip");                // skip | add
pref("ankiDupScope", "deck");           // deck | model
pref("ankiTags", "pick2anki");
pref("popupWidth", 400);                // Zotero only: popup width (px)
pref("popupMaxHeight", 260);            // Zotero only: popup max height (px)
pref("sentenceExpand", true);           // Zotero only: expand selection to sentence
pref("showCite", true);                 // Zotero only: attach item citation
pref("edgeTtsFallback", false);         // Zotero only: Edge TTS audio fallback (off: slow, unreliable)
pref("wordwiseReverse", true);          // fill the Wordwise reverse card fields
