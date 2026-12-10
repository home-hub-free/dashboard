import type { Approval, ToolItem } from "./harness.api";
import { el } from "./element";
import { ICON, ICON_OTHER, LABEL, detail, summary } from "./tool-text";

/**
 * One tool call's card in the conversation: built once, then changed in place as the call waits for a permission,
 * runs and ends. `owner`: the member who administers the house opens a card to its arguments and its result.
 */

export type ApprovalAnswer = (callId: string, allow: boolean, always: boolean) => void;

const part = (card: HTMLElement, selector: string) => card.querySelector(selector) as HTMLElement;

export function toolCard(it: ToolItem, owner: boolean): HTMLElement {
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
  if (owner) head.addEventListener("click", () => { body.hidden = !body.hidden; card.classList.toggle("open", !body.hidden); });
  else head.classList.add("hx-plain");
  card.append(head, body);
  return card;
}

export function showToolDone(card: HTMLElement, owner: boolean, ok: boolean, text: string, ms?: number) {
  card.querySelector(".hx-approval")?.remove();
  card.classList.remove("running", "waiting");
  card.classList.add(ok ? "ok" : "err");
  part(card, ".hx-tool-status").textContent = ok ? (owner && ms !== undefined ? (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`) : "listo") : "no se pudo";
  part(card, ".hx-tool-result").textContent = text || "(nada)";
  // A failure is opened for the owner: the reason is what he needs, and the model reads the same text.
  if (!ok && owner) { part(card, ".hx-tool-body").hidden = false; card.classList.add("open"); }
}

function approvalBar(approval: Approval, answer: ApprovalAnswer): HTMLElement {
  const bar = el("div", "hx-approval");
  if (approval.git) bar.appendChild(el("p", "hx-approval-warn", "Este comando cambia un repositorio de git (pull, stash, reset, commit…). Pregunta cada vez, en cualquier modo."));
  if (approval.secret) bar.appendChild(el("p", "hx-approval-warn", "Esta llamada nombra un secreto (un token, una llave o un archivo de contraseñas). Pregunta cada vez, en cualquier modo."));
  const allow = el("button", "btn-primary btn-inline hx-allow", "Permitir");
  const deny = el("button", "btn-outline hx-deny", "Negar");
  allow.addEventListener("click", () => answer(approval.id, true, false));
  deny.addEventListener("click", () => answer(approval.id, false, false));
  const row = el("div", "hx-approval-row");
  row.append(allow);
  if (!approval.secret && !approval.git) {
    const always = el("button", "btn-outline hx-always", `Permitir siempre ${approval.name}`);
    always.title = "En esta conversación";
    always.addEventListener("click", () => answer(approval.id, true, true));
    row.append(always);
  }
  row.append(deny);
  bar.appendChild(row);
  return bar;
}

export function showApprovalAsked(card: HTMLElement, approval: Approval, answer: ApprovalAnswer) {
  card.classList.remove("running");
  card.classList.add("waiting", "open");
  part(card, ".hx-tool-body").hidden = false;
  part(card, ".hx-tool-status").textContent = "espera tu permiso";
  part(card, ".hx-result-label").hidden = true;
  part(card, ".hx-tool-result").hidden = true;
  card.querySelector(".hx-approval")?.remove();
  card.appendChild(approvalBar(approval, answer));
}

export function showApprovalAnswered(card: HTMLElement, allow: boolean) {
  card.querySelector(".hx-approval")?.remove();
  card.classList.remove("waiting");
  part(card, ".hx-result-label").hidden = false;
  part(card, ".hx-tool-result").hidden = false;
  if (allow) { card.classList.add("running"); part(card, ".hx-tool-status").textContent = ""; part(card, ".hx-tool-body").hidden = true; card.classList.remove("open"); }
  else part(card, ".hx-tool-status").textContent = "negada";
}
