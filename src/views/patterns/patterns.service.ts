import { server, authedFetch } from "../../utils/server-handler";
import type { GroupView, HubPattern, HubScore, RowView } from "./patterns.model";

/** Patterns API client (`/patterns` on the hub, the owner's alone) + the pure view builder. The night job finds the
 * patterns; the one action here is to throw one out. */

export type PatternsRead = { patterns: HubPattern[]; score: HubScore | null };

/** A 403 (not the owner) reads as nothing to show. */
export async function fetchPatterns(): Promise<PatternsRead> {
  const res = await authedFetch(`${server}patterns`);
  if (res.status === 403) return { patterns: [], score: null };
  if (!res.ok) throw new Error(`patterns failed (${res.status})`);
  const body = await res.json();
  const score = body?.score;
  return { patterns: Array.isArray(body?.patterns) ? body.patterns : [], score: score && typeof score.right === "number" ? score : null };
}

export async function dismissPattern(id: number): Promise<void> {
  const res = await authedFetch(`${server}patterns/${id}/dismiss`, { method: "POST" });
  if (!res.ok) throw new Error("No se pudo descartar");
}

export const KINDS: [string, string][] = [["device", "Dispositivo"], ["room", "Cuarto"], ["person", "Persona"]];

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const plural = (word: string) => (word.endsWith("s") ? word : `${word}s`);
const cap = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const zoneName = (zone: string | null) => (zone ? zone.replace(/[-_]/g, " ") : "");

/** The calendar's rhythm (`server/src/timers/recurrence.ts`) in words. Days: 0 = domingo. */
export function rhythmWords(rhythm: string | null): string {
  if (!rhythm) return "";
  if (rhythm === "daily") return "diario";
  if (rhythm === "weekdays") return "entre semana";
  const every = /^daily\/(\d+)$/.exec(rhythm);
  if (every) return `cada ${every[1]} días`;
  const wk = /^weekly:([\d,]+)$/.exec(rhythm);
  if (wk) {
    const days = [...new Set(wk[1].split(",").map(Number))].sort((first, second) => ((first + 6) % 7) - ((second + 6) % 7));
    if (days.length === 2 && days.includes(0) && days.includes(6)) return "fines de semana";
    if (days.length === 1) return `los ${plural(DAYS[days[0]])}`;
    const names = days.map((day) => DAYS[day]);
    return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  }
  return rhythm;
}

/** The title is written from the structured fields, never by a model. */
export function titleOf(pattern: HubPattern): string {
  if (pattern.source === "talk") return pattern.text || "";
  if (pattern.kind === "device") return `${pattern.name || "Dispositivo"}: se ${pattern.value ? "prende" : "apaga"} a mano`;
  if (pattern.kind === "room") return `${cap(zoneName(pattern.zone))} ocupada`;
  return `${pattern.person_name || pattern.person || "Alguien"} · ${zoneName(pattern.zone)}`;
}

function whenOf(pattern: HubPattern): string {
  const rhythm = rhythmWords(pattern.rhythm);
  const window = pattern.from && pattern.to ? `${pattern.from} a ${pattern.to}` : "";
  const base = [rhythm, window].filter(Boolean).join(", ");
  return pattern.guess ? [base, "de la plática"].filter(Boolean).join(" · ") : base;
}

function rowOf(pattern: HubPattern): RowView {
  const dots = pattern.guess ? [] : (pattern.marks || []).map((mark, index) => ({ key: index, cls: mark.hit ? "hit" : "miss" }));
  return {
    id: pattern.id,
    title: titleOf(pattern),
    when: whenOf(pattern),
    kindLabel: KINDS.find(([key]) => key === pattern.kind)?.[1] || pattern.kind,
    dots,
    hasDots: dots.length > 0,
    count: pattern.guess ? "" : `${pattern.hits} de ${pattern.chances}`,
    guess: pattern.guess,
    guessNote: pattern.guess ? "suposición: falta un sí" : "",
    warns: pattern.flag === "undoes_rule",
    handledNote: pattern.handled ? (pattern.handled.by === "rule" ? "hay una regla" : "está en el calendario") : "",
    canDismiss: pattern.state === "live" && !pattern.handled,
  };
}

/** The three groups, in the order the page reads them; `kinds` empty = every kind; an empty group is left out. */
export function buildGroups(patterns: HubPattern[], kinds: Set<string>): GroupView[] {
  const shown = patterns.filter((pattern) => !kinds.size || kinds.has(pattern.kind));
  const groups: GroupView[] = [
    { key: "open", title: "Nada lo atiende", quiet: false, open: true, rows: shown.filter((pattern) => pattern.state === "live" && !pattern.handled).map(rowOf) },
    { key: "handled", title: "Ya atendido", quiet: true, open: true, rows: shown.filter((pattern) => pattern.state === "live" && pattern.handled).map(rowOf) },
    { key: "dismissed", title: "Descartados", quiet: true, open: false, rows: shown.filter((pattern) => pattern.state === "dismissed").map(rowOf) },
  ];
  return groups.filter((group) => group.rows.length);
}

export const scoreLine = (score: HubScore | null) => (score ? `Anoche acertó ${score.right} de ${score.of} predicciones` : "");
