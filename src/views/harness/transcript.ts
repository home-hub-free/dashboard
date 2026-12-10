import type { Approval, Item, Snapshot, StreamEvent, ToolItem } from "./harness.api";
import { esc, markdown } from "./markdown";

/**
 * The conversation, drawn by hand. bindrjs re-renders a region when its data changes, and an answer arrives as a
 * few hundred small pieces a second: this keeps one element per block and appends to it. Everything the model or a
 * tool wrote goes in as text (or through markdown(), which escapes first), never as markup.
 */

type Handlers = {
  approve: (callId: string, allow: boolean, always: boolean) => void;
  example: (text: string) => void;
};

// Whole class names, not suffixes: scripts/gen-icon-subset.mjs keeps only the `iconoir-<name>` tokens it can read here.
const ICON: Record<string, string> = {
  bash: "iconoir-terminal", read: "iconoir-page", edit: "iconoir-edit-pencil", write: "iconoir-page",
  house_set: "iconoir-light-bulb", hub_api: "iconoir-code", room_look: "iconoir-media-image", say: "iconoir-voice",
  web_fetch: "iconoir-globe", ask_outside: "iconoir-globe", house_undo: "iconoir-undo", later: "iconoir-timer", when: "iconoir-clock", music: "iconoir-music-double-note",
  list: "iconoir-list", calendar: "iconoir-calendar", guest: "iconoir-user", rule: "iconoir-flash", house_setup: "iconoir-settings",
};
const ICON_OTHER = "iconoir-tools";

/** What each of the house's tools is called on the screen. A tool of the machine keeps its own name: it is the owner's. */
const LABEL: Record<string, string> = {
  house_set: "Casa", house_undo: "Deshacer", later: "Más tarde", when: "Cuando", say: "Decir", music: "Música", list: "Lista", calendar: "Agenda",
  guest: "Invitado", rule: "Rutina", house_setup: "Ajuste", room_look: "Mirar", ask_outside: "Preguntar afuera", engineer: "Claudio",
};

const EXAMPLES = [
  "¿Quién está en casa y qué está encendido?",
  "¿Qué hay en la agenda esta semana?",
  "Apunta leche en la lista del súper",
  "Recuérdame sacar la basura mañana a las 8",
];

const el = (tag: string, cls = "", text?: string) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
};

const short = (text: unknown, limit = 140) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
};

/** The one line that says what a call does, per tool. */
function summary(name: string, first: any): string {
  first = first || {};
  switch (name) {
    case "bash": return short(first.command);
    case "read": return `${first.path ?? ""}${first.offset ? `  desde la línea ${first.offset}` : ""}${first.limit ? `  ${first.limit} líneas` : ""}`;
    case "edit": return `${first.path ?? ""}  ${Array.isArray(first.edits) ? `${first.edits.length} cambio${first.edits.length === 1 ? "" : "s"}` : ""}`;
    case "write": return `${first.path ?? ""}  ${String(first.content ?? "").split("\n").length} líneas`;
    case "house_set": return `${first.devices ?? first.device ?? ""}${first.channel ? ` · ${first.channel}` : ""} → ${first.value ?? ""}${first.duration_seconds ? ` por ${first.duration_seconds} s` : first.duration_minutes ? ` por ${first.duration_minutes} min` : ""}`;
    case "house_undo": return "regresar el último cambio";
    case "later": return `${first.delay_seconds ? `en ${first.delay_seconds} s` : first.delay_minutes ? `en ${first.delay_minutes} min` : `${first.date ?? ""} ${first.time ?? ""}`}: ${first.devices ? `${first.devices} → ${first.value ?? ""}` : `«${short(first.message, 80)}»`}`;
    case "when": return `${first.condition ?? ""} ${first.person ?? ""} ${first.room ?? ""}${first.degrees !== undefined ? ` ${first.degrees}°` : ""}: ${first.devices ?? ""} → ${first.value ?? ""}`.replace(/\s+/g, " ");
    case "music": return `${first.action ?? ""} ${first.what ?? ""}${first.level !== undefined ? ` ${first.level}` : ""} · ${first.room ?? ""}`.replace(/\s+/g, " ");
    case "list": return `${first.action ?? ""} ${first.list ? `«${first.list}»` : ""}${Array.isArray(first.items) && first.items.length ? `: ${short(first.items.join(", "), 80)}` : ""}`;
    case "calendar": return `${first.action ?? ""} ${first.title ? `«${short(first.title, 60)}»` : first.id ?? ""} ${first.date ?? ""} ${first.time ?? ""}`.replace(/\s+/g, " ");
    case "guest": return `${first.action ?? ""} ${first.name ?? ""}${first.relation ? ` · ${first.relation}` : ""}${first.treatment ? ` · ${first.treatment}` : ""}`;
    case "rule": return `${first.action ?? ""}${first.id !== undefined ? ` ${first.id}` : ""}${first.part ? ` · ${first.part}` : ""}${first.value !== undefined ? ` → ${first.value}` : ""}`;
    case "house_setup": return `${first.action ?? ""} ${first.device ?? ""} ${first.name ?? ""}`.replace(/\s+/g, " ");
    case "hub_api": return `${String(first.method || "GET").toUpperCase()} ${first.path ?? ""}`;
    case "room_look": return String(first.room ?? "");
    case "say": return `${first.person ?? first.room ?? ""}: «${short(first.text, 100)}»`;
    case "ask_outside": return `«${short(first.question, 110)}»`;
    case "engineer": return `«${short(first.job, 110)}»`;
    case "web_fetch": return String(first.url ?? "");
    default: return short(JSON.stringify(first));
  }
}

/** What the call carries, in full, for the opened card. */
function detail(name: string, first: any): string {
  first = first || {};
  if (name === "bash") return String(first.command ?? "");
  if (name === "write") return `${first.path}\n\n${first.content ?? ""}`;
  if (name === "edit" && Array.isArray(first.edits)) return `${first.path}\n\n${first.edits.map((edit: any) => `- ${String(edit.oldText ?? "").split("\n").join("\n- ")}\n+ ${String(edit.newText ?? "").split("\n").join("\n+ ")}`).join("\n\n")}`;
  if (name === "hub_api" && first.body) return `${String(first.method || "GET").toUpperCase()} ${first.path}\n\n${first.body}`;
  return JSON.stringify(first, null, 2);
}

export class Transcript {
  private text: { node: HTMLElement; raw: string } | null = null;
  private think: { node: HTMLDetailsElement; body: HTMLElement } | null = null;
  private tools = new Map<string, HTMLElement>();
  private working: HTMLElement | null = null;
  private compacting: HTMLElement | null = null;
  private frame = 0;
  private run = { steps: 0, ms: 0, out: 0, started: 0 };

  /** `owner`: the member who administers the house also sees the workings: a call opens to its arguments and its
   *  result, and each answer ends with what it cost. Everybody else sees what Catalina did, in one line. */
  constructor(private root: HTMLElement, private owner: boolean, private on: Handlers) {}

  // ── scrolling: follow the answer only while the reader is at the bottom ─────────────────────────────────────
  private pinned = true;
  watchScroll() {
    this.root.addEventListener("scroll", () => {
      this.pinned = this.root.scrollHeight - this.root.scrollTop - this.root.clientHeight < 80;
    }, { passive: true });
  }
  private follow(force = false) {
    if (force) this.pinned = true;
    if (this.pinned) this.root.scrollTop = this.root.scrollHeight;
  }

  private add(node: HTMLElement) {
    this.root.querySelector(".hx-hello")?.remove();
    if (this.working && this.working.parentElement === this.root) this.root.insertBefore(node, this.working);
    else this.root.appendChild(node);
    return node;
  }

  // ── whole conversation ──────────────────────────────────────────────────────────────────────────────────────
  clear() {
    cancelAnimationFrame(this.frame);
    this.root.textContent = "";
    this.text = null; this.think = null; this.working = null; this.compacting = null;
    this.tools.clear();
  }

  reset(snap: Snapshot) {
    cancelAnimationFrame(this.frame);
    this.root.textContent = "";
    this.text = null; this.think = null; this.working = null; this.compacting = null;
    this.tools.clear();
    this.run = { steps: 0, ms: 0, out: 0, started: 0 };
    if (!snap.items.length && snap.user) this.hello();
    for (const it of snap.items) this.item(it);
    for (const approval of snap.approvals) this.askApproval(approval);
    this.setWorking(snap.busy);
    this.follow(true);
  }

  private hello() {
    const box = el("div", "hx-hello");
    box.appendChild(el("p", "hx-hello-lede", "Soy Catalina. Escríbeme lo que necesites de la casa: las luces, el aire, la agenda, las listas, un recordatorio. Lo hago en ese momento y te contesto aquí."));
    const ex = el("div", "hx-examples");
    for (const example of EXAMPLES) {
      const element = el("button", "hx-example", example);
      element.addEventListener("click", () => this.on.example(example));
      ex.appendChild(element);
    }
    box.appendChild(ex);
    this.root.appendChild(box);
  }

  private item(it: Item) {
    switch (it.k) {
      case "user": this.user(it.text, it.images || 0); break;
      case "text": { const block = this.textBlock(); block.raw = it.text; block.node.innerHTML = markdown(it.text); if (!it.live) this.text = null; break; }
      case "think": { const block = this.thinkBlock(); block.body.textContent = it.text; if (!it.live) this.closeThink(); break; }
      case "tool": this.tool(it); break;
      case "note": this.note(it.kind, it.text); break;
      case "compact": this.compacted(it.text, it.tokensBefore); break;
    }
  }

  private user(text: string, images: number) {
    const row = el("div", "hx-user");
    const bubble = el("div", "hx-user-bubble");
    bubble.appendChild(el("span", "hx-user-text", text));
    if (images) bubble.appendChild(el("span", "hx-user-images", images === 1 ? "1 imagen" : `${images} imágenes`));
    row.appendChild(bubble);
    this.add(row);
  }

  private textBlock() {
    if (!this.text) this.text = { node: this.add(el("div", "hx-text hx-md")), raw: "" };
    return this.text;
  }

  private thinkBlock() {
    if (!this.think) {
      const node = document.createElement("details");
      node.className = "hx-think";
      node.open = true;
      node.appendChild(el("summary", "", "Pensando…"));
      const body = el("div", "hx-think-body");
      node.appendChild(body);
      this.add(node);
      this.think = { node, body };
    }
    return this.think;
  }

  private closeThink() {
    if (!this.think) return;
    this.think.node.open = false;
    (this.think.node.firstElementChild as HTMLElement).textContent = "Lo que pensó";
    this.think = null;
  }

  private tool(it: ToolItem) {
    const card = el("div", "hx-tool running");
    card.dataset.id = it.id;
    const head = el("button", "hx-tool-head") as HTMLButtonElement;
    head.type = "button";
    const icon = el("i", ICON[it.name] || ICON_OTHER);
    head.append(icon, el("span", "hx-tool-name", LABEL[it.name] || it.name), el("span", "hx-tool-arg", summary(it.name, it.args)), el("span", "hx-tool-status"));
    const body = el("div", "hx-tool-body");
    body.hidden = true;
    body.append(el("div", "hx-tool-label", "llamada"), el("pre", "hx-pre hx-tool-call", detail(it.name, it.args)), el("div", "hx-tool-label hx-result-label", "resultado"), el("pre", "hx-pre hx-tool-result"));
    // The call's arguments and the tool's own answer (written for the model, in English) are the owner's to open.
    if (this.owner) head.addEventListener("click", () => { body.hidden = !body.hidden; card.classList.toggle("open", !body.hidden); });
    else head.classList.add("hx-plain");
    card.append(head, body);
    this.add(card);
    this.tools.set(it.id, card);
    if (it.done) this.toolDone(it.id, !!it.ok, it.text || "", it.ms);
  }

  private toolDone(id: string, ok: boolean, text: string, ms?: number) {
    const card = this.tools.get(id);
    if (!card) return;
    card.querySelector(".hx-approval")?.remove();
    card.classList.remove("running", "waiting");
    card.classList.add(ok ? "ok" : "err");
    (card.querySelector(".hx-tool-status") as HTMLElement).textContent = ok ? (this.owner && ms !== undefined ? (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`) : "listo") : "no se pudo";
    (card.querySelector(".hx-tool-result") as HTMLElement).textContent = text || "(nada)";
    // A failure is opened for the owner: the reason is what he needs, and the model reads the same text.
    if (!ok && this.owner) { (card.querySelector(".hx-tool-body") as HTMLElement).hidden = false; card.classList.add("open"); }
  }

  private askApproval(approval: Approval) {
    let card = this.tools.get(approval.id);
    if (!card) { this.tool({ k: "tool", id: approval.id, name: approval.name, args: approval.args, done: false }); card = this.tools.get(approval.id)!; }
    card.classList.remove("running");
    card.classList.add("waiting", "open");
    (card.querySelector(".hx-tool-body") as HTMLElement).hidden = false;
    (card.querySelector(".hx-tool-status") as HTMLElement).textContent = "espera tu permiso";
    (card.querySelector(".hx-result-label") as HTMLElement).hidden = true;
    (card.querySelector(".hx-tool-result") as HTMLElement).hidden = true;
    card.querySelector(".hx-approval")?.remove();
    const bar = el("div", "hx-approval");
    if (approval.git) bar.appendChild(el("p", "hx-approval-warn", "Este comando cambia un repositorio de git (pull, stash, reset, commit…). Pregunta cada vez, en cualquier modo."));
    if (approval.secret) bar.appendChild(el("p", "hx-approval-warn", "Esta llamada nombra un secreto (un token, una llave o un archivo de contraseñas). Pregunta cada vez, en cualquier modo."));
    const allow = el("button", "btn-primary btn-inline hx-allow", "Permitir");
    const deny = el("button", "btn-outline hx-deny", "Negar");
    allow.addEventListener("click", () => this.on.approve(approval.id, true, false));
    deny.addEventListener("click", () => this.on.approve(approval.id, false, false));
    const row = el("div", "hx-approval-row");
    row.append(allow);
    if (!approval.secret && !approval.git) {
      const always = el("button", "btn-outline hx-always", `Permitir siempre ${approval.name}`);
      always.title = "En esta conversación";
      always.addEventListener("click", () => this.on.approve(approval.id, true, true));
      row.append(always);
    }
    row.append(deny);
    bar.appendChild(row);
    card.appendChild(bar);
    this.follow();
  }

  private approvalDone(id: string, allow: boolean) {
    const card = this.tools.get(id);
    if (!card) return;
    card.querySelector(".hx-approval")?.remove();
    card.classList.remove("waiting");
    (card.querySelector(".hx-result-label") as HTMLElement).hidden = false;
    (card.querySelector(".hx-tool-result") as HTMLElement).hidden = false;
    if (allow) { card.classList.add("running"); (card.querySelector(".hx-tool-status") as HTMLElement).textContent = ""; (card.querySelector(".hx-tool-body") as HTMLElement).hidden = true; card.classList.remove("open"); }
    else (card.querySelector(".hx-tool-status") as HTMLElement).textContent = "negada";
  }

  private note(kind: string, text: string) {
    this.add(el("div", `hx-note ${kind === "error" ? "err" : ""}`, kind === "aborted" ? "Detenido." : text));
  }

  private compacted(text?: string, tokensBefore?: number) {
    const element = document.createElement("details");
    element.className = "hx-compact";
    element.appendChild(el("summary", "", `Lo anterior se resumió${tokensBefore && this.owner ? ` · eran ${tokensBefore.toLocaleString("es-MX")} tokens` : ""}`));
    const body = el("div", "hx-md hx-compact-body");
    body.innerHTML = markdown(text || "");
    element.appendChild(body);
    this.add(element);
  }

  setWorking(on: boolean) {
    if (on && !this.working) {
      this.working = el("div", "hx-working");
      this.working.innerHTML = '<span class="loading-dots"><i></i><i></i><i></i></span>';
      this.root.appendChild(this.working);
      this.follow();
    } else if (!on && this.working) {
      this.working.remove();
      this.working = null;
    }
  }

  // ── one event ───────────────────────────────────────────────────────────────────────────────────────────────
  event(event: StreamEvent) {
    switch (event.t) {
      case "user": this.user(event.text, event.images || 0); this.run = { steps: 0, ms: 0, out: 0, started: Date.now() }; this.setWorking(true); this.follow(true); break;
      case "assistant_start": this.text = null; this.think = null; this.setWorking(true); break;
      case "think": { const block = this.thinkBlock(); block.body.textContent += event.d; this.follow(); break; }
      case "text": {
        this.closeThink();
        const block = this.textBlock();
        block.raw += event.d;
        // Markdown is redrawn from the whole text once per frame, however many pieces arrived in it.
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => { block.node.innerHTML = markdown(block.raw); this.follow(); });
        break;
      }
      case "assistant_end":
        this.closeThink();
        if (this.text) { cancelAnimationFrame(this.frame); this.text.node.innerHTML = markdown(this.text.raw); this.text = null; }
        this.run.steps++; this.run.ms += event.ms || 0; this.run.out += event.usage?.out || 0;
        if (event.error && event.stop !== "aborted") this.note("error", String(event.error));
        if (event.stop === "aborted") this.note("aborted", "");
        this.follow();
        break;
      case "tool": this.tool({ k: "tool", id: event.id, name: event.name, args: event.args, done: false }); this.follow(); break;
      case "tool_end": this.toolDone(event.id, !!event.ok, event.text || "", event.ms); this.follow(); break;
      case "approval": this.askApproval(event as unknown as Approval); break;
      case "approval_end": this.approvalDone(event.id, !!event.allow); break;
      case "compact":
        if (event.phase === "start") { this.compacting = this.add(el("div", "hx-note", "Resumiendo lo anterior para hacer espacio…")); this.follow(); }
        else { this.compacting?.remove(); this.compacting = null; if (event.ok) this.compacted(event.text, event.tokensBefore); else if (event.error) this.note("error", `No se pudo resumir: ${event.error}`); }
        break;
      case "retry": this.note("", `Catalina no pudo contestar. Intentando otra vez, ${event.attempt} de ${event.of}.`); break;
      case "note": this.note(event.kind, event.text); break;
      case "idle":
        this.setWorking(false);
        if (this.run.steps && this.owner) {
          const wall = this.run.started ? (Date.now() - this.run.started) / 1000 : this.run.ms / 1000;
          const speed = this.run.ms > 0 ? Math.round((this.run.out * 1000) / this.run.ms) : 0;
          this.add(el("div", "hx-meta", `${this.run.steps} llamada${this.run.steps === 1 ? "" : "s"} al modelo · ${wall.toFixed(1)} s · ${this.run.out.toLocaleString("es-MX")} tokens${speed ? ` · ${speed} tok/s` : ""}`));
        }
        this.run = { steps: 0, ms: 0, out: 0, started: 0 };
        this.follow();
        break;
    }
  }
}

export { esc };
