import type { Approval, Item, Snapshot, StreamEvent, ToolItem } from "./harness.api";
import { el } from "./element";
import { markdown } from "./markdown";
import { showApprovalAnswered, showApprovalAsked, showToolDone, toolCard } from "./tool-card";

/**
 * The conversation, drawn by hand. bindrjs re-renders a region when its data changes, and an answer arrives as a
 * few hundred small pieces a second: this keeps one element per block and appends to it. Everything the model or a
 * tool wrote goes in as text (or through markdown(), which escapes first), never as markup.
 */

type Handlers = {
  approve: (callId: string, allow: boolean, always: boolean) => void;
  example: (text: string) => void;
};

const EXAMPLES = [
  "¿Quién está en casa y qué está encendido?",
  "¿Qué hay en la agenda esta semana?",
  "Apunta leche en la lista del súper",
  "Recuérdame sacar la basura mañana a las 8",
];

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
    const card = toolCard(it, this.owner);
    this.add(card);
    this.tools.set(it.id, card);
    if (it.done) this.toolDone(it.id, !!it.ok, it.text || "", it.ms);
  }

  private toolDone(id: string, ok: boolean, text: string, ms?: number) {
    const card = this.tools.get(id);
    if (card) showToolDone(card, this.owner, ok, text, ms);
  }

  private askApproval(approval: Approval) {
    let card = this.tools.get(approval.id);
    if (!card) { this.tool({ k: "tool", id: approval.id, name: approval.name, args: approval.args, done: false }); card = this.tools.get(approval.id)!; }
    showApprovalAsked(card, approval, (callId, allow, always) => this.on.approve(callId, allow, always));
    this.follow();
  }

  private approvalDone(id: string, allow: boolean) {
    const card = this.tools.get(id);
    if (card) showApprovalAnswered(card, allow);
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
  private readonly onEvent: Record<string, (event: StreamEvent) => void> = {
    user: (event) => { this.user(event.text, event.images || 0); this.run = { steps: 0, ms: 0, out: 0, started: Date.now() }; this.setWorking(true); this.follow(true); },
    assistant_start: () => { this.text = null; this.think = null; this.setWorking(true); },
    think: (event) => { const block = this.thinkBlock(); block.body.textContent += event.d; this.follow(); },
    text: (event) => this.textPiece(event.d),
    assistant_end: (event) => this.assistantEnd(event),
    tool: (event) => { this.tool({ k: "tool", id: event.id, name: event.name, args: event.args, done: false }); this.follow(); },
    tool_end: (event) => { this.toolDone(event.id, !!event.ok, event.text || "", event.ms); this.follow(); },
    approval: (event) => this.askApproval(event as unknown as Approval),
    approval_end: (event) => this.approvalDone(event.id, !!event.allow),
    compact: (event) => this.compactEvent(event),
    retry: (event) => this.note("", `Catalina no pudo contestar. Intentando otra vez, ${event.attempt} de ${event.of}.`),
    note: (event) => this.note(event.kind, event.text),
    idle: () => this.idle(),
  };

  event(event: StreamEvent) {
    if (Object.hasOwn(this.onEvent, event.t)) this.onEvent[event.t](event);
  }

  private textPiece(piece: string) {
    this.closeThink();
    const block = this.textBlock();
    block.raw += piece;
    // Markdown is redrawn from the whole text once per frame, however many pieces arrived in it.
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => { block.node.innerHTML = markdown(block.raw); this.follow(); });
  }

  private assistantEnd(event: StreamEvent) {
    this.closeThink();
    if (this.text) { cancelAnimationFrame(this.frame); this.text.node.innerHTML = markdown(this.text.raw); this.text = null; }
    this.run.steps++; this.run.ms += event.ms || 0; this.run.out += event.usage?.out || 0;
    if (event.error && event.stop !== "aborted") this.note("error", String(event.error));
    if (event.stop === "aborted") this.note("aborted", "");
    this.follow();
  }

  private compactEvent(event: StreamEvent) {
    if (event.phase === "start") { this.compacting = this.add(el("div", "hx-note", "Resumiendo lo anterior para hacer espacio…")); this.follow(); }
    else { this.compacting?.remove(); this.compacting = null; if (event.ok) this.compacted(event.text, event.tokensBefore); else if (event.error) this.note("error", `No se pudo resumir: ${event.error}`); }
  }

  private idle() {
    this.setWorking(false);
    if (this.run.steps && this.owner) {
      const wall = this.run.started ? (Date.now() - this.run.started) / 1000 : this.run.ms / 1000;
      const speed = this.run.ms > 0 ? Math.round((this.run.out * 1000) / this.run.ms) : 0;
      this.add(el("div", "hx-meta", `${this.run.steps} llamada${this.run.steps === 1 ? "" : "s"} al modelo · ${wall.toFixed(1)} s · ${this.run.out.toLocaleString("es-MX")} tokens${speed ? ` · ${speed} tok/s` : ""}`));
    }
    this.run = { steps: 0, ms: 0, out: 0, started: 0 };
    this.follow();
  }
}
