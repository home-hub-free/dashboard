import { Component } from "../../core/component";
import template from "./harness.html?raw";
import { HarnessFileRow, HarnessRow, HarnessState } from "./harness.model";
import { HarnessApi, openStream, SessionRow, SessionState, Snapshot, StreamEvent } from "./harness.api";
import { currentUser } from "../../utils/auth";
import { Transcript } from "./transcript";
import { markdown } from "./markdown";
import { showToaster } from "../../components/popup-message/popup-message";
import { storageGet, storageSet } from "../../utils/utils.service";

const LAST_KEY = "harnessSession";
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "ahora";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return new Date(t).toLocaleDateString("es-MX", { weekday: "short" });
  return new Date(t).toLocaleDateString("es-MX", { month: "short", day: "numeric" });
}

const NEW_TITLE = "Nueva conversación";
const toast = (message: string) => showToaster({ from: "bottom", message, timer: 3000 });

// nginx lets 1 MB through on /api/: three images of at most 280 KB of base64 each fit under it with the text.
const MAX_IMAGES = 3;
const IMAGE_BUDGET = 280_000;

/** A picked photo, made small enough to send: longest side 1024 px, JPEG, stepped down until it fits the budget.
 *  → base64 without the data: prefix. */
async function shrink(file: File): Promise<{ data: string; mimeType: string }> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  let data = "";
  for (const [side, quality] of [[1024, 0.85], [1024, 0.7], [768, 0.7], [640, 0.6], [480, 0.5]] as const) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    data = canvas.toDataURL("image/jpeg", quality).split(",")[1];
    if (data.length <= IMAGE_BUDGET) break;
  }
  return { data, mimeType: "image/jpeg" };
}

class HarnessContentClass extends Component<HarnessState> {
  private transcript?: Transcript;
  private closeStream?: () => void;
  private sessions: SessionRow[] = [];
  private attached: { data: string; mimeType: string }[] = [];
  private poll?: number;
  private downTimer?: number;

  mount() {
    this.createBind({
      id: "harness",
      template,
      bind: {
        rows: [],
        loaded: false,
        error: "",
        activeId: "",
        title: NEW_TITLE,
        mobilePane: "chat",
        owner: !!currentUser()?.owner,
        leftPane: "mine",
        fileRows: [],
        fileCrumbs: [],
        filePath: "",
        fileNote: "",
        voice: false,
        machine: false,
        busy: false,
        mode: "ask",
        thinking: false,
        ctxLabel: "",
        ctxPercent: 0,
        ctxLevel: "ok",
        live: false,
        up: true,
        images: 0,
        canImages: false,
        promptText: "",

        select: (id: string) => void this.open(id),
        remove: (id: string, event: Event) => {
          event.stopPropagation(); // do not also open the row being deleted
          void this.remove(id);
        },
        startNew: () => void this.startNew(),
        setLeft: (pane) => {
          if (this.bind.leftPane === pane || !this.bind.owner) return;
          this.bind.leftPane = pane;
          if (pane === "files") { if (!this.bind.fileRows.length) void this.browse(""); return; }
          this.sessions = [];
          this.paintList();
          void this.refreshList().catch(() => {});
        },
        openEntry: (path: string, dir: boolean) => void (dir ? this.browse(path) : this.view(path)),
        closeFile: () => this.closeFile(),
        showList: () => { this.bind.mobilePane = "list"; },
        send: () => void this.send(),
        stop: () => { if (this.bind.activeId) void HarnessApi.abort(this.bind.activeId).catch(() => {}); },
        key: (event: KeyboardEvent) => {
          // Enter sends; Shift+Enter is a new line. Not while an input method is composing a character.
          if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            void this.send();
          }
        },
        grow: (el: HTMLTextAreaElement) => {
          el.style.height = "auto";
          el.style.height = `${el.scrollHeight}px`;
          this.typing();
        },
        toggleMachine: () => {
          if (!this.bind.activeId || !this.bind.owner || this.bind.voice || this.bind.busy) return;
          this.bind.machine = !this.bind.machine;
          void HarnessApi.settings(this.bind.activeId, { machine: this.bind.machine }).catch((e) => toast(e.message));
        },
        setMode: (mode) => {
          if (!this.bind.activeId || this.bind.mode === mode) return;
          this.bind.mode = mode;
          void HarnessApi.settings(this.bind.activeId, { mode }).catch((e) => toast(e.message));
        },
        toggleThinking: () => {
          if (!this.bind.activeId) return;
          this.bind.thinking = !this.bind.thinking;
          void HarnessApi.settings(this.bind.activeId, { thinking: this.bind.thinking }).catch((e) => toast(e.message));
        },
        compact: () => {
          if (!this.bind.activeId || this.bind.busy) return;
          void HarnessApi.compact(this.bind.activeId).catch((e) => toast(e.message));
        },
        pickImage: () => (document.getElementById("hx-file") as HTMLInputElement | null)?.click(),
        imagePicked: (input: HTMLInputElement) => void this.addImages(input),
        clearImages: () => { this.attached = []; this.bind.images = 0; },
      },
      ready: () => void this.start(),
    });
  }

  unmount() {
    this.closeStream?.();
    this.closeStream = undefined;
    if (this.poll) window.clearInterval(this.poll);
    this.poll = undefined;
    window.clearTimeout(this.downTimer);
    this.transcript = undefined;
    super.unmount();
  }

  private async start() {
    const root = document.getElementById("hx-transcript");
    if (!root) return;
    this.transcript = new Transcript(root, this.bind.owner, {
      approve: (callId, allow, always) => {
        if (this.bind.activeId) void HarnessApi.approve(this.bind.activeId, callId, allow, always).catch((e) => toast(e.message));
      },
      example: (text) => this.fill(text),
    });
    this.transcript.watchScroll();

    try {
      const info = await HarnessApi.info();
      if (!this.mounted) return;
      this.bind.up = info.modelServer;
      this.bind.canImages = info.images;
      await this.refreshList();
    } catch (e: any) {
      if (!this.mounted) return;
      this.bind.error = e?.message || "Catalina no está disponible ahora.";
      this.bind.loaded = true;
      return;
    }
    if (!this.mounted) return;

    // Back to the conversation that was open, else the newest one, else a fresh one.
    const last = storageGet(LAST_KEY) as string | null;
    const target = this.sessions.find((s) => s.id === last) || this.sessions[0];
    if (target) await this.open(target.id, false);
    else await this.startNew(false);

    // The list's times and "working" dots go stale on their own; the open conversation has its stream.
    this.poll = window.setInterval(() => { if (this.mounted && !document.hidden) void this.refreshList().catch(() => {}); }, 20_000);
  }

  private async refreshList() {
    const pane = this.bind.leftPane;
    const rows = await HarnessApi.list(pane === "voice");
    if (!this.mounted || this.bind.leftPane !== pane) return;   // the pane changed while the list was on its way
    this.sessions = rows;
    this.paintList();
    this.bind.loaded = true;
  }

  private paintList() {
    const rows: HarnessRow[] = this.sessions.map((s) => ({ id: s.id, title: s.title || NEW_TITLE, when: relativeTime(s.modified), busy: s.busy, active: s.id === this.bind.activeId, tag: s.talk ? s.talk : s.machine ? "máquina" : "" }));
    // Reassign only when something a row shows changed: the keyed rows then keep their DOM.
    if (JSON.stringify(rows) !== JSON.stringify(this.bind.rows)) this.bind.rows = rows;
  }

  /** Typing has begun: ask the harness to read the house now (at most every 5 s), so the sentence finds the model
   *  ready. Never while it is working, and not in a room's conversation, which is only read here. */
  private lastWarm = 0;
  private typing() {
    if (this.bind.voice || !this.bind.activeId || this.bind.busy) return;
    const now = Date.now();
    if (now - this.lastWarm < 5000) return;
    this.lastWarm = now;
    void HarnessApi.warm(this.bind.activeId).catch(() => {});
  }

  private async startNew(show = true) {
    // A new conversation is the member's own: the list goes back to theirs first.
    if (this.bind.leftPane !== "mine") { this.bind.leftPane = "mine"; await this.refreshList().catch(() => {}); }
    // An untouched new conversation is reused instead of piling up empty ones.
    const empty = this.sessions.find((s) => s.messages === 0 && !s.machine);
    try {
      const id = empty ? empty.id : (await HarnessApi.create()).id;
      if (!empty) await this.refreshList();
      await this.open(id, show);
    } catch (e: any) {
      toast(e?.message || "No se pudo empezar la conversación.");
    }
  }

  private async open(id: string, show = true) {
    if (!this.mounted) return;
    this.closeFile();
    this.closeStream?.();
    this.bind.activeId = id;
    storageSet(LAST_KEY, id);
    if (show) this.bind.mobilePane = "chat";
    this.paintList();
    // "reconnecting…" is for a stream that stays down, not for the moment before it first connects.
    window.clearTimeout(this.downTimer);
    this.bind.live = true;
    this.closeStream = openStream(id, (e) => this.onEvent(id, e), (live) => {
      if (!this.mounted || this.bind.activeId !== id) return;
      window.clearTimeout(this.downTimer);
      if (live) this.bind.live = true;
      else this.downTimer = window.setTimeout(() => { if (this.mounted && this.bind.activeId === id) this.bind.live = false; }, 1500);
    });
    if (show) document.getElementById("hx-prompt")?.focus({ preventScroll: true });
  }

  private onEvent(id: string, e: StreamEvent) {
    if (!this.mounted || this.bind.activeId !== id) return;
    if (e.t === "snapshot") {
      this.transcript?.reset(e as unknown as Snapshot);
      this.applyState(e as unknown as SessionState);
      return;
    }
    if (e.t === "state") return this.applyState(e as unknown as SessionState);
    this.transcript?.event(e);
    // A first message names the conversation, and a finished run reorders the list.
    if (e.t === "user" || e.t === "idle") void this.refreshList().catch(() => {});
  }

  private applyState(s: SessionState) {
    const b = this.bind;
    const row = this.sessions.find((x) => x.id === s.id);
    const title = s.name || row?.title || NEW_TITLE;
    if (b.title !== title) b.title = title;
    if (b.busy !== s.busy) b.busy = s.busy;
    if (b.mode !== s.mode) b.mode = s.mode;
    if (b.thinking !== s.thinking) b.thinking = s.thinking;
    const voice = !s.user;
    if (b.voice !== voice) b.voice = voice;
    if (b.machine !== !!s.machine) b.machine = !!s.machine;
    const tokens = s.context.tokens ?? 0;
    const pct = Math.min(100, Math.round((tokens / s.context.window) * 100));
    const label = `${k(tokens)} / ${k(s.context.window)}`;
    if (b.ctxLabel !== label) b.ctxLabel = label;
    if (b.ctxPercent !== pct) b.ctxPercent = pct;
    const level = pct >= 80 ? "full" : pct >= 60 ? "warn" : "ok";
    if (b.ctxLevel !== level) b.ctxLevel = level;
    if (!s.busy) this.transcript?.setWorking(false);
  }

  // ── the harness's own files ─────────────────────────────────────────────
  private async browse(path: string) {
    try {
      const out = await HarnessApi.files(path);
      if (!this.mounted) return;
      const parts = out.path ? out.path.split("/") : [];
      // "var/harness" is one root, so its two words are one crumb.
      const roots = ["var/harness", "harness"];
      const root = roots.find((r) => out.path === r || out.path.startsWith(r + "/"));
      const rest = root ? out.path.slice(root.length).split("/").filter(Boolean) : parts;
      const crumbs = [{ name: "archivos", path: "" }];
      if (root) crumbs.push({ name: root, path: root });
      rest.forEach((name, i) => crumbs.push({ name, path: `${root}/${rest.slice(0, i + 1).join("/")}` }));
      this.bind.fileCrumbs = crumbs;
      this.bind.fileRows = out.entries.map((e): HarnessFileRow => ({ name: e.name, path: e.path, dir: e.dir, meta: e.dir ? "carpeta" : `${size(e.size)} · ${relativeTime(e.modified)}`, active: e.path === this.bind.filePath }));
    } catch (e: any) {
      toast(e?.message || "No se pudieron leer los archivos.");
    }
  }

  private async view(path: string) {
    const box = document.getElementById("hx-fileview");
    if (!box) return;
    try {
      const f = await HarnessApi.file(path);
      if (!this.mounted) return;
      box.textContent = "";
      if (f.binary) box.appendChild(Object.assign(document.createElement("p"), { className: "hx-note", textContent: "Este archivo no es de texto." }));
      else if (/\.md$/i.test(f.path)) {
        // A Markdown file is shown as it reads. markdown() escapes before it marks up.
        const page = Object.assign(document.createElement("div"), { className: "hx-md" });
        page.innerHTML = markdown(f.text.replace(/^---\n[\s\S]*?\n---\n/, ""));
        box.appendChild(page);
      } else box.appendChild(Object.assign(document.createElement("pre"), { className: "hx-pre hx-source", textContent: f.text }));
      box.scrollTop = 0;
      this.bind.filePath = f.path;
      this.bind.fileNote = f.truncated ? `primeros ${size(f.text.length)} de ${size(f.size)}` : "";
      this.bind.mobilePane = "chat";
      this.bind.fileRows = this.bind.fileRows.map((r) => (r.active === (r.path === f.path) ? r : { ...r, active: r.path === f.path }));
    } catch (e: any) {
      toast(e?.message || "No se pudo abrir ese archivo.");
    }
  }

  private closeFile() {
    if (!this.mounted || !this.bind.filePath) return;
    this.bind.filePath = "";
    this.bind.fileNote = "";
    const box = document.getElementById("hx-fileview");
    if (box) box.textContent = "";
    this.bind.fileRows = this.bind.fileRows.map((r) => (r.active ? { ...r, active: false } : r));
  }

  private fill(text: string) {
    const el = document.getElementById("hx-prompt") as HTMLTextAreaElement | null;
    if (!el) return;
    el.value = text;
    this.bind.promptText = text;
    this.bind.grow(el);
    el.focus();
  }

  private async send() {
    const el = document.getElementById("hx-prompt") as HTMLTextAreaElement | null;
    const text = (el?.value ?? this.bind.promptText ?? "").trim();
    if ((!text && !this.attached.length) || !this.bind.activeId || this.bind.voice) return;
    const images = this.attached;
    // bindrjs does not write back into a textarea the user has typed in: clear the element itself.
    this.bind.promptText = "";
    if (el) { el.value = ""; el.style.height = ""; }
    this.attached = [];
    this.bind.images = 0;
    try {
      await HarnessApi.prompt(this.bind.activeId, text, images);
    } catch (e: any) {
      // Nothing was sent: give the words back.
      if (el) { el.value = text; this.bind.grow(el); }
      this.bind.promptText = text;
      this.attached = images;
      this.bind.images = images.length;
      toast(e?.message || "No se pudo enviar.");
    }
  }

  private async remove(id: string) {
    try {
      await HarnessApi.remove(id);
      if (!this.mounted) return;
      await this.refreshList();
      if (this.bind.activeId === id) {
        this.closeStream?.();
        if (this.sessions[0]) await this.open(this.sessions[0].id, false);
        else if (this.bind.leftPane === "mine") await this.startNew(false);
        else { this.bind.activeId = ""; this.bind.title = ""; this.transcript?.clear(); }
      }
    } catch (e: any) {
      toast(e?.message || "No se pudo borrar.");
    }
  }

  private async addImages(input: HTMLInputElement) {
    const files = Array.from(input.files || []).slice(0, MAX_IMAGES - this.attached.length);
    input.value = ""; // the same photo can be picked again
    try {
      for (const f of files) this.attached.push(await shrink(f));
    } catch {
      toast("No se pudo leer esa imagen.");
    }
    this.attached = this.attached.slice(0, MAX_IMAGES);
    if (this.mounted) this.bind.images = this.attached.length;
  }
}

export const HarnessContent = new HarnessContentClass();
