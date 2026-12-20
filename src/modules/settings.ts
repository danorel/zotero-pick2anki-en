// ============ Online dictionaries (Oxford / Cambridge) ============
export type OnlineDictSource = "cambridge" | "oxford";

export const ONLINE_DICT_SOURCES: OnlineDictSource[] = ["cambridge", "oxford"];

export const ONLINE_DICT_NAMES: Record<OnlineDictSource, string> = {
  oxford: "Oxford Advanced Learner's Dictionary",
  cambridge: "Cambridge Dictionary",
};

// ============ Anki card contents (fixed list; the user maps each to a note type field) ============
export type AnkiFieldSource =
  | "word"        // word or phrase
  | "context"     // sentence containing the word
  | "phonetic"    // transcription
  | "def_single"  // single definition
  | "def_all"     // all definitions
  | "examples"    // examples
  | "extra"       // extra information (forms, collocations)
  | "audio"       // audio file (Anki media collection)
  | "source"      // dictionary links + item link
  | "wordwise_front"  // styled front for the Wordwise note type
  | "wordwise_back"   // styled back for the Wordwise note type
  | "wordwise_back_def_only"  // Wordwise reverse card front: definition + masked sentence
  | "wordwise_reverse";       // flag that makes Anki generate the reverse card

export const ANKI_FIELD_SOURCES: AnkiFieldSource[] = [
  "word", "context", "phonetic", "def_single", "def_all",
  "examples", "extra", "audio", "source", "wordwise_front", "wordwise_back",
  "wordwise_back_def_only", "wordwise_reverse",
];

export const ANKI_SOURCE_LABELS: Record<AnkiFieldSource, string> = {
  word: "Word / phrase",
  context: "Context sentence",
  phonetic: "Pronunciation (IPA)",
  def_single: "Single definition",
  def_all: "All definitions",
  examples: "Examples",
  extra: "Extra information",
  audio: "Audio file",
  source: "Source",
  wordwise_front: "Wordwise card front (HTML)",
  wordwise_back: "Wordwise card back (HTML)",
  wordwise_back_def_only: "Wordwise reverse card front (HTML)",
  wordwise_reverse: "Wordwise reverse card flag",
};

/** Example field name for each content source */
export const ANKI_SOURCE_PLACEHOLDERS: Record<AnkiFieldSource, string> = {
  word: "e.g. Word",
  context: "e.g. Sentence",
  phonetic: "e.g. Phonetic",
  def_single: "e.g. Meaning",
  def_all: "e.g. Details",
  examples: "e.g. Example",
  extra: "e.g. Extra",
  audio: "e.g. Sound",
  source: "e.g. Source",
  wordwise_front: "e.g. FrontContext",
  wordwise_back: "e.g. Back",
  wordwise_back_def_only: "e.g. BackDefOnly",
  wordwise_reverse: "e.g. Reverse",
};

// ============ Plugin settings (dictionary lookup + Anki cards) ============
// Key names, defaults and ranges follow the Obsidian Pick2anki plugin;
// Zotero-only keys are appended at the end.
export interface Pick2ankiSettings {
  // trigger
  triggerMode: "direct" | "ctrl";
  triggerDebounce: number;
  // dictionaries
  onlineDictSources: OnlineDictSource[];
  // Anki (AnkiConnect)
  ankiEnabled: boolean;
  ankiConnectUrl: string;
  ankiDeck: string;
  ankiNoteType: string;
  // content source -> field name in the user's note type (empty = not written)
  ankiFieldMap: Partial<Record<AnkiFieldSource, string>>;
  ankiAutoAdd: boolean;       // add a card automatically after lookup
  ankiDup: "skip" | "add";    // duplicate handling
  ankiDupScope: "deck" | "model";
  ankiTags: string;           // comma-separated tags

  // ---- Zotero-only settings (all have defaults) ----
  popupWidth: number;         // popup width (px), fixed so it does not feed the host's max-content
  popupMaxHeight: number;     // popup max height (px); only definitions scroll
  sentenceExpand: boolean;    // use the whole sentence from PDF/EPUB, else the selection
  showCite: boolean;          // attach citation to context/source fields
  edgeTtsFallback: boolean;   // Edge TTS as last audio fallback (slow, unreliable; off)
  wordwiseReverse: boolean;   // fill the reverse card fields (definition -> word)
}

export const DEFAULT_SETTINGS: Pick2ankiSettings = {
  triggerMode: "direct",
  triggerDebounce: 500,
  onlineDictSources: ["cambridge", "oxford"],
  ankiEnabled: false,
  ankiConnectUrl: "http://127.0.0.1:8765",
  ankiDeck: "",
  ankiNoteType: "",
  ankiFieldMap: {},
  ankiAutoAdd: false,
  ankiDup: "skip",
  ankiDupScope: "deck",
  ankiTags: "pick2anki",

  popupWidth: 400,
  popupMaxHeight: 260,
  sentenceExpand: true,
  showCite: true,
  edgeTtsFallback: false,
  wordwiseReverse: true,
};
