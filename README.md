# zotero-pick2anki-en

> English fork of [soyami/zotero-pick2anki](https://github.com/soyami/zotero-pick2anki).

A Zotero dictionary plugin: select an English word or phrase in the built-in PDF/EPUB reader, read English definitions in the selection popup, and add an Anki card through AnkiConnect in one click, including the sentence the word appeared in.

- **Requirements**: Zotero 7 or later. Writing cards needs Anki desktop with the [AnkiConnect](https://foosoft.net/projects/anki-connect/) add-on (default `127.0.0.1:8765`). Looking words up works without Anki. No account, no API key.
- **Dictionaries**: Cambridge and Oxford Advanced Learner's (English definitions).
- **Complementary to [Translate for Zotero](https://github.com/windingwind/zotero-pdf-translate)**: that plugin translates sentences, this one collects vocabulary. Both add a panel to the same selection popup and can be enabled together.

## What changed from upstream

- English UI, card text and code.
- The Youdao, Bing and Collins sources (Chinese glosses) are removed, along with the Youdao pronunciation fallback.
- The card sentence is taken around the word you actually selected, not its first occurrence on the page.
- The settings dropdowns are XUL menulists.
- New add-on ID, `zoteropick2anki-en@danorel.github.io`. Preference keys are unchanged, so existing settings carry over. Stored ids of removed dictionaries are ignored.

Disable or remove the upstream plugin before installing this one: both use the same preference keys and internal namespace.

## Install

1. Get `zotero-pick2anki-en.xpi` (build it as below; it lands in `.scaffold/build/`).
2. In Zotero: **Tools → Plugins → gear icon → Install Plugin From File…** and choose the `.xpi`.
3. Restart Zotero, then open **Settings → Pick2anki EN**.

### Build from source

```bash
npm ci            # Node >= 22.8
npm run build     # type check + package .scaffold/build/zotero-pick2anki-en.xpi
npm test          # offline unit tests, then integration tests (see below)
npm start         # dev mode with hot reload (needs .env, see .env.example)
npm run icons     # regenerate the icons
```

`npm test` needs network access, and Anki running with AnkiConnect. The integration tests create a temporary deck in your Anki collection and delete it afterwards. The audio and source checks fail if no note type in the collection has enough fields; importing the template below avoids that.

## Use

### Look up a word

Select an English word or short phrase (up to 5 words or 60 characters) in the reader. The popup shows part of speech, definitions and examples from the first two dictionaries that return a result. In manual trigger mode, click **🔍 Look up** first.

In **Settings → Pick2anki EN** you can drag dictionaries to reorder them, disable one, and test connectivity.

### Add an Anki card

1. Install Anki desktop and the AnkiConnect add-on (code `2055492159`).
2. Optionally import `Pick2anki-Anki-template.apkg`, a note type with the fields listed below.
3. In **Settings → Pick2anki EN → Anki cards**, enable cards, click **Connect and load**, then pick the deck, the note type and a field for each content.
4. Select a word and click **➕ Anki**. The button shows ⏳, then ✔ (added) or ↺ (already exists).

| Content | Template field | What is written |
|---|---|---|
| Word / phrase | `Word` | the selected word |
| Context sentence | `Context` | the sentence containing it, then `From: Title · Authors · (Year) · Journal` |
| Pronunciation (IPA) | `Phonetic` | UK / US transcription |
| Single definition | `SingleDef` | first definition with its example |
| All definitions | `AllDefs` | every definition with its example |
| Examples | `Examples` | examples only (already included under definitions) |
| Extra information | `Extra` | word forms and collocations, when a source provides them |
| Audio file | `Audio` | mp3 stored in the Anki media collection |
| Source | `Source` | dictionary links, `Source: zotero://…` and the citation |

An empty mapping means the content is not written. Several contents may share one field.

### From an existing highlight

Right-click a highlight or underline (on the page or in the sidebar, or use its "…" button) and choose **Add to Anki**.

- Up to 3 words highlighted: that is the word. The sentence is taken from the PDF page; in EPUB and web snapshots, or when the highlight cannot be located, the card front shows the word only.
- A longer highlight: put the word first in the annotation comment. The highlighted text becomes the sentence.

Progress is shown in the bottom-right corner of the reader. The annotation gets the tag `anki` once the card is written, and tagged annotations are skipped. Remove the tag to add it again.

### All pending highlights (for example from an iPad)

1. Highlight words while reading on the iPad. For a longer highlight, put the word first in the comment.
2. Let both devices sync.
3. On the computer, with Anki running, select books or their PDF/EPUB attachments, then right-click → **Add pending highlights to Anki**. The same command is in the **Tools** menu; with no item selected it takes everything in the selected collection.

Highlights are added one at a time, and a summary appears at the end. Added ones, and ones Anki already has, get the tag `anki` and are skipped next time; failed ones stay untagged, so run the command again to retry. No page is open during a batch, so a short highlight gives a card front with the word only, and its reverse card has no context sentence. Highlight the sentence and name the word in the comment if you want the sentence on the card.

### Wordwise note type

For an existing "Wordwise" note type, paste this into **Settings → Pick2anki EN → Import / backup**, then enable Anki cards and pick a deck:

```json
{"ankiNoteType":"Wordwise","ankiFieldMap":{"word":"Word","context":"Context","wordwise_front":"FrontContext","wordwise_back":"Back","wordwise_back_def_only":"BackDefOnly","wordwise_reverse":"Reverse"}}
```

The front shows the sentence with the word highlighted; the back shows pronunciation with audio, up to three definitions, the context with a link to the Zotero item, and up to three examples. The plugin only uses the note type's class names and never changes the note type. It also fills the first field, `Key`, as `<word>_en_english`, because Anki rejects notes whose first field is empty.

#### Reverse card (definition → word)

The note type's second card is shown only when `Reverse` is non-empty. Its front is `BackDefOnly`: the first definition with its part of speech, and the context sentence with the word and its regular inflections replaced by `_____`. If nothing in the sentence could be masked (for example an irregular form such as "ran"), the sentence is left out so the answer is not given away. The answer side is the same `Back` as on the first card.

Turn **Create reverse card** off to leave both fields empty. If you set up the mapping before version 1.0.12, paste the JSON above again. Cards already in Anki are not changed.

## Settings

| Setting | Key | Default |
|---|---|---|
| Trigger mode | `triggerMode` | `direct` (`ctrl` = click to look up) |
| Dictionaries and order | `onlineDictSources` | `["cambridge","oxford"]` |
| Enable Anki cards | `ankiEnabled` | `false` |
| AnkiConnect address | `ankiConnectUrl` | `http://127.0.0.1:8765` |
| Deck / note type | `ankiDeck` / `ankiNoteType` | empty |
| Field mapping | `ankiFieldMap` | `{}` |
| Add card after lookup | `ankiAutoAdd` | `false` |
| Duplicate cards | `ankiDup` / `ankiDupScope` | `skip` / `deck` |
| Card tags | `ankiTags` | `pick2anki` |
| Popup width / max height | `popupWidth` / `popupMaxHeight` | `400` / `260` |
| Expand to sentence | `sentenceExpand` | `true` |
| Attach citation | `showCite` | `true` |
| Edge TTS audio fallback | `edgeTtsFallback` | `false` |
| Create reverse card | `wordwiseReverse` | `true` |

Settings are stored under `extensions.zotero.zoteropick2anki.*`. Settings exported from the Obsidian Pick2anki plugin (`data.json`) can be pasted into **Import / backup**.

## Known limitations

- **Sentence extraction is heuristic.** It relies on the PDF text layer. Paragraph gaps and font size changes end a sentence; a title and an author line set in the same size may still be joined. If nothing suitable is found, the selected text is used. EPUB falls back more often.
- **Dictionary pages are parsed from HTML** and can change or block requests. A failing source is skipped.
- **Edge TTS is best effort**: the browser WebSocket cannot set the headers Microsoft expects. If no audio is obtained, the card is written without it.
- **Updates**: Zotero checks `update.json` in this repository's `release` release. Until one is published, the update check finds nothing.

## Privacy and network access

- **Lookup**: HTTPS requests to Cambridge and Oxford, and mp3 downloads from them. No personal data or document content is sent beyond the looked-up word.
- **Card writing**: local calls to AnkiConnect only.
- **Edge TTS** (off by default): sends the word to Microsoft's speech service.
- **Update check**: Zotero fetches `update.json` from this repository's releases.
- No telemetry, no accounts, no API keys.

## Release

Change `version` in `package.json`, commit and push, then push a numeric tag equal to the version (for example `1.0.7`). `.github/workflows/release.yml` builds the `.xpi`, attaches it to that release and refreshes `update.json` under the `release` tag.

## License and credits

MIT (`LICENSE`). Derived from the MIT-licensed Obsidian plugin [Pick2anki](https://github.com/soyami/pick2anki) by soyami; its license text is in `LICENSE-Pick2anki`.

- [zotero-plugin-template](https://github.com/windingwind/zotero-plugin-template) (AGPL-3.0-or-later): project layout, build configuration and bootstrap skeleton.
- [zotero-pdf-translate](https://github.com/windingwind/zotero-pdf-translate) (AGPL-3.0-or-later): architecture idea only (a panel in the reader's selection popup); no code copied.
- [AnkiConnect](https://foosoft.net/projects/anki-connect/): local JSON-RPC bridge to Anki.

Dictionary content belongs to the respective publishers. The plugin parses their pages for personal study; follow their terms of use.
