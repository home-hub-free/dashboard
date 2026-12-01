/**
 * The Gemma tab: the agent harness (repo `harness/`, Pi on the house's local model) for the house's owner.
 * Left: the conversations. Right: the open one (drawn by transcript.ts, outside bindrjs) and the composer.
 */

/** One row of the conversation list. */
export type HarnessRow = {
  id: string;
  title: string;
  /** Compact relative time ("now", "12m", "3h", "Tue"). */
  when: string;
  /** Gemma is working in it right now. */
  busy: boolean;
  active: boolean;
  /** A conversation with Gemma in Catalina's place (house tools only). */
  house: boolean;
};

/** One row of the file browser. */
export type HarnessFileRow = { name: string; path: string; dir: boolean; meta: string; active: boolean };
export type HarnessCrumb = { name: string; path: string };

export type HarnessState = {
  rows: HarnessRow[];
  loaded: boolean;
  /** Why the screen cannot work (the service is down, the hub refused). Empty when fine. */
  error: string;
  activeId: string;
  title: string;
  /** Narrow screens show ONE pane at a time. */
  mobilePane: "list" | "chat";
  /** What the left pane lists: the conversations, or the harness's own files. */
  leftPane: "chats" | "files";
  fileRows: HarnessFileRow[];
  fileCrumbs: HarnessCrumb[];
  /** The file open in the right pane ("" = none: the conversation shows). */
  filePath: string;
  fileNote: string;
  /** The open conversation is Gemma in Catalina's place. */
  house: boolean;

  // ── the open conversation ───────────────────────────────────────────────
  busy: boolean;
  mode: "ask" | "auto";
  /** write: answers for the screen; speak: answers a voice can say. */
  answer: "speak" | "write";
  thinking: boolean;
  /** "2.7k / 12.3k" */
  ctxLabel: string;
  ctxPercent: number;
  /** ok under 60%, warn to 80%, full above: compaction comes at 75%. */
  ctxLevel: "ok" | "warn" | "full";
  /** The event stream is connected. */
  live: boolean;
  model: string;
  modelUp: boolean;
  /** Images attached to the next message. */
  images: number;
  canImages: boolean;
  promptText: string;

  select: (id: string) => void;
  remove: (id: string, event: Event) => void;
  startNew: () => void;
  startHouse: () => void;
  setLeft: (pane: "chats" | "files") => void;
  openEntry: (path: string, dir: boolean) => void;
  closeFile: () => void;
  showList: () => void;
  send: () => void;
  stop: () => void;
  key: (event: KeyboardEvent) => void;
  grow: (el: HTMLTextAreaElement) => void;
  setMode: (mode: "ask" | "auto") => void;
  setAnswer: (answer: "speak" | "write") => void;
  toggleThinking: () => void;
  compact: () => void;
  pickImage: () => void;
  imagePicked: (input: HTMLInputElement) => void;
  clearImages: () => void;
};
