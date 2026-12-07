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
  const s = body?.score;
  return { patterns: Array.isArray(body?.patterns) ? body.patterns : [], score: s && typeof s.right === "number" ? s : null };
}

export async function dismissPattern(id: number): Promise<void> {
  const res = await authedFetch(`${server}patterns/${id}/dismiss`, { method: "POST" });
  if (!res.ok) throw new Error("No se pudo descartar");
}

export const KINDS: [string, string][] = [["device", "Dispositivo"], ["room", "Cuarto"], ["person", "Persona"]];

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const plural = (d: string) => (d.endsWith("s") ? d : `${d}s`);
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const zoneName = (z: string | null) => (z ? z.replace(/[-_]/g, " ") : "");

/** The calendar's rhythm (`server/src/timers/recurrence.ts`) in words. Days: 0 = domingo. */
export function rhythmWords(r: string | null): string {
  if (!r) return "";
  if (r === "daily") return "diario";
  if (r === "weekdays") return "entre semana";
  const every = /^daily\/(\d+)$/.exec(r);
  if (every) return `cada ${every[1]} días`;
  const wk = /^weekly:([\d,]+)$/.exec(r);
  if (wk) {
    const days = [...new Set(wk[1].split(",").map(Number))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (days.length === 2 && days.includes(0) && days.includes(6)) return "fines de semana";
    if (days.length === 1) return `los ${plural(DAYS[days[0]])}`;
    const names = days.map((d) => DAYS[d]);
    return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  }
  return r;
}

/** The title is written from the structured fields, never by a model. */
export function titleOf(p: HubPattern): string {
  if (p.source === "talk") return p.text || "";
  if (p.kind === "device") return `${p.name || "Dispositivo"}: se ${p.value ? "prende" : "apaga"} a mano`;
  if (p.kind === "room") return `${cap(zoneName(p.zone))} ocupada`;
  return `${p.person_name || p.person || "Alguien"} · ${zoneName(p.zone)}`;
}

function whenOf(p: HubPattern): string {
  const rhythm = rhythmWords(p.rhythm);
  const window = p.from && p.to ? `${p.from} a ${p.to}` : "";
  const base = [rhythm, window].filter(Boolean).join(", ");
  return p.guess ? [base, "de la plática"].filter(Boolean).join(" · ") : base;
}

function rowOf(p: HubPattern): RowView {
  const dots = p.guess ? [] : (p.marks || []).map((m, i) => ({ key: i, cls: m.hit ? "hit" : "miss" }));
  return {
    id: p.id,
    title: titleOf(p),
    when: whenOf(p),
    kindLabel: KINDS.find(([k]) => k === p.kind)?.[1] || p.kind,
    dots,
    hasDots: dots.length > 0,
    count: p.guess ? "" : `${p.hits} de ${p.chances}`,
    guess: p.guess,
    guessNote: p.guess ? "suposición: falta un sí" : "",
    warns: p.flag === "undoes_rule",
    handledNote: p.handled ? (p.handled.by === "rule" ? "hay una regla" : "está en el calendario") : "",
    canDismiss: p.state === "live" && !p.handled,
  };
}

/** The three groups, in the order the page reads them; `kinds` empty = every kind; an empty group is left out. */
export function buildGroups(patterns: HubPattern[], kinds: Set<string>): GroupView[] {
  const shown = patterns.filter((p) => !kinds.size || kinds.has(p.kind));
  const groups: GroupView[] = [
    { key: "open", title: "Nada lo atiende", quiet: false, open: true, rows: shown.filter((p) => p.state === "live" && !p.handled).map(rowOf) },
    { key: "handled", title: "Ya atendido", quiet: true, open: true, rows: shown.filter((p) => p.state === "live" && p.handled).map(rowOf) },
    { key: "dismissed", title: "Descartados", quiet: true, open: false, rows: shown.filter((p) => p.state === "dismissed").map(rowOf) },
  ];
  return groups.filter((g) => g.rows.length);
}

export const scoreLine = (s: HubScore | null) => (s ? `Anoche acertó ${s.right} de ${s.of} predicciones` : "");
