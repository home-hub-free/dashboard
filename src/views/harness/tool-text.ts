/** What a tool call looks like on the screen: its icon, its name, the one line that says what it does, and all it carries. */

// Whole class names, not suffixes: scripts/gen-icon-subset.mjs keeps only the `iconoir-<name>` tokens it can read here.
export const ICON: Record<string, string> = {
  bash: "iconoir-terminal", read: "iconoir-page", edit: "iconoir-edit-pencil", write: "iconoir-page",
  house_set: "iconoir-light-bulb", hub_api: "iconoir-code", room_look: "iconoir-media-image", say: "iconoir-voice",
  web_fetch: "iconoir-globe", ask_outside: "iconoir-globe", house_undo: "iconoir-undo", later: "iconoir-timer", when: "iconoir-clock", music: "iconoir-music-double-note",
  list: "iconoir-list", calendar: "iconoir-calendar", guest: "iconoir-user", rule: "iconoir-flash", house_setup: "iconoir-settings",
};
export const ICON_OTHER = "iconoir-tools";

/** What each of the house's tools is called on the screen. A tool of the machine keeps its own name: it is the owner's. */
export const LABEL: Record<string, string> = {
  house_set: "Casa", house_undo: "Deshacer", later: "Más tarde", when: "Cuando", say: "Decir", music: "Música", list: "Lista", calendar: "Agenda",
  guest: "Invitado", rule: "Rutina", house_setup: "Ajuste", room_look: "Mirar", ask_outside: "Preguntar afuera", engineer: "Claudio",
};

const short = (text: unknown, limit = 140) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
};

/** The one line that says what a call does, per tool. */
export function summary(name: string, first: any): string {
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
export function detail(name: string, first: any): string {
  first = first || {};
  if (name === "bash") return String(first.command ?? "");
  if (name === "write") return `${first.path}\n\n${first.content ?? ""}`;
  if (name === "edit" && Array.isArray(first.edits)) return `${first.path}\n\n${first.edits.map((edit: any) => `- ${String(edit.oldText ?? "").split("\n").join("\n- ")}\n+ ${String(edit.newText ?? "").split("\n").join("\n+ ")}`).join("\n\n")}`;
  if (name === "hub_api" && first.body) return `${String(first.method || "GET").toUpperCase()} ${first.path}\n\n${first.body}`;
  return JSON.stringify(first, null, 2);
}
