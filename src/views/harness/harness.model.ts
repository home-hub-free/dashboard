/**
 * The Catalina tab: every member's typed conversations with the house's brain (repo `harness/`).
 * Left: the conversations. Right: the open one (drawn by transcript.ts, outside bindrjs) and the composer.
 * The owner also gets the rooms' spoken conversations (to read), the harness's files and the machine switch.
 */

/** One row of the conversation list. */
export type HarnessRow = {
  id: string;
  title: string;
  /** Compact relative time («ahora», «12 min», «3 h», «mar»). */
  when: string;
  /** Catalina is working in it right now. */
  busy: boolean;
  active: boolean;
  /** A small label before the time: the room of a spoken conversation, or «máquina». "" = none. */
  tag: string;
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
  /** The signed-in member administers the house: the panes and switches below are theirs alone. */
  owner: boolean;
  /** What the left pane lists: the member's conversations, or (owner) the rooms' spoken ones, or the harness's files. */
  leftPane: "mine" | "voice" | "files";
  fileRows: HarnessFileRow[];
  fileCrumbs: HarnessCrumb[];
  /** The file open in the right pane ("" = none: the conversation shows). */
  filePath: string;
  fileNote: string;

  // ── the open conversation ───────────────────────────────────────────────
  /** A room's spoken conversation: it is read here, not typed into. */
  voice: boolean;
  /** The machine's tools are switched on in it (owner only). */
  machine: boolean;
  busy: boolean;
  mode: "ask" | "auto";
  thinking: boolean;
  /** "2.7k / 8.2k" */
  ctxLabel: string;
  ctxPercent: number;
  /** ok under 60%, warn to 80%, full above. */
  ctxLevel: "ok" | "warn" | "full";
  /** The event stream is connected. */
  live: boolean;
  /** The model server answers. */
  up: boolean;
  /** Images attached to the next message. */
  images: number;
  canImages: boolean;
  promptText: string;

  select: (id: string) => void;
  remove: (id: string, event: Event) => void;
  startNew: () => void;
  setLeft: (pane: "mine" | "voice" | "files") => void;
  openEntry: (path: string, dir: boolean) => void;
  closeFile: () => void;
  showList: () => void;
  send: () => void;
  stop: () => void;
  key: (event: KeyboardEvent) => void;
  grow: (el: HTMLTextAreaElement) => void;
  toggleMachine: () => void;
  setMode: (mode: "ask" | "auto") => void;
  toggleThinking: () => void;
  compact: () => void;
  pickImage: () => void;
  imagePicked: (input: HTMLInputElement) => void;
  clearImages: () => void;
};
